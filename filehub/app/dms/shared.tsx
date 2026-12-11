"use client";

import { filehubUrl } from "../workspace-runtime";
import type { ApiClient } from "../portal-ui";
import type { FieldDefinition, DynamicValues } from "../../server/dms/dynamic-metadata";
import type { CodeConfiguration, CodeSegment } from "../../server/dms/document-codes";
import { commonFieldLabels, commonFieldRule, type FormRules, type CommonField } from "../../server/dms/form-rules";
import { DocumentTypePicker } from "./document-type-picker";
import { ErpCompanyPicker } from "./erp-company-picker";
import type { CompanySnapshot } from "../../server/dms/company-snapshot";
export type { CodeConfiguration, CodeSegment };
export type { FieldDefinition, DynamicValues };
export type TypeSchema = { id: string; version: number; fields: FieldDefinition[]; formRules?: FormRules };
export type DocumentTypeDefinition = { id: string; name: string; active: boolean; currentVersion: number; schema: TypeSchema };
export type CodeSchema = { id: string; version: number; configuration: CodeConfiguration };
export type DocumentCodeDefinition = { id: string; name: string; typeId: string | null; type: { id: string; name: string } | null; active: boolean; currentVersion: number; schema: CodeSchema };
export function selectedCodeDefinition(definitions: DocumentCodeDefinition[], type: string) { return definitions.find((definition) => definition.active && definition.type?.name === type) ?? definitions.find((definition) => definition.active && !definition.typeId); }

// Belge Merkezi istemci tipleri, etiketleri ve ortak form parçaları.

export type DmsSettings = {
  readingFlowsEnabled?: boolean;
  serverProcessing?: boolean;
  maxDocumentBytes: number;
  documentTypes: string[];
  typeDefinitions?: DocumentTypeDefinition[];
  codeDefinitions?: DocumentCodeDefinition[];
  canManageDocumentTypes?: boolean;
  accept: string;
  contractReviewConfigured: boolean;
  contractReviewEnabled: boolean;
  contractUserKeyAllowed: boolean;
  contractModel: string;
  gmailIntakeSpaceId: string | null;
  gmailIntakeEnabled: boolean;
  confidentialityLevels?: Array<{ value: Confidentiality; label: string; rank: number }>;
  separationOfDuties?: boolean;
  /** Belge kabul yapay zekâ sınıflandırması: anahtar tanımlı mı, ayar açık mı, hangi model. */
  aiClassification?: { configured: boolean; enabled: boolean; model: string };
};

export type SpaceKind = "SHARED" | "PERSONAL" | "INTAKE";
export type SpaceOption = {
  id: string;
  name: string;
  kind?: SpaceKind;
  department?: string | null;
  permissions?: string[];
  isOwner?: boolean;
  membershipAccess?: { permissions: string[]; isOwner: boolean };
  closedAt?: string | null;
  provisioningStatus?: string;
};

export type DocumentStatus = "DRAFT" | "REVIEW" | "CONTROL_PENDING" | "APPROVAL_PENDING" | "APPROVED" | "REJECTED" | "RETURNED" | "IN_REVISION" | "CANCELLED" | "ARCHIVED";
export type Confidentiality = "PUBLIC" | "INTERNAL" | "RESTRICTED" | "CONFIDENTIAL" | "TOP_SECRET";
type ProcessingStatus = "QUEUED" | "PROCESSING" | "READY" | "FAILED";
type DecisionAction = "SUBMIT" | "FORWARD" | "ASSIGN" | "CONTROL" | "APPROVE" | "REJECT" | "RETURN" | "REVISE" | "CANCEL" | "ARCHIVE" | "RESTORE" | "TRANSFER";

/** Sunucunun izin verdiği belge işlemleri; arayüz düğmeleri yalnız bu listeye bağlanır (server/access/catalog.ts). */
export type DocumentActionKey =
  | "view" | "view_history" | "download" | "print" | "edit" | "delete" | "submit" | "forward" | "assign" | "comment"
  | "review" | "control" | "return" | "approve" | "reject" | "cancel" | "revise" | "archive" | "restore" | "share" | "manage_access" | "manage_relations" | "transfer";

export type DocumentMetadata = {
  typeSchemaId?: string | null;
  dynamicMetadata?: DynamicValues;
  title: string;
  number: string;
  externalNumber?: string;
  externalIssuer?: string;
  codeDepartment?: string;
  numberReason?: string;
  numberSchemaId?: string;
  type: string;
  project: string;
  company: string;
  companySnapshot?: CompanySnapshot | null;
  documentDate: string;
  expiry: string;
  confidentiality: Confidentiality;
  tags: string;
  notes: string;
};

export type DocumentCore = DocumentMetadata & {
  codeSchemaId?: string | null;
  codeSchema?: CodeSchema | null;
  typeSchema?: TypeSchema | null;
  id: string;
  spaceId: string;
  status: DocumentStatus;
  currentVersionId: string | null;
  releasedVersionId: string | null;
  receivedAt?: string | null;
  publishedAt?: string | null;
  revision: number;
  hold: boolean;
  createdById: string;
  assigneeId: string | null;
  workflowId: string | null;
  workflowStep: number;
  cancelReason?: string;
  createdAt: string;
  updatedAt: string;
};

type VersionSummary = { id: string; filename: string; mime: string; size: string; pageCount: number; processing: ProcessingStatus; error: string };
export type VersionRow = VersionSummary & {
  codeSchemaId?: string | null;
  codeSchema?: CodeSchema | null;
  typeSchema?: TypeSchema | null;
  documentId: string;
  sequence: number;
  sha256: string;
  metadata: DocumentMetadata;
  processor: string;
  createdAt: string;
  createdBy?: { id: string; displayName: string };
};
type DocumentRow = DocumentCore & {
  currentVersion: VersionSummary | null;
  space: { id: string; name: string; kind: SpaceKind; department?: string | null };
  assignee?: { id: string; displayName: string } | null;
  matchPage: number | null;
  excerpt: string | null;
  mine?: boolean;
};
export type DocumentList = { documents: DocumentRow[]; total: number; page: number; pages: number; nextCursor: string | null };
export type DocumentStats = { total: number; review: number; assigned?: number; returned?: number; pages: number; bytes: string; expiring: number; pending: number; archived: number; cancelled?: number };
export type DecisionRow = {
  id: string;
  action: DecisionAction;
  reason: string;
  versionId: string;
  createdAt: string;
  actor: { id: string; displayName: string };
  targetUser?: { id: string; displayName: string } | null;
  fromStatus?: DocumentStatus | null;
  toStatus?: DocumentStatus | null;
  onBehalfOfUserId?: string | null;
};
export type CommentRow = { id: string; kind: "NOTE" | "OPINION" | "RETURN" | "DECISION"; body: string; createdAt: string; author: { id: string; displayName: string }; version?: { sequence: number } | null };
export type GrantRow = { id: string; permissions: string[]; clearance: number; reason: string; expiresAt: string | null; createdAt: string; user: { id: string; username: string; displayName: string }; grantedBy?: { id: string; displayName: string } | null };
export type WorkflowStepView = { order: number; name: string; status: DocumentStatus; permission: string; roleKey: string | null; roleName: string | null };
export type WorkflowView = { governed: boolean; workflow: { id: string; key: string; name: string } | null; steps: WorkflowStepView[]; currentStep: number; currentStepName: string | null };
export type AccessRoleView = { roleKey: string; roleName: string; unitName: string | null; clearance: number; viaDelegation: { fromDisplayName: string; endsAt: string } | null };
export type AccessSummary = {
  flowPreview?: boolean;
  actions: DocumentActionKey[];
  permissions: string[];
  isOwner: boolean;
  governed: boolean;
  unitId: string | null;
  separationOfDuties: boolean;
  isCreator: boolean;
  roles: AccessRoleView[];
  workflow: WorkflowView;
};
/** Departmanlar arası yönlendirme hedefi (`GET /api/dms/documents/:id/transfer-targets`). */
export type TransferTarget = { id: string; name: string; department: string | null; unit: string | null };
/** Görev atama / havale adayı; `unit` gruplama için birim adıdır (birimsiz adaylarda null, kullanıcı dizininde yok). */
export type AssigneeCandidate = { id: string; username: string; displayName: string; roles: string[]; unit?: string | null };
export type IntakeRecordRow = {
  id: string;
  source: "UPLOAD" | "GMAIL";
  predictedType: string;
  confidence: number;
  reason: string;
  /** Tahmini üreten yöntem: model ("ai") veya anahtar kelime kuralları ("rules"). */
  classifier?: "ai" | "rules";
  status: "PENDING" | "NEEDS_REVIEW" | "ROUTED";
  targetSpaceId: string | null;
  targetSpace?: { id: string; name: string } | null;
};
export type DocumentDetail = {
  document: DocumentCore;
  currentVersion: VersionRow | null;
  versions: VersionRow[];
  decisions: DecisionRow[];
  comments: CommentRow[];
  grants: GrantRow[];
  assignee: { id: string; displayName: string } | null;
  intake: IntakeRecordRow | null;
  reviewCount: number;
  permissions: string[];
  isOwner: boolean;
  space: { id: string; name: string; kind: SpaceKind; closedAt: string | null; department?: string | null };
  access: AccessSummary;
};
export type PageRow = { number: number; text: string; confidence: number | null };
export type JobRow = {
  id: string;
  status: ProcessingStatus;
  attempts: number;
  error: string;
  createdAt: string;
  versionId: string;
  filename: string;
  mime: string;
  sequence: number;
  documentId: string;
  title: string;
  spaceId: string;
  isCurrent: boolean;
  canProcess: boolean;
  leaseUntil: string | null;
  nextAttemptAt: string;
  deadLetterAt: string | null;
};
export type JobList = { jobs: JobRow[]; total: number; page: number; pages: number; nextCursor: string | null };
export type RoutingResult = {
  status: "not_intake" | "manual" | "pending" | "needs_review" | "routed";
  type?: string;
  confidence?: number;
  reason?: string;
  targetSpaceId?: string;
  versionId?: string;
};
export type ProcessingResponse = { ok: boolean; alreadyProcessed: boolean; pages: number; routing: RoutingResult | null };
export type ActivityRow = {
  id: string;
  action: string;
  objectName?: string | null;
  outcome?: string;
  createdAt: string;
  user?: { id: string; displayName: string } | null;
  metadata?: Record<string, unknown> | null;
  actorRole?: string | null;
  documentVersion?: number | null;
  previousStatus?: string | null;
  nextStatus?: string | null;
  reason?: string | null;
  onBehalfOfUserId?: string | null;
};

export const statusLabels: Record<DocumentStatus, string> = {
  DRAFT: "Taslak",
  REVIEW: "İncelemede",
  CONTROL_PENDING: "Kontrol bekliyor",
  APPROVAL_PENDING: "Onay bekliyor",
  APPROVED: "Onaylı",
  REJECTED: "Reddedildi",
  RETURNED: "İade edildi",
  IN_REVISION: "Revizyonda",
  CANCELLED: "İptal edildi",
  ARCHIVED: "Arşivde",
};
export const pendingStatuses: DocumentStatus[] = ["REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING"];
export const processingLabels: Record<ProcessingStatus, string> = { QUEUED: "İşleme bekliyor", PROCESSING: "İşleniyor", READY: "Aranabilir", FAILED: "İşleme hatası" };
export const decisionLabels: Record<DecisionAction, string> = {
  SUBMIT: "Onaya gönderildi",
  FORWARD: "Havale edildi",
  ASSIGN: "Görev atandı",
  CONTROL: "Kontrol edildi",
  APPROVE: "Onaylandı",
  REJECT: "Reddedildi",
  RETURN: "İade edildi",
  REVISE: "Revizyon başlatıldı",
  CANCEL: "İptal edildi",
  ARCHIVE: "Arşivlendi",
  RESTORE: "Arşivden çıkarıldı",
  TRANSFER: "Başka departmana yönlendirildi",
};
export const confidentialityLabels: Record<Confidentiality, string> = { PUBLIC: "Genel", INTERNAL: "Birim içi", RESTRICTED: "Kısıtlı", CONFIDENTIAL: "Gizli", TOP_SECRET: "Çok gizli" };
export const confidentialityOptions: Array<{ value: Confidentiality; label: string; hint: string }> = [
  { value: "PUBLIC", label: "Genel", hint: "Kurum genelinde görülebilir" },
  { value: "INTERNAL", label: "Birim içi", hint: "Birim çalışanları" },
  { value: "RESTRICTED", label: "Kısıtlı", hint: "Sorumlu, uzman ve müdür" },
  { value: "CONFIDENTIAL", label: "Gizli", hint: "Gizli belge yetkisi olanlar" },
  { value: "TOP_SECRET", label: "Çok gizli", hint: "Yalnız özel yetki ve erişim verilenler" },
];
export const actionLabels: Record<DocumentActionKey, string> = {
  manage_relations: "Belge ilişkilerini yönet",
  view: "Görüntüle",
  view_history: "Geçmişi görüntüle",
  download: "İndir",
  print: "Yazdır",
  edit: "Düzenle",
  delete: "Taslağı sil",
  submit: "İncelemeye gönder",
  forward: "Havale et",
  assign: "Görev ata",
  comment: "Not ekle",
  review: "Görüş bildir",
  control: "Kontrol edildi",
  return: "İade et",
  approve: "Onayla",
  reject: "Reddet",
  cancel: "İptal et",
  revise: "Revizyon oluştur",
  archive: "Arşivle",
  restore: "Arşivden çıkar",
  share: "Paylaş",
  manage_access: "Erişimi yönet",
  transfer: "Departmana yönlendir",
};
export const intakeStatusLabels: Record<IntakeRecordRow["status"], string> = { PENDING: "Metin çıkarımı bekliyor", NEEDS_REVIEW: "Kontrol gerekli", ROUTED: "Yönlendirildi" };

export const fallbackDocumentTypes = ["Sözleşme", "Kalite sertifikası", "Teknik çizim", "Fatura", "Personel belgesi", "Satın alma talebi", "Prosedür", "Yazışma", "Diğer"];
export const fallbackAccept = ".pdf,.docx,.txt,.csv,.png,.jpg,.jpeg,.webp";

export const emptyMetadata: DocumentMetadata = { title: "", number: "", externalNumber: "", externalIssuer: "", type: "Diğer", project: "", company: "", documentDate: "", expiry: "", confidentiality: "INTERNAL", tags: "", notes: "" };

export type MetadataField = keyof Omit<DocumentMetadata, "typeSchemaId" | "dynamicMetadata" | "numberSchemaId" | "companySnapshot">;
/** Sunucudaki kural tabanlı belge bilgisi önerisi (`POST /api/dms/suggestions`, `GET /api/dms/documents/:id/suggestions`). */
export type MetadataSuggestions = { fields: Partial<DocumentMetadata>; reasons: Partial<Record<MetadataField, string>>; typeConfidence: number; method: string };

export const metadataFieldLabels: Record<MetadataField, string> = {
  title: "Belge başlığı", type: "Belge türü", number: "Belge numarası", project: "Proje", company: "Firma / ilgili taraf",
  documentDate: "Belge tarihi", expiry: "Son geçerlilik tarihi", confidentiality: "Gizlilik seviyesi", tags: "Etiketler", notes: "Açıklama",
  externalNumber: commonFieldLabels.externalNumber, externalIssuer: commonFieldLabels.externalIssuer,
  codeDepartment: "Kod departmanı", numberReason: "Manuel numara gerekçesi",
};

/** Dosya adını okunabilir başlığa çevirir (sunucudaki titleFromFilename ile aynı kural). */
export function titleFromFilename(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 250) || "Belge";
}

/**
 * Önerileri yalnız kullanıcının elle değiştirmediği ve hâlâ boş/varsayılan olan alanlara uygular; başlık için
 * (dosya adından üretilen geçici değer olduğundan) mevcut değer de değiştirilebilir. Uygulanan alanları döndürür.
 */
export function applySuggestions(current: DocumentMetadata, suggestions: MetadataSuggestions, touched: Set<string>, types: string[]): { next: DocumentMetadata; applied: MetadataField[] } {
  const next: Record<string, unknown> = { ...current };
  const applied: MetadataField[] = [];
  for (const [key, value] of Object.entries(suggestions.fields) as Array<[MetadataField, string | undefined]>) {
    // Older API consumers still receive number; current forms keep source identifiers separate.
    if (key === "number" && suggestions.fields.externalNumber) continue;
    if (!value || touched.has(key) || current[key] === value) continue;
    const replaceable = key === "title" ? true : key === "type" ? current.type === "Diğer" : key === "confidentiality" ? current.confidentiality === "INTERNAL" : !current[key];
    if (!replaceable || (key === "type" && !types.includes(value))) continue;
    next[key] = value;
    applied.push(key);
  }
  if (next.type !== current.type) { next.typeSchemaId = undefined; next.dynamicMetadata = {}; }
  return { next: next as DocumentMetadata, applied };
}

export function metadataOf(document: DocumentMetadata): DocumentMetadata {
  return {
    title: document.title,
    number: document.number,
    externalNumber: document.externalNumber ?? "",
    externalIssuer: document.externalIssuer ?? "",
    codeDepartment: document.codeDepartment ?? "",
    type: document.type,
    project: document.project,
    company: document.company,
    companySnapshot: document.companySnapshot ?? null,
    documentDate: document.documentDate,
    expiry: document.expiry,
    confidentiality: document.confidentiality,
    tags: document.tags,
    notes: document.notes,
    typeSchemaId: document.typeSchemaId,
    dynamicMetadata: document.dynamicMetadata ?? {},
  };
}

export function documentFileUrl(documentId: string, versionId?: string | null, inline = false): string {
  const params = new URLSearchParams();
  if (versionId) params.set("version", versionId);
  if (inline) params.set("disposition", "inline");
  const query = params.toString();
  return filehubUrl(`/api/dms/documents/${documentId}/file${query ? `?${query}` : ""}`);
}

/** Sunucudaki sürüm dosyasını tarayıcıya alır (yeniden işleme ve OCR için). */
export async function fetchVersionFile(documentId: string, versionId: string, filename: string, mime: string): Promise<File> {
  const response = await fetch(documentFileUrl(documentId, versionId), { credentials: "include" });
  if (!response.ok) throw new Error("Belge dosyası alınamadı.");
  return new File([await response.blob()], filename, { type: mime });
}

/** Eski alan izinlerinden yükleme hedefleri; sunucudaki `/api/dms/upload-targets` rol tabanlı hedefleri de ekler. */
export function uploadableSpaces(spaces: SpaceOption[]): SpaceOption[] {
  return spaces.filter((space) => space.permissions?.includes("UPLOAD") && !space.closedAt && (space.provisioningStatus ?? "ACTIVE") === "ACTIVE");
}

export function DocumentStatusPill({ status }: { status: DocumentStatus }) {
  return <span className={`dms-pill ${status.toLowerCase()}`}><i />{statusLabels[status] ?? status}</span>;
}

export function MetadataFields({ api, data, onChange, types, definitions = [], codeDefinitions = [], systemAdmin = false, originalNumber = "", pinnedSchema, disabled, showProject = true, searchableType = false }: { api?: ApiClient; data: DocumentMetadata; onChange: (next: DocumentMetadata, field: MetadataField) => void; types: string[]; definitions?: DocumentTypeDefinition[]; codeDefinitions?: DocumentCodeDefinition[]; systemAdmin?: boolean; originalNumber?: string; pinnedSchema?: TypeSchema | null; disabled?: boolean; showProject?: boolean; searchableType?: boolean }) {
  const codeDefinition = selectedCodeDefinition(codeDefinitions, data.type);
  const configuration = codeDefinition?.schema.configuration;
  const codeDepartment = configuration?.segments.find((segment) => segment.kind === "DEPARTMENT");
  const manualAllowed = !configuration || configuration.manualPolicy === "ALLOW" || (configuration.manualPolicy === "ADMIN_ONLY" && systemAdmin);
  const manualOverride = Boolean(data.number && data.number !== originalNumber);
  const change = (key: MetadataField, value: string) => onChange({ ...data, [key]: value, ...(key === "company" ? { companySnapshot: null } : {}), ...(key === "number" ? { numberSchemaId: codeDefinition?.schema.id } : {}) }, key);
  const current = definitions.find((definition) => definition.name === data.type);
  const schema = pinnedSchema && data.typeSchemaId === pinnedSchema.id ? pinnedSchema : current?.schema;
  const values = data.dynamicMetadata ?? {};
  const setDynamic = (key: string, value: string | number | boolean | string[] | undefined) => {
    const next = { ...values };
    if (value === undefined || value === "") delete next[key]; else next[key] = value;
    onChange({ ...data, typeSchemaId: schema?.id, dynamicMetadata: next }, "type");
  };
  return <div className="dms-form-grid">
    <label className="span-two">Belge başlığı *<input className="dms-input" name="title" required maxLength={250} disabled={disabled} value={data.title} onChange={(event) => change("title", event.target.value)} placeholder="Örn. Ray bağlantı elemanları kalite sertifikası" /></label>
    {searchableType ? <DocumentTypePicker types={types} value={data.type} disabled={disabled} onChange={(type) => onChange(type === data.type ? data : { ...data, type, typeSchemaId: definitions.find((definition) => definition.name === type)?.schema.id, dynamicMetadata: {} }, "type")} />
      : <label>Belge türü *<select className="dms-select" name="type" disabled={disabled} value={data.type} onChange={(event) => onChange({ ...data, type: event.target.value, typeSchemaId: definitions.find((type) => type.name === event.target.value)?.schema.id, dynamicMetadata: {} }, "type")}>{[...new Set([...types, data.type])].map((type) => <option key={type} value={type}>{type}</option>)}</select></label>}
    <label>Belge numarası<input className="dms-input" name="number" maxLength={80} disabled={disabled || !manualAllowed} value={data.number} onChange={(event) => change("number", event.target.value)} placeholder="Boşsa merkezi şemadan oluşturulur" /><small>{codeDefinition ? `${codeDefinition.name} · kod şeması v${codeDefinition.schema.version}${manualAllowed ? "" : " · yalnız otomatik numara"}` : "Mevcut numara şema değişince korunur."}</small></label>
    {codeDepartment?.kind === "DEPARTMENT" && <label>Kod departmanı *<select className="dms-select" name="codeDepartment" disabled={disabled} required={!originalNumber && !manualOverride} value={data.codeDepartment ?? ""} onChange={(event) => change("codeDepartment", event.target.value)}><option value="">Departman seçin</option>{[...new Set([...Object.keys(codeDepartment.values), ...(data.codeDepartment ? [data.codeDepartment] : [])])].map((department) => <option key={department}>{department}</option>)}</select><small>Kod sınıflandırmasıdır; hedef alana erişim yetkisi vermez.</small></label>}
    {manualOverride && manualAllowed && <label className="span-two">Manuel numara gerekçesi{configuration?.requireManualReason ? " *" : ""}<input className="dms-input" name="numberReason" maxLength={1000} required={configuration?.requireManualReason} disabled={disabled} value={data.numberReason ?? ""} onChange={(event) => change("numberReason", event.target.value)} /></label>}
    {(Object.keys(commonFieldLabels) as CommonField[]).map((field) => {
      const rule = commonFieldRule(schema?.formRules, field);
      if (!rule.visible || (field === "project" && !showProject && !rule.required)) return null;
      const label = `${commonFieldLabels[field]}${rule.required ? " *" : ""}`;
      return <label key={field} className={field === "notes" ? "span-two" : undefined}>{label}{field === "notes"
        ? <textarea className="dms-textarea" name={field} maxLength={4000} required={rule.required} disabled={disabled} value={data[field] ?? ""} onChange={(event) => change(field, event.target.value)} />
        : <input className="dms-input" name={field} type={field === "documentDate" || field === "expiry" ? "date" : "text"} maxLength={field === "externalNumber" ? 120 : field === "tags" ? 500 : 250} required={rule.required} disabled={disabled} value={data[field] ?? ""} onChange={(event) => change(field, event.target.value)} />}</label>;
    })}
    <label>Gizlilik seviyesi<select className="dms-select" name="confidentiality" disabled={disabled} value={data.confidentiality} onChange={(event) => change("confidentiality", event.target.value)}>{confidentialityOptions.map((option) => <option key={option.value} value={option.value}>{option.label} · {option.hint}</option>)}</select></label>
    {schema && <p className="span-two dms-muted">{data.type} alan şeması · sürüm {schema.version}{schema.id !== current?.schema.id ? " · Bu belgenin korunmuş şeması" : ""}</p>}
    {current && data.typeSchemaId && current.schema.id !== data.typeSchemaId && <button type="button" className="secondary-button span-two" disabled={disabled} onClick={() => onChange({ ...data, typeSchemaId: current.schema.id, dynamicMetadata: Object.fromEntries(Object.entries(values).filter(([key]) => current.schema.fields.some((field) => field.key === key))) }, "type")}>Güncel alan şemasına geç</button>}
    {api && commonFieldRule(schema?.formRules, "company").visible && <ErpCompanyPicker api={api} snapshot={data.companySnapshot} disabled={disabled} onSelect={(snapshot) => onChange({ ...data, company: snapshot?.name ?? data.company, companySnapshot: snapshot }, "company")} />}
    <DynamicMetadataFields fields={schema?.fields ?? []} values={values} onChange={setDynamic} disabled={disabled} />
  </div>;
}

/** Shared typed controls for document metadata and optional exact-match search filters. */
export function DynamicMetadataFields({ fields, values, onChange: setDynamic, disabled }: { fields: FieldDefinition[]; values: DynamicValues; onChange: (key: string, value: DynamicValues[string] | undefined) => void; disabled?: boolean }) {
  return <>{fields.map((field) => <label key={field.key} className={field.kind === "LONG_TEXT" ? "span-two" : undefined}>{field.label}{field.required ? " *" : ""}
      {field.kind === "LONG_TEXT" ? <textarea className="dms-textarea" name={`dynamicMetadata.${field.key}`} value={String(values[field.key] ?? "")} maxLength={field.maxLength} required={field.required} disabled={disabled} onChange={(event) => setDynamic(field.key, event.target.value)} />
        : field.kind === "BOOLEAN" ? <select className="dms-select" name={`dynamicMetadata.${field.key}`} value={values[field.key] === undefined ? "" : String(values[field.key])} required={field.required} disabled={disabled} onChange={(event) => setDynamic(field.key, event.target.value === "" ? undefined : event.target.value === "true")}><option value="">Seçin</option><option value="true">Evet</option><option value="false">Hayır</option></select>
          : field.kind === "SELECT" || field.kind === "MULTI_SELECT" ? <select className="dms-select" name={`dynamicMetadata.${field.key}`} multiple={field.kind === "MULTI_SELECT"} value={field.kind === "MULTI_SELECT" ? (Array.isArray(values[field.key]) ? values[field.key] as string[] : []) : String(values[field.key] ?? "")} required={field.required} disabled={disabled} onChange={(event) => setDynamic(field.key, field.kind === "MULTI_SELECT" ? Array.from(event.target.selectedOptions, (option) => option.value) : event.target.value)}>{field.kind === "SELECT" && <option value="">Seçin</option>}{field.options.map((option) => <option key={option}>{option}</option>)}</select>
            : <input className="dms-input" name={`dynamicMetadata.${field.key}`} type={field.kind === "NUMBER" ? "number" : field.kind === "DATE" ? "date" : "text"} value={String(values[field.key] ?? "")} min={field.kind === "NUMBER" ? field.min : undefined} max={field.kind === "NUMBER" ? field.max : undefined} step={field.kind === "NUMBER" ? "any" : undefined} maxLength={field.maxLength} required={field.required} disabled={disabled} onChange={(event) => setDynamic(field.key, field.kind === "NUMBER" ? (event.target.value === "" ? undefined : Number(event.target.value)) : event.target.value)} />}
      {field.sensitive && <small>Hassas bilgi; denetim izinde değer gizlenir.</small>}
    </label>)}</>;
}

export function InlineNotice({ kind, children }: { kind: "info" | "error" | "success"; children: React.ReactNode }) {
  return <div className={`dms-notice ${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

export async function postJson<T>(api: ApiClient, path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: JSON.stringify(body) });
}
