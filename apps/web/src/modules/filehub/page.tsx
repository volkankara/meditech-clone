import { useMutation } from '@tanstack/react-query';
import { Building2, FileStack, FolderOpen, Inbox, ListChecks } from 'lucide-react';
import { z } from 'zod';
import { session } from '@portal/contracts';
import { request, useRead } from '../../shared/api';
import { Button, Empty, ErrorLine, Result } from '../../shared/ui';

const areas = [
  ['documents', FileStack, 'Kontrollü dokümanlar', 'Sürüm, onay, dağıtım, okuma teyidi ve saklama.'],
  ['quality', ListChecks, 'Kalite Merkezi', 'İç denetimler, DÖF, müşteri şikâyetleri, kalibrasyon ve tedarikçiler.'],
  ['spaces', FolderOpen, 'Ortak alanlar', 'Çalışma dosyaları, paylaşım ve indirme arşivleri.'],
  ['intake', Inbox, 'Belge kabulü', 'Gelen belgelerin sınıflandırılması ve ilgili birime yönlendirilmesi.'],
] as const;
export function FilehubPage() {
  const account = useRead('/auth/session', session);
  const state = useRead('/integrations/filehub', z.object({ enabled: z.boolean() }));
  const launch = useMutation({
    mutationFn: (section: typeof areas[number][0]) => request('/integrations/filehub/launch',
      z.object({url:z.url()}), {method:'POST', body:JSON.stringify({section})}),
    onSuccess: ({url}) => window.location.assign(url),
  });
  return <section><header className="page-head"><div><h1>FileHub</h1>
    <p>Seçtiğiniz kurum hesabıyla doküman ve kalite kayıtlarına geçin.</p></div></header>
    <Result query={state}>{({enabled}) => enabled ? <>
      <div className="filehub-areas">{areas.map(([key,Icon,title,description]) => <article className="panel" key={key}>
        <Icon size={24} aria-hidden="true"/><h2>{title}</h2><p>{description}</p>
        <Button tone="outline" disabled={launch.isPending} onClick={()=>launch.mutate(key)}>{title} ekranını aç</Button>
      </article>)}</div><ErrorLine error={launch.error}/></> :
      <Empty title="Bu kurumda FileHub bağlantısı tanımlı değil"><Building2 size={16}/> Kurum yöneticisi bağlantıyı etkinleştirebilir.</Empty>}</Result>
    {account.data?.demo && state.data?.enabled && <p><a className="text-link" href="/calisan/">Çalışan uygulamasını aç</a></p>}
  </section>;
}
