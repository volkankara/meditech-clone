"use client";

import { useEffect, useRef } from "react";

// Portal ekranlarının ve Belge Merkezi bileşenlerinin paylaştığı biçimlendirme, form ve diyalog yardımcıları.

type ApiErrorPayload = { message?: string; error?: { code?: string; message?: string; details?: unknown; fields?: Record<string, string[]>; requestId?: string } };
type ApiError = Error & { code?: string; details?: unknown; fields?: Record<string, string[]>; requestId?: string };
export type ApiClient = <T>(path: string, init?: RequestInit) => Promise<T>;
export type NoticeKind = "success" | "error" | "info";

export const formatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${formatter.format(bytes / 1024 ** index)} ${units[index]}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

const calendarDateFormatter = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** SQL DATE is a calendar day even when the client is west of UTC. */
export function formatCalendarDate(value: string): string {
  return calendarDateFormatter.format(new Date(value));
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

const qualityTime = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Istanbul",
});
export function formatQualityTime(value: string) {
  return qualityTime.format(new Date(value)) + " TSİ";
}

export function errorMessage(error: unknown, fallback = "İşlem tamamlanamadı."): string {
  return error instanceof Error ? error.message : fallback;
}

export function focusFormError(error: unknown, form: HTMLFormElement): boolean {
  const fields = (error as Error & { fields?: Record<string, string[]> })?.fields;
  const first = Object.entries(fields ?? {}).find(([, messages]) => messages?.length);
  if (!first) return false;
  const aliases: Record<string, string> = { quotaBytes: "quotaGb", maxUploadSizeBytes: "maxUploadSizeGb", defaultUserQuotaBytes: "defaultUserQuotaGb" };
  const control = form.elements.namedItem(aliases[first[0]] ?? first[0]);
  if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) return false;
  const message = first[1][0];
  control.setAttribute("aria-invalid", "true");
  control.setCustomValidity(message);
  control.focus();
  control.reportValidity();
  control.addEventListener("input", () => {
    control.setCustomValidity("");
    control.removeAttribute("aria-invalid");
  }, { once: true });
  return true;
}

export function setFormPending(form: HTMLFormElement, pending: boolean): void {
  form.setAttribute("aria-busy", String(pending));
  form.querySelectorAll<HTMLButtonElement>('button[type="submit"], button:not([type])').forEach((button) => {
    button.disabled = pending;
  });
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toLocaleUpperCase("tr-TR");
}

export async function parseResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => ({})) as T & ApiErrorPayload;
  if (!response.ok) {
    const labels: Record<string, string> = { username: "Kullanıcı adı", displayName: "Ad soyad", email: "E-posta", password: "Parola", newPassword: "Yeni parola", name: "Ad", description: "Açıklama", quotaBytes: "Kota", storageWarningPercent: "Uyarı eşiği", storageCriticalPercent: "Kritik eşik", title: "Belge başlığı", number: "Belge numarası", type: "Belge türü", documentDate: "Belge tarihi", expiry: "Son geçerlilik", names: "Departmanlar" };
    const fieldEntry = Object.entries(payload.error?.fields ?? {}).find(([, messages]) => messages?.length);
    const fieldMessage = fieldEntry ? `${labels[fieldEntry[0]] ?? fieldEntry[0]}: ${fieldEntry[1][0]}` : null;
    const message = fieldMessage ?? payload.error?.message ?? payload.message ?? "İşlem tamamlanamadı.";
    const error = new Error(message) as ApiError;
    error.code = payload.error?.code;
    error.details = payload.error?.details;
    error.fields = payload.error?.fields;
    error.requestId = payload.error?.requestId;
    throw error;
  }
  return payload;
}

export function useModalFocus<T extends HTMLElement>(onClose: () => void) {
  const dialogRef = useRef<T>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    const focusables = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter((element) =>
      element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[hidden], [inert]")
      && element.getClientRects().length > 0 && window.getComputedStyle(element).visibility === "visible",
    );
    (focusables()[0] ?? dialog).focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener("keydown", onKeyDown);
    return () => {
      dialog.removeEventListener("keydown", onKeyDown);
      previous?.focus({ preventScroll: true });
    };
  }, []);
  return dialogRef;
}

const statusLabels: Record<string, string> = {
  active: "Aktif",
  disabled: "Devre dışı",
  system_admin: "Sistem yöneticisi",
  user: "Kullanıcı",
  queued: "Sırada",
  processing: "İşleniyor",
  provisioning: "Hazırlanıyor",
  deleting: "Siliniyor",
  ready: "Hazır",
  failed: "Hatalı",
  expired: "Süresi doldu",
  cancelled: "İptal",
  draft: "Taslak",
  review: "Onay bekliyor",
  approved: "Onaylı",
  rejected: "Düzeltme gerekli",
  archived: "Arşivde",
  pending: "Bekliyor",
  needs_review: "Kontrol gerekli",
  routed: "Yönlendirildi",
  running: "Sürüyor",
  completed: "Tamamlandı",
  shared: "Ortak",
  personal: "Kişisel",
  intake: "Belge kabul",
};

export function StatusBadge({ value }: { value: string }) {
  const normalized = value.toLowerCase();
  return <span className={`status-badge ${normalized}`}>{statusLabels[normalized] ?? value}</span>;
}

export function EmptyPanel({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return <div className="empty-panel"><span>{icon}</span><strong>{title}</strong><p>{text}</p></div>;
}

export function PageTitle({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}
