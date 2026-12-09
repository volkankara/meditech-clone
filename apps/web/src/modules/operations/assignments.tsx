import { useState } from 'react';
import { z } from 'zod';
import { siteAssignment } from '@portal/contracts';
import { useEmployees } from '../hr/api';
import { useAction, useRead, write } from '../../shared/api';
import { Button, Field, ErrorLine, Result } from '../../shared/ui';
import type { Workplace } from './context';

export function EmployeeAssignments({ site }: { site: Workplace }) {
  const [search, setSearch] = useState('');
  const employees = useEmployees({ q: search, size: 30 });
  const path = '/organization/workplaces/' + site.id + '/employees';
  const records = useRead(path, z.array(siteAssignment));
  const add = useAction((data: FormData) =>
    write(path, {
      employeeId: Number(data.get('employee')),
      startDate: data.get('start'),
      endDate: data.get('end') || null,
    }),
  );
  const finish = useAction(({ id, endDate }: { id: number; endDate: string }) =>
    write(path + '/' + id + '/end', { endDate }, 'PUT'),
  );
  return (
    <section className="ops-card">
      <h2>Personel görevlendirmeleri · {site.name}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(new FormData(e.currentTarget));
        }}
      >
        <Field label="Personel ara">
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        <Result query={employees}>
          {(list) => (
            <Field label="Personel">
              <select required name="employee">
                <option value="">Personel seçin</option>
                {list.items.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} · {e.code}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </Result>
        <Field label="Başlangıç tarihi">
          <input required type="date" name="start" />
        </Field>
        <Field label="Bitiş tarihi (isteğe bağlı)">
          <input type="date" name="end" />
        </Field>
        <ErrorLine error={add.error} />
        <Button type="submit" disabled={add.isPending || !employees.data?.items.length}>
          Görevlendir
        </Button>
      </form>
      <Result query={records}>
        {(items) => (
          <>
            {items.map((item) => (
              <div key={item.id} className="ops-row">
                <strong>{item.name}</strong>
                <small>
                  {item.startDate} — {item.endDate ?? 'Devam ediyor'}
                </small>
                {!item.endDate && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      finish.mutate({
                        id: item.id,
                        endDate: String(new FormData(e.currentTarget).get('end')),
                      });
                    }}
                  >
                    <Field label="Görevlendirme bitişi">
                      <input required min={item.startDate} type="date" name="end" />
                    </Field>
                    <Button disabled={finish.isPending} type="submit" tone="outline">
                      Görevlendirmeyi bitir
                    </Button>
                  </form>
                )}
              </div>
            ))}
          </>
        )}
      </Result>
      <ErrorLine error={finish.error} />
    </section>
  );
}
