import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FileUp, Folder, Pencil, Plus } from 'lucide-react';
import {
  access,
  accessNames,
  categoryInput,
  documentInput,
  maxFileBytes,
  permissionsInput,
  type DocDetail,
} from '@portal/contracts';
import { useAction, useActor, useLookups, write } from '../../shared/api';
import { Button, ErrorLine, Field, Footer, Modal, Result } from '../../shared/ui';

type Permissions = z.infer<typeof permissionsInput>;
type DocumentInput = z.infer<typeof documentInput>;
export function PermissionFields({
  value,
  set,
  units,
  error,
}: {
  value: Permissions;
  set: (v: Permissions) => void;
  units: { id: number; name: string }[];
  error?: string;
}) {
  const actor = useActor();
  return (
    <div className="form-grid">
      <Field label="Erişim kapsamı">
        <select
          value={value.access}
          onChange={(e) => {
            const scope = access.parse(e.target.value);
            set({ access: scope, departmentId: scope === 'department' ? actor.departmentId : null });
          }}
        >
          {Object.entries(accessNames).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {value.access === 'department' && (
        <Field label="Erişebilen departman" error={error}>
          <select
            value={value.departmentId ?? ''}
            onChange={(e) => set({ ...value, departmentId: Number(e.target.value) || null })}
          >
            <option value="">Departman seçin</option>
            {units
              .filter((d) => actor.role === 'admin' || d.id === actor.departmentId)
              .map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </Field>
      )}
    </div>
  );
}
async function readFile(file: File) {
  if (!file.size || file.size > maxFileBytes)
    throw new Error('1 bayt ile 5 MB arasında bir dosya seçin.');
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Dosya okunamadı.'));
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, base64: data.slice(data.indexOf(',') + 1) };
}
export function DocumentForm({ doc, close }: { doc?: DocDetail; close: () => void }) {
  const refs = useLookups(),
    [reading, setReading] = useState(false),
    selection = useRef(0);
  const form = useForm<DocumentInput>({
    resolver: zodResolver(documentInput),
    defaultValues: {
      revision: {
        title: doc?.title ?? '',
        description: doc?.description ?? '',
        note: '',
        categoryId: doc?.categoryId ?? 0,
        file: { name: '', base64: '' },
      },
      permissions: { access: doc?.access ?? 'company', departmentId: doc?.departmentId ?? null },
    },
  });
  const mutation = useAction(
    (v: DocumentInput) =>
      doc
        ? write('/documents/' + doc.id + '/versions', {
            expectedVersion: doc.version,
            revision: v.revision,
          })
        : write('/documents', v),
    close,
  );
  const e = form.formState.errors;
  async function selectFile(file?: File) {
    const token = ++selection.current;
    form.setValue('revision.file', { name: '', base64: '' });
    if (!file) {
      setReading(false);
      return;
    }
    setReading(true);
    try {
      const value = await readFile(file);
      if (token === selection.current) {
        form.clearErrors('revision.file');
        form.setValue('revision.file', value, { shouldValidate: true });
      }
    } catch (error) {
      if (token === selection.current)
        form.setError('revision.file.name', {
          message: error instanceof Error ? error.message : 'Dosya okunamadı.',
        });
    } finally {
      if (token === selection.current) setReading(false);
    }
  }
  return (
    <Modal
      title={doc ? 'Yeni sürüm yükle' : 'Yeni doküman'}
      description={
        doc
          ? 'Sürüm ' + (doc.version + 1) + ' taslak olarak oluşturulacak.'
          : 'Dosya ve üst bilgilerle yeni bir taslak oluşturun.'
      }
      close={close}
    >
      <Result query={refs}>
        {(data) => (
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))}>
            <Field label="Doküman adı" error={e.revision?.title?.message}>
              <input {...form.register('revision.title')} />
            </Field>
            <Field label="Kategori" error={e.revision?.categoryId && 'Kategori seçin.'}>
              <select {...form.register('revision.categoryId', { valueAsNumber: true })}>
                <option value={0}>Kategori seçin</option>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Açıklama" error={e.revision?.description?.message}>
              <textarea rows={2} {...form.register('revision.description')} />
            </Field>
            {!doc && (
              <PermissionFields
                value={form.watch('permissions')}
                set={(v) => form.setValue('permissions', v, { shouldValidate: true })}
                units={data.departments}
                error={e.permissions?.departmentId?.message}
              />
            )}
            <Field
              label="Dosya (en fazla 5 MB)"
              error={e.revision?.file?.name?.message ?? e.revision?.file?.base64?.message}
            >
              <span className="file-input">
                <FileUp size={20} />
                <input type="file" onChange={(e) => void selectFile(e.target.files?.[0])} />
              </span>
            </Field>
            <Field label="Sürüm notu (isteğe bağlı)" error={e.revision?.note?.message}>
              <input {...form.register('revision.note')} />
            </Field>
            <ErrorLine error={mutation.error} />
            <Footer
              close={close}
              pending={mutation.isPending || reading}
              label={doc ? 'Sürümü oluştur' : 'Taslak oluştur'}
            />
          </form>
        )}
      </Result>
    </Modal>
  );
}
export function AccessForm({ doc, close }: { doc: DocDetail; close: () => void }) {
  const refs = useLookups(),
    form = useForm<Permissions>({
      resolver: zodResolver(permissionsInput),
      defaultValues: { access: doc.access, departmentId: doc.departmentId },
    });
  const mutation = useAction(
    (v: Permissions) => write('/documents/' + doc.id + '/access', v, 'PUT'),
    close,
  );
  return (
    <Modal
      title="Erişimi düzenle"
      description="Seçilen kapsam dokümanın bütün sürümlerine uygulanır. Kısıtlı dokümanları sahibi ve sistem yöneticileri görebilir."
      close={close}
    >
      <Result query={refs}>
        {(data) => (
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))}>
            <PermissionFields
              value={form.watch()}
              set={(v) => form.reset(v)}
              units={data.departments}
              error={form.formState.errors.departmentId?.message}
            />
            <ErrorLine error={mutation.error} />
            <Footer close={close} pending={mutation.isPending} />
          </form>
        )}
      </Result>
    </Modal>
  );
}
export function Categories({ close }: { close: () => void }) {
  const refs = useLookups(),
    [editing, setEditing] = useState<number | null>(null);
  const form = useForm<z.infer<typeof categoryInput>>({
    resolver: zodResolver(categoryInput),
    defaultValues: { name: '' },
  });
  const reset = () => {
    setEditing(null);
    form.reset({ name: '' });
  };
  const mutation = useAction(
    (v: z.infer<typeof categoryInput>) =>
      write('/documents/categories' + (editing ? '/' + editing : ''), v, editing ? 'PUT' : 'POST'),
    reset,
  );
  return (
    <Modal title="Doküman kategorileri" close={close}>
      <Result query={refs}>
        {(data) => (
          <ul className="category-list">
            {data.categories.map((c) => (
              <li key={c.id}>
                <Folder size={17} />
                {c.name}
                <button
                  className="icon-btn"
                  aria-label={c.name + ' kategorisini düzenle'}
                  onClick={() => {
                    setEditing(c.id);
                    form.reset({ name: c.name });
                  }}
                >
                  <Pencil size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Result>
      <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))}>
        <Field
          label={editing ? 'Kategori adını düzenle' : 'Yeni kategori adı'}
          error={form.formState.errors.name?.message}
        >
          <input {...form.register('name')} />
        </Field>
        <ErrorLine error={mutation.error} />
        <div className="form-footer">
          {editing && (
            <Button tone="outline" onClick={reset}>
              Vazgeç
            </Button>
          )}
          <Button type="submit" disabled={mutation.isPending}>
            {!editing && <Plus size={16} />} {editing ? 'Değişikliği kaydet' : 'Kategori ekle'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
