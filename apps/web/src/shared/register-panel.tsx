import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { Page } from '@portal/contracts';
import { Result, SearchBox, SelectFilter, Table, useListParams } from './ui';

export const todayInIstanbul = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export const durationText = (minutes: number) =>
  [
    Math.floor(minutes / 60) ? Math.floor(minutes / 60) + ' sa' : '',
    minutes % 60 ? (minutes % 60) + ' dk' : '',
  ]
    .filter(Boolean)
    .join(' ') || '0 dk';
export const optionsOf = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
export function RegisterPanel<T>({
  list,
  query,
  search,
  filters,
  columns,
  rowKey,
  emptyTitle,
  emptyDescription,
}: {
  list: ReturnType<typeof useListParams>;
  query: UseQueryResult<Page<T>, Error>;
  search: string;
  filters?: ReactNode;
  columns: { name: string; cell: (row: T) => ReactNode }[];
  rowKey: (row: T) => number | string;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const filtered = ['q', 'state', 'status', 'categoryId'].some((key) => list.params.get(key));
  return (
    <section className="panel">
      <div className="filters">
        <SearchBox
          value={list.params.get('q') ?? ''}
          onChange={(v) => list.set('q', v)}
          placeholder={search}
        />
        {filters}
      </div>
      <Result query={query}>
        {(rows) => (
          <Table
            data={rows}
            rowKey={rowKey}
            columns={columns}
            emptyTitle={filtered ? undefined : emptyTitle}
            emptyDescription={filtered ? undefined : emptyDescription}
            onPage={(p) => list.set('page', String(p))}
          />
        )}
      </Result>
    </section>
  );
}
export function StateFilter({
  list,
  labels,
  field = 'state',
}: {
  list: ReturnType<typeof useListParams>;
  labels: Record<string, string>;
  field?: string;
}) {
  return (
    <SelectFilter
      label="Tüm durumlar"
      value={list.params.get(field) ?? ''}
      onChange={(v) => list.set(field, v)}
      options={optionsOf(labels)}
    />
  );
}
