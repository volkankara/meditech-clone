"use client";
import { useEffect, useState } from "react";
import { errorMessage, type ApiClient } from "../portal-ui";
import { postJson } from "./shared";

export type SavedDocumentView = { id: string; name: string; spaceId: string | null; revision: number; filters: Record<string, unknown>; canManage: boolean };
type Catalogue = { views: SavedDocumentView[]; sharedSpaces: Array<{ id: string; name: string; canManage: boolean }> };
export function DocumentViews({ api, filters, active, onSelect, spaceId }: { api: ApiClient; filters: Record<string, string>; active: SavedDocumentView | null; onSelect: (view: SavedDocumentView | null) => void; spaceId?: string }) {
  const [catalogue, setCatalogue] = useState<Catalogue>({ views: [], sharedSpaces: [] }); const [tick, setTick] = useState(0);
  const [name, setName] = useState(""); const [share, setShare] = useState(""); const [editing, setEditing] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { let ignore = false; api<Catalogue>("/api/dms/views").then((data) => { if (!ignore) setCatalogue(data); }).catch((failure) => { if (!ignore) setError(errorMessage(failure, "Sanal klasörler alınamadı.")); }); return () => { ignore = true; }; }, [api, tick]);
  const run = async (operation: () => Promise<void>) => { setBusy(true); setError(""); try { await operation(); setTick((value) => value + 1); } catch (failure) { setError(errorMessage(failure, "Sanal klasör kaydedilemedi.")); } finally { setBusy(false); } };
  return <div className="dms-saved-views">
    <div className="dms-inline-actions start"><label>Sanal klasör<select className="dms-select" value={active?.id ?? ""} onChange={(event) => { setEditing(false); onSelect(catalogue.views.find((view) => view.id === event.target.value) ?? null); }}><option value="">Tüm belgeler / mevcut filtreler</option>{catalogue.views.filter((view) => !spaceId || !view.filters.space || view.filters.space === spaceId).map((view) => <option key={view.id} value={view.id}>{view.name} · {view.spaceId ? "Departman ortak" : "Kişisel"}</option>)}</select></label>
      {!active && <button className="secondary-button" type="button" onClick={() => { setEditing(true); setName(""); }}>Bu filtreleri sanal klasör olarak kaydet</button>}
      {active?.canManage && <><button className="secondary-button" type="button" disabled={busy} onClick={() => { setName(active.name); setEditing(true); }}>Sanal klasörü yeniden adlandır</button><button className="secondary-button" type="button" disabled={busy} onClick={() => void run(async () => { await postJson(api, `/api/dms/views/${active.id}/delete`, { revision: active.revision }); onSelect(null); })}>Sanal klasörü kaldır</button></>}
    </div>
    {active && <p role="status">{active.name} · Sonuçlar güncel belge yetkilerinize göre hesaplanır. Yeni uygun belgeler otomatik görünür.</p>}
    {editing && <form className="dms-form-grid" onSubmit={(event) => { event.preventDefault(); void run(async () => {
      if (active) { await postJson(api, `/api/dms/views/${active.id}/update`, { name, revision: active.revision, filters: active.filters }); onSelect({ ...active, name, revision: active.revision + 1 }); }
      else { const row = await postJson<SavedDocumentView>(api, "/api/dms/views", { name, spaceId: share || null, filters }); onSelect({ ...row, canManage: true }); }
      setEditing(false);
    }); }}>
      <label>Sanal klasör adı<input className="dms-input" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} placeholder="Örn. Teknik Ofis / 2026 / Şubat" disabled={busy} /></label>
      {!active && <label>Görünürlük<select className="dms-select" value={share} onChange={(event) => setShare(event.target.value)} disabled={busy}><option value="">Kişisel</option>{catalogue.sharedSpaces.filter((space) => space.canManage && (!spaceId || space.id === spaceId)).map((space) => <option value={space.id} key={space.id}>{space.name} · departman ortak</option>)}</select></label>}
      <p className="span-two">Mevcut arama ve uygulanmış tarih/tür/üstveri filtreleri saklanır. Dosyalar taşınmaz veya kopyalanmaz.</p>
      <div className="dms-inline-actions"><button className="primary-button" type="submit" disabled={busy}>Sanal klasörü kaydet</button><button className="secondary-button" type="button" disabled={busy} onClick={() => setEditing(false)}>Vazgeç</button></div>
    </form>}
    {error && <p className="dms-notice error" role="alert">{error}</p>}
  </div>;
}
