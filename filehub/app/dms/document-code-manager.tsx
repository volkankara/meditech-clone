"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { errorMessage, useModalFocus, type ApiClient } from "../portal-ui";
import { postJson, type CodeConfiguration, type CodeSegment, type DocumentCodeDefinition, type DocumentTypeDefinition } from "./shared";

const initial: CodeConfiguration = { segments: [{ kind: "LITERAL", value: "DOC" }, { kind: "SEQUENCE", width: 3 }], separator: "-", manualPolicy: "ALLOW", requireManualReason: false, startAt: 1 };
const kinds = { LITERAL: "Sabit metin", TYPE: "Belge türü", DEPARTMENT: "Departman", YEAR: "UTC yıl", SEQUENCE: "Sıra" };
function MappingEditor({ values, index, onChange }: { values: Record<string, string>; index: number; onChange: (values: Record<string, string>) => void }) {
  const [rows, setRows] = useState(() => Object.entries(values).map(([label, code]) => ({ label, code })));
  const update = (next: typeof rows) => {
    setRows(next);
    onChange(new Set(next.map((row) => row.label)).size !== next.length ? { invalid: "" } : Object.fromEntries(next.map((row) => [row.label, row.code])));
  };
  return <div><p>Etiket ve kod eşleştirmeleri</p>{rows.map((row, position) => <div className="dms-form-grid" key={position}>
    <label>Etiket<input className="dms-input" aria-label={`Segment ${index + 1} eşleştirme ${position + 1} etiketi`} required maxLength={80} value={row.label} onChange={(event) => update(rows.map((item, offset) => offset === position ? { ...item, label: event.target.value } : item))} /></label>
    <label>Kod<input className="dms-input" aria-label={`Segment ${index + 1} eşleştirme ${position + 1} kodu`} required pattern="[A-Z0-9_]{1,24}" value={row.code} onChange={(event) => update(rows.map((item, offset) => offset === position ? { ...item, code: event.target.value } : item))} /></label>
    <button type="button" className="text-button" onClick={() => update(rows.filter((_, offset) => offset !== position))}>Eşleştirme {position + 1} kaldır</button>
  </div>)}<button type="button" className="secondary-button" disabled={rows.length >= 100} onClick={() => update([...rows, { label: "", code: "" }])}>Segment {index + 1} eşleştirme ekle</button><p className="dms-muted">Etiketler benzersiz olmalı. Kodda büyük ASCII harf, sayı ve alt çizgi kullanın.</p></div>;
}
export function DocumentCodeManager({ api, types, onClose, onChanged }: { api: ApiClient; types: DocumentTypeDefinition[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const dialog = useModalFocus<HTMLFormElement>(onClose);
  const [catalogue, setCatalogue] = useState<DocumentCodeDefinition[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [configuration, setConfiguration] = useState<CodeConfiguration>(initial);
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    api<DocumentCodeDefinition[]>("/api/admin/dms/document-codes").then((rows) => { if (live) setCatalogue(rows); }).catch((error) => { if (live) setMessage(errorMessage(error)); });
    return () => { live = false; };
  }, [api]);
  const definition = catalogue.find((item) => item.id === selected);
  const choose = (id: string) => {
    const item = catalogue.find((row) => row.id === id);
    setSelected(id); setName(item?.name ?? ""); setTypeId(item?.typeId ?? ""); setConfiguration(item?.schema.configuration ?? initial); setActive(item?.active ?? true); setMessage("");
  };
  const setSegment = (index: number, segment: CodeSegment) => setConfiguration((previous) => ({ ...previous, segments: previous.segments.map((old, position) => position === index ? segment : old) }));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const result = await postJson<DocumentCodeDefinition>(api, `/api/admin/dms/document-codes${selected ? `/${selected}` : ""}`, selected ? { revision: definition!.currentVersion, configuration, active } : { name, typeId, configuration });
      setCatalogue((previous) => [...previous.filter((item) => item.id !== result.id), result]);
      setSelected(result.id); setName(result.name); setTypeId(result.typeId ?? ""); setConfiguration(result.schema.configuration);
      await onChanged();
      setMessage(`Kod şeması sürüm ${result.currentVersion} kaydedildi. Mevcut numaralar ve ortak biçimin sayacı korundu.`);
    } catch (error) { setMessage(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation"><form ref={dialog} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Belge kodlarını yönet" onSubmit={(event) => void save(event)}>
    <div className="modal-head"><div><h2>Belge kodlarını yönet</h2><p>Kod bir kez verilir. Şema değişikliği eski belgeyi yeniden numaralandırmaz; verilen numara başka belgede tekrar kullanılamaz.</p></div><button type="button" className="icon-button" aria-label="Pencereyi kapat" disabled={busy} onClick={onClose}><X size={19} /></button></div>
    <div className="modal-body"><div className="dms-form-grid">
      <label className="span-two">Yönetilecek kod şeması<select className="dms-select" value={selected} disabled={busy} onChange={(event) => choose(event.target.value)}><option value="">Tür için yeni kod şeması</option>{catalogue.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.type?.name ?? "Varsayılan"} · v{item.currentVersion}{item.active ? "" : " · Kapalı"}</option>)}</select></label>
      <label>Şema adı<input className="dms-input" required maxLength={100} value={name} disabled={busy || Boolean(selected)} onChange={(event) => setName(event.target.value)} /></label>
      <label>Şemanın belge türü<select className="dms-select" required={!selected} value={typeId} disabled={busy || Boolean(selected)} onChange={(event) => setTypeId(event.target.value)}><option value="">{selected && !definition?.typeId ? "Kurumsal varsayılan" : "Tür seçin"}</option>{types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></label>
      <label>Ayırıcı<select className="dms-select" value={configuration.separator} disabled={busy} onChange={(event) => setConfiguration((previous) => ({ ...previous, separator: event.target.value as CodeConfiguration["separator"] }))}>{["-", "/", "."].map((separator) => <option key={separator}>{separator}</option>)}</select></label>
      <label>İlk / en az sıra<input className="dms-input" type="number" min={1} max={999999999999} required value={configuration.startAt} disabled={busy} onChange={(event) => setConfiguration((previous) => ({ ...previous, startAt: Number(event.target.value) }))} /><small>Eski numara bloklarını atlamak için yükseltilebilir; mevcut sayaç düşürülmez.</small></label>
      <label>Manuel numara politikası<select className="dms-select" value={configuration.manualPolicy} disabled={busy} onChange={(event) => setConfiguration((previous) => ({ ...previous, manualPolicy: event.target.value as CodeConfiguration["manualPolicy"] }))}><option value="ALLOW">Belgeyi düzenlemeye yetkili kullanıcı</option><option value="ADMIN_ONLY">Yalnız yetkili sistem yöneticisi</option><option value="DISALLOW">Manuel numara yasak</option></select></label>
      <label className="dms-checkbox-row"><input type="checkbox" checked={configuration.requireManualReason} disabled={busy} onChange={(event) => setConfiguration((previous) => ({ ...previous, requireManualReason: event.target.checked }))} />Manuel numara için gerekçe zorunlu</label>
      <label className="dms-checkbox-row"><input type="checkbox" checked={active} disabled={busy || (Boolean(selected) && !definition?.typeId)} onChange={(event) => setActive(event.target.checked)} />Yeni belgelerde kullan (kapalıysa varsayılan şema)</label>
    </div>
    {configuration.segments.map((segment, index) => <fieldset className="dms-version-card" key={index} disabled={busy}><legend>Segment {index + 1}</legend>
      <label>Segment türü<select className="dms-select" aria-label={`Segment ${index + 1} türü`} value={segment.kind} onChange={(event) => {
        const kind = event.target.value as CodeSegment["kind"];
        setSegment(index, kind === "LITERAL" ? { kind, value: "DOC" } : kind === "SEQUENCE" ? { kind, width: 3 } : kind === "TYPE" ? { kind, values: Object.fromEntries(types.map((type, position) => [type.name, `T${position + 1}`])) } : kind === "DEPARTMENT" ? { kind, values: { "Satın Alma": "SAT" } } : { kind });
      }}>{Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
      {segment.kind === "LITERAL" && <label>Sabit kod<input className="dms-input" aria-label={`Segment ${index + 1} sabit kodu`} required pattern="[A-Z0-9_]{1,24}" value={segment.value} onChange={(event) => setSegment(index, { ...segment, value: event.target.value })} /></label>}
      {segment.kind === "SEQUENCE" && <label>En az sıra basamağı<input className="dms-input" aria-label={`Segment ${index + 1} sıra basamağı`} type="number" min={1} max={12} required value={segment.width} onChange={(event) => setSegment(index, { ...segment, width: Number(event.target.value) })} /><small>Başına sıfır ekler; sayaç bu genişliği geçince sıfırlanmaz.</small></label>}
      {(segment.kind === "TYPE" || segment.kind === "DEPARTMENT") && <MappingEditor key={`${selected}:${definition?.schema.id}:${segment.kind}:${index}`} values={segment.values} index={index} onChange={(values) => setSegment(index, { ...segment, values })} />}
      <div className="dms-inline-actions start"><button type="button" className="text-button" disabled={index === 0} onClick={() => setConfiguration((previous) => { const segments = [...previous.segments]; [segments[index - 1], segments[index]] = [segments[index], segments[index - 1]]; return { ...previous, segments }; })}>Segment {index + 1} yukarı</button><button type="button" className="text-button" onClick={() => setConfiguration((previous) => ({ ...previous, segments: previous.segments.filter((_, position) => position !== index) }))}>Segment {index + 1} kaldır</button></div>
    </fieldset>)}
    <button type="button" className="secondary-button" disabled={busy || configuration.segments.length >= 8} onClick={() => setConfiguration((previous) => ({ ...previous, segments: [...previous.segments, { kind: "LITERAL", value: "DOC" }] }))}>Segment ekle</button>
    <p className="dms-muted">Tam bir sıra segmenti gerekir. Sıra aynı kod biçimi için ortaktır; yıl/tür/departman kodu değişirse ayrı biçim oluşur. Numara boş bırakıldığında sunucuda atomik üretilir. Eski kayıtlar ve verilmiş numaralar saklanır.</p>
    {message && <div className="dms-notice" role="status">{message}</div>}
    </div><div className="dms-inline-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Kapat</button><button type="submit" className="primary-button" disabled={busy}>Kod şemasını kaydet</button></div>
  </form></div>;
}
