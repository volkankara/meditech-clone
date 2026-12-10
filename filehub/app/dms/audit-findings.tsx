"use client";
import { useState, type FormEvent } from "react";
import { ClipboardList } from "lucide-react";
import { formatCalendarDate, formatDateTime, type ApiClient } from "../portal-ui";
import { postJson, type SpaceOption } from "./shared";
import { qualityStatusLabels, useQualityChange, useQualityData } from "./quality-hooks";
import { FindingPhotos, type FindingPhoto, type ProcessPhoto } from "./audit-photos";

type FindingRow = { id: string; number: number; title: string; auditReference: string };
type Finding = FindingRow & {
  description: string; spaceId: string; spaceName: string; createdAt: string; reporter: { displayName: string };
  plan: { id: string; number: number; title: string; checklistVersion: { sequence: number; checklist: { title: string } } } | null;
  question: { position: number; text: string } | null; assignee: { id: string; displayName: string; username: string } | null; dueAt: string | null;
  photos: FindingPhoto[]; canAddPhoto: boolean;
  canOpenCase: boolean; qualityCase: { id: string; number: number; status: keyof typeof qualityStatusLabels } | null;
};
type OpenRecord = (id: string) => void;
const findingsUrl = "/api/quality/findings";

export function NewFinding({ api, spaceId, planned, onOpen, onCancel, refresh }: {
  api: ApiClient; spaceId: string; planned?: { planId: string; question: { position: number; text: string } };
  onOpen: OpenRecord; onCancel: () => void; refresh: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const { busy, error, run } = useQualityChange(refresh);
  const options = useQualityData<{ users: { id: string; displayName: string }[] }>(api, planned ? "/api/quality/options?spaceId=" + spaceId : "");
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const finding = await postJson<{ id: string }>(api, findingsUrl, { ...fields, spaceId, id,
        ...(planned && { planId: planned.planId, questionPosition: planned.question.position }) });
      onOpen(finding.id);
    });
  }
  return <form className="quality-panel" onSubmit={save}>
    <h3>Yeni iç denetim bulgusu</h3>
    {(error || options.error) && <p role="alert" className="dms-notice error">{error || options.error}</p>}
    {planned && <p>Soru {planned.question.position} · {planned.question.text}</p>}
    <div className="dms-form-grid">
      {planned ? <>
        <label>Bulgu sorumlusu<select className="dms-select" name="assigneeId" required defaultValue="">
          <option value="">Kişi seçin</option>{options.data?.users.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}
        </select></label>
        <label>Bulgu hedef tarihi<input className="dms-input" name="dueAt" required type="date" /></label>
      </> : <label>Denetim referansı<input className="dms-input" name="auditReference" required maxLength={120} /></label>}
      <label>Bulgu başlığı<input className="dms-input" name="title" required maxLength={200} /></label>
      <label className="span-two">Bulgu açıklaması<textarea className="dms-textarea" name="description" required maxLength={4000} /></label>
    </div>
    <div className="dms-inline-actions">
      <button className="primary-button" disabled={busy || Boolean(planned && !options.data)}>Bulguyu kaydet</button>
      <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Vazgeç</button>
    </div>
  </form>;
}

function FindingList({ api, space, canCreate, onOpen }: {
  api: ApiClient; space: SpaceOption; canCreate: boolean; onOpen: OpenRecord;
}) {
  const [creating, setCreating] = useState(false);
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);
  const resource = useQualityData<{ items: FindingRow[]; nextBefore: number | null }>(
    api, findingsUrl + "?spaceId=" + space.id + (before ? "&before=" + before : ""),
  );
  if (creating && canCreate) return <NewFinding api={api} spaceId={space.id} onOpen={onOpen} onCancel={() => setCreating(false)} refresh={resource.refresh} />;
  const next = resource.data?.nextBefore;
  return <>
    {canCreate && <button type="button" className="secondary-button" onClick={() => setCreating(true)}>Yeni bulgu</button>}
    {resource.error && <p role="alert" className="dms-notice error">{resource.error}</p>}
    {!resource.data && !resource.error && <p role="status">Bulgular yükleniyor…</p>}
    {resource.data?.items.length === 0 && <p>Bu alanda iç denetim bulgusu bulunmuyor.</p>}
    {Boolean(resource.data?.items.length) && <div className="quality-scroll"><table className="management-table">
      <thead><tr><th>Bulgu</th><th>Denetim referansı</th></tr></thead>
      <tbody>{resource.data?.items.map(row => <tr key={row.id}>
        <td><button className="text-button" onClick={() => onOpen(row.id)}>Bulgu-{row.number} · {row.title}</button></td><td>{row.auditReference}</td>
      </tr>)}</tbody>
    </table></div>}
    {(before || next) && <div className="dms-inline-actions">
      {before && <button className="text-button" onClick={() => setCursors(cursors.slice(0, -1))}>Daha yeni bulgular</button>}
      {next && <button className="text-button" onClick={() => setCursors([...cursors, next])}>Daha eski bulgular</button>}
    </div>}
  </>;
}

export function FindingsPanel({ api, spaces, writable, selected, select, onOpen }: {
  api: ApiClient; spaces: SpaceOption[]; writable: SpaceOption[]; selected: string; select: (id: string) => void; onOpen: OpenRecord;
}) {
  const space = spaces.find(s => s.id === selected) ?? writable[0] ?? spaces[0];
  return <section className="management-card dms-panel quality-panel">
    <h2><ClipboardList size={20} /> İç denetim bulguları</h2>
    {space ? <>
      <div className="quality-filters"><label className="dms-inline-label">Bulgu alanı
        <select className="dms-select" value={space.id} onChange={event => select(event.target.value)}>
          {spaces.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label></div>
      <FindingList key={space.id} api={api} space={space} canCreate={writable.some(s => s.id === space.id)} onOpen={onOpen} />
    </> : <p>İç denetim bulgularını görüntüleyebileceğiniz ortak alan bulunmuyor.</p>}
  </section>;
}

export function FindingDetail({ api, id, onBack, openCase, openPlan, processFile }: {
  api: ApiClient; id: string; onBack: () => void; openCase: OpenRecord; openPlan: OpenRecord; processFile: ProcessPhoto;
}) {
  const path = findingsUrl + "/" + id;
  const resource = useQualityData<Finding>(api, path);
  const finding = resource.data;
  const plan = finding?.plan;
  const linked = finding?.qualityCase;
  const options = useQualityData<{ users: { id: string; displayName: string }[] }>(
    api, finding?.canOpenCase ? "/api/quality/options?spaceId=" + finding.spaceId : "",
  );
  const { busy, error, run } = useQualityChange(resource.refresh);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const record = await postJson<{ id: string }>(api, path + "/case", fields);
      openCase(record.id);
    });
  }
  return <section className="management-card dms-panel quality-panel">
    <button type="button" className="text-button" onClick={onBack}>Kayıt listesine dön</button>
    {resource.error && <p role="alert" className="dms-notice error">{resource.error}</p>}
    {!finding && !resource.error && <p role="status">Bulgu yükleniyor…</p>}
    {finding && <>
      <h2>Bulgu-{finding.number} · {finding.title}</h2><p>{finding.description}</p>
      <dl className="quality-facts">
        <div><dt>Denetim referansı</dt><dd>{plan
          ? <button className="text-button" onClick={() => openPlan(plan.id)}>Denetim-{plan.number} · {plan.title}</button>
          : finding.auditReference}</dd></div>
        {plan && <div><dt>Soru listesi</dt><dd>{plan.checklistVersion.checklist.title} · Sürüm {plan.checklistVersion.sequence}</dd></div>}
        {finding.question && <div><dt>Denetim sorusu {finding.question.position}</dt><dd>{finding.question.text}</dd></div>}
        {finding.assignee && <div><dt>Bulgu sorumlusu</dt><dd>{finding.assignee.displayName} ({finding.assignee.username})</dd></div>}
        {finding.dueAt && <div><dt>Bulgu hedef tarihi</dt><dd>{formatCalendarDate(finding.dueAt)}</dd></div>}
        <div><dt>Ortak alan</dt><dd>{finding.spaceName}</dd></div>
        <div><dt>Bildiren</dt><dd>{finding.reporter.displayName}</dd></div>
        <div><dt>Kayıt zamanı</dt><dd>{formatDateTime(finding.createdAt)}</dd></div>
      </dl>
      {plan && <FindingPhotos api={api} finding={finding} processFile={processFile} refresh={resource.refresh} />}
      <h3>Bağlantılı DÖF</h3>
      {linked ? <div className="dms-inline-actions">
        <button className="text-button" onClick={() => openCase(linked.id)}>DÖF-{linked.number} kaydını görüntüle</button>
        <span className="status-badge">{qualityStatusLabels[linked.status]}</span>
      </div> : <p>Bu bulgu için henüz DÖF açılmadı.</p>}
      {(error || options.error) && <p role="alert" className="dms-notice error">{error || options.error}</p>}
      {finding.canOpenCase && <form className="dms-form-grid" onSubmit={submit}>
        <label>DÖF sorumlusu<select className="dms-select" name="ownerId" required defaultValue={finding.assignee?.id ?? ""} key={options.data ? "ready" : "loading"}>
          <option value="">Kişi seçin</option>{options.data?.users.map(u => <option key={u.id} value={u.id}>{u.displayName}</option>)}
        </select></label>
        <label>DÖF hedef tarihi<input className="dms-input" type="date" name="dueAt" required defaultValue={finding.dueAt?.slice(0, 10)} /></label>
        <button className="primary-button" disabled={busy || !options.data}>DÖF aç</button>
      </form>}
    </>}
  </section>;
}
