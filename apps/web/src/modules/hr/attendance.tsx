import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Plus, Trash2 } from 'lucide-react';
import {
  attendanceInput,
  attendanceNames,
  attendanceRow,
  distributionRow,
  managesHr,
  pageOf,
  type Attendance,
} from '@portal/contracts';
import { useAction, useActor, useRead, queryString, write } from '../../shared/api';
import {
  Button,
  ErrorLine,
  Field,
  Footer,
  formatDate,
  Heading,
  Modal,
  useListParams,
} from '../../shared/ui';
import { RegisterPanel, StateFilter, durationText, todayInIstanbul } from '../../shared/register-panel';
import { EmployeeSelect } from './forms';

type Input = z.infer<typeof attendanceInput>;
function AttendanceForm({
  initial,
  month,
  close,
}: {
  initial?: Attendance;
  month: string;
  close: () => void;
}) {
  const today = todayInIstanbul();
  const form = useForm<Input>({
    resolver: zodResolver(attendanceInput),
    defaultValues: initial ?? {
      employeeId: 0,
      day: today.startsWith(month) ? today : month + '-01',
      status: 'present',
      minutes: 480,
      note: '',
      splits: [],
    },
  });
  const splits = useFieldArray({ control: form.control, name: 'splits' });
  const action = useAction(
    (v: Input) =>
      initial
        ? write('/hr/attendance/' + initial.id, { ...v, revision: initial.revision }, 'PUT')
        : write('/hr/attendance', v),
    close,
  );
  const e = form.formState.errors,
    working = form.watch('status') === 'present';
  return (
    <Modal title={initial ? 'Puantajı düzenle' : 'Günlük puantaj ekle'} close={close}>
      <form onSubmit={form.handleSubmit((v) => action.mutate(v))}>
        {initial ? (
          <p className="form-caption">
            {initial.employeeName} · {formatDate(initial.day)}
          </p>
        ) : (
          <>
            <EmployeeSelect
              value={form.watch('employeeId')}
              set={(v) => form.setValue('employeeId', v, { shouldValidate: true })}
              error={e.employeeId && 'Personel seçin.'}
            />
            <Field label="Gün" error={e.day?.message}>
              <input type="date" {...form.register('day')} />
            </Field>
          </>
        )}
        <div className="form-grid">
          <Field label="Gün durumu">
            <select
              {...form.register('status', {
                onChange: (event) => {
                  if (event.target.value !== 'present') {
                    form.setValue('minutes', 0);
                    splits.replace([]);
                  }
                },
              })}
            >
              {Object.entries(attendanceNames).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Çalışma süresi (dk)" error={e.minutes?.message}>
            <input
              type="number"
              min={0}
              max={1440}
              readOnly={!working}
              {...form.register('minutes', { valueAsNumber: true })}
            />
          </Field>
        </div>
        {working && (
          <fieldset className="split-fields">
            <legend>Tevzi · iş merkezlerine dağıtım</legend>
            {splits.fields.map((s, i) => (
              <div className="split-row" key={s.id}>
                <Field label="İş merkezi" error={e.splits?.[i]?.centre?.message}>
                  <input {...form.register(`splits.${i}.centre`)} />
                </Field>
                <Field label="Süre (dk)" error={e.splits?.[i]?.minutes?.message}>
                  <input
                    type="number"
                    min={1}
                    {...form.register(`splits.${i}.minutes`, { valueAsNumber: true })}
                  />
                </Field>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={'Dağıtım satırını kaldır ' + (i + 1)}
                  onClick={() => splits.remove(i)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <Button
              tone="outline"
              onClick={() =>
                splits.append({
                  centre: '',
                  minutes: Math.max(
                    0,
                    form.getValues('minutes') -
                      form.getValues('splits').reduce((n, s) => n + (s.minutes || 0), 0),
                  ),
                })
              }
            >
              <Plus size={15} />
              İş merkezi ekle
            </Button>
            {(e.splits?.message || e.splits?.root?.message) && (
              <p role="alert" className="error-line">
                {e.splits.message ?? e.splits.root?.message}
              </p>
            )}
          </fieldset>
        )}
        <Field label="Açıklama" error={e.note?.message}>
          <textarea rows={2} {...form.register('note')} />
        </Field>
        <ErrorLine error={action.error} />
        <Footer close={close} pending={action.isPending} />
      </form>
    </Modal>
  );
}
export function AttendancePage() {
  const user = useActor(),
    list = useListParams(),
    [edit, setEdit] = useState<Attendance | 'new' | null>(null);
  const month = list.params.get('month') || todayInIstanbul().slice(0, 7),
    dist = list.params.get('view') === 'tevzi';
  const filter = queryString({
    month,
    q: list.params.get('q') ?? '',
    status: dist ? '' : (list.params.get('status') ?? ''),
    page: list.page,
  });
  const daily = useRead('/hr/attendance' + filter, pageOf(attendanceRow), !dist),
    summary = useRead('/hr/distribution' + filter, pageOf(distributionRow), dist);
  const monthField = (
    <label className="month-filter">
      Ay
      <input
        aria-label="Puantaj ayı"
        type="month"
        value={month}
        onChange={(e) => list.set('month', e.target.value)}
      />
    </label>
  );
  return (
    <>
      <Heading
        title="Puantaj ve Tevzi"
        description="Günlük çalışma sürelerini kaydedin ve ay içindeki dağılımı iş merkezine göre inceleyin."
      >
        {managesHr(user.role) && (
          <Button onClick={() => setEdit('new')}>
            <Plus size={16} />
            Puantaj ekle
          </Button>
        )}
      </Heading>
      <nav className="subtabs" aria-label="Puantaj görünümleri">
        <Link aria-current={!dist ? 'page' : undefined} to={'/puantaj?month=' + month}>
          Puantaj
        </Link>
        <Link aria-current={dist ? 'page' : undefined} to={'/puantaj?view=tevzi&month=' + month}>
          Tevzi
        </Link>
      </nav>
      {dist ? (
        <RegisterPanel
          list={list}
          query={summary}
          emptyTitle="Bu ay için dağıtılacak çalışma süresi yok"
          emptyDescription="Çalışılan günlerin süreleri burada iş merkezine göre toplanır."
          search="Personel adı veya sicil ara…"
          filters={monthField}
          rowKey={(r) => r.centre}
          columns={[
            { name: 'İş merkezi', cell: (r) => <b>{r.centre}</b> },
            { name: 'Çalışma süresi', cell: (r) => durationText(r.minutes) },
            { name: 'Personel', cell: (r) => r.employeeCount },
            { name: 'Personel-gün', cell: (r) => r.dayCount },
          ]}
        />
      ) : (
        <RegisterPanel
          list={list}
          query={daily}
          emptyTitle="Bu ay için puantaj kaydı yok"
          emptyDescription="Başka bir ay seçebilir veya yetkiniz varsa günlük puantaj ekleyebilirsiniz."
          search="Personel adı veya sicil ara…"
          filters={
            <>
              {monthField}
              <StateFilter list={list} labels={attendanceNames} field="status" />
            </>
          }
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
            { name: 'Gün', cell: (r) => formatDate(r.day) },
            { name: 'Durum', cell: (r) => attendanceNames[r.status] },
            { name: 'Çalışma', cell: (r) => durationText(r.minutes) },
            {
              name: 'Tevzi',
              cell: (r) =>
                r.splits.map((s) => s.centre + ' · ' + durationText(s.minutes)).join(', ') || '—',
            },
            { name: 'Açıklama', cell: (r) => r.note || '—' },
            ...(managesHr(user.role)
              ? [
                  {
                    name: 'İşlem',
                    cell: (r: Attendance) => (
                      <Button tone="quiet" onClick={() => setEdit(r)}>
                        Düzenle
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {edit && (
        <AttendanceForm
          month={month}
          initial={edit === 'new' ? undefined : edit}
          close={() => setEdit(null)}
        />
      )}
    </>
  );
}
