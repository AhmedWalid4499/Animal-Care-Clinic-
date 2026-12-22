// Postgres access and schema. The server stores each synced row as a JSON document keyed by
// (clinic, table, id) with a per-column version, so the device schema (src/db/schema.ts) stays the
// single source of truth for columns and the server never needs a migration when a column is added.
import pg from 'pg';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS server_meta (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE IF NOT EXISTS clinics (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  bootstrapped boolean NOT NULL DEFAULT false,
  invoice_counters jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS change_seq;
CREATE TABLE IF NOT EXISTS rows (
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  tbl text NOT NULL,
  id text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  versions jsonb NOT NULL DEFAULT '{}',
  deleted boolean NOT NULL DEFAULT false,
  seq bigint NOT NULL,
  PRIMARY KEY (clinic_id, tbl, id)
);
CREATE INDEX IF NOT EXISTS rows_clinic_seq ON rows (clinic_id, seq);
CREATE INDEX IF NOT EXISTS rows_user_email ON rows (lower(data->>'email')) WHERE tbl = 'users';
-- The owner page (server/portal.mjs, Phase 6): the owner by their link, and their records by owner / pet / visit.
CREATE INDEX IF NOT EXISTS rows_pet_tag ON rows ((data->>'tag_token')) WHERE tbl = 'pets';
CREATE INDEX IF NOT EXISTS rows_owner_portal ON rows ((data->>'portal_token')) WHERE tbl = 'owners';
CREATE INDEX IF NOT EXISTS rows_by_owner ON rows (clinic_id, (data->>'owner_id')) WHERE tbl = 'pets';
CREATE INDEX IF NOT EXISTS rows_by_pet ON rows (clinic_id, tbl, (data->>'pet_id')) WHERE tbl IN ('visits', 'vaccinations', 'appointments');
CREATE INDEX IF NOT EXISTS rows_by_pet_docs ON rows (clinic_id, tbl, (data->>'pet_id')) WHERE tbl IN ('test_requests', 'attachments');
CREATE INDEX IF NOT EXISTS rows_by_pet_found ON rows (clinic_id, (data->>'pet_id')) WHERE tbl = 'found_reports';
CREATE INDEX IF NOT EXISTS rows_by_pet_labs ON rows (clinic_id, (data->>'pet_id')) WHERE tbl = 'lab_results';
CREATE INDEX IF NOT EXISTS rows_by_visit ON rows (clinic_id, (data->>'visit_id')) WHERE tbl = 'prescriptions';
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  user_id text NOT NULL,
  kind text NOT NULL,
  event text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications (clinic_id, user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint text PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  user_id text NOT NULL,
  keys jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS files (
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  id text NOT NULL,
  size integer NOT NULL,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  backed_up_at timestamptz,
  PRIMARY KEY (clinic_id, id)
);
-- Lab extranet (server/lab.mjs, schema v24 on devices): a lab doctor's browser session. Kept apart from the app's
-- sessions so a lab account can never reach the sync API. pw = a fingerprint of the password hash at sign-in: a reset or
-- a new password ends the session.
CREATE TABLE IF NOT EXISTS lab_sessions (
  token_hash text PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  user_id text NOT NULL,
  pw text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  user_id text NOT NULL,
  device_id text NOT NULL,
  device_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now()
);

-- Chat (Phase 7, docs/CLOUD-PLAN.md). Kept on the server only, not in the devices' clinic records: a private chat
-- reaches the people in it and nobody else's laptop. Ordered by chat_seq; "seen" = a member's last_read_seq.
CREATE TABLE IF NOT EXISTS chat_conversations (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  kind text NOT NULL CHECK (kind IN ('direct', 'group', 'clinic')),
  title text,
  direct_key text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seq bigint NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_direct_pair ON chat_conversations (clinic_id, direct_key) WHERE direct_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_clinic_channel ON chat_conversations (clinic_id) WHERE kind = 'clinic';
CREATE TABLE IF NOT EXISTS chat_members (
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
  user_id text NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  last_read_seq bigint NOT NULL DEFAULT 0,
  last_read_at timestamptz,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_members_user ON chat_members (user_id);
CREATE SEQUENCE IF NOT EXISTS chat_seq;
CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
  seq bigint NOT NULL DEFAULT nextval('chat_seq'),
  sender_id text NOT NULL,
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'file', 'call', 'system')),
  body text,
  file jsonb,
  reactions jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS chat_messages_conv ON chat_messages (conversation_id, seq DESC);
-- @-mentions (28 Nov 2026): the user ids a message mentions, or '*' for everyone in the chat.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS mentions jsonb NOT NULL DEFAULT '[]';
-- A photo or file sent in a chat: its bytes are on the volume like X-rays (files table + FILES_DIR), so the nightly
-- backup copies them off-site; who may open it is decided by the conversation.
CREATE TABLE IF NOT EXISTS chat_files (
  id uuid PRIMARY KEY,
  clinic_id uuid NOT NULL REFERENCES clinics(id),
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id),
  uploaded_by text NOT NULL,
  name text NOT NULL,
  mime text,
  size integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;

export function createPool(url) {
  const ssl = /sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined;
  return new pg.Pool({ connectionString: url, max: 10, ssl });
}

export async function migrate(pool) {
  await pool.query(SCHEMA);
}

/**
 * Change numbers (`rows.seq`) without gaps for devices (15 Nov 2026). Every transaction that numbers rows during a
 * request (a push, an online booking, a found report, customer IDs) takes this per-clinic lock *shared* before its
 * first nextval('change_seq'); a pull takes it *exclusive*. Writers still run side by side, but a pull only runs when
 * no numbered row is uncommitted, so a row committed late (number N after N+1 was already pulled) can't be skipped.
 */
export const numberingLock = (c, clinicId) => c.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))', [`seq:${clinicId}`]);
export const pullLock = (c, clinicId) => c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`seq:${clinicId}`]);

/** Run fn inside a transaction on one client. */
export async function inTx(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
