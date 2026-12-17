export const SPECIES = ['DOG', 'CAT', 'BIRD', 'RABBIT', 'REPTILE', 'HAMSTER', 'TURTLE', 'OTHER'] as const;
export const SEXES = ['MALE', 'FEMALE', 'UNKNOWN'] as const;
export const PET_STATUS = ['ACTIVE', 'DECEASED', 'TRANSFERRED'] as const;
/** Patient alerts (schema v6): shown wherever the pet is handled, so the person in front of it sees them first. */
export const ALERT_FLAGS = ['AGGRESSIVE', 'ALLERGY', 'INFECTIOUS', 'DIABETIC', 'HEART', 'EPILEPSY', 'OTHER'] as const;
export const VISIT_TYPES = ['CHECKUP', 'VACCINATION', 'SURGERY', 'EMERGENCY', 'FOLLOW_UP', 'OTHER'] as const;
export const APPT_STATUS = ['REQUESTED', 'SCHEDULED', 'DONE', 'NO_SHOW', 'CANCELLED'] as const;
export const ATTACHMENT_KINDS = ['LAB', 'XRAY', 'PHOTO', 'DOCUMENT', 'OTHER'] as const;
export const PRICE_CATEGORIES = ['CONSULTATION', 'VACCINE', 'SURGERY', 'MEDICATION', 'BOARDING', 'GROOMING', 'OTHER'] as const;
export const INVOICE_STATUS = ['UNPAID', 'PARTIAL', 'PAID', 'VOID'] as const;
export const PAYMENT_METHODS = ['CASH', 'INSTAPAY', 'CARD', 'OTHER'] as const;

export type Species = (typeof SPECIES)[number];
export type Sex = (typeof SEXES)[number];
export type PetStatus = (typeof PET_STATUS)[number];
export type AlertFlag = (typeof ALERT_FLAGS)[number];
export type VisitType = (typeof VISIT_TYPES)[number];
export type ApptStatus = (typeof APPT_STATUS)[number];
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];
export type PriceCategory = (typeof PRICE_CATEGORIES)[number];
export type InvoiceStatus = (typeof INVOICE_STATUS)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** LAB = a lab doctor's account for the lab extranet (server /lab only; never signs in to the app). Schema v24. */
export type Role = 'ADMIN' | 'DOCTOR' | 'ASSISTANT' | 'LAB';
export const URGENCIES = ['ROUTINE', 'SOON', 'EMERGENCY'] as const;
export type Urgency = (typeof URGENCIES)[number];
// Physical examination (schema v19). Each finding is one of these, or null when it wasn't examined.
export const MUCOUS_MEMBRANES = ['PALE', 'PINK', 'RED', 'CONGESTED'] as const;
export const GLAND_STATES = ['NORMAL', 'ENLARGED'] as const;
export const ANAL_GLAND_STATES = ['EMPTY', 'FULL'] as const;
export const NAIL_STATES = ['OK', 'NEEDS_TRIM'] as const;
export const YES_NO = ['NO', 'YES'] as const;
export type MucousMembrane = (typeof MUCOUS_MEMBRANES)[number];
export interface ExamFields {
  bp_systolic: number | null; bp_diastolic: number | null; mucous_membrane: MucousMembrane | null; eyes: string | null;
  skin_coat: string | null; glands: (typeof GLAND_STATES)[number] | null; glands_note: string | null;
  anal_glands: (typeof ANAL_GLAND_STATES)[number] | null; nails: (typeof NAIL_STATES)[number] | null; fleas_ticks: (typeof YES_NO)[number] | null;
}
export const EXAM_KEYS: (keyof ExamFields)[] = ['bp_systolic', 'bp_diastolic', 'mucous_membrane', 'eyes', 'skin_coat', 'glands', 'glands_note', 'anal_glands', 'nails', 'fleas_ticks'];
export type VisitStage = 'WAITING' | 'WITH_VET' | 'DONE';
export const ROLES: Role[] = ['ADMIN', 'DOCTOR', 'ASSISTANT'];
export type Locale = 'ar' | 'en';
/** Eye colour chosen when the pet is created (dogs and cats); drawn on the Vision tab. ODD = two different colours. */
export const EYE_COLORS = ['DARK_BROWN', 'BROWN', 'AMBER', 'HAZEL', 'GOLD', 'COPPER', 'GREEN', 'BLUE', 'ODD'] as const;
export type EyeColor = (typeof EYE_COLORS)[number];
export type ChartKind = 'DENTAL' | 'VISION' | 'BODY';
/** The vet's current finding on one part of a pet's dental or eye chart (pet_chart_marks). */
export interface ChartMark {
  id: string; pet_id: string; chart: ChartKind; part: string; conditions: string | null; severity: number | null;
  shade: string | null; notes: string | null; updated_by: string | null; updated_at: string; updated_by_name?: string | null;
}

export const AVAILABILITY = ['BUSY', 'DND', 'BRB', 'AWAY', 'SURGERY'] as const;
export type Availability = (typeof AVAILABILITY)[number];
export interface User {
  id: string; name: string; email: string; password_hash: string; role: Role; locale: Locale; is_active: number; notify_off?: string | null; must_change_password?: number;
  roles?: string | null;
  /** LAB accounts only: the lab's name, shown with its results (schema v24). */
  lab_name?: string | null;
  job_title?: string | null; phone?: string | null; photo_url?: string | null; availability?: Availability | null; status_note?: string | null;
  /** Rings when an owner calls the clinic from their page (schema v28; the Admin chooses). */
  answers_calls?: number;
}
/**
 * Everything a person is (schema v14: users.roles, e.g. "ADMIN,DOCTOR"). Before v14 there was one role, and an Admin was
 * the clinic's vet (the old VET role), so an Admin without a list counts as Admin and Doctor.
 */
export function userRoles(u: Pick<User, 'role' | 'roles'> | null | undefined): Role[] {
  if (!u) return [];
  const list = (u.roles ?? '').split(',').filter((r): r is Role => (ROLES as string[]).includes(r));
  if (list.length) return ROLES.filter((r) => list.includes(r));
  return u.role === 'ADMIN' ? ['ADMIN', 'DOCTOR'] : [u.role];
}
/** The role that decides permissions: the highest of a person's roles. */
export const highestRole = (roles: Role[]): Role => ROLES.find((r) => roles.includes(r)) ?? 'ASSISTANT';
export interface Owner {
  id: string; full_name: string; phone: string; whatsapp: string | null; email: string | null; address: string | null;
  national_id: string | null; notes: string | null; status: 'ACTIVE' | 'ARCHIVED'; created_at: string;
  /** Secret part of the owner page link (QR code); null = the owner has no page. Schema v6. */
  portal_token: string | null;
  /** Customer ID, e.g. AC-00012 (schema v16). TMP-… until the clinic server gives the real one. */
  code: string | null;
  /** 1 = never send this owner automatic WhatsApp reminders (schema v22). */
  wa_opt_out?: number;
}
export interface Pet {
  id: string; owner_id: string; name: string; species: Species; breed: string | null; sex: Sex; is_neutered: number;
  date_of_birth: string | null; dob_is_estimate: number; color: string | null; eye_color?: EyeColor | null; microchip_no: string | null;
  photo_url: string | null; status: PetStatus; deceased_at: string | null; notes: string | null;
  /** Comma-separated ALERT_FLAGS, and free text (e.g. "penicillin"). Schema v6. */
  alert_flags: string | null; alert_note: string | null;
  recall_sent_at: string | null;
  /** Secret part of the pet's collar tag link (QR on the collar); null = no tag. Schema v18. */
  tag_token?: string | null;
}
export interface Visit extends ExamFields {
  id: string; pet_id: string; vet_id: string | null; visited_at: string; type: VisitType; complaint: string | null;
  weight_kg: number | null; temperature_c: number | null; diagnosis: string | null; treatment_notes: string | null;
  follow_up_at: string | null; invoice_id: string | null;
  stage: VisitStage; urgency: Urgency | null; history: string | null; heart_rate: number | null; resp_rate: number | null;
  intake_notes: string | null; intake_by: string | null; intake_at: string | null;
}
export interface Prescription {
  id: string; visit_id: string; drug: string; dose: string | null; frequency: string | null; duration_days: number | null;
  instructions: string | null;
}
export interface VaccineType { id: string; name: string; species: string; interval_days: number; is_active: number }
export interface Vaccination {
  id: string; pet_id: string; visit_id: string | null; vaccine_type_id: string; administered_at: string;
  next_due_at: string | null; batch_no: string | null; reminder_sent_at: string | null;
}
/** pet_id/owner_id are null for a guest (no record yet; schema v25): the guest_* columns describe them. */
export interface Appointment {
  id: string; pet_id: string | null; owner_id: string | null; scheduled_at: string; duration_min: number; type: VisitType;
  status: ApptStatus; notes: string | null; visit_id: string | null; reminder_sent_at: string | null;
  guest_name?: string | null; guest_phone?: string | null; guest_pet_name?: string | null; guest_species?: string | null;
  source?: 'CLINIC' | 'ONLINE';
}
export interface Attachment {
  id: string; pet_id: string; visit_id: string | null; kind: AttachmentKind; file_url: string; file_name: string;
  mime_type: string | null; size_bytes: number | null; uploaded_by: string | null; created_at: string;
}
export interface PriceItem {
  id: string; name_en: string; name_ar: string; category: PriceCategory; unit_price: number; is_active: number;
  /** Stock (schema v8): count this item; warn on the dashboard at or below low_stock. */
  track_stock: number; low_stock: number | null;
}
export const STOCK_REASONS = ['RESTOCK', 'INVOICE', 'ADJUST'] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
export interface StockMove {
  id: string; price_item_id: string; qty: number; reason: StockReason; invoice_id: string | null; note: string | null; user_id: string | null; at: string;
  batch_no: string | null; expires_at: string | null;
  /** The supplier purchase this restock came from (schema v22). */
  purchase_id?: string | null;
}
/** Someone scanned a pet's collar tag and pressed Alert (schema v18); written by the clinic server. */
export interface FoundReport {
  id: string; pet_id: string; owner_id: string | null; reported_at: string; lat: number | null; lng: number | null; accuracy_m: number | null;
  finder_name: string | null; finder_phone: string | null; message: string | null; status: 'NEW' | 'HANDLED';
  handled_by: string | null; handled_at: string | null;
}
export type RequestKind = 'XRAY' | 'LAB';
export type RequestStatus = 'REQUESTED' | 'DONE' | 'CANCELLED';
/** An X-ray or lab request given to the owner (schema v17). items = ticked keys, comma-separated. */
export interface TestRequest {
  id: string; pet_id: string; visit_id: string | null; kind: RequestKind; items: string | null; other: string | null; notes: string | null;
  status: RequestStatus; requested_by: string | null; requested_at: string; created_at: string;
  /** The request as a PDF (attachments.id, kind DOCUMENT) and what it was made from (requestPdfKey). Schema v20. */
  pdf_id?: string | null; pdf_key?: string | null;
}
export interface LabResult {
  id: string; pet_id: string; visit_id: string | null; taken_at: string; panel: string | null; analyte: string; value: number | null; value_text: string | null;
  unit: string | null; ref_low: number | null; ref_high: number | null; note: string | null; user_id: string | null; created_at: string;
  /** The scanned report it came from, and the request it answers (lab extranet, schema v24). */
  attachment_id?: string | null; request_id?: string | null;
}
/** Schema v26: a form sent to the owner waits (AWAITING), comes back from their page (RECEIVED) and is checked (SIGNED). */
export type ConsentStatus = 'AWAITING' | 'RECEIVED' | 'SIGNED' | 'CANCELLED';
/** How it was signed: on screen, a signed copy staff uploaded, or one the owner uploaded on their page. */
export type ConsentMethod = 'SCREEN' | 'UPLOAD' | 'OWNER_PAGE';
export interface Consent {
  id: string; pet_id: string; visit_id: string | null; procedure: string; anaesthesia: number; estimate: number | null; notes: string | null;
  /** Empty until the owner signs (a form sent to sign at home). signature = PNG data URL, signed on screen only. */
  signer_name: string | null; signature: string | null; signed_at: string | null; user_id: string | null; created_at: string;
  status: ConsentStatus; method: ConsentMethod | null; sent_at: string | null; on_page: number;
  pdf_id: string | null; signed_file_id: string | null; reviewed_by: string | null;
}
export interface Admission {
  id: string; pet_id: string; visit_id: string | null; admitted_at: string; reason: string | null; cage: string | null; vet_id: string | null;
  status: 'IN' | 'OUT'; discharged_at: string | null; discharge_note: string | null; user_id: string | null; created_at: string;
}
export type CareTaskStatus = 'DUE' | 'DONE' | 'SKIPPED';
export interface CareTask {
  id: string; admission_id: string; task: string; due_at: string; status: CareTaskStatus; done_at: string | null; done_by: string | null; note: string | null;
}
export const EXPENSE_CATEGORIES = ['RENT', 'SALARIES', 'SUPPLIES', 'UTILITIES', 'EQUIPMENT', 'MAINTENANCE', 'MARKETING', 'OTHER'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export interface Expense {
  id: string; spent_at: string; category: ExpenseCategory; amount: number; method: PaymentMethod; payee: string | null; note: string | null;
  user_id: string | null; status: 'ACTIVE' | 'VOID'; created_at: string; updated_at: string;
}
export interface Invoice {
  id: string; owner_id: string; pet_id: string | null; visit_id: string | null; number: string; issued_at: string;
  subtotal: number; discount: number; total: number; status: InvoiceStatus; created_by: string | null; notes: string | null;
}
export interface InvoiceItem {
  id: string; invoice_id: string; price_item_id: string | null; description: string; qty: number; unit_price: number; line_total: number;
}
export interface Payment {
  id: string; invoice_id: string; amount: number; method: PaymentMethod; paid_at: string; received_by: string | null; reference: string | null;
}
export interface ClinicSettings {
  id: 1; name_en: string; name_ar: string; logo_url: string | null; phone: string | null; whatsapp: string | null;
  address: string | null; currency: string; locale_default: Locale; receipt_footer: string | null;
  /** Automatic WhatsApp (schema v22): on/off, which reminders (WA_KINDS, comma-separated), from which hour (clinic time). */
  wa_auto?: number; wa_auto_kinds?: string | null; wa_auto_hour?: number | null;
  /** Public booking page /book for people with no record (schema v25). */
  online_booking?: number;
  /** JSON, see src/lib/hours.ts (schema v29). null = the published hours in src/lib/clinic-info.json. */
  working_hours?: string | null;
}
export const VIDEO_CATEGORIES = ['APP', 'LAB'] as const;
export type VideoCategory = (typeof VIDEO_CATEGORIES)[number];
export interface HelpVideo {
  id: string; category: VideoCategory; title: string; description: string | null; file_name: string; mime_type: string | null;
  size_bytes: number | null; status: 'ACTIVE' | 'ARCHIVED'; uploaded_by: string | null; created_at: string; updated_at: string;
}

// Dose calculator and treatment templates (schema v7).
export const DRUG_UNITS = ['ml', 'tablet', 'capsule', 'mg'] as const;
export type DrugUnit = (typeof DRUG_UNITS)[number];
/** One drug in the clinic's own list. dose_mg_kg per dose; concentration = mg per ml / tablet / capsule. */
export interface Drug {
  id: string; name: string; dose_mg_kg: number; concentration: number | null; unit: DrugUnit; max_mg: number | null;
  frequency: string | null; duration_days: number | null; species: string | null; notes: string | null; is_active: number;
  stock_qty: number | null; stock_unit: string | null; low_stock: number | null;
}
export interface TemplateRx { drug: string; dose: string; frequency: string; duration_days: string; instructions: string }
export interface TreatmentTemplate {
  id: string; name: string; diagnosis: string | null; treatment_notes: string | null; prescriptions: string | null;
  is_active: number; created_by: string | null; owner_note: string | null;
}

// Prepaid packages (schema v22). items is JSON: PackageItem[]; key stays the same when the Admin renames a line.
export interface PackageItem { key: string; label: string; qty: number; vaccine_type_id?: string | null }
export interface PackageType {
  id: string; name: string; species: string | null; price: number; valid_days: number | null; items: string; notes: string | null; is_active: number;
}
export interface PetPackage {
  id: string; pet_id: string; owner_id: string; package_type_id: string | null; name: string; items: string; price: number;
  started_at: string; expires_at: string | null; invoice_id: string | null; status: 'ACTIVE' | 'CANCELLED'; sold_by: string | null; notes: string | null;
  created_at: string;
}
export interface PackageUse {
  id: string; pet_package_id: string; item_key: string; visit_id: string | null; used_at: string; user_id: string | null; note: string | null;
  status: 'ACTIVE' | 'VOID';
}

// Suppliers and purchases (schema v22, Admin).
export interface Supplier { id: string; name: string; phone: string | null; notes: string | null; is_active: number }
export interface Purchase {
  id: string; supplier_id: string; purchased_at: string; reference: string | null; total: number; notes: string | null;
  status: 'ACTIVE' | 'VOID'; user_id: string | null; created_at: string;
}
export interface PurchaseItem {
  id: string; purchase_id: string; price_item_id: string | null; description: string; qty: number; unit_cost: number; line_total: number;
  batch_no: string | null; expires_at: string | null;
}
export interface SupplierPayment {
  id: string; supplier_id: string; purchase_id: string | null; paid_at: string; amount: number; method: PaymentMethod; reference: string | null;
  note: string | null; status: 'ACTIVE' | 'VOID'; user_id: string | null; created_at: string;
}

// Automatic WhatsApp (schema v22): which reminders the clinic server sends by itself, and its log (server-written).
export const WA_KINDS = ['VACCINE', 'APPOINTMENT'] as const;
export type WaKind = (typeof WA_KINDS)[number];
export interface WaMessage {
  id: string; kind: string; owner_id: string | null; pet_id: string | null; ref_id: string | null; phone: string | null; template: string | null;
  status: 'SENT' | 'FAILED' | 'SKIPPED'; error: string | null; wa_id: string | null; sent_at: string;
}
