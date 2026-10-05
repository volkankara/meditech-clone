"use client";

import type { ApiClient } from "../portal-ui";

// Belge Merkezi istemci tipleri, etiketleri ve ortak form parçaları.

export type DmsSettings = {
  maxDocumentBytes: number;
  documentTypes: string[];
  accept: string;
  contractReviewConfigured: boolean;
  contractModel: string;
  gmailIntakeSpaceId: string | null;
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
  | "review" | "control" | "return" | "approve" | "reject" | "cancel" | "revise" | "archive" | "restore" | "share" | "manage_access" | "transfer";

export type DocumentMetadata = {
  title: string;
  number: string;
  type: string;
  project: string;
  company: string;
  documentDate: string;
  expiry: string;
  confidentiality: Confidentiality;
  tags: string;
  notes: string;
};

export type DocumentCore = DocumentMetadata & {
  id: string;
  spaceId: string;
  status: DocumentStatus;
  currentVersionId: string | null;
  releasedVersionId: string | null;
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
export type DocumentList = { documents: DocumentRow[]; total: number; page: number; pages: number };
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
};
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

export const emptyMetadata: DocumentMetadata = { title: "", number: "", type: "Diğer", project: "", company: "", documentDate: "", expiry: "", confidentiality: "INTERNAL", tags: "", notes: "" };

export type MetadataField = keyof DocumentMetadata;
/** Sunucudaki kural tabanlı belge bilgisi önerisi (`POST /api/dms/suggestions`, `GET /api/dms/documents/:id/suggestions`). */
export type MetadataSuggestions = { fields: Partial<DocumentMetadata>; reasons: Partial<Record<MetadataField, string>>; typeConfidence: number; method: string };

export const metadataFieldLabels: Record<MetadataField, string> = {
  title: "Belge başlığı", type: "Belge türü", number: "Belge numarası", project: "Proje", company: "Firma / ilgili taraf",
  documentDate: "Belge tarihi", expiry: "Son geçerlilik tarihi", confidentiality: "Gizlilik seviyesi", tags: "Etiketler", notes: "Açıklama",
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
  const next: Record<string, string> = { ...current };
  const applied: MetadataField[] = [];
  for (const [key, value] of Object.entries(suggestions.fields) as Array<[MetadataField, string | undefined]>) {
    if (!value || touched.has(key) || current[key] === value) continue;
    const replaceable = key === "title" ? true : key === "type" ? current.type === "Diğer" : key === "confidentiality" ? current.confidentiality === "INTERNAL" : !current[key];
    if (!replaceable || (key === "type" && !types.includes(value))) continue;
    next[key] = value;
    applied.push(key);
  }
  return { next: next as DocumentMetadata, applied };
}

export function metadataOf(document: DocumentMetadata): DocumentMetadata {
  return {
    title: document.title,
    number: document.number,
    type: document.type,
    project: document.project,
    company: document.company,
    documentDate: document.documentDate,
    expiry: document.expiry,
    confidentiality: document.confidentiality,
    tags: document.tags,
    notes: document.notes,
  };
}

export function documentFileUrl(documentId: string, versionId?: string | null, inline = false): string {
  const params = new URLSearchParams();
  if (versionId) params.set("version", versionId);
  if (inline) params.set("disposition", "inline");
  const query = params.toString();
  return `/api/dms/documents/${documentId}/file${query ? `?${query}` : ""}`;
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

export function MetadataFields({ data, onChange, types, disabled }: { data: DocumentMetadata; onChange: (next: DocumentMetadata, field: MetadataField) => void; types: string[]; disabled?: boolean }) {
  const change = (key: MetadataField, value: string) => onChange({ ...data, [key]: value }, key);
  return <div className="dms-form-grid">
    <label className="span-two">Belge başlığı *<input className="dms-input" name="title" required maxLength={250} disabled={disabled} value={data.title} onChange={(event) => change("title", event.target.value)} placeholder="Örn. Ray bağlantı elemanları kalite sertifikası" /></label>
    <label>Belge türü *<select className="dms-select" name="type" disabled={disabled} value={data.type} onChange={(event) => change("type", event.target.value)}>{types.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
    <label>Belge numarası<input className="dms-input" name="number" maxLength={80} disabled={disabled} value={data.number} onChange={(event) => change("number", event.target.value)} placeholder="Boşsa otomatik oluşturulur" /></label>
    <label>Proje<input className="dms-input" name="project" maxLength={250} disabled={disabled} value={data.project} onChange={(event) => change("project", event.target.value)} placeholder="Proje adı veya kodu" /></label>
    <label>Firma / ilgili taraf<input className="dms-input" name="company" maxLength={250} disabled={disabled} value={data.company} onChange={(event) => change("company", event.target.value)} placeholder="Firma adı" /></label>
    <label>Belge tarihi<input className="dms-input" name="documentDate" type="date" disabled={disabled} value={data.documentDate} onChange={(event) => change("documentDate", event.target.value)} /></label>
    <label>Son geçerlilik tarihi<input className="dms-input" name="expiry" type="date" disabled={disabled} value={data.expiry} onChange={(event) => change("expiry", event.target.value)} /></label>
    <label>Gizlilik seviyesi<select className="dms-select" name="confidentiality" disabled={disabled} value={data.confidentiality} onChange={(event) => change("confidentiality", event.target.value)}>{confidentialityOptions.map((option) => <option key={option.value} value={option.value}>{option.label} · {option.hint}</option>)}</select></label>
    <label>Etiketler<input className="dms-input" name="tags" maxLength={500} disabled={disabled} value={data.tags} onChange={(event) => change("tags", event.target.value)} placeholder="Virgülle ayırın" /></label>
    <label className="span-two">Açıklama<textarea className="dms-textarea" name="notes" maxLength={4000} disabled={disabled} value={data.notes} onChange={(event) => change("notes", event.target.value)} placeholder="Belge hakkında notlar" /></label>
  </div>;
}

export function InlineNotice({ kind, children }: { kind: "info" | "error" | "success"; children: React.ReactNode }) {
  return <div className={`dms-notice ${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

export async function postJson<T>(api: ApiClient, path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: JSON.stringify(body) });
}
