import { EmployeeAssignments } from './assignments';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import {
  activityRow,
  docRow,
  pageOf,
  named,
  reportRow,
  sitePermission,
  staffAccount,
} from '@portal/contracts';
import { useAction, useActor, useRead, write } from '../../shared/api';
import { Button, Empty, ErrorLine, Field, Heading, Result } from '../../shared/ui';
import { useWorkplace, type Workplace } from './context';

const permissions = { member: 'Çalışan', safety: 'İSG uzmanı', quality: 'Kalite sorumlusu' };
type Report = z.infer<typeof reportRow>;
type Activity = z.infer<typeof activityRow>;

function values(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}
const safetyPath = (site: Workplace) => '/safety/workplaces/' + site.id + '/reports';
const qualityPath = (site: Workplace) => '/quality/workplaces/' + site.id + '/actions';

export function WorkplacesPage() {
  const actor = useActor(),
    site = useWorkplace();
  const accounts = useRead('/organization/members', z.array(staffAccount), actor.role === 'admin');
  const roster = useRead(
    '/organization/workplaces/' + site?.id + '/access',
    z.array(named.extend({ permission: sitePermission })),
    actor.role === 'admin' && !!site,
  );
  const [name, setName] = useState('');
  const create = useAction(
    () => write('/organization/workplaces', { name }),
    () => setName(''),
  );
  const access = useAction((data: FormData) => {
    const userId = Number(data.get('user')),
      permission = data.get('permission');
    if (permission === 'revoke')
      return write('/organization/workplaces/' + site!.id + '/revoke', { userId });
    return write('/organization/workplace-access', { workplaceId: site!.id, userId, permission }, 'PUT');
  });
  if (actor.role !== 'admin') return <Empty title="Kurum yöneticisi yetkisi gerekir" />;
  return (
    <>
      <Heading title="İşyeri yönetimi" />
      <div className="operations-grid">
        <form
          className="ops-card"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(undefined);
          }}
        >
          <h2>İşyeri ekle</h2>
          <Field label="İşyeri adı">
            <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <ErrorLine error={create.error} />
          {create.isSuccess && <p role="status">İşyeri eklendi.</p>}
          <Button type="submit" disabled={create.isPending}>
            İşyeri ekle
          </Button>
        </form>
        {site && (
          <form className="ops-card" onSubmit={(e) => access.mutate(values(e))}>
            <h2>{site.name} için erişim</h2>
            <Result query={accounts}>
              {(items) => (
                <>
                  <Field label="Kullanıcı">
                    <select name="user" required>
                      {items.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="İşyeri yetkisi">
                    <select name="permission">
                      {sitePermission.options.map((p) => (
                        <option key={p} value={p}>
                          {permissions[p]}
                        </option>
                      ))}
                      <option value="revoke">İşyeri atamasını kaldır</option>
                    </select>
                  </Field>
                  <ErrorLine error={access.error} />
                  {access.isSuccess && <p role="status">Atama güncellendi.</p>}
                  <Button type="submit" disabled={access.isPending}>
                    Yetkiyi kaydet
                  </Button>
                </>
              )}
            </Result>
            <Result query={roster}>
              {(items) => (
                <ul>
                  {items.map((u) => (
                    <li key={u.id}>
                      {u.name} · {permissions[u.permission]}
                    </li>
                  ))}
                </ul>
              )}
            </Result>
          </form>
        )}
        {site && <EmployeeAssignments site={site} />}
      </div>
    </>
  );
}
function NoSite() {
  return (
    <Empty title="Erişebildiğiniz bir işyeri bulunmuyor">
      Kurum yöneticiniz işyeri atamanızı yapabilir.
    </Empty>
  );
}
function ReportForm({ site }: { site: Workplace }) {
  const actor = useActor(),
    go = useNavigate();
  const key = ['portal.draft', actor.id, actor.organizationId, site.id].join('.');
  const draft = z.object({ operationId: z.uuid(), description: z.string() });
  const [initial] = useState(() => {
    try {
      return draft.parse(JSON.parse(sessionStorage.getItem(key) ?? 'null'));
    } catch {
      return { operationId: crypto.randomUUID(), description: '' };
    }
  });
  const [description, setDescription] = useState(initial.description);
  const [operationId, setOperationId] = useState(initial.operationId);
  const save = useAction(async () => {
    sessionStorage.setItem(key, JSON.stringify({ operationId, description }));
    const row = await write(safetyPath(site), { operationId, description });
    sessionStorage.removeItem(key);
    setDescription('');
    setOperationId(crypto.randomUUID());
    go('/isg/' + row.id);
  });
  return (
    <form
      className="ops-card"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined);
      }}
    >
      <h2>Ramak kala bildir</h2>
      <Field label={'Olay açıklaması · ' + site.name}>
        <textarea
          required
          maxLength={3000}
          rows={4}
          value={description}
          disabled={save.isPending}
          onChange={(e) => {
            if (save.isError && e.target.value !== description) setOperationId(crypto.randomUUID());
            setDescription(e.target.value);
          }}
        />
      </Field>
      <ErrorLine error={save.error} />
      <Button type="submit" disabled={save.isPending}>
        Bildirimi gönder
      </Button>
    </form>
  );
}
function ReportDetail({ row, site }: { row: Report; site: Workplace }) {
  const actor = useActor(),
    go = useNavigate();
  const review = useAction((data: FormData) =>
    write(safetyPath(site) + '/' + row.id + '/review', { assessment: data.get('note') }, 'PUT'),
  );
  const manager = actor.role === 'admin' || site.permission !== 'member';
  const assignees = useRead(
    qualityPath(site) + '/assignees',
    z.array(named),
    manager && !!row.assessment && !row.actionId,
  );
  const create = useAction(async (data: FormData) => {
    const action = await write(qualityPath(site), {
      reportId: row.id,
      assigneeId: Number(data.get('assignee')),
      dueDate: data.get('dueDate'),
      plan: data.get('plan'),
    });
    go('/kalite/' + action.id);
  });
  return (
    <article className="ops-card">
      <Link className="text-link" to="/isg">
        Bildirimlere dön
      </Link>
      <h2>Bildirim #{row.id}</h2>
      <p>{row.description}</p>
      <small>
        {row.reporter} · {new Date(row.createdAt).toLocaleDateString('tr-TR')}
      </small>
      {row.assessment && (
        <p>
          <strong>İSG değerlendirmesi</strong>
          <br />
          {row.assessment}
        </p>
      )}
      {!row.assessment && (actor.role === 'admin' || site.permission === 'safety') && (
        <form onSubmit={(e) => review.mutate(values(e))}>
          <Field label="İSG değerlendirmesi">
            <textarea name="note" required maxLength={2000} />
          </Field>
          <ErrorLine error={review.error} />
          <Button type="submit" disabled={review.isPending}>
            Değerlendirmeyi kaydet
          </Button>
        </form>
      )}
      {row.actionId && manager && (
        <Link className="text-link" to={'/kalite/' + row.actionId}>
          Düzeltici faaliyeti aç
        </Link>
      )}
      {manager && row.assessment && !row.actionId && (
        <Result query={assignees}>
          {(items) => (
            <form onSubmit={(e) => create.mutate(values(e))}>
              <h2>Düzeltici faaliyet aç</h2>
              <Field label="Yapılacak işlem">
                <textarea name="plan" required maxLength={2000} />
              </Field>
              <Field label="Sorumlu">
                <select name="assignee" required>
                  {items.map((u) => (
                    <option value={u.id} key={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Termin">
                <input type="date" name="dueDate" required />
              </Field>
              <ErrorLine error={create.error} />
              <Button type="submit" disabled={create.isPending}>
                Faaliyeti aç
              </Button>
            </form>
          )}
        </Result>
      )}
    </article>
  );
}
const pageSize = 20;
function useRecordPage(id: string | undefined) {
  const [params, setParams] = useSearchParams();
  const before = Number(params.get('before'));
  const query = id
    ? '?id=' + encodeURIComponent(id)
    : '?limit=' + (pageSize + 1) + (before > 0 ? '&before=' + before : '');
  function controls(items: { id: number }[]) {
    return (
      <div className="detail-actions">
        {before > 0 && (
          <Button tone="quiet" onClick={() => setParams({})}>
            En yeni kayıtlar
          </Button>
        )}
        {items.length > pageSize && (
          <Button tone="outline" onClick={() => setParams({ before: String(items[pageSize - 1]!.id) })}>
            Daha eski kayıtlar
          </Button>
        )}
      </div>
    );
  }
  return { query, controls };
}
export function SafetyPage() {
  const site = useWorkplace();
  return site ? <SiteReports key={site.id} site={site} /> : <NoSite />;
}
function SiteReports({ site }: { site: Workplace }) {
  const { id } = useParams(),
    page = useRecordPage(id),
    rows = useRead(safetyPath(site) + page.query, z.array(reportRow));
  return (
    <>
      <Heading title="Ramak kala bildirimleri" description={site.name} />
      <Result query={rows}>
        {(items) => {
          if (id) {
            const row = items.find((i) => i.id === Number(id));
            return row ? (
              <ReportDetail key={row.id} row={row} site={site} />
            ) : (
              <Empty title="Bildirim bulunamadı" />
            );
          }
          return (
            <div className="operations-grid">
              <ReportForm site={site} />
              <section className="ops-card">
                <h2>Bildirimler</h2>
                {items.length ? (
                  items.slice(0, pageSize).map((r) => (
                    <Link className="ops-row" key={r.id} to={'/isg/' + r.id}>
                      <strong>
                        #{r.id} · {r.description}
                      </strong>
                      <small>
                        {r.reporter} ·{' '}
                        {r.actionId
                          ? 'Faaliyet açıldı'
                          : r.assessment
                            ? 'Değerlendirildi'
                            : 'İnceleme bekliyor'}
                      </small>
                    </Link>
                  ))
                ) : (
                  <p>Bu işyerinde görüntülenecek bildirim yok.</p>
                )}
                {page.controls(items)}
              </section>
            </div>
          );
        }}
      </Result>
    </>
  );
}
function ActivityDetail({ row, site }: { row: Activity; site: Workplace }) {
  const actor = useActor();
  const verify = !!row.evidence;
  const canAct = verify
    ? !row.verification &&
      actor.id !== row.assigneeId &&
      (actor.role === 'admin' || site.permission === 'quality')
    : actor.id === row.assigneeId;
  const [docSearch, setDocSearch] = useState('');
  const docs = useRead(
    '/documents?status=published&size=30&q=' + encodeURIComponent(docSearch),
    pageOf(docRow),
    canAct && verify,
  );
  const save = useAction((data: FormData) => {
    const reference = String(data.get('document') ?? '')
      .split('/')
      .map(Number);
    const document = reference[0] ? { id: reference[0], version: reference[1] } : null;
    return write(
      qualityPath(site) + '/' + row.id + (verify ? '/verify' : '/evidence'),
      verify ? { verification: data.get('note'), document } : { evidence: data.get('note') },
      'PUT',
    );
  });
  return (
    <article className="ops-card">
      <Link className="text-link" to="/kalite">
        Faaliyetlere dön
      </Link>
      <h2>Faaliyet #{row.id}</h2>
      <p>{row.plan}</p>
      <small>
        {row.assignee} · Termin {row.dueDate}
      </small>
      <p>
        <strong>Kaynak bildirim #{row.reportId}</strong>
        <br />
        {row.description}
      </p>
      {row.evidence && (
        <p>
          <strong>Tamamlanma kanıtı</strong>
          <br />
          {row.evidence}
        </p>
      )}
      {row.verification && (
        <p>
          <strong>Etkinlik doğrulandı</strong>
          <br />
          {row.verification}
        </p>
      )}
      {row.documentId && (
        <p>
          Bağlı doküman #{row.documentId} · Sürüm {row.documentVersion}
        </p>
      )}
      {canAct && (
        <form onSubmit={(e) => save.mutate(values(e))}>
          <Field label={verify ? 'Etkinlik kontrolü' : 'Tamamlanma kanıtı'}>
            <textarea name="note" required maxLength={3000} />
          </Field>
          {verify && (
            <>
              <Field label="Yayımlanmış doküman ara">
                <input value={docSearch} onChange={(e) => setDocSearch(e.target.value)} />
              </Field>
              <Result query={docs}>
                {(list) => (
                  <Field label="İlgili sürüm (isteğe bağlı)">
                    <select name="document">
                      <option value="">Doküman seçin</option>
                      {list.items.map((d) => (
                        <option key={d.id} value={d.id + '/' + d.version}>
                          {d.title} · v{d.version}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </Result>
            </>
          )}
          <ErrorLine error={save.error} />
          <Button type="submit" disabled={save.isPending}>
            {verify ? 'Doğrula ve kapat' : 'Kanıtı kaydet'}
          </Button>
        </form>
      )}
    </article>
  );
}
export function QualityPage() {
  const site = useWorkplace();
  return site ? <SiteActions key={site.id} site={site} /> : <NoSite />;
}
function SiteActions({ site }: { site: Workplace }) {
  const { id } = useParams(),
    page = useRecordPage(id),
    rows = useRead(qualityPath(site) + page.query, z.array(activityRow));
  return (
    <>
      <Heading title="Düzeltici faaliyetler" description={site.name} />
      <Result query={rows}>
        {(items) => {
          if (id) {
            const row = items.find((i) => i.id === Number(id));
            return row ? (
              <ActivityDetail key={row.id} row={row} site={site} />
            ) : (
              <Empty title="Faaliyet bulunamadı" />
            );
          }
          return (
            <section className="ops-card">
              {items.length ? (
                items.slice(0, pageSize).map((r) => (
                  <Link key={r.id} className="ops-row" to={'/kalite/' + r.id}>
                    <strong>
                      #{r.id} · {r.plan}
                    </strong>
                    <small>
                      {r.assignee} · {r.dueDate} ·{' '}
                      {r.verification ? 'Kapalı' : r.evidence ? 'Doğrulama bekliyor' : 'Açık'}
                    </small>
                  </Link>
                ))
              ) : (
                <Empty title="Açık faaliyet bulunmuyor">
                  Değerlendirilen bir İSG bildiriminden düzeltici faaliyet açabilirsiniz.
                </Empty>
              )}
              {page.controls(items)}
            </section>
          );
        }}
      </Result>
    </>
  );
}
