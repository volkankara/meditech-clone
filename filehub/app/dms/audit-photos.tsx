"use client";
import { useState, type FormEvent } from "react";
import type { ApiClient } from "../portal-ui";
import { documentFileUrl, emptyMetadata } from "./shared";
import { useQualityChange } from "./quality-hooks";

export type FindingPhoto = { documentId: string; versionId: string; filename: string; sequence: number };
export type ProcessPhoto = (documentId: string, versionId: string, file: File) => Promise<unknown>;

export function FindingPhotos({ api, finding, processFile, refresh }: {
  api: ApiClient; finding: { id: string; number: number; spaceId: string; photos: FindingPhoto[]; canAddPhoto: boolean };
  processFile: ProcessPhoto; refresh: () => void;
}) {
  const [upload, setUpload] = useState<{ file: File; id: string } | null>(null);
  const [message, setMessage] = useState("");
  const { busy, error, run } = useQualityChange(refresh);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!upload) return;
    const form = event.currentTarget;
    const body = new FormData();
    body.set("spaceId", finding.spaceId);
    body.set("uploadId", upload.id);
    body.set("auditFindingId", finding.id);
    body.set("metadata", JSON.stringify({ ...emptyMetadata, title: "Bulgu-" + finding.number + " · " + upload.file.name.slice(0, 200) }));
    body.set("file", upload.file);
    setMessage("");
    await run(async () => {
      const record = await api<{ id: string; versionId: string; replayed: boolean }>("/api/dms/documents", { method: "POST", body });
      form.reset();
      setUpload(null);
      setMessage("Kanıt fotoğrafı bulguya eklendi.");
      if (!record.replayed) {
        try { await processFile(record.id, record.versionId, upload.file); }
        catch { setMessage("Fotoğraf bulguya eklendi. Metin işleme Belge Merkezi’nden yeniden başlatılabilir."); }
      }
    });
  }
  if (!finding.canAddPhoto && !finding.photos.length) return null;
  return <div className="quality-panel"><h3>Kanıt fotoğrafları</h3>
    {finding.photos.length > 0 && <ul>{finding.photos.map(photo => <li key={photo.versionId}>
      <a className="text-button" href={documentFileUrl(photo.documentId, photo.versionId, true)} target="_blank" rel="noreferrer">
        {photo.filename} · Sürüm {photo.sequence}
      </a></li>)}</ul>}
    {finding.canAddPhoto && <form className="dms-form-grid" onSubmit={save}>
      <label>Kanıt fotoğrafı<input className="dms-input" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" required disabled={busy}
        onChange={event => { const file = event.target.files?.[0]; setUpload(file ? { file, id: crypto.randomUUID() } : null); setMessage(""); }} /></label>
      <button className="secondary-button" disabled={!upload || busy}>Fotoğrafı bulguya ekle</button>
    </form>}
    {error && <p role="alert" className="dms-notice error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </div>;
}
