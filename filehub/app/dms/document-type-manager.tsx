"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { commonFieldLabels, commonFieldRule, type FormRules, type CommonField } from "../../server/dms/form-rules";
import { X } from "lucide-react";
import { errorMessage, useModalFocus, type ApiClient } from "../portal-ui";
import { postJson, type DocumentTypeDefinition, type FieldDefinition } from "./shared";

const kindLabels = { TEXT: "Kısa metin", LONG_TEXT: "Uzun metin", NUMBER: "Sayı", DATE: "Tarih", BOOLEAN: "Evet / hayır", SELECT: "Tek seçim", MULTI_SELECT: "Çoklu seçim" };

export function DocumentTypeManager({ api, onClose, onChanged }: { api: ApiClient; onClose: () => void; onChanged: () => Promise<void> }) {
  const dialog = useModalFocus<HTMLFormElement>(onClose);
  const [catalogue, setCatalogue] = useState<DocumentTypeDefinition[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [formRules, setFormRules] = useState<FormRules>({});
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    api<DocumentTypeDefinition[]>("/api/admin/dms/document-types").then((rows) => { if (live) setCatalogue(rows); }).catch((error) => { if (live) setMessage(errorMessage(error)); });
    return () => { live = false; };
  }, [api]);
  const choose = (id: string) => {
    const definition = catalogue.find((type) => type.id === id);
    setFormRules(definition?.schema.formRules ?? {});
    setSelected(id); setName(definition?.name ?? ""); setFields(definition?.schema.fields ?? []); setActive(definition?.active ?? true); setMessage("");
  };
  const editField = (index: number, patch: Partial<FieldDefinition>) => setFields((previous) => previous.map((field, position) => position === index ? { ...field, ...patch } : field));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const definition = catalogue.find((type) => type.id === selected);
      const result = await postJson<DocumentTypeDefinition>(api, `/api/admin/dms/document-types${selected ? `/${selected}` : ""}`, selected ? { revision: definition!.currentVersion, fields, formRules, active } : { name, fields, formRules, active });
      setCatalogue((previous) => [...previous.filter((type) => type.id !== result.id), result].sort((a, b) => a.name.localeCompare(b.name, "tr")));
      setSelected(result.id); setName(result.name); setFields(result.schema.fields); setFormRules(result.schema.formRules ?? {});
      await onChanged();
      setMessage(`Belge türü kaydedildi · Şema sürüm ${result.currentVersion}. Önceki belge şemaları korundu.`);
    } catch (error) { setMessage(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation"><form ref={dialog} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Belge türlerini yönet" onSubmit={(event) => void save(event)}>
    <div className="modal-head"><div><h2>Belge türlerini yönet</h2><p>Her kayıt yeni ve değiştirilemez alan şeması oluşturur. Mevcut belgeler kendi şemalarında kalır; tür adı sabittir.</p></div><button type="button" className="icon-button" aria-label="Pencereyi kapat" disabled={busy} onClick={onClose}><X size={19} /></button></div>
    <div className="modal-body">
      <label>Yönetilecek tür<select className="dms-select" value={selected} disabled={busy} onChange={(event) => choose(event.target.value)}><option value="">Yeni tür oluştur</option>{catalogue.map((type) => <option key={type.id} value={type.id}>{type.name} · v{type.currentVersion}{type.active ? "" : " · Kapalı"}</option>)}</select></label>
      <label>Tür adı<input className="dms-input" name="typeName" required maxLength={80} value={name} disabled={busy || Boolean(selected)} onChange={(event) => setName(event.target.value)} /></label>
      <label className="dms-checkbox-row"><input type="checkbox" checked={active} disabled={busy || name === "Diğer"} onChange={(event) => setActive(event.target.checked)} />Yeni belgelerde kullanılabilir</label>
      <fieldset className="dms-version-card" disabled={busy}><legend>Ortak alanların görünürlüğü</legend>
      <div className="dms-form-grid">{(Object.keys(commonFieldLabels) as CommonField[]).map((key) => {
        const rule = commonFieldRule(formRules, key);
        return <fieldset key={key}><legend>{commonFieldLabels[key]}</legend>
          <label className="dms-checkbox-row"><input type="checkbox" aria-label={`${commonFieldLabels[key]} göster`} checked={rule.visible} onChange={(event) => setFormRules({ ...formRules, [key]: { visible: event.target.checked, required: event.target.checked && rule.required } })} /> Göster</label>
          <label className="dms-checkbox-row"><input type="checkbox" aria-label={`${commonFieldLabels[key]} zorunlu`} disabled={!rule.visible || name === "Diğer"} checked={rule.required} onChange={(event) => setFormRules({ ...formRules, [key]: { ...rule, required: event.target.checked } })} /> Zorunlu</label>
        </fieldset>;
      })}</div><p>Gizlenen alanların eski değerleri korunur. Başlık, tür, kayıt numarası ve gizlilik her zaman gösterilir.</p></fieldset>
      {fields.map((field, index) => <fieldset className="dms-version-card" key={index} disabled={busy}><legend>Alan {index + 1}</legend><div className="dms-form-grid">
        <label>Alan anahtarı<input className="dms-input" aria-label={`Alan ${index + 1} anahtarı`} required pattern="[a-z][a-z0-9_]{0,59}" value={field.key} onChange={(event) => editField(index, { key: event.target.value })} /><small>Küçük ASCII harf, sayı ve alt çizgi; bir şema içinde benzersiz.</small></label>
        <label>Alan etiketi<input className="dms-input" aria-label={`Alan ${index + 1} etiketi`} required maxLength={120} value={field.label} onChange={(event) => editField(index, { label: event.target.value })} /></label>
        <label>Alan türü<select className="dms-select" aria-label={`Alan ${index + 1} türü`} value={field.kind} onChange={(event) => { const kind = event.target.value as FieldDefinition["kind"]; editField(index, { kind, options: kind === "SELECT" || kind === "MULTI_SELECT" ? (field.options.length ? field.options : ["Seçenek 1"]) : [] }); }}>{Object.entries(kindLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
        {(field.kind === "TEXT" || field.kind === "LONG_TEXT") && <label>En fazla karakter<input className="dms-input" type="number" min={1} max={4000} value={field.maxLength} required onChange={(event) => editField(index, { maxLength: Number(event.target.value) })} /></label>}
        {field.kind === "NUMBER" && <><label>Alt sınır<input className="dms-input" type="number" step="any" value={field.min ?? ""} onChange={(event) => editField(index, { min: event.target.value === "" ? undefined : Number(event.target.value) })} /></label><label>Üst sınır<input className="dms-input" type="number" step="any" value={field.max ?? ""} onChange={(event) => editField(index, { max: event.target.value === "" ? undefined : Number(event.target.value) })} /></label></>}
        {(field.kind === "SELECT" || field.kind === "MULTI_SELECT") && <label className="span-two">Seçenekler (virgülle ayırın)<input className="dms-input" aria-label={`Alan ${index + 1} seçenekleri`} required value={field.options.join(",")} onChange={(event) => editField(index, { options: event.target.value.split(",").map((option) => option.trim()) })} /></label>}
        <label className="dms-checkbox-row"><input type="checkbox" aria-label={`Alan ${index + 1} zorunlu`} checked={field.required} disabled={name === "Diğer"} onChange={(event) => editField(index, { required: event.target.checked })} />Zorunlu</label>
        <label className="dms-checkbox-row"><input type="checkbox" checked={field.sensitive} onChange={(event) => editField(index, { sensitive: event.target.checked })} />Hassas değerleri denetim izinde gizle</label>
      </div><button type="button" className="text-button" onClick={() => setFields((previous) => previous.filter((_, position) => position !== index))}>Alan {index + 1} kaldır</button></fieldset>)}
      <button type="button" className="secondary-button" disabled={busy || fields.length >= 30} onClick={() => setFields((previous) => [...previous, { key: `alan_${crypto.randomUUID().slice(0, 8)}`, label: "Yeni alan", kind: "TEXT", required: false, sensitive: true, options: [], maxLength: 250 }])}>Alan ekle</button>
      <p className="dms-muted">En fazla 30 alan. Dinamik değerler otomatik içerik aramasına eklenmez; aynı belge erişim politikasıyla korunur.</p>
      {message && <div className="dms-notice" role="status">{message}</div>}
    </div><div className="dms-inline-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Kapat</button><button type="submit" className="primary-button" disabled={busy}>Türü ve şemayı kaydet</button></div>
  </form></div>;
}
