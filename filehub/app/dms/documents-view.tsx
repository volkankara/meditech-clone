"use client";

import { filehubUrl } from "../workspace-runtime";
import { ArrowDownToLine, BookOpen, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, Clock, CornerUpLeft, FileText, Files, LoaderCircle, Plus, RefreshCw, ScanText, Sparkles, Upload, UserCheck, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyPanel, errorMessage, focusFormError, formatBytes, formatDate, PageTitle, useModalFocus, type ApiClient, type NoticeKind } from "../portal-ui";
import { DocumentDetailModal } from "./document-detail";
import { extractDocumentText, isAbortError, type ExtractionResult } from "./processing";
import { DocumentTypeManager } from "./document-type-manager";
import { DocumentCodeManager } from "./document-code-manager";
import { CreateFromTemplateModal, DocumentTemplateManager } from "./document-templates";
import { DocumentViews, type SavedDocumentView } from "./document-views";
import { RetentionPolicyManager, RetentionReport } from "./retention";
import {
  applySuggestions,
  DocumentStatusPill,
  DynamicMetadataFields,
  confidentialityLabels,
  emptyMetadata,
  fallbackAccept,
  fallbackDocumentTypes,
  fetchVersionFile,
  MetadataFields,
  selectedCodeDefinition,
  metadataFieldLabels,
  postJson,
  processingLabels,
  statusLabels,
  titleFromFilename,
  uploadableSpaces,
  type DmsSettings,
  type DocumentList,
  type DocumentMetadata,
  type DocumentStats,
  type JobRow,
  type JobList,
  type MetadataField,
  type MetadataSuggestions,
  type ProcessingResponse,
  type RoutingResult,
  type SpaceOption,
  type DynamicValues,
} from "./shared";

export type Notify = (kind: NoticeKind, message: string) => void;
type CenterTab = "all" | "review" | "mine" | "jobs" | "archive";
type LoadedCenter = { key: string; list: DocumentList; stats: DocumentStats; jobs: JobList };

const emptyList: DocumentList = { documents: [], total: 0, page: 1, pages: 1, nextCursor: null };
const emptyJobs: JobList = { jobs: [], total: 0, page: 1, pages: 1, nextCursor: null };

/** Server mode only queues work; legacy development mode can persist browser extraction. */
export function useDocumentProcessor(api: ApiClient, notify: Notify, settings?: DmsSettings | null) {
  const [progress, setProgress] = useState("");
  const processFile = useCallback(async (documentId: string, versionId: string, file: File, prepared?: ExtractionResult | null): Promise<RoutingResult | null> => {
    if (settings?.serverProcessing !== false) {
      notify("success", "Belge kaydedildi; metin çıkarımı sunucuda tamamlanacak.");
      return null;
    }
    setProgress(prepared?.complete ? "Belge metni kaydediliyor…" : "Belge metni hazırlanıyor…");
    try {
      // Yükleme öncesi inceleme belgenin tüm sayfalarını okuduysa metin yeniden çıkarılmaz.
      const extracted = prepared?.complete ? prepared : await extractDocumentText(file, setProgress);
      const processed = await postJson<ProcessingResponse>(api, `/api/dms/documents/${documentId}/processing`, { versionId, pages: extracted.pages, processor: extracted.processor });
      const routing = processed.routing;
      notify("success", routing?.status === "routed"
        ? "Belge türü belirlendi ve departman alanına yönlendirildi."
        : routing?.status === "needs_review"
          ? "Belge işlendi; belge kabul alanında yönlendirme kontrolü bekliyor."
          : processed.alreadyProcessed ? "Belge daha önce işlenmişti." : "Belge kaydedildi ve içerik aramasına eklendi.");
      return routing;
    } catch (error) {
      await postJson(api, `/api/dms/documents/${documentId}/processing`, { versionId, error: errorMessage(error, "Belge işlenemedi.").slice(0, 300) }).catch(() => undefined);
      notify("error", "Dosya kaydedildi; metin çıkarımı tamamlanamadı. Belge işleme bölümünden tekrar deneyebilirsiniz.");
      return null;
    } finally {
      setProgress("");
    }
  }, [api, notify, settings?.serverProcessing]);
  return { progress, processFile };
}

export function ProcessingBanner({ progress }: { progress: string }) {
  if (!progress) return null;
  return <div className="content-progress dms-progress" role="status"><LoaderCircle className="spin" size={16} /><span><strong>{progress}</strong><small>İşlem sırasında bu sekmeyi açık tutun.</small></span></div>;
}

export function DocumentCenter({ api, spaces, settings, search, notify, onSpacesChanged, onCatalogueChanged, spaceId, spaceName }: {
  api: ApiClient;
  spaces: SpaceOption[];
  settings: DmsSettings | null;
  search: string;
  notify: Notify;
  onSpacesChanged: () => Promise<void>;
  onCatalogueChanged?: () => Promise<void>;
  spaceId?: string;
  spaceName?: string;
}) {
  const embedded = Boolean(spaceId);
  const [tab, setTab] = useState<CenterTab>("all");
  const [activeView, setActiveView] = useState<SavedDocumentView | null>(null);
  const [spaceFilter, setSpaceFilter] = useState(spaceId ?? "");
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [cursorPages, setCursorPages] = useState<Record<number, string>>({});
  const [filterDraft, setFilterDraft] = useState<Record<string, string>>({});
  const [metadataDraft, setMetadataDraft] = useState<DynamicValues>({});
  const [extraFilters, setExtraFilters] = useState<Record<string, string>>({});
  const after = page > 1 ? cursorPages[page] : undefined;
  const [query, setQuery] = useState("");
  const [tick, setTick] = useState(0);
  const [loaded, setLoaded] = useState<LoadedCenter | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [codesOpen, setCodesOpen] = useState(false);
  const [retentionOpen, setRetentionOpen] = useState(false);
  const [retentionReportOpen, setRetentionReportOpen] = useState(false);
  const [detail, setDetail] = useState<{ id: string; page: number } | null>(null);
  const [roleTargets, setRoleTargets] = useState<SpaceOption[] | null>(null);
  const { progress, processFile } = useDocumentProcessor(api, notify, settings);
  const types = settings?.documentTypes ?? fallbackDocumentTypes;
  // Yükleme hedefleri: eski alan yükleme biti ya da birim rolü (document.create) olan alanlar; sunucu listesi öncelikli.
  const uploadTargets = useMemo(() => {
    const base = roleTargets ?? uploadableSpaces(spaces);
    return base.filter((space) => !spaceId || space.id === spaceId);
  }, [roleTargets, spaces, spaceId]);
  const effectiveSpace = spaceId ?? spaceFilter;
  const loadKey = JSON.stringify({ activeView, tab, effectiveSpace, typeFilter, statusFilter, extraFilters, page, after, query, tick });
  const filterSchema = settings?.typeDefinitions?.find((definition) => definition.name === typeFilter)?.schema;
  useEffect(() => {
    if (!settings?.serverProcessing) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 5000);
    return () => window.clearInterval(timer);
  }, [settings?.serverProcessing]);

  useEffect(() => {
    let ignore = false;
    api<SpaceOption[]>("/api/dms/upload-targets").then((targets) => {
      if (!ignore) setRoleTargets(targets);
    }).catch(() => {
      if (!ignore) setRoleTargets(null);
    });
    return () => {
      ignore = true;
    };
  }, [api, spaces]);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => {
      setActiveView(null);
      setQuery(search.trim());
      setPage(1);
      setCursorPages({});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  // Liste, istatistik ve iş kuyruğu; filtre anahtarı değişince yeniden alınır, gecikmiş yanıtlar yok sayılır.
  useEffect(() => {
    let ignore = false;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(extraFilters)) if (value) params.set(key, value);
    if (effectiveSpace) params.set("space", effectiveSpace);
    if (query) params.set("q", query);
    if (typeFilter) params.set("type", typeFilter);
    if (tab === "archive") params.set("status", "ARCHIVED,CANCELLED");
    else if (tab === "review") params.set("queue", "pending");
    else if (tab === "mine") params.set("queue", "mine");
    else if (statusFilter) params.set("status", statusFilter);
    params.set("page", String(page));
    if (after) params.set("after", after);
    const jobParams = new URLSearchParams({ paged: "1", page: String(page) });
    if (query) jobParams.set("q", query);
    if (effectiveSpace) jobParams.set("space", effectiveSpace);
    if (after) jobParams.set("after", after);
    Promise.all([
      tab === "jobs" ? Promise.resolve(emptyList) : api<DocumentList>(activeView ? `/api/dms/views/${activeView.id}/documents?${new URLSearchParams({ page: String(page), ...(after ? { after } : {}) })}` : `/api/dms/documents?${params}`),
      api<DocumentStats>("/api/dms/stats"),
      tab === "jobs" ? api<JobList>(`/api/dms/jobs?${jobParams}`) : Promise.resolve(emptyJobs),
    ]).then(([list, stats, jobs]) => {
      if (ignore) return;
      setLoaded({ key: loadKey, list, stats, jobs });
    }).catch((error) => {
      if (!ignore && after) { setPage(1); setCursorPages({}); }
      if (!ignore) notify("error", errorMessage(error, "Belgeler alınamadı."));
    });
    return () => {
      ignore = true;
    };
  }, [api, notify, loadKey, activeView, effectiveSpace, query, typeFilter, statusFilter, extraFilters, tab, page, after, spaceId]);

  const loading = loaded?.key !== loadKey;
  const list = loaded?.list ?? emptyList;
  const stats = loaded?.stats ?? null;
  const jobList = loaded?.jobs ?? emptyJobs;
  const jobs = jobList.jobs;
  const refresh = useCallback(async () => setTick((value) => value + 1), []);

  const changeTab = (next: CenterTab) => {
    setActiveView(null);
    setTab(next);
    setPage(1);
    setCursorPages({});
    setStatusFilter("");
  };

  const retryJob = async (job: JobRow) => {
    try {
      if (settings?.serverProcessing) {
        await postJson(api, `/api/dms/documents/${job.documentId}/reprocess`, { versionId: job.versionId });
        notify("success", "Belge sunucuda işleme kuyruğuna alındı.");
        await refresh();
        return;
      }
      const file = await fetchVersionFile(job.documentId, job.versionId, job.filename, job.mime);
      await processFile(job.documentId, job.versionId, file);
      await refresh();
    } catch (error) {
      notify("error", errorMessage(error, "İş yeniden çalıştırılamadı."));
    }
  };

  const submitUpload = async (input: { spaceId: string; metadata: DocumentMetadata; file: File; uploadId: string; prepared: ExtractionResult | null }) => {
    const form = new FormData();
    form.set("spaceId", input.spaceId);
    form.set("uploadId", input.uploadId);
    form.set("metadata", JSON.stringify(input.metadata));
    form.set("file", input.file);
    const result = await api<{ id: string; versionId: string; duplicate: { id: string; title: string } | null; replayed: boolean }>("/api/dms/documents", { method: "POST", body: form });
    setUploadOpen(false);
    await refresh();
    if (!result.replayed) await processFile(result.id, result.versionId, input.file, input.prepared);
    if (result.duplicate) notify("info", `Aynı içeriğe sahip başka bir kayıt da var (“${result.duplicate.title}”); her iki belge korundu.`);
    await refresh();
    await onSpacesChanged();
    setDetail({ id: result.id, page: 1 });
  };

  const summaryTiles = stats ? [
    { label: "Toplam belge", value: stats.total, hint: "Arşiv ve iptal dışındaki belgeler", icon: <Files size={20} /> },
    { label: "İş akışında", value: stats.review, hint: "İnceleme, kontrol ve onay bekleyen", icon: <ClipboardCheck size={20} /> },
    { label: "Bana atanan", value: stats.assigned ?? 0, hint: "Üzerimdeki görevler", icon: <UserCheck size={20} /> },
    { label: "İade / ret", value: stats.returned ?? 0, hint: "Düzeltme bekleyen", icon: <CornerUpLeft size={20} /> },
    { label: "İşlenen sayfa", value: stats.pages, hint: `${formatBytes(Number(stats.bytes))} belge içeriği`, icon: <BookOpen size={20} /> },
    { label: "Geçerliliği yaklaşan", value: stats.expiring, hint: "Önümüzdeki 30 gün", icon: <Clock size={20} /> },
  ] : [];

  const actions = <div className="heading-actions"><button type="button" className="primary-button" disabled={!uploadTargets.length || !settings} onClick={() => setCreateOpen(true)}>Şablondan belge oluştur</button>{!embedded && <a className="secondary-button" href={filehubUrl("/api/dms/export")} title="Belge listesini PDF olarak indirir"><ArrowDownToLine size={16} />Envanteri indir</a>}<button type="button" className="secondary-button" onClick={() => void refresh()} disabled={loading}><RefreshCw size={16} />Yenile</button><button type="button" className="primary-button" onClick={() => setUploadOpen(true)} disabled={!uploadTargets.length || Boolean(progress)}><Plus size={17} />Belge Yükle</button></div>;

  const body = <>
    <div className="dms-inline-actions start">{settings?.canManageDocumentTypes && <><button type="button" className="secondary-button" onClick={() => setTemplatesOpen(true)}>Belge şablonlarını yönet</button><button type="button" className="secondary-button" onClick={() => setTypesOpen(true)}>Belge türlerini yönet</button><button type="button" className="secondary-button" onClick={() => setCodesOpen(true)}>Belge kodlarını yönet</button><button type="button" className="secondary-button" onClick={() => setRetentionOpen(true)}>Saklama politikalarını yönet</button></>}<button type="button" className="secondary-button" onClick={() => setRetentionReportOpen(true)}>Saklama aday raporu</button></div>
    {retentionOpen && <RetentionPolicyManager api={api} types={settings?.typeDefinitions ?? []} onClose={() => setRetentionOpen(false)} />}
    {retentionReportOpen && <RetentionReport api={api} spaceId={effectiveSpace || undefined} onClose={() => setRetentionReportOpen(false)} />}
    {templatesOpen && settings && <DocumentTemplateManager api={api} settings={settings} spaces={uploadTargets} onClose={() => setTemplatesOpen(false)} />}
    {createOpen && settings && <CreateFromTemplateModal api={api} settings={settings} spaces={uploadTargets} defaultSpaceId={spaceId ?? spaceFilter} onClose={() => setCreateOpen(false)} onCreated={async (id, versionId) => { setCreateOpen(false); setDetail({ id, page: 1 }); notify("success", "Belge şablondan oluşturuldu ve taslak olarak kaydedildi."); await refresh(); await onSpacesChanged(); if (!settings.serverProcessing) { try { const file = await fetchVersionFile(id, versionId, "belge.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"); await processFile(id, versionId, file); } catch (error) { notify("error", errorMessage(error, "Belge kaydedildi; metin işlemesi yeniden denenebilir.")); } await refresh(); } }} />}
    {typesOpen && <DocumentTypeManager api={api} onClose={() => setTypesOpen(false)} onChanged={onCatalogueChanged ?? onSpacesChanged} />}
    {codesOpen && <DocumentCodeManager api={api} types={settings?.typeDefinitions ?? []} onClose={() => setCodesOpen(false)} onChanged={onCatalogueChanged ?? onSpacesChanged} />}
    {embedded
      ? <div className="panel-heading"><div><span className="eyebrow">BELGE MERKEZİ</span><h2>{spaceName} belgeleri</h2><p>Bu ortak alanın sürümlenen ve onay akışına bağlı belgeleri.</p></div>{actions}</div>
      : <PageTitle eyebrow="BELGE MERKEZİ" title="Belgeleriniz, tek bir yerde." description="Sürümlenen, aranabilir ve iş akışına bağlı kurumsal belgeler. Görebildikleriniz rolünüz, biriminiz ve belgelerin gizlilik seviyesine göre belirlenir; dosyalar ortak alanların Nextcloud klasöründe korunur." action={actions} />}
    {!embedded && stats && <div className="summary-grid dms-summary">{summaryTiles.map((tile) => <article key={tile.label}><div className="summary-icon">{tile.icon}</div><span>{tile.label}</span><strong>{tile.value}</strong><small>{tile.hint}</small></article>)}</div>}
    {!embedded && stats && ((stats.assigned ?? 0) > 0 || stats.pending > 0) && <div className="dms-quick-grid">{(stats.assigned ?? 0) > 0 && <button type="button" className="dms-quick-card" onClick={() => changeTab("mine")}><UserCheck size={22} /><div><strong>{stats.assigned} belge sizi bekliyor</strong><p>Size atanan görevleri aç</p></div><ChevronRight size={18} /></button>}{stats.pending > 0 && <button type="button" className="dms-quick-card" onClick={() => changeTab("jobs")}><ScanText size={22} /><div><strong>{stats.pending} belge işlenecek</strong><p>OCR ve metin çıkarımına devam et</p></div><ChevronRight size={18} /></button>}</div>}
    <div className="file-toolbar dms-toolbar"><div><button type="button" className={`toolbar-button ${tab === "all" ? "active" : ""}`} onClick={() => changeTab("all")}>Tüm belgeler</button><button type="button" className={`toolbar-button ${tab === "review" ? "active" : ""}`} onClick={() => changeTab("review")}>Onay kuyruğu{stats?.review ? ` (${stats.review})` : ""}</button><button type="button" className={`toolbar-button ${tab === "mine" ? "active" : ""}`} onClick={() => changeTab("mine")}>Bana atananlar{stats?.assigned ? ` (${stats.assigned})` : ""}</button><button type="button" className={`toolbar-button ${tab === "jobs" ? "active" : ""}`} onClick={() => changeTab("jobs")}>Belge işleme{stats?.pending ? ` (${stats.pending})` : ""}</button><button type="button" className={`toolbar-button ${tab === "archive" ? "active" : ""}`} onClick={() => changeTab("archive")}>Kayıt arşivi{stats?.archived ? ` (${stats.archived + (stats.cancelled ?? 0)})` : ""}</button></div><span>{tab === "jobs" ? `${jobList.total} iş` : `${list.total} belge`}</span></div>
    {tab === "jobs" ? <div className="management-card dms-jobs">
      <div className="dms-panel-note">{settings?.serverProcessing !== false ? "Metin çıkarımı ve OCR sunucu işçisiyle tamamlanır. Aktif işlem ve zararlı dosya yeniden başlatılamaz." : "Metin çıkarımı ve OCR tarayıcınızda çalışır; dosyalar ve sonuçlar kalıcı saklanır. İşlem sırasında sekmeyi açık tutun."}</div>
      {jobs.length ? jobs.map((job) => <div className="dms-job-row" key={job.id}><ScanText size={20} /><div><button type="button" className="dms-link" onClick={() => setDetail({ id: job.documentId, page: 1 })}>{job.title}</button><p className="dms-muted">{job.filename} · Sürüm {job.sequence} · {processingLabels[job.status]}{job.attempts ? ` · ${job.attempts} deneme` : ""}{job.deadLetterAt ? " · Hata kuyruğu" : ""}{!job.isCurrent ? " · Geçmiş sürüm" : ""}</p>{job.error && <p className="dms-danger">{job.error}</p>}</div><button type="button" className="secondary-button" disabled={Boolean(progress) || !job.canProcess || loading} onClick={() => void retryJob(job)}><RefreshCw size={15} />İşle</button></div>) : <EmptyPanel icon={<CheckCircle2 size={28} />} title={loading ? "İşler alınıyor" : query ? "Aramanıza uygun iş bulunamadı" : "Tüm işler tamamlandı"} text={loading ? "Bekleyen işler listeleniyor." : "Bekleyen veya hatalı metin çıkarımı işi yok."} />}
      <div className="management-pagination"><span>{jobList.total} iş · Sayfa {jobList.page} / {jobList.pages}</span><div><button type="button" className="secondary-button" disabled={loading || jobList.page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={15} />Önceki</button><button type="button" className="secondary-button" disabled={loading || !jobList.nextCursor} onClick={() => { if (jobList.nextCursor) { setCursorPages((values) => ({ ...values, [page + 1]: jobList.nextCursor! })); setPage((value) => value + 1); } }}>Sonraki<ChevronRight size={15} /></button></div></div>
    </div> : <div className="management-card">
      <DocumentViews api={api} spaceId={spaceId} active={activeView} filters={{ ...extraFilters, ...(effectiveSpace ? { space: effectiveSpace } : {}), ...(query ? { q: query } : {}), ...(typeFilter ? { type: typeFilter } : {}), ...(tab === "archive" ? { status: "ARCHIVED,CANCELLED" } : tab === "review" ? { queue: "pending" } : tab === "mine" ? { queue: "mine" } : statusFilter ? { status: statusFilter } : {}) }} onSelect={(view) => { setActiveView(view); setPage(1); setCursorPages({}); }} />
      {!activeView && <><div className="management-filters dms-filters">
        {!embedded && <label>Ortak alan<select value={spaceFilter} onChange={(event) => { setSpaceFilter(event.target.value); setPage(1); }}><option value="">Tüm alanlar</option>{spaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}</select></label>}
        <label>Belge türü<select value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setPage(1); setCursorPages({}); setMetadataDraft({}); setExtraFilters((values) => Object.fromEntries(Object.entries(values).filter(([key]) => key !== "metadata" && key !== "typeSchema"))); }}><option value="">Tüm türler</option>{types.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
        {tab === "all" && <label>Durum<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="">Arşiv ve iptal dışı tüm durumlar</option>{Object.entries(statusLabels).filter(([key]) => key !== "ARCHIVED").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
        <span>{loading ? "Belgeler alınıyor…" : query ? `“${query}” için ${list.total} sonuç` : `${list.total} belge`}</span>
      </div>
      <details className="dms-search-options">
        <summary>Gelişmiş arama filtreleri{Object.keys(extraFilters).length ? " · etkin" : ""}</summary>
        <form onSubmit={(event) => { event.preventDefault(); setExtraFilters({ ...Object.fromEntries(Object.entries(filterDraft).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)), ...(filterSchema && Object.keys(metadataDraft).length ? { typeSchema: filterSchema.id, metadata: JSON.stringify(metadataDraft) } : {}) }); setPage(1); setCursorPages({}); }}>
          <div className="dms-form-grid">
            {([['owner', 'Belge sahibi'], ['department', 'Departman'], ['project', 'Proje filtresi'], ['company', 'Firma filtresi'], ['tags', 'Etiket filtresi'], ['dateFrom', 'Belge tarihi başlangıç'], ['dateTo', 'Belge tarihi bitiş'], ['expiryFrom', 'Geçerlilik başlangıç'], ['expiryTo', 'Geçerlilik bitiş']] as const).map(([key, label]) => <label key={key}>{label}<input className="dms-input" name={`filter.${key}`} type={key.includes('From') || key.includes('To') ? 'date' : 'text'} maxLength={250} value={filterDraft[key] ?? ''} onChange={(event) => setFilterDraft((values) => ({ ...values, [key]: event.target.value }))} /></label>)}
            <label>Gizlilik filtresi<select className="dms-select" value={filterDraft.confidentiality ?? ''} onChange={(event) => setFilterDraft((values) => ({ ...values, confidentiality: event.target.value }))}><option value="">Tüm seviyeler</option>{Object.entries(confidentialityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            {filterSchema?.fields.length ? <><p className="span-two dms-muted">{typeFilter} · alan şeması v{filterSchema.version}. Dinamik alanlar tam değerle eşleşir; bu filtre yalnız bu şemaya bağlı belgeleri kapsar. Boş alanlar filtrelenmez.</p><DynamicMetadataFields fields={filterSchema.fields.map((field) => ({ ...field, required: false }))} values={metadataDraft} onChange={(key, value) => setMetadataDraft((values) => { const next = { ...values }; if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) delete next[key]; else next[key] = value; return next; })} /></> : <p className="span-two dms-muted">Dinamik alan filtresi için alan tanımları bulunan bir belge türü seçin.</p>}
          </div>
          <div className="dms-inline-actions start"><button className="primary-button" type="submit">Filtreleri uygula</button><button className="secondary-button" type="button" onClick={() => { setFilterDraft({}); setMetadataDraft({}); setExtraFilters({}); setCursorPages({}); setPage(1); }}>Gelişmiş filtreleri temizle</button></div>
        </form>
      </details></>}
      <div className="management-table-scroll"><table className="management-table dms-table"><thead><tr><th>Belge</th><th>Tür / Proje</th><th>Durum</th><th>Güncelleme</th><th>Sayfa / Boyut</th></tr></thead><tbody>{list.documents.map((row) => <tr key={row.id}><td><button type="button" className="dms-doc-link" onClick={() => setDetail({ id: row.id, page: row.matchPage ?? 1 })}><span className={`file-icon ${row.currentVersion?.mime.startsWith("image/") ? "image" : ""}`}><FileText size={19} /></span><span><strong>{row.title}</strong><small>{row.number}{embedded ? "" : ` · ${row.space.name}`}{row.mine ? " · size atandı" : row.assignee ? ` · ${row.assignee.displayName}` : ""}</small>{row.excerpt && <small className="dms-search-excerpt">Sayfa {row.matchPage}: {row.excerpt}</small>}</span></button></td><td><div>{row.type}</div><small className="dms-muted">{row.project || "—"}</small></td><td><DocumentStatusPill status={row.status} />{row.currentVersion && <small className="dms-muted block">{processingLabels[row.currentVersion.processing]}</small>}</td><td>{formatDate(row.updatedAt)}{row.expiry && <small className="dms-muted block">Geçerlilik: {formatDate(row.expiry)}</small>}</td><td>{row.currentVersion?.pageCount || "—"}<small className="dms-muted block">{row.currentVersion ? formatBytes(Number(row.currentVersion.size)) : ""}</small></td></tr>)}</tbody></table></div>
      {!list.documents.length && !loading && <EmptyPanel icon={tab === "review" || tab === "mine" ? <CheckCircle2 size={28} /> : <FileText size={28} />} title={query || typeFilter || statusFilter || Object.keys(extraFilters).length ? "Aramanıza uygun belge bulunamadı" : tab === "review" ? "İş akışında bekleyen belge yok" : tab === "mine" ? "Size atanmış belge yok" : tab === "archive" ? "Arşivde henüz belge yok" : "İlk belgenizle başlayın"} text={query || Object.keys(extraFilters).length ? "Farklı bir kelime veya filtre deneyin." : uploadTargets.length ? "PDF, Word, metin ve görsel belgelerinizi yükleyin; metin çıkarımı tarayıcınızda çalışır." : "Belge yüklemek için yükleme yetkiniz veya belge oluşturma rolünüz olan bir ortak alan gerekir."} />}
      <div className="management-pagination"><span>{list.total ? `${list.total} belge · Sayfa ${list.page} / ${list.pages}` : "0 sonuç"}</span><div><button type="button" className="secondary-button" disabled={list.page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={15} />Önceki</button><b>{list.page} / {list.pages}</b><button type="button" className="secondary-button" disabled={!list.nextCursor || loading} onClick={() => { if (list.nextCursor) { setCursorPages((values) => ({ ...values, [page + 1]: list.nextCursor! })); setPage((value) => value + 1); } }}>Sonraki<ChevronRight size={15} /></button></div></div>
    </div>}
    <ProcessingBanner progress={progress} />
    {uploadOpen && <UploadDocumentModal api={api} spaces={uploadTargets} defaultSpaceId={spaceId ?? spaceFilter} settings={settings} onClose={() => setUploadOpen(false)} onSubmit={submitUpload} />}
    {detail && <DocumentDetailModal key={detail.id} api={api} id={detail.id} startPage={detail.page} settings={settings} onClose={() => setDetail(null)} onChanged={refresh} onOpenDocument={(id) => setDetail({ id, page: 1 })} notify={notify} processFile={processFile} />}
  </>;

  return embedded ? <div className="space-panel-section dms-embedded">{body}</div> : <section className="content dms-content">{body}</section>;
}

type Analysis = { status: "idle" | "running" | "done" | "failed"; message: string; applied: MetadataField[] };
const idleAnalysis: Analysis = { status: "idle", message: "", applied: [] };
// Yükleme öncesi öneri için ilk sayfalar yeterlidir; tam metin çıkarımı yükleme sonrası yapılır.
const analysisLimits = { pages: 3, charactersPerPage: 20_000 } as const;

/**
 * Dosya seçildiğinde ilk sayfalar tarayıcıda okunur, metin sunucudaki kural tabanlı öneriye gönderilir ve kullanıcının
 * elle doldurmadığı alanlar önerilerle dolar. Yeni dosya seçimi, kapatma veya gönderme süren incelemeyi iptal eder.
 */
export function UploadDocumentModal({ api, spaces, defaultSpaceId, settings, onClose, onSubmit, fileAccept }: {
  api: ApiClient;
  spaces: SpaceOption[];
  defaultSpaceId: string;
  settings: DmsSettings | null;
  fileAccept?: string;
  onClose: () => void;
  onSubmit: (input: { spaceId: string; metadata: DocumentMetadata; file: File; uploadId: string; prepared: ExtractionResult | null }) => Promise<void>;
}) {
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  const [spaceId, setSpaceId] = useState(spaces.some((space) => space.id === defaultSpaceId) ? defaultSpaceId : spaces[0]?.id ?? "");
  const [metadata, setMetadata] = useState<DocumentMetadata>({ ...emptyMetadata });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [analysis, setAnalysis] = useState<Analysis>(idleAnalysis);
  const uploadId = useRef(crypto.randomUUID());
  // Project is not part of the upload form; content suggestions must not fill a hidden field.
  const touched = useRef(new Set<MetadataField>(["project"]));
  const prepared = useRef<ExtractionResult | null>(null);
  const metadataRef = useRef(metadata);
  const analysisRun = useRef<{ token: number; controller: AbortController | null }>({ token: 0, controller: null });
  const maxBytes = settings?.maxDocumentBytes ?? 20 * 1024 * 1024;
  const types = settings?.documentTypes ?? fallbackDocumentTypes;

  useEffect(() => {
    metadataRef.current = metadata;
  }, [metadata]);

  const cancelAnalysis = useCallback(() => {
    analysisRun.current.controller?.abort();
    analysisRun.current = { token: analysisRun.current.token + 1, controller: null };
  }, []);
  useEffect(() => cancelAnalysis, [cancelAnalysis]);

  const analyze = async (next: File) => {
    const controller = new AbortController();
    const token = analysisRun.current.token;
    analysisRun.current.controller = controller;
    const live = () => analysisRun.current.token === token;
    setAnalysis({ status: "running", message: "Belge inceleniyor…", applied: [] });
    try {
      let suggestions: MetadataSuggestions;
      if (settings?.serverProcessing !== false) {
        setAnalysis({ status: "running", message: "Dosya güvenlik taramasından geçiriliyor ve sunucuda okunuyor…", applied: [] });
        const form = new FormData(); form.set("spaceId", spaceId); form.set("file", next);
        suggestions = await api<MetadataSuggestions>("/api/dms/inspect-file", { method: "POST", body: form, signal: controller.signal });
      } else {
        const extracted = await extractDocumentText(next, (message) => {
          if (live()) setAnalysis({ status: "running", message, applied: [] });
        }, { maxPages: analysisLimits.pages, signal: controller.signal });
        if (!live()) return;
        suggestions = await postJson<MetadataSuggestions>(api, "/api/dms/suggestions", {
          filename: next.name, pages: extracted.pages.map((page) => ({ text: page.text.slice(0, analysisLimits.charactersPerPage) })),
        });
        prepared.current = extracted.complete ? extracted : null;
      }
      if (!live()) return;
      const result = applySuggestions(metadataRef.current, suggestions, touched.current, types);
      metadataRef.current = result.next;
      setMetadata(result.next);
      setAnalysis({
        status: "done",
        applied: result.applied,
        message: result.applied.length
          ? `Belge içeriğinden önerildi: ${result.applied.map((key) => metadataFieldLabels[key]).join(", ")}. Kaynak belgeyle doğrulayın.`
          : "Belge içeriğinden yeni bir bilgi çıkarılamadı; alanları kontrol edin.",
      });
    } catch (analysisError) {
      if (!live() || isAbortError(analysisError)) return;
      setAnalysis({ status: "failed", applied: [], message: "Belge içeriği okunamadı; bilgileri elle girin. Yükleme sonrası metin çıkarımı yeniden denenir." });
    } finally {
      if (live()) analysisRun.current.controller = null;
    }
  };

  const chooseFile = (next: File | null) => {
    uploadId.current = crypto.randomUUID();
    cancelAnalysis();
    prepared.current = null;
    setFile(next);
    setError(next && next.size > maxBytes ? `Dosya ${formatBytes(maxBytes)} sınırını aşıyor.` : "");
    if (!next) {
      setAnalysis(idleAnalysis);
      return;
    }
    // Yeni dosyada elle girilmemiş alanlar sıfırlanır ve dosya adından geçici başlık üretilir; öneriler ardından gelir.
    const reset: Record<string, unknown> = { ...metadataRef.current };
    for (const key of Object.keys(emptyMetadata) as MetadataField[]) {
      if (!touched.current.has(key)) reset[key] = key === "title" ? titleFromFilename(next.name) : emptyMetadata[key];
    }
    metadataRef.current = reset as DocumentMetadata;
    setMetadata(reset as DocumentMetadata);
    if (next.size > maxBytes) {
      setAnalysis(idleAnalysis);
      return;
    }
    void analyze(next);
  };

  const changeMetadata = (next: DocumentMetadata, field: MetadataField) => {
    touched.current.add(field);
    metadataRef.current = next;
    setMetadata(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!file || !spaceId) {
      setError("Bir ortak alan ve dosya seçin.");
      return;
    }
    if (file.size > maxBytes) return;
    // Geç gelen öneriler formu değiştirmesin; süren inceleme iptal edilir ve tam çıkarım yükleme sonrası yapılır.
    cancelAnalysis();
    setAnalysis((current) => (current.status === "running" ? idleAnalysis : current));
    setBusy(true);
    setError("");
    try {
      await onSubmit({ spaceId, metadata: { ...metadata, project: "", typeSchemaId: metadata.typeSchemaId ?? settings?.typeDefinitions?.find((type) => type.name === metadata.type)?.schema.id, numberSchemaId: selectedCodeDefinition(settings?.codeDefinitions ?? [], metadata.type)?.schema.id }, file, uploadId: uploadId.current, prepared: prepared.current });
    } catch (submitError) {
      focusFormError(submitError, formElement);
      setError(errorMessage(submitError, "Belge yüklenemedi."));
    } finally {
      setBusy(false);
    }
  };

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <form ref={dialogRef} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Belge yükle" onSubmit={submit}>
      <div className="modal-head"><div><span className="eyebrow">BELGE MERKEZİ</span><h2>Belge Yükle</h2><p>Dosya seçildiğinde belge bilgileri içerikten önerilir; kaydetmeden önce kontrol edin. Elle değiştirdiğiniz alanlar korunur.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat" disabled={busy}><X size={19} /></button></div>
      <div className="modal-body">
        <label>Ortak alan<select className="dms-select" name="spaceId" required value={spaceId} onChange={(event) => setSpaceId(event.target.value)}>{spaces.map((space) => <option key={space.id} value={space.id}>{space.name}{space.kind === "INTAKE" ? " · Belge kabul" : space.kind === "PERSONAL" ? " · Kişisel" : space.department ? ` · ${space.department}` : ""}</option>)}</select></label>
        <label className={`dms-dropzone ${file ? "has-file" : ""}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files[0] ?? null); }}>
          <input type="file" name="file" accept={fileAccept ?? settings?.accept ?? fallbackAccept} onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
          <Upload size={26} /><strong>{file ? file.name : "Dosyanızı bırakın veya seçin"}</strong><span>{file ? formatBytes(file.size) : `PDF, DOCX, TXT, CSV, PNG, JPG, WEBP · En fazla ${formatBytes(maxBytes)}`}</span>
        </label>
        {analysis.message && <div className={`dms-notice dms-analysis ${analysis.status === "done" && analysis.applied.length ? "success" : ""}`} role="status">{analysis.status === "running" ? <LoaderCircle className="spin" size={15} /> : <Sparkles size={15} />}<span>{analysis.message}</span></div>}
        <MetadataFields api={api} data={metadata} onChange={changeMetadata} types={types} definitions={settings?.typeDefinitions} codeDefinitions={settings?.codeDefinitions} systemAdmin={settings?.canManageDocumentTypes} showProject={false} searchableType disabled={busy} />
        {error && <div className="dms-notice error" role="alert">{error}</div>}
        <div className="role-warning"><ScanText size={17} /><p>{settings?.serverProcessing !== false ? "Yükleme tamamlanınca metin çıkarımı ve Türkçe OCR sunucuda devam eder. Bu sekmeyi kapatabilirsiniz; metin çıkarımı üçüncü taraf servise içerik göndermez." : "Dosya seçildiğinde ilk sayfalar tarayıcınızda okunur ve belge bilgileri önerilir; yükleme sonrası tam metin çıkarımı ve Türkçe OCR yine tarayıcınızda çalışır. İçerik üçüncü taraf servise gönderilmez; işlem sırasında sekmeyi açık tutun."}</p></div>
      </div>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Vazgeç</button><button type="submit" className="primary-button" disabled={busy || !file || !spaceId}>{busy ? <LoaderCircle className="spin" size={17} /> : <Upload size={17} />}Yükle ve işle</button></div>
    </form>
  </div>;
}
