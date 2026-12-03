"use client";
import { useState } from "react";
import { errorMessage, type ApiClient } from "../portal-ui";
import type { CompanySnapshot } from "../../server/dms/company-snapshot";

export function ErpCompanyPicker({ api, snapshot, disabled, identityOnly, onSelect }: { api: ApiClient; snapshot?: CompanySnapshot | null; disabled?: boolean; identityOnly?: boolean; onSelect: (value: CompanySnapshot | null) => void }) {
  const [open, setOpen] = useState(false); const [source, setSource] = useState<CompanySnapshot["source"]>("COMPANY");
  const [query, setQuery] = useState(""); const [rows, setRows] = useState<CompanySnapshot[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const search = async () => {
    setBusy(true); setError(""); setRows([]);
    try { setRows((await api<{ companies: CompanySnapshot[] }>(`/api/dms/erp/companies?${new URLSearchParams({ source, q: query.trim() })}`)).companies); }
    catch (failure) { setError(errorMessage(failure, "ERP firma araması yapılamadı.")); }
    finally { setBusy(false); }
  };
  return <div className="span-two dms-erp-company">
    {snapshot && <div className="dms-notice"><strong>ERP kaydı: {snapshot.name}</strong>
      {!identityOnly && <><p>{snapshot.taxNumber && `Vergi no: ${snapshot.taxNumber} · `}{snapshot.taxOffice}</p><p>{snapshot.address}</p>
        <p>{[snapshot.phone, snapshot.email].filter(Boolean).join(" · ")}</p><small>Belgeye kaydedilen firma bilgileri; ERP değişiklikleri bu kaydı güncellemez.</small></>}
      {!disabled && <button type="button" className="secondary-button" onClick={() => onSelect(null)}>ERP bağlantısını kaldır</button>}</div>}
    {!disabled && <button type="button" className="secondary-button" aria-expanded={open} onClick={() => setOpen(!open)}>ERP’den firma seç</button>}
    {open && !disabled && <div className="dms-form-grid">
      <label>ERP kayıt türü<select className="dms-select" value={source} onChange={(event) => { setSource(event.target.value as CompanySnapshot["source"]); setRows([]); }}><option value="COMPANY">Firma</option><option value="CUSTOMER">Müşteri</option><option value="SUPPLIER">Tedarikçi</option></select></label>
      <label>ERP firma araması<input className="dms-input" value={query} maxLength={120} onChange={(event) => { setQuery(event.target.value); setRows([]); }} /></label>
      <button className="secondary-button" type="button" disabled={busy || query.trim().length < 2} onClick={() => void search()}>{busy ? "Aranıyor…" : "ERP’de ara"}</button>
      {error && <p role="alert" className="dms-notice error span-two">{error}</p>}
      <div className="span-two">{rows.map((row) => <button type="button" className="secondary-button" key={row.id} onClick={() => { onSelect(row); setOpen(false); setRows([]); }}>{row.name}{row.taxNumber ? ` · ${row.taxNumber}` : ""}</button>)}</div>
    </div>}
  </div>;
}
