"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { errorMessage, focusFormError, useModalFocus, type ApiClient } from "../portal-ui";
import { commonFieldLabels } from "../../server/dms/form-rules";
import { emptyMetadata, MetadataFields, postJson, type DmsSettings, type DocumentList, type DocumentMetadata, type DocumentTypeDefinition, type SpaceOption } from "./shared";
import { UploadDocumentModal } from "./documents-view";

type Template = { id: string; name: string; active: boolean; currentVersion: number; type: string; usable: boolean;
  version: { id: string; version: number; typeSchemaId: string; sourceVersionId: string; documentId: string; filename: string; bindings: Record<string, string> } };
type Source = { sourceVersionId: string; placeholders: string[] };
type Preview = { text: string; filename: string; content: string };
const bindingFields = (type?: DocumentTypeDefinition) => [
  { key: "title", label: "Belge başlığı" }, { key: "number", label: "Kurum içi kayıt numarası" },
  ...Object.entries(commonFieldLabels).map(([key, label]) => ({ key, label })),
  ...Object.entries({ name: "ERP firma unvanı", taxNumber: "ERP vergi numarası", taxOffice: "ERP vergi dairesi", address: "ERP adresi", phone: "ERP telefon", email: "ERP e-posta" }).map(([key, label]) => ({ key: `companySnapshot.${key}`, label })),
  ...(type?.schema.fields ?? []).map((field) => ({ key: `dynamic.${field.key}`, label: field.label })),
];
function downloadPreview(preview: Preview) {
  const bytes = Uint8Array.from(atob(preview.content), (character) => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
  const link = document.createElement("a"); link.href = url; link.download = `ONIZLEME_${preview.filename}`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DocumentTemplateManager({ api, settings, spaces, onClose }: { api: ApiClient; settings: DmsSettings; spaces: SpaceOption[]; onClose: () => void }) {
  const [templates, setTemplates] = useState<Template[]>([]), [documents, setDocuments] = useState<DocumentList["documents"]>([]);
  const [selected, setSelected] = useState(""), [name, setName] = useState(""), [typeName, setTypeName] = useState(settings.documentTypes[0] ?? "");
  const [sourceId, setSourceId] = useState(""), [source, setSource] = useState<Source | null>(null), [bindings, setBindings] = useState<Record<string, string>>({});
  const [query, setQuery] = useState(""), [search, setSearch] = useState(""), [active, setActive] = useState(true), [uploadOpen, setUploadOpen] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const lock = useRef(false), loadId = useRef(0);
  const dialog = useModalFocus<HTMLFormElement>(() => { if (!busy && !uploadOpen) onClose(); });
  const type = settings.typeDefinitions?.find((item) => item.name === typeName);
  const fields = bindingFields(type);
  const refresh = async () => setTemplates(await api<Template[]>("/api/admin/dms/templates"));
  useEffect(() => { let live = true; api<Template[]>("/api/admin/dms/templates").then((items) => { if (live) setTemplates(items); }).catch((error) => { if (live) setMessage(errorMessage(error)); }); return () => { live = false; }; }, [api]);
  useEffect(() => {
    let live = true;
    api<DocumentList>(`/api/dms/documents?q=${encodeURIComponent(search)}`).then((result) => { if (live) setDocuments(result.documents.filter((item) => item.currentVersion?.mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document")); }).catch((error) => { if (live) setMessage(errorMessage(error)); });
    return () => { live = false; };
  }, [api, search, uploadOpen]);
  const loadSource = async (documentId: string, versionId?: string, savedBindings?: Record<string, string>) => {
    const run = ++loadId.current;
    setSourceId(documentId); setSource(null); setMessage("");
    if (!documentId) return;
    try {
      const result = await api<Source>(`/api/admin/dms/template-sources/${documentId}${versionId ? `?version=${versionId}` : ""}`);
      if (run !== loadId.current) return;
      setSource(result);
      const available = bindingFields(settings.typeDefinitions?.find((item) => item.name === typeName));
      setBindings(savedBindings ?? Object.fromEntries(result.placeholders.map((key) => [key, available.find((field) => field.key === key || field.key === `dynamic.${key}`)?.key ?? ({ firma: "company", numara: "number", tarih: "documentDate", baslik: "title", aciklama: "notes" } as Record<string, string>)[key] ?? ""])));
    } catch (error) { if (run === loadId.current) setMessage(errorMessage(error)); }
  };
  const choose = (id: string) => {
    const item = templates.find((entry) => entry.id === id);
    setSelected(id); setName(item?.name ?? ""); setTypeName(item?.type ?? settings.documentTypes[0]); setActive(item?.active ?? true); setBindings({}); setSource(null); setSourceId("");
    if (item) void loadSource(item.version.documentId, item.version.sourceVersionId, item.version.bindings);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (!source || !type || lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      await postJson(api, `/api/admin/dms/templates${selected ? `/${selected}` : ""}`, { name, sourceVersionId: source.sourceVersionId, typeSchemaId: type.schema.id, bindings, active, ...(selected ? { revision: templates.find((item) => item.id === selected)!.currentVersion } : {}) });
      await refresh(); setMessage("Şablon kaydedildi. Önceki şablon sürümleri ve üretilmiş belgeler korundu.");
      if (!selected) { setName(""); setSource(null); setSourceId(""); setBindings({}); }
    } catch (error) { if (dialog.current) focusFormError(error, dialog.current); setMessage(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <><div hidden={uploadOpen}><div className="modal-backdrop" role="presentation"><form ref={dialog} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Belge şablonlarını yönet" onSubmit={(event) => void save(event)}>
    <div className="modal-head"><div><h2>Belge şablonlarını yönet</h2><p>Word dosyanıza {"{{firma}}"} gibi alanlar ekleyin; sonra bu alanları belge bilgileriyle eşleştirin. Dosyanın düzeni korunur.</p></div><button type="button" className="icon-button" aria-label="Pencereyi kapat" disabled={busy} onClick={onClose}><X size={19} /></button></div>
    <div className="modal-body">
      <label>Yönetilecek şablon<select className="dms-select" value={selected} disabled={busy} onChange={(event) => choose(event.target.value)}><option value="">Yeni şablon</option>{templates.map((item) => <option key={item.id} value={item.id}>{item.name} · v{item.currentVersion}{item.active ? "" : " · Kapalı"}{item.usable ? "" : " · Kontrol gerekli"}</option>)}</select></label>
      <label>Şablon adı<input className="dms-input" required maxLength={120} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
      <label>Şablonun belge türü<select className="dms-select" value={typeName} disabled={busy} onChange={(event) => { setTypeName(event.target.value); setBindings({}); }}>{settings.documentTypes.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
      <div className="dms-inline-actions"><label>Şablon dosyası ara<input className="dms-input" value={query} onChange={(event) => setQuery(event.target.value)} /></label><button type="button" className="secondary-button" onClick={() => setSearch(query)}>Dosyaları ara</button><button type="button" className="secondary-button" disabled={busy || !spaces.length} onClick={() => setUploadOpen(true)}>DOCX şablonu yükle</button></div>
      <label>Kaynak Word belgesi<select className="dms-select" value={sourceId} disabled={busy} onChange={(event) => void loadSource(event.target.value)}><option value="">Dosya seçin</option>{sourceId && !documents.some((item) => item.id === sourceId) && <option value={sourceId}>Seçili kaynak belge</option>}{documents.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.space.name}</option>)}</select></label>
      <p className="dms-muted">İlk 30 sonuç içindeki Word dosyaları gösterilir. Daha eski dosyaları başlık veya numarayla arayın. Şablonun kullanılacağı çalışanlara kaynak ortak alanda görüntüleme ve indirme yetkisi verin.</p>
      {source && <fieldset className="dms-version-card" disabled={busy}><legend>Şablon alanları</legend>{source.placeholders.length ? source.placeholders.map((key) => <label key={key}>{`{{${key}}}`}<select className="dms-select" required aria-label={`${key} alan eşleştirmesi`} value={bindings[key] ?? ""} onChange={(event) => setBindings({ ...bindings, [key]: event.target.value })}><option value="">Belge alanı seçin</option>{fields.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}</select></label>) : <p>Bu dosyada değişken yok; belge aynı içerikle oluşturulacak.</p>}</fieldset>}
      <label className="dms-checkbox-row"><input type="checkbox" checked={active} disabled={busy} onChange={(event) => setActive(event.target.checked)} /> Yeni belgelerde kullanılabilir</label>
      {selected && <button type="button" className="secondary-button" disabled={busy} onClick={() => { if (lock.current) return; lock.current = true; setBusy(true); void postJson(api, `/api/admin/dms/templates/${selected}/state`, { revision: templates.find((item) => item.id === selected)!.currentVersion, active: !templates.find((item) => item.id === selected)!.active }).then(async () => { await refresh(); setMessage("Şablonun kullanım durumu güncellendi."); }).catch((error) => setMessage(errorMessage(error))).finally(() => { lock.current = false; setBusy(false); }); }}>{templates.find((item) => item.id === selected)?.active ? "Şablonu kullanıma kapat" : "Şablonu kullanıma aç"}</button>}
      {message && <div className="dms-notice" role="status">{message}</div>}
    </div><div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Kapat</button><button type="submit" className="primary-button" disabled={busy || !source || !type}>Şablonu kaydet</button></div>
  </form></div></div>{uploadOpen && <UploadDocumentModal api={api} spaces={spaces} defaultSpaceId={spaces[0]?.id ?? ""} settings={settings} fileAccept=".docx" onClose={() => setUploadOpen(false)} onSubmit={async (input) => {
    if (!input.file.name.toLowerCase().endsWith(".docx")) throw new Error("Şablon için DOCX dosyası seçin.");
    const form = new FormData(); form.set("spaceId", input.spaceId); form.set("metadata", JSON.stringify(input.metadata)); form.set("uploadId", input.uploadId); form.set("file", input.file);
    const result = await api<{ id: string; versionId: string }>("/api/dms/documents", { method: "POST", body: form });
    setUploadOpen(false); await loadSource(result.id, result.versionId);
  }} />}</>;
}

export function CreateFromTemplateModal({ api, settings, spaces, defaultSpaceId, onClose, onCreated }: { api: ApiClient; settings: DmsSettings; spaces: SpaceOption[]; defaultSpaceId?: string; onClose: () => void; onCreated: (id: string, versionId: string) => Promise<void> }) {
  const [templates, setTemplates] = useState<Template[]>([]), [selected, setSelected] = useState("");
  const [spaceId, setSpaceId] = useState(spaces.find((space) => space.id === defaultSpaceId)?.id ?? spaces[0]?.id ?? "");
  const [metadata, setMetadata] = useState<DocumentMetadata>({ ...emptyMetadata }), [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""); const lock = useRef(false), requestId = useRef(crypto.randomUUID());
  const dialog = useModalFocus<HTMLFormElement>(() => { if (!busy) onClose(); });
  const template = templates.find((item) => item.id === selected);
  useEffect(() => { let live = true; api<Template[]>("/api/dms/templates").then((items) => { if (live) setTemplates(items); }).catch((error) => { if (live) setMessage(errorMessage(error)); }); return () => { live = false; }; }, [api]);
  const invalidate = () => { setPreview(null); requestId.current = crypto.randomUUID(); };
  const perform = async (action: "preview" | "generate") => {
    if (!template || lock.current || !dialog.current?.reportValidity() || (action === "generate" && !preview)) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const body = { templateVersionId: template.version.id, requestId: requestId.current, spaceId, metadata };
      if (action === "preview") setPreview(await postJson<Preview>(api, `/api/dms/templates/${template.id}/preview`, body));
      else { const result = await postJson<{ id: string; versionId: string }>(api, `/api/dms/templates/${template.id}/generate`, body); await onCreated(result.id, result.versionId); }
    } catch (error) { focusFormError(error, dialog.current); setMessage(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation"><form ref={dialog} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Şablondan belge oluştur" onSubmit={(event) => { event.preventDefault(); void perform("generate"); }}>
    <div className="modal-head"><div><h2>Şablondan belge oluştur</h2><p>Şablonu seçin, bilgileri doldurun ve önizlemeyi kontrol edin. Kayıt numarası oluşturma sırasında verilir.</p></div><button type="button" className="icon-button" aria-label="Pencereyi kapat" disabled={busy} onClick={onClose}><X size={19} /></button></div>
    <div className="modal-body">
      <label>Hedef ortak alan<select className="dms-select" required value={spaceId} disabled={busy} onChange={(event) => { setSpaceId(event.target.value); invalidate(); }}>{spaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}</select></label>
      <label>Belge şablonu<select className="dms-select" required value={selected} disabled={busy} onChange={(event) => { const item = templates.find((entry) => entry.id === event.target.value); setSelected(event.target.value); setMetadata({ ...emptyMetadata, type: item?.type ?? "Diğer", typeSchemaId: item?.version.typeSchemaId }); invalidate(); }}><option value="">Şablon seçin</option>{templates.map((item) => <option key={item.id} value={item.id} disabled={!item.usable}>{item.name} · {item.type} · v{item.currentVersion}{item.usable ? "" : " · Yönetici güncellemesi gerekli"}</option>)}</select></label>
      {!templates.length && <p role="status">Kullanabileceğiniz şablon bulunamadı. Şablon tanımlanması ve kaynak belgeye erişim yetkisi gerekir.</p>}
      {template && <><p>Belge türü: <strong>{template.type}</strong></p><MetadataFields api={api} data={metadata} onChange={(next) => { setMetadata(next); invalidate(); }} types={[template.type]} definitions={settings.typeDefinitions?.filter((item) => item.name === template.type)} codeDefinitions={settings.codeDefinitions} systemAdmin={settings.canManageDocumentTypes} disabled={busy} /></>}
      {preview && <div className="dms-version-card"><h3>İçerik önizlemesi</h3><p>Sayfa düzenini Word önizlemesinde kontrol edebilirsiniz. Önizleme kayıt numarası tüketmez.</p><pre className="dms-template-preview">{preview.text}</pre><button type="button" className="secondary-button" onClick={() => downloadPreview(preview)}>Word önizlemesini indir</button></div>}
      {message && <div className="dms-notice error" role="alert">{message}</div>}
    </div><div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Vazgeç</button><button type="button" className="secondary-button" disabled={busy || !template} onClick={() => void perform("preview")}>Önizle</button><button type="submit" className="primary-button" disabled={busy || !preview}>Belgeyi oluştur</button></div>
  </form></div>;
}
