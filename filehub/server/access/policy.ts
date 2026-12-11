// Yetki değerlendirme motoru (saf fonksiyonlar, veritabanına bağımlı değil). Karar şu unsurları birlikte değerlendirir:
// kullanıcının izinleri (rol, istisna, vekalet, alan üyeliği, belge bazlı erişim) + kapsam (kendi / atanan / ekip / birim /
// kurum) + belgenin gizlilik seviyesi ve kullanıcının gizlilik yetkisi + belge durumu + belge sahipliği.
// Varsayılan karar RET'tir (default deny); açıkça verilmemiş izin yoktur, DENY istisnası her zaman kazanır.
import {
  confidentialityRank,
  confidentialPermissionThreshold,
  documentActions,
  documentActionKeys,
  type ConfidentialityValue,
  type DocumentAction,
  type DocumentStatusValue,
  type PermissionKey,
  type Scope,
} from "./catalog.js";

export type GrantScope = Scope | "SPACE" | "DOCUMENT";
export type GrantSource = "role" | "override" | "delegation" | "legacy" | "grant" | "flow";

export type Grant = {
  permission: PermissionKey;
  scope: GrantScope;
  /** Kapsamın bağlı olduğu birimler (TEAM/UNIT/UNITS için); null = kurum geneli atama. */
  unitIds: readonly string[] | null;
  spaceId?: string;
  documentId?: string;
  /** Bu izinle birlikte gelen gizlilik yetkisi (1–5). */
  clearance: number;
  source: GrantSource;
  roleKey?: string;
  roleName?: string;
  /** Vekaleten kullanılan yetki: asıl yetkili. */
  onBehalfOf?: { userId: string; displayName: string } | null;
};

export type Denial = { permission: PermissionKey; scope: Scope; unitIds: readonly string[] | null; reason?: string };

export type Subject = {
  userId: string;
  isSystemAdmin: boolean;
  grants: Grant[];
  denials: Denial[];
};

export type DocumentContext = {
  id: string;
  spaceId: string;
  createdById: string;
  assigneeId: string | null;
  status: DocumentStatusValue;
  confidentiality: ConfidentialityValue;
  unitId: string | null;
  /** Belgenin birimi ve üst birimleri (birimden köke doğru). */
  unitPath: readonly string[];
  /** İş akışı motoruna bağlı belge (birimli ortak alan). */
  governed: boolean;
  hold: boolean;
  closedSpace: boolean;
  deleted: boolean;
};

export type Decision = { allowed: true; grant: Grant } | { allowed: false; reason: DenialReason };
export type DenialReason = "NOT_VISIBLE" | "NO_PERMISSION" | "STATUS" | "SPACE_CLOSED" | "HOLD" | "CLEARANCE" | "DELETED";

/** Yalnız okuma işlemleri kapalı alanda da yapılabilir. */
export const readOnlyActions: ReadonlySet<DocumentAction> = new Set(["view", "view_history", "download", "print", "comment"]);
/** Saklama kilidi altındaki belge silinemez, iptal edilemez ve arşivlenemez. */
export const holdBlockedActions: ReadonlySet<DocumentAction> = new Set(["delete", "cancel", "archive", "manage_relations"]);

function isOwnOrAssigned(doc: DocumentContext, userId: string): boolean {
  return doc.createdById === userId || doc.assigneeId === userId;
}

/** Bir yetki kaydının kapsamı belgeyi kapsıyor mu? Kapsamlar iç içedir; birim kapsamları belgenin birimini gerektirir. */
export function scopeCovers(entry: { scope: GrantScope; unitIds: readonly string[] | null; spaceId?: string; documentId?: string }, doc: DocumentContext, userId: string): boolean {
  switch (entry.scope) {
    case "OWN":
      return doc.createdById === userId;
    case "ASSIGNED":
      return isOwnOrAssigned(doc, userId);
    case "TEAM":
      return isOwnOrAssigned(doc, userId) || (doc.unitId !== null && (entry.unitIds === null || entry.unitIds.includes(doc.unitId)));
    case "UNIT":
    case "UNITS":
      return isOwnOrAssigned(doc, userId) || (doc.unitId !== null && (entry.unitIds === null || doc.unitPath.some((unitId) => entry.unitIds!.includes(unitId))));
    case "ORGANIZATION":
      return true;
    case "SPACE":
      return entry.spaceId === doc.spaceId;
    case "DOCUMENT":
      return entry.documentId === doc.id;
    default:
      return false;
  }
}

/** Belge için izni sağlayan en uygun yetki kaydı; DENY istisnası eşleşiyorsa null. Vekalet dışı kayıtlar önceliklidir. */
export function findGrant(subject: Subject, doc: DocumentContext, permission: PermissionKey): Grant | null {
  if (subject.denials.some((denial) => denial.permission === permission && scopeCovers(denial, doc, subject.userId))) return null;
  const matches = subject.grants.filter((grant) => grant.permission === permission && scopeCovers(grant, doc, subject.userId));
  if (!matches.length) return null;
  return [...matches].sort((a, b) => Number(Boolean(a.onBehalfOf)) - Number(Boolean(b.onBehalfOf)) || b.clearance - a.clearance)[0];
}

/** Kullanıcının bu belge için gizlilik yetkisi: görüntüleme hakkı veren kayıtların en yükseği; oluşturan ve atanan her zaman 5. */
export function clearanceFor(subject: Subject, doc: DocumentContext): number {
  if (isOwnOrAssigned(doc, subject.userId)) return 5;
  return subject.grants
    .filter((grant) => grant.permission === "document.view" && scopeCovers(grant, doc, subject.userId))
    .reduce((max, grant) => Math.max(max, grant.clearance), 0);
}

/** Belge görünür mü: görüntüleme izni + gizlilik seviyesi ≤ gizlilik yetkisi (+ 4 ve üstü için gizli belge izni). */
export function canSee(subject: Subject, doc: DocumentContext): Decision {
  if (doc.deleted) return { allowed: false, reason: "DELETED" };
  const grant = findGrant(subject, doc, "document.view");
  if (!grant) return { allowed: false, reason: "NO_PERMISSION" };
  const level = confidentialityRank[doc.confidentiality];
  if (!isOwnOrAssigned(doc, subject.userId)) {
    if (level > clearanceFor(subject, doc)) return { allowed: false, reason: "CLEARANCE" };
    if (level >= confidentialPermissionThreshold && !findGrant(subject, doc, "document.view_confidential")) return { allowed: false, reason: "CLEARANCE" };
  }
  return { allowed: true, grant };
}

/** Bir belge işlemi için karar: görünürlük, izin, belge durumu, kapalı alan ve saklama kilidi birlikte değerlendirilir. */
export function evaluate(subject: Subject, doc: DocumentContext, action: DocumentAction): Decision {
  const visible = canSee(subject, doc);
  if (!visible.allowed) return action === "view" ? visible : { allowed: false, reason: "NOT_VISIBLE" };
  if (action === "view") return visible;
  const spec = documentActions[action];
  const grant = findGrant(subject, doc, spec.permission);
  if (!grant) return { allowed: false, reason: "NO_PERMISSION" };
  if (spec.statuses.length && !(spec.statuses as readonly DocumentStatusValue[]).includes(doc.status)) return { allowed: false, reason: "STATUS" };
  if (action === "edit" && doc.status === "APPROVED" && doc.governed) return { allowed: false, reason: "STATUS" };
  if (doc.closedSpace && !readOnlyActions.has(action)) return { allowed: false, reason: "SPACE_CLOSED" };
  if (doc.hold && holdBlockedActions.has(action)) return { allowed: false, reason: "HOLD" };
  return { allowed: true, grant };
}

export function allowedActions(subject: Subject, doc: DocumentContext): DocumentAction[] {
  return documentActionKeys.filter((action) => evaluate(subject, doc, action).allowed);
}

/** Belge üzerinde (durumdan bağımsız) sahip olunan izin anahtarları; arayüzün yetkiye bağlı görünürlüğü için. */
export function heldPermissions(subject: Subject, doc: DocumentContext): PermissionKey[] {
  const keys = new Set<PermissionKey>();
  for (const grant of subject.grants) {
    if (keys.has(grant.permission)) continue;
    if (findGrant(subject, doc, grant.permission)) keys.add(grant.permission);
  }
  return [...keys];
}

export const denialMessages: Record<DenialReason, string> = {
  NOT_VISIBLE: "Belge bulunamadı.",
  NO_PERMISSION: "Bu işlem için yetkiniz yok.",
  STATUS: "Belgenin mevcut durumu bu işleme izin vermiyor.",
  SPACE_CLOSED: "Bu ortak alan kapalıdır. Belge işlemleri yeniden açılana kadar kullanılamaz.",
  HOLD: "Saklama kilidi altında silme, iptal, arşivleme veya belge ilişkisi değişikliği yapılamaz.",
  CLEARANCE: "Belge bulunamadı.",
  DELETED: "Belge bulunamadı.",
};
