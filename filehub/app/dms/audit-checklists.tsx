"use client";
import { useState, type FormEvent } from "react";
import { formatDateTime, type ApiClient } from "../portal-ui";
import { postJson } from "./shared";
import { useQualityChange, useQualityData } from "./quality-hooks";

export type AuditPerson = { id: string; displayName: string; username: string };
export type AuditQuestion = { position: number; text: string };
export type ChecklistChoice = { id: string; title: string; latest: { id: string; sequence: number } };
type Checklist = { id: string; title: string; version: {
  id: string; sequence: number; publishedAt: string; publishedBy: AuditPerson; questions: AuditQuestion[];
} };
const url = "/api/quality/audit-checklists";

function PublishChecklist({ api, spaceId, current, onSaved, onCancel, refresh }: {
  api: ApiClient; spaceId: string; current?: Checklist; onSaved: (id: string, sequence: number) => void; onCancel: () => void; refresh: () => void;
}) {
  const [checklistId] = useState(() => current?.id ?? crypto.randomUUID());
  const [versionId] = useState(() => crypto.randomUUID());
  const { busy, error, run } = useQualityChange(refresh);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const questions = String(fields.get("questions")).split(/\r?\n/).map(text => text.trim()).filter(Boolean);
    void run(async () => {
      if (!questions.length || questions.length > 100 || questions.some(text => text.length > 500)) {
        throw new Error("1 ile 100 arasında soru girin. Her soru en fazla 500 karakter olabilir.");
      }
      const result = await postJson<{ id: string; sequence: number }>(api, url, { id: checklistId, versionId, spaceId,
        title: current?.title ?? fields.get("title"), previousSequence: current?.version.sequence ?? 0, questions });
      onSaved(result.id, result.sequence);
    });
  }
  return <form className="quality-panel" onSubmit={save}>
    <h3>{current ? current.title + " · Yeni sürüm" : "Yeni soru listesi"}</h3>
    {error && <p role="alert" className="dms-notice error">{error}</p>}
    <div className="dms-form-grid">
      {!current && <label className="span-two">Liste adı<input className="dms-input" required name="title" maxLength={200} /></label>}
      <label className="span-two">Sorular <small>Her satıra bir soru yazın.</small>
        <textarea className="dms-textarea" name="questions" rows={7} required defaultValue={current?.version.questions.map(q => q.text).join("\n")} />
      </label>
    </div>
    <div className="dms-inline-actions">
      <button className="primary-button" disabled={busy}>Sürüm {(current?.version.sequence ?? 0) + 1} yayımla</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Vazgeç</button>
    </div>
  </form>;
}

function ChecklistHistory({ api, spaceId, choice, canPublish, refresh, onClose }: {
  api: ApiClient; spaceId: string; choice: ChecklistChoice; canPublish: boolean; refresh: () => void; onClose: () => void;
}) {
  const [sequence, setSequence] = useState(choice.latest.sequence);
  const [editing, setEditing] = useState(false);
  const resource = useQualityData<Checklist>(api, url + "/" + choice.id + "?sequence=" + sequence);
  const list = resource.data;
  if (editing && list) return <PublishChecklist api={api} spaceId={spaceId} current={list} onCancel={() => setEditing(false)} refresh={refresh}
    onSaved={(_, published) => { setEditing(false); setSequence(published); }} />;
  return <div className="quality-panel">
    <div className="dms-inline-actions"><h3>{choice.title} · Sürüm {sequence}</h3>
      <button type="button" className="text-button" onClick={onClose}>Soru listesini kapat</button></div>
    {resource.error && <p role="alert" className="dms-notice error">{resource.error}</p>}
    {!list && !resource.error && <p role="status">Sorular yükleniyor…</p>}
    {list && <>
      <p>Yayımlayan · {list.version.publishedBy.displayName} ({list.version.publishedBy.username}) · {formatDateTime(list.version.publishedAt)}</p>
      <ol>{list.version.questions.map(q => <li key={q.position}>{q.text}</li>)}</ol>
    </>}
    <div className="dms-inline-actions">
      {sequence > 1 && <button className="text-button" onClick={() => setSequence(s => s - 1)}>Önceki sürüm</button>}
      {sequence < choice.latest.sequence && <button className="text-button" onClick={() => setSequence(s => s + 1)}>Sonraki sürüm</button>}
      {canPublish && sequence === choice.latest.sequence && list && <button className="secondary-button" onClick={() => setEditing(true)}>Yeni sürüm hazırla</button>}
    </div>
  </div>;
}

export function AuditChecklists({ api, spaceId, lists, canPublish, refresh }: {
  api: ApiClient; spaceId: string; lists: ChecklistChoice[]; canPublish: boolean; refresh: () => void;
}) {
  const [opened, setOpened] = useState("");
  const [creating, setCreating] = useState(false);
  const selected = lists.find(item => item.id === opened);
  if (creating) return <PublishChecklist api={api} spaceId={spaceId} onCancel={() => setCreating(false)} refresh={refresh}
    onSaved={id => { setCreating(false); setOpened(id); }} />;
  if (selected) return <ChecklistHistory key={selected.id} api={api} choice={selected} spaceId={spaceId} canPublish={canPublish}
    refresh={refresh} onClose={() => setOpened("")} />;
  return <div className="quality-panel">
    <div className="dms-inline-actions"><h3>Soru listeleri</h3>
      {canPublish && <button className="secondary-button" onClick={() => setCreating(true)}>Yeni soru listesi</button>}
    </div>
    {!lists.length && <p>Bu alanda yayımlanmış soru listesi yok.</p>}
    {lists.length > 0 && <ul>{lists.map(item => <li key={item.id}><button className="text-button" onClick={() => setOpened(item.id)}>
      {item.title} · Sürüm {item.latest.sequence}</button></li>)}</ul>}
  </div>;
}
