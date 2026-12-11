import {
  Component,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  LoaderCircle,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react';
import clsx, { type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { decision, type Decision, type Page } from '@portal/contracts';
import { useAction } from './api';

export const cn = (...values: ClassValue[]) => twMerge(clsx(values));
export function Button({
  children,
  tone = 'primary',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'outline' | 'danger' | 'quiet' }) {
  return (
    <button type={type} className={cn('btn', 'btn-' + tone, className)} {...props}>
      {children}
    </button>
  );
}
export function Menu({
  trigger,
  items,
}: {
  trigger: ReactNode;
  items: { name: string; icon: LucideIcon; action: () => void }[];
}) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className="menu-pop" align="end" sideOffset={7}>
          {items.map((item) => (
            <Dropdown.Item key={item.name} className="menu-item" onSelect={item.action}>
              <item.icon size={17} />
              {item.name}
            </Dropdown.Item>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
export function Modal({
  title,
  description,
  close,
  children,
}: {
  title: string;
  description?: string;
  close: () => void;
  children: ReactNode;
}) {
  const returnFocus = useRef(document.activeElement);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          className="modal"
          {...(description ? {} : { 'aria-describedby': undefined })}
          onCloseAutoFocus={(event) => {
            const element = returnFocus.current;
            if (element instanceof HTMLElement && element.isConnected) {
              event.preventDefault();
              element.focus();
            }
          }}
        >
          <div className="modal-heading">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              {description && <Dialog.Description>{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild>
              <button className="icon-btn" aria-label="Kapat">
                <X size={20} />
              </button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Field({
  label,
  error,
  controlId,
  children,
}: {
  label: string;
  error?: string;
  controlId?: string;
  children: ReactNode;
}) {
  const Container = controlId ? 'div' : 'label';
  return (
    <Container className="field">
      {controlId ? <label htmlFor={controlId}>{label}</label> : <span>{label}</span>}
      {children}
      {error && (
        <small role="alert" id={controlId && controlId + '-error'}>
          {error}
        </small>
      )}
    </Container>
  );
}
export function ErrorLine({ error }: { error: unknown }) {
  return error ? (
    <p className="error-line" role="alert">
      <AlertCircle size={16} />
      {error instanceof Error ? error.message : 'İşlem başarısız.'}
    </p>
  ) : null;
}
export function Footer({
  close,
  pending,
  label = 'Kaydet',
  danger,
}: {
  close: () => void;
  pending: boolean;
  label?: string;
  danger?: boolean;
}) {
  return (
    <div className="form-footer">
      <Button tone="outline" onClick={close}>
        Vazgeç
      </Button>
      <Button type="submit" disabled={pending} tone={danger ? 'danger' : 'primary'}>
        {pending && <LoaderCircle size={16} className="spin" />}
        {label}
      </Button>
    </div>
  );
}
export function Confirm({
  title,
  body,
  label,
  danger,
  close,
  action,
}: {
  title: string;
  body: string;
  label: string;
  danger?: boolean;
  close: () => void;
  action: () => Promise<unknown>;
}) {
  const mutation = useAction(action, close);
  return (
    <Modal title={title} description={body} close={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate();
        }}
      >
        <ErrorLine error={mutation.error} />
        <Footer close={close} pending={mutation.isPending} label={label} danger={danger} />
      </form>
    </Modal>
  );
}
export function DecisionDialog({
  mode,
  title,
  close,
  action,
}: {
  mode: Decision['decision'];
  title: string;
  close: () => void;
  action: (value: Decision) => Promise<unknown>;
}) {
  const form = useForm<Decision>({
    resolver: zodResolver(decision),
    defaultValues: { decision: mode, note: '' },
  });
  const mutation = useAction(action, close);
  return (
    <Modal title={title} close={close}>
      <form onSubmit={form.handleSubmit((value) => mutation.mutate(value))}>
        <Field
          label={mode === 'reject' ? 'Gerekçe' : 'Onay notu (isteğe bağlı)'}
          error={form.formState.errors.note?.message}
        >
          <textarea rows={3} {...form.register('note')} />
        </Field>
        <ErrorLine error={mutation.error} />
        <Footer
          close={close}
          pending={mutation.isPending}
          label={mode === 'approve' ? 'Onayla' : 'Reddet'}
          danger={mode === 'reject'}
        />
      </form>
    </Modal>
  );
}
export function Heading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  useEffect(() => {
    document.title = title + ' · Buray Portal';
  }, [title]);
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children && <div className="heading-actions">{children}</div>}
    </div>
  );
}
export function PanelHead({
  title,
  action,
  to,
  icon: Icon,
}: {
  title: string;
  action?: string;
  to?: string;
  icon?: LucideIcon;
}) {
  return (
    <div className="panel-heading">
      <h2>
        {Icon && <Icon size={18} />} {title}
      </h2>
      {to && (
        <Link className="text-link" to={to}>
          {action ?? 'Tümünü gör'}
          <ChevronRight size={15} />
        </Link>
      )}
    </div>
  );
}
export function Empty({
  title = 'Kayıt bulunamadı',
  children,
}: {
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <FolderOpen size={26} strokeWidth={1.5} />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}
export function Loading() {
  return (
    <div aria-label="Yükleniyor" role="status" className="loading">
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}
type Query<T> = {
  data?: T;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
};
export function Result<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  if (query.isPending) return <Loading />;
  if (query.isError || query.data === undefined)
    return (
      <div className="problem" role="alert">
        <AlertCircle size={24} />
        <strong>Veriler yüklenemedi</strong>
        <ErrorLine error={query.error} />
        <Button tone="outline" onClick={() => void query.refetch()}>
          Tekrar dene
        </Button>
      </div>
    );
  return <>{children(query.data)}</>;
}
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <main className="problem">
        <AlertCircle />
        <h1>Görünüm açılamadı</h1>
        <Button onClick={() => window.location.reload()}>Yeniden yükle</Button>
      </main>
    ) : (
      this.props.children
    );
  }
}
const labels: Record<string, string> = {
  active: 'Aktif',
  inactive: 'Pasif',
  pending: 'Onay bekliyor',
  approved: 'Onaylandı',
  cancelled: 'Geri çekildi',
  rejected: 'Reddedildi',
  draft: 'Taslak',
  review: 'Onay bekliyor',
  published: 'Yayında',
  open: 'Devam ediyor',
  done: 'Tamamlandı',
};
export const statusLabel = (status: string) => labels[status] ?? status;
export function Badge({ status }: { status: string }) {
  return (
    <span className={'badge badge-' + status}>
      <i />
      {statusLabel(status)}
    </span>
  );
}
export function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  const parts = name.trim().split(/\s+/);
  const initials = (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
  ).toLocaleUpperCase('tr');
  return (
    <span
      className={cn('avatar', 'avatar-' + (name.charCodeAt(0) % 5), small && 'avatar-sm')}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
export const formatDate = (date: string, long = false) =>
  new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: long ? 'long' : 'short',
    year: 'numeric',
    timeZone: 'Europe/Istanbul',
  }).format(
    new Date(date.length === 10 ? date : date.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')),
  );
export function useListParams() {
  const [params, setParams] = useSearchParams();
  const raw = Number(params.get('page') || 1);
  const page = Number.isInteger(raw) && raw > 0 && raw <= 100000 ? raw : 1;
  const set = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
        return next;
      },
      { replace: true },
    );
  return { params, page, set };
}
export function SearchBox({
  value,
  onChange,
  placeholder = 'Kayıtlarda ara…',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => {
    setText(value);
  }, [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onChange(text), 250);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <label className="search-box">
      <Search size={17} />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        maxLength={120}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  );
}
export function SelectFilter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <span className="select-wrap">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{label}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </span>
  );
}
export function Table<T>({
  data,
  columns,
  rowKey,
  onPage,
  emptyTitle,
  emptyDescription,
}: {
  data: Page<T>;
  columns: { name: string; cell: (value: T) => ReactNode }[];
  rowKey: (v: T) => string | number;
  onPage: (page: number) => void;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const pages = Math.max(1, Math.ceil(data.total / data.size));
  return (
    <>
      {data.items.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th scope="col" key={c.name}>
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={rowKey(row)}>
                  {columns.map((c) => (
                    <td key={c.name}>{c.cell(row)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={emptyTitle}>
          {emptyDescription ?? 'Arama ve filtre ölçütlerini değiştirebilirsiniz.'}
        </Empty>
      )}
      <div className="pagination">
        <span>{data.total} kayıt</span>
        <div>
          <Button
            tone="outline"
            disabled={data.page <= 1}
            aria-label="Önceki sayfa"
            onClick={() => onPage(Math.min(pages, data.page - 1))}
          >
            <ChevronLeft size={16} />
          </Button>
          <span>
            Sayfa {data.page} / {pages}
          </span>
          <Button
            tone="outline"
            disabled={data.page >= pages}
            aria-label="Sonraki sayfa"
            onClick={() => onPage(data.page + 1)}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      </div>
    </>
  );
}
export function Steps({ finished, total }: { finished: number; total: number }) {
  const label = useId();
  return (
    <span className="steps">
      <span id={label}>
        {finished === total && <Check size={14} />} {finished} / {total} görev
      </span>
      <progress aria-labelledby={label} value={finished} max={total} />
    </span>
  );
}
