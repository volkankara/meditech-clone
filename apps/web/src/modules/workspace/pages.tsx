import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  ClipboardCheck,
  CalendarClock,
  ChevronRight,
  ChartPie,
  FileText,
  ArrowUpRight,
  UserRoundPlus,
  type LucideIcon,
} from 'lucide-react';
import {
  approval,
  employee,
  roleNames,
  leaveNames,
  overview,
  pageOf,
  type Approval,
  type Department,
} from '@portal/contracts';
import { useLeaves } from '../hr/api';
import { queryString, useActor, useRead } from '../../shared/api';
import {
  Avatar,
  Empty,
  formatDate,
  Heading,
  Result,
  SearchBox,
  SelectFilter,
  Table,
  useListParams,
} from '../../shared/ui';

export const approvalLink = (row: Approval) =>
  (row.kind === 'leave' ? '/izinler/' : '/dokumanlar/') + row.id;
function ApprovalType({ kind }: { kind: Approval['kind'] }) {
  return (
    <span className={'type-tag ' + (kind === 'leave' ? 'type-leave' : 'type-doc')}>
      {kind === 'leave' ? 'İzin' : 'Doküman'}
    </span>
  );
}
function ApprovalList({ rows }: { rows: Approval[] }) {
  return rows.length ? (
    <ul className="approval-list">
      {rows.map((row) => (
        <li key={row.kind + row.id}>
          <Link to={approvalLink(row)}>
            <span className={'icon-tile ' + (row.kind === 'leave' ? 'amber' : 'blue')}>
              {row.kind === 'leave' ? <CalendarClock size={18} /> : <FileText size={18} />}
            </span>
            <span className="list-title">
              <b>{row.title}</b>
              <small>{row.person}</small>
            </span>
            <ApprovalType kind={row.kind} />
            <ChevronRight size={16} className="row-chevron" />
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <Empty title="Bekleyen onayınız yok" />
  );
}
const colors = ['#5573cb', '#98c76e', '#f9c75e', '#ee747c', '#6ebed7', '#a274b6'];
function Distribution({ rows }: { rows: Department[] }) {
  const sorted = [...rows]
    .filter((x) => x.activeCount > 0)
    .sort((a, b) => b.activeCount - a.activeCount || a.name.localeCompare(b.name, 'tr'));
  const total = sorted.reduce((n, row) => n + row.activeCount, 0);
  const top = sorted.slice(0, 5).map((d) => ({ name: d.name, count: d.activeCount, id: d.id }));
  if (sorted.length > 5)
    top.push({ name: 'Diğer', count: sorted.slice(5).reduce((n, d) => n + d.activeCount, 0), id: 0 });
  let running = 0;
  const gradient = top
    .map((row, i) => {
      const start = running;
      running += (row.count / total) * 100;
      return colors[i] + ' ' + start + '% ' + running + '%';
    })
    .join(', ');
  if (!total) return <Empty title="Aktif personel bulunamadı" />;
  return (
    <div className="distribution">
      <div
        className="ring"
        role="img"
        aria-label={total + ' aktif personelin departmanlara göre dağılımı'}
        style={{ background: 'conic-gradient(from -90deg, ' + gradient + ')' }}
      >
        <div>
          <strong>{total}</strong>
          <small>personel</small>
        </div>
      </div>
      <ul>
        {top.map((row, i) => (
          <li key={row.name}>
            <i style={{ background: colors[i] }} />
            <Link to={row.id ? '/personel?status=active&departmentId=' + row.id : '/organizasyon'}>
              {row.name}
            </Link>
            <b>{row.count}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
function HomeCard({
  title,
  icon: Icon,
  to,
  action,
  children,
}: {
  title: string;
  icon: LucideIcon;
  to: string;
  action: string;
  children: ReactNode;
}) {
  return (
    <section className="home-card">
      <h2>
        <span className="home-icon">
          <Icon size={17} aria-hidden="true" />
        </span>
        {title}
      </h2>
      {children}
      <Link className="home-card-link" to={to}>
        {action}
        <ChevronRight size={15} />
      </Link>
    </section>
  );
}
function ProfileCard() {
  const user = useActor();
  const card = useRead('/hr/employees/' + user.employeeId, employee, !!user.employeeId);
  const org = user.organizations.find((o) => o.id === user.organizationId);
  return (
    <section className="home-card home-profile" aria-label="Profilim">
      <div className="profile-intro">
        <div>
          <h2>{user.name}</h2>
          <p>{roleNames[user.role]}</p>
        </div>
        <Avatar name={user.name} />
      </div>
      <dl>
        <div>
          <dt>Kurum</dt>
          <dd>{org?.name}</dd>
        </div>
        {card.data && (
          <>
            <div>
              <dt>Departman</dt>
              <dd>{card.data.departmentName}</dd>
            </div>
            <div>
              <dt>İşe giriş</dt>
              <dd>{formatDate(card.data.startDate)}</dd>
            </div>
          </>
        )}
      </dl>
      {user.employeeId && (
        <Link className="home-card-link" to={'/personel/' + user.employeeId}>
          Personel kartım
          <ChevronRight size={15} />
        </Link>
      )}
    </section>
  );
}
function LeaveSummary() {
  const list = useLeaves({ status: 'pending', size: 4 });
  return (
    <HomeCard
      title="İzin bilgileri"
      icon={CalendarClock}
      to="/izinler?status=pending"
      action="İzin taleplerini gör"
    >
      <Result query={list}>
        {(data) => (
          <>
            <div className="home-total">
              <strong>{data.total}</strong>
              <span>Onay bekleyen talep</span>
            </div>
            {data.items.length > 0 && (
              <ul className="home-rows">
                {data.items.map((r) => (
                  <li key={r.id}>
                    <Link to={'/izinler/' + r.id}>
                      <span className="home-row-text">
                        <b>{r.employeeName}</b>
                        <small>{leaveNames[r.type]}</small>
                      </span>
                      <time dateTime={r.startDate}>{formatDate(r.startDate)}</time>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Result>
    </HomeCard>
  );
}
export function OverviewPage() {
  const query = useRead('/overview', overview);
  useEffect(() => {
    document.title = 'Ana sayfa · Buray Portal';
  }, []);
  return (
    <>
      <h1 className="sr-only">Ana sayfa</h1>
      <Result query={query}>
        {(data) => (
          <div className="home-board">
            <div className="home-column">
              <ProfileCard />
              <HomeCard
                title="Çalışan dağılımı"
                icon={ChartPie}
                to="/personel?status=active"
                action="Çalışanları gör"
              >
                <Distribution rows={data.departments} />
              </HomeCard>
            </div>
            <div className="home-column">
              <LeaveSummary />
              <HomeCard
                title="İşe giriş"
                icon={UserRoundPlus}
                to="/ise-giris?status=open"
                action="Görevleri gör"
              >
                <div className="home-total">
                  <strong>{data.openOnboardings}</strong>
                  <span>Devam eden süreç</span>
                </div>
              </HomeCard>
            </div>
            <div className="home-column">
              <HomeCard
                title="Onay bekleyenler"
                icon={ClipboardCheck}
                to="/onaylar"
                action={'Onay merkezine git (' + data.approvalsTotal + ')'}
              >
                <ApprovalList rows={data.approvals} />
              </HomeCard>
              <HomeCard
                title="Güncel dokümanlar"
                icon={BookOpen}
                to="/dokumanlar?status=published"
                action={data.publishedDocuments + ' yayımlanmış dokümanı gör'}
              >
                {data.recentDocuments.length ? (
                  <ul className="home-rows">
                    {data.recentDocuments.map((d) => (
                      <li key={d.id}>
                        <Link to={'/dokumanlar/' + d.id}>
                          <span className="home-row-text">
                            <b>{d.title}</b>
                            <small>
                              {d.categoryName} · Sürüm {d.version}
                            </small>
                          </span>
                          <ArrowUpRight size={15} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty title="Görüntülenebilir doküman yok" />
                )}
              </HomeCard>
            </div>
          </div>
        )}
      </Result>
    </>
  );
}
export function ApprovalsPage() {
  const list = useListParams(),
    q = list.params.get('q') ?? '',
    kind = list.params.get('kind') ?? '';
  const data = useRead('/approvals' + queryString({ q, kind, page: list.page }), pageOf(approval));
  return (
    <>
      <Heading
        title="Onay merkezi"
        description="Kararınızı bekleyen izin talepleri ve doküman sürümleri."
      />
      <section className="panel">
        <div className="filters">
          <SearchBox value={q} onChange={(v) => list.set('q', v)} placeholder="Talep veya kişi ara…" />
          <SelectFilter
            label="Tüm işlem türleri"
            value={kind}
            onChange={(v) => list.set('kind', v)}
            options={[
              { value: 'leave', label: 'İzin' },
              { value: 'document', label: 'Doküman' },
            ]}
          />
        </div>
        <Result query={data}>
          {(rows) => (
            <Table
              data={rows}
              rowKey={(v) => v.kind + v.id}
              onPage={(p) => list.set('page', String(p))}
              columns={[
                {
                  name: 'İşlem',
                  cell: (v) => (
                    <Link className="cell-main" to={approvalLink(v)}>
                      <span className={'icon-tile ' + (v.kind === 'leave' ? 'amber' : 'blue')}>
                        {v.kind === 'leave' ? <CalendarClock size={18} /> : <FileText size={18} />}
                      </span>
                      <b>{v.title}</b>
                    </Link>
                  ),
                },
                { name: 'Tür', cell: (v) => <ApprovalType kind={v.kind} /> },
                { name: 'İlgili kişi', cell: (v) => v.person },
                { name: 'Talep tarihi', cell: (v) => formatDate(v.createdAt) },
                {
                  name: 'İnceleme',
                  cell: (v) => (
                    <Link className="text-link" to={approvalLink(v)}>
                      İncele
                      <ChevronRight size={15} />
                    </Link>
                  ),
                },
              ]}
            />
          )}
        </Result>
      </section>
    </>
  );
}
