"use client";
import { useState, type FormEvent } from "react";
import { formatCalendarDate, formatDate, formatQualityTime, type ApiClient } from "../portal-ui";
import { documentFileUrl, postJson, type DocumentCore, type PageRow, type VersionRow } from "./shared";
import { DocumentPreview } from "./document-preview";
import { useQualityChange, useQualityData } from "./quality-hooks";

type Person = { id: string; displayName: string; username: string };
type Release = { id: string; sequence: number };
type Distribution = {
  actor: string; manages: boolean; active: boolean; canReturnCopy: boolean;
  plan: { userIds: string[]; unitIds: string[]; reviewDays: number | null; readDays: number | null; nextReviewAt: string | null } | null;
  candidates: { users: Person[]; groups: Array<{ id: string; name: string }> };
  receipts: Array<{ userId: string; user: Person; version: Release; issuedAt: string; dueOn: string | null; acknowledgedAt: string | null; withdrawnAt: string | null }>;
  copies: Array<{ id: string; label: string; location: string; version: Release; returnedAt: string | null }>;
  reviews: Array<{ id: string; version: Release; createdAt: string; note: string; reviewer: Person }>;
};

export function DistributionPanel({ api, document, versions, canDownload, onChanged }: {
  api: ApiClient; document: DocumentCore; versions: VersionRow[]; canDownload: boolean; onChanged: () => Promise<void>;
}) {
  const path = `/api/dms/documents/${document.id}/distribution`;
  const resource = useQualityData<Distribution>(api, path);
  const { busy, error, run } = useQualityChange(resource.refresh);
  const [opened, setOpened] = useState("");
  const published = versions.find(v => v.id === document.releasedVersionId);
  const preview = useQualityData<PageRow[]>(api, opened && opened === published?.id ? `/api/dms/documents/${document.id}/pages?version=${opened}` : "");
  const data = resource.data;
  if (!data) return <p role={resource.error ? "alert" : "status"}>{resource.error || "Dağıtım yükleniyor…"}</p>;
  const mine = data.receipts.find(r => r.userId === data.actor && r.version.id === published?.id && !r.withdrawnAt);
  const pending = data.receipts.filter(r => r.version.id === published?.id && !r.acknowledgedAt && !r.withdrawnAt).length;
  const submit = (event: FormEvent<HTMLFormElement>, fn: (values: FormData) => Promise<unknown>) => {
    event.preventDefault(); const form = event.currentTarget;
    void run(() => fn(new FormData(form)));
  };
  return <section className="quality-panel">
    <h3>Kontrollü dağıtım</h3>
    {(error || preview.error) && <p className="dms-notice error" role="alert">{error || preview.error}</p>}
    {published ? <p>Yayımlanan sürüm <strong>{published.sequence}</strong> · {pending} okuma teyidi bekliyor</p> : <p>İlk onayda dağıtım listesine okuma görevleri açılır.</p>}
    {published && <div className="dms-inline-actions">
      <button type="button" className="secondary-button" onClick={() => setOpened(published.id)}>Yayımlanmış sürümü görüntüle</button>
      {canDownload && <a className="text-button" href={documentFileUrl(document.id,published.id)}>Yayımlanmış dosyayı indir</a>}
    </div>}
    {published && opened === published.id && preview.data && <DocumentPreview key={published.id} url={documentFileUrl(document.id,published.id,true)} mime={published.mime} pages={preview.data} />}
    {mine && (mine.acknowledgedAt ? <p role="status">Okuma teyidiniz kaydedildi · {mine.user.username} · {formatQualityTime(mine.acknowledgedAt)}</p> :
      data.active && <button type="button" className="primary-button" disabled={busy || opened !== published?.id || !preview.data} onClick={() => void run(() => postJson(api, path + "/acknowledge", { versionId: mine.version.id }))}>Sürüm {mine.version.sequence} için okuduğumu teyit ediyorum</button>)}
    {data.manages && data.active && <form className="dms-form-grid" key={JSON.stringify(data.plan)} onSubmit={e => submit(e, async f => {
      await postJson(api, path, { revision: document.revision, userIds: f.getAll("user"), unitIds: f.getAll("unit"),
        readDays: f.get("readDays") ? Number(f.get("readDays")) : null, reviewDays: f.get("days") ? Number(f.get("days")) : null });
      await onChanged();
    })}>
      <fieldset><legend>Dağıtılacak kişiler</legend>{data.candidates.users.map(u => <label className="dms-task-choice" key={u.id}><input type="checkbox" name="user" value={u.id} defaultChecked={data.plan?.userIds.includes(u.id)} />{u.displayName}</label>)}</fieldset>
      <fieldset><legend>Dağıtılacak departmanlar</legend>{data.candidates.groups.map(g => <label className="dms-task-choice" key={g.id}><input type="checkbox" name="unit" value={g.id} defaultChecked={data.plan?.unitIds.includes(g.id)} />{g.name}</label>)}{!data.candidates.groups.length && <p>Bu belgeye erişebilen departman grubu yok.</p>}</fieldset>
      <label>Gözden geçirme periyodu (gün)<input type="number" name="days" min="1" max="3650" defaultValue={data.plan?.reviewDays ?? ""} /></label>
      <label>Yeni okuma atamalarının süresi (gün)<input type="number" name="readDays" min="1" max="3650" defaultValue={data.plan?.readDays ?? ""} /></label>
      <div><button disabled={busy} className="primary-button">Dağıtım listesini kaydet</button></div>
    </form>}
    <h4>Revizyon bazlı okuma kayıtları</h4>
    {data.receipts.length ? <div className="quality-scroll"><table className="management-table"><thead><tr><th>Sürüm</th><th>Alıcı</th><th>Dağıtım</th><th>Son teyit tarihi</th><th>Okuma teyidi</th></tr></thead><tbody>
      {data.receipts.map(r => <tr key={r.version.id + r.userId}><td>{r.version.sequence}</td><td>{r.user.displayName} ({r.user.username})</td><td>{formatQualityTime(r.issuedAt)}</td>
        <td>{data.manages && data.active && published?.id === r.version.id && !r.acknowledgedAt && !r.withdrawnAt
          ? <form className="dms-inline-actions" key={r.dueOn} onSubmit={e => submit(e, f => postJson(api, path + "/deadline", {
            versionId: r.version.id, userId: r.userId, previousDueOn: r.dueOn?.slice(0,10) ?? null, dueOn: f.get("dueOn") || null,
          }))}><input aria-label={r.user.username + " son teyit tarihi"} type="date" name="dueOn" defaultValue={r.dueOn?.slice(0,10)} />
            <button className="text-button" disabled={busy}>Tarihi kaydet</button></form>
          : r.dueOn ? formatCalendarDate(r.dueOn) : "—"}</td>
        <td>{r.acknowledgedAt ? formatQualityTime(r.acknowledgedAt) : r.withdrawnAt ? "Geri çekildi" : r.version.id === published?.id && data.active ? "Bekliyor" : "Teyitsiz kapanmış"}</td></tr>)}
    </tbody></table></div> : <p>Bu belge için dağıtım kaydı bulunmuyor.</p>}
    {data.manages && <details><summary>Periyodik gözden geçirme ve basılı kopyalar</summary>
      {data.plan?.nextReviewAt && <p>Sonraki gözden geçirme · {formatDate(data.plan.nextReviewAt)}</p>}
      {published && data.active && data.plan?.reviewDays && <form className="dms-form-grid" onSubmit={e => submit(e, f => postJson(api, path + "/review", { versionId: published.id, note: f.get("note") }))}>
        <label>Gözden geçirme sonucu<input required maxLength={1000} name="note" /></label><button disabled={busy} className="secondary-button">Gözden geçirmeyi kaydet</button></form>}
      {data.reviews.map(r => <p key={r.id}>Sürüm {r.version.sequence} · {r.reviewer.displayName} · {formatDate(r.createdAt)} · {r.note}</p>)}
      {published && data.active && <form className="dms-form-grid" onSubmit={e => submit(e, f => postJson(api, path + "/copies", { versionId: published.id, label: f.get("label"), location: f.get("location") }))}>
        <label>Kopya numarası<input name="label" required maxLength={100} /></label><label>Kopyanın bulunduğu yer<input name="location" required maxLength={180} /></label>
        <button disabled={busy} className="secondary-button">Basılı kopyayı kaydet</button></form>}
      {data.copies.map(c => <p key={c.id}>{c.label} · {c.location} · Sürüm {c.version.sequence} · {c.returnedAt ? "Geri alındı" : c.version.id === published?.id && data.active ? "Dağıtımda" : "Geri alınmalı"} {!c.returnedAt && data.canReturnCopy && <button type="button" className="text-button" disabled={busy} onClick={() => void run(() => postJson(api, path + "/return-copy", { copyId: c.id }))}>İadeyi kaydet</button>}</p>)}
    </details>}
  </section>;
}

