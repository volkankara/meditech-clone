import { ClipboardCheck, FileText, FolderOpen, Inbox } from "lucide-react";
import { workspaceSections, type WorkspaceView } from "./workspace-runtime";

const primary = [
  ["documents", FileText], ["quality", ClipboardCheck], ["spaces", FolderOpen], ["intake", Inbox],
] as const;
const more = ["overview", "activity", "archives", "settings"] as const;
const admin = ["users", "access", "system"] as const;

export function WorkspaceNavigation({ view, canManage, onNavigate }: {
  view: WorkspaceView;
  canManage: boolean;
  onNavigate: (next: WorkspaceView) => void;
}) {
  const inPrimary = primary.some(([section]) => section === view);
  return <nav className="fh-sections" aria-label="FileHub bölümleri">
    {primary.map(([section, Icon]) =>
      <button key={section} aria-current={section === view ? "page" : undefined} onClick={() => onNavigate(section)}>
        <Icon size={16} aria-hidden="true" />{workspaceSections[section][1]}
      </button>
    )}
    <details key={view}>
      <summary aria-label="Diğer bölümler">{inPrimary ? "Diğer bölümler" : workspaceSections[view][1]}</summary>
      <div>{[...more, ...(canManage ? admin : [])].map(section =>
        <button key={section} aria-current={section === view ? "page" : undefined} onClick={() => onNavigate(section)}>
          {workspaceSections[section][1]}
        </button>
      )}</div>
    </details>
  </nav>;
}
