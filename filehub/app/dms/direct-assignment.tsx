'use client';
import { useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { errorMessage, type ApiClient } from '../portal-ui';
import { postJson } from './shared';

export const operationLabels = { ACK: 'Okuma teyidi', VIEW: 'Görüntüle ve onayla', EDIT: 'Düzenle ve onayla' } as const;
export type Operation = keyof typeof operationLabels;
type Person = { id: string; name: string; department: string | null };
type Pick = Person & { mode: Operation };
type Results = { people: Person[]; more: boolean };

export function DirectAssignment({ api, path, versionId, modes, saved, initiallyOpen = false }: {
  api: ApiClient; path: string; versionId: string; modes: Operation[]; saved: () => void; initiallyOpen?: boolean;
}) {
  const [open, expand] = useState(initiallyOpen), [query, search] = useState(''), [chosen, choose] = useState<Pick[]>([]);
  const [result, show] = useState<(Results & { query: string }) | null>(null), [failure, fail] = useState(''),
    [busy, wait] = useState(false);
  const initial = modes.includes('VIEW') ? 'VIEW' : 'ACK';
  const [operation, setOperation] = useState<Operation>(initial);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) searchInput.current?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<Results>(path + '/people?q=' + encodeURIComponent(query), { signal: controller.signal })
        .then((data) => { if (!controller.signal.aborted) { show({ ...data, query }); fail(''); } })
        .catch((e) => { if (!controller.signal.aborted) fail(errorMessage(e)); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, api, path]);
  const options = modes.map((m) => <option value={m} key={m}>{operationLabels[m]}</option>);
  async function assign() {
    if (!chosen.length || busy) return;
    wait(true); fail('');
    try {
      await postJson(api, path + '/assign', { versionId, recipients: chosen.map(({ id, mode }) => ({ id, mode })) });
      saved();
    } catch (e) { fail(errorMessage(e)); } finally { wait(false); }
  }
  return <div className="dms-direct">
    <button type="button" className="secondary-button" aria-expanded={open} onClick={() => expand(!open)}><Users size={16}/> Kişilere doğrudan ata</button>
    {open && <fieldset disabled={busy}>
      <legend>Birden fazla kişiye atama</legend>
      <p>Seçtiğiniz kişiler aynı anda başlar. Her kişi kendi kararını verir. Bir ret tüm atamayı durdurur.</p>
      <div className="dms-direct-fields">
        <label>Kişi ara<input ref={searchInput} type="search" maxLength={120} value={query} onChange={(e) => search(e.target.value)} placeholder="Ad veya soyad"/></label>
        <label>Yeni seçilenlerin işlemi<select value={operation} onChange={(e) => setOperation(e.target.value as Operation)}>{options}</select></label>
      </div>
      <div className="dms-people-list" role="group" aria-label="Kurumdaki kişiler">
        {result?.query === query ? <>
          {result.people.map((p) => {
            const included = chosen.some((c) => c.id === p.id);
            return <label key={p.id}><input type="checkbox" aria-label={p.name} checked={included}
              disabled={!included && chosen.length >= 64} onChange={() => choose((old) => included ? old.filter((v) => v.id !== p.id) : [...old, { ...p, mode: operation }])}/>
              <span>{p.name}{p.department && <small>{p.department}</small>}</span></label>;
          })}
          {!result.people.length && <p>Eşleşen kişi yok.</p>}
          {result.more && <p>Diğer kişiler için ad veya soyad yazın.</p>}
        </> : !failure && <p role="status">Kişiler yükleniyor…</p>}
      </div>
      {chosen.length > 0 && <ul className="dms-chosen-people" aria-label="Seçilen kişiler">{chosen.map((p) => <li key={p.id}>
        <label>{p.name}<select aria-label={p.name + ' için işlem'} value={p.mode}
          onChange={(e) => choose(chosen.map((v) => v.id === p.id ? { ...v, mode: e.target.value as Operation } : v))}>{options}</select></label>
        <button type="button" className="text-button" aria-label={p.name + ' seçimini kaldır'} onClick={() => choose(chosen.filter((v) => v.id !== p.id))}>Kaldır</button>
      </li>)}</ul>}
      {failure && <p role="alert">{failure}</p>}
      <button type="button" className="primary-button" disabled={!chosen.length || busy} onClick={() => void assign()}>{chosen.length ? chosen.length + ' kişiye ata' : 'Kişilere ata'}</button>
    </fieldset>}
  </div>;
}
