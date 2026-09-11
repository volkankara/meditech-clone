"use client";

import { Activity, Archive, ArrowDownToLine, ArrowUpRight, CheckCircle2, History, LoaderCircle, LockKeyhole, Plus, Sparkles, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { EmptyPanel, errorMessage, formatBytes, formatDate, formatDateTime, useModalFocus, type ApiClient, type NoticeKind } from "../portal-ui";
import { ContractReviewPanel } from "./contract-review";
import { DocumentPreview } from "./document-preview";
import {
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
  type ActivityRow,
  type DmsSettings,
  type DocumentDetail,
  type DocumentMetadata,
  type MetadataSuggestions,
  type PageRow,
  type RoutingResult,
} from "./shared";

type DetailTab = "preview" | "metadata" | "versions" | "history" | "contract" | "activity";

const activityLabels: Record<string, string> = {
  DOCUMENT_CREATED: "Belge yüklendi",
  DOCUMENT_VERSION_ADDED: "Yeni sürüm yüklendi",
  DOCUMENT_METADATA_UPDATED: "Belge bilgileri güncellendi",
  DOCUMENT_ROLLED_BACK: "Önceki sürümden taslak oluşturuldu",
  DOCUMENT_PROCESSED: "Belge işlendi",
  DOCUMENT_PROCESSING_FAILED: "Metin çıkarımı başarısız",
  DOCUMENT_SUBMITTED: "Onaya gönderildi",
  DOCUMENT_APPROVED: "Onaylandı",
  DOCUMENT_REJECTED: "Düzeltme istendi",
  DOCUMENT_ARCHIVED: "Arşivlendi",
  DOCUMENT_RESTORED: "Arşivden çıkarıldı",
  DOCUMENT_HOLD_UPDATED: "Saklama kilidi güncellendi",
  DOCUMENT_FILE_DOWNLOADED: "Dosya indirildi",
  DOCUMENT_FILE_PREVIEWED: "Dosya önizlendi",
  DOCUMENT_ROUTED_AUTOMATICALLY: "Otomatik yönlendirildi",
  DOCUMENT_ROUTED_MANUALLY: "Elle yönlendirildi",
  CONTRACT_REVIEW_COMPLETED: "Sözleşme AI incelemesi tamamlandı",
  CONTRACT_REVIEW_FAILED: "Sözleşme AI incelemesi başarısız",
  CONTRACT_DRAFT_CREATED: "AI önerilerinden taslak oluşturuldu",
};

export function DocumentDetailModal({ api, id, settings, startPage = 1, onClose, onChanged, notify, processFile }: {
  api: ApiClient;
  id: string;
  settings: DmsSettings | null;
  startPage?: number;
  onClose: () => void;
  onChanged: () => Promise<void>;
  notify: (kind: NoticeKind, message: string) => void;
  processFile: (documentId: string, versionId: string, file: File) => Promise<RoutingResult | null>;
}) {
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [pages, setPages] = useState<PageRow[]>([]);
  const [versionId, setVersionId] = useState("");
  const [tab, setTab] = useState<DetailTab>("preview");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [hint, setHint] = useState("");
  const [edit, setEdit] = useState<DocumentMetadata>(emptyMetadata);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [versionOpen, setVersionOpen] = useState(false);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [previewPage, setPreviewPage] = useState(startPage);
  const [activity, setActivity] = useState<ActivityRow[] | null>(null);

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
        const initialPages = await api<PageRow[]>(`/api/dms/documents/${id}/pages`);
        if (!live) return;
        setDetail(data);
        setEdit(metadataOf(data.document));
        setVersionId(data.document.currentVersionId ?? "");
        setPages(initialPages);
      })
      .catch((error) => {
        if (live) setMessage(errorMessage(error, "Belge açılamadı."));
      });
    return () => {
      live = false;
    };
  }, [api, id]);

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
  const version = detail?.versions.find((item) => item.id === versionId) ?? null;
  const permissions = new Set(detail?.permissions ?? []);
  const closed = Boolean(detail?.space.closedAt);
  const canManage = permissions.has("EDIT") && !closed;
  const canEdit = canManage && Boolean(document) && !["REVIEW", "ARCHIVED"].includes(document?.status ?? "");
  const canApprove = permissions.has("APPROVE") && !closed;
  const canDownload = permissions.has("DOWNLOAD");
  const types = settings?.documentTypes ?? fallbackDocumentTypes;

  const refreshAll = async () => {
    await load();
    await onChanged();
  };

  const transition = (action: string, extra: Record<string, unknown> = {}) => run(async () => {
    if (!document) return;
    await postJson(api, `/api/dms/documents/${id}/${action}`, { revision: document.revision, ...extra });
    setRejectOpen(false);
    setReason("");
    await refreshAll();
    notify("success", "Belge durumu güncellendi.");
  });

  const saveMetadata = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      if (!document) return;
      await postJson(api, `/api/dms/documents/${id}/metadata`, { revision: document.revision, metadata: edit });
      await refreshAll();
      notify("success", "Belge bilgileri yeni bir taslak sürümüne kaydedildi.");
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
    setTab("preview");
  });

  const rollback = (sourceVersionId: string) => run(async () => {
    if (!document) return;
    await postJson(api, `/api/dms/documents/${id}/rollback`, { revision: document.revision, versionId: sourceVersionId });
    await refreshAll();
    notify("success", "Seçili sürümden yeni taslak oluşturuldu.");
  });

  const openActivity = () => {
    setTab("activity");
    if (activity === null) {
      api<ActivityRow[]>(`/api/dms/documents/${id}/activity`).then(setActivity).catch((error) => setMessage(errorMessage(error)));
    }
  };

  const previewUrl = documentFileUrl(id, versionId || undefined, true);

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <section ref={dialogRef} tabIndex={-1} className="modal dms-document-modal" role="dialog" aria-modal="true" aria-labelledby="document-detail-title">
      {!detail || !document ? <div className="modal-head"><div><span className="eyebrow">BELGE DETAYI</span><h2 id="document-detail-title">Belge açılıyor</h2><p>{message || "Bilgiler alınıyor…"}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19} /></button></div> : <>
        <div className="modal-head dms-detail-head">
          <div>
            <span className="eyebrow">{document.number} · BELGE DETAYI · {detail.space.name}</span>
            <h2 id="document-detail-title">{document.title}</h2>
            <p>{document.type} · {document.project || "Proje belirtilmedi"}{document.company ? ` · ${document.company}` : ""}</p>
            <div className="dms-detail-badges"><DocumentStatusPill status={document.status} />{detail.currentVersion && <span className={`status-badge ${detail.currentVersion.processing.toLowerCase()}`}>{processingLabels[detail.currentVersion.processing]}</span>}{document.hold && <span className="status-badge"><LockKeyhole size={11} /> Saklama kilidi</span>}<span className="status-badge">{confidentialityLabels[document.confidentiality]}</span>{detail.intake && <span className="status-badge">{intakeStatusLabels[detail.intake.status]}</span>}</div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat" disabled={busy}><X size={19} /></button>
        </div>
        {message && <InlineNotice kind="error">{message}</InlineNotice>}
        {hint && <InlineNotice kind="info">{hint}</InlineNotice>}
        <div className="dms-detail-actions">
          {canDownload && <a className="secondary-button" href={documentFileUrl(id, versionId || undefined)}><ArrowDownToLine size={15} />İndir</a>}
          {canEdit && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setVersionFile(null); setVersionOpen((value) => !value); }}><Plus size={15} />Yeni sürüm</button>}
          {canEdit && ["DRAFT", "REJECTED"].includes(document.status) && <button type="button" className="primary-button" disabled={busy} onClick={() => void transition("submit")}>Onaya gönder<ArrowUpRight size={15} /></button>}
          {document.status === "REVIEW" && canApprove && <><button type="button" className="primary-button" disabled={busy} onClick={() => void transition("decision", { action: "approve" })}><CheckCircle2 size={15} />Onayla</button><button type="button" className="secondary-button" disabled={busy} onClick={() => setRejectOpen((value) => !value)}>Düzeltme iste</button></>}
          {canManage && !["REVIEW", "ARCHIVED"].includes(document.status) && <button type="button" className="secondary-button" disabled={busy} onClick={() => void transition("archive")}><Archive size={15} />Arşivle</button>}
          {canManage && document.status === "ARCHIVED" && <button type="button" className="secondary-button" disabled={busy} onClick={() => void transition("restore")}>Arşivden çıkar</button>}
          {busy && <LoaderCircle className="spin" size={16} />}
        </div>
        {rejectOpen && <form className="dms-inline-form" onSubmit={(event) => { event.preventDefault(); void transition("decision", { action: "reject", reason }); }}><label>Düzeltme gerekçesi<textarea className="dms-textarea" required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Belge sorumlusuna hangi bilgilerin düzeltilmesi gerektiğini belirtin." /></label><div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={() => setRejectOpen(false)}>Vazgeç</button><button type="submit" className="danger-button" disabled={busy}>Düzeltme talebini kaydet</button></div></form>}
        {versionOpen && <form className="dms-inline-form" onSubmit={uploadVersion}><label>Yeni dosya sürümü<input className="dms-input" type="file" required accept={settings?.accept ?? fallbackAccept} onChange={(event) => setVersionFile(event.target.files?.[0] ?? null)} /><small>Önceki dosya korunur. Yeni sürüm taslak olarak eklenir ve metin çıkarımı tarayıcıda çalışır. En fazla {formatBytes(settings?.maxDocumentBytes ?? 20 * 1024 * 1024)}.</small></label><div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={() => setVersionOpen(false)}>Vazgeç</button><button type="submit" className="primary-button" disabled={busy || !versionFile}>Sürümü yükle ve işle</button></div></form>}
        {document.releasedVersionId && document.releasedVersionId !== document.currentVersionId && <InlineNotice kind="info">Yeni taslak üzerinde çalışılıyor. Önceki onaylı sürüm, Sürümler bölümünde korunuyor.</InlineNotice>}
        {detail.intake && detail.intake.status !== "ROUTED" && <InlineNotice kind="info">Belge kabul: {detail.intake.reason || intakeStatusLabels[detail.intake.status]}{detail.intake.predictedType ? ` · Tahmin: ${detail.intake.predictedType} (kural puanı ${detail.intake.confidence})` : ""}</InlineNotice>}

        <div className="space-tabs dms-detail-tabs" role="tablist" aria-label="Belge detayları">
          <button type="button" role="tab" aria-selected={tab === "preview"} className={tab === "preview" ? "active" : ""} onClick={() => setTab("preview")}>Önizleme</button>
          <button type="button" role="tab" aria-selected={tab === "metadata"} className={tab === "metadata" ? "active" : ""} onClick={() => setTab("metadata")}>Belge bilgileri</button>
          <button type="button" role="tab" aria-selected={tab === "versions"} className={tab === "versions" ? "active" : ""} onClick={() => setTab("versions")}>Sürümler ({detail.versions.length})</button>
          <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>Onay geçmişi</button>
          <button type="button" role="tab" aria-selected={tab === "contract"} className={tab === "contract" ? "active" : ""} onClick={() => setTab("contract")}><Sparkles size={14} />AI sözleşme incelemesi{detail.reviewCount ? ` (${detail.reviewCount})` : ""}</button>
          <button type="button" role="tab" aria-selected={tab === "activity"} className={tab === "activity" ? "active" : ""} onClick={openActivity}><Activity size={14} />Etkinlik</button>
        </div>

        <div className="dms-tab-panel" role="tabpanel">
          {tab === "preview" && <>
            {version && version.id !== document.currentVersionId && <InlineNotice kind="info">Sürüm {version.sequence} görüntüleniyor. Güncel sürüm için Sürümler sekmesinden seçim yapın.</InlineNotice>}
            {canDownload ? <DocumentPreview key={`${versionId}:${previewPage}`} url={previewUrl} mime={version?.mime ?? ""} pages={pages} start={previewPage} /> : <InlineNotice kind="info">Dosya içeriğini görüntülemek için indirme yetkisi gerekir. Çıkarılan metin aşağıda listelenir.</InlineNotice>}
            {pages.length > 0 && <details className="dms-extracted"><summary>Çıkarılan metni göster · {pages.length} {version?.mime.includes("wordprocessing") ? "metin bölümü" : "sayfa"}</summary>{pages.map((page) => <div key={page.number}><strong>Sayfa / bölüm {page.number}</strong><pre>{page.text || "Bu sayfada metin bulunamadı."}</pre>{page.confidence != null && <span className="dms-muted">OCR güven puanı: %{page.confidence}</span>}</div>)}</details>}
          </>}
          {tab === "metadata" && <form onSubmit={saveMetadata} className="dms-metadata-form">
            <fieldset disabled={!canEdit || busy} className="dms-fieldset">
              <MetadataFields data={edit} onChange={setEdit} types={types} disabled={!canEdit || busy} />
              <div className="dms-inline-actions start"><button type="submit" className="primary-button" disabled={!canEdit || busy}>Bilgileri kaydet</button><button type="button" className="secondary-button" disabled={!canEdit || busy} onClick={() => void suggest()}><Sparkles size={15} />Metinden öner</button></div>
            </fieldset>
            <p className="dms-muted">Bilgi değişiklikleri sürümlenir. Sınıflandırma etiketi erişim yetkisini değiştirmez; erişim ortak alan üyeliğiyle belirlenir.</p>
            {detail.isOwner && <button type="button" className="secondary-button" disabled={busy} onClick={() => void transition("hold", { hold: !document.hold })}><LockKeyhole size={15} />{document.hold ? "Saklama kilidini kaldır" : "Saklama kilidi koy"}</button>}
          </form>}
          {tab === "versions" && <div className="dms-version-list">{detail.versions.map((item) => <article className="dms-version-card" key={item.id}>
            <div className="dms-version-head"><div><h3>Sürüm {item.sequence}{item.id === document.releasedVersionId && <span className="status-badge approved">Onaylı sürüm</span>}{item.id === document.currentVersionId && <span className="status-badge">Güncel</span>}</h3><p className="dms-muted">{item.filename} · {formatBytes(Number(item.size))} · {formatDateTime(item.createdAt)} · {item.createdBy?.displayName ?? "—"}</p><p className="dms-muted">{processingLabels[item.processing]}{item.pageCount ? ` · ${item.pageCount} sayfa` : ""}{item.processor ? ` · ${item.processor}` : ""}{item.error ? ` · ${item.error}` : ""}</p></div><History size={20} /></div>
            <details className="dms-version-details"><summary>Sürüm bilgileri ve dosya doğrulama</summary><p className="dms-muted">SHA-256: {item.sha256}</p><pre className="dms-json">{JSON.stringify(item.metadata, null, 2)}</pre></details>
            <div className="dms-inline-actions start"><button type="button" className="secondary-button" disabled={busy} onClick={() => void showVersion(item.id)}>Görüntüle</button>{canDownload && <a className="secondary-button" href={documentFileUrl(id, item.id)}><ArrowDownToLine size={14} />İndir</a>}{canEdit && item.id !== document.currentVersionId && <button type="button" className="text-button" disabled={busy} onClick={() => void rollback(item.id)}>Bu sürümden taslak oluştur</button>}</div>
          </article>)}</div>}
          {tab === "history" && (detail.decisions.length ? <div className="dms-decision-list">{detail.decisions.map((decision) => <div className="dms-decision-row" key={decision.id}><CheckCircle2 size={19} /><div><strong>{decisionLabels[decision.action] ?? decision.action}</strong><p className="dms-muted">{decision.actor.displayName} · {formatDateTime(decision.createdAt)} · Sürüm {detail.versions.find((item) => item.id === decision.versionId)?.sequence ?? "—"}</p>{decision.reason && <p>{decision.reason}</p>}</div></div>)}</div> : <EmptyPanel icon={<CheckCircle2 size={28} />} title="Karar kaydı yok" text="Belge henüz onay sürecine gönderilmedi." />)}
          {tab === "contract" && <ContractReviewPanel key={document.currentVersionId ?? id} api={api} document={document} canWrite={canManage} ready={detail.currentVersion?.processing === "READY"} onRefresh={refreshAll} onOpenSource={(page) => { void run(async () => { setVersionId(document.currentVersionId ?? ""); setPages(await api<PageRow[]>(`/api/dms/documents/${id}/pages`)); setPreviewPage(page); setTab("preview"); }); }} />}
          {tab === "activity" && (activity === null ? <p className="dms-muted">Etkinlik kayıtları alınıyor…</p> : activity.length ? <div className="panel-list activity-timeline">{activity.map((item) => <article className="activity-row" key={item.id}><span className={`activity-icon ${item.outcome?.toLowerCase() ?? "success"}`}><Activity size={18} /></span><div><strong>{item.user?.displayName ?? "Sistem"} · {activityLabels[item.action] ?? item.action}</strong><p>{item.objectName || document.title}</p></div><time>{formatDateTime(item.createdAt)}</time></article>)}</div> : <EmptyPanel icon={<Activity size={28} />} title="Etkinlik yok" text="Bu belge için henüz denetim kaydı bulunmuyor." />)}
        </div>
        <div className="modal-actions"><span className="dms-muted">Oluşturulma {formatDate(document.createdAt)} · Son güncelleme {formatDateTime(document.updatedAt)}{document.expiry ? ` · Geçerlilik ${formatDate(document.expiry)}` : ""}</span><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Kapat</button></div>
      </>}
    </section>
  </div>;
}
