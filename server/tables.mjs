// Tables the clinic server stores and syncs. Must equal SYNC_TABLES in src/db/schema.ts
// (scripts/sync-test.mjs checks this). File and video bytes travel separately (/api/files, /api/videos).
export const SYNC_TABLES = [
  'clinic_settings', 'users', 'owners', 'pets', 'visits', 'prescriptions', 'vaccine_types', 'vaccinations',
  'appointments', 'attachments', 'price_items', 'invoices', 'invoice_items', 'payments', 'help_videos', 'audit_log',
];

/** Only these may be hard-deleted, and only as part of editing their visit / invoice (CLAUDE.md data rules). */
export const DELETABLE = new Set(['prescriptions', 'invoice_items']);
