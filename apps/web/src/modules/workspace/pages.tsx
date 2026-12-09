import { Link, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  ClipboardCheck,
  CalendarClock,
  ChevronRight,
  FilePlus2,
  FileText,
  Plus,
  Users,
  UserRoundPlus,
  type LucideIcon,
} from 'lucide-react';
import {
  approval,
  managesDocs,
  managesHr,
  overview,
  pageOf,
  type Approval,
  type Department,
} from '@portal/contracts';
import { queryString, useActor, useRead } from '../../shared/api';
import {
  Badge,
  Button,
  Empty,
  formatDate,
  Heading,
  Menu,
  PanelHead,
  Result,
  SearchBox,
  SelectFilter,
  Table,
  useListParams,
} from '../../shared/ui';

function QuickAdd() {
  const user = useActor(),
    go = useNavigate();
  const options = [
    { name: 'Ramak kala bildir', icon: ClipboardCheck, action: () => go('/isg') },
    ...(managesHr(user.role)
      ? [{ name: 'Personel ekle', icon: UserRoundPlus, action: () => go('/personel?yeni=1') }]
      : []),
    ...(managesHr(user.role) || user.employeeId
      ? [{ name: 'İzin talebi oluştur', icon: CalendarClock, action: () => go('/izinler?yeni=1') }]
      : []),
    ...(managesDocs(user.role)
      ? [{ name: 'Doküman yükle', icon: FilePlus2, action: () => go('/dokumanlar?yeni=1') }]
      : []),
  ];
  return options.length ? (
    <Menu
      trigger={
        <Button>
          <Plus size={18} />
          Yeni işlem
        </Button>
      }
      items={options}
    />
  ) : null;
}
function Metric({
  label,
  value,
  icon: Icon,
  color,
  link,
  hint,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  color: string;
  link: string;
  hint: string;
}) {
  return (
    <Link className={'metric metric-' + color} to={link}>
      <div className="metric-top">
        <span className={'icon-tile ' + color}>
          <Icon size={19} />
        </span>
        <span>{label}</span>
      </div>
      <strong>{value}</strong>
      <small>{hint}</small>
    </Link>
  );
}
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
const colors = ['#268675', '#6daaa0', '#89a9c2', '#c3ac75', '#b6b1c9', '#d5ddd9'];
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
export function OverviewPage() {
  const user = useActor(),
    query = useRead('/overview', overview);
  const welcome = 'Hoş geldin, ' + user.name.split(' ')[0] + '.';
  const summary = query.data
    ? query.data.approvalsTotal
      ? ' Kararını bekleyen ' + query.data.approvalsTotal + ' işlem var.'
      : ' Bekleyen onay işlemin yok.'
    : '';
  return (
    <>
      <Heading title="Genel bakış" description={welcome + summary}>
        <QuickAdd />
      </Heading>
      <Result query={query}>
        {(data) => (
          <>
            <div className="metrics">
              <Metric
                label="Aktif personel"
                value={data.activeEmployees}
                icon={Users}
                color="teal"
                link="/personel?status=active"
                hint={data.departments.filter((d) => d.activeCount).length + ' birimde görev alıyor'}
              />
              <Metric
                label="Bekleyen izin"
                value={data.pendingLeaves}
                icon={CalendarClock}
                color="amber"
                link="/izinler?status=pending"
                hint="Onay sürecinde"
              />
              <Metric
                label="İşe giriş"
                value={data.openOnboardings}
                icon={UserRoundPlus}
                color="violet"
                link="/ise-giris?status=open"
                hint="Devam eden süreç"
              />
              <Metric
                label="Yayındaki doküman"
                value={data.publishedDocuments}
                icon={BookOpen}
                color="blue"
                link="/dokumanlar?status=published"
                hint="Yayımlanmış kayıt"
              />
            </div>
            <div className="dashboard-pair">
              <section className="panel">
                <div className="panel-heading">
                  <h2>
                    Onay bekleyenler <span className="count-badge">{data.approvalsTotal}</span>
                  </h2>
                  <Link to="/onaylar" className="text-link">
                    Tümünü gör
                    <ChevronRight size={15} />
                  </Link>
                </div>
                <ApprovalList rows={data.approvals} />
              </section>
              <section className="panel">
                <PanelHead title="Departman dağılımı" action="Organizasyon" to="/organizasyon" />
                <Distribution rows={data.departments} />
              </section>
            </div>
            <section className="panel">
              <PanelHead title="Son güncellenen dokümanlar" to="/dokumanlar" action="Kütüphaneye git" />
              {data.recentDocuments.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Doküman adı</th>
                        <th>Kategori</th>
                        <th>Sürüm</th>
                        <th>Son işlem</th>
                        <th>Durum</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentDocuments.map((doc) => (
                        <tr key={doc.id}>
                          <td>
                            <Link className="cell-main" to={'/dokumanlar/' + doc.id}>
                              <span className="doc-icon">
                                <FileText size={19} />
                              </span>
                              <b>{doc.title}</b>
                            </Link>
                          </td>
                          <td>{doc.categoryName}</td>
                          <td>
                            <span className="version">v{doc.version}</span>
                          </td>
                          <td>{formatDate(doc.updatedAt)}</td>
                          <td>
                            <Badge status={doc.state} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="Görüntülenebilir doküman yok" />
              )}
            </section>
          </>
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
