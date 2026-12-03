"use client";
import { useState, type FormEvent } from "react";
import { BookOpenCheck, ClipboardCheck, Plus, RefreshCw } from "lucide-react";
import { errorMessage, formatDate, formatQualityTime, type ApiClient } from "../portal-ui";
import { postJson, type DmsSettings, type SpaceOption } from "./shared";
import { DocumentDetailModal } from "./document-detail";
import { useDocumentProcessor, type Notify } from "./documents-view";
import { qualityStatusLabels as labels, useQualityChange, useQualityData } from "./quality-hooks";
import { FindingDetail, FindingsPanel } from "./audit-findings";
import { AuditPlanDetail, AuditProgram } from "./audit-plans";
import { ComplaintDetail, ComplaintsPanel } from "./complaints";
import { QualityIndicators } from "./quality-indicators";
import { DeviceDetail, DeviceRegister } from "./calibration";
import { SupplierDetail, SupplierRegister } from "./supplier-quality";

type Person = { id: string; displayName: string; username: string };
type Options = { users: Person[]; versions: { id: string; title: string; number: string; sequence: number }[]; canCreate: boolean };
type Version = { id: string; sequence: number; document: { id: string; number: string; title: string } };
type State = keyof typeof labels;
type Row = { id: string; title: string; number: number; status: State; ownerName: string; spaceName: string; dueAt: string; overdue: boolean;
  openActions: { id: string; description: string; owner: string; dueAt: string; overdue: boolean }[] };
const actionTypes = { CORRECTIVE: "Düzeltici faaliyet", PREVENTIVE: "Önleyici faaliyet" };
type Action = { id: string; actionType: keyof typeof actionTypes; description: string; assignee: Person; dueAt: string; completedAt: string | null; result: string; evidence: string; evidenceDocument: Version | null };
type Case = { id: string; number: number; spaceId: string; versionId: string | null; version: Version | null; title: string; description: string; source: string; reporter: Person; owner: Person; dueAt: string; status: State; revision: number; rootCause: string; closedAt: string | null;
  calibration: {device:{id:string;name:string;serial:string}} | null;
  finding: { id: string; number: number; title: string } | null;
  complaint: { id: string; number: number; title: string } | null;
  actions: Action[]; events: { id: string; actionId: string | null; kind: string; note: string; evidence: string; evidenceDocument: Version | null; actor: Person; createdAt: string }[]; canPlan: boolean; canVerify: boolean; actor: string };
type Reading = { id: string; title: string; sequence: number; mine: boolean; pending: number; nextReviewAt: string | null };
type OpenDoc = { id: string; initialVersionId?: string; initialTab?: "distribution" | "preview" };
const optionsUrl = (space: string, versionId?: string | null) => space ? `/api/quality/options?spaceId=${space}${versionId ? "&versionId=" + versionId : ""}` : "";

function people(list?: Person[]) {
  return list?.map(user => <option key={user.id} value={user.id}>{user.displayName}</option>);
}
function versions(list?: Options["versions"]) {
  return list?.map(v => <option key={v.id} value={v.id}>{v.title} · {v.number} · Sürüm {v.sequence}</option>);
}

function CaseForm({ api, spaces, onCreated, onCancel }: { api: ApiClient; spaces: SpaceOption[]; onCreated: (id: string) => void; onCancel: () => void }) {
  const [id] = useState(() => crypto.randomUUID());
  const [space, setSpace] = useState(spaces[0]?.id ?? "");
  const [sourceVersion, setVersion] = useState("");
  const opt = useQualityData<Options>(api, optionsUrl(space, sourceVersion));
  const { busy, error, run } = useQualityChange(opt.refresh);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => {
      const created = await postJson<{ id: string }>(api, "/api/quality/cases", { ...fields, id, spaceId: space, versionId: sourceVersion || null });
      onCreated(created.id);
    });
  };
  return <form className="management-card dms-panel quality-panel" onSubmit={submit}><h2>Uygunsuzluk bildirimi</h2>
    {(error || opt.error) && <p role="alert" className="dms-notice error">{error || opt.error}</p>}
    <div className="dms-form-grid">
      <label>Kayıt alanı<select className="dms-select" value={space} onChange={e => { setSpace(e.target.value); setVersion(""); }} required>{spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Kaynak<select className="dms-select" name="source">{["Saha","İç denetim","Müşteri şikâyeti","Tedarikçi","Diğer"].map(s => <option key={s}>{s}</option>)}</select></label>
      <label className="span-two">Uygunsuzluk başlığı<input className="dms-input" name="title" required maxLength={200} /></label>
      <label className="span-two">Bulgu açıklaması<textarea className="dms-textarea" name="description" required maxLength={4000} /></label>
      <label>İlgili yayımlanmış belge<select className="dms-select" value={sourceVersion} onChange={e => setVersion(e.target.value)}><option value="">Belgesiz kayıt</option>{versions(opt.data?.versions)}</select></label>
      <label>Kayıt sorumlusu<select className="dms-select" key={space+sourceVersion} name="ownerId" required defaultValue=""><option value="">Kişi seçin</option>{people(opt.data?.users)}</select></label>
      <label>Hedef kapanış tarihi<input className="dms-input" type="date" name="dueAt" required /></label>
    </div><div className="dms-inline-actions"><button className="primary-button" disabled={busy || !opt.data?.canCreate}>Uygunsuzluğu kaydet</button><button type="button" className="secondary-button" onClick={onCancel}>Vazgeç</button></div>
  </form>;
}

function CasePanel({ api, id, onBack, onChange, openDoc, openFinding, openComplaint, openDevice }: { api: ApiClient; id: string; onBack: () => void; onChange: () => void; openDoc: (v: OpenDoc) => void; openFinding: (id: string) => void; openComplaint: (id: string) => void; openDevice:(id:string)=>void }) {
  const path = "/api/quality/cases/" + id;
  const resource = useQualityData<Case>(api, path);
  const c = resource.data;
  const opt = useQualityData<Options>(api, c ? optionsUrl(c.spaceId, c.versionId) : "");
  const { busy, error, run } = useQualityChange(() => { resource.refresh(); onChange(); });
  const [adding, setAdding] = useState(false);
  if (!c) return <div className="quality-panel"><button className="text-button" onClick={onBack}>Kayıt listesine dön</button><p role={resource.error ? "alert" : "status"}>{resource.error || "Kayıt açılıyor…"}</p></div>;
  const change = (body: Record<string, unknown>, done?: () => void) => void run(() => postJson(api, path + "/transitions", { ...body, revision: c.revision }), done);
  const fields = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)); };
  const link = (v: Version) => <button className="text-button" onClick={() => openDoc({ id: v.document.id, initialVersionId: v.id })}>{v.document.title} · Sürüm {v.sequence}</button>;
  const finding = c.finding;
  const complaint = c.complaint;
  return <section className="management-card dms-panel quality-panel">
    <div className="dms-inline-actions"><button type="button" className="text-button" onClick={onBack}>Kayıt listesine dön</button><span className="status-badge">{labels[c.status]}</span></div>
    <h2>DÖF-{c.number} · {c.title}</h2>
    <p>{c.description}</p><dl className="quality-facts"><div><dt>Kaynak</dt><dd>{c.source}</dd></div><div><dt>Bildiren</dt><dd>{c.reporter.displayName}</dd></div><div><dt>Sorumlu</dt><dd>{c.owner.displayName}</dd></div><div><dt>Hedef kapanış</dt><dd>{formatDate(c.dueAt)}</dd></div></dl>
    {finding && <p>Kaynak bulgu · <button className="text-button" onClick={() => openFinding(finding.id)}>Bulgu-{finding.number} · {finding.title}</button></p>}
    {complaint && <p>Kaynak şikâyet · <button className="text-button" onClick={() => openComplaint(complaint.id)}>Şikâyet-{complaint.number} · {complaint.title}</button></p>}
    {c.calibration && <p>Kaynak cihaz · <button className="text-button" onClick={()=>openDevice(c.calibration!.device.id)}>{c.calibration.device.name} · {c.calibration.device.serial}</button></p>}
    {c.version && <p>İlgili belge · {link(c.version)}</p>}
    {(error || opt.error) && <p role="alert" className="dms-notice error">{error || opt.error}</p>}
    {c.rootCause && <p><strong>Kök neden</strong> · {c.rootCause}</p>}
    <h3>Düzeltici ve önleyici faaliyetler</h3>
    {!c.actions.length && <p>Henüz aksiyon planlanmadı.</p>}
    {c.actions.map(a => <article className="dms-version-card quality-panel" key={a.id}><h4>{a.description}</h4><p>{actionTypes[a.actionType]} · {a.assignee.displayName} · Hedef {formatDate(a.dueAt)} · {a.completedAt ? "Tamamlandı" : "Açık aksiyon"}</p>
      {a.result && <p>Uygulama sonucu · {a.result}</p>}{a.evidence && <p>Kanıt · {a.evidence}</p>}{a.evidenceDocument && <p>Kanıt belgesi · {link(a.evidenceDocument)}</p>}
      {!a.completedAt && a.assignee.id === c.actor && c.status === "IN_PROGRESS" && <form className="dms-form-grid" onSubmit={e => {
        const f = fields(e); change({ ...f, kind: "complete", actionId: a.id, evidenceVersionId: f.evidenceVersionId || null });
      }}>
        <label>Uygulama sonucu<textarea className="dms-textarea" name="result" required maxLength={3000} defaultValue={a.result} /></label>
        <label>Kanıt açıklaması<textarea className="dms-textarea" name="evidence" maxLength={2000} defaultValue={a.evidence} /></label>
        <label>Kanıt belgesi<select className="dms-select" name="evidenceVersionId" defaultValue=""><option value="">Belge seçilmedi</option>{versions(opt.data?.versions)}</select></label>
        <button className="secondary-button" disabled={busy}>Aksiyonu tamamla</button></form>}
    </article>)}
    {c.canPlan && ["OPEN","IN_PROGRESS"].includes(c.status) && <>
      {!adding && <button className="secondary-button" onClick={() => setAdding(true)}>{c.status === "OPEN" ? "DÖF planla" : "Aksiyon ekle"}</button>}
      {adding && <form className="dms-form-grid" onSubmit={e => change({ ...fields(e), kind: "plan" }, () => setAdding(false))}>
        <label>Kök neden analizi<textarea className="dms-textarea" name="rootCause" required maxLength={4000} defaultValue={c.rootCause} /></label>
        <label>Faaliyet türü<select className="dms-select" name="actionType" defaultValue="CORRECTIVE">
          {Object.entries(actionTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Yapılacak işlem<textarea className="dms-textarea" name="description" required maxLength={2000} /></label>
        <label>Aksiyon sorumlusu<select className="dms-select" required name="assigneeId" defaultValue=""><option value="">Kişi seçin</option>{people(opt.data?.users)}</select></label>
        <label>Aksiyon hedef tarihi<input className="dms-input" type="date" name="dueAt" required /></label><button className="primary-button" disabled={busy}>Aksiyon planını kaydet</button>
        <button type="button" className="secondary-button" onClick={() => setAdding(false)}>Vazgeç</button></form>}
      {c.status === "IN_PROGRESS" && <button className="primary-button" disabled={busy || c.actions.some(a => !a.completedAt)} onClick={() => change({ kind: "submit" })}>Etkinlik kontrolüne gönder</button>}
    </>}
    {c.status === "VERIFY" && c.canVerify && <form className="dms-form-grid" onSubmit={e => {
      const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
      const f = fields(e); change(submitter?.value === "return" ? { ...f, kind: "return" } : { kind: "close", note: f.note });
    }}><label>Etkinlik değerlendirmesi<textarea className="dms-textarea" name="note" required maxLength={2000} /></label>
      <label>İade edilecek aksiyon<select className="dms-select" name="actionId">{c.actions.map(a => <option key={a.id} value={a.id}>{a.description}</option>)}</select></label>
      <button disabled={busy} className="primary-button" value="close">Etkinliği doğrula ve kapat</button>
      <button disabled={busy} className="secondary-button" value="return">Aksiyonu iade et</button></form>}
    {c.status === "VERIFY" && !c.canVerify && <p>Bağımsız onay yetkilisinin etkinlik değerlendirmesi bekleniyor.</p>}
    <h3>İşlem geçmişi</h3>
    <ol className="quality-events">{c.events.map(event => <li key={event.id}>
      <strong>{event.kind}</strong> · {event.actor.displayName} ({event.actor.username}) · <time dateTime={event.createdAt}>{formatQualityTime(event.createdAt)}</time>
      {event.actionId && <p>Aksiyon · {c.actions.find(action => action.id === event.actionId)?.description}</p>}
      {event.note && <p>{event.kind === "Aksiyon planlandı" && "Kök neden · "}{event.note}</p>}
      {event.evidence && <p>{event.evidence}</p>}
      {event.evidenceDocument && link(event.evidenceDocument)}
    </li>)}</ol>
  </section>;
}

export function QualityCenter({ api, spaces, settings, notify, reloadSpaces }: {
  api: ApiClient; spaces: SpaceOption[]; settings: DmsSettings | null; notify: Notify; reloadSpaces: () => Promise<void>;
}) {
  const [view, setView] = useState<{ kind: "overview" | "new-case" } | { kind: "case" | "finding" | "audit-plan" | "complaint" | "device" | "supplier"; id: string }>({ kind: "overview" });
  const [supplierSpace,setSupplierSpace] = useState("");
  const [deviceSpace,setDeviceSpace] = useState("");
  const [detailTick, setDetailTick] = useState(0);
  const [indicatorRevision,setIndicatorRevision] = useState(0);
  const [findingSpace, setFindingSpace] = useState("");
  const [complaintSpace, setComplaintSpace] = useState("");
  const [auditYear, setAuditYear] = useState(() => new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Europe/Istanbul" }).format(new Date()));
  const [scope, setScope] = useState("");
  const [filter, setFilter] = useState("all");
  const [doc, setDoc] = useState<OpenDoc | null>(null);
  const list = useQualityData<Row[]>(api, "/api/quality/cases" + (scope ? "?spaceId=" + scope : ""));
  const readings = useQualityData<Reading[]>(api, "/api/quality/readings");
  const reminders = useQualityData<Array<{ id: string; kind: string; target: string; title: string; number: number; dueOn: string; escalated: boolean }>>(api, "/api/quality/reminders");
  const { processFile } = useDocumentProcessor(api, notify, settings);
  const shared = spaces.map(s => s.membershipAccess ? { ...s, ...s.membershipAccess } : s).filter(s =>
    s.kind === "SHARED" && (s.provisioningStatus ?? "ACTIVE") === "ACTIVE" && (s.isOwner || (!s.closedAt && s.permissions?.includes("VIEW"))));
  const writable = shared.filter(s => !s.closedAt && (s.isOwner || s.permissions?.includes("UPLOAD")));
  const auditSpace = shared.find(s => s.id === findingSpace) ?? writable[0] ?? shared[0];
  const rows = list.data ?? [];
  const visible = rows.filter(r => filter === "all" || (filter === "late" ? r.overdue : filter === "open" ? r.status !== "CLOSED" : r.status === "CLOSED"));
  const refresh = () => { list.refresh(); readings.refresh(); reminders.refresh(); setIndicatorRevision(n => n+1); };
  const overview = () => { setView({ kind: "overview" }); refresh(); };
  const openCase = (id: string) => setView({ kind: "case", id });
  const openFinding = (id: string) => setView({ kind: "finding", id });
  const openPlan = (id: string) => setView({ kind: "audit-plan", id });
  const openComplaint = (id: string) => setView({ kind: "complaint", id });
  const refreshPage = () => {
    refresh();
    setDetailTick(n => n + 1);
    void reloadSpaces().catch(error => notify("error", errorMessage(error, "Ortak alanlar yenilenemedi.")));
  };
  return <section className="content dms-content quality-center"><header className="page-heading"><div><h1>Kalite Merkezi</h1>
    <p>Belge dağıtımlarını, iç denetimleri, müşteri şikâyetlerini ve DÖF kayıtlarını takip edin.</p></div><div className="heading-actions">
    <button className="secondary-button" onClick={refreshPage}><RefreshCw size={16} />Yenile</button>
    {writable.length > 0 && <button className="primary-button" onClick={() => setView({ kind: "new-case" })}><Plus size={16} />Uygunsuzluk aç</button>}
  </div></header>
    {view.kind === "new-case" ? <CaseForm api={api} spaces={writable} onCancel={overview} onCreated={openCase} /> :
    view.kind === "case" ? <CasePanel key={view.id + detailTick} api={api} id={view.id} onBack={overview} onChange={list.refresh} openDoc={setDoc} openFinding={openFinding} openComplaint={openComplaint} openDevice={id=>setView({kind:"device",id})} /> :
    view.kind === "supplier" ? <SupplierDetail key={view.id + detailTick} api={api} id={view.id} openCase={openCase} back={area=>{if(area)setSupplierSpace(area);overview()}}/> :
    view.kind === "device" ? <DeviceDetail key={view.id + detailTick} api={api} id={view.id} openCase={openCase} back={area=>{if(area)setDeviceSpace(area);overview()}}
      openDocument={(id,initialVersionId)=>setDoc({id,initialVersionId,initialTab:"preview"})}/> :
    view.kind === "complaint" ? <ComplaintDetail key={view.id + detailTick} api={api} id={view.id} openCase={openCase}
      onBack={spaceId => { if (spaceId) setComplaintSpace(spaceId); overview(); }}
      openDocument={(id, initialVersionId) => setDoc({ id, initialVersionId, initialTab: "preview" })} /> :
    view.kind === "finding" ? <FindingDetail key={view.id + detailTick} api={api} id={view.id} onBack={overview} openCase={openCase} openPlan={openPlan} processFile={processFile} /> :
    view.kind === "audit-plan" ? <AuditPlanDetail key={view.id + detailTick} api={api} id={view.id} openFinding={openFinding} openCase={openCase}
      onBack={(spaceId, year) => { if (spaceId && year) { setFindingSpace(spaceId); setAuditYear(year); } overview(); }} /> : <>
      <QualityIndicators revision={indicatorRevision} api={api} spaces={shared} openCase={openCase} openComplaint={openComplaint}
        openDocument={id => setDoc({ id, initialTab: "distribution" })} />
      {reminders.error && <p role="alert">{reminders.error}</p>}
      {!!reminders.data?.length && <section className="management-card dms-panel quality-panel"><h2>Gecikme bildirimlerim</h2>
        {reminders.data.map(r => <div key={r.id}><button className="text-button" onClick={() => r.kind === "READ" ? setDoc({ id: r.target, initialTab: "distribution" }) : openCase(r.target)}>
          {r.kind === "READ" ? "Okuma · Sürüm " : "Aksiyon · DÖF-"}{r.number} · {r.title}</button> · {formatDate(r.dueOn)}{r.escalated && " · Sorumluya iletildi"}</div>)}</section>}
      <section className="management-card dms-panel quality-panel"><h2><BookOpenCheck size={20} /> Okuma ve gözden geçirme</h2>
        {readings.error && <p role="alert" className="dms-notice error">{readings.error}</p>}
        {!readings.data && !readings.error && <p role="status">Okuma atamaları yükleniyor…</p>}
        {readings.data?.length === 0 && <p>Bekleyen okuma veya gözden geçirme bulunmuyor.</p>}
        {readings.data?.map(r => <div className="quality-reading" key={r.id}><button className="text-button" onClick={() => setDoc({ id:r.id, initialTab:"distribution" })}>{r.title} · Sürüm {r.sequence}</button>
          <span>{r.mine ? "Okuma teyidiniz bekleniyor" : `${r.pending} teyit bekliyor`}</span>{r.nextReviewAt && <span>Gözden geçirme · {formatDate(r.nextReviewAt)}</span>}</div>)}
      </section>
      <FindingsPanel key={detailTick} api={api} spaces={shared} writable={writable} selected={findingSpace} select={setFindingSpace} onOpen={openFinding} />
      {auditSpace && <AuditProgram key={auditSpace.id + detailTick} api={api} space={auditSpace} spaces={shared}
        select={setFindingSpace} year={auditYear} setYear={setAuditYear} onOpen={openPlan} />}
      <ComplaintsPanel key={"complaints-" + detailTick} api={api} spaces={shared} selected={complaintSpace} select={setComplaintSpace} onOpen={openComplaint} />
      <DeviceRegister key={"devices-"+detailTick} api={api} spaces={shared} selected={deviceSpace} select={setDeviceSpace} open={id=>setView({kind:"device",id})} />
      <SupplierRegister key={"suppliers-"+detailTick} api={api} spaces={shared} selected={supplierSpace} select={setSupplierSpace} open={id=>setView({kind:"supplier",id})} />
      <section className="management-card dms-panel quality-panel"><h2><ClipboardCheck size={20} /> Uygunsuzluk ve DÖF kayıtları</h2>
        <div className="quality-filters"><label className="dms-inline-label">Ortak alan <select className="dms-select" value={scope} onChange={e => setScope(e.target.value)}><option value="">Tüm alanlar</option>{shared.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="dms-inline-label">Kayıt durumu <select className="dms-select" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Tüm durumlar</option><option value="open">Açık kayıtlar</option><option value="late">Gecikenler</option><option value="closed">Kapalı</option></select></label>
        {list.data && <span>{rows.filter(r => r.status !== "CLOSED").length} açık · {rows.filter(r => r.overdue).length} geciken</span>}</div>
        {list.error && <p role="alert" className="dms-notice error">{list.error}</p>}
        {!list.data && !list.error && <p role="status">DÖF kayıtları yükleniyor…</p>}
        {list.data && !visible.length && <p>{scope || filter !== "all" ? "Seçilen filtrelere uyan kayıt bulunmuyor." : "Erişebildiğiniz ortak alanlarda henüz bir uygunsuzluk kaydı yok."}</p>}
        {!writable.length && <p className="quality-access-note">Yeni uygunsuzluk açmak için ilgili ortak alanda yükleme yetkisi gerekir.</p>}
        {visible.length > 0 && <div className="quality-scroll"><table className="management-table"><thead><tr><th>Kayıt</th><th>Ortak alan</th><th>Sorumlu</th><th>Hedef tarih</th><th>Durum</th></tr></thead><tbody>{visible.map(r => <tr key={r.id}>
          <td><button className="text-button" onClick={() => openCase(r.id)}>DÖF-{r.number} · {r.title}</button></td><td>{r.spaceName}</td><td>{r.ownerName}</td><td>{formatDate(r.dueAt)}{r.overdue && " · Gecikti"}</td><td>{labels[r.status]}</td></tr>)}</tbody></table></div>}
        {visible.some(r => r.openActions?.length) && <details><summary>Açık aksiyonlar</summary><div className="quality-scroll"><table className="management-table"><thead><tr><th>Aksiyon</th><th>Sorumlu</th><th>Hedef tarih</th></tr></thead><tbody>
          {visible.flatMap(r => r.openActions.filter(a => filter !== "late" || a.overdue).map(a => <tr key={a.id}><td><button className="text-button" onClick={() => openCase(r.id)}>DÖF-{r.number} · {a.description}</button></td><td>{a.owner}</td><td>{formatDate(a.dueAt)}{a.overdue && " · Gecikti"}</td></tr>))}
        </tbody></table></div></details>}
      </section></>}
    {doc && <DocumentDetailModal key={doc.id + (doc.initialVersionId ?? "")} api={api} {...doc} settings={settings} notify={notify} processFile={processFile}
      onClose={() => { setDoc(null); refresh(); }} onChanged={async () => refresh()} onOpenDocument={id => setDoc({ id })} />}
  </section>;
}

