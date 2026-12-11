declare module '@filehub/client' {
  import type { ComponentType } from 'react';
  type WorkspaceView = import('../../../filehub/app/workspace-runtime').WorkspaceView;
  export const PortalApp: ComponentType<{workspaceView: WorkspaceView; onWorkspaceNavigate: (view: WorkspaceView) => void}>;
}
declare module 'virtual:filehub-skin.css';
