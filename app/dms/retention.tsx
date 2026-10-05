"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { retentionBasisLabels, type RetentionRule } from "../../server/dms/retention";
import { errorMessage, formatDate, useModalFocus, type ApiClient } from "../portal-ui";
import { postJson, type DocumentCore, type DocumentTypeDefinition } from "./shared";

type PolicySchema = { id: string; version: number; rule: RetentionRule };
type Policy = { id: string; name: string; typeId: string; typeName: string; active: boolean; currentVersion: number; schema: PolicySchema };
type Catalogue = { policies: Policy[]; physicalDestructionEnabled: false };
type Assessment = { label: string; dueAt: string | null; physicalDestructionEnabled: false };
type Pin = { schema: (PolicySchema & { policyName: string; typeName: string }) | null; startAt: string | null; assessment: Assessment; canAssign: boolean };
type Report = { total: number; nextCursor: string | null; evaluatedAt: string; physicalDestructionEnabled: false; documents: Array<Assessment & { id: string; title: string; number: string; type: string; policyName: string | null; policyVersion: number | null; startAt: string | null }> };
const destructionNotice = "Fiziksel imha kapalıdır. Politika veya aday raporu belgeyi ve yedeklerini silmez. Onay sayısı yalnız kural tanımıdır; imha onay/yürütme akışı henüz açık değildir.";

export function RetentionPolicyManager({ api, types, onClose }: { api: ApiClient; types: DocumentTypeDefinition[]; onClose: () => void }) {
  const dialog = useModalFocus<HTMLFormElement>(onClose);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [basis, setBasis] = useState<RetentionRule["basis"]>("CREATED");
  const [disposition, setDisposition] = useState<RetentionRule["disposition"]>("REVIEW");
  const [days, setDays] = useState("");
  const [approvals, setApprovals] = useState(2);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    api<Catalogue>("/api/admin/dms/retention-policies").then((data) => { if (live) { setPolicies(data.policies); setLoaded(true); } }).catch((error) => { if (live) setMessage(errorMessage(error)); });
    return () => { live = false; };
  }, [api]);
  const choose = (id: string) => {
    const policy = policies.find((row) => row.id === id);
    setSelected(id); setName(policy?.name ?? ""); setTypeId(policy?.typeId ?? ""); setActive(policy?.active ?? false);
    setBasis(policy?.schema.rule.basis ?? "CREATED"); setDisposition(policy?.schema.rule.disposition ?? "REVIEW"); setDays(policy?.schema.rule.retentionDays?.toString() ?? ""); setApprovals(policy?.schema.rule.requiredApprovals ?? 2); setMessage("");
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (lock.current || !loaded) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const current = policies.find((row) => row.id === selected);
      const rule = { basis, disposition, retentionDays: disposition === "PERMANENT" ? null : Number(days), requiredApprovals: approvals };
      const result = await postJson<Policy>(api, `/api/admin/dms/retention-policies${selected ? `/${selected}` : ""}`, current ? { revision: current.currentVersion, active, rule } : { name, typeId, active, rule });
      setPolicies((previous) => [...previous.filter((row) => row.id !== result.id), result]); setSelected(result.id);
      setMessage(`Politika sürüm ${result.currentVersion} kaydedildi. Mevcut belge bağlantıları değişmedi; fiziksel imha kapalı.`);
    } catch (error) { setMessage(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation"><form ref={dialog} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Saklama politikalarını yönet" onSubmit={(event) => void save(event)}>
    <div className="modal-head"><div><h2>Saklama politikalarını yönet</h2><p>Tür başına bir politika; her değişiklik yeni, değiştirilemez sürümdür. Kurumsal süreleri siz belirleyin.</p></div><button type="button" className="icon-button" aria-label="Pencereyi kapat" disabled={busy} onClick={onClose}><X size={19} /></button></div>
    <div className="modal-body"><p className="dms-notice">{destructionNotice}</p>
      <fieldset className="dms-fieldset" disabled={busy || !loaded}>
        <label>Politika<select className="dms-select" value={selected} onChange={(event) => choose(event.target.value)}><option value="">Yeni politika</option>{policies.map((row) => <option key={row.id} value={row.id}>{row.name} · v{row.currentVersion}{row.active ? "" : " · Kapalı"}</option>)}</select></label>
        <div className="dms-form-grid"><label>Politika adı<input className="dms-input" required minLength={2} maxLength={120} value={name} disabled={Boolean(selected)} onChange={(event) => setName(event.target.value)} /></label>
          <label>Belge türü<select className="dms-select" required value={typeId} disabled={Boolean(selected)} onChange={(event) => setTypeId(event.target.value)}><option value="">Tür seçin</option>{types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></label>
          <label>Süre başlangıcı<select className="dms-select" value={basis} onChange={(event) => setBasis(event.target.value as RetentionRule["basis"])}>{Object.entries(retentionBasisLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Saklama yaklaşımı<select className="dms-select" value={disposition} onChange={(event) => setDisposition(event.target.value as RetentionRule["disposition"])}><option value="REVIEW">Süre sonunda imha incelemesi</option><option value="PERMANENT">Süresiz saklama</option></select></label>
          {disposition === "REVIEW" && <label>Saklama süresi (gün)<input className="dms-input" type="number" required min={1} max={36500} value={days} onChange={(event) => setDays(event.target.value)} /></label>}
          <label>Gerekli farklı onaylayan sayısı<input className="dms-input" type="number" required min={2} max={5} value={approvals} onChange={(event) => setApprovals(Number(event.target.value))} /><small>İmha için kural taslağıdır; bu ekran onay veya silme yürütmez.</small></label>
        </div><label className="dms-checkbox-row"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />Belgelere yeni bağlantı için etkin</label>
      </fieldset>{message && <div className="dms-notice" role="status">{message}</div>}
    </div><div className="dms-inline-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Kapat</button><button type="submit" className="primary-button" disabled={busy || !loaded}>Politikayı kaydet</button></div>
  </form></div>;
}

export function DocumentRetentionPanel({ api, document, onChanged }: { api: ApiClient; document: DocumentCore; onChanged: () => Promise<void> }) {
  const [pin, setPin] = useState<Pin | null>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [schemaId, setSchemaId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    Promise.all([api<Pin>(`/api/dms/documents/${document.id}/retention`), api<Catalogue>("/api/dms/retention-policies")]).then(([data, catalogue]) => {
      if (live) { setPin(data); setPolicies(catalogue.policies.filter((row) => row.typeName === document.type)); setSchemaId(""); }
    }).catch((error) => { if (live) setMessage(errorMessage(error)); });
    return () => { live = false; };
  }, [api, document.id, document.type, document.revision]);
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (lock.current || !pin?.canAssign) return;
    lock.current = true; setBusy(true); setMessage("");
    try { await postJson(api, `/api/dms/documents/${document.id}/retention`, { revision: document.revision, schemaId, reason }); await onChanged(); setReason(""); }
    catch (error) { setMessage(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div><p className="dms-notice">{destructionNotice}</p>{pin && <>
    <article className="dms-version-card"><h3>{pin.assessment.label}</h3><p>{pin.schema ? `${pin.schema.policyName} · sürüm ${pin.schema.version} · ${retentionBasisLabels[pin.schema.rule.basis]}` : "Bu belge henüz bir saklama politikasına bağlanmadı."}</p>
      {pin.schema && <p>{pin.schema.rule.disposition === "PERMANENT" ? "Süresiz saklama" : `${pin.schema.rule.retentionDays} gün saklama`} · Kuralda {pin.schema.rule.requiredApprovals} farklı onaylayan</p>}
      <p>Başlangıç: {pin.startAt ? formatDate(pin.startAt) : "Eksik / tanımlı değil"} · Süre sonu: {pin.assessment.dueAt ? formatDate(pin.assessment.dueAt) : "—"}</p>
    </article>
    {pin.canAssign && <form onSubmit={(event) => void save(event)}><fieldset className="dms-fieldset" disabled={busy || !policies.length}>
      <label>Bağlanacak politika sürümü<select className="dms-select" required value={schemaId} onChange={(event) => setSchemaId(event.target.value)}><option value="">Etkin politika seçin</option>{policies.map((policy) => <option key={policy.id} value={policy.schema.id}>{policy.name} · v{policy.schema.version}</option>)}</select></label>
      <label>Politika bağlantısı gerekçesi<textarea className="dms-textarea" required minLength={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <p className="dms-muted">Başlangıç tarihi, belgeye bağlama anındaki seçili tarih alanından UTC gün olarak sabitlenir. Eksik tarih süreyi başlatmaz; yayın/kabul tarihi sonradan oluşursa yeniden değerlendirin. Eski politika güncelleme ile otomatik değiştirilmez.</p>
      <button type="submit" className="primary-button">Politikayı belgeye bağla</button>
    </fieldset>{!policies.length && <p>Bu belge türü için etkin politika yok. Sistem yöneticisi önce politika tanımlamalıdır.</p>}</form>}
  </>}{message && <p className="dms-notice" role="status">{message}</p>}</div>;
}

export function RetentionReport({ api, spaceId, onClose }: { api: ApiClient; spaceId?: string; onClose: () => void }) {
  const dialog = useModalFocus<HTMLDivElement>(onClose);
  const [loaded, setLoaded] = useState<{ key: string; report: Report } | null>(null);
  const [after, setAfter] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const loadKey = JSON.stringify({ spaceId, after });
  const report = loaded?.key === loadKey ? loaded.report : null;
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams(); if (spaceId) params.set("space", spaceId); if (after) params.set("after", after);
    api<Report>(`/api/dms/retention/dry-run?${params}`).then((data) => { if (live) { setLoaded({ key: loadKey, report: data }); setError(null); } }).catch((error) => { if (live) setError({ key: loadKey, message: errorMessage(error) }); });
    return () => { live = false; };
  }, [api, spaceId, after, loadKey]);
  return <div className="modal-backdrop" role="presentation"><div ref={dialog} className="modal dms-upload-modal" role="dialog" aria-modal="true" aria-label="Saklama aday raporu">
    <div className="modal-head"><div><h2>Saklama aday raporu</h2><p>Yalnız erişebildiğiniz belgelerde salt okunur değerlendirme. Aday olmak imha onayı değildir.</p></div><button type="button" className="icon-button" aria-label="Pencereyi kapat" onClick={onClose}><X size={19} /></button></div>
    <div className="modal-body"><p className="dms-notice">{destructionNotice}</p>{report && <><p>{report.total} erişilebilir belge · Bu sayfada {report.documents.length} kayıt</p>{report.documents.map((row) => <article key={row.id} className="dms-version-card"><h3>{row.title}</h3><p>{row.number} · {row.type}</p><strong>{row.label}</strong><p>{row.policyName ? `${row.policyName} · v${row.policyVersion}` : "Politika yok"} · Süre sonu: {row.dueAt ? formatDate(row.dueAt) : "—"}</p></article>)}<div className="dms-inline-actions"><button type="button" className="secondary-button" disabled={!after} onClick={() => setAfter(null)}>İlk sayfa</button><button type="button" className="secondary-button" disabled={!report.nextCursor} onClick={() => setAfter(report.nextCursor)}>Sonraki sayfa</button></div></>}{error?.key === loadKey && <p role="status">{error.message}</p>}</div>
  </div></div>;
}
