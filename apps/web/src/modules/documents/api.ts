import { docDetail, docRow, pageOf } from '@portal/contracts';
import { organizationQuery, queryString, useRead } from '../../shared/api';

const collection = (archived: boolean) => (archived ? '/documents/archive' : '/documents');
export const useDocuments = (filter: Record<string, string | number | undefined>, archived = false) =>
  useRead(collection(archived) + queryString(filter), pageOf(docRow));
export const useDocument = (id: number, archived = false) =>
  useRead(collection(archived) + '/' + id, docDetail);
export const downloadUrl = (id: number, version: number, archived = false) =>
  '/api' + collection(archived) + '/' + id + '/versions/' + version + '/download' + organizationQuery();
