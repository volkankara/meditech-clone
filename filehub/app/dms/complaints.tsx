"use client";
import { useState, type FormEvent } from "react";
import { MessagesSquare } from "lucide-react";
import type { CompanySnapshot } from "../../server/dms/company-snapshot";
import { channelLabels, complaintToday, eventLabels, outcomeLabels, referenceLabels } from "../../server/dms/complaints";
import { formatCalendarDate, type ApiClient } from "../portal-ui";
import { ErpCompanyPicker } from "./erp-company-picker";
import { qualityStatusLabels, useQualityChange, useQualityData } from "./quality-hooks";
import { postJson, type SpaceOption } from "./shared";

const path = "/api/quality/complaints";
const clock = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul", year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
type Person = { id: string; displayName: string; username: string };
type Choices = { users: { id: string; displayName: string }[]; versions: { id: string; number: string; title: string; sequence: number }[] };
type Row = {
  id: string; number: number; title: string; company: string; owner: Person; responseDueOn: string;
  firstResponseOn: string | null; responseDays: number | null; overdue: boolean; outcome: keyof typeof outcomeLabels;
};
type EntryKind = keyof typeof eventLabels;
type Entry = {
  id: string; kind: EntryKind; note: string; actor: Person; respondedOn: string | null; createdAt: string;
  evidenceDocument: { id: string; sequence: number; document: { id: string; title: string } } | null;
};
type Detail = Row & {
  spaceId: string; spaceName: string; description: string; channel: keyof typeof channelLabels; receivedOn: string;
  erpCompanyId: string | null; referenceKind: keyof typeof referenceLabels; reference: string; reporter: Person; createdAt: string;
  team: Person[]; events: Entry[]; canHandle: boolean; canOpenCase: boolean;
  qualityCase: { id: string; number: number; status: keyof typeof qualityStatusLabels; reporter: Person; createdAt: string } | null;
};
type Open = (id: string) => void;
const name = (person: Person) => person.displayName + " (" + person.username + ")";
const responseLabel = (row: Row) => row.firstResponseOn
  ? formatCalendarDate(row.firstResponseOn) + " · " + row.responseDays + " gün"
  : row.overdue ? "Yanıt gecikti" : "Yanıt bekleniyor";
const personOptions = (choices?: Choices) => choices?.users.map(p => <option value={p.id} key={p.id}>{p.displayName}</option>);

function ComplaintForm({ api, spaceId, onOpen, onCancel }: { api: ApiClient; spaceId: string; onOpen: Open; onCancel: () => void }) {
  const [id] = useState(() => crypto.randomUUID());
  const [company, setCompany] = useState("");
  const [erp, setErp] = useState<CompanySnapshot | null>(null);
  const [received, setReceived] = useState(complaintToday);
  const options = useQualityData<Choices>(api, "/api/quality/options?spaceId=" + spaceId);
  const { busy, error, run } = useQualityChange(options.refresh);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const result = await postJson<{ id: string }>(api, path, { ...Object.fromEntries(form), teamIds: form.getAll("teamIds"), id, spaceId,
        erpCompany: erp ? { id: erp.id, source: erp.source } : null });
      onOpen(result.id);
    });
  }
  return <form className="quality-panel" onSubmit={save}>
    <h3>Yeni müşteri şikâyeti</h3>
    {(error || options.error) && <p role="alert" className="dms-notice error">{error || options.error}</p>}
    <div className="dms-form-grid">
      <label>Müşteri firması<input className="dms-input" name="company" required maxLength={250} value={company} onChange={e => { setCompany(e.target.value); setErp(null); }} /></label>
      <label>Alım kanalı<select className="dms-select" name="channel">{Object.entries(channelLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <ErpCompanyPicker api={api} snapshot={erp} identityOnly onSelect={value => { setErp(value); if (value) setCompany(value.name); }} />
      <label>Referans türü<select className="dms-select" name="referenceKind">{Object.entries(referenceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Proje veya ürün referansı<input className="dms-input" name="reference" required maxLength={160} /></label>
      <label>Şikâyet başlığı<input className="dms-input" name="title" required maxLength={200} /></label>
      <label className="span-two">Şikâyetin açıklaması<textarea className="dms-textarea" name="description" required maxLength={4000} /></label>
      <label>Şikâyetin alındığı tarih<input className="dms-input" name="receivedOn" type="date" required max={complaintToday()} value={received} onChange={e => setReceived(e.target.value)} /></label>
      <label>Son yanıt tarihi<input className="dms-input" name="responseDueOn" type="date" required min={received} /></label>
      <label>Şikâyet sorumlusu<select className="dms-select" name="ownerId" required defaultValue=""><option value="">Kişi seçin</option>{personOptions(options.data)}</select></label>
      <label>Çözüm ekibi (isteğe bağlı)<select className="dms-select" name="teamIds" aria-label="Çözüm ekibi" multiple size={4}>{personOptions(options.data)}</select></label>
    </div>
    <div className="dms-inline-actions"><button className="primary-button" disabled={busy || !options.data}>Şikâyeti kaydet</button>
      <button type="button" className="secondary-button" onClick={onCancel}>Vazgeç</button></div>
  </form>;
}

function ComplaintList({ api, space, canCreate, onOpen }: { api: ApiClient; space: SpaceOption; canCreate: boolean; onOpen: Open }) {
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState("all");
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const resource = useQualityData<{ items: Row[]; nextBefore: number | null }>(api, path + "?spaceId=" + space.id + "&filter=" + filter + (before ? "&before=" + before : ""));
  if (creating && canCreate) return <ComplaintForm api={api} spaceId={space.id} onOpen={onOpen} onCancel={() => setCreating(false)} />;
  const next = resource.data?.nextBefore;
  return <>
    <div className="quality-filters">
      <label className="dms-inline-label">Şikâyet filtresi<select className="dms-select" value={filter} onChange={e => { setFilter(e.target.value); setPages([]); }}>
        <option value="all">Tüm şikâyetler</option><option value="late">Yanıtı gecikenler</option><option value="open">Açık şikâyetler</option>
        <option value="resolved">Doğrudan çözülenler</option><option value="escalated">DÖF’e aktarılanlar</option>
      </select></label>
      {canCreate && <button type="button" className="secondary-button" onClick={() => setCreating(true)}>Yeni şikâyet</button>}
    </div>
    {resource.error && <p role="alert" className="dms-notice error">{resource.error}</p>}
    {!resource.data && !resource.error && <p role="status">Şikâyetler yükleniyor…</p>}
    {resource.data?.items.length === 0 && <p>Bu seçimde müşteri şikâyeti bulunmuyor.</p>}
    {Boolean(resource.data?.items.length) && <div className="quality-scroll"><table className="management-table"><thead><tr>
      <th>Şikâyet</th><th>Müşteri</th><th>Sorumlu</th><th>Son yanıt tarihi</th><th>İlk yanıt</th><th>Durum</th>
    </tr></thead><tbody>{resource.data?.items.map(row => <tr key={row.id}>
      <td><button className="text-button" onClick={() => onOpen(row.id)}>Şikâyet-{row.number} · {row.title}</button></td>
      <td>{row.company}</td><td>{row.owner.displayName}</td><td>{formatCalendarDate(row.responseDueOn)}</td><td>{responseLabel(row)}</td><td>{outcomeLabels[row.outcome]}</td>
    </tr>)}</tbody></table></div>}
    <div className="dms-inline-actions">
      {before && <button type="button" className="text-button" onClick={() => setPages(pages.slice(0, -1))}>Daha yeni şikâyetler</button>}
      {next && <button type="button" className="text-button" onClick={() => setPages([...pages, next])}>Daha eski şikâyetler</button>}
    </div>
  </>;
}

export function ComplaintsPanel({ api, spaces, selected, select, onOpen }: { api: ApiClient; spaces: SpaceOption[]; selected?: string; select: Open; onOpen: Open }) {
  const space = spaces.find(s => s.id === selected) ?? spaces[0];
  return <section className="management-card dms-panel quality-panel"><h2><MessagesSquare size={20} /> Müşteri şikâyetleri</h2>
    {space ? <>
      <label className="dms-inline-label">Şikâyet alanı<select className="dms-select" aria-label="Şikâyet alanı" value={space.id} onChange={e => select(e.target.value)}>
        {spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <ComplaintList key={space.id} api={api} space={space} canCreate={!space.closedAt && Boolean(space.isOwner || space.permissions?.includes("UPLOAD"))} onOpen={onOpen} />
    </> : <p>Şikâyetlerini görüntüleyebileceğiniz ortak alan bulunmuyor.</p>}
  </section>;
}

type Operation = EntryKind | "CASE";
const submitLabels = { RESPONSE: "Müşteri yanıtını kaydet", NOTE: "Takip kaydını ekle", RESOLUTION: "Çözümü kaydet", CASE: "Bağlantılı DÖF aç" };

function FollowUpForm({ api, record, kind, onSaved, onCancel, openCase }: {
  api: ApiClient; record: Detail; kind: Operation; onSaved: () => void; onCancel: () => void; openCase: Open;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const options = useQualityData<Choices>(api, "/api/quality/options?spaceId=" + record.spaceId);
  const { busy, error, run } = useQualityChange(options.refresh);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => {
      if (kind === "CASE") {
        const result = await postJson<{ id: string }>(api, path + "/" + record.id + "/case", fields);
        openCase(result.id);
      } else {
        await postJson(api, path + "/" + record.id + "/events", { ...fields, id, kind, evidenceVersionId: fields.evidenceVersionId || null });
        onSaved();
      }
    });
  }
  return <form className="dms-form-grid" onSubmit={submit}>
    {(error || options.error) && <p role="alert" className="dms-notice error span-two">{error || options.error}</p>}
    {kind === "CASE" ? <>
      <label>DÖF sorumlusu<select className="dms-select" name="ownerId" required key={options.data ? "ready" : "loading"} defaultValue={record.owner.id}>
        <option value="">Kişi seçin</option>{personOptions(options.data)}</select></label>
      <label>DÖF hedef tarihi<input className="dms-input" type="date" name="dueAt" required /></label>
    </> : <>
      {kind === "RESPONSE" && <label>Müşteriye yanıt tarihi<input className="dms-input" type="date" required name="respondedOn" defaultValue={complaintToday()} min={record.receivedOn.slice(0, 10)} max={complaintToday()} /></label>}
      <label className="span-two">{kind === "RESPONSE" ? "Müşteriye verilen yanıt" : kind === "RESOLUTION" ? "Çözüm açıklaması" : "Takip notu"}
        <textarea className="dms-textarea" name="note" maxLength={4000} required /></label>
      <label>Kanıt belgesi<select className="dms-select" name="evidenceVersionId" defaultValue=""><option value="">Belge seçilmedi</option>
        {options.data?.versions.map(v => <option key={v.id} value={v.id}>{v.title} · {v.number} · Sürüm {v.sequence}</option>)}</select></label>
    </>}
    <div className="dms-inline-actions span-two"><button className="primary-button" disabled={busy || (kind === "CASE" && !options.data)}>{submitLabels[kind]}</button>
      <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Vazgeç</button></div>
  </form>;
}

export function ComplaintDetail({ api, id, onBack, openCase, openDocument }: {
  api: ApiClient; id: string; onBack: (spaceId?: string) => void; openCase: Open; openDocument: (id: string, versionId: string) => void;
}) {
  const resource = useQualityData<Detail>(api, path + "/" + id);
  const c = resource.data;
  const [editing, setEditing] = useState<Operation | null>(null);
  if (!c) return <section className="quality-panel"><button className="text-button" onClick={() => onBack()}>Şikâyet listesine dön</button>
    <p role={resource.error ? "alert" : "status"}>{resource.error || "Şikâyet yükleniyor…"}</p></section>;
  const linked = c.qualityCase;
  return <section className="management-card dms-panel quality-panel">
    <div className="dms-inline-actions"><button className="text-button" onClick={() => onBack(c.spaceId)}>Şikâyet listesine dön</button><span className="status-badge">{outcomeLabels[c.outcome]}</span></div>
    <h2>Şikâyet-{c.number} · {c.title}</h2><p>{c.description}</p>
    <dl className="quality-facts">
      <div><dt>Müşteri firması</dt><dd>{c.company}</dd></div>{c.erpCompanyId && <div><dt>ERP firma referansı</dt><dd>{c.erpCompanyId}</dd></div>}
      <div><dt>{referenceLabels[c.referenceKind]}</dt><dd>{c.reference}</dd></div><div><dt>Alım kanalı</dt><dd>{channelLabels[c.channel]}</dd></div>
      <div><dt>Alım tarihi</dt><dd>{formatCalendarDate(c.receivedOn)}</dd></div><div><dt>Son yanıt tarihi</dt><dd>{formatCalendarDate(c.responseDueOn)}</dd></div>
      <div><dt>İlk müşteri yanıtı</dt><dd>{responseLabel(c)}</dd></div><div><dt>Ortak alan</dt><dd>{c.spaceName}</dd></div>
      <div><dt>Şikâyet sorumlusu</dt><dd>{name(c.owner)}</dd></div>{c.team.length > 0 && <div><dt>Çözüm ekibi</dt><dd>{c.team.map(name).join(", ")}</dd></div>}
      <div><dt>Kaydı açan</dt><dd>{name(c.reporter)} · {clock.format(new Date(c.createdAt))} TSİ</dd></div>
    </dl>
    {linked && <p>DÖF’e aktaran · {name(linked.reporter)} · {clock.format(new Date(linked.createdAt))} TSİ · <button className="text-button" onClick={() => openCase(linked.id)}>DÖF-{linked.number} · {qualityStatusLabels[linked.status]}</button></p>}
    {c.canHandle && (editing ? <FollowUpForm key={editing} api={api} record={c} kind={editing} onSaved={() => { setEditing(null); resource.refresh(); }}
      onCancel={() => setEditing(null)} openCase={openCase} /> : <div className="dms-inline-actions">
      <button className="secondary-button" onClick={() => setEditing("RESPONSE")}>Müşteri yanıtı ekle</button>
      <button className="secondary-button" onClick={() => setEditing("NOTE")}>Not veya kanıt ekle</button>
      {c.outcome === "OPEN" && <><button className="secondary-button" disabled={!c.firstResponseOn} title={!c.firstResponseOn ? "Önce müşteriye verilen yanıtı kaydedin." : undefined} onClick={() => setEditing("RESOLUTION")}>Doğrudan çöz</button>
        {c.canOpenCase && <button className="secondary-button" onClick={() => setEditing("CASE")}>Şikâyetten DÖF aç</button>}</>}
    </div>)}
    <h3>Yanıt ve çözüm geçmişi</h3>
    {!c.events.length && <p>Henüz yanıt veya takip kaydı yok.</p>}
    <ol className="quality-events">{c.events.map(event => <li key={event.id}><strong>{eventLabels[event.kind]}</strong> · {name(event.actor)} · {clock.format(new Date(event.createdAt))} TSİ
      {event.respondedOn && <p>Müşteriye dönüş · {formatCalendarDate(event.respondedOn)}</p>}<p>{event.note}</p>
      {event.evidenceDocument && <button className="text-button" onClick={() => openDocument(event.evidenceDocument!.document.id, event.evidenceDocument!.id)}>
        {event.evidenceDocument.document.title} · Sürüm {event.evidenceDocument.sequence}</button>}
    </li>)}</ol>
  </section>;
}
