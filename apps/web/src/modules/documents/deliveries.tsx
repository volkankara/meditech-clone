import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Send } from 'lucide-react';
import type { z } from 'zod';
import { deliveryInput, deliveryRow, managesDocs, pageOf, recipientList } from '@portal/contracts';
import { queryString, useAction, useActor, useRead, write } from '../../shared/api';
import { RegisterPanel, StateFilter } from '../../shared/register-panel';
import {
  Button,
  Confirm,
  ErrorLine,
  Field,
  Footer,
  formatDate,
  Heading,
  Modal,
  Result,
  useListParams,
} from '../../shared/ui';
import { useDocuments } from './api';
import { FileLink } from './signatures';

type Input = z.infer<typeof deliveryInput>;
type Row = z.infer<typeof deliveryRow>;
function DeliveryForm({ close }: { close: () => void }) {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1),
    [person, setPerson] = useState('');
  const form = useForm<Input>({
    resolver: zodResolver(deliveryInput),
    defaultValues: { documentId: 0, version: 0, recipientId: 0, note: '' },
  });
  const docs = useDocuments({ q: search, status: 'published', page, size: 20 });
  const documentId = form.watch('documentId'),
    version = form.watch('version');
  const recipients = useRead(
    '/documents/recipients' + queryString({ documentId, version, q: person }),
    recipientList,
    documentId > 0,
  );
  const action = useAction((v: Input) => write('/documents/deliveries', v), close);
  const choose = (id: number, version: number) => {
    form.setValue('documentId', id);
    form.setValue('version', version);
    form.setValue('recipientId', 0);
    setPerson('');
  };
  const move = (p: number) => {
    setPage(p);
    choose(0, 0);
  };
  return (
    <Modal
      title="Belge teslim et"
      description="Seçilen sürüm, alıcının teslim listesine eklenir."
      close={close}
    >
      <form onSubmit={form.handleSubmit((v) => action.mutate(v))}>
        <Field label="Yayındaki belgelerde ara">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              move(1);
            }}
          />
        </Field>
        <Result query={docs}>
          {(data) => (
            <>
              <Field label="Belge ve sürüm" error={form.formState.errors.documentId && 'Belge seçin.'}>
                <select
                  value={documentId}
                  onChange={(e) => {
                    const doc = data.items.find((d) => d.id === Number(e.target.value));
                    choose(doc?.id ?? 0, doc?.version ?? 0);
                  }}
                >
                  <option value={0}>{data.total ? 'Belge seçin' : 'Yayında belge bulunamadı'}</option>
                  {data.items.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} · v{d.version}
                    </option>
                  ))}
                </select>
              </Field>
              {data.total > data.size && (
                <div className="picker-pages">
                  <Button tone="quiet" disabled={page === 1} onClick={() => move(page - 1)}>
                    Önceki
                  </Button>
                  <span>
                    {page} / {Math.ceil(data.total / data.size)}
                  </span>
                  <Button
                    tone="quiet"
                    disabled={page * data.size >= data.total}
                    onClick={() => move(page + 1)}
                  >
                    Sonraki
                  </Button>
                </div>
              )}
            </>
          )}
        </Result>
        {documentId > 0 && (
          <>
            <Field label="Alıcı ara">
              <input
                type="search"
                value={person}
                onChange={(e) => {
                  setPerson(e.target.value);
                  form.setValue('recipientId', 0);
                }}
              />
            </Field>
            <Result query={recipients}>
              {(people) => (
                <Field
                  label="Teslim alacak kişi"
                  error={form.formState.errors.recipientId && 'Alıcı seçin.'}
                >
                  <select {...form.register('recipientId', { valueAsNumber: true })}>
                    <option value={0}>
                      {people.length ? 'Alıcı seçin' : 'Erişimi olan alıcı bulunamadı'}
                    </option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </Result>
          </>
        )}
        <Field label="Teslim notu (isteğe bağlı)" error={form.formState.errors.note?.message}>
          <textarea rows={2} {...form.register('note')} />
        </Field>
        <ErrorLine error={action.error} />
        <Footer close={close} pending={action.isPending} label="Teslim et" />
      </form>
    </Modal>
  );
}
export function DeliveriesPage() {
  const list = useListParams(),
    user = useActor(),
    [adding, setAdding] = useState(false),
    [ack, setAck] = useState<Row | null>(null);
  const query = useRead(
    '/documents/deliveries' +
      queryString({
        page: list.page,
        q: list.params.get('q') ?? '',
        state: list.params.get('state') ?? '',
      }),
    pageOf(deliveryRow),
  );
  return (
    <>
      <Heading
        title="Teslim Edilen Belgeler"
        description="Gönderilen belge sürümlerini ve alıcıların teslim onaylarını izleyin."
      >
        {managesDocs(user.role) && (
          <Button onClick={() => setAdding(true)}>
            <Send size={16} />
            Belge teslim et
          </Button>
        )}
      </Heading>
      <RegisterPanel
        list={list}
        query={query}
        search="Belge, gönderen veya alıcı ara…"
        emptyTitle="Belge teslim kaydı yok"
        emptyDescription="Size açık teslimatlar, belge sürümü ve onay durumuyla burada listelenir."
        filters={
          <StateFilter list={list} labels={{ pending: 'Onay bekliyor', received: 'Teslim alındı' }} />
        }
        rowKey={(r) => r.id}
        columns={[
          {
            name: 'Belge',
            cell: (r) => (
              <span className="register-name">
                <b>{r.title}</b>
                <FileLink id={r.documentId} version={r.version} archived={r.archived} />
              </span>
            ),
          },
          { name: 'Gönderen', cell: (r) => r.sender },
          { name: 'Alıcı', cell: (r) => r.recipient },
          { name: 'Gönderim', cell: (r) => formatDate(r.sentAt, true) },
          { name: 'Teslim notu', cell: (r) => r.note || '—' },
          {
            name: 'Teslim durumu',
            cell: (r) =>
              r.acknowledgedAt ? (
                <span className="register-name">
                  Teslim alındı<small>{formatDate(r.acknowledgedAt, true)}</small>
                </span>
              ) : r.canAcknowledge ? (
                <Button tone="outline" onClick={() => setAck(r)}>
                  Teslim aldım
                </Button>
              ) : (
                'Onay bekliyor'
              ),
          },
        ]}
      />
      {adding && <DeliveryForm close={() => setAdding(false)} />}
      {ack && (
        <Confirm
          title="Belgeyi teslim aldınız mı?"
          body={ack.title + ' · v' + ack.version + ' için teslim alma tarihiniz kaydedilecek.'}
          label="Teslim aldım"
          close={() => setAck(null)}
          action={() => write('/documents/deliveries/' + ack.id + '/acknowledge', {})}
        />
      )}
    </>
  );
}
