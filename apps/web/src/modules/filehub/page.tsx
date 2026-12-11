import { lazy, Suspense } from 'react';
import { Building2 } from 'lucide-react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { z } from 'zod';
import { useActor, useRead } from '../../shared/api';
import { Empty, Result } from '../../shared/ui';
import { workspaceSections, type WorkspaceView } from '../../../../../filehub/app/workspace-runtime';

const Workspace = lazy(() => import('./workspace'));
export function FilehubPage() {
  const state = useRead('/integrations/filehub', z.object({enabled:z.boolean()}));
  const { '*': slug = '' } = useParams();
  const actor = useActor(), navigate = useNavigate();
  const view = !slug ? 'documents' : (Object.keys(workspaceSections) as WorkspaceView[]).find(key=>workspaceSections[key][0]===slug);
  if (!view) return <Empty title="FileHub bölümü bulunamadı"><Link to="/filehub">Belge Merkezi’ne dön</Link></Empty>;
  return <Result query={state}>{({enabled}) => enabled ?
    <div className="filehub-ui" key={actor.organizationId}>
      <Suspense fallback={<p role="status">FileHub yükleniyor…</p>}>
        <Workspace workspaceView={view} onWorkspaceNavigate={next=>{
          const section = workspaceSections[next];
          if (section) navigate('/filehub/'+section[0]);
        }}/>
      </Suspense>
    </div> : <Empty title="Bu kurumda FileHub bağlantısı tanımlı değil"><Building2 size={16}/> Kurum yöneticisi bağlantıyı etkinleştirebilir.</Empty>}</Result>;
}
