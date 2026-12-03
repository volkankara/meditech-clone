"use client";

import { Link2, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { relationKinds, relationLabels, type RelationKind } from "../../server/dms/document-relations";
import { EmptyPanel, errorMessage, formatDateTime, type ApiClient } from "../portal-ui";
import { DocumentStatusPill, InlineNotice, postJson, type DocumentCore } from "./shared";

type Target = Pick<DocumentCore, "id" | "title" | "number" | "type" | "status" | "revision">;
type Relation = { id: string; kind: RelationKind; direction: "OUTGOING" | "INCOMING" | "UNDIRECTED"; createdAt: string; document: Target; canRemove: boolean };
type RelationPage = { relations: Relation[]; nextCursor: string | null };
type CandidatePage = { documents: Target[]; nextCursor: string | null };
export function DocumentRelationsPanel({ api, document, canManage, onChanged, onOpen }: { api: ApiClient; document: Pick<DocumentCore, "id" | "revision">; canManage: boolean; onChanged: () => Promise<void>; onOpen: (id: string) => void }) {
  const [links, setLinks] = useState<RelationPage | null>(null);
  const [candidates, setCandidates] = useState<CandidatePage | null>(null);
  const [query, setQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [kind, setKind] = useState<RelationKind>("CONTAINS");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const path = `/api/dms/documents/${document.id}`;
  const load = useCallback(() => api<RelationPage>(`${path}/relations`), [api, path]);
  useEffect(() => {
    let live = true;
    load().then((data) => { if (live) setLinks(data); }).catch((error) => { if (live) setMessage(errorMessage(error)); });
    return () => { live = false; };
  }, [load]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true); setMessage(""); setNotice("");
    try { await task(); } catch (error) { setMessage(errorMessage(error)); } finally { setBusy(false); }
  };
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const text = query.trim();
      const data = await api<CandidatePage>(`${path}/relation-candidates?q=${encodeURIComponent(text)}`);
      setCandidates(data); setSearchedQuery(text); setSelected("");
    });
  };
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const target = candidates?.documents.find((item) => item.id === selected);
      if (!target) return;
      await postJson(api, `${path}/relations`, { targetDocumentId: target.id, kind, sourceRevision: document.revision, targetRevision: target.revision });
      setLinks(await load()); setSelected(""); await onChanged(); setNotice("Belge ilişkisi eklendi.");
    });
  };
  return <div className="dms-comments">
    {message && <InlineNotice kind="error">{message}</InlineNotice>}{notice && <InlineNotice kind="success">{notice}</InlineNotice>}
    <p className="dms-muted">Yalnız erişebildiğiniz bağlantılar gösterilir. İlişkiler dosya veya onaylı sürüm içeriğini değiştirmez. İçerir ve yerine geçer bağları döngü oluşturamaz.</p>
    {canManage ? <>
      <form className="dms-comment-form" onSubmit={search}>
        <label>İlişkilendirilecek belgeyi ara<input className="dms-input" value={query} onChange={(event) => setQuery(event.target.value)} minLength={2} maxLength={100} required placeholder="Belge numarası veya başlık" /></label>
        <button type="submit" className="secondary-button" disabled={busy || query.trim().length < 2}><Search size={15} />Belge ara</button>
      </form>
      {candidates && <form className="dms-metadata-form" onSubmit={add}>
        <label>Hedef belge<select className="dms-select" required value={selected} onChange={(event) => setSelected(event.target.value)} disabled={busy}><option value="">Belge seçin</option>{candidates.documents.map((target) => <option key={target.id} value={target.id}>{target.number} · {target.title}</option>)}</select></label>
        <label>İlişki türü<select className="dms-select" value={kind} onChange={(event) => setKind(event.target.value as RelationKind)} disabled={busy}>{relationKinds.map((value) => <option key={value} value={value}>{relationLabels[value].outgoing}</option>)}</select></label>
        {!candidates.documents.length && <p className="dms-muted">İşlem yapabileceğiniz eşleşen belge bulunamadı.</p>}
        <div className="dms-inline-actions start"><button type="submit" className="primary-button" disabled={busy || !selected}><Link2 size={15} />İlişki ekle</button>
          {candidates.nextCursor && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
            const data = await api<CandidatePage>(`${path}/relation-candidates?q=${encodeURIComponent(searchedQuery)}&after=${candidates.nextCursor}`);
            setCandidates({ documents: [...candidates.documents, ...data.documents.filter((target) => !candidates.documents.some((item) => item.id === target.id))], nextCursor: data.nextCursor });
          })}>Daha fazla aday</button>}
        </div>
      </form>}
    </> : <p className="dms-muted">Bağlantı yönetimi iki belgede de düzenleme yetkisi ve uygun durum gerektirir; kapalı alan veya saklama kilidi değişikliği engeller.</p>}
    {links === null ? <p className="dms-muted">İlişkiler alınıyor…</p> : links.relations.length ? <div className="dms-version-list">{links.relations.map((link) => <article className="dms-version-card" key={link.id}>
      <div className="dms-version-head"><div><strong>{relationLabels[link.kind][link.direction === "INCOMING" ? "incoming" : "outgoing"]}</strong><p><button type="button" className="text-button" onClick={() => onOpen(link.document.id)}>{link.document.number} · {link.document.title}</button></p><p className="dms-muted">{link.document.type} · {formatDateTime(link.createdAt)}</p></div><DocumentStatusPill status={link.document.status} /></div>
      {link.canRemove && <button type="button" className="text-button danger" disabled={busy} aria-label={`${link.document.number} ilişkisini kaldır`} onClick={() => void run(async () => {
        await api(`${path}/relations/${link.id}`, { method: "DELETE" }); setLinks(await load()); await onChanged(); setNotice("İlişki kaldırıldı; belge ve dosya korunur.");
      })}><Trash2 size={15} />İlişkiyi kaldır</button>}
    </article>)}</div> : <EmptyPanel icon={<Link2 size={28} />} title="Görünür belge ilişkisi yok" text="İlişkiler iki ucun belge erişim kurallarıyla süzülür." />}
    {links?.nextCursor && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
      const data = await api<RelationPage>(`${path}/relations?after=${links.nextCursor}`);
      setLinks({ relations: [...links.relations, ...data.relations.filter((link) => !links.relations.some((item) => item.id === link.id))], nextCursor: data.nextCursor });
    })}>Daha fazla ilişki</button>}
    <button type="button" className="text-button" disabled={busy} onClick={() => void run(async () => { setLinks(await load()); setCandidates(null); setSelected(""); await onChanged(); })}>İlişkileri yenile</button>
  </div>;
}
