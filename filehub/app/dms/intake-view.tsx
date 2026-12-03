"use client";

import { ChevronLeft, ChevronRight, FolderInput, LoaderCircle, Mail, RefreshCw, ScanLine } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyPanel, errorMessage, formatBytes, PageTitle, type ApiClient } from "../portal-ui";
import { DocumentDetailModal } from "./document-detail";
import { ProcessingBanner, UploadDocumentModal, useDocumentProcessor, type Notify } from "./documents-view";
import {
  fallbackAccept,
  fallbackDocumentTypes,
  fetchVersionFile,
  InlineNotice,
  intakeStatusLabels,
  postJson,
  processingLabels,
  type DmsSettings,
  type DocumentCore,
  type IntakeRecordRow,
  type SpaceOption,
  type VersionRow,
} from "./shared";

type IntakeDocument = DocumentCore & { currentVersion: VersionRow | null; intake: IntakeRecordRow | null };
type IntakeData = {
  space: { id: string; name: string; closedAt: string | null };
  canManage: boolean;
  documentOnly: boolean;
  canWrite: boolean;
  canUpload: boolean;
  gmailConfigured: boolean;
  gmailEnabled: boolean;
  rules: Array<{ id: string; documentType: string; automatic: boolean; target: { id: string; name: string; kind: string } }>;
  documents: IntakeDocument[];
  total: number; page: number; pages: number; nextCursor: string | null;
};
type DepartmentSetup = { departments: Array<{ id: string; name: string; department: string; created: boolean }>; intake: { id: string; name: string; created: boolean }; rules: number };

const defaultDepartments = "Hukuk, Finans, İnsan Kaynakları, Satın Alma, Teknik, Kalite";

export function IntakeCenter({ api, spaces, settings, search, notify, onSpacesChanged }: {
  api: ApiClient;
  spaces: SpaceOption[];
  settings: DmsSettings | null;
  search: string;
  notify: Notify;
  onSpacesChanged: () => Promise<void>;
}) {
  const [intakeSpaces, setIntakeSpaces] = useState<Array<{ id: string; name: string; closedAt: string | null }>>([]);
  const [discovering, setDiscovering] = useState(true);
  const inboxes = useMemo(() => intakeSpaces.map((space) => ({ ...space, kind: "INTAKE" as const })), [intakeSpaces]);
  const [selectedInbox, setSelectedInbox] = useState("");
  const inbox = inboxes.some((space) => space.id === selectedInbox) ? selectedInbox : inboxes[0]?.id ?? "";
  const [tick, setTick] = useState(0);
  const [loaded, setLoaded] = useState<{ inbox: string; key: string; data: IntakeData } | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [cursorPages, setCursorPages] = useState<Record<number, string>>({});
  const after = page > 1 ? cursorPages[page] : undefined;
  const [busy, setBusy] = useState(false);
  const [autoSync, setAutoSync] = useState(false);
  const [departments, setDepartments] = useState(defaultDepartments);
  const [quotaGb, setQuotaGb] = useState(5);
  const [ruleType, setRuleType] = useState("Sözleşme");
  const [ruleTarget, setRuleTarget] = useState("");
  const [ruleAutomatic, setRuleAutomatic] = useState(true);
  const [choices, setChoices] = useState<Record<string, { type: string; targetSpaceId: string }>>({});
  const [detailId, setDetailId] = useState<string | null>(null);
  const [typedUpload, setTypedUpload] = useState(false);
  const lock = useRef(false);
  const { progress, processFile } = useDocumentProcessor(api, notify, settings);
  const types = settings?.documentTypes ?? fallbackDocumentTypes;
  const destinations = spaces.filter((space) => space.kind !== "INTAKE" && space.permissions?.includes("UPLOAD") && !space.closedAt);
  const ruleTargets = destinations.filter((space) => space.kind === "SHARED");
  const loadKey = JSON.stringify({ inbox, query, page, after, tick });
  const data = loaded && loaded.inbox === inbox ? loaded.data : null;
  const loading = !data || loaded?.key !== loadKey;

  useEffect(() => {
    let ignore = false;
    api<typeof intakeSpaces>("/api/dms/intake").then((next) => {
      if (!ignore) { setIntakeSpaces(next); setDiscovering(false); }
    }).catch((error) => {
      if (!ignore) { setIntakeSpaces([]); setLoaded(null); setDiscovering(false); notify("error", errorMessage(error, "Belge kabul alanları alınamadı.")); }
    });
    return () => { ignore = true; };
  }, [api, spaces, tick, notify]);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); setCursorPages({}); }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (!inbox) return;
    let ignore = false;
    const params = new URLSearchParams({ paged: "1", page: String(page) });
    if (query) params.set("q", query);
    if (after) params.set("after", after);
    api<IntakeData>(`/api/dms/intake/${inbox}?${params}`)
      .then((next) => {
        if (!ignore) setLoaded({ inbox, key: loadKey, data: next });
      })
      .catch((error) => {
        if (!ignore) setLoaded(null);
        if (!ignore && after) { setPage(1); setCursorPages({}); }
        if (!ignore) notify("error", errorMessage(error, "Belge kabul alanı yüklenemedi."));
      });
    return () => {
      ignore = true;
    };
  }, [api, inbox, tick, notify, query, page, after, loadKey]);

  const refresh = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    if (!settings?.serverProcessing || !inbox) return;
    const timer = window.setInterval(() => { if (!lock.current && !document.hidden) refresh(); }, 5_000);
    return () => window.clearInterval(timer);
  }, [settings?.serverProcessing, inbox, refresh]);

  const run = useCallback(async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      notify("error", errorMessage(error));
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  }, [notify, refresh]);

  const processPending = useCallback(async (record: IntakeDocument) => {
    if (!record.currentVersion) throw new Error("Belgenin güncel sürümü bulunamadı.");
    if (settings?.serverProcessing) {
      await postJson(api, `/api/dms/documents/${record.id}/reprocess`, { versionId: record.currentVersion.id });
      notify("success", "Belge sunucuda işleme kuyruğuna alındı.");
      return;
    }
    const file = await fetchVersionFile(record.id, record.currentVersion.id, record.currentVersion.filename, record.currentVersion.mime);
    await processFile(record.id, record.currentVersion.id, file);
  }, [api, notify, processFile, settings?.serverProcessing]);

  const setupDepartments = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const result = await postJson<DepartmentSetup>(api, "/api/dms/departments", {
        names: departments.split(",").map((name) => name.trim()).filter(Boolean),
        quotaBytes: String(Math.round(quotaGb * 1024 ** 3)),
      });
      await onSpacesChanged();
      setSelectedInbox(result.intake.id);
      setPage(1); setCursorPages({});
      notify("success", `${result.departments.filter((item) => item.created).length} departman alanı, belge kabul alanı ve ${result.rules} yönlendirme kuralı hazırlandı.`);
    });
  };

  const uploadScan = (file: File) => run(async () => {
    const form = new FormData();
    form.set("spaceId", inbox);
    form.set("metadata", JSON.stringify({ title: file.name.replace(/\.[^.]+$/, ""), type: "Diğer" }));
    form.set("file", file);
    const created = await api<{ id: string; versionId: string; replayed: boolean }>("/api/dms/documents", { method: "POST", body: form });
    // Sonuç bildirimi (yönlendirildi / kontrol bekliyor / hata) işleme adımından gelir; ikinci bir bildirim onu örtmemeli.
    await processFile(created.id, created.versionId, file);
  });

  const syncGmail = useCallback(() => run(async () => {
    const result = await postJson<{ imported: Array<{ id: string }>; skipped: string[]; more: boolean }>(api, `/api/dms/intake/${inbox}/gmail`, {});
    // Process this import's exact documents, never the first page of a potentially much larger inbox.
    if (!settings?.serverProcessing) for (const imported of result.imported) {
      const detail = await api<{ document: DocumentCore; currentVersion: VersionRow | null; intake: IntakeRecordRow | null }>(`/api/dms/documents/${imported.id}`);
      const record = { ...detail.document, currentVersion: detail.currentVersion, intake: detail.intake };
      if (record.currentVersion && record.currentVersion.processing !== "READY" && record.intake?.status !== "ROUTED") await processPending(record);
    }
    if (result.skipped.length) notify("error", `Bazı ekler alınamadı: ${result.skipped.join(" · ")}`);
    else notify("success", `${result.imported.length} yeni Gmail eki alındı.${result.more ? " Sonraki kontrol diğer e-postaları alacak." : ""}`);
  }), [api, inbox, notify, processPending, run, settings?.serverProcessing]);

  useEffect(() => {
    if (!autoSync || !data?.gmailConfigured || !data.canManage) return;
    const timer = window.setInterval(() => {
      if (!lock.current) void syncGmail();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [autoSync, data?.gmailConfigured, data?.canManage, syncGmail]);

  const saveRule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      await postJson(api, `/api/dms/intake/${inbox}/rules`, { type: ruleType, targetSpaceId: ruleTarget, automatic: ruleAutomatic });
      notify("success", "Yönlendirme kuralı kaydedildi.");
    });
  };

  const pendingDocuments = data?.documents ?? [];

  return <section className="content dms-content">
    <PageTitle eyebrow="BELGE KABUL" title="Belge kabul ve departmanlar" description="Taranan dosyaları ve Gmail eklerini kabul alanına alın. Metin çıkarılınca belge türü belirlenir; açık kuralların eşleştiği belgeler ilgili departman alanına taşınır." action={inbox ? <button type="button" className="secondary-button" disabled={busy} onClick={refresh}><RefreshCw size={16} />Yenile</button> : undefined} />

    {discovering && <p className="dms-muted">Yetkili olduğunuz kabul alanları alınıyor…</p>}
    {!discovering && !inboxes.length && !settings?.canManageDocumentTypes && <EmptyPanel icon={<FolderInput size={28} />} title="Yetkili kabul kaydı bulunmuyor" text="Size atanmış veya erişim verilmiş bir belge olduğunda burada görünür. Alanın tamamını açmanız gerekmez. Belge bekliyorsanız yöneticinizden belge yetkinizi kontrol etmesini isteyin." />}
    {!discovering && !inboxes.length && settings?.canManageDocumentTypes && <div className="management-card dms-panel"><div className="panel-heading"><div><h2><FolderInput size={19} /> Departman kurulumu</h2><p>Her departman için sahibi siz olan bir ortak alan ve bir belge kabul alanı açılır; varsayılan yönlendirme kuralları tanımlanır. Bu kurulum yalnız sistem yöneticisine açıktır. Alan görünmüyorsa yöneticinizden belge veya alan yetkinizi kontrol etmesini isteyin.</p></div></div><form className="dms-setup-form" onSubmit={setupDepartments}><label>Departmanlar (virgülle ayırın)<input className="dms-input" name="names" required maxLength={1500} value={departments} onChange={(event) => setDepartments(event.target.value)} /></label><label>Alan başına kota (GB)<input className="dms-input" name="quotaGb" type="number" min={1} max={100} step={1} required value={quotaGb} onChange={(event) => setQuotaGb(Number(event.target.value))} /><small>Her alan kullanıcı kotanızdan ve alan limitinizden düşer.</small></label><button type="submit" className="primary-button" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <FolderInput size={16} />}Departmanları ve kabul alanını oluştur</button></form></div>}

    {inboxes.length > 1 && <label className="dms-inline-label">Belge kabul alanı<select className="dms-select" value={inbox} onChange={(event) => { setAutoSync(false); setSelectedInbox(event.target.value); setPage(1); setCursorPages({}); }}>{inboxes.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}</select></label>}
    <p className="dms-muted">Kişisel alanlar yalnızca sahibine açıktır; ortak alan üyeliği diğer çalışanların kişisel belgelerine erişim vermez. Sınıflandırma metin kurallarına dayanır; düşük puan, okunamayan sayfa, gizli belge veya personel belgesi kontrol bekler.</p>

    {inbox && !data && <p className="dms-muted">Belge kabul alanı yükleniyor…</p>}
    {inbox && data && <>
      {data.space.closedAt && <InlineNotice kind="info">Bu belge kabul alanı kapalı. Yeni belge kabulü ve yönlendirme için alan sahibi alanı yeniden açmalıdır.</InlineNotice>}
      {data.documentOnly && <InlineNotice kind="info">Bu alanda yalnızca belge yetkinizin kapsadığı kayıtları görüyorsunuz. Alanın diğer dosyaları, yükleme ve yönlendirme ayarları size açılmaz. Belge başlığına tıklayarak yetkili olduğunuz işlemleri yapabilirsiniz.</InlineNotice>}
      {!data.documentOnly && <>
      <button type="button" className="secondary-button" disabled={busy || !data.canUpload} onClick={() => setTypedUpload(true)}>Tür ve belge bilgileriyle yükle</button>
      <div className="dms-intake-grid">
        <div className="management-card dms-panel"><div className="panel-heading"><div><h2><ScanLine size={19} /> Taranmış belge yükle</h2><p>PDF, Word veya tarama görseli. En fazla {formatBytes(settings?.maxDocumentBytes ?? 20 * 1024 * 1024)}. {settings?.serverProcessing !== false ? "Metin sunucuda işlenir; yükleme bittikten sonra bu sekmeyi kapatabilirsiniz." : "Tarayıcı OCR işlemi sırasında bu sekmeyi açık tutun."}</p></div></div><label className="dms-inline-label">Dosya seç<input className="dms-input" aria-label="Belge kabul dosyası" type="file" disabled={busy || !data.canUpload || Boolean(progress)} accept={settings?.accept ?? fallbackAccept} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void uploadScan(file); }} /></label></div>
        <div className="management-card dms-panel"><div className="panel-heading"><div><h2><Mail size={19} /> Google Workspace / Gmail</h2><p>{!data.gmailEnabled ? "Gmail belge kabul bu ortamda kapalıdır. Anahtar/token tanımlamak tek başına bağlantıyı açmaz." : data.gmailConfigured ? "Belge kabul etiketindeki ekleri alır. Alınmış ekler tekrar belge oluşturmaz." : "Bağlantı hazır değil. Google OAuth istemcisi, yenileme belirteci, posta kutusu, kabul etiketi ve bu alanın kimliği sunucuda tanımlanmalı."}</p></div></div><div className="dms-inline-actions start"><button type="button" className="secondary-button" disabled={busy || !data.gmailConfigured || !data.canManage} onClick={() => void syncGmail()}>{busy ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />}Gmail eklerini al ve işle</button><label className="dms-checkbox-row"><input type="checkbox" checked={autoSync} disabled={!data.gmailConfigured || !data.canManage} onChange={(event) => setAutoSync(event.target.checked)} />Bu ekran açıkken her dakika otomatik kontrol et</label></div><p className="dms-muted">Gmail iletileri değiştirilmez, silinmez veya gönderilmez. Ekran kapalıyken sürekli alım için Google Pub/Sub ve sunucu işçisi gerekir.</p></div>
      </div>

      <div className="management-card dms-panel"><div className="panel-heading"><div><h2>Yönlendirme kuralları</h2><p>Belge türü başına hedef departman alanı. Otomatik kural yalnız güçlü eşleşme, okunmuş sayfalar ve hedefe yazma yetkisi varsa uygulanır.</p></div></div>
        {data.rules.length ? <table className="management-table dms-rules"><thead><tr><th>Belge türü</th><th>Hedef alan</th><th>Uygulama</th></tr></thead><tbody>{data.rules.map((rule) => <tr key={rule.id}><td><strong>{rule.documentType}</strong></td><td>{rule.target.name}</td><td>{rule.automatic ? "Otomatik" : "Kontrol gerekli"}</td></tr>)}</tbody></table> : <p className="dms-muted">Henüz kural tanımlanmadı.</p>}
        {data.canManage && <form className="dms-rule-form" onSubmit={saveRule}><label>Belge türü<select className="dms-select" value={ruleType} onChange={(event) => setRuleType(event.target.value)}>{types.map((type) => <option key={type} value={type}>{type}</option>)}</select></label><label>Hedef departman ortak alanı<select className="dms-select" required value={ruleTarget} onChange={(event) => setRuleTarget(event.target.value)}><option value="">Alan seçin</option>{ruleTargets.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}</select></label><label className="dms-checkbox-row"><input type="checkbox" checked={ruleAutomatic} onChange={(event) => setRuleAutomatic(event.target.checked)} />Yeterli kural puanında otomatik yönlendir</label><button type="submit" className="primary-button" disabled={busy || !ruleTarget}>Kuralı kaydet</button></form>}
      </div>

      </>}

      <div className="management-card dms-panel"><div className="panel-heading"><div><h2>Kontrol / işleme bekleyen belgeler</h2><p>Yönlendirilen belgeler hedef departman alanında görünür ve bu listeden düşer.</p>{settings?.aiClassification && <p className="dms-muted">{settings.aiClassification.configured && settings.aiClassification.enabled ? `Yapay zekâ sınıflandırması etkin (${settings.aiClassification.model}): tür ve departman önerisi modelden gelir, otomatik yönlendirme yine kurallara bağlıdır.` : settings.aiClassification.configured ? "Yapay zekâ sınıflandırması Ayarlar'dan kapatıldı; kural tabanlı sınıflandırma kullanılıyor." : "Yapay zekâ sınıflandırma bağlantısı bu ortamda kapalı veya hazır değil; kural tabanlı sınıflandırma kullanılıyor."}</p>}</div><span className="dms-muted">{pendingDocuments.length} belge</span></div>
        {!pendingDocuments.length && <EmptyPanel icon={<FolderInput size={28} />} title={loading ? "Belgeler alınıyor" : query ? "Aramanıza uygun belge bulunamadı" : "Bekleyen belge yok"} text={query ? "Arama tüm yetkili kabul kayıtlarında uygulanır. Farklı bir kelime deneyin." : "Kabul alanında kontrol veya işleme bekleyen belge bulunmuyor."} />}
        {pendingDocuments.map((record) => {
          // Sunucunun önerdiği hedef (kural ya da yapay zekâ) yazılabilir alanlar arasındaysa seçili gelir.
          const suggestedTarget = record.intake?.targetSpaceId && destinations.some((space) => space.id === record.intake?.targetSpaceId) ? record.intake.targetSpaceId : "";
          const choice = choices[record.id] ?? { type: record.intake?.predictedType || record.type, targetSpaceId: suggestedTarget };
          const ready = record.currentVersion?.processing === "READY";
          return <div className="dms-version-card" key={record.id}>
            <div className="dms-version-head"><div><button type="button" className="dms-link" onClick={() => setDetailId(record.id)}>{record.title}</button><p className="dms-muted">{record.number} · {record.intake?.source === "GMAIL" ? "Gmail eki" : "Yükleme"} · {record.currentVersion ? processingLabels[record.currentVersion.processing] : "Sürüm yok"}{record.intake ? ` · ${intakeStatusLabels[record.intake.status]}` : ""}</p>{ready && record.intake && <p className="dms-muted">{record.intake.predictedType || "Sınıflandırılmadı"} · {record.intake.classifier === "ai" ? "yapay zekâ puanı" : "kural puanı"} {record.intake.confidence}</p>}{record.intake?.reason && <p>{record.intake.reason}</p>}</div></div>
            {data.canWrite && (!ready ? <div className="dms-inline-actions start"><button type="button" className="primary-button" disabled={busy || Boolean(progress)} onClick={() => void run(() => processPending(record))}><ScanLine size={15} />Metni işle</button></div> : <div className="dms-route-form">
              <label>Doğrulanan belge türü<select className="dms-select" value={choice.type} onChange={(event) => setChoices((current) => ({ ...current, [record.id]: { ...choice, type: event.target.value } }))}>{types.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
              <label>Hedef alan<select className="dms-select" value={choice.targetSpaceId} onChange={(event) => setChoices((current) => ({ ...current, [record.id]: { ...choice, targetSpaceId: event.target.value } }))}><option value="">Hedef seçin</option>{destinations.map((space) => <option key={space.id} value={space.id}>{space.name}{space.kind === "PERSONAL" ? " · Kişisel" : ""}</option>)}</select></label>
              <div className="dms-inline-actions start"><button type="button" className="primary-button" disabled={busy || !data.canWrite || !choice.targetSpaceId} onClick={() => void run(async () => { await postJson(api, `/api/dms/intake/${inbox}/route`, { documentId: record.id, targetSpaceId: choice.targetSpaceId, type: choice.type }); notify("success", "Belge seçilen alana yönlendirildi."); })}>Türü doğrula ve yönlendir</button><button type="button" className="secondary-button" disabled={busy || !data.canWrite} onClick={() => void run(async () => { await postJson(api, `/api/dms/intake/${inbox}/route`, { documentId: record.id }); notify("success", "Sınıflandırma ve kurallar yeniden uygulandı."); })}>Kuralları yeniden çalıştır</button></div>
            </div>)}
          </div>;
        })}
        <div className="management-pagination"><span>{loading ? "Belgeler alınıyor…" : `${data.total} belge · Sayfa ${data.page} / ${data.pages}`}</span><div><button type="button" className="secondary-button" disabled={loading || busy || data.page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={15} />Önceki</button><button type="button" className="secondary-button" disabled={loading || busy || !data.nextCursor} onClick={() => { if (data.nextCursor) { setCursorPages((values) => ({ ...values, [page + 1]: data.nextCursor! })); setPage((value) => value + 1); } }}>Sonraki<ChevronRight size={15} /></button></div></div>
      </div>
    </>}
    <ProcessingBanner progress={progress} />
    {typedUpload && <UploadDocumentModal api={api} spaces={inboxes.filter((space) => space.id === inbox)} defaultSpaceId={inbox} settings={settings} onClose={() => setTypedUpload(false)} onSubmit={async (input) => {
      const form = new FormData();
      form.set("spaceId", inbox); form.set("uploadId", input.uploadId); form.set("metadata", JSON.stringify(input.metadata)); form.set("file", input.file);
      const created = await api<{ id: string; versionId: string; replayed: boolean }>("/api/dms/documents", { method: "POST", body: form });
      setTypedUpload(false);
      if (!created.replayed) await processFile(created.id, created.versionId, input.file, input.prepared);
      refresh();
    }} />}
    {detailId && <DocumentDetailModal key={detailId} api={api} id={detailId} settings={settings} onClose={() => setDetailId(null)} onChanged={async () => refresh()} onOpenDocument={setDetailId} notify={notify} processFile={processFile} />}
  </section>;
}
