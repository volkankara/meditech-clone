import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ExternalLink, Plus } from 'lucide-react';
import type { z } from 'zod';
import { accessNames, managesDocs, onlineInput, onlineRow, pageOf } from '@portal/contracts';
import { queryString, useAction, useActor, useLookups, useRead, write } from '../../shared/api';
import { RegisterPanel } from '../../shared/register-panel';
import {
  Button,
  ErrorLine,
  Field,
  Footer,
  Heading,
  Modal,
  Result,
  SelectFilter,
  useListParams,
} from '../../shared/ui';
import { PermissionFields } from './forms';

type OnlineRow = z.infer<typeof onlineRow>;
type Input = z.infer<typeof onlineInput>;
function OnlineForm({ row, close }: { row?: OnlineRow; close: () => void }) {
  const refs = useLookups();
  const form = useForm<Input>({
    resolver: zodResolver(onlineInput),
    defaultValues: {
      title: row?.title ?? '',
      url: row?.url ?? '',
      categoryId: row?.categoryId ?? 0,
      permissions: { access: row?.access ?? 'company', departmentId: row?.departmentId ?? null },
    },
  });
  const action = useAction(
    (v: Input) => write('/documents/online' + (row ? '/' + row.id : ''), v, row ? 'PUT' : 'POST'),
    close,
  );
  const e = form.formState.errors;
  return (
    <Modal title={row ? 'Belge bağlantısını düzenle' : 'Belge bağlantısı ekle'} close={close}>
      <Result query={refs}>
        {(data) => (
          <form onSubmit={form.handleSubmit((v) => action.mutate(v))}>
            <Field label="Belge adı" error={e.title?.message}>
              <input {...form.register('title')} />
            </Field>
            <Field
              label="Belge bağlantısı"
              error={e.url && 'Geçerli bir HTTP veya HTTPS belge adresi girin.'}
            >
              <input type="url" placeholder="https://" {...form.register('url')} />
            </Field>
            <Field label="Kategori" error={e.categoryId && 'Kategori seçin.'}>
              <select {...form.register('categoryId', { valueAsNumber: true })}>
                <option value={0}>Kategori seçin</option>
                {data.categories.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <PermissionFields
              value={form.watch('permissions')}
              set={(v) => form.setValue('permissions', v, { shouldValidate: true })}
              units={data.departments}
              error={e.permissions?.departmentId?.message}
            />
            <ErrorLine error={action.error} />
            <Footer close={close} pending={action.isPending} />
          </form>
        )}
      </Result>
    </Modal>
  );
}
export function OnlinePage() {
  const user = useActor(),
    list = useListParams(),
    refs = useLookups(),
    [editing, setEditing] = useState<OnlineRow | 'new' | null>(null);
  const categoryId = list.params.get('categoryId') ?? '';
  const query = useRead(
    '/documents/online' + queryString({ q: list.params.get('q') ?? '', categoryId, page: list.page }),
    pageOf(onlineRow),
  );
  return (
    <>
      <Heading
        title="Çevrimiçi Belge Arşivi"
        description="Kurumun çevrimiçi belge bağlantılarına kategori ve erişim kapsamına göre ulaşın."
      >
        {managesDocs(user.role) && (
          <Button onClick={() => setEditing('new')}>
            <Plus size={17} />
            Bağlantı ekle
          </Button>
        )}
      </Heading>
      <ErrorLine error={refs.error} />
      <RegisterPanel
        list={list}
        query={query}
        search="Belge veya kategori ara…"
        emptyTitle="Çevrimiçi belge bağlantısı yok"
        emptyDescription="Erişim kapsamınıza giren belge bağlantıları burada listelenir."
        filters={
          <SelectFilter
            label="Tüm kategoriler"
            value={categoryId}
            onChange={(v) => list.set('categoryId', v)}
            options={(refs.data?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name }))}
          />
        }
        rowKey={(r) => r.id}
        columns={[
          {
            name: 'Belge',
            cell: (r) => (
              <a className="text-link" href={r.url} target="_blank" rel="noopener noreferrer">
                {r.title}
                <ExternalLink size={14} />
              </a>
            ),
          },
          { name: 'Kategori', cell: (r) => r.categoryName },
          { name: 'Erişim', cell: (r) => accessNames[r.access] },
          { name: 'Kaydeden', cell: (r) => r.ownerName },
          ...(managesDocs(user.role)
            ? [
                {
                  name: 'İşlem',
                  cell: (r: OnlineRow) =>
                    r.canEdit ? (
                      <Button tone="quiet" onClick={() => setEditing(r)}>
                        Düzenle
                      </Button>
                    ) : (
                      '—'
                    ),
                },
              ]
            : []),
        ]}
      />
      {editing && (
        <OnlineForm row={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />
      )}
    </>
  );
}
