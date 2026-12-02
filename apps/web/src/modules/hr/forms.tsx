import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  departmentInput,
  employeeInput,
  leaveInput,
  leaveNames,
  managesHr,
  onboardingInput,
  type Department,
  type Employee,
  type EmployeeInput,
  type LeaveInput,
} from '@portal/contracts';
import { useAction, useActor, useLookups, write } from '../../shared/api';
import { Confirm, ErrorLine, Field, Footer, Modal, Result, SearchBox } from '../../shared/ui';
import { useEmployees } from './api';

export function EmployeeForm({ employee, close }: { employee?: Employee; close: () => void }) {
  const options = useLookups();
  const [pendingDeactivation, setPendingDeactivation] = useState<EmployeeInput | null>(null);
  const form = useForm<EmployeeInput>({
    resolver: zodResolver(employeeInput),
    defaultValues: employee ?? {
      code: '',
      fullName: '',
      email: '',
      title: '',
      status: 'active',
      startDate: '',
      departmentId: 0,
    },
  });
  const mutation = useAction(
    (value: EmployeeInput) =>
      write('/hr/employees' + (employee ? '/' + employee.id : ''), value, employee ? 'PUT' : 'POST'),
    close,
  );
  const e = form.formState.errors;
  if (employee && pendingDeactivation)
    return (
      <Confirm
        title="Personel pasife alınsın mı?"
        body={
          employee.fullName +
          ' için yeni izin ve işe giriş işlemleri kapatılacak. Bağlı kullanıcı hesabının oturum erişimi de duracak.'
        }
        label="Pasife al"
        danger
        close={() => setPendingDeactivation(null)}
        action={async () => {
          await write('/hr/employees/' + employee.id, pendingDeactivation, 'PUT');
          close();
        }}
      />
    );
  return (
    <Modal title={employee ? 'Personel kartını düzenle' : 'Yeni personel'} close={close}>
      <Result query={options}>
        {(data) => (
          <form
            onSubmit={form.handleSubmit((v) => {
              if (employee?.status === 'active' && v.status === 'inactive') setPendingDeactivation(v);
              else mutation.mutate(v);
            })}
          >
            <div className="form-grid">
              <Field label="Ad soyad" error={e.fullName?.message}>
                <input {...form.register('fullName')} autoComplete="off" />
              </Field>
              <Field label="Sicil numarası" error={e.code?.message}>
                <input {...form.register('code')} />
              </Field>
              <Field label="Kurumsal e-posta" error={e.email?.message}>
                <input type="email" {...form.register('email')} />
              </Field>
              <Field label="Unvan" error={e.title?.message}>
                <input {...form.register('title')} />
              </Field>
              <Field label="Departman" error={e.departmentId && 'Departman seçin.'}>
                <select {...form.register('departmentId', { valueAsNumber: true })}>
                  <option value={0}>Departman seçin</option>
                  {data.departments.map((d) => (
                    <option value={d.id} key={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="İşe başlama" error={e.startDate?.message}>
                <input type="date" {...form.register('startDate')} />
              </Field>
              <Field label="Çalışma durumu" error={e.status?.message}>
                <select {...form.register('status')}>
                  <option value="active">Aktif</option>
                  <option value="inactive">Pasif</option>
                </select>
              </Field>
            </div>
            <ErrorLine error={mutation.error} />
            <Footer close={close} pending={mutation.isPending} />
          </form>
        )}
      </Result>
    </Modal>
  );
}
export function EmployeeSelect({
  value,
  set,
  error,
}: {
  value: number;
  set: (id: number) => void;
  error?: string;
}) {
  const [q, setQ] = useState('');
  const list = useEmployees({ q, status: 'active', size: 30 });
  return (
    <div className="picker">
      <SearchBox
        value={q}
        onChange={(text) => {
          setQ(text);
          set(0);
        }}
        placeholder="Ad veya sicil numarasıyla ara…"
      />
      <Result query={list}>
        {(data) => (
          <Field label="Personel" error={error}>
            <select value={value} onChange={(event) => set(Number(event.target.value))}>
              <option value={0}>Personel seçin</option>
              {data.items.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.fullName} · {row.code}
                </option>
              ))}
            </select>
          </Field>
        )}
      </Result>
    </div>
  );
}
export function LeaveForm({ close }: { close: () => void }) {
  const user = useActor();
  const form = useForm<LeaveInput>({
    resolver: zodResolver(leaveInput),
    defaultValues: {
      employeeId: managesHr(user.role) ? 0 : (user.employeeId ?? 0),
      type: 'annual',
      startDate: '',
      endDate: '',
      reason: '',
    },
  });
  const mutation = useAction((v: LeaveInput) => write('/hr/leaves', v), close);
  const e = form.formState.errors;
  return (
    <Modal title="Yeni izin talebi" close={close}>
      <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))}>
        {managesHr(user.role) ? (
          <EmployeeSelect
            value={form.watch('employeeId')}
            set={(id) => form.setValue('employeeId', id, { shouldValidate: true })}
            error={e.employeeId && 'Personel seçin.'}
          />
        ) : (
          <p className="form-caption">Talep sahibi · {user.name}</p>
        )}
        <Field label="İzin türü">
          <select {...form.register('type')}>
            {Object.entries(leaveNames).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <div className="form-grid">
          <Field label="Başlangıç tarihi" error={e.startDate?.message}>
            <input type="date" {...form.register('startDate')} />
          </Field>
          <Field label="Bitiş tarihi" error={e.endDate?.message}>
            <input type="date" {...form.register('endDate')} />
          </Field>
        </div>
        <Field label="Açıklama (isteğe bağlı)" error={e.reason?.message}>
          <textarea rows={3} {...form.register('reason')} />
        </Field>
        <ErrorLine error={mutation.error} />
        <Footer close={close} pending={mutation.isPending} label="Talep oluştur" />
      </form>
    </Modal>
  );
}
export function OnboardingForm({ close }: { close: () => void }) {
  const form = useForm<z.infer<typeof onboardingInput>>({
    resolver: zodResolver(onboardingInput),
    defaultValues: { employeeId: 0, dueDate: '' },
  });
  const mutation = useAction((v: z.infer<typeof onboardingInput>) => write('/hr/onboardings', v), close);
  return (
    <Modal title="İşe giriş süreci başlat" close={close}>
      <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))}>
        <EmployeeSelect
          value={form.watch('employeeId')}
          set={(id) => form.setValue('employeeId', id, { shouldValidate: true })}
          error={form.formState.errors.employeeId && 'Personel seçin.'}
        />
        <Field label="Hedef tamamlanma tarihi" error={form.formState.errors.dueDate?.message}>
          <input type="date" {...form.register('dueDate')} />
        </Field>
        <ErrorLine error={mutation.error} />
        <Footer close={close} pending={mutation.isPending} label="Süreci başlat" />
      </form>
    </Modal>
  );
}
export function DepartmentForm({
  initial,
  choices,
  close,
}: {
  initial?: Department;
  choices: Department[];
  close: () => void;
}) {
  const form = useForm<z.infer<typeof departmentInput>>({
    resolver: zodResolver(departmentInput),
    defaultValues: { name: initial?.name ?? '', parentId: initial?.parentId ?? null },
  });
  const mutation = useAction(
    (v: z.infer<typeof departmentInput>) =>
      write('/hr/departments' + (initial ? '/' + initial.id : ''), v, initial ? 'PUT' : 'POST'),
    close,
  );
  const excluded = new Set<number>();
  function exclude(id: number) {
    if (excluded.has(id)) return;
    excluded.add(id);
    choices.filter((d) => d.parentId === id).forEach((d) => exclude(d.id));
  }
  if (initial) exclude(initial.id);
  return (
    <Modal title={initial ? 'Birimi düzenle' : 'Yeni organizasyon birimi'} close={close}>
      <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))}>
        <Field label="Birim adı" error={form.formState.errors.name?.message}>
          <input {...form.register('name')} />
        </Field>
        <Field label="Üst birim">
          <select
            value={form.watch('parentId') ?? ''}
            onChange={(e) => form.setValue('parentId', e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">En üst düzey</option>
            {choices
              .filter((d) => !excluded.has(d.id))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </Field>
        <ErrorLine error={mutation.error} />
        <Footer close={close} pending={mutation.isPending} />
      </form>
    </Modal>
  );
}
