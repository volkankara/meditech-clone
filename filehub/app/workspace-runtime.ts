declare const __MEDITECH_FILEHUB__: boolean;
export const integrated = typeof __MEDITECH_FILEHUB__ !== 'undefined' && __MEDITECH_FILEHUB__;
export const workspaceSections = {
  documents:['belgeler','Belge Merkezi'], quality:['kalite','Kalite Merkezi'], spaces:['ortak-alanlar','Ortak Alanlar'], intake:['belge-kabul','Belge Kabul'],
  overview:['genel-bakis','Genel Bakış'], activity:['aktivite','Aktivite'], archives:['arsivler','Arşivler'], users:['kullanicilar','Kullanıcılar'],
  access:['yetkiler','Roller ve Yetkiler'], system:['sistem','Sistem Durumu'], settings:['ayarlar','Ayarlar']
} as const;
export type WorkspaceView = keyof typeof workspaceSections;
export function filehubUrl(path: string) {
  if (!integrated || !path.startsWith('/api/')) return path;
  const url = new URL('/api/filehub/' + path.slice(5), window.location.origin);
  const org = sessionStorage.getItem('portal.organization');
  if (org) url.searchParams.set('org',org);
  return url.pathname + url.search;
}
export function filehubFetch(path:string, init?:RequestInit) { return fetch(filehubUrl(path),init); }
