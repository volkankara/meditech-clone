// Belge yetkilendirme kataloğu: izin anahtarları, kapsamlar, gizlilik seviyeleri, belge durumları ve işlem
// tanımları. Roller veritabanında izin grupları olarak tutulur (AccessRole); bu dosya yalnız sözlüktür ve
// veritabanına bağımlı değildir, birim testleri doğrudan kullanır.

export const permissionCatalog = [
  { key: "document.create", label: "Belge oluşturma", group: "Hazırlama", description: "Yeni belge ve ek yükler." },
  { key: "document.view", label: "Belge görüntüleme", group: "Erişim", description: "Belge bilgilerini ve içeriğini görüntüler." },
  { key: "document.view_history", label: "Sürüm ve geçmişi görüntüleme", group: "Erişim", description: "Sürümleri, kararları ve denetim izini görüntüler." },
  { key: "document.view_confidential", label: "Gizli belge görüntüleme", group: "Erişim", description: "Gizli ve çok gizli belgeleri rol gizlilik yetkisiyle birlikte görüntüler." },
  { key: "document.download", label: "İndirme", group: "Erişim", description: "Belge dosyasını indirir ve önizler." },
  { key: "document.print", label: "Yazdırma", group: "Erişim", description: "Belgeyi yazdırma için açar." },
  { key: "document.edit", label: "Düzenleme", group: "Hazırlama", description: "Taslak, iade edilmiş, reddedilmiş veya revizyondaki belgenin bilgilerini ve dosyasını değiştirir." },
  { key: "document.delete_draft", label: "Taslak silme", group: "Hazırlama", description: "İş akışına girmemiş taslağı siler (yumuşak silme)." },
  { key: "document.submit", label: "İş akışına gönderme", group: "İş akışı", description: "Belgeyi inceleme sürecine gönderir." },
  { key: "document.forward", label: "Havale etme", group: "İş akışı", description: "Belgeyi bir sonraki aşamaya veya ilgili personele yönlendirir." },
  { key: "document.transfer", label: "Departmana yönlendirme", group: "İş akışı", description: "Belgeyi zorunlu gerekçeyle başka bir departmanın ortak alanına taşır; iş akışı hedef departmanda taslak olarak yeniden başlar." },
  { key: "document.assign", label: "Görev atama", group: "İş akışı", description: "Belge üzerinde sorumlu kişi atar." },
  { key: "document.comment", label: "Görüş/not ekleme", group: "İş akışı", description: "Belgeye açıklama, not veya görüş ekler." },
  { key: "document.review", label: "İnceleme", group: "İş akışı", description: "İnceleme aşamasında belgeyi değerlendirir ve görüş bildirir." },
  { key: "document.control", label: "Teknik kontrol", group: "İş akışı", description: "Kontrol aşamasını tamamlar (Kontrol edildi); kurumsal onay değildir." },
  { key: "document.return", label: "İade etme", group: "İş akışı", description: "Hatalı veya eksik belgeyi hazırlayana geri gönderir." },
  { key: "document.approve", label: "Nihai onay", group: "Karar", description: "Belgeyi kurumsal olarak onaylar; onaylı sürüm değiştirilemez." },
  { key: "document.reject", label: "Reddetme", group: "Karar", description: "Onay bekleyen belgeyi gerekçeyle reddeder." },
  { key: "document.cancel", label: "İptal etme", group: "Karar", description: "Belgeyi iptal eder (fiziksel silme yerine yumuşak iptal)." },
  { key: "document.revise", label: "Revizyon oluşturma", group: "Karar", description: "Onaylı belge için yeni sürüm açar; eski sürüm korunur ve akış yeniden başlar." },
  { key: "document.archive", label: "Arşivleme", group: "Karar", description: "Belgeyi arşive alır veya arşivden çıkarır." },
  { key: "document.share", label: "Paylaşım", group: "Erişim", description: "Belgeyi paylaşıma açar." },
  { key: "document.manage_access", label: "Belge erişimi yönetme", group: "Yönetim", description: "Belge bazlı özel erişim verir ve kaldırır." },
  { key: "user.manage", label: "Kullanıcı yönetimi", group: "Sistem", description: "Yalnız sistem yöneticisi.", systemOnly: true },
  { key: "role.manage", label: "Rol ve yetki yönetimi", group: "Sistem", description: "Yalnız sistem yöneticisi.", systemOnly: true },
] as const;

export type PermissionKey = (typeof permissionCatalog)[number]["key"];
export const permissionKeys = permissionCatalog.map((entry) => entry.key) as PermissionKey[];
export const assignablePermissionKeys = permissionCatalog.filter((entry) => !("systemOnly" in entry && entry.systemOnly)).map((entry) => entry.key) as PermissionKey[];
export function isPermissionKey(value: string): value is PermissionKey {
  return (permissionKeys as string[]).includes(value);
}

export const scopes = ["OWN", "ASSIGNED", "TEAM", "UNIT", "UNITS", "ORGANIZATION"] as const;
export type Scope = (typeof scopes)[number];
export const scopeLabels: Record<Scope, string> = {
  OWN: "Yalnız kendi belgeleri",
  ASSIGNED: "Kendisine atanmış ve kendi belgeleri",
  TEAM: "Kendi ekibinin belgeleri",
  UNIT: "Kendi biriminin belgeleri",
  UNITS: "Belirli birimlerin belgeleri",
  ORGANIZATION: "Kurum geneli",
};
/** Kapsamlar iç içedir: daha geniş kapsam dar olanı da kapsar. */
export const scopeRank: Record<Scope, number> = { OWN: 1, ASSIGNED: 2, TEAM: 3, UNIT: 4, UNITS: 5, ORGANIZATION: 6 };

export const confidentialityLevels = ["PUBLIC", "INTERNAL", "RESTRICTED", "CONFIDENTIAL", "TOP_SECRET"] as const;
export type ConfidentialityValue = (typeof confidentialityLevels)[number];
export const confidentialityRank: Record<ConfidentialityValue, number> = { PUBLIC: 1, INTERNAL: 2, RESTRICTED: 3, CONFIDENTIAL: 4, TOP_SECRET: 5 };
export const confidentialityLabels: Record<ConfidentialityValue, string> = { PUBLIC: "Genel", INTERNAL: "Birim içi", RESTRICTED: "Kısıtlı", CONFIDENTIAL: "Gizli", TOP_SECRET: "Çok gizli" };
/** Bu seviye ve üstü için rol gizlilik yetkisine ek olarak document.view_confidential izni gerekir. */
export const confidentialPermissionThreshold = 4;

export const documentStatuses = ["DRAFT", "REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING", "APPROVED", "REJECTED", "RETURNED", "IN_REVISION", "CANCELLED", "ARCHIVED"] as const;
export type DocumentStatusValue = (typeof documentStatuses)[number];
export const documentStatusLabels: Record<DocumentStatusValue, string> = {
  DRAFT: "Taslak",
  REVIEW: "İncelemede",
  CONTROL_PENDING: "Kontrol bekliyor",
  APPROVAL_PENDING: "Onay bekliyor",
  APPROVED: "Onaylandı",
  REJECTED: "Reddedildi",
  RETURNED: "İade edildi",
  IN_REVISION: "Revizyonda",
  CANCELLED: "İptal edildi",
  ARCHIVED: "Arşivlendi",
};
export function isDocumentStatus(value: string): value is DocumentStatusValue {
  return (documentStatuses as readonly string[]).includes(value);
}

/** İş akışında bekleyen (kilitli) durumlar: içerik değiştirilemez, yalnız görüş eklenebilir. */
export const pendingStatuses: readonly DocumentStatusValue[] = ["REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING"];
/** İçeriğin (üstveri, dosya sürümü) değiştirilebildiği durumlar. */
export const editableStatuses: readonly DocumentStatusValue[] = ["DRAFT", "RETURNED", "REJECTED", "IN_REVISION"];
/** Uç durumlar: yeni iş akışı işlemi kabul etmez (arşivden çıkarma hariç). */
export const terminalStatuses: readonly DocumentStatusValue[] = ["CANCELLED", "ARCHIVED"];

/**
 * Belge işlemleri: her işlem tek bir izin anahtarına ve belge durumu kurallarına bağlıdır. `statuses` boşsa
 * işlem duruma bağlı değildir. Yönetilen (iş akışına bağlı) belgelerde ek kurallar workflow.ts içinde uygulanır.
 */
export const documentActions = {
  view: { permission: "document.view", statuses: [] as readonly DocumentStatusValue[] },
  view_history: { permission: "document.view_history", statuses: [] },
  download: { permission: "document.download", statuses: [] },
  print: { permission: "document.print", statuses: [] },
  // Onaylı belge: birimsiz (eski tek adımlı) alanda düzenleme yeni taslak açar; iş akışına bağlı belgede yalnız revizyon.
  edit: { permission: "document.edit", statuses: [...editableStatuses, "APPROVED"] },
  // Links are independently audited records, not a mutation of the approved file/metadata snapshot.
  manage_relations: { permission: "document.edit", statuses: [...editableStatuses, "APPROVED"] },
  delete: { permission: "document.delete_draft", statuses: ["DRAFT"] },
  submit: { permission: "document.submit", statuses: ["DRAFT", "RETURNED", "REJECTED", "IN_REVISION"] },
  forward: { permission: "document.forward", statuses: ["REVIEW", "CONTROL_PENDING"] },
  // Onaylı, revizyondaki ve kapanmış belgeler departman değiştirmez; yönlendirme hedefte taslak olarak yeniden başlar.
  transfer: { permission: "document.transfer", statuses: ["DRAFT", "REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING", "RETURNED", "REJECTED"] },
  assign: { permission: "document.assign", statuses: ["DRAFT", "REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING", "RETURNED", "REJECTED", "IN_REVISION"] },
  comment: { permission: "document.comment", statuses: [] },
  review: { permission: "document.review", statuses: ["REVIEW"] },
  control: { permission: "document.control", statuses: ["CONTROL_PENDING"] },
  return: { permission: "document.return", statuses: ["REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING"] },
  approve: { permission: "document.approve", statuses: ["APPROVAL_PENDING"] },
  reject: { permission: "document.reject", statuses: ["APPROVAL_PENDING"] },
  cancel: { permission: "document.cancel", statuses: ["DRAFT", "REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING", "RETURNED", "REJECTED", "IN_REVISION"] },
  revise: { permission: "document.revise", statuses: ["APPROVED"] },
  archive: { permission: "document.archive", statuses: ["APPROVED", "CANCELLED", "REJECTED", "DRAFT"] },
  restore: { permission: "document.archive", statuses: ["ARCHIVED"] },
  share: { permission: "document.share", statuses: ["APPROVED"] },
  manage_access: { permission: "document.manage_access", statuses: [] },
} as const satisfies Record<string, { permission: PermissionKey; statuses: readonly DocumentStatusValue[] }>;

export type DocumentAction = keyof typeof documentActions;
export const documentActionKeys = Object.keys(documentActions) as DocumentAction[];

/**
 * Eski ortak alan izin bitleri (server/lib/permissions.ts) → belge izinleri. Alan üyeliği ve sahipliği,
 * birimsiz alanlar (proje, kişisel, belge kabul) için tek kaynaktır; birimli alanlarda rol atamalarıyla birleşir.
 */
export const legacyPermissionMap: ReadonlyArray<{ bit: number; permissions: readonly PermissionKey[] }> = [
  { bit: 1 << 0, permissions: ["document.view", "document.view_history", "document.comment"] },
  { bit: 1 << 1, permissions: ["document.download", "document.print"] },
  { bit: 1 << 2, permissions: ["document.create"] },
  { bit: 1 << 3, permissions: ["document.edit", "document.submit", "document.assign", "document.revise", "document.archive", "document.delete_draft"] },
  { bit: 1 << 4, permissions: ["document.delete_draft", "document.cancel"] },
  { bit: 1 << 5, permissions: ["document.share"] },
  { bit: 1 << 6, permissions: ["document.approve", "document.reject", "document.return", "document.review", "document.control", "document.forward", "document.transfer"] },
];

/** Eski bitlerden türeyen gizlilik yetkisi: sahip 5, onay biti 4, düzenleme biti 3, aksi halde 2 (birim içi). */
export function legacyClearance(permissionBits: number, isOwner: boolean): number {
  if (isOwner) return 5;
  if (permissionBits & (1 << 6)) return 4;
  if (permissionBits & (1 << 3)) return 3;
  return 2;
}

/** Varsayılan sistem rolleri; migration ile veritabanına yazılır, arayüz ve testler için burada da tanımlıdır. */
export const defaultRoles: ReadonlyArray<{ key: string; name: string; clearance: number; permissions: ReadonlyArray<[PermissionKey, Scope]> }> = [
  { key: "ASISTAN", name: "Departman asistanı", clearance: 2, permissions: [
    ["document.create", "UNIT"], ["document.view", "ASSIGNED"], ["document.view_history", "ASSIGNED"], ["document.download", "ASSIGNED"], ["document.print", "ASSIGNED"],
    ["document.edit", "OWN"], ["document.delete_draft", "OWN"], ["document.submit", "OWN"], ["document.comment", "ASSIGNED"],
  ] },
  { key: "SORUMLU", name: "Departman sorumlusu", clearance: 3, permissions: [
    ["document.create", "UNIT"], ["document.view", "UNIT"], ["document.view_history", "UNIT"], ["document.download", "UNIT"], ["document.print", "UNIT"],
    ["document.edit", "OWN"], ["document.delete_draft", "OWN"], ["document.submit", "UNIT"], ["document.forward", "UNIT"], ["document.assign", "UNIT"],
    ["document.comment", "UNIT"], ["document.review", "UNIT"], ["document.return", "UNIT"],
  ] },
  { key: "UZMAN", name: "Departman uzmanı", clearance: 3, permissions: [
    ["document.create", "UNIT"], ["document.view", "UNIT"], ["document.view_history", "UNIT"], ["document.download", "UNIT"], ["document.print", "UNIT"],
    ["document.edit", "UNIT"], ["document.delete_draft", "OWN"], ["document.submit", "UNIT"], ["document.forward", "UNIT"], ["document.assign", "UNIT"],
    ["document.comment", "UNIT"], ["document.review", "UNIT"], ["document.control", "UNIT"], ["document.return", "UNIT"], ["document.revise", "UNIT"], ["document.transfer", "UNIT"],
  ] },
  { key: "MUDUR", name: "Departman müdürü", clearance: 4, permissions: [
    ["document.create", "UNIT"], ["document.view", "UNIT"], ["document.view_history", "UNIT"], ["document.view_confidential", "UNIT"], ["document.download", "UNIT"], ["document.print", "UNIT"],
    ["document.edit", "UNIT"], ["document.delete_draft", "OWN"], ["document.submit", "UNIT"], ["document.forward", "UNIT"], ["document.assign", "UNIT"],
    ["document.comment", "UNIT"], ["document.review", "UNIT"], ["document.control", "UNIT"], ["document.return", "UNIT"], ["document.approve", "UNIT"],
    ["document.reject", "UNIT"], ["document.cancel", "UNIT"], ["document.revise", "UNIT"], ["document.archive", "UNIT"], ["document.share", "UNIT"], ["document.manage_access", "UNIT"], ["document.transfer", "UNIT"],
  ] },
];

export const decisionActionLabels: Record<string, string> = {
  SUBMIT: "İş akışına gönderildi",
  FORWARD: "Havale edildi",
  ASSIGN: "Görev atandı",
  CONTROL: "Kontrol edildi",
  APPROVE: "Kurumsal olarak onaylandı",
  REJECT: "Reddedildi",
  RETURN: "İade edildi",
  REVISE: "Revizyon başlatıldı",
  CANCEL: "İptal edildi",
  ARCHIVE: "Arşivlendi",
  RESTORE: "Arşivden çıkarıldı",
  TRANSFER: "Başka departmana yönlendirildi",
};
