"use client";
import { useState, type FormEvent } from "react";
import { CalendarDays } from "lucide-react";
import { formatCalendarDate, type ApiClient } from "../portal-ui";
import { postJson, type SpaceOption } from "./shared";
import { AuditChecklists, type AuditPerson, type AuditQuestion, type ChecklistChoice } from "./audit-checklists";
import { NewFinding } from "./audit-findings";
import { qualityStatusLabels, useQualityChange, useQualityData } from "./quality-hooks";

const url = "/api/quality/audit-plans";
type Choices = { canPlan: boolean; auditors: AuditPerson[]; checklists: ChecklistChoice[] };
type Plan = { id: string; number: number; spaceId: string; title: string; scheduledOn: string; auditor: AuditPerson;
  checklistVersion: { sequence: number; checklist: { id: string; title: string } }; _count: { findings: number } };
type CalendarCursor = { date: string; number: number };
type FindingRow = { id: string; number: number; title: string; questionPosition: number; assignee: AuditPerson; dueAt: string;
  qualityCase: { id: string; number: number; status: keyof typeof qualityStatusLabels; lastEvent?: string } | null };
type PlanDetail = Plan & { scope: string; spaceName: string; canAddFinding: boolean; createdBy: AuditPerson;
  checklistVersion: { questions: AuditQuestion[] }; findings: FindingRow[]; nextBefore: number | null };

function PlanForm({ api, spaceId, choices, onSaved, onCancel, refresh }: {
  api: ApiClient; spaceId: string; choices: Choices; onSaved: (id: string, date: string) => void; onCancel: () => void; refresh: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const { busy, error, run } = useQualityChange(refresh);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const created = await postJson<{ id: string }>(api, url, { ...fields, spaceId, id });
      onSaved(created.id, String(fields.scheduledOn));
    });
  }
  return <form className="quality-panel" onSubmit={save}><h3>Yeni iç denetim</h3>
    {error && <p role="alert" className="dms-notice error">{error}</p>}
    <div className="dms-form-grid">
      <label>Denetim adı<input className="dms-input" name="title" required maxLength={200} /></label>
      <label>Denetim tarihi<input className="dms-input" name="scheduledOn" type="date" required /></label>
      <label className="span-two">Denetim kapsamı<textarea className="dms-textarea" name="scope" required maxLength={2000} /></label>
      <label>Denetçi<select className="dms-select" name="auditorId" required defaultValue="">
        <option value="">Denetçi seçin</option>{choices.auditors.map(person => <option key={person.id} value={person.id}>{person.displayName} ({person.username})</option>)}
      </select></label>
      <label>Yayımlanmış soru listesi<select className="dms-select" name="checklistVersionId" required defaultValue="">
        <option value="">Liste seçin</option>{choices.checklists.map(list => <option key={list.latest.id} value={list.latest.id}>{list.title} · Sürüm {list.latest.sequence}</option>)}
      </select></label>
    </div>
    <div className="dms-inline-actions"><button className="primary-button" disabled={busy}>Denetimi planla</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Vazgeç</button></div>
  </form>;
}

function PlanCalendar({ api, spaceId, year, onOpen }: { api: ApiClient; spaceId: string; year: string; onOpen: (id: string) => void }) {
  const [pages, setPages] = useState<CalendarCursor[]>([]);
  const after = pages.at(-1);
  const resource = useQualityData<{ items: Plan[]; next: CalendarCursor | null }>(api, url + "?spaceId=" + spaceId + "&year=" + year +
    (after ? "&afterDate=" + after.date + "&afterNumber=" + after.number : ""));
  const next = resource.data?.next;
  return <>
    {resource.error && <p role="alert" className="dms-notice error">{resource.error}</p>}
    {!resource.data && !resource.error && <p role="status">Denetim planı yükleniyor…</p>}
    {resource.data?.items.length === 0 && <p>{year} yılı için bu alanda planlanmış denetim yok.</p>}
    {Boolean(resource.data?.items.length) && <div className="quality-scroll"><table className="management-table">
      <thead><tr><th>Denetim</th><th>Tarih</th><th>Denetçi</th><th>Soru listesi</th><th>Bulgu sayısı</th></tr></thead>
      <tbody>{resource.data?.items.map(row => <tr key={row.id}>
        <td><button className="text-button" onClick={() => onOpen(row.id)}>Denetim-{row.number} · {row.title}</button></td>
        <td>{formatCalendarDate(row.scheduledOn)}</td><td>{row.auditor.displayName} ({row.auditor.username})</td>
        <td>{row.checklistVersion.checklist.title} · Sürüm {row.checklistVersion.sequence}</td><td>{row._count.findings}</td>
      </tr>)}</tbody>
    </table></div>}
    {(after || next) && <div className="dms-inline-actions">
      {after && <button className="text-button" onClick={() => setPages(p => p.slice(0, -1))}>Önceki denetimler</button>}
      {next && <button className="text-button" onClick={() => setPages(p => [...p, next])}>Sonraki denetimler</button>}
    </div>}
  </>;
}

export function AuditProgram({ api, space, spaces, select, year, setYear, onOpen }: {
  api: ApiClient; space: SpaceOption; spaces: SpaceOption[]; select: (id: string) => void;
  year: string; setYear: (value: string) => void; onOpen: (id: string) => void;
}) {
  const options = useQualityData<Choices>(api, url + "/options?spaceId=" + space.id);
  const [creating, setCreating] = useState(false);
  const choices = options.data;
  return <section className="management-card dms-panel quality-panel">
    <h2><CalendarDays size={20} /> Yıllık iç denetim planı</h2>
    <div className="quality-filters">
      <label className="dms-inline-label">Denetim alanı<select className="dms-select" value={space.id} onChange={e => select(e.target.value)}>
        {spaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="dms-inline-label">Plan yılı<input className="dms-input" type="number" min="1" max="9999" value={year} onChange={e => setYear(e.target.value)} /></label>
    </div>
    {options.error && <p role="alert" className="dms-notice error">{options.error}</p>}
    {Number.isInteger(Number(year)) && Number(year) > 0 && Number(year) <= 9999 &&
      <PlanCalendar key={space.id + year} api={api} spaceId={space.id} year={String(Number(year))} onOpen={onOpen} />}
    {choices?.canPlan && (creating
      ? <PlanForm api={api} spaceId={space.id} choices={choices} refresh={options.refresh} onCancel={() => setCreating(false)}
          onSaved={(id, date) => { setYear(date.slice(0, 4)); onOpen(id); }} />
      : <div className="dms-inline-actions"><button className="secondary-button" disabled={!choices.checklists.length}
          onClick={() => setCreating(true)}>Denetim planla</button>
          {!choices.checklists.length && <span>Denetim planlamak için bir soru listesi yayımlayın.</span>}</div>)}
    {choices && <AuditChecklists api={api} spaceId={space.id} lists={choices.checklists} canPublish={choices.canPlan} refresh={options.refresh} />}
  </section>;
}

export function AuditPlanDetail({ api, id, onBack, openFinding, openCase }: {
  api: ApiClient; id: string; onBack: (spaceId?: string, year?: string) => void; openFinding: (id: string) => void; openCase: (id: string) => void;
}) {
  const [pages, setPages] = useState<number[]>([]);
  const [selected, setSelected] = useState<AuditQuestion | null>(null);
  const before = pages.at(-1);
  const resource = useQualityData<PlanDetail>(api, url + "/" + id + (before ? "?before=" + before : ""));
  const plan = resource.data;
  const next = plan?.nextBefore;
  return <section className="management-card dms-panel quality-panel">
    <button className="text-button" onClick={() => onBack(plan?.spaceId, plan?.scheduledOn.slice(0, 4))}>Yıllık plana dön</button>
    {resource.error && <p role="alert" className="dms-notice error">{resource.error}</p>}
    {!plan && !resource.error && <p role="status">Denetim yükleniyor…</p>}
    {plan && <>
      <h2>Denetim-{plan.number} · {plan.title}</h2>
      <dl className="quality-facts">
        <div><dt>Ortak alan</dt><dd>{plan.spaceName}</dd></div><div><dt>Denetim tarihi</dt><dd>{formatCalendarDate(plan.scheduledOn)}</dd></div>
        <div><dt>Denetçi</dt><dd>{plan.auditor.displayName} ({plan.auditor.username})</dd></div>
        <div><dt>Planlayan</dt><dd>{plan.createdBy.displayName} ({plan.createdBy.username})</dd></div>
        <div><dt>Kapsam</dt><dd>{plan.scope}</dd></div>
      </dl>
      <h3>{plan.checklistVersion.checklist.title} · Sürüm {plan.checklistVersion.sequence}</h3>
      <ol>{plan.checklistVersion.questions.map(q => <li key={q.position}>
        {q.text} {plan.canAddFinding && <button className="text-button" aria-label={"Soru " + q.position + " için bulgu ekle"} onClick={() => setSelected(q)}>Bulgu ekle</button>}
      </li>)}</ol>
      {plan.canAddFinding && selected && <NewFinding key={selected.position} api={api} spaceId={plan.spaceId} planned={{ planId: id, question: selected }}
        onOpen={openFinding} onCancel={() => setSelected(null)} refresh={resource.refresh} />}
      <h3>Denetim bulguları ({plan._count.findings})</h3>
      {!plan.findings.length && <p>Bu denetim için kayıtlı bulgu yok.</p>}
      {plan.findings.length > 0 && <div className="quality-scroll"><table className="management-table">
        <thead><tr><th>Bulgu</th><th>Soru</th><th>Sorumlu</th><th>Hedef tarih</th><th>Bağlı DÖF</th></tr></thead>
        <tbody>{plan.findings.map(f => {
          const linked = f.qualityCase;
          return <tr key={f.id}>
          <td><button className="text-button" onClick={() => openFinding(f.id)}>Bulgu-{f.number} · {f.title}</button></td>
          <td>{f.questionPosition}</td><td>{f.assignee.displayName} ({f.assignee.username})</td><td>{formatCalendarDate(f.dueAt)}</td>
          <td>{linked ? <><button className="text-button" onClick={() => openCase(linked.id)}>DÖF-{linked.number} · {qualityStatusLabels[linked.status]}</button>
            {linked.lastEvent && <small> · {linked.lastEvent}</small>}</> : "—"}</td>
        </tr>;
        })}</tbody>
      </table></div>}
      {(before || next) && <div className="dms-inline-actions">
        {before && <button className="text-button" onClick={() => setPages(p => p.slice(0, -1))}>Daha yeni bulgular</button>}
        {next && <button className="text-button" onClick={() => setPages(p => [...p, next])}>Daha eski bulgular</button>}
      </div>}
    </>}
  </section>;
}
