"use client";

import {
  Activity,
  Archive,
  ArrowDownToLine,
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cloud,
  CloudUpload,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderKanban,
  Gauge,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Menu,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Upload,
  Users,
  X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

type User = { id: string; username: string; displayName: string; email?: string; role: "USER" | "ADMIN"; quotaBytes: string };
type Space = {
  id: string;
  name: string;
  description?: string;
  visibility: "PRIVATE" | "COMPANY_PUBLIC";
  quotaBytes: string;
  usedBytes: string;
  permissions?: string[];
  _count?: { members: number };
  owner?: { displayName: string };
};
type DavFile = {
  href: string;
  path: string;
  name: string;
  isDirectory: boolean;
  size: number;
  contentType: string | null;
  etag: string | null;
  fileId: string | null;
  modifiedAt: string | null;
};
type UploadItem = {
  localId: string;
  sessionId?: string;
  file: File;
  progress: number;
  uploadedBytes: number;
  speed: number;
  status: "waiting" | "uploading" | "paused" | "retrying" | "done" | "error";
  error?: string;
};
type ApiErrorPayload = { error?: { code?: string; message?: string; details?: unknown } };

const csrfHeader = "x-csrf-token";
const formatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${formatter.format(bytes / 1024 ** index)} ${units[index]}`;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toLocaleUpperCase("tr-TR");
}

function fileIcon(file: DavFile) {
  if (file.isDirectory) return <Folder size={20} />;
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (["xlsx", "xls", "csv"].includes(extension ?? "")) return <FileSpreadsheet size={20} />;
  if (["zip", "rar", "7z"].includes(extension ?? "")) return <FileArchive size={20} />;
  if (["pdf", "txt", "doc", "docx"].includes(extension ?? "")) return <FileText size={20} />;
  return <File size={20} />;
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => ({})) as T & ApiErrorPayload;
  if (!response.ok) {
    const error = new Error(payload.error?.message ?? "İşlem tamamlanamadı.") as Error & { code?: string; details?: unknown };
    error.code = payload.error?.code;
    error.details = payload.error?.details;
    throw error;
  }
  return payload;
}

async function digestFingerprint(file: File, spaceId: string, directory: string): Promise<string> {
  const sampleSize = Math.min(1024 * 1024, file.size);
  const [first, last] = await Promise.all([
    file.slice(0, sampleSize).arrayBuffer(),
    file.slice(Math.max(0, file.size - sampleSize), file.size).arrayBuffer(),
  ]);
  const encoder = new TextEncoder();
  const metadata = encoder.encode(`${file.name}\0${file.size}\0${file.lastModified}\0${spaceId}\0${directory}\0`);
  const merged = new Uint8Array(metadata.length + first.byteLength + last.byteLength);
  merged.set(metadata);
  merged.set(new Uint8Array(first), metadata.length);
  merged.set(new Uint8Array(last), metadata.length + first.byteLength);
  const hash = await crypto.subtle.digest("SHA-256", merged);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function saveUploadState(item: UploadItem) {
  const request = indexedDB.open("dosya-merkezi", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("uploads", { keyPath: "localId" });
  request.onsuccess = () => {
    const transaction = request.result.transaction("uploads", "readwrite");
    transaction.objectStore("uploads").put({
      localId: item.localId,
      sessionId: item.sessionId,
      name: item.file.name,
      size: item.file.size,
      lastModified: item.file.lastModified,
      uploadedBytes: item.uploadedBytes,
      status: item.status,
      updatedAt: Date.now(),
    });
    transaction.oncomplete = () => request.result.close();
  };
}

function removeUploadState(localId: string) {
  const request = indexedDB.open("dosya-merkezi", 1);
  request.onsuccess = () => {
    const transaction = request.result.transaction("uploads", "readwrite");
    transaction.objectStore("uploads").delete(localId);
    transaction.oncomplete = () => request.result.close();
  };
}

export function PortalApp() {
  const [user, setUser] = useState<User | null>(null);
  const [csrf, setCsrf] = useState("");
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<Space | null>(null);
  const [files, setFiles] = useState<DavFile[]>([]);
  const [currentPath, setCurrentPath] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState("");
  const [connectionError, setConnectionError] = useState(false);
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [savingSpace, setSavingSpace] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pausedRef = useRef(new Set<string>());

  const api = useCallback(async <T,>(path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (csrf && init.method && !["GET", "HEAD"].includes(init.method)) headers.set(csrfHeader, csrf);
    if (init.body && !(init.body instanceof Blob) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return parseResponse<T>(await fetch(path, { ...init, headers, credentials: "include" }));
  }, [csrf]);

  const loadSpaces = useCallback(async () => {
    const items = await api<Space[]>("/api/spaces");
    setSpaces(items);
  }, [api]);

  useEffect(() => {
    void (async () => {
      try {
        const currentUser = await parseResponse<User>(await fetch("/api/me", { credentials: "include" }));
        const csrfResponse = await parseResponse<{ csrfToken: string }>(await fetch("/api/auth/csrf", { credentials: "include" }));
        setUser(currentUser);
        setCsrf(csrfResponse.csrfToken);
        const items = await parseResponse<Space[]>(await fetch("/api/spaces", { credentials: "include" }));
        setSpaces(items);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        setConnectionError(!message.includes("Oturum"));
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await parseResponse<{ user: User; csrfToken: string }>(await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      }));
      setUser(result.user);
      setCsrf(result.csrfToken);
      setConnectionError(false);
      const items = await parseResponse<Space[]>(await fetch("/api/spaces", { credentials: "include" }));
      setSpaces(items);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Giriş yapılamadı.");
    }
  };

  const logout = async () => {
    await api<void>("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setUser(null);
    setSpaces([]);
    setSelectedSpace(null);
  };

  const openSpace = async (space: Space) => {
    setSelectedSpace(space);
    setCurrentPath("");
    setSearch("");
    const [detail, entries] = await Promise.all([
      api<Space>(`/api/spaces/${space.id}`),
      api<DavFile[]>(`/api/spaces/${space.id}/files?path=`),
    ]);
    setSelectedSpace(detail);
    setFiles(entries);
  };

  const openFolder = async (name: string) => {
    if (!selectedSpace) return;
    const nextPath = [currentPath, name].filter(Boolean).join("/");
    setFiles(await api<DavFile[]>(`/api/spaces/${selectedSpace.id}/files?path=${encodeURIComponent(nextPath)}`));
    setCurrentPath(nextPath);
  };

  const createSpace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingSpace(true);
    const form = new FormData(event.currentTarget);
    try {
      await api<Space>("/api/spaces", {
        method: "POST",
        body: JSON.stringify({
          name: form.get("name"),
          description: form.get("description"),
          visibility: form.get("visibility"),
          quotaBytes: String(Number(form.get("quotaGb")) * 1024 ** 3),
        }),
      });
      setCreateOpen(false);
      await loadSpaces();
    } finally {
      setSavingSpace(false);
    }
  };

  const updateUpload = useCallback((localId: string, patch: Partial<UploadItem>) => {
    setUploads((current) => current.map((item) => {
      if (item.localId !== localId) return item;
      const updated = { ...item, ...patch };
      saveUploadState(updated);
      return updated;
    }));
  }, []);

  const uploadFile = async (item: UploadItem) => {
    if (!selectedSpace) return;
    const startedAt = performance.now();
    try {
      const fingerprint = await digestFingerprint(item.file, selectedSpace.id, currentPath);
      const session = await api<{ id: string; uploadedBytes: string; chunkSize: number; nextChunk: number }>("/api/uploads", {
        method: "POST",
        body: JSON.stringify({
          spaceId: selectedSpace.id,
          directory: currentPath,
          filename: item.file.name,
          fileSize: String(item.file.size),
          lastModified: String(item.file.lastModified),
          fingerprint,
        }),
      });
      let offset = Number(session.uploadedBytes);
      let index = session.nextChunk;
      const chunkSize = session.chunkSize;
      updateUpload(item.localId, { sessionId: session.id, status: "uploading", uploadedBytes: offset, progress: offset / item.file.size * 100 });

      while (offset < item.file.size) {
        if (pausedRef.current.has(item.localId)) return;
        const chunk = item.file.slice(offset, Math.min(offset + chunkSize, item.file.size));
        let attempt = 0;
        while (true) {
          try {
            const response = await fetch(`/api/uploads/${session.id}/chunks/${index}`, {
              method: "PUT",
              headers: { [csrfHeader]: csrf, "Content-Type": "application/octet-stream" },
              credentials: "include",
              body: chunk,
            });
            await parseResponse<{ uploadedBytes: string; nextChunk: number }>(response);
            break;
          } catch (error) {
            attempt += 1;
            if (attempt > 5) throw error;
            updateUpload(item.localId, { status: "retrying" });
            await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** (attempt - 1), 30_000)));
          }
        }
        offset += chunk.size;
        index += 1;
        const elapsedSeconds = Math.max((performance.now() - startedAt) / 1000, 0.1);
        updateUpload(item.localId, { status: "uploading", uploadedBytes: offset, progress: offset / item.file.size * 100, speed: offset / elapsedSeconds });
      }
      await api<void>(`/api/uploads/${session.id}/complete`, { method: "POST" });
      updateUpload(item.localId, { status: "done", progress: 100, uploadedBytes: item.file.size });
      removeUploadState(item.localId);
      setFiles(await api<DavFile[]>(`/api/spaces/${selectedSpace.id}/files?path=${encodeURIComponent(currentPath)}`));
    } catch (error) {
      updateUpload(item.localId, { status: "error", error: error instanceof Error ? error.message : "Upload tamamlanamadı." });
    }
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    if (!selectedSpace) return;
    const pending = Array.from(fileList).map((file): UploadItem => ({
      localId: crypto.randomUUID(),
      file,
      progress: 0,
      uploadedBytes: 0,
      speed: 0,
      status: "waiting",
    }));
    setUploads((current) => [...current, ...pending]);
    setUploadOpen(true);
    for (let cursor = 0; cursor < pending.length; cursor += 3) {
      await Promise.all(pending.slice(cursor, cursor + 3).map(uploadFile));
    }
  };

  const pauseUpload = async (item: UploadItem) => {
    pausedRef.current.add(item.localId);
    updateUpload(item.localId, { status: "paused" });
    if (item.sessionId) await api(`/api/uploads/${item.sessionId}/pause`, { method: "POST" }).catch(() => undefined);
  };

  const resumeUpload = async (item: UploadItem) => {
    pausedRef.current.delete(item.localId);
    if (item.sessionId) await api(`/api/uploads/${item.sessionId}/resume`, { method: "POST" });
    void uploadFile(item);
  };

  const cancelUpload = async (item: UploadItem) => {
    pausedRef.current.add(item.localId);
    if (item.sessionId) await api(`/api/uploads/${item.sessionId}`, { method: "DELETE" }).catch(() => undefined);
    removeUploadState(item.localId);
    setUploads((current) => current.filter((upload) => upload.localId !== item.localId));
  };

  const filteredSpaces = useMemo(() => spaces.filter((space) => space.name.toLocaleLowerCase("tr-TR").includes(search.toLocaleLowerCase("tr-TR"))), [spaces, search]);
  const filteredFiles = useMemo(() => files.filter((file) => file.name.toLocaleLowerCase("tr-TR").includes(search.toLocaleLowerCase("tr-TR"))), [files, search]);

  if (booting) return <div className="boot"><div className="brand-mark">DM</div><LoaderCircle className="spin" size={22} /><span>Güvenli çalışma alanı hazırlanıyor</span></div>;
  if (!user) return <LoginScreen onSubmit={login} error={authError} connectionError={connectionError} />;

  const totalUsed = spaces.reduce((sum, space) => sum + Number(space.usedBytes), 0);
  const totalQuota = spaces.reduce((sum, space) => sum + Number(space.quotaBytes), 0);

  return (
    <div className="portal-shell">
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="sidebar-brand"><div className="brand-mark small">DM</div><div><strong>Dosya Merkezi</strong><span>Teknik Ofis</span></div><button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Menüyü kapat"><X size={18} /></button></div>
        <nav className="main-nav" aria-label="Ana menü">
          <button className={!selectedSpace ? "active" : ""} onClick={() => { setSelectedSpace(null); setSearch(""); }}><LayoutDashboard size={18} /><span>Genel Bakış</span></button>
          <button onClick={() => setSelectedSpace(null)}><FolderKanban size={18} /><span>Ortak Alanlar</span><b>{spaces.length}</b></button>
          <button><Activity size={18} /><span>Aktivite</span></button>
          <button><Archive size={18} /><span>Arşivler</span></button>
        </nav>
        {user.role === "ADMIN" && <div className="nav-section"><p>YÖNETİM</p><button><Users size={18} /><span>Kullanıcılar</span></button><button><Gauge size={18} /><span>Sistem Durumu</span></button><button><Settings size={18} /><span>Ayarlar</span></button></div>}
        <div className="sidebar-storage"><div className="storage-title"><span>Alan kullanımı</span><HardDrive size={16} /></div><strong>{formatBytes(totalUsed)}</strong><span>{totalQuota ? `${formatBytes(totalQuota)} ortak alan kotası` : "Henüz kota ayrılmadı"}</span><div className="mini-progress"><i style={{ width: `${totalQuota ? Math.min(totalUsed / totalQuota * 100, 100) : 0}%` }} /></div></div>
        <button className="profile-chip" onClick={logout}><span className="avatar">{initials(user.displayName)}</span><span><strong>{user.displayName}</strong><small>{user.role === "ADMIN" ? "Sistem yöneticisi" : "Teknik ofis"}</small></span><LogOut size={17} /></button>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Menüyü aç"><Menu size={20} /></button>
          <div className="global-search"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={selectedSpace ? "Bu alanda dosya ara" : "Ortak alan ara"} aria-label="Ara"/><kbd>⌘ K</kbd></div>
          <div className="top-actions"><button className="icon-button" aria-label="Yardım"><CircleHelp size={19} /></button><button className="icon-button notification" aria-label="Bildirimler"><Bell size={19} /><i /></button><span className="top-divider"/><div className="compact-user"><span className="avatar light">{initials(user.displayName)}</span><span>{user.displayName}</span><ChevronDown size={15} /></div></div>
        </header>

        {!selectedSpace ? (
          <section className="content dashboard-content">
            <div className="page-heading"><div><span className="eyebrow">ÇALIŞMA ALANI</span><h1>Günaydın, {user.displayName.split(" ")[0]}</h1><p>Erişebildiğiniz ortak alanlar ve güncel depolama durumu.</p></div><button className="primary-button" onClick={() => setCreateOpen(true)}><Plus size={18} />Ortak Alan Oluştur</button></div>

            <div className="status-strip"><div className="status-icon"><ShieldCheck size={21} /></div><div><strong>Dosyalarınız Nextcloud üzerinde korunuyor</strong><span>Portal doğrudan depolama alanına erişmez; tüm işlemler yetki denetiminden geçer.</span></div><span className="secure-badge"><i /> GÜVENLİ BAĞLANTI</span></div>

            <div className="summary-grid">
              <article><div className="summary-icon blue"><FolderKanban size={20} /></div><span>Aktif ortak alan</span><strong>{spaces.length}</strong><small>Erişiminiz olan alanlar</small></article>
              <article><div className="summary-icon green"><HardDrive size={20} /></div><span>Kullanılan alan</span><strong>{formatBytes(totalUsed)}</strong><small>{totalQuota ? `%${formatter.format(totalUsed / totalQuota * 100)} ayrılan kotadan` : "Kota ayrılmadı"}</small></article>
              <article><div className="summary-icon amber"><CloudUpload size={20} /></div><span>Devam eden yükleme</span><strong>{uploads.filter((item) => !["done", "error"].includes(item.status)).length}</strong><small>Tarayıcıda aktif oturum</small></article>
            </div>

            <div className="section-heading"><div><h2>Ortak Alanlar</h2><span>{filteredSpaces.length} alan</span></div><button className="text-button">Tümünü görüntüle <ChevronRight size={16}/></button></div>
            {filteredSpaces.length ? <div className="space-grid">{filteredSpaces.map((space) => {
              const used = Number(space.usedBytes); const quota = Number(space.quotaBytes); const percent = quota ? used / quota * 100 : 0;
              return <button className="space-card" key={space.id} onClick={() => void openSpace(space)}><div className="space-top"><span className={`space-folder ${space.visibility === "COMPANY_PUBLIC" ? "public" : ""}`}><Folder size={23} fill="currentColor" /></span><MoreHorizontal size={19}/></div><h3>{space.name}</h3><p>{space.description || "Bu ortak alan için açıklama eklenmemiş."}</p><div className="space-meta"><span><Users size={15}/>{(space._count?.members ?? 0) + 1} üye</span><span className={`visibility ${space.visibility === "COMPANY_PUBLIC" ? "company" : ""}`}>{space.visibility === "COMPANY_PUBLIC" ? <Building2 size={13}/> : <LockKeyhole size={13}/>} {space.visibility === "COMPANY_PUBLIC" ? "Şirket içi" : "Özel"}</span></div><div className="space-usage"><div><span>{formatBytes(used)} kullanıldı</span><b>{formatBytes(quota)}</b></div><div className="mini-progress"><i style={{ width: `${Math.min(percent, 100)}%` }}/></div></div></button>;
            })}</div> : <EmptySpaces onCreate={() => setCreateOpen(true)} />}
          </section>
        ) : (
          <section className="content files-content">
            <div className="breadcrumbs"><button onClick={() => setSelectedSpace(null)}>Ortak Alanlar</button><ChevronRight size={15}/><button onClick={() => { setCurrentPath(""); void openSpace(selectedSpace); }}>{selectedSpace.name}</button>{currentPath.split("/").filter(Boolean).map((segment) => <span key={segment}><ChevronRight size={15}/><b>{segment}</b></span>)}</div>
            <div className="page-heading file-heading"><div><div className="title-row"><span className="large-folder"><Folder size={26} fill="currentColor"/></span><div><h1>{currentPath.split("/").at(-1) || selectedSpace.name}</h1><p>{selectedSpace.visibility === "COMPANY_PUBLIC" ? "Şirket içindeki tüm aktif kullanıcılar görüntüleyebilir" : "Yalnızca eklenen üyeler erişebilir"}</p></div></div></div><div className="heading-actions"><button className="secondary-button"><Plus size={17}/>Yeni Klasör</button><button className="primary-button" onClick={() => fileInputRef.current?.click()}><Upload size={17}/>Dosya Yükle</button><input ref={fileInputRef} hidden type="file" multiple onChange={(event) => event.target.files && void handleFiles(event.target.files)}/></div></div>
            <div className="file-toolbar"><div><button className="toolbar-button active">Tümü</button><button className="toolbar-button">Dosyalar</button><button className="toolbar-button">Klasörler</button></div><span>{filteredFiles.length} öğe</span></div>
            <div className="drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void handleFiles(event.dataTransfer.files); }}><CloudUpload size={20}/><span>Dosyaları yüklemek için buraya sürükleyin</span><button onClick={() => fileInputRef.current?.click()}>Dosya seç</button></div>
            <div className="file-table-wrap"><table className="file-table"><thead><tr><th className="check-cell"><input type="checkbox" aria-label="Tümünü seç"/></th><th>Ad</th><th>Sahibi</th><th>Değiştirilme</th><th>Boyut</th><th aria-label="İşlemler"/></tr></thead><tbody>{filteredFiles.map((file) => <tr key={file.href} onDoubleClick={() => file.isDirectory && void openFolder(file.name)}><td className="check-cell"><input type="checkbox" aria-label={`${file.name} seç`}/></td><td><button className="file-name" onClick={() => file.isDirectory && void openFolder(file.name)}><span className={`file-icon ${file.isDirectory ? "folder" : ""}`}>{fileIcon(file)}</span><span><strong>{file.name}</strong><small>{file.isDirectory ? "Klasör" : file.contentType || "Dosya"}</small></span></button></td><td>{selectedSpace.owner?.displayName || user.displayName}</td><td>{formatDate(file.modifiedAt)}</td><td>{file.isDirectory ? "—" : formatBytes(file.size)}</td><td>{file.isDirectory ? <button className="icon-button"><MoreHorizontal size={18}/></button> : <button className="icon-button" title="İndir" onClick={() => window.open(`/api/spaces/${selectedSpace.id}/files/download?path=${encodeURIComponent([currentPath, file.name].filter(Boolean).join("/"))}`, "_blank")}><ArrowDownToLine size={17}/></button>}</td></tr>)}</tbody></table>{!filteredFiles.length && <div className="empty-files"><Folder size={36}/><strong>Bu klasör boş</strong><span>Dosyaları sürükleyin veya “Dosya Yükle” ile başlayın.</span></div>}</div>
            <div className="file-footer"><span>{filteredFiles.length} öğe</span><span>{formatBytes(filteredFiles.reduce((sum, file) => sum + file.size, 0))}</span></div>
          </section>
        )}
      </main>

      {createOpen && <CreateSpaceModal onClose={() => setCreateOpen(false)} onSubmit={createSpace} saving={savingSpace} />}
      {(uploadOpen || uploads.length > 0) && <UploadPanel items={uploads} open={uploadOpen} onToggle={() => setUploadOpen((value) => !value)} onPause={pauseUpload} onResume={resumeUpload} onCancel={cancelUpload} />}
    </div>
  );
}

function LoginScreen({ onSubmit, error, connectionError }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void; error: string; connectionError: boolean }) {
  return <main className="login-page"><section className="login-story"><div className="login-brand"><div className="brand-mark">DM</div><span><strong>Dosya Merkezi</strong><small>TEKNİK OFİS</small></span></div><div className="story-content"><span className="story-kicker"><ShieldCheck size={16}/>Şirket içi güvenli dosya paylaşımı</span><h1>Projeleriniz,<br/>tek ve güvenli bir yerde.</h1><p>Büyük teknik dosyaları kesintisiz yükleyin, ekip erişimlerini yönetin ve tüm hareketleri izleyin.</p><div className="story-features"><div><CloudUpload size={21}/><span><strong>Kesintisiz yükleme</strong><small>Büyük dosyalarda duraklatın, kaldığınız yerden devam edin.</small></span></div><div><Users size={21}/><span><strong>Net erişim kontrolü</strong><small>Her kullanıcı için görüntüleme, yükleme ve yönetim yetkileri.</small></span></div><div><KeyRound size={21}/><span><strong>Nextcloud altyapısı</strong><small>Dosyalar fiziksel depolamaya doğrudan yazılmaz.</small></span></div></div></div><div className="story-foot"><span><i/> Sistem bağlantısı şifrelenir</span><span>Sürüm 0.1</span></div></section><section className="login-form-side"><form className="login-card" onSubmit={onSubmit}><div className="mobile-login-brand"><div className="brand-mark small">DM</div><strong>Dosya Merkezi</strong></div><span className="eyebrow">HOŞ GELDİNİZ</span><h2>Hesabınıza giriş yapın</h2><p>Teknik ofis çalışma alanınıza erişmek için şirket hesabınızı kullanın.</p>{connectionError && <div className="connection-notice"><Cloud size={17}/><span>Portal API bağlantısı bekleniyor. Sunucu çalıştığında giriş kullanılabilir olacak.</span></div>}<label>Kullanıcı adı<input name="username" autoComplete="username" required minLength={2} placeholder="kullanici.adi"/></label><label>Parola<div className="password-field"><input name="password" type="password" autoComplete="current-password" required minLength={8} placeholder="••••••••••••"/><LockKeyhole size={17}/></div></label>{error && <div className="form-error">{error}</div>}<button className="login-button" type="submit">Giriş Yap <ChevronRight size={18}/></button><div className="login-help"><CircleHelp size={16}/><span>Giriş sorunu yaşıyorsanız sistem yöneticinizle iletişime geçin.</span></div></form><footer>Dosya Merkezi · Yetkisiz erişim girişimleri kaydedilir.</footer></section></main>;
}

function EmptySpaces({ onCreate }: { onCreate: () => void }) {
  return <div className="empty-spaces"><span className="empty-art"><FolderKanban size={34}/></span><h3>Henüz ortak alanınız yok</h3><p>Proje dosyalarını ekibinizle paylaşmak için ilk ortak alanı oluşturun.</p><button className="secondary-button" onClick={onCreate}><Plus size={17}/>Ortak Alan Oluştur</button></div>;
}

function CreateSpaceModal({ onClose, onSubmit, saving }: { onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; saving: boolean }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal" onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">YENİ ÇALIŞMA ALANI</span><h2>Ortak Alan Oluştur</h2><p>Alan görünürlüğünü ve depolama sınırını belirleyin.</p></div><button type="button" className="icon-button" onClick={onClose}><X size={19}/></button></div><div className="modal-body"><label>Alan adı<input name="name" required minLength={2} maxLength={120} placeholder="Örn. Ankara Hızlı Tren Projesi"/></label><label>Açıklama<textarea name="description" maxLength={500} placeholder="Bu alanda hangi proje dosyalarının tutulacağını kısaca açıklayın."/></label><fieldset><legend>Görünürlük</legend><label className="choice-card"><input type="radio" name="visibility" value="PRIVATE" defaultChecked/><span className="choice-icon"><LockKeyhole size={18}/></span><span><strong>Özel alan</strong><small>Yalnızca eklediğiniz kullanıcılar görebilir.</small></span><Check size={18}/></label><label className="choice-card"><input type="radio" name="visibility" value="COMPANY_PUBLIC"/><span className="choice-icon"><Building2 size={18}/></span><span><strong>Şirket içi</strong><small>Tüm aktif şirket kullanıcıları görüntüleyebilir.</small></span><Check size={18}/></label></fieldset><label>Alan kotası<div className="quota-input"><input name="quotaGb" type="number" min="1" max="100" defaultValue="20" required/><span>GB</span></div></label></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button" disabled={saving}>{saving ? <LoaderCircle className="spin" size={17}/> : <Plus size={17}/>}Alanı Oluştur</button></div></form></div>;
}

function UploadPanel({ items, open, onToggle, onPause, onResume, onCancel }: { items: UploadItem[]; open: boolean; onToggle: () => void; onPause: (item: UploadItem) => void; onResume: (item: UploadItem) => void; onCancel: (item: UploadItem) => void }) {
  const finished = items.filter((item) => item.status === "done").length;
  return <aside className={`upload-panel ${open ? "open" : "collapsed"}`}><button className="upload-panel-head" onClick={onToggle}><span><CloudUpload size={18}/><strong>Yüklemeler</strong><small>{finished}/{items.length} tamamlandı</small></span><ChevronDown size={18}/></button>{open && <div className="upload-list">{items.map((item) => <div className="upload-row" key={item.localId}><div className="upload-file-icon"><FileArchive size={19}/></div><div className="upload-info"><div><strong title={item.file.name}>{item.file.name}</strong><span>{item.status === "done" ? <><Check size={13}/>Tamamlandı</> : item.status === "paused" ? "Duraklatıldı" : item.status === "retrying" ? "Bağlantı bekleniyor" : item.status === "error" ? item.error : `%${Math.round(item.progress)}`}</span></div><div className={`upload-progress ${item.status}`}><i style={{ width: `${item.progress}%` }}/></div><small>{formatBytes(item.uploadedBytes)} / {formatBytes(item.file.size)}{item.speed > 0 && item.status === "uploading" ? ` · ${formatBytes(item.speed)}/sn` : ""}</small></div><div className="upload-controls">{item.status === "uploading" || item.status === "retrying" ? <button onClick={() => void onPause(item)} title="Duraklat"><Pause size={16}/></button> : item.status === "paused" || item.status === "error" ? <button onClick={() => void onResume(item)} title="Devam et"><Play size={16}/></button> : null}{item.status !== "done" && <button onClick={() => void onCancel(item)} title="İptal"><X size={16}/></button>}</div></div>)}</div>}</aside>;
}
