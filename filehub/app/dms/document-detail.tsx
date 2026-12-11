"use client";

import { Activity, Archive, ArrowDownToLine, ArrowUpRight, Ban, Building2, CheckCircle2, ClipboardCheck, CornerUpLeft, FilePen, History, KeyRound, LoaderCircle, LockKeyhole, MessageSquare, Plus, Send, ShieldCheck, Sparkles, Trash2, UserCheck, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useId, useState } from "react";
import { EmptyPanel, errorMessage, formatBytes, formatDate, formatDateTime, useModalFocus, type ApiClient, type NoticeKind } from "../portal-ui";
import { ContractReviewPanel } from "./contract-review";
import { DocumentPreview } from "./document-preview";
import { DocumentRelationsPanel } from "./document-relations";
import { DocumentTasksPanel } from "./document-tasks";
import { DistributionPanel } from "./distribution";
import { ReadingFlowPanel } from "./reading-flow";
import { DocumentRetentionPanel } from "./retention";
import {
  actionLabels,
  applySuggestions,
  confidentialityLabels,
  decisionLabels,
  documentFileUrl,
  DocumentStatusPill,
  emptyMetadata,
  fallbackAccept,
  fallbackDocumentTypes,
  InlineNotice,
  intakeStatusLabels,
  MetadataFields,
  metadataFieldLabels,
  metadataOf,
  postJson,
  processingLabels,
  statusLabels,
  type ActivityRow,
  type AssigneeCandidate,
  type DmsSettings,
  type DocumentActionKey,
  type DocumentDetail,
  type DocumentMetadata,
  type MetadataSuggestions,
  type PageRow,
  type RoutingResult,
  type TransferTarget,
} from "./shared";

type DetailTab = "reading" | "distribution" | "tasks" | "preview" | "metadata" | "relations" | "versions" | "history" | "comments" | "contract" | "activity" | "access" | "retention";
type ReasonMode = "reject" | "return" | "cancel" | "revise" | null;
type PickerMode = "assign" | "forward" | null;
type CandidateGroup = { label: string | null; items: AssigneeCandidate[] };

/** Adayları sunucunun sırasıyla birime göre gruplar; birimi olmayanlar (alan üyesi, belge erişimi) son grupta toplanır. Hiç birim yoksa düz liste. */
function groupCandidates(candidates: AssigneeCandidate[]): CandidateGroup[] {
  if (!candidates.some((candidate) => candidate.unit)) return [{ label: null, items: candidates }];
  const groups = new Map<string, AssigneeCandidate[]>();
  const others: AssigneeCandidate[] = [];
  for (const candidate of candidates) {
    if (!candidate.unit) {
      others.push(candidate);
      continue;
    }
    groups.set(candidate.unit, [...(groups.get(candidate.unit) ?? []), candidate]);
  }
  const result: CandidateGroup[] = [...groups].map(([label, items]) => ({ label, items }));
  if (others.length) result.push({ label: "Diğer kullanıcılar", items: others });
  return result;
}

const candidateOption = (candidate: AssigneeCandidate) => <option key={candidate.id} value={candidate.id}>{candidate.displayName} · {candidate.roles.join(", ") || candidate.username}</option>;

export const activityLabels: Record<string, string> = {
  DOCUMENT_CREATED: "Belge yüklendi",
  DOCUMENT_VERSION_ADDED: "Yeni sürüm yüklendi",
  DOCUMENT_METADATA_UPDATED: "Belge bilgileri güncellendi",
  DOCUMENT_RELATION_ADDED: "Belge ilişkisi eklendi",
  DOCUMENT_RELATION_REMOVED: "Belge ilişkisi kaldırıldı",
  DOCUMENT_ROLLED_BACK: "Önceki sürümden taslak oluşturuldu",
  DOCUMENT_REVISION_STARTED: "Revizyon başlatıldı",
  DOCUMENT_PROCESSED: "Belge işlendi",
  DOCUMENT_PROCESSING_FAILED: "Metin çıkarımı başarısız",
  DOCUMENT_SUBMITTED: "İş akışına gönderildi",
  DOCUMENT_FORWARDED: "Havale edildi",
  DOCUMENT_ASSIGNED: "Görev atandı",
  DOCUMENT_TASKS_ASSIGNED: "Çoklu görevler atandı",
  DOCUMENT_TASK_COMPLETED: "Kişisel görev tamamlandı",
  DOCUMENT_TASKS_CANCELLED: "Çoklu görev listesi iptal edildi",
  DOCUMENT_CONTROLLED: "Kontrol edildi",
  DOCUMENT_APPROVED: "Kurumsal olarak onaylandı",
  DOCUMENT_REJECTED: "Reddedildi",
  DOCUMENT_RETURNED: "İade edildi",
  DOCUMENT_CANCELLED: "İptal edildi",
  DOCUMENT_DELETED: "Taslak silindi",
  DOCUMENT_ARCHIVED: "Arşivlendi",
  DOCUMENT_RESTORED: "Arşivden çıkarıldı",
  DOCUMENT_HOLD_UPDATED: "Saklama kilidi güncellendi",
  DOCUMENT_FILE_DOWNLOADED: "Dosya indirildi",
  DOCUMENT_FILE_PREVIEWED: "Dosya önizlendi",
  DOCUMENT_COMMENT_ADDED: "Not eklendi",
  DOCUMENT_OPINION_ADDED: "Görüş bildirildi",
  DOCUMENT_ACCESS_GRANTED: "Belge erişimi verildi",
  DOCUMENT_ACCESS_REVOKED: "Belge erişimi kaldırıldı",
  DOCUMENT_ROUTED_AUTOMATICALLY: "Otomatik yönlendirildi",
  DOCUMENT_ROUTED_MANUALLY: "Elle yönlendirildi",
  DOCUMENT_TRANSFERRED: "Başka departmana yönlendirildi",
  DOCUMENT_TRANSFER_RECEIVED: "Başka departmandan yönlendirildi",
  CONTRACT_REVIEW_COMPLETED: "Sözleşme AI incelemesi tamamlandı",
  CONTRACT_REVIEW_FAILED: "Sözleşme AI incelemesi başarısız",
  CONTRACT_DRAFT_CREATED: "AI önerilerinden taslak oluşturuldu",
  REQUEST_DENIED: "Yetkisiz istek reddedildi",
};

const reasonTitles: Record<Exclude<ReasonMode, null>, { title: string; hint: string; submit: string; required: boolean }> = {
  reject: { title: "Ret gerekçesi", hint: "Belge reddedilir ve hazırlayana döner; gerekçe denetim izine yazılır.", submit: "Reddet", required: true },
  return: { title: "İade gerekçesi", hint: "Belge hazırlayan kişiye iade edilir; düzeltip yeniden gönderebilir.", submit: "İade et", required: true },
  cancel: { title: "İptal gerekçesi", hint: "Belge iptal edilir; fiziksel olarak silinmez, kayıt arşivde korunur.", submit: "İptal et", required: true },
  revise: { title: "Revizyon notu", hint: "Onaylı sürüm değiştirilmez; mevcut dosyadan yeni bir sürüm açılır ve iş akışı yeniden başlar.", submit: "Revizyon oluştur", required: false },
};

const grantablePermissions: Array<{ key: string; label: string }> = [
  { key: "document.view", label: "Görüntüleme" },
  { key: "document.download", label: "İndirme" },
  { key: "document.comment", label: "Görüş/not" },
  { key: "document.edit", label: "Düzenleme" },
  { key: "document.review", label: "İnceleme" },
  { key: "document.approve", label: "Onay" },
];

export function DocumentDetailModal({ api, id, settings, startPage = 1, initialTab = "preview", initialVersionId, onClose, onChanged, onOpenDocument, notify, processFile }: {
  api: ApiClient;
  id: string;
  settings: DmsSettings | null;
  startPage?: number;
  initialTab?: "preview" | "distribution";
  initialVersionId?: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenDocument: (id: string) => void;
  notify: (kind: NoticeKind, message: string) => void;
  processFile: (documentId: string, versionId: string, file: File) => Promise<RoutingResult | null>;
}) {
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [pages, setPages] = useState<PageRow[]>([]);
  const [versionId, setVersionId] = useState("");
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [focusedTab, setFocusedTab] = useState<DetailTab>(initialTab);
  const [directRequest, openDirect] = useState(0);
  const tabId = useId();
  const activateTab = (key: DetailTab) => { setTab(key); setFocusedTab(key); };
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [hint, setHint] = useState("");
  const [edit, setEdit] = useState<DocumentMetadata>(emptyMetadata);
  const [reasonMode, setReasonMode] = useState<ReasonMode>(null);
  const [reason, setReason] = useState("");
  const [picker, setPicker] = useState<PickerMode>(null);
  const [candidates, setCandidates] = useState<AssigneeCandidate[] | null>(null);
  const [pickedUser, setPickedUser] = useState("");
  const [pickNote, setPickNote] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargets, setTransferTargets] = useState<TransferTarget[] | null>(null);
  const [transferTarget, setTransferTarget] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [versionOpen, setVersionOpen] = useState(false);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [previewPage, setPreviewPage] = useState(startPage);
  const [activity, setActivity] = useState<ActivityRow[] | null>(null);
  const [commentText, setCommentText] = useState("");
  const [commentKind, setCommentKind] = useState<"NOTE" | "OPINION">("NOTE");
  const [grantForm, setGrantForm] = useState({ userId: "", permissions: new Set(["document.view", "document.download"]), clearance: "3", expiresAt: "", reason: "" });
  const [users, setUsers] = useState<AssigneeCandidate[] | null>(null);

  const load = useCallback(async () => {
    const data = await api<DocumentDetail>(`/api/dms/documents/${id}`);
    setDetail(data);
    setEdit(metadataOf(data.document));
    setVersionId(data.document.currentVersionId ?? "");
    setPages(await api<PageRow[]>(`/api/dms/documents/${id}/pages`));
    return data;
  }, [api, id]);

  // Üst bileşen modalı belge kimliğiyle `key`ler; başlangıç durumu prop'lardan gelir, effect yalnız veriyi yükler.
  useEffect(() => {
    let live = true;
    api<DocumentDetail>(`/api/dms/documents/${id}`)
      .then(async (data) => {
        const selected = initialVersionId ?? (initialTab === "distribution" ? data.document.releasedVersionId : null) ?? data.document.currentVersionId;
        const initialPages = await api<PageRow[]>(`/api/dms/documents/${id}/pages${selected ? "?version=" + selected : ""}`);
        if (!live) return;
        setDetail(data);
        setEdit(metadataOf(data.document));
        setVersionId(selected ?? "");
        setPages(initialPages);
      })
      .catch((error) => {
        if (live) setMessage(errorMessage(error, "Belge açılamadı."));
      });
    return () => {
      live = false;
    };
  }, [api, id, initialTab, initialVersionId]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await task();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const document = detail?.document ?? null;
  const access = detail?.access ?? null;
  const version = detail?.versions.find((item) => item.id === versionId) ?? null;
  const awaitingProcessing = settings?.serverProcessing &&
    (version?.processing === "QUEUED" || version?.processing === "PROCESSING");
  useEffect(() => {
    if (!awaitingProcessing || !versionId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let timer: number;
    let delay = 2_000;
    const poll = async () => {
      if (!window.document.hidden) {
        try {
          const next = await api<DocumentDetail>(`/api/dms/documents/${id}`, options);
          const updated = next.versions.find(item => item.id === versionId);
          if (!updated || controller.signal.aborted) return;
          const readyPages = updated.processing === "READY"
            ? await api<PageRow[]>(`/api/dms/documents/${id}/pages?version=${encodeURIComponent(versionId)}`, options)
            : null;
          if (controller.signal.aborted) return;
          // İşçi yalnız işleme alanlarını değiştirir. Açık sekmeyi ve formdaki değişiklikleri koru.
          const status = { processing: updated.processing, pageCount: updated.pageCount, error: updated.error };
          setDetail(previous => previous && ({
            ...previous,
            currentVersion: previous.currentVersion?.id === versionId ? { ...previous.currentVersion, ...status } : previous.currentVersion,
            versions: previous.versions.map(item => item.id === versionId ? { ...item, ...status } : item),
          }));
          if (readyPages) setPages(readyPages);
          if (updated.processing === "READY" || updated.processing === "FAILED") return;
          delay = 2_000;
        } catch {
          delay = Math.min(delay * 2, 30_000);
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, delay);
    };
    timer = window.setTimeout(poll, delay);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, awaitingProcessing, id, versionId]);
  const actions = new Set<DocumentActionKey>(access?.actions ?? []);
  const can = (action: DocumentActionKey) => actions.has(action);
  const governed = Boolean(access?.governed);
  const canEdit = can("edit");
  const canDownload = can("download");
  const types = settings?.documentTypes ?? fallbackDocumentTypes;
  const workflow = access?.workflow ?? null;

  const refreshAll = async () => {
    await load();
    await onChanged();
  };

  const closeForms = () => {
    setReasonMode(null);
    setReason("");
    setPicker(null);
    setPickedUser("");
    setPickNote("");
    setTransferOpen(false);
    setTransferTarget("");
    setTransferReason("");
  };

  // Bildirim metni sabit önekle başlar (uçtan uca testler ve kullanıcı alışkanlığı); ayrıntı işlemle değişir.
  const transition = (action: string, extra: Record<string, unknown> = {}, detail = "") => run(async () => {
    if (!document) return;
    await postJson(api, `/api/dms/documents/${id}/${action}`, { revision: document.revision, ...extra });
    closeForms();
    await refreshAll();
    notify("success", detail ? `Belge durumu güncellendi. ${detail}` : "Belge durumu güncellendi.");
  });

  const submitReason = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reasonMode || !document) return;
    if (reasonMode === "reject") void transition("decision", { action: "reject", reason }, "Belge reddedildi.");
    else if (reasonMode === "return") void transition("return", { reason }, "Belge iade edildi.");
    else if (reasonMode === "cancel") void transition("cancel", { reason }, "Belge iptal edildi.");
    else void transition("revise", { reason }, "Revizyon başlatıldı; onaylı sürüm korunuyor.");
  };

  const openPicker = (mode: PickerMode) => {
    setPicker(mode);
    setPickedUser("");
    setPickNote("");
    if (candidates === null) {
      api<AssigneeCandidate[]>(`/api/dms/documents/${id}/assignees`).then(setCandidates).catch((error) => setMessage(errorMessage(error)));
    }
  };

  const submitPicker = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!document) return;
    if (picker === "assign") {
      if (!pickedUser) return;
      void transition("assign", { userId: pickedUser, note: pickNote }, "Görev atandı.");
    } else if (picker === "forward") {
      void transition("forward", { targetUserId: pickedUser || undefined, reason: pickNote }, "Belge bir sonraki aşamaya havale edildi.");
    }
  };

  const openTransfer = () => {
    closeForms();
    setTransferOpen(true);
    if (transferTargets === null) {
      api<TransferTarget[]>(`/api/dms/documents/${id}/transfer-targets`).then(setTransferTargets).catch((error) => setMessage(errorMessage(error)));
    }
  };

  // Yönlendirme sonrası belge başka departmanın alanındadır ve çoğu zaman artık görünmez; pencere kapatılıp liste yenilenir.
  const submitTransfer = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!document || !transferTarget || !transferReason.trim()) return;
    const targetName = transferTargets?.find((target) => target.id === transferTarget)?.name ?? "hedef departman";
    void run(async () => {
      await postJson(api, `/api/dms/documents/${id}/transfer`, { revision: document.revision, targetSpaceId: transferTarget, reason: transferReason });
      closeForms();
      notify("success", `Belge "${targetName}" alanına yönlendirildi; iş akışı hedef departmanda taslak olarak yeniden başlar.`);
      await onChanged();
      onClose();
    });
  };

  const deleteDraft = () => run(async () => {
    if (!document || !window.confirm("Taslak silinsin mi? Dosya ve sürüm kayıtları korunur, belge listelerden kaldırılır.")) return;
    await api(`/api/dms/documents/${id}`, { method: "DELETE", body: JSON.stringify({ revision: document.revision }) });
    notify("success", "Taslak silindi.");
    await onChanged();
    onClose();
  });

  const saveMetadata = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      if (!document) return;
      await postJson(api, `/api/dms/documents/${id}/metadata`, { revision: document.revision, metadata: edit });
      await refreshAll();
      notify("success", document.status === "IN_REVISION" ? "Belge bilgileri revizyon sürümüne kaydedildi." : "Belge bilgileri yeni bir taslak sürümüne kaydedildi.");
    });
  };

  const suggest = () => run(async () => {
    setHint("");
    const suggestion = await api<MetadataSuggestions>(`/api/dms/documents/${id}/suggestions`);
    // Kayıtlı başlık korunur; yalnız boş veya varsayılan alanlar kayıtlı sayfa metninden doldurulur.
    const result = applySuggestions(edit, suggestion, new Set(["title"]), types);
    setEdit(result.next);
    setHint(result.applied.length
      ? `Metinden önerildi: ${result.applied.map((key) => metadataFieldLabels[key]).join(", ")}. ${suggestion.method}`
      : `Boş alanlar için yeni öneri bulunamadı. ${suggestion.method}`);
  });

  const uploadVersion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!versionFile || !document) return;
    const file = versionFile;
    void run(async () => {
      const form = new FormData();
      form.set("file", file);
      form.set("revision", String(document.revision));
      const result = await api<{ versionId: string }>(`/api/dms/documents/${id}/versions`, { method: "POST", body: form });
      setVersionOpen(false);
      setVersionFile(null);
      await processFile(id, result.versionId, file);
      await refreshAll();
    });
  };

  const showVersion = (targetVersionId: string) => run(async () => {
    setVersionId(targetVersionId);
    setPages(await api<PageRow[]>(`/api/dms/documents/${id}/pages?version=${targetVersionId}`));
    setPreviewPage(1);
    activateTab("preview");
  });

  const rollback = (sourceVersionId: string) => run(async () => {
    if (!document) return;
    await postJson(api, `/api/dms/documents/${id}/rollback`, { revision: document.revision, versionId: sourceVersionId });
    await refreshAll();
    notify("success", "Seçili sürümden yeni taslak oluşturuldu.");
  });

  const openActivity = () => {
    activateTab("activity");
    if (activity === null) {
      api<ActivityRow[]>(`/api/dms/documents/${id}/activity`).then(setActivity).catch((error) => setMessage(errorMessage(error)));
    }
  };

  const openAccess = () => {
    activateTab("access");
    if (users === null) {
      api<AssigneeCandidate[]>("/api/dms/users").then((list) => setUsers(list.map((user) => ({ ...user, roles: [] })))).catch((error) => setMessage(errorMessage(error)));
    }
  };

  // Manual activation avoids loading private panels merely while navigating the tab strip.
  const tabAttributes = (key: DetailTab, activate: () => void = () => activateTab(key)) => ({
    role: "tab" as const,
    id: `${tabId}-${key}-tab`,
    "aria-selected": tab === key,
    "aria-controls": `${tabId}-${key}-panel`,
    tabIndex: focusedTab === key ? 0 : -1,
    onFocus: () => setFocusedTab(key),
    onClick: () => { setFocusedTab(key); activate(); },
  });

  const submitComment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!commentText.trim()) return;
    void run(async () => {
      await postJson(api, `/api/dms/documents/${id}/comments`, { body: commentText, kind: commentKind });
      setCommentText("");
      await load();
      setActivity(null);
      notify("success", commentKind === "OPINION" ? "Görüş kaydedildi." : "Not eklendi.");
    });
  };

  const submitGrant = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!grantForm.userId || !grantForm.permissions.size) return;
    void run(async () => {
      await postJson(api, `/api/dms/documents/${id}/grants`, {
        userId: grantForm.userId,
        permissions: [...grantForm.permissions],
        clearance: Number(grantForm.clearance),
        expiresAt: grantForm.expiresAt ? new Date(`${grantForm.expiresAt}T23:59:59`).toISOString() : undefined,
        reason: grantForm.reason,
      });
      setGrantForm({ userId: "", permissions: new Set(["document.view", "document.download"]), clearance: "3", expiresAt: "", reason: "" });
      await load();
      setCandidates(null); // Yeni erişim verilen kişi görev atama listesine girer; liste bir sonraki açılışta yenilenir.
      notify("success", "Belge erişimi verildi.");
    });
  };

  const revokeGrant = (grantId: string) => run(async () => {
    await api(`/api/dms/documents/${id}/grants/${grantId}`, { method: "DELETE" });
    await load();
    setCandidates(null);
    notify("success", "Belge erişimi kaldırıldı.");
  });

  const previewUrl = documentFileUrl(id, versionId || undefined, true);
  const stepStatusClass = (order: number) => !workflow ? "" : order < workflow.currentStep || document?.status === "APPROVED" ? "done" : order === workflow.currentStep ? "current" : "";

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <section ref={dialogRef} tabIndex={-1} className="modal dms-document-modal" role="dialog" aria-modal="true" aria-labelledby="document-detail-title">
      {!detail || !document || !access ? <div className="modal-head"><div><span className="eyebrow">BELGE DETAYI</span><h2 id="document-detail-title">Belge açılıyor</h2><p>{message || "Bilgiler alınıyor…"}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19} /></button></div> : <>
        <div className="modal-head dms-detail-head">
          <div>
            <span className="eyebrow">{document.number} · BELGE DETAYI · {detail.space.name}</span>
            <h2 id="document-detail-title">{document.title}</h2>
            <p>{document.type} · {document.project || "Proje belirtilmedi"}{document.company ? ` · ${document.company}` : ""}</p>
            <div className="dms-detail-badges"><DocumentStatusPill status={document.status} />{detail.currentVersion && <span className={`status-badge ${detail.currentVersion.processing.toLowerCase()}`}>{processingLabels[detail.currentVersion.processing]}</span>}{document.hold && <span className="status-badge"><LockKeyhole size={11} /> Saklama kilidi</span>}<span className="status-badge">{confidentialityLabels[document.confidentiality]}</span>{detail.assignee && <span className="status-badge"><UserCheck size={11} /> {detail.assignee.displayName}</span>}{detail.intake && <span className="status-badge">{intakeStatusLabels[detail.intake.status]}</span>}</div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat" disabled={busy}><X size={19} /></button>
        </div>
        {message && <InlineNotice kind="error">{message}</InlineNotice>}
        {hint && <InlineNotice kind="info">{hint}</InlineNotice>}
        <div className="dms-detail-actions">
          {canDownload && <a className="secondary-button" href={documentFileUrl(id, versionId || undefined)}><ArrowDownToLine size={15} />İndir</a>}
          {canEdit && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setVersionFile(null); setVersionOpen((value) => !value); }}><Plus size={15} />Yeni sürüm</button>}
          {can("submit") && <button type="button" className="primary-button" disabled={busy} onClick={() => void transition("submit", {}, governed ? "Belge incelemeye gönderildi." : "Belge onaya gönderildi.")}>{governed ? "İncelemeye gönder" : "Onaya gönder"}<ArrowUpRight size={15} /></button>}
          {can("forward") && <button type="button" className="primary-button" disabled={busy} onClick={() => openPicker("forward")}><Send size={15} />Havale et</button>}
          {can("control") && <button type="button" className="primary-button" disabled={busy} onClick={() => void transition("control", {}, "Kontrol edildi; belge onaya iletildi.")}><ClipboardCheck size={15} />Kontrol edildi</button>}
          {can("approve") && <button type="button" className="primary-button" disabled={busy} onClick={() => void transition("decision", { action: "approve" }, "Belge kurumsal olarak onaylandı.")}><CheckCircle2 size={15} />Onayla</button>}
          {can("reject") && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setReasonMode(reasonMode === "reject" ? null : "reject"); setReason(""); }}>Reddet</button>}
          {can("return") && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setReasonMode(reasonMode === "return" ? null : "return"); setReason(""); }}><CornerUpLeft size={15} />İade et</button>}
          {can("assign") && <button type="button" className="secondary-button" disabled={busy} onClick={() => openPicker("assign")}><UserCheck size={15} />Görev ata</button>}
          {settings?.readingFlowsEnabled && can("assign") && versionId === document.currentVersionId && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => { openDirect((n) => n + 1); activateTab("reading"); }}><UserCheck size={15}/> Çoklu onay ata</button>}
          {can("transfer") && <button type="button" className="secondary-button" disabled={busy} onClick={openTransfer}><Building2 size={15} />Departmana yönlendir</button>}
          {can("revise") && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setReasonMode(reasonMode === "revise" ? null : "revise"); setReason(""); }}><FilePen size={15} />Revizyon oluştur</button>}
          {can("cancel") && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setReasonMode(reasonMode === "cancel" ? null : "cancel"); setReason(""); }}><Ban size={15} />İptal et</button>}
          {can("archive") && <button type="button" className="secondary-button" disabled={busy} onClick={() => void transition("archive", {}, "Belge arşivlendi.")}><Archive size={15} />Arşivle</button>}
          {can("restore") && <button type="button" className="secondary-button" disabled={busy} onClick={() => void transition("restore", {}, "Belge arşivden çıkarıldı.")}>Arşivden çıkar</button>}
          {can("delete") && <button type="button" className="secondary-button danger-outline" disabled={busy} onClick={() => void deleteDraft()}><Trash2 size={15} />Taslağı sil</button>}
          {busy && <LoaderCircle className="spin" size={16} />}
        </div>
        {reasonMode && <form className="dms-inline-form" onSubmit={submitReason}><label>{reasonTitles[reasonMode].title}<textarea className="dms-textarea" required={reasonTitles[reasonMode].required} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder={reasonTitles[reasonMode].hint} /><small>{reasonTitles[reasonMode].hint}</small></label><div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={closeForms}>Vazgeç</button><button type="submit" className={reasonMode === "revise" ? "primary-button" : "danger-button"} disabled={busy}>{reasonTitles[reasonMode].submit}</button></div></form>}
        {picker && <form className="dms-inline-form" onSubmit={submitPicker}>
          <label>{picker === "assign" ? "Görevi üstlenecek kişi" : "Bir sonraki aşamada görevli kişi (isteğe bağlı)"}<select className="dms-select" value={pickedUser} required={picker === "assign"} onChange={(event) => setPickedUser(event.target.value)}><option value="">{candidates === null ? "Adaylar alınıyor…" : candidates.length === 0 ? "Atanabilir kullanıcı yok" : picker === "assign" ? "Kişi seçin" : "Belirli bir kişi atama"}</option>{groupCandidates(candidates ?? []).map((group) => group.label ? <optgroup key={group.label} label={group.label}>{group.items.map(candidateOption)}</optgroup> : group.items.map(candidateOption))}</select><small>{candidates?.length === 0 ? "Bu belgeyi görebilecek atanabilir kullanıcı bulunamadı. Erişim sekmesinden belge erişimi verin ya da kullanıcıya bir birim rolü atayın." : picker === "assign" ? "Seçilen kişi belgeyi görebilmelidir; atama denetim izine yazılır." : "Havale belgeyi bir sonraki iş akışı adımına taşır; kişi seçilmezse adımdaki tüm yetkililer görebilir."}</small></label>
          <label>Not<textarea className="dms-textarea" maxLength={1000} value={pickNote} onChange={(event) => setPickNote(event.target.value)} placeholder="Görev veya havale notu" /></label>
          <div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={closeForms}>Vazgeç</button><button type="submit" className="primary-button" disabled={busy || (picker === "assign" && !candidates?.length)}>{picker === "assign" ? "Görevi ata" : "Havale et"}</button></div>
        </form>}
        {transferOpen && <form className="dms-inline-form" onSubmit={submitTransfer}>
          <label>Hedef departman<select className="dms-select" required value={transferTarget} onChange={(event) => setTransferTarget(event.target.value)}><option value="">{transferTargets === null ? "Departmanlar alınıyor…" : transferTargets.length === 0 ? "Yönlendirilebilecek departman yok" : "Departman seçin"}</option>{(transferTargets ?? []).map((target) => <option key={target.id} value={target.id}>{target.name}{target.unit && target.unit !== target.name ? ` · ${target.unit}` : ""}</option>)}</select><small>Belge ve dosyaları hedef departmanın ortak alanına taşınır; iş akışı orada taslak olarak yeniden başlar, mevcut atama ve adım bilgisi sıfırlanır.</small></label>
          <label>Yönlendirme gerekçesi<textarea className="dms-textarea" required maxLength={1000} value={transferReason} onChange={(event) => setTransferReason(event.target.value)} placeholder="Belge neden bu departmana yönlendiriliyor? Gerekçe zorunludur ve denetim izine yazılır." /></label>
          <div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={closeForms}>Vazgeç</button><button type="submit" className="primary-button" disabled={busy || !transferTarget || !transferReason.trim()}>Departmana yönlendir</button></div>
        </form>}
        {versionOpen && <form className="dms-inline-form" onSubmit={uploadVersion}><label>Yeni dosya sürümü<input className="dms-input" type="file" required accept={settings?.accept ?? fallbackAccept} onChange={(event) => setVersionFile(event.target.files?.[0] ?? null)} /><small>Önceki dosya korunur. Yeni sürüm {document.status === "IN_REVISION" ? "revizyon sürümü" : "taslak"} olarak eklenir ve metin çıkarımı tarayıcıda çalışır. En fazla {formatBytes(settings?.maxDocumentBytes ?? 20 * 1024 * 1024)}.</small></label><div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={() => setVersionOpen(false)}>Vazgeç</button><button type="submit" className="primary-button" disabled={busy || !versionFile}>Sürümü yükle ve işle</button></div></form>}
        {document.releasedVersionId && document.releasedVersionId !== document.currentVersionId && <InlineNotice kind="info">Yeni {document.status === "IN_REVISION" ? "revizyon" : "taslak"} üzerinde çalışılıyor. Önceki onaylı sürüm, Sürümler bölümünde korunuyor. Onaylı sürüm değiştirilemez.</InlineNotice>}
        {document.status === "CANCELLED" && <InlineNotice kind="error">Belge iptal edildi{document.cancelReason ? `: ${document.cancelReason}` : "."} Kayıt korunur, arşivlenebilir.</InlineNotice>}
        {detail.intake && detail.intake.status !== "ROUTED" && <InlineNotice kind="info">Belge kabul: {detail.intake.reason || intakeStatusLabels[detail.intake.status]}{detail.intake.predictedType ? ` · Tahmin: ${detail.intake.predictedType} (kural puanı ${detail.intake.confidence})` : ""}</InlineNotice>}
        {workflow && workflow.governed && workflow.steps.length > 0 && <div className="dms-workflow" aria-label="İş akışı">
          <div className="dms-workflow-head"><ShieldCheck size={15} /><span>{workflow.workflow?.name ?? "İş akışı"}</span>{access.separationOfDuties && <small>Görev ayrılığı: hazırlayan nihai onay veremez</small>}{access.roles.length > 0 && <small>Rolünüz: {access.roles.map((role) => `${role.roleName}${role.viaDelegation ? ` (vekaleten: ${role.viaDelegation.fromDisplayName})` : ""}`).join(", ")}</small>}</div>
          <ol className="dms-steps">
            <li className={document.status === "DRAFT" || document.status === "RETURNED" || document.status === "REJECTED" || document.status === "IN_REVISION" ? "current" : "done"}><b>0</b><span>Hazırlık<small>{statusLabels[document.status]}</small></span></li>
            {workflow.steps.map((step) => <li key={step.order} className={stepStatusClass(step.order)}><b>{step.order}</b><span>{step.name}<small>{step.roleName ?? step.permission}</small></span></li>)}
            <li className={document.status === "APPROVED" ? "done current" : ""}><b>✓</b><span>Onaylandı<small>Kurumsal onay</small></span></li>
          </ol>
        </div>}

        <div className="space-tabs dms-detail-tabs" role="tablist" tabIndex={-1} aria-label="Belge detayları" onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(tab);
        }} onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next].focus();
        }}>
          <button type="button" {...tabAttributes("preview")} className={tab === "preview" ? "active" : ""}>Önizleme</button>
          <button type="button" {...tabAttributes("metadata")} className={tab === "metadata" ? "active" : ""}>Belge bilgileri</button>
          <button type="button" {...tabAttributes("tasks")} className={tab === "tasks" ? "active" : ""}>Görevler</button>
          <button type="button" {...tabAttributes("distribution")} className={tab === "distribution" ? "active" : ""}>Dağıtım ve okuma</button>
          {settings?.readingFlowsEnabled && <button type="button" {...tabAttributes("reading")} className={tab === "reading" ? "active" : ""}>Belge iş akışı</button>}
          <button type="button" {...tabAttributes("relations")} className={tab === "relations" ? "active" : ""}>İlişkiler</button>
          <button type="button" {...tabAttributes("retention")} className={tab === "retention" ? "active" : ""}>Saklama</button>
          <button type="button" {...tabAttributes("versions")} className={tab === "versions" ? "active" : ""}>Sürümler ({detail.versions.length})</button>
          <button type="button" {...tabAttributes("history")} className={tab === "history" ? "active" : ""}>Onay geçmişi</button>
          <button type="button" {...tabAttributes("comments")} className={tab === "comments" ? "active" : ""}><MessageSquare size={14} />Görüşler{detail.comments.length ? ` (${detail.comments.length})` : ""}</button>
          <button type="button" {...tabAttributes("contract")} className={tab === "contract" ? "active" : ""}><Sparkles size={14} />AI sözleşme incelemesi{detail.reviewCount ? ` (${detail.reviewCount})` : ""}</button>
          {can("view_history") && <button type="button" {...tabAttributes("activity", openActivity)} className={tab === "activity" ? "active" : ""}><Activity size={14} />Etkinlik</button>}
          {can("manage_access") && <button type="button" {...tabAttributes("access", openAccess)} className={tab === "access" ? "active" : ""}><KeyRound size={14} />Erişim{detail.grants.length ? ` (${detail.grants.length})` : ""}</button>}
        </div>

        {(["preview", "metadata", "tasks", "distribution", ...(settings?.readingFlowsEnabled ? ["reading"] : []), "relations", "retention", "versions", "history", "comments", "contract", ...(can("view_history") ? ["activity"] : []), ...(can("manage_access") ? ["access"] : [])] as DetailTab[]).filter((key) => key !== tab).map((key) => <div key={key} id={`${tabId}-${key}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${key}-tab`} hidden />)}
        <div className="dms-tab-panel" role="tabpanel" id={`${tabId}-${tab}-panel`} aria-labelledby={`${tabId}-${tab}-tab`} tabIndex={0}>
          {tab === "preview" && <>
            {version && version.id !== document.currentVersionId && <InlineNotice kind="info">Sürüm {version.sequence} görüntüleniyor. Güncel sürüm için Sürümler sekmesinden seçim yapın.</InlineNotice>}
            {(canDownload || (access?.flowPreview && versionId===document.currentVersionId)) ? <DocumentPreview key={`${versionId}:${previewPage}`} url={previewUrl} mime={version?.mime ?? ""} pages={pages} start={previewPage} /> : <InlineNotice kind="info">Dosya içeriğini görüntülemek için indirme yetkisi gerekir. Çıkarılan metin aşağıda listelenir.</InlineNotice>}
            {pages.length > 0 && <details className="dms-extracted"><summary>Çıkarılan metni göster · {pages.length} {version?.mime.includes("wordprocessing") ? "metin bölümü" : "sayfa"}</summary>{pages.map((page) => <div key={page.number}><strong>Sayfa / bölüm {page.number}</strong><pre>{page.text || "Bu sayfada metin bulunamadı."}</pre>{page.confidence != null && <span className="dms-muted">OCR güven puanı: %{page.confidence}</span>}</div>)}</details>}
          </>}
          {tab === "metadata" && <form onSubmit={saveMetadata} className="dms-metadata-form">
            <div className="dms-inline-actions start" role="group" aria-label="Belge yaşam döngüsü tarihleri">
              <p className="dms-muted">Belge kabul tarihi: {document.receivedAt ? <time dateTime={document.receivedAt}>{formatDateTime(document.receivedAt)}</time> : "Kabul alanından gelmedi"}</p>
              <p className="dms-muted">Son yayın tarihi: {document.publishedAt ? <time dateTime={document.publishedAt}>{formatDateTime(document.publishedAt)}</time> : "Henüz yayımlanmadı"}</p>
            </div>
            <fieldset disabled={!canEdit || busy} className="dms-fieldset">
              <MetadataFields api={api} data={edit} onChange={setEdit} types={types} definitions={settings?.typeDefinitions} codeDefinitions={settings?.codeDefinitions} systemAdmin={settings?.canManageDocumentTypes} originalNumber={document.number} pinnedSchema={document.typeSchema} disabled={!canEdit || busy} />
              <div className="dms-inline-actions start"><button type="submit" className="primary-button" disabled={!canEdit || busy}>Bilgileri kaydet</button><button type="button" className="secondary-button" disabled={!canEdit || busy} onClick={() => void suggest()}><Sparkles size={15} />Metinden öner</button></div>
            </fieldset>
            <p className="dms-muted">{canEdit ? "Bilgi değişiklikleri sürümlenir." : document.status === "APPROVED" && governed ? "Onaylı belge değiştirilemez; değişiklik için revizyon oluşturun." : "Bu belgeyi düzenleme yetkiniz yok veya belge kilitli."} Gizlilik seviyesi kimlerin görebileceğini belirler: rol yetkisi seviyeyi karşılamayan kullanıcılar belgeyi listede göremez.</p>
            {detail.isOwner && <button type="button" className="secondary-button" disabled={busy} onClick={() => void transition("hold", { hold: !document.hold }, "Saklama kilidi güncellendi.")}><LockKeyhole size={15} />{document.hold ? "Saklama kilidini kaldır" : "Saklama kilidi koy"}</button>}
          </form>}
          {tab === "tasks" && <DocumentTasksPanel api={api} document={document} canAssign={can("assign")} onChanged={refreshAll} />}
          {tab === "distribution" && <DistributionPanel api={api} document={document} versions={detail.versions} canDownload={canDownload} onChanged={refreshAll} />}
          {tab === "reading" && version && <ReadingFlowPanel key={id+version.id} id={id} versionId={version.id} sequence={version.sequence} api={api} directRequest={directRequest} handoff={message=>{notify("success",message);onClose();void onChanged();}}/>}
          {tab === "relations" && <DocumentRelationsPanel key={id} api={api} document={document} canManage={can("manage_relations")} onChanged={refreshAll} onOpen={onOpenDocument} />}
          {tab === "retention" && <DocumentRetentionPanel key={`${id}:${document.revision}`} api={api} document={document} onChanged={refreshAll} />}
          {tab === "versions" && <div className="dms-version-list">{detail.versions.map((item) => <article className="dms-version-card" key={item.id}>
            <div className="dms-version-head"><div><h3>Sürüm {item.sequence}{item.id === document.releasedVersionId && <span className="status-badge approved">Onaylı sürüm</span>}{item.id === document.currentVersionId && <span className="status-badge">Güncel</span>}</h3><p className="dms-muted">{item.filename} · {formatBytes(Number(item.size))} · {formatDateTime(item.createdAt)} · {item.createdBy?.displayName ?? "—"}</p><p className="dms-muted">{processingLabels[item.processing]}{item.pageCount ? ` · ${item.pageCount} sayfa` : ""}{item.processor ? ` · ${item.processor}` : ""}{item.error ? ` · ${item.error}` : ""}</p></div><History size={20} /></div>
            <details className="dms-version-details"><summary>Sürüm bilgileri ve dosya doğrulama</summary><p className="dms-muted">SHA-256: {item.sha256}</p><pre className="dms-json">{JSON.stringify(item.metadata, null, 2)}</pre></details>
            <div className="dms-inline-actions start"><button type="button" className="secondary-button" disabled={busy} onClick={() => void showVersion(item.id)}>Görüntüle</button>{canDownload && <a className="secondary-button" href={documentFileUrl(id, item.id)}><ArrowDownToLine size={14} />İndir</a>}{canEdit && item.id !== document.currentVersionId && <button type="button" className="text-button" disabled={busy} onClick={() => void rollback(item.id)}>Bu sürümden taslak oluştur</button>}</div>
          </article>)}</div>}
          {tab === "history" && (detail.decisions.length ? <div className="dms-decision-list">{detail.decisions.map((decision) => <div className="dms-decision-row" key={decision.id}><CheckCircle2 size={19} /><div><strong>{decisionLabels[decision.action] ?? decision.action}{decision.fromStatus && decision.toStatus && decision.fromStatus !== decision.toStatus ? <span className="dms-muted"> · {statusLabels[decision.fromStatus]} → {statusLabels[decision.toStatus]}</span> : null}</strong><p className="dms-muted">{decision.actor.displayName}{decision.onBehalfOfUserId ? " (vekaleten)" : ""}{decision.targetUser ? ` → ${decision.targetUser.displayName}` : ""} · {formatDateTime(decision.createdAt)} · Sürüm {detail.versions.find((item) => item.id === decision.versionId)?.sequence ?? "—"}</p>{decision.reason && <p>{decision.reason}</p>}</div></div>)}</div> : <EmptyPanel icon={<CheckCircle2 size={28} />} title="Karar kaydı yok" text="Belge henüz iş akışına gönderilmedi." />)}
          {tab === "comments" && <div className="dms-comments">
            {can("comment") && document.status !== "ARCHIVED" && document.status !== "CANCELLED" && <form className="dms-comment-form" onSubmit={submitComment}>
              <label>{commentKind === "OPINION" ? "Görüş" : "Not"}<textarea className="dms-textarea" required maxLength={4000} value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder={commentKind === "OPINION" ? "İnceleme görüşünüzü yazın; denetim izine yazılır." : "Belge hakkında not veya açıklama"} /></label>
              <div className="dms-inline-actions">{can("review") && <label className="dms-checkbox-row"><input type="checkbox" checked={commentKind === "OPINION"} onChange={(event) => setCommentKind(event.target.checked ? "OPINION" : "NOTE")} /><span>Resmi görüş olarak kaydet (inceleme)</span></label>}<button type="submit" className="primary-button" disabled={busy || !commentText.trim()}><MessageSquare size={15} />{commentKind === "OPINION" ? "Görüş bildir" : "Not ekle"}</button></div>
            </form>}
            {detail.comments.length ? <div className="dms-decision-list">{detail.comments.map((comment) => <div className="dms-decision-row" key={comment.id}><MessageSquare size={18} /><div><strong>{comment.author.displayName}<span className="dms-muted"> · {comment.kind === "OPINION" ? "Görüş" : comment.kind === "RETURN" ? "İade notu" : "Not"}{comment.version ? ` · Sürüm ${comment.version.sequence}` : ""} · {formatDateTime(comment.createdAt)}</span></strong><p>{comment.body}</p></div></div>)}</div> : <EmptyPanel icon={<MessageSquare size={28} />} title="Görüş yok" text="Belge hakkında henüz not veya görüş eklenmedi." />}
          </div>}
          {tab === "contract" && <ContractReviewPanel key={document.currentVersionId ?? id} api={api} document={document} canWrite={canEdit} ready={detail.currentVersion?.processing === "READY"} onRefresh={refreshAll} onOpenSource={(page) => { void run(async () => { setVersionId(document.currentVersionId ?? ""); setPages(await api<PageRow[]>(`/api/dms/documents/${id}/pages`)); setPreviewPage(page); activateTab("preview"); }); }} />}
          {tab === "activity" && (activity === null ? <p className="dms-muted">Etkinlik kayıtları alınıyor…</p> : activity.length ? <div className="panel-list activity-timeline">{activity.map((item) => <article className="activity-row" key={item.id}><span className={`activity-icon ${item.outcome?.toLowerCase() ?? "success"}`}><Activity size={18} /></span><div><strong>{item.user?.displayName ?? "Sistem"}{item.actorRole ? ` · ${item.actorRole}` : ""} · {activityLabels[item.action] ?? item.action}</strong><p>{item.objectName || document.title}{item.documentVersion ? ` · Sürüm ${item.documentVersion}` : ""}{item.previousStatus && item.nextStatus && item.previousStatus !== item.nextStatus ? ` · ${statusLabels[item.previousStatus as keyof typeof statusLabels] ?? item.previousStatus} → ${statusLabels[item.nextStatus as keyof typeof statusLabels] ?? item.nextStatus}` : ""}{item.reason ? ` · ${item.reason}` : ""}</p></div><time>{formatDateTime(item.createdAt)}</time></article>)}</div> : <EmptyPanel icon={<Activity size={28} />} title="Etkinlik yok" text="Bu belge için henüz denetim kaydı bulunmuyor." />)}
          {tab === "access" && <div className="dms-access">
            <form className="dms-inline-form dms-grant-form" onSubmit={submitGrant}>
              <label>Kullanıcı<select className="dms-select" required value={grantForm.userId} onChange={(event) => setGrantForm({ ...grantForm, userId: event.target.value })}><option value="">{users === null ? "Kullanıcılar alınıyor…" : "Kullanıcı seçin"}</option>{(users ?? []).map((user) => <option key={user.id} value={user.id}>{user.displayName} · {user.username}</option>)}</select></label>
              <fieldset className="dms-grant-permissions"><legend>İzinler</legend>{grantablePermissions.map((permission) => <label key={permission.key} className="dms-checkbox-row"><input type="checkbox" checked={grantForm.permissions.has(permission.key)} onChange={(event) => { const next = new Set(grantForm.permissions); if (event.target.checked) next.add(permission.key); else next.delete(permission.key); setGrantForm({ ...grantForm, permissions: next }); }} /><span>{permission.label}</span></label>)}</fieldset>
              <label>Gizlilik yetkisi<select className="dms-select" value={grantForm.clearance} onChange={(event) => setGrantForm({ ...grantForm, clearance: event.target.value })}><option value="2">Birim içi</option><option value="3">Kısıtlı</option><option value="4">Gizli</option><option value="5">Çok gizli</option></select><small>Belgenin kendi seviyesinden yüksek yetki verilemez.</small></label>
              <label>Bitiş tarihi (isteğe bağlı)<input className="dms-input" type="date" value={grantForm.expiresAt} onChange={(event) => setGrantForm({ ...grantForm, expiresAt: event.target.value })} /></label>
              <label className="span-two">Gerekçe<input className="dms-input" maxLength={500} value={grantForm.reason} onChange={(event) => setGrantForm({ ...grantForm, reason: event.target.value })} placeholder="Neden erişim veriliyor?" /></label>
              <div className="dms-inline-actions"><button type="submit" className="primary-button" disabled={busy || !grantForm.userId || !grantForm.permissions.size}><KeyRound size={15} />Erişim ver</button></div>
            </form>
            {detail.grants.length ? <div className="management-table-scroll"><table className="management-table"><thead><tr><th>Kullanıcı</th><th>İzinler</th><th>Gizlilik yetkisi</th><th>Bitiş</th><th>Veren</th><th>İşlem</th></tr></thead><tbody>{detail.grants.map((grant) => <tr key={grant.id}><td><strong>{grant.user.displayName}</strong><small className="dms-muted block">{grant.user.username}{grant.reason ? ` · ${grant.reason}` : ""}</small></td><td>{grant.permissions.map((key) => actionLabels[(key.replace("document.", "") as DocumentActionKey)] ?? key).join(", ")}</td><td>{["", "Genel", "Birim içi", "Kısıtlı", "Gizli", "Çok gizli"][grant.clearance] ?? grant.clearance}</td><td>{grant.expiresAt ? formatDate(grant.expiresAt) : "Süresiz"}</td><td>{grant.grantedBy?.displayName ?? "—"}</td><td><button type="button" className="table-action danger-text" disabled={busy} onClick={() => void revokeGrant(grant.id)}>Kaldır</button></td></tr>)}</tbody></table></div> : <EmptyPanel icon={<KeyRound size={28} />} title="Belge bazlı erişim yok" text="Rol ve birim dışında bu belgeye özel erişim verilmedi." />}
          </div>}
        </div>
        <div className="modal-actions"><span className="dms-muted">Oluşturulma {formatDate(document.createdAt)} · Son güncelleme {formatDateTime(document.updatedAt)}{document.expiry ? ` · Geçerlilik ${formatDate(document.expiry)}` : ""}</span><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Kapat</button></div>
      </>}
    </section>
  </div>;
}
