"use client";
import { useEffect, useState } from "react";
import { errorMessage, formatDateTime, type ApiClient } from "../portal-ui";
import { postJson, type AssigneeCandidate, type DocumentCore } from "./shared";

type TaskBatch = { id: string; policy: "ALL" | "ANY"; status: string; note: string; createdAt: string; createdBy: { displayName: string }; tasks: Array<{ id: string; userId: string; sourceGroup: string; status: string; response: string; user: { displayName: string } }> };
type Candidates = { users: AssigneeCandidate[]; groups: Array<{ id: string; name: string; userIds: string[] }> };
const labels: Record<string, string> = { OPEN: "Bekliyor", DONE: "Tamamlandı", COMPLETED: "Tamamlandı", CANCELLED: "İptal edildi", EXPIRED: "Önceki sürüm / aşama", SKIPPED: "Kapandı" };

export function DocumentTasksPanel({ api, document, canAssign, onChanged }: { api: ApiClient; document: DocumentCore; canAssign: boolean; onChanged: () => Promise<void> }) {
  const [data, setData] = useState<{ userId: string; batches: TaskBatch[] } | null>(null);
  const [candidates, setCandidates] = useState<Candidates>({ users: [], groups: [] }); const [choosing, setChoosing] = useState(false);
  const [users, setUsers] = useState<string[]>([]); const [groups, setGroups] = useState<string[]>([]); const [policy, setPolicy] = useState<"ALL" | "ANY">("ALL");
  const [note, setNote] = useState(""); const [response, setResponse] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { let ignore = false; api<{ userId: string; batches: TaskBatch[] }>(`/api/dms/documents/${document.id}/tasks`).then((result) => { if (!ignore) setData(result); }).catch((failure) => { if (!ignore) setError(errorMessage(failure, "Görevler alınamadı.")); }); return () => { ignore = true; }; }, [api, document.id, document.revision]);
  const run = async (operation: () => Promise<void>) => { setBusy(true); setError(""); try { await operation(); await onChanged(); } catch (failure) { setError(errorMessage(failure, "Görev işlemi tamamlanamadı.")); await onChanged().catch(() => undefined); } finally { setBusy(false); } };
  const toggle = (items: string[], value: string) => items.includes(value) ? items.filter((id) => id !== value) : [...items, value];
  const selected = new Set([...users, ...candidates.groups.filter((group) => groups.includes(group.id)).flatMap((group) => group.userIds)]);
  return <div className="dms-task-panel">
    <p>Grup üyeleri atama anında kişilere açılır. Her görev bu belge sürümüne ve iş akışı aşamasına bağlıdır. Görev tamamlamak, belgeyi onaylamaz.</p>
    {error && <p className="dms-notice error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Görevler alınıyor…</p>}
    {canAssign && !["APPROVED", "ARCHIVED", "CANCELLED"].includes(document.status) && !data?.batches.some((batch) => batch.status === "OPEN") && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => { setCandidates(await api<Candidates>(`/api/dms/documents/${document.id}/task-candidates`)); setChoosing(true); })}>Çoklu görev ata</button>}
    {choosing && <form className="dms-form-grid" onSubmit={(event) => { event.preventDefault(); void run(async () => { await postJson(api, `/api/dms/documents/${document.id}/tasks`, { revision: document.revision, userIds: users, unitIds: groups, policy, note }); setChoosing(false); }); }}>
      <fieldset><legend>Kişiler</legend>{candidates.users.map((user) => <label key={user.id} className="dms-task-choice"><input type="checkbox" checked={users.includes(user.id)} onChange={() => setUsers(toggle(users, user.id))} disabled={busy} />{user.displayName}{user.unit ? ` · ${user.unit}` : ""}</label>)}</fieldset>
      <fieldset><legend>Departman grupları</legend>{candidates.groups.length ? candidates.groups.map((group) => <label key={group.id} className="dms-task-choice"><input type="checkbox" checked={groups.includes(group.id)} onChange={() => setGroups(toggle(groups, group.id))} disabled={busy} />{group.name} ({group.userIds.length} kişi)</label>) : <p>Uygun departman grubu yok.</p>}<small>Yalnız bu belgeye zaten erişebilen etkin üyeler listelenir. Atama erişim yetkisi vermez.</small></fieldset>
      <label>Tamamlama kuralı<select className="dms-select" value={policy} onChange={(event) => setPolicy(event.target.value as "ALL" | "ANY")} disabled={busy}><option value="ALL">Herkes tamamlamalı</option><option value="ANY">Bir kişinin tamamlaması yeterli</option></select></label>
      <label>Görev açıklaması<textarea className="dms-textarea" value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} disabled={busy} /></label>
      <p className="span-two">{selected.size} kişi: {candidates.users.filter((user) => selected.has(user.id)).map((user) => user.displayName).join(", ") || "Alıcı seçilmedi"}</p>
      <div className="dms-inline-actions"><button className="primary-button" type="submit" disabled={busy || !selected.size}>Görevleri oluştur</button><button className="secondary-button" type="button" onClick={() => setChoosing(false)} disabled={busy}>Vazgeç</button></div>
    </form>}
    {data?.batches.length === 0 && <p>Henüz çoklu görev listesi yok.</p>}
    {data?.batches.map((batch) => <article className="dms-version-card" key={batch.id}>
      <h3>{batch.policy === "ALL" ? "Herkes tamamlamalı" : "Bir kişi yeterli"} · {labels[batch.status] ?? batch.status}</h3>
      <p>{batch.createdBy.displayName} · {formatDateTime(batch.createdAt)}</p>{batch.note && <p>{batch.note}</p>}
      <ul>{batch.tasks.map((task) => <li key={task.id}>{task.user.displayName}{task.sourceGroup ? ` (${task.sourceGroup})` : ""} · {labels[task.status] ?? task.status}{task.response && <p>{task.response}</p>}</li>)}</ul>
      {batch.status === "OPEN" && batch.tasks.some((task) => task.userId === data.userId && task.status === "OPEN") && <div><label>Görev yanıtı<textarea className="dms-textarea" maxLength={1000} value={response} onChange={(event) => setResponse(event.target.value)} disabled={busy} /></label><button className="primary-button" type="button" disabled={busy} onClick={() => void run(async () => { await postJson(api, `/api/dms/documents/${document.id}/tasks/${batch.id}/complete`, { revision: document.revision, response }); setResponse(""); })}>Görevimi tamamla</button></div>}
      {batch.status === "OPEN" && canAssign && <button className="secondary-button" type="button" disabled={busy} onClick={() => void run(async () => { await postJson(api, `/api/dms/documents/${document.id}/tasks/${batch.id}/cancel`, { revision: document.revision }); })}>Görev listesini iptal et</button>}
    </article>)}
  </div>;
}
