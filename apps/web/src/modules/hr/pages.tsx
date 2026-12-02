import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Building2,
  CalendarDays,
  ChevronLeft,
  ClipboardCheck,
  FilePenLine,
  GitBranch,
  Mail,
  Pencil,
  Plus,
  Users,
} from 'lucide-react';
import { leaveNames, managesHr, type Department, type Onboarding } from '@portal/contracts';
import { useAction, useActor, useLookups, write } from '../../shared/api';
import {
  Avatar,
  Badge,
  Button,
  Confirm,
  DecisionDialog,
  Empty,
  ErrorLine,
  formatDate,
  Heading,
  Modal,
  Result,
  SearchBox,
  SelectFilter,
  statusLabel,
  Steps,
  Table,
  useListParams,
} from '../../shared/ui';
import { useEmployee, useEmployees, useLeave, useLeaves, useOnboardings } from './api';
import { DepartmentForm, EmployeeForm, LeaveForm, OnboardingForm } from './forms';

const opts = (items: string[]) => items.map((value) => ({ value, label: statusLabel(value) }));
function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button onClick={onClick}>
      <Plus size={17} />
      {label}
    </Button>
  );
}
export function EmployeesPage() {
  const user = useActor(),
    list = useListParams(),
    refs = useLookups();
  const q = list.params.get('q') ?? '',
    status = list.params.get('status') ?? '',
    departmentId = list.params.get('departmentId') ?? '';
  const data = useEmployees({ q, status, departmentId, page: list.page });
  return (
    <>
      <Heading
        title="Çalışan Ara"
        description="Personel kartları, görevler ve kurumsal iletişim bilgileri."
      >
        {managesHr(user.role) && (
          <AddButton label="Yeni personel" onClick={() => list.set('yeni', '1')} />
        )}
      </Heading>
      <section className="panel">
        <div className="filters">
          <SearchBox
            value={q}
            onChange={(v) => list.set('q', v)}
            placeholder="Ad, unvan veya sicil ara…"
          />
          <SelectFilter
            label="Tüm departmanlar"
            value={departmentId}
            onChange={(v) => list.set('departmentId', v)}
            options={(refs.data?.departments ?? []).map((d) => ({ value: String(d.id), label: d.name }))}
          />
          <SelectFilter
            label="Tüm durumlar"
            value={status}
            onChange={(v) => list.set('status', v)}
            options={opts(['active', 'inactive'])}
          />
        </div>
        <Result query={data}>
          {(rows) => (
            <Table
              data={rows}
              rowKey={(v) => v.id}
              onPage={(p) => list.set('page', String(p))}
              columns={[
                {
                  name: 'Personel',
                  cell: (v) => (
                    <Link className="cell-main" to={'/personel/' + v.id}>
                      <Avatar name={v.fullName} />
                      <span>
                        <b>{v.fullName}</b>
                        <small>{v.code}</small>
                      </span>
                    </Link>
                  ),
                },
                { name: 'Unvan', cell: (v) => v.title },
                { name: 'Departman', cell: (v) => v.departmentName },
                { name: 'İşe başlama', cell: (v) => formatDate(v.startDate) },
                { name: 'Durum', cell: (v) => <Badge status={v.status} /> },
              ]}
            />
          )}
        </Result>
      </section>
      {list.params.has('yeni') && managesHr(user.role) && (
        <EmployeeForm close={() => list.set('yeni', '')} />
      )}
    </>
  );
}
export function EmployeePage() {
  const id = Number(useParams().id),
    query = useEmployee(id),
    user = useActor(),
    [editing, setEditing] = useState(false);
  return (
    <>
      <Link className="back-link" to="/personel">
        <ChevronLeft size={16} />
        Çalışan Ara
      </Link>
      <Result query={query}>
        {(emp) => (
          <>
            <Heading title={emp.fullName} description={emp.title + ' · ' + emp.departmentName}>
              {managesHr(user.role) && (
                <Button tone="outline" onClick={() => setEditing(true)}>
                  <Pencil size={16} />
                  Kartı düzenle
                </Button>
              )}
            </Heading>
            <section className="panel detail">
              <div className="profile-strip">
                <Avatar name={emp.fullName} />
                <div>
                  <h2>Personel kartı</h2>
                  <span>{emp.code}</span>
                </div>
                <Badge status={emp.status} />
              </div>
              <dl className="details-grid">
                <div>
                  <dt>
                    <Building2 />
                    Departman
                  </dt>
                  <dd>{emp.departmentName}</dd>
                </div>
                <div>
                  <dt>
                    <Users />
                    Unvan
                  </dt>
                  <dd>{emp.title}</dd>
                </div>
                <div>
                  <dt>
                    <Mail />
                    Kurumsal e-posta
                  </dt>
                  <dd>{emp.email}</dd>
                </div>
                <div>
                  <dt>
                    <CalendarDays />
                    İşe başlama
                  </dt>
                  <dd>{formatDate(emp.startDate, true)}</dd>
                </div>
              </dl>
            </section>
            {editing && <EmployeeForm employee={emp} close={() => setEditing(false)} />}
          </>
        )}
      </Result>
    </>
  );
}
export function LeavesPage() {
  const user = useActor(),
    list = useListParams();
  const q = list.params.get('q') ?? '',
    status = list.params.get('status') ?? '';
  const data = useLeaves({ q, status, page: list.page });
  return (
    <>
      <Heading
        title="İzin talepleri"
        description="İzin tarihlerini, talep durumlarını ve kararları takip edin."
      >
        {(managesHr(user.role) || user.employeeId) && (
          <AddButton label="İzin talebi" onClick={() => list.set('yeni', '1')} />
        )}
      </Heading>
      <section className="panel">
        <div className="filters">
          <SearchBox
            value={q}
            onChange={(v) => list.set('q', v)}
            placeholder="Personel veya departman ara…"
          />
          <SelectFilter
            label="Tüm durumlar"
            value={status}
            onChange={(v) => list.set('status', v)}
            options={opts(['pending', 'approved', 'rejected', 'cancelled'])}
          />
        </div>
        <Result query={data}>
          {(rows) => (
            <Table
              data={rows}
              rowKey={(v) => v.id}
              onPage={(p) => list.set('page', String(p))}
              columns={[
                {
                  name: 'Personel',
                  cell: (v) => (
                    <Link className="cell-main" to={'/izinler/' + v.id}>
                      <Avatar name={v.employeeName} />
                      <span>
                        <b>{v.employeeName}</b>
                        <small>{v.departmentName}</small>
                      </span>
                    </Link>
                  ),
                },
                { name: 'İzin türü', cell: (v) => leaveNames[v.type] },
                { name: 'Başlangıç', cell: (v) => formatDate(v.startDate) },
                { name: 'Bitiş', cell: (v) => formatDate(v.endDate) },
                { name: 'Durum', cell: (v) => <Badge status={v.status} /> },
              ]}
            />
          )}
        </Result>
      </section>
      {list.params.has('yeni') && (managesHr(user.role) || user.employeeId !== null) && (
        <LeaveForm close={() => list.set('yeni', '')} />
      )}
    </>
  );
}
export function LeavePage() {
  const id = Number(useParams().id),
    query = useLeave(id);
  const [action, setAction] = useState<'approve' | 'reject' | 'cancel' | null>(null);
  return (
    <>
      <Link className="back-link" to="/izinler">
        <ChevronLeft size={16} />
        İzin talepleri
      </Link>
      <Result query={query}>
        {(v) => (
          <>
            <Heading title={leaveNames[v.type]} description={v.employeeName + ' · ' + v.departmentName}>
              <Badge status={v.status} />
            </Heading>
            <section className="panel detail">
              <h2>Talep ayrıntıları</h2>
              <dl className="details-grid">
                <div>
                  <dt>Başlangıç tarihi</dt>
                  <dd>{formatDate(v.startDate, true)}</dd>
                </div>
                <div>
                  <dt>Bitiş tarihi</dt>
                  <dd>{formatDate(v.endDate, true)}</dd>
                </div>
                <div>
                  <dt>Talep tarihi</dt>
                  <dd>{formatDate(v.createdAt)}</dd>
                </div>
                <div>
                  <dt>Açıklama</dt>
                  <dd>{v.reason || 'Açıklama girilmedi.'}</dd>
                </div>
                {v.decidedBy && (
                  <div>
                    <dt>İşlemi yapan</dt>
                    <dd>
                      {v.decidedBy}
                      {v.decidedAt && ' · ' + formatDate(v.decidedAt)}
                    </dd>
                  </div>
                )}
                {v.decisionNote && (
                  <div>
                    <dt>Karar notu</dt>
                    <dd>{v.decisionNote}</dd>
                  </div>
                )}
              </dl>
              {(v.canCancel || v.canDecide) && (
                <div className="detail-actions">
                  {v.canCancel && (
                    <Button tone="quiet" onClick={() => setAction('cancel')}>
                      Talebi geri çek
                    </Button>
                  )}
                  {v.canDecide && (
                    <>
                      <Button tone="outline" onClick={() => setAction('reject')}>
                        Reddet
                      </Button>
                      <Button onClick={() => setAction('approve')}>
                        <ClipboardCheck size={17} />
                        Onayla
                      </Button>
                    </>
                  )}
                </div>
              )}
            </section>
            {action === 'cancel' && (
              <Confirm
                title="İzin talebi geri çekilsin mi?"
                body={v.employeeName + ' için açılan talep kapatılacak.'}
                label="Geri çek"
                danger
                close={() => setAction(null)}
                action={() => write('/hr/leaves/' + id + '/cancel', {})}
              />
            )}
            {(action === 'approve' || action === 'reject') && (
              <DecisionDialog
                mode={action}
                title={action === 'approve' ? 'İzin talebini onayla' : 'İzin talebini reddet'}
                close={() => setAction(null)}
                action={(input) => write('/hr/leaves/' + id + '/decision', input)}
              />
            )}
          </>
        )}
      </Result>
    </>
  );
}
export function OnboardingPage() {
  const user = useActor(),
    list = useListParams(),
    [selection, select] = useState<number | null>(null);
  const q = list.params.get('q') ?? '',
    status = list.params.get('status') ?? '';
  const query = useOnboardings({ q, status, page: list.page });
  const picked = query.data?.items.find((row) => row.id === selection);
  return (
    <>
      <Heading
        title="İşe giriş"
        description="Yeni çalışanların oryantasyon görevlerini ve hedef tarihlerini izleyin."
      >
        {managesHr(user.role) && (
          <AddButton label="Süreç başlat" onClick={() => list.set('yeni', '1')} />
        )}
      </Heading>
      <section className="panel">
        <div className="filters">
          <SearchBox
            value={q}
            onChange={(v) => list.set('q', v)}
            placeholder="Personel veya departman ara…"
          />
          <SelectFilter
            label="Tüm süreçler"
            value={status}
            onChange={(v) => list.set('status', v)}
            options={opts(['open', 'done'])}
          />
        </div>
        <Result query={query}>
          {(rows) => (
            <Table
              data={rows}
              rowKey={(v) => v.id}
              onPage={(p) => list.set('page', String(p))}
              columns={[
                {
                  name: 'Personel',
                  cell: (v) => (
                    <button className="cell-main" onClick={() => select(v.id)}>
                      <Avatar name={v.employeeName} />
                      <span>
                        <b>{v.employeeName}</b>
                        <small>{v.departmentName}</small>
                      </span>
                    </button>
                  ),
                },
                { name: 'Hedef tarih', cell: (v) => formatDate(v.dueDate) },
                {
                  name: 'İlerleme',
                  cell: (v) => (
                    <Steps finished={v.tasks.filter((t) => t.done).length} total={v.tasks.length} />
                  ),
                },
                {
                  name: 'Durum',
                  cell: (v) => <Badge status={v.tasks.every((t) => t.done) ? 'done' : 'open'} />,
                },
              ]}
            />
          )}
        </Result>
      </section>
      {picked && <TaskList key={picked.id} job={picked} close={() => select(null)} />}
      {list.params.has('yeni') && managesHr(user.role) && (
        <OnboardingForm close={() => list.set('yeni', '')} />
      )}
    </>
  );
}
function TaskList({ job, close }: { job: Onboarding; close: () => void }) {
  const user = useActor();
  const mutation = useAction((task: { id: number; done: boolean }) =>
    write('/hr/onboardings/' + job.id + '/tasks/' + task.id, { done: task.done }, 'PUT'),
  );
  return (
    <Modal
      title="İşe giriş görevleri"
      description={job.employeeName + ' · ' + job.departmentName}
      close={close}
    >
      <div className="task-list">
        {job.tasks.map((task) => (
          <label key={task.id}>
            <input
              type="checkbox"
              checked={task.done}
              disabled={!managesHr(user.role) || mutation.isPending}
              onChange={(e) => mutation.mutate({ id: task.id, done: e.target.checked })}
            />
            {task.label}
          </label>
        ))}
      </div>
      <ErrorLine error={mutation.error} />
    </Modal>
  );
}
export function OrganizationPage() {
  const user = useActor(),
    refs = useLookups(),
    [edit, setEdit] = useState<Department | 'new' | null>(null),
    [query, setQuery] = useState('');
  return (
    <>
      <Heading title="Organizasyon" description="Birimlerin hiyerarşisi ve aktif personel dağılımı.">
        {managesHr(user.role) && <AddButton label="Yeni birim" onClick={() => setEdit('new')} />}
      </Heading>
      <section className="panel">
        <div className="filters">
          <SearchBox value={query} onChange={setQuery} placeholder="Birim adı ara…" />
        </div>
        <Result query={refs}>
          {({ departments }) => {
            const matches = (d: Department) =>
              d.name.toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr'));
            const tree = (parent: number | null, depth = 0): React.ReactNode =>
              departments
                .filter((d) => (query ? matches(d) : d.parentId === parent))
                .map((d) => (
                  <div key={d.id} className="org-branch">
                    <div
                      className="org-row"
                      style={{ paddingInlineStart: 'min(' + depth * 1.8 + 'rem, 18vw)' }}
                    >
                      <span className="icon-tile teal">
                        {depth ? <GitBranch size={18} /> : <Building2 size={18} />}
                      </span>
                      <Link to={'/personel?departmentId=' + d.id + '&status=active'}>
                        <b>{d.name}</b>
                        <small>{d.activeCount} aktif personel</small>
                      </Link>
                      {managesHr(user.role) && (
                        <button
                          className="icon-btn"
                          aria-label={d.name + ' birimini düzenle'}
                          onClick={() => setEdit(d)}
                        >
                          <FilePenLine size={17} />
                        </button>
                      )}
                    </div>
                    {!query && tree(d.id, depth + 1)}
                  </div>
                ));
            return (
              <div className="org-tree">
                {departments.some(matches) ? tree(null) : <Empty title="Birim bulunamadı" />}
                {edit && (
                  <DepartmentForm
                    choices={departments}
                    initial={edit === 'new' ? undefined : edit}
                    close={() => setEdit(null)}
                  />
                )}
              </div>
            );
          }}
        </Result>
      </section>
    </>
  );
}
