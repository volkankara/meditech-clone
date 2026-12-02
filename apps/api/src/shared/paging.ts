import type { Page } from '@portal/contracts';

export async function readPage<T>(
  filter: Pick<Page<T>, 'page' | 'size'>,
  rows: PromiseLike<T[]>,
  count: PromiseLike<number>,
): Promise<Page<T>> {
  const [items, total] = await Promise.all([rows, count]);
  return { items, total, page: filter.page, size: filter.size };
}
