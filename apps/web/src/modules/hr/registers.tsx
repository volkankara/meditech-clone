import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import type { z } from 'zod';
import {
  assignmentInput,
  assignmentRow,
  blacklistInput,
  blacklistRow,
  liftInput,
  managesHr,
  pageOf,
  sgkInput,
  sgkNames,
  sgkRow,
} from '@portal/contracts';
import { queryString, useAction, useActor, useRead, write } from '../../shared/api';
import {
  Button,
  Confirm,
  ErrorLine,
  Field,
  Footer,
  formatDate,
  Heading,
  Modal,
  useListParams,
} from '../../shared/ui';
import { RegisterPanel, StateFilter, todayInIstanbul } from '../../shared/register-panel';
import { EmployeeSelect } from './forms';

function NewButton({ label, open }: { label: string; open: () => void }) {
  return (
    <Button onClick={open}>
      <Plus size={17} />
      {label}
    </Button>
  );
}
function AssignmentForm({ close }: { close: () => void }) {
  type Input = z.infer<typeof assignmentInput>;
  const form = useForm<Input>({
      resolver: zodResolver(assignmentInput),
      defaultValues: {
        employeeId: 0,
        unit: '',
        duty: '',
        startDate: todayInIstanbul(),
        endDate: todayInIstanbul(),
      },
    }),
    e = form.formState.errors;
  const add = useAction((v: Input) => write('/hr/assignments', v), close);
  return (
    <Modal title="Çalışan görevlendir" close={close}>
      <form onSubmit={form.handleSubmit((v) => add.mutate(v))}>
        <EmployeeSelect
          value={form.watch('employeeId')}
          set={(v) => form.setValue('employeeId', v)}
          error={e.employeeId && 'Personel seçin.'}
        />
        <Field label="Görev yeri veya birim" error={e.unit?.message}>
          <input {...form.register('unit')} />
        </Field>
        <Field label="Görev" error={e.duty?.message}>
          <input {...form.register('duty')} />
        </Field>
        <div className="form-grid">
          <Field label="Başlangıç" error={e.startDate?.message}>
            <input type="date" {...form.register('startDate')} />
          </Field>
          <Field label="Bitiş" error={e.endDate?.message}>
            <input type="date" {...form.register('endDate')} />
          </Field>
        </div>
        <ErrorLine error={add.error} />
        <Footer close={close} pending={add.isPending} />
      </form>
    </Modal>
  );
}
export function AssignmentsPage() {
  const user = useActor(),
    list = useListParams(),
    [newRow, open] = useState(false),
    [closing, setClosing] = useState<z.infer<typeof assignmentRow> | null>(null);
  const data = useRead(
    '/hr/assignments' +
      queryString({
        q: list.params.get('q') ?? '',
        state: list.params.get('state') ?? '',
        page: list.page,
      }),
    pageOf(assignmentRow),
  );
  return (
    <>
      <Heading
        title="Çalışan Görevlendirme"
        description="Personelin görevini, görev yerini ve tarih aralığını izleyin."
      >
        {managesHr(user.role) && <NewButton label="Görevlendir" open={() => open(true)} />}
      </Heading>
      <RegisterPanel
        list={list}
        query={data}
        search="Personel, görev veya yer ara…"
        emptyTitle="Görevlendirme kaydı yok"
        filters={<StateFilter list={list} labels={{ open: 'Açık', closed: 'Tamamlandı' }} />}
        rowKey={(r) => r.id}
        columns={[
          { name: 'Personel', cell: (r) => <b>{r.employeeName}</b> },
          { name: 'Görev yeri', cell: (r) => r.unit },
          { name: 'Görev', cell: (r) => r.duty },
          {
            name: 'Tarih aralığı',
            cell: (r) => formatDate(r.startDate) + ' – ' + formatDate(r.endDate),
          },
          { name: 'Durum', cell: (r) => (r.closed ? 'Tamamlandı' : 'Açık') },
          {
            name: 'İşlem',
            cell: (r) =>
              !r.closed && managesHr(user.role) ? (
                <Button tone="quiet" onClick={() => setClosing(r)}>
                  Tamamla
                </Button>
              ) : (
                '—'
              ),
          },
        ]}
      />
      {newRow && <AssignmentForm close={() => open(false)} />}{' '}
      {closing && (
        <Confirm
          title="Görevlendirme tamamlansın mı?"
          body={closing.employeeName + ' · ' + closing.duty}
          label="Tamamla"
          close={() => setClosing(null)}
          action={() => write('/hr/assignments/' + closing.id + '/finish', {})}
        />
      )}
    </>
  );
}
function BlacklistForm({ close }: { close: () => void }) {
  type Input = z.infer<typeof blacklistInput>;
  const form = useForm<Input>({
      resolver: zodResolver(blacklistInput),
      defaultValues: { name: '', reference: '', reason: '', since: todayInIstanbul() },
    }),
    e = form.formState.errors;
  const action = useAction((v: Input) => write('/hr/blacklist', v), close);
  return (
    <Modal title="Kara liste kaydı ekle" close={close}>
      <form onSubmit={form.handleSubmit((v) => action.mutate(v))}>
        <Field label="Ad soyad" error={e.name?.message}>
          <input {...form.register('name')} />
        </Field>
        <div className="form-grid">
          <Field label="Kurum içi referans" error={e.reference?.message}>
            <input {...form.register('reference')} />
          </Field>
          <Field label="Başlangıç tarihi" error={e.since?.message}>
            <input type="date" {...form.register('since')} />
          </Field>
        </div>
        <Field label="Kayıt gerekçesi" error={e.reason?.message}>
          <textarea rows={3} {...form.register('reason')} />
        </Field>
        <ErrorLine error={action.error} />
        <Footer close={close} pending={action.isPending} />
      </form>
    </Modal>
  );
}
function LiftForm({ row, close }: { row: z.infer<typeof blacklistRow>; close: () => void }) {
  const form = useForm<z.infer<typeof liftInput>>({
    resolver: zodResolver(liftInput),
    defaultValues: { note: '' },
  });
  const action = useAction(
    (v: z.infer<typeof liftInput>) => write('/hr/blacklist/' + row.id + '/lift', v),
    close,
  );
  return (
    <Modal title="Kara liste kaydını kapat" description={row.name + ' · ' + row.reference} close={close}>
      <form onSubmit={form.handleSubmit((v) => action.mutate(v))}>
        <Field label="Kapatma gerekçesi" error={form.formState.errors.note?.message}>
          <textarea rows={3} {...form.register('note')} />
        </Field>
        <ErrorLine error={action.error} />
        <Footer close={close} pending={action.isPending} label="Kaydı kapat" />
      </form>
    </Modal>
  );
}
export function BlacklistPage() {
  const list = useListParams(),
    [adding, add] = useState(false),
    [closing, close] = useState<z.infer<typeof blacklistRow> | null>(null);
  const data = useRead(
    '/hr/blacklist' +
      queryString({
        q: list.params.get('q') ?? '',
        state: list.params.get('state') ?? '',
        page: list.page,
      }),
    pageOf(blacklistRow),
  );
  return (
    <>
      <Heading
        title="Kara Liste"
        description="İK kayıtlarını gerekçeleri, sorumluları ve kapatma geçmişiyle inceleyin."
      >
        <NewButton label="Kayıt ekle" open={() => add(true)} />
      </Heading>
      <RegisterPanel
        list={list}
        query={data}
        search="Ad soyad veya referans ara…"
        emptyTitle="Kara liste kaydı yok"
        emptyDescription="Kayıt ekle ile gerekçe ve kurum içi referans girebilirsiniz."
        filters={<StateFilter list={list} labels={{ open: 'Açık', closed: 'Kapatıldı' }} />}
        rowKey={(r) => r.id}
        columns={[
          {
            name: 'Kişi',
            cell: (r) => (
              <span className="register-name">
                <b>{r.name}</b>
                <small>{r.reference}</small>
              </span>
            ),
          },
          { name: 'Gerekçe', cell: (r) => r.reason },
          { name: 'Başlangıç', cell: (r) => formatDate(r.since) },
          { name: 'Kaydeden', cell: (r) => r.enteredBy },
          {
            name: 'Durum',
            cell: (r) =>
              r.liftedAt ? (
                <span className="register-name">
                  Kapatıldı
                  <small>
                    {r.liftedBy} · {formatDate(r.liftedAt)} · {r.liftNote}
                  </small>
                </span>
              ) : (
                'Açık'
              ),
          },
          {
            name: 'İşlem',
            cell: (r) =>
              r.liftedAt ? (
                '—'
              ) : (
                <Button tone="quiet" onClick={() => close(r)}>
                  Kaydı kapat
                </Button>
              ),
          },
        ]}
      />
      {adding && <BlacklistForm close={() => add(false)} />}{' '}
      {closing && <LiftForm row={closing} close={() => close(null)} />}
    </>
  );
}
function SgkForm({ close }: { close: () => void }) {
  type Input = z.infer<typeof sgkInput>;
  const form = useForm<Input>({
      resolver: zodResolver(sgkInput),
      defaultValues: { employeeId: 0, status: 'pending', checkedOn: todayInIstanbul(), reference: '' },
    }),
    e = form.formState.errors;
  const action = useAction((v: Input) => write('/hr/sgk', v), close);
  return (
    <Modal title="SGK kontrol kaydı" close={close}>
      <form onSubmit={form.handleSubmit((v) => action.mutate(v))}>
        <EmployeeSelect
          value={form.watch('employeeId')}
          set={(v) => form.setValue('employeeId', v)}
          error={e.employeeId && 'Personel seçin.'}
        />
        <Field label="Kontrol tarihi" error={e.checkedOn?.message}>
          <input type="date" {...form.register('checkedOn')} />
        </Field>
        <Field label="Bildirilen durum">
          <select {...form.register('status')}>
            {Object.entries(sgkNames).map(([k, l]) => (
              <option value={k} key={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kaynak belge veya işlem referansı" error={e.reference?.message}>
          <input {...form.register('reference')} />
        </Field>
        <ErrorLine error={action.error} />
        <Footer close={close} pending={action.isPending} />
      </form>
    </Modal>
  );
}
export function SgkPage() {
  const list = useListParams(),
    [adding, add] = useState(false);
  const data = useRead(
    '/hr/sgk' +
      queryString({
        q: list.params.get('q') ?? '',
        status: list.params.get('status') ?? '',
        page: list.page,
      }),
    pageOf(sgkRow),
  );
  return (
    <>
      <Heading
        title="SGK kontrol kayıtları"
        description="İK tarafından girilen SGK kontrol kayıtlarında arama yapın. Canlı SGK hizmeti bağlı değil."
      >
        <NewButton label="Kontrol kaydet" open={() => add(true)} />
      </Heading>
      <RegisterPanel
        list={list}
        query={data}
        search="Ad, sicil veya belge referansı ara…"
        emptyTitle="SGK kontrol kaydı yok"
        emptyDescription="Kontrol kaydet ile kaynak belge referansını ekleyebilirsiniz."
        filters={<StateFilter list={list} labels={sgkNames} field="status" />}
        rowKey={(r) => r.id}
        columns={[
          {
            name: 'Personel',
            cell: (r) => (
              <span className="register-name">
                <b>{r.employeeName}</b>
                <small>{r.code}</small>
              </span>
            ),
          },
          { name: 'Kontrol tarihi', cell: (r) => formatDate(r.checkedOn) },
          { name: 'Bildirilen durum', cell: (r) => sgkNames[r.status] },
          { name: 'Belge referansı', cell: (r) => r.reference },
          { name: 'Kaydeden', cell: (r) => r.enteredBy },
        ]}
      />
      {adding && <SgkForm close={() => add(false)} />}
    </>
  );
}
