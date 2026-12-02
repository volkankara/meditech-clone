import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Archive,
  ChevronLeft,
  ClipboardCheck,
  Download,
  FileText,
  FolderTree,
  GitPullRequest,
  History,
  LockKeyhole,
  Plus,
  Send,
  Upload,
} from 'lucide-react';
import { accessNames, managesDocs } from '@portal/contracts';
import { useActor, useLookups, write } from '../../shared/api';
import {
  Badge,
  Button,
  Confirm,
  DecisionDialog,
  Empty,
  ErrorLine,
  formatDate,
  Heading,
  PanelHead,
  Result,
  SearchBox,
  SelectFilter,
  statusLabel,
  Table,
  useListParams,
} from '../../shared/ui';
import { downloadUrl, useDocument, useDocuments } from './api';
import { AccessForm, Categories, DocumentForm } from './forms';

export function DocumentsPage({ archived = false }: { archived?: boolean }) {
  const user = useActor(),
    list = useListParams(),
    refs = useLookups(),
    [categories, showCategories] = useState(false);
  const q = list.params.get('q') ?? '',
    status = list.params.get('status') ?? '',
    categoryId = list.params.get('categoryId') ?? '';
  const query = useDocuments({ q, status, categoryId, page: list.page }, archived);
  const root = archived ? '/dokumanlar/dijital-arsiv' : '/dokumanlar';
  return (
    <>
      <Heading
        title={archived ? 'Dijital Belge Arşivi' : 'Genel Dokümanlar'}
        description={
          archived
            ? 'Arşivlenen dokümanları bulun, sürümlerini inceleyin ve dosyalarını indirin.'
            : 'Kurum dokümanları, yayındaki sürümler ve inceleme süreçleri.'
        }
      >
        {!archived && managesDocs(user.role) && (
          <>
            <Button tone="outline" onClick={() => showCategories(true)}>
              <FolderTree size={17} />
              Kategoriler
            </Button>
            <Button onClick={() => list.set('yeni', '1')}>
              <Plus size={17} />
              Yeni doküman
            </Button>
          </>
        )}
      </Heading>
      <section className="panel">
        <div className="filters">
          <SearchBox
            value={q}
            onChange={(v) => list.set('q', v)}
            placeholder="Doküman veya kategori ara…"
          />
          <SelectFilter
            label="Tüm kategoriler"
            value={categoryId}
            onChange={(v) => list.set('categoryId', v)}
            options={(refs.data?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name }))}
          />
          <SelectFilter
            label="Tüm durumlar"
            value={status}
            onChange={(v) => list.set('status', v)}
            options={['draft', 'review', 'published', 'rejected'].map((value) => ({
              value,
              label: statusLabel(value),
            }))}
          />
        </div>
        <ErrorLine error={refs.error} />
        <Result query={query}>
          {(rows) =>
            archived && rows.total === 0 && !q && !categoryId && !status ? (
              <Empty title="Arşivde doküman yok">
                <Link className="text-link" to="/dokumanlar">
                  Genel Dokümanları aç
                </Link>
              </Empty>
            ) : (
              <Table
                data={rows}
                rowKey={(v) => v.id}
                onPage={(p) => list.set('page', String(p))}
                columns={[
                  {
                    name: 'Doküman',
                    cell: (v) => (
                      <Link className="cell-main" to={root + '/' + v.id}>
                        <span className="icon-tile blue">
                          <FileText size={19} />
                        </span>
                        <span>
                          <b>{v.title}</b>
                          <small>{v.categoryName}</small>
                        </span>
                      </Link>
                    ),
                  },
                  { name: 'Sürüm', cell: (v) => <span className="version">v{v.version}</span> },
                  { name: 'Erişim', cell: (v) => accessNames[v.access] },
                  { name: 'Güncelleme', cell: (v) => formatDate(v.updatedAt) },
                  { name: 'Durum', cell: (v) => <Badge status={v.state} /> },
                ]}
              />
            )
          }
        </Result>
      </section>
      {!archived && list.params.has('yeni') && managesDocs(user.role) && (
        <DocumentForm close={() => list.set('yeni', '')} />
      )}{' '}
      {categories && <Categories close={() => showCategories(false)} />}
    </>
  );
}
type Action = 'version' | 'access' | 'archive' | 'restore' | 'submit' | 'approve' | 'reject' | null;
export function DocumentPage({ archived = false }: { archived?: boolean }) {
  const id = Number(useParams().id),
    query = useDocument(id, archived),
    navigate = useNavigate(),
    [action, set] = useState<Action>(null);
  const close = () => set(null);
  return (
    <>
      <Link className="back-link" to={archived ? '/dokumanlar/dijital-arsiv' : '/dokumanlar'}>
        <ChevronLeft size={16} />
        {archived ? 'Dijital Belge Arşivi' : 'Genel Dokümanlar'}
      </Link>
      <Result query={query}>
        {(doc) => (
          <>
            <Heading
              title={doc.title}
              description={doc.categoryName + ' · Doküman ' + String(doc.id).padStart(4, '0')}
            >
              <Badge status={doc.state} />
            </Heading>
            <section className="panel detail">
              <div className="profile-strip">
                <span className="icon-tile teal">
                  <FileText size={22} />
                </span>
                <div>
                  <h2>Doküman bilgileri</h2>
                  <span>Sürüm {doc.version}</span>
                </div>
              </div>
              <p className="detail-copy">{doc.description || 'Açıklama girilmedi.'}</p>
              <dl className="details-grid">
                <div>
                  <dt>Doküman sahibi</dt>
                  <dd>{doc.ownerName}</dd>
                </div>
                <div>
                  <dt>Erişim kapsamı</dt>
                  <dd>
                    {accessNames[doc.access]}
                    {doc.departmentName && ' · ' + doc.departmentName}
                  </dd>
                </div>
                <div>
                  <dt>Son işlem</dt>
                  <dd>{formatDate(doc.updatedAt, true)}</dd>
                </div>
                <div>
                  <dt>Yayındaki sürüm</dt>
                  <dd>{doc.publishedVersion ? 'v' + doc.publishedVersion : 'Henüz yayımlanmadı'}</dd>
                </div>
              </dl>
              <div className="detail-actions">
                {archived && doc.canEdit && (
                  <Button tone="outline" onClick={() => set('restore')}>
                    <Archive size={16} />
                    Arşivden çıkar
                  </Button>
                )}
                {!archived && doc.canEdit && (
                  <>
                    <Button tone="quiet" onClick={() => set('access')}>
                      <LockKeyhole size={16} />
                      Erişim
                    </Button>
                    {doc.state !== 'review' && (
                      <>
                        <Button tone="quiet" onClick={() => set('archive')}>
                          <Archive size={16} />
                          Arşivle
                        </Button>
                        <Button tone="outline" onClick={() => set('version')}>
                          <Upload size={16} />
                          Yeni sürüm
                        </Button>
                      </>
                    )}
                  </>
                )}
                {doc.canSubmit && (
                  <Button onClick={() => set('submit')}>
                    <Send size={16} />
                    Onaya gönder
                  </Button>
                )}
                {doc.canReview && (
                  <>
                    <Button tone="outline" onClick={() => set('reject')}>
                      <GitPullRequest size={16} />
                      Reddet
                    </Button>
                    <Button onClick={() => set('approve')}>
                      <ClipboardCheck size={16} />
                      Onayla ve yayımla
                    </Button>
                  </>
                )}
              </div>
            </section>
            <section className="panel mt-5">
              <PanelHead title="Sürüm geçmişi" icon={History} />
              <ol className="history">
                {doc.versions.map((v) => (
                  <li key={v.version}>
                    <span className="version">v{v.version}</span>
                    <div className="history-main">
                      <strong>{v.title}</strong>
                      <span>
                        {v.authorName} · {formatDate(v.createdAt)} · {v.categoryName}
                      </span>
                      {v.note && <p>{v.note}</p>}
                      {v.decidedBy && (
                        <p>
                          Karar · {v.decidedBy}
                          {v.decidedAt && ' · ' + formatDate(v.decidedAt)}
                          {v.decisionNote ? ' · ' + v.decisionNote : ''}
                        </p>
                      )}
                      <a className="text-link" href={downloadUrl(id, v.version, archived)} download>
                        <Download size={15} />
                        {v.fileName} ({Math.max(1, Math.ceil(v.bytes / 1024))} KB)
                      </a>
                    </div>
                    <Badge status={v.state} />
                  </li>
                ))}
              </ol>
            </section>
            {action === 'version' && <DocumentForm doc={doc} close={close} />}{' '}
            {action === 'access' && <AccessForm doc={doc} close={close} />}
            {action === 'submit' && (
              <Confirm
                title="Sürüm onaya gönderilsin mi?"
                body={'v' + doc.version + ' bağımsız bir inceleyicinin onayına sunulacak.'}
                label="Onaya gönder"
                close={close}
                action={() => write('/documents/' + id + '/submit', { expectedVersion: doc.version })}
              />
            )}
            {action === 'archive' && (
              <Confirm
                title="Doküman arşivlensin mi?"
                body="Doküman, sürüm geçmişiyle birlikte Dijital Belge Arşivine taşınacak."
                label="Arşivle"
                danger
                close={close}
                action={async () => {
                  await write('/documents/' + id + '/archive', { expectedVersion: doc.version });
                  navigate('/dokumanlar', { replace: true });
                }}
              />
            )}
            {action === 'restore' && (
              <Confirm
                title="Doküman arşivden çıkarılsın mı?"
                body="Doküman aynı sürümleri ve erişim kapsamıyla Genel Dokümanlara dönecek."
                label="Arşivden çıkar"
                close={close}
                action={async () => {
                  await write('/documents/archive/' + id + '/restore', {});
                  navigate('/dokumanlar/' + id, { replace: true });
                }}
              />
            )}
            {(action === 'approve' || action === 'reject') && (
              <DecisionDialog
                mode={action}
                title={action === 'approve' ? 'Sürümü onayla ve yayımla' : 'Sürümü reddet'}
                close={close}
                action={(value) =>
                  write('/documents/' + id + '/decision', { ...value, expectedVersion: doc.version })
                }
              />
            )}
          </>
        )}
      </Result>
    </>
  );
}
