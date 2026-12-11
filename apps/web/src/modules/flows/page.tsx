import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, Check, Network, Play, Plus, Save, ShieldCheck, Workflow } from 'lucide-react';
import { ApiError, write, useRead, useActor } from '../../shared/api';
import { ErrorLine, Result } from '../../shared/ui';
import {
  emptyGraph,
  flowSettings,
  orderedSteps,
  readyCards,
  type FlowGraph,
  type FlowTemplate,
  type FlowSettings,
} from '@portal/contracts';
import { FlowCanvas } from './canvas';
import './styles.css';

const base = '/system/flows';
export function FlowPage() {
  const actor = useActor(),
    q = useRead(base, flowSettings);
  if (q.error instanceof ApiError && q.error.status === 403)
    return (
      <section className="flow-page">
        <h1>İş Akışları</h1>
        <p role="alert">{q.error.message}</p>
      </section>
    );
  return (
    <div className="flow-page">
      <Result query={q}>{(data) => <Studio key={actor.organizationId} data={data} />}</Result>
    </div>
  );
}
function Studio({ data }: { data: FlowSettings }) {
  const [choice, select] = useState<number | null>(data.templates.find((t) => !t.archived)?.id ?? null),
    [dirty, setDirty] = useState(false),
    [notice, tell] = useState(''),
    [generation, reset] = useState(0);
  const item = data.templates.find((x) => x.id === choice);
  function choose(x: number | null) {
    if (dirty && !window.confirm('Kaydedilmemiş değişiklikler bırakılsın mı?')) return;
    select(x);
    reset((n) => n + 1);
    setDirty(false);
    tell('');
  }
  return (
    <>
      <header className="flow-title">
        <div>
          <small>SİSTEM TANIMLARI</small>
          <h1>İş Akışları</h1>
          <p>
            Kişilerin ve departmanların belgeyi hangi sırayla veya birlikte okuyup onaylayacağını belirleyin.
          </p>
        </div>
        <span>
          <ShieldCheck size={16} /> Akış yönetme yetkisi
        </span>
      </header>
      <div className="flow-picker">
        <label>
          <span id="flow-template-label">Akış şablonu</span>
          <select aria-labelledby="flow-template-label" value={choice ?? ''} onChange={(e) => choose(Number(e.target.value) || null)}>
            <option value="">Yeni şablon</option>
            {data.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.archived ? 'Arşiv' : t.version ? 'v' + t.version : 'Taslak'}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => choose(null)}>
          <Plus size={15} />
          Yeni şablon
        </button>
      </div>
      <Editor
        key={[item?.id ?? 'new', item?.revision ?? 0, generation].join('-')}
        item={item}
        data={data}
        onDirty={setDirty}
        saved={(id, text) => {
          select(id);
          setDirty(false);
          tell(text);
        }}
      />
      <p className="flow-notice" role="status">
        {notice}
      </p>
      {data.admin && <Administration data={data} />}
    </>
  );
}
function Editor({
  item,
  data,
  onDirty,
  saved,
}: {
  item?: FlowTemplate;
  data: FlowSettings;
  onDirty: (v: boolean) => void;
  saved: (id: number, text: string) => void;
}) {
  const [graph, setGraph] = useState<FlowGraph>(item?.graph ?? emptyGraph()),
    [name, setName] = useState(item?.name ?? ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [trial, simulate] = useState<string[] | null>(null);
  const cache = useQueryClient(),
    locked = busy || !!item?.archived;
  async function submit(publish: boolean, archive = false) {
    setError('');
    if (!archive) {
      if (!name.trim()) {
        setError('Şablon adı gerekli.');
        return;
      }
      try {
        orderedSteps(graph, publish);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
    }
    if (archive && !window.confirm('Bu şablon yeni atamalara kapatılsın mı? Mevcut belge akışları korunur.'))
      return;
    setBusy(true);
    try {
      const result = archive
        ? await write(base + '/templates/' + item!.id + '/archive', { revision: item!.revision })
        : await write(
            base + '/templates' + (item ? '/' + item.id : ''),
            { graph, name: name.trim(), revision: item?.revision ?? 0, publish },
            item ? 'PUT' : 'POST',
          );
      await cache.invalidateQueries({ queryKey: ['portal'] });
      saved(
        result.id,
        archive
          ? 'Şablon arşivlendi.'
          : publish
            ? 'Şablon yayımlandı. FileHub’da belgeye atanabilir.'
            : 'Taslak kaydedildi.',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  let chain: FlowGraph['nodes'] = [];
  try {
    chain = orderedSteps(graph, true);
  } catch {
    /* incomplete drafts may be saved */
  }
  const targetName = (key: string) => data.targets.find((t) => t.key === key)?.label ?? key;
  const available = trial === null ? [] : readyCards(graph, new Set(trial));
  function change(g: FlowGraph) {
    setGraph(g);
    simulate(null);
    onDirty(true);
    setError('');
  }
  return (
    <section className="flow-work" aria-label="Şablon tasarımcısı">
      <div className="flow-toolbar">
        <div className="flow-name">
          <Workflow size={20} />
          <label>
            Şablon adı
            <input
              maxLength={120}
              value={name}
              disabled={locked}
              onChange={(e) => {
                setName(e.target.value);
                onDirty(true);
              }}
              placeholder="Örn. Sıralı okuma teyidi"
            />
          </label>
        </div>
        <span className="flow-tag">
          {item?.archived ? 'Arşiv' : item?.version ? 'Yayımlanan v' + item.version : 'Taslak'}
        </span>
      </div>
      <FlowCanvas graph={graph} targets={data.targets} change={change} disabled={locked} />
      <div className="flow-actions">
        {(trial === null || !available.length) && <button type="button" disabled={!chain.length || busy} onClick={() => simulate([])}>
          <Play size={15} />
          {trial === null ? 'Sırayı dene' : 'Tekrar dene'}
        </button>}
        {available.map((node) => <button type="button" key={node.id}
          onClick={() => simulate((done) => [...(done ?? []), node.id])}><Check size={15}/>
          {((node.mode ?? 'ACK') === 'ACK' ? 'Okudum · ' : 'Onayla · ') + targetName(node.key)}
        </button>)}
        {!item?.archived && (
          <>
            <button type="button" disabled={busy} onClick={() => void submit(false)}>
              <Save size={15} />
              Taslağı kaydet
            </button>
            <button type="button" className="flow-primary" disabled={busy} onClick={() => void submit(true)}>
              <Check size={16} />
              Yayımla
            </button>
            {item && (
              <button type="button" disabled={busy} onClick={() => void submit(false, true)}>
                <Archive size={15} />
                Arşivle
              </button>
            )}
          </>
        )}
      </div>
      {trial !== null && (
        <p className="flow-msg" role="status">
          {available.length
            ? available.length === 1 ? 'Prova · Sıradaki adım ' + (trial.length + 1) + ' / ' + chain.length
              : 'Prova · ' + available.length + ' kart aynı anda açık. Karar verecek kişiyi seçin.'
            : 'Prova tamamlandı. Belge kaydı değiştirilmedi.'}
        </p>
      )}
      {error && (
        <p className="flow-msg" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
function Administration({ data }: { data: FlowSettings }) {
  const [user, setUser] = useState(''),
    [gid, setGid] = useState(''),
    [name, setName] = useState(''),
    [members, setMembers] = useState<number[]>([]),
    [msg, say] = useState(''),
    [error, fail] = useState<Error | null>(null),
    [busy, wait] = useState(false);
  const cache = useQueryClient(),
    actor = useActor(),
    person = data.members.find((m) => String(m.id) === user);
  async function act(path: string, body: unknown, method: 'POST' | 'PUT', message: string) {
    wait(true);
    fail(null);
    say('');
    try {
      const out = await write(base + path, body, method);
      await cache.invalidateQueries({ queryKey: ['portal'] });
      say(message);
      return out;
    } catch (e) {
      fail(e as Error);
    } finally {
      wait(false);
    }
  }
  function selectGroup(value: string) {
    const group = data.groups.find((g) => String(g.id) === value);
    setGid(value);
    setName(group?.name ?? '');
    setMembers(group?.userIds ?? []);
  }
  return (
    <section className="flow-admin" aria-label="Yönetici işlemleri">
      <details>
        <summary>
          <ShieldCheck size={16} /> Tasarım yetkileri
        </summary>
        <div className="flow-admin-body">
          <p>Seçtiğiniz kişi şablon hazırlayabilir ve yayımlayabilir. Belge erişimi ayrıca denetlenir.</p>
          <label>
            Kurum üyesi
            <select value={user} onChange={(e) => setUser(e.target.value)}>
              <option value="">Kişi seçin</option>
              {data.members
                .filter((m) => m.id !== actor.id)
                .map((m) => (
                  <option value={m.id} key={m.id}>
                    {m.name}
                    {m.designer ? ' · Yetkili' : ''}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy || !person}
            onClick={() =>
              person &&
              void act(
                '/designers/' + person.id,
                { enabled: !person.designer },
                'PUT',
                person.designer ? 'Tasarım yetkisi kaldırıldı.' : 'Tasarım yetkisi verildi.',
              )
            }
          >
            {person?.designer ? 'Yetkiyi kaldır' : 'Yetki ver'}
          </button>
        </div>
      </details>
      <details>
        <summary>
          <Network size={16} /> Özel roller
        </summary>
        <div className="flow-admin-body">
          <p>Kuruma özgü bir rol tanımlayıp bu rolün adına okuma teyidi verebilecek kişileri seçin.</p>
          <label>
            Düzenlenecek rol
            <select value={gid} onChange={(e) => selectGroup(e.target.value)}>
              <option value="">Yeni rol</option>
              {data.groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Rol adı
            <input
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Örn. Genel Müdür"
            />
          </label>
          <fieldset>
            <legend>Rol üyeleri</legend>
            {data.members.map((m) => (
              <label className="flow-checkbox" key={m.id}>
                <input
                  type="checkbox"
                  checked={members.includes(m.id)}
                  onChange={(e) =>
                    setMembers(e.target.checked ? [...members, m.id] : members.filter((v) => v !== m.id))
                  }
                />
                {m.name}
              </label>
            ))}
          </fieldset>
          <button
            type="button"
            disabled={busy || !name.trim()}
            onClick={() =>
              void act(
                '/groups',
                { ...(gid ? { id: Number(gid) } : {}), name, userIds: members },
                'POST',
                'Rol ve üyeleri kaydedildi.',
              ).then((result) => {
                if (result) setGid(String(result.id));
              })
            }
          >
            Rolü kaydet
          </button>
        </div>
      </details>
      <details>
        <summary>ERP departmanları</summary>
        <div className="flow-admin-body">
          <p>
            {data.erpConfigured
              ? 'ERP’den etkin departmanları alın ve her departmanın portalda hangi birimin üyelerine yönlendirileceğini seçin.'
              : 'Dış ERP bağlantısı yapılandırılmamış. Yerel İK departmanları ve unvanlar kart listesinde kullanılabilir.'}
          </p>
          {data.erpConfigured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void act('/erp/sync', {}, 'POST', 'ERP departmanları güncellendi.')}
            >
              ERP’den güncelle
            </button>
          )}
          {data.erpUnits.map((unit) => (
            <label key={unit.id}>
              {unit.name}
              {!unit.active ? ' · Pasif' : ''}
              <select
                aria-label={unit.name + ' için portal departmanı'}
                value={unit.departmentId ?? ''}
                disabled={busy || !unit.active}
                onChange={(e) =>
                  void act(
                    '/erp/' + unit.id,
                    { departmentId: Number(e.target.value) || null },
                    'PUT',
                    'Departman eşlemesi kaydedildi.',
                  )
                }
              >
                <option value="">Eşleme yok</option>
                {data.targets
                  .filter((t) => t.kind === 'department')
                  .map((t) => (
                    <option key={t.key} value={t.key.slice(11)}>
                      {t.label}
                    </option>
                  ))}
              </select>
            </label>
          ))}
        </div>
      </details>
      <p role="status">{msg}</p>
      <ErrorLine error={error} />
    </section>
  );
}
