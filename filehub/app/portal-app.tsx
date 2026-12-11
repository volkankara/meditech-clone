"use client";

import "./zod-browser-config";

/* eslint-disable @next/next/no-img-element -- Local SVG avoids vinext's next/image development-runtime incompatibility. */

import {
  Activity,
  Archive,
  ArrowDownToLine,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cloud,
  CloudUpload,
  Database,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Folder,
  FolderPlus,
  FolderKanban,
  Gauge,
  HardDrive,
  LayoutDashboard,
  Link2,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Mail,
  Menu,
  Moon,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScanText,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessAdmin, MyDelegationsCard } from "./access/access-admin";
import { DocumentCenter } from "./dms/documents-view";
import { QualityCenter } from "./dms/quality-center";
import { IntakeCenter } from "./dms/intake-view";
import { NotificationBell } from "./dms/notifications";
import { filehubFetch, filehubUrl, integrated, type WorkspaceView } from "./workspace-runtime";
import { WorkspaceNavigation } from "./workspace-nav";
import { consumeErpSsoFragment } from "./erp-sso";
import type { DmsSettings } from "./dms/shared";
import { EmptyPanel, PageTitle, StatusBadge, errorMessage, focusFormError, formatBytes, formatDate, formatDateTime, formatter, initials, parseResponse, setFormPending, useModalFocus, type ApiClient } from "./portal-ui";

type User = { id: string; username: string; displayName: string; email?: string; role: "USER" | "SYSTEM_ADMIN"; quotaBytes: string; mustChangePassword?: boolean; erpManaged?: boolean };
type Space = {
  id: string;
  name: string;
  description?: string;
  visibility: "PRIVATE" | "COMPANY_PUBLIC";
  kind?: "SHARED" | "PERSONAL" | "INTAKE";
  department?: string | null;
  quotaBytes: string;
  usedBytes: string;
  permissions?: string[];
  isOwner?: boolean;
  usagePercent?: number;
  provisioningStatus?: "PROVISIONING" | "ACTIVE" | "FAILED" | "DELETING";
  closedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  _count?: { members: number };
  activityCount30d?: number;
  owner?: { id: string; username?: string; displayName: string };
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
  file: File | null;
  name: string;
  size: number;
  lastModified: number;
  spaceId: string;
  directory: string;
  ownerUserId: string;
  progress: number;
  uploadedBytes: number;
  speed: number;
  status: "waiting" | "uploading" | "paused" | "retrying" | "done" | "error";
  error?: string;
};
const qualityFragment = "#kalite-merkezi";
function landingView(): PortalView {
  if (window.location.hash === qualityFragment) return "quality";
  const section = new URLSearchParams(window.location.search).get("section");
  return section === "spaces" || section === "documents" || section === "quality" || section === "intake" ? section : "overview";
}

type PortalView = "overview" | "spaces" | "documents" | "intake" | "quality" | "activity" | "archives" | "users" | "access" | "system" | "settings";
type FileFilter = "all" | "files" | "folders";
type Notice = { kind: "success" | "error" | "info"; message: string };
type ActivityItem = { id: string; action: string; objectType: string; objectName?: string; outcome?: "SUCCESS" | "DENIED" | "FAILED"; createdAt: string; user?: { id: string; username?: string; displayName: string }; space?: { id: string; name: string } };
type ArchiveItem = { id: string; status: "QUEUED" | "PROCESSING" | "READY" | "FAILED" | "EXPIRED" | "CANCELLED"; progress: number; sizeBytes: string | null; errorCode?: string; requiresRebuild?: boolean; createdAt: string; completedAt?: string; expiresAt?: string; space: { id: string; name: string }; requestedBy: { id: string; displayName: string } };
type ManagedUser = { id: string; username: string; email?: string; displayName: string; role: "USER" | "SYSTEM_ADMIN"; status: "ACTIVE" | "DISABLED"; quotaBytes: string; erpManaged?: boolean; mustChangePassword?: boolean; passwordResetPending?: boolean; createdAt: string; updatedAt?: string; _count?: { ownedSpaces: number; memberships: number } };
type ManagedUserDetail = ManagedUser & {
  failedLoginCount: number;
  lockedUntil?: string;
  passwordChangedAt: string;
  sessions: { id: string; ipAddress?: string; userAgent?: string; createdAt: string; lastSeenAt: string; expiresAt: string; revokedAt?: string }[];
  ownedSpaces: { id: string; name: string; visibility: Space["visibility"]; provisioningStatus: NonNullable<Space["provisioningStatus"]>; quotaBytes: string; usedBytes: string }[];
  memberships: { id: string; role: SpaceMember["role"]; permissions: number; createdAt: string; space: { id: string; name: string; visibility: Space["visibility"]; provisioningStatus: NonNullable<Space["provisioningStatus"]> } }[];
  passwordResetTokens: { id: string; createdAt: string; expiresAt: string; usedAt?: string; revokedAt?: string; createdBy?: { id: string; displayName: string } }[];
  activity: ActivityItem[];
};
type SystemStatus = { status: "operational" | "degraded"; services: { api: string; database: string; fileService: string }; counts: { users: number; spaces: number; activeUploads: number; sessions: number }; uptimeSeconds: number; environment: string; checkedAt: string };
type PortalSettings = { meditechPortalUrl?: string; sessionTtlHours: number; maxUploadSizeBytes: string; maxConcurrentUploads: number; maxSharedSpacesPerUser: number; defaultUserQuotaBytes: string; archiveEnabled: boolean; publicSharingEnabled: boolean; separationOfDuties?: boolean; aiClassification?: boolean; storageWarningPercent: number; storageCriticalPercent: number };
type FileAction = { mode: "rename" | "delete"; file: DavFile };
type SpaceTab = "files" | "documents" | "members" | "activity" | "shares" | "settings";
type SpaceMember = { id: string; userId: string; role: "VIEWER" | "CONTRIBUTOR" | "EDITOR" | "REVIEWER" | "MANAGER" | "CUSTOM"; permissions: number; createdAt: string; user: { id: string; username: string; displayName: string; email?: string; status: "ACTIVE" | "DISABLED" } };
type MemberCandidate = { id: string; username: string; displayName: string; email?: string };
type SpaceUsage = { usedBytes: string; quotaBytes: string; availableBytes: string; usagePercent: number };
type SpaceActivityPage = { items: ActivityItem[]; nextCursor: string | null };
type PublicShareItem = { id: string; path: string; tokenHint?: string; allowDownload: boolean; allowUpload: boolean; passwordRequired: boolean; status: "ACTIVE" | "REVOKED" | "EXPIRED"; expiresAt?: string; createdAt: string; revokedAt?: string; createdBy: { id: string; displayName: string } };

const csrfHeader = "x-csrf-token";
const minimumShareDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

function fileIcon(file: DavFile) {
  if (file.isDirectory) return <Folder size={20} />;
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (["xlsx", "xls", "csv"].includes(extension ?? "")) return <FileSpreadsheet size={20} />;
  if (["zip", "rar", "7z"].includes(extension ?? "")) return <FileArchive size={20} />;
  if (["pdf", "txt", "doc", "docx"].includes(extension ?? "")) return <FileText size={20} />;
  return <File size={20} />;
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
    const uploads = transaction.objectStore("uploads");
    if (item.status === "done") uploads.delete(item.localId);
    else uploads.put({
      localId: item.localId,
      sessionId: item.sessionId,
      name: item.name,
      size: item.size,
      lastModified: item.lastModified,
      spaceId: item.spaceId,
      directory: item.directory,
      ownerUserId: item.ownerUserId,
      uploadedBytes: item.uploadedBytes,
      status: item.status,
      updatedAt: Date.now(),
    });
    transaction.oncomplete = () => request.result.close();
  };
}

function loadUploadStates(ownerUserId: string): Promise<UploadItem[]> {
  return new Promise((resolve) => {
    const request = indexedDB.open("dosya-merkezi", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("uploads", { keyPath: "localId" });
    request.onerror = () => resolve([]);
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("uploads")) {
        database.close();
        resolve([]);
        return;
      }
      const transaction = database.transaction("uploads", "readwrite");
      const getAll = transaction.objectStore("uploads").getAll();
      getAll.onerror = () => resolve([]);
      getAll.onsuccess = () => {
        const items = (getAll.result as Array<Record<string, unknown>>).flatMap((record): UploadItem[] => {
          if (record.ownerUserId !== ownerUserId || typeof record.localId !== "string" || typeof record.name !== "string" || typeof record.spaceId !== "string") return [];
          // Eski sürümlerin sakladığı tamamlanmış dosyalar yeniden seçilmeyi beklemiyor.
          if (record.status === "done") {
            transaction.objectStore("uploads").delete(record.localId);
            return [];
          }
          const size = Number(record.size);
          const uploadedBytes = Number(record.uploadedBytes ?? 0);
          if (!Number.isFinite(size) || size <= 0) return [];
          return [{
            localId: record.localId,
            sessionId: typeof record.sessionId === "string" ? record.sessionId : undefined,
            file: null,
            name: record.name,
            size,
            lastModified: Number(record.lastModified ?? 0),
            spaceId: record.spaceId,
            directory: typeof record.directory === "string" ? record.directory : "",
            ownerUserId,
            progress: Math.min(100, Math.max(0, uploadedBytes / size * 100)),
            uploadedBytes,
            speed: 0,
            status: "paused",
            error: "Sayfa yenilendi. Devam etmek için aynı dosyayı yeniden seçin.",
          }];
        });
        resolve(items);
      };
      transaction.oncomplete = () => database.close();
    };
  });
}

function removeUploadState(localId: string) {
  const request = indexedDB.open("dosya-merkezi", 1);
  request.onsuccess = () => {
    const transaction = request.result.transaction("uploads", "readwrite");
    transaction.objectStore("uploads").delete(localId);
    transaction.oncomplete = () => request.result.close();
  };
}

export function PortalApp({ workspaceView, onWorkspaceNavigate }: { workspaceView?: WorkspaceView; onWorkspaceNavigate?: (view: WorkspaceView) => void } = {}) {
  const [user, setUser] = useState<User | null>(null);
  const [csrf, setCsrf] = useState("");
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<Space | null>(null);
  const [files, setFiles] = useState<DavFile[]>([]);
  const [currentPath, setCurrentPath] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState("");
  const [authSuccess, setAuthSuccess] = useState("");
  const [connectionError, setConnectionError] = useState(false);
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [savingSpace, setSavingSpace] = useState(false);
  const [view, setView] = useState<PortalView>(workspaceView ?? "overview");
  const [previousRoute, setPreviousRoute] = useState(workspaceView);
  const [fileFilter, setFileFilter] = useState<FileFilter>("all");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [activityItems, setActivityItems] = useState<ActivityItem[]>([]);
  const [activityCursor, setActivityCursor] = useState<string | null>(null);
  const [archiveItems, setArchiveItems] = useState<ArchiveItem[]>([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [managedUserDetail, setManagedUserDetail] = useState<ManagedUserDetail | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [portalSettings, setPortalSettings] = useState<PortalSettings | null>(null);
  const [dmsSettings, setDmsSettings] = useState<DmsSettings | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [fileAction, setFileAction] = useState<FileAction | null>(null);
  const [spaceTab, setSpaceTab] = useState<SpaceTab>("files");
  const [spaceMembers, setSpaceMembers] = useState<SpaceMember[]>([]);
  const [memberCandidates, setMemberCandidates] = useState<MemberCandidate[]>([]);
  const [spaceActivity, setSpaceActivity] = useState<ActivityItem[]>([]);
  const [spaceActivityCursor, setSpaceActivityCursor] = useState<string | null>(null);
  const [spaceUsage, setSpaceUsage] = useState<SpaceUsage | null>(null);
  const [publicShares, setPublicShares] = useState<PublicShareItem[]>([]);
  const [memberOpen, setMemberOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpError, setStepUpError] = useState("");
  const [stepUpTtlMinutes, setStepUpTtlMinutes] = useState<number | null>(null);
  const [createdShareUrl, setCreatedShareUrl] = useState("");
  const [resetCredential, setResetCredential] = useState<{ user: ManagedUser; resetToken: string; expiresAt: string } | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pausedRef = useRef(new Set<string>());
  const bootstrapStartedRef = useRef(false);
  const accountEpochRef = useRef(0);
  const stepUpPromiseRef = useRef<Promise<void> | null>(null);
  const stepUpResolveRef = useRef<(() => void) | null>(null);
  const stepUpRejectRef = useRef<((error: Error) => void) | null>(null);

  const requestStepUp = useCallback(() => {
    if (stepUpPromiseRef.current) return stepUpPromiseRef.current;
    setStepUpError("");
    setStepUpOpen(true);
    stepUpPromiseRef.current = new Promise<void>((resolve, reject) => {
      stepUpResolveRef.current = resolve;
      stepUpRejectRef.current = reject;
    });
    return stepUpPromiseRef.current;
  }, []);

  const cancelStepUp = useCallback(() => {
    const reject = stepUpRejectRef.current;
    stepUpPromiseRef.current = null;
    stepUpResolveRef.current = null;
    stepUpRejectRef.current = null;
    setStepUpOpen(false);
    setStepUpError("");
    reject?.(new Error("Yönetici doğrulaması iptal edildi."));
  }, []);

  const fetchWithStepUp = useCallback(async (path: string, init: RequestInit = {}) => {
    const accountEpoch = accountEpochRef.current;
    const headers = new Headers(init.headers);
    if (csrf && init.method && !["GET", "HEAD"].includes(init.method)) headers.set(csrfHeader, csrf);
    if (init.body && !(init.body instanceof Blob) && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const send = () => filehubFetch(path, { ...init, headers, credentials: "include" });
    const response = await send();
    if (path !== "/api/auth/step-up" && response.status === 403) {
      const payload = await response.clone().json().catch(() => ({})) as { error?: { code?: string; details?: { ttlMinutes?: unknown } } };
      if (payload.error?.code === "STEP_UP_REQUIRED") {
        const ttl = payload.error.details?.ttlMinutes;
        setStepUpTtlMinutes(typeof ttl === "number" && Number.isInteger(ttl) && ttl > 0 && ttl <= 60 ? ttl : null);
        await requestStepUp();
        if (accountEpoch !== accountEpochRef.current) throw new Error("Oturum değişti; işlemi yeniden başlatın.");
        return send(); // One retry only, and only after an explicit pre-action authentication challenge.
      }
    }
    return response;
  }, [csrf, requestStepUp]);

  const api = useCallback(async <T,>(path: string, init: RequestInit = {}) => parseResponse<T>(await fetchWithStepUp(path, init)), [fetchWithStepUp]);

  useEffect(() => () => {
    accountEpochRef.current += 1;
    stepUpRejectRef.current?.(new Error("Oturum kapandı; işlemi yeniden başlatın."));
    stepUpPromiseRef.current = null;
    stepUpResolveRef.current = null;
    stepUpRejectRef.current = null;
  }, []);

  const loadSpaces = useCallback(async () => {
    const items = await api<Space[]>("/api/spaces");
    setSpaces(items);
  }, [api]);

  const showNotice = useCallback((kind: Notice["kind"], message: string) => setNotice({ kind, message }), []);

  // Oturum verileri paralel alınır; her istek kendi zincirinde ayrıştırılır ki bir 403 diğeri beklenirken
  // işlenmemiş promise reddine dönüşmesin. Geçici parola değişimi bekleyen kullanıcı için çağrılmaz.
  const loadPortalData = useCallback(async () => {
    const [items, settings, dms] = await Promise.all([
      filehubFetch("/api/spaces", { credentials: "include" }).then((response) => parseResponse<Space[]>(response)),
      filehubFetch("/api/settings", { credentials: "include" }).then((response) => parseResponse<PortalSettings>(response)),
      filehubFetch("/api/dms/settings", { credentials: "include" }).then((response) => parseResponse<DmsSettings>(response)).catch(() => null),
    ]);
    setSpaces(items);
    setPortalSettings(settings);
    setDmsSettings(dms);
  }, []);

  const fetchViewData = useCallback(async (nextView: PortalView, signal?: AbortSignal) => {
    const read = <T,>(path: string) => api<T>(path, {signal});
    try {
      if (nextView === "activity") {
        if (user?.role === "SYSTEM_ADMIN") {
          const page = await read<SpaceActivityPage>("/api/admin/activity?limit=100");
          setActivityItems(page.items);
          setActivityCursor(page.nextCursor);
        } else {
          setActivityItems(await read<ActivityItem[]>("/api/activity?limit=100"));
          setActivityCursor(null);
        }
      }
      if (nextView === "archives") setArchiveItems(await read<ArchiveItem[]>("/api/archives?limit=100"));
      if (nextView === "users") setManagedUsers(await read<ManagedUser[]>("/api/admin/users"));
      if (nextView === "system") setSystemStatus(await read<SystemStatus>("/api/system/status"));
      if (nextView === "settings") setPortalSettings(await read<PortalSettings>("/api/settings"));
    } catch (error) {
      if (!signal?.aborted) showNotice("error", errorMessage(error));
    }
  }, [api, showNotice, user]);
  const loadView = useCallback(async (nextView: PortalView) => {
    setContentLoading(true);
    try { await fetchViewData(nextView); } finally { setContentLoading(false); }
  }, [fetchViewData]);

  const displayView = useCallback((nextView: PortalView) => {
    setView(nextView);
    setSelectedSpace(null);
    setCurrentPath("");
    setSearch("");
    setSidebarOpen(false);
    void loadView(nextView);
  }, [loadView]);

  const navigate = useCallback((nextView: PortalView) => {
    if (onWorkspaceNavigate) {
      if (nextView === workspaceView) displayView(nextView);
      else onWorkspaceNavigate(nextView);
      return;
    }
    const url = new URL(window.location.href);
    if (nextView === "quality" && url.hash !== qualityFragment) {
      window.history.replaceState({ ...window.history.state, portalView: view }, "");
      url.hash = qualityFragment;
      window.history.pushState(window.history.state, "", url);
    } else if (nextView !== "quality" && url.hash === qualityFragment) {
      url.hash = "";
      window.history.pushState({ ...window.history.state, portalView: nextView }, "", url);
    }
    displayView(nextView);
  }, [displayView, view, onWorkspaceNavigate, workspaceView]);

  useEffect(() => {
    if (!workspaceView || !user) return;
    if (user.role !== "SYSTEM_ADMIN" && ["users","system","access"].includes(workspaceView)) return;
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void fetchViewData(workspaceView, controller.signal); });
    return () => controller.abort();
  }, [workspaceView, user, fetchViewData]);

  useEffect(() => {
    if (integrated) return;
    function followQualityLink(event: HashChangeEvent) {
      if (window.location.hash === qualityFragment) displayView("quality");
      else if (new URL(event.oldURL).hash === qualityFragment) displayView(window.history.state?.portalView ?? "overview");
    }
    window.addEventListener("hashchange", followQualityLink);
    return () => window.removeEventListener("hashchange", followQualityLink);
  }, [displayView]);

  useEffect(() => {
    if (bootstrapStartedRef.current) return;
    bootstrapStartedRef.current = true;
    let erpLogin = false;
    void (async () => {
      try {
        erpLogin = window.location.hash.startsWith("#erp-sso=");
        const ticket = !integrated && consumeErpSsoFragment(window.location, window.history);
        const erpResult = integrated ? await parseResponse<{user:User;csrfToken:string}>(await filehubFetch("/api/connect",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})) : ticket ? await parseResponse<{ user: User; csrfToken: string }>(await fetch("/api/auth/erp-sso", {
          method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", redirect: "error",
          body: JSON.stringify({ token: ticket }),
        })) : null;
        const currentUser = erpResult?.user ?? await parseResponse<User>(await fetch("/api/me", { credentials: "include" }));
        const csrfResponse = erpResult ?? await parseResponse<{ csrfToken: string }>(await fetch("/api/auth/csrf", { credentials: "include" }));
        setUser(currentUser);
        if (!integrated) setView(landingView());
        setCsrf(csrfResponse.csrfToken);
        if (!currentUser.mustChangePassword) await loadPortalData();
        const restoredUploads = await loadUploadStates(currentUser.id);
        if (restoredUploads.length) {
          setUploads(restoredUploads);
          setUploadOpen(true);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const code = (error as Error & { code?: string }).code;
        if (integrated || erpLogin) setAuthError(errorMessage(error, "ERP girişi tamamlanamadı. ERP kısayolunu yeniden açın."));
        setConnectionError(!erpLogin && code !== "UNAUTHORIZED" && !message.includes("Oturum"));
      } finally {
        setBooting(false);
      }
    })();
  }, [loadPortalData]);

  const resetAccountState = () => {
    setView(landingView());
    setSpaces([]);
    setSelectedSpace(null);
    setFiles([]);
    setCurrentPath("");
    setUploads([]);
    setUploadOpen(false);
    setSearch("");
    setActivityItems([]);
    setActivityCursor(null);
    setArchiveItems([]);
    setManagedUsers([]);
    setManagedUserDetail(null);
    setSystemStatus(null);
    setPortalSettings(null);
    setDmsSettings(null);
    setSpaceMembers([]);
    setMemberCandidates([]);
    setSpaceActivity([]);
    setSpaceActivityCursor(null);
    setSpaceUsage(null);
    setPublicShares([]);
    setSelectedFiles(new Set());
    setCreateOpen(false);
    setCreateUserOpen(false);
    setMemberOpen(false);
    setShareOpen(false);
    setResetCredential(null);
  };

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), notice.kind === "error" ? 6500 : 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase("tr-TR") === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
      if (event.key === "Escape") {
        setSidebarOpen(false);
        setCreateOpen(false);
        setFolderOpen(false);
        setCreateUserOpen(false);
        setHelpOpen(false);
        setFileAction(null);
        setMemberOpen(false);
        setShareOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    setAuthError("");
    setAuthSuccess("");
    const form = new FormData(event.currentTarget);
    setFormPending(formElement, true);
    try {
      const result = await parseResponse<{ user: User; csrfToken: string }>(await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password"), remember: form.get("remember") === "on" }),
      }));
      resetAccountState();
      setUser(result.user);
      setCsrf(result.csrfToken);
      setConnectionError(false);
      if (!result.user.mustChangePassword) await loadPortalData();
    } catch (error) {
      focusFormError(error, formElement);
      setAuthError(error instanceof Error ? error.message : "Giriş yapılamadı.");
    } finally {
      setFormPending(formElement, false);
    }
  };

  const completePasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const resetForm = event.currentTarget;
    setAuthError("");
    setAuthSuccess("");
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") ?? "");
    if (newPassword !== form.get("confirmPassword")) {
      setAuthError("Yeni parola ve tekrar alanı birbiriyle aynı olmalıdır.");
      return;
    }
    setFormPending(formElement, true);
    try {
      await parseResponse(await fetch("/api/auth/password-reset/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ token: form.get("token"), newPassword }),
      }));
      resetForm.reset();
      setAuthSuccess("Parolanız güvenle değiştirildi. Yeni parolanızla giriş yapabilirsiniz.");
    } catch (error) {
      focusFormError(error, formElement);
      setAuthError(error instanceof Error ? error.message : "Parola sıfırlanamadı.");
    } finally {
      setFormPending(formElement, false);
    }
  };

  const logout = async () => {
    accountEpochRef.current += 1;
    cancelStepUp();
    await api<void>("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    resetAccountState();
    setUser(null);
    setCsrf("");
    setConnectionError(false);
  };

  const completeStepUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const pending = stepUpPromiseRef.current;
    if (!pending) return;
    const form = new FormData(formElement);
    setStepUpError("");
    setFormPending(formElement, true);
    try {
      await parseResponse(await filehubFetch("/api/auth/step-up", {
        method: "POST", headers: { "Content-Type": "application/json", [csrfHeader]: csrf }, credentials: "include",
        body: JSON.stringify({ password: form.get("password") }),
      }));
      formElement.reset();
      if (stepUpPromiseRef.current !== pending) return;
      const resolve = stepUpResolveRef.current;
      stepUpPromiseRef.current = null;
      stepUpResolveRef.current = null;
      stepUpRejectRef.current = null;
      setStepUpOpen(false);
      setStepUpError("");
      resolve?.();
    } catch (error) {
      if (stepUpPromiseRef.current === pending) setStepUpError(errorMessage(error, "Yönetici doğrulaması tamamlanamadı."));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const exportAdminActivity = async () => {
    try {
      const response = await fetchWithStepUp("/api/admin/activity/export?limit=5000");
      if (!response.ok) { await parseResponse(response); return; }
      const href = URL.createObjectURL(await response.blob());
      try {
        const link = document.createElement("a");
        link.href = href;
        link.download = "filehub-denetim-kayitlari.csv";
        link.click();
      } finally { window.setTimeout(() => URL.revokeObjectURL(href), 1000); }
    } catch (error) { showNotice("error", errorMessage(error, "Denetim kayıtları indirilemedi.")); }
  };

  const openSpace = async (space: Space) => {
    if (onWorkspaceNavigate && workspaceView !== "spaces") onWorkspaceNavigate("spaces");
    setContentLoading(true);
    try {
      const [detail, entries] = await Promise.all([
        api<Space>(`/api/spaces/${space.id}`),
        api<DavFile[]>(`/api/spaces/${space.id}/files?path=`),
      ]);
      setSelectedSpace(detail);
      setView("spaces");
      setCurrentPath("");
      setSearch("");
      setFileFilter("all");
      setSpaceTab("files");
      setSelectedFiles(new Set());
      setFiles(entries);
      const support = await Promise.all([
        api<SpaceUsage>(`/api/spaces/${space.id}/usage`),
        api<SpaceActivityPage>(`/api/spaces/${space.id}/activity?limit=50`),
        detail.isOwner ? api<SpaceMember[]>(`/api/spaces/${space.id}/members`) : Promise.resolve([]),
        detail.isOwner ? api<MemberCandidate[]>(`/api/spaces/${space.id}/member-candidates`) : Promise.resolve([]),
        detail.permissions?.includes("SHARE") ? api<PublicShareItem[]>(`/api/spaces/${space.id}/public-shares`) : Promise.resolve([]),
      ]);
      setSpaceUsage(support[0]);
      setSpaceActivity(support[1].items);
      setSpaceActivityCursor(support[1].nextCursor);
      setSpaceMembers(support[2]);
      setMemberCandidates(support[3]);
      setPublicShares(support[4]);
    } catch (error) {
      showNotice("error", errorMessage(error, "Ortak alan açılamadı."));
    } finally {
      setContentLoading(false);
    }
  };

  const refreshSpaceMembers = async () => {
    if (!selectedSpace?.isOwner) return;
    const [members, candidates] = await Promise.all([
      api<SpaceMember[]>(`/api/spaces/${selectedSpace.id}/members`),
      api<MemberCandidate[]>(`/api/spaces/${selectedSpace.id}/member-candidates`),
    ]);
    setSpaceMembers(members);
    setMemberCandidates(candidates);
    setSelectedSpace((current) => current ? { ...current, _count: { members: members.length } } : current);
  };

  const addSpaceMember = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!selectedSpace) return;
    const form = new FormData(event.currentTarget);
    setFormPending(formElement, true);
    try {
      await api(`/api/spaces/${selectedSpace.id}/members`, { method: "POST", body: JSON.stringify({ userId: form.get("userId"), role: form.get("role") }) });
      await refreshSpaceMembers();
      void refreshSpaceActivity();
      setMemberOpen(false);
      showNotice("success", "Kullanıcı ortak alana eklendi.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Kullanıcı eklenemedi."));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const updateSpaceMember = async (member: SpaceMember, role: SpaceMember["role"]) => {
    if (!selectedSpace) return;
    try {
      await api(`/api/spaces/${selectedSpace.id}/members/${member.userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
      await refreshSpaceMembers();
      void refreshSpaceActivity();
      showNotice("success", `${member.user.displayName} için rol güncellendi.`);
    } catch (error) {
      showNotice("error", errorMessage(error, "Üye rolü güncellenemedi."));
    }
  };

  const removeSpaceMember = async (member: SpaceMember) => {
    if (!selectedSpace || !window.confirm(`${member.user.displayName} bu ortak alandan çıkarılsın mı? Erişimi hemen sona erecek.`)) return;
    try {
      await api(`/api/spaces/${selectedSpace.id}/members/${member.userId}`, { method: "DELETE" });
      await refreshSpaceMembers();
      void refreshSpaceActivity();
      showNotice("success", `${member.user.displayName} ortak alandan çıkarıldı.`);
    } catch (error) {
      showNotice("error", errorMessage(error, "Üye çıkarılamadı."));
    }
  };

  const updateSpaceSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!selectedSpace) return;
    const form = new FormData(event.currentTarget);
    setFormPending(formElement, true);
    try {
      const updated = await api<Space>(`/api/spaces/${selectedSpace.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.get("name"),
          description: form.get("description"),
          visibility: form.get("visibility"),
          quotaBytes: String(Number(form.get("quotaGb")) * 1024 ** 3),
        }),
      });
      setSelectedSpace((current) => current ? { ...current, ...updated } : current);
      await loadSpaces();
      setSpaceUsage(await api<SpaceUsage>(`/api/spaces/${selectedSpace.id}/usage`));
      showNotice("success", "Ortak alan ayarları kaydedildi.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Ortak alan ayarları kaydedilemedi."));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const transferSpaceOwner = async (userId: string) => {
    if (!selectedSpace) return;
    const target = [...spaceMembers.map((member) => member.user), ...memberCandidates].find((candidate) => candidate.id === userId);
    if (!target || !window.confirm(`Ortak alan sahipliği ${target.displayName} kullanıcısına devredilsin mi? Bu işlemden sonra üye ve alan ayarlarını yalnız yeni sahip yönetebilir.`)) return;
    try {
      await api(`/api/spaces/${selectedSpace.id}/transfer-owner`, { method: "POST", body: JSON.stringify({ userId }) });
      const detail = await api<Space>(`/api/spaces/${selectedSpace.id}`);
      setSelectedSpace(detail);
      setSpaceMembers([]);
      setMemberCandidates([]);
      setSpaceTab("files");
      await loadSpaces();
      showNotice("success", `Ortak alan sahipliği ${target.displayName} kullanıcısına devredildi.`);
    } catch (error) {
      showNotice("error", errorMessage(error, "Sahiplik devredilemedi."));
    }
  };

  const closeSpace = async () => {
    if (!selectedSpace || !window.confirm(`“${selectedSpace.name}” ortak alanı kapatılsın mı? Aktif paylaşımlar iptal edilecek, devam eden yüklemeler durdurulacak ve üyeler alanı göremeyecek.`)) return;
    try {
      await api(`/api/spaces/${selectedSpace.id}/close`, { method: "POST" });
      setSelectedSpace(null);
      setView("spaces");
      await loadSpaces();
      showNotice("success", "Ortak alan kapatıldı. Yalnız alan sahibi listeden yeniden açabilir.");
    } catch (error) {
      showNotice("error", errorMessage(error, "Ortak alan kapatılamadı."));
    }
  };

  const createArchive = async () => {
    if (!selectedSpace || !window.confirm(`“${selectedSpace.name}” ortak alanının indirilebilir ZIP arşivi oluşturulsun mu? İşlem arka planda çalışacak ve tüm aşamalar denetim izine yazılacak.`)) return;
    try {
      await api(`/api/spaces/${selectedSpace.id}/archives`, { method: "POST" });
      showNotice("success", "Arşiv işi sıraya alındı. İlerlemeyi Arşivler ekranından takip edebilirsiniz.");
      navigate("archives");
    } catch (error) {
      showNotice("error", errorMessage(error, "Arşiv işi başlatılamadı."));
    }
  };

  const cancelArchive = async (archive: ArchiveItem) => {
    if (!window.confirm(`${archive.space.name} arşiv işi iptal edilsin mi? Hazır paket varsa dosya servisinden de kaldırılacak.`)) return;
    try {
      await api(`/api/archives/${archive.id}`, { method: "DELETE" });
      await loadView("archives");
      showNotice("success", "Arşiv işi ve varsa hazır paket iptal edildi.");
    } catch (error) {
      showNotice("error", errorMessage(error, "Arşiv işi iptal edilemedi."));
    }
  };

  const reopenSpace = async (space: Space) => {
    if (!window.confirm(`“${space.name}” ortak alanı yeniden açılsın mı? Önceden iptal edilen paylaşım bağlantıları ve yüklemeler geri açılmaz.`)) return;
    try {
      await api(`/api/spaces/${space.id}/reopen`, { method: "POST" });
      await loadSpaces();
      showNotice("success", "Ortak alan yeniden açıldı.");
    } catch (error) {
      showNotice("error", errorMessage(error, "Ortak alan yeniden açılamadı."));
    }
  };

  const reconcileSpace = async (space: Space) => {
    setContentLoading(true);
    try {
      await api(`/api/spaces/${space.id}/reconcile`, { method: "POST" });
      await loadSpaces();
      showNotice("success", `${space.name} dosya servisine bağlandı ve kullanıma hazır.`);
    } catch (error) {
      showNotice("error", errorMessage(error, "Ortak alan kurtarılamadı. Sistem durumunu kontrol edip yeniden deneyin."));
    } finally {
      setContentLoading(false);
    }
  };

  const createPublicShare = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!selectedSpace) return;
    const form = new FormData(event.currentTarget);
    setFormPending(formElement, true);
    try {
      const result = await api<{ id: string; url: string }>(`/api/spaces/${selectedSpace.id}/public-shares`, {
        method: "POST",
        body: JSON.stringify({
          path: "",
          password: form.get("password") || undefined,
          expiresOn: form.get("expiresOn") || undefined,
          allowDownload: form.get("allowDownload") === "on",
          allowUpload: form.get("allowUpload") === "on",
        }),
      });
      setCreatedShareUrl(result.url);
      setPublicShares(await api<PublicShareItem[]>(`/api/spaces/${selectedSpace.id}/public-shares`));
      showNotice("success", "Paylaşım bağlantısı oluşturuldu. Bağlantıyı güvenli şekilde kopyalayın.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Paylaşım oluşturulamadı."));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const revokePublicShare = async (share: PublicShareItem) => {
    if (!selectedSpace || !window.confirm("Bu paylaşım bağlantısı kalıcı olarak iptal edilsin mi?")) return;
    try {
      await api(`/api/spaces/${selectedSpace.id}/public-shares/${share.id}`, { method: "DELETE" });
      setPublicShares(await api<PublicShareItem[]>(`/api/spaces/${selectedSpace.id}/public-shares`));
      showNotice("success", "Paylaşım bağlantısı iptal edildi.");
    } catch (error) {
      showNotice("error", errorMessage(error, "Paylaşım iptal edilemedi."));
    }
  };

  const refreshSpaceActivity = async () => {
    if (!selectedSpace) return;
    try {
      const page = await api<SpaceActivityPage>(`/api/spaces/${selectedSpace.id}/activity?limit=50`);
      setSpaceActivity(page.items);
      setSpaceActivityCursor(page.nextCursor);
    } catch (error) {
      showNotice("error", errorMessage(error, "Alan etkinliği yenilenemedi."));
    }
  };

  const loadMoreSpaceActivity = async () => {
    if (!selectedSpace || !spaceActivityCursor) return;
    try {
      const page = await api<SpaceActivityPage>(`/api/spaces/${selectedSpace.id}/activity?limit=50&cursor=${encodeURIComponent(spaceActivityCursor)}`);
      setSpaceActivity((current) => [...current, ...page.items.filter((item) => !current.some((existing) => existing.id === item.id))]);
      setSpaceActivityCursor(page.nextCursor);
    } catch (error) {
      showNotice("error", errorMessage(error, "Daha eski etkinlikler yüklenemedi."));
    }
  };

  const loadMoreCentralActivity = async () => {
    if (user?.role !== "SYSTEM_ADMIN" || !activityCursor) return;
    try {
      const page = await api<SpaceActivityPage>(`/api/admin/activity?limit=100&cursor=${encodeURIComponent(activityCursor)}`);
      setActivityItems((current) => [...current, ...page.items.filter((item) => !current.some((existing) => existing.id === item.id))]);
      setActivityCursor(page.nextCursor);
    } catch (error) {
      showNotice("error", errorMessage(error, "Daha eski denetim kayıtları yüklenemedi."));
    }
  };

  const navigateToPath = async (nextPath: string) => {
    if (!selectedSpace) return;
    setContentLoading(true);
    try {
      setFiles(await api<DavFile[]>(`/api/spaces/${selectedSpace.id}/files?path=${encodeURIComponent(nextPath)}`));
      setCurrentPath(nextPath);
      setSelectedFiles(new Set());
    } catch (error) {
      showNotice("error", errorMessage(error, "Klasör açılamadı."));
    } finally {
      setContentLoading(false);
    }
  };

  const openFolder = async (name: string) => navigateToPath([currentPath, name].filter(Boolean).join("/"));

  const createSpace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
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
      showNotice("success", "Ortak alan oluşturuldu.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Ortak alan oluşturulamadı."));
    } finally {
      setSavingSpace(false);
    }
  };

  const createFolder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!selectedSpace) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    setFormPending(formElement, true);
    try {
      await api(`/api/spaces/${selectedSpace.id}/folders`, { method: "POST", body: JSON.stringify({ path: [currentPath, name].filter(Boolean).join("/") }) });
      setFolderOpen(false);
      await navigateToPath(currentPath);
      showNotice("success", "Klasör oluşturuldu.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Klasör oluşturulamadı."));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const applyFileAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!selectedSpace || !fileAction) return;
    const sourcePath = [currentPath, fileAction.file.name].filter(Boolean).join("/");
    setFormPending(formElement, true);
    try {
      if (fileAction.mode === "rename") {
        const form = new FormData(event.currentTarget);
        const name = String(form.get("name") ?? "").trim();
        await api(`/api/spaces/${selectedSpace.id}/files`, { method: "PATCH", body: JSON.stringify({ sourcePath, destinationPath: [currentPath, name].filter(Boolean).join("/") }) });
        showNotice("success", "Öğe yeniden adlandırıldı.");
      } else {
        await api(`/api/spaces/${selectedSpace.id}/files`, { method: "DELETE", body: JSON.stringify({ path: sourcePath }) });
        showNotice("success", "Öğe çöp kutusuna taşındı.");
      }
      setFileAction(null);
      await navigateToPath(currentPath);
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const createManagedUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(event.currentTarget);
    setFormPending(formElement, true);
    try {
      await api<ManagedUser>("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), displayName: form.get("displayName"), email: form.get("email") || undefined, password: form.get("password"), role: form.get("role"), quotaBytes: String(Number(form.get("quotaGb")) * 1024 ** 3) }),
      });
      setCreateUserOpen(false);
      setManagedUsers(await api<ManagedUser[]>("/api/admin/users"));
      showNotice("success", "Kullanıcı oluşturuldu.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Kullanıcı oluşturulamadı."));
    } finally {
      setFormPending(formElement, false);
    }
  };

  const openManagedUserDetail = async (target: ManagedUser) => {
    setContentLoading(true);
    try {
      setManagedUserDetail(await api<ManagedUserDetail>(`/api/admin/users/${target.id}`));
    } catch (error) {
      showNotice("error", errorMessage(error, "Kullanıcı ayrıntıları yüklenemedi."));
    } finally {
      setContentLoading(false);
    }
  };

  const updateManagedUser = async (target: ManagedUser, patch: { role?: "USER" | "SYSTEM_ADMIN"; status?: "ACTIVE" | "DISABLED"; quotaBytes?: string }) => {
    try {
      await api(`/api/admin/users/${target.id}`, { method: "PATCH", body: JSON.stringify(patch) });
      setManagedUsers(await api<ManagedUser[]>("/api/admin/users"));
      if (managedUserDetail?.id === target.id) setManagedUserDetail(await api<ManagedUserDetail>(`/api/admin/users/${target.id}`));
      showNotice("success", "Kullanıcı güncellendi.");
    } catch (error) {
      showNotice("error", errorMessage(error, "Kullanıcı güncellenemedi."));
    }
  };

  const resetManagedUserPassword = async (target: ManagedUser) => {
    if (target.erpManaged) { showNotice("error", "ERP bağlantılı hesabın parolası ERP üzerinden yönetilir."); return; }
    if (!window.confirm(`${target.displayName} için 15 dakika geçerli, tek kullanımlık bir sıfırlama kodu üretilecek ve tüm açık oturumları kapatılacak. Devam edilsin mi?`)) return;
    try {
      const result = await api<{ resetToken: string; expiresAt: string }>(`/api/admin/users/${target.id}/password-reset`, { method: "POST" });
      setResetCredential({ user: target, resetToken: result.resetToken, expiresAt: result.expiresAt });
      setManagedUsers(await api<ManagedUser[]>("/api/admin/users"));
      if (managedUserDetail?.id === target.id) setManagedUserDetail(await api<ManagedUserDetail>(`/api/admin/users/${target.id}`));
    } catch (error) {
      showNotice("error", errorMessage(error, "Parola sıfırlanamadı."));
    }
  };

  const safelyDeleteManagedUser = async (target: ManagedUser) => {
    if (!window.confirm(`${target.displayName} güvenli biçimde silinsin mi? Hesap devre dışı bırakılacak, oturumları kapatılacak ve kişisel bilgileri maskelenecek.`)) return;
    try {
      await api(`/api/admin/users/${target.id}`, { method: "DELETE" });
      setManagedUsers(await api<ManagedUser[]>("/api/admin/users"));
      if (managedUserDetail?.id === target.id) setManagedUserDetail(null);
      showNotice("success", "Kullanıcı güvenli biçimde silindi.");
    } catch (error) {
      showNotice("error", errorMessage(error, "Kullanıcı silinemedi."));
    }
  };

  const changeForcedPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") ?? "");
    if (newPassword !== form.get("confirmPassword")) {
      showNotice("error", "Yeni parola ve tekrar alanı birbiriyle aynı olmalıdır.");
      return;
    }
    setFormPending(formElement, true);
    try {
      await api("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword: form.get("currentPassword"), newPassword }) });
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Parola değiştirilemedi."));
      setFormPending(formElement, false);
      return;
    }
    // Parola değişti; geçici parola engeli kalktığı için portal verileri ancak şimdi yüklenebilir.
    try {
      await loadPortalData();
      showNotice("success", "Parolanız değiştirildi. File Hub’ı kullanmaya devam edebilirsiniz.");
    } catch {
      showNotice("error", "Parolanız değiştirildi ancak portal verileri yüklenemedi. Sayfayı yenileyin.");
    } finally {
      setFormPending(formElement, false);
      setUser((current) => current ? { ...current, mustChangePassword: false } : current);
    }
  };

  const revokeOtherSessions = async () => {
    try {
      const result = await api<{ revokedSessions: number }>("/api/settings/sessions/revoke-others", { method: "POST" });
      showNotice("success", `${result.revokedSessions} diğer oturum kapatıldı.`);
    } catch (error) {
      showNotice("error", errorMessage(error));
    }
  };

  const updateSystemSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(event.currentTarget);
    setFormPending(formElement, true);
    try {
      const settings = await api<PortalSettings>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          sessionTtlHours: form.get("sessionTtlHours"),
          maxUploadSizeBytes: String(Number(form.get("maxUploadSizeGb")) * 1024 ** 3),
          maxConcurrentUploads: form.get("maxConcurrentUploads"),
          maxSharedSpacesPerUser: form.get("maxSharedSpacesPerUser"),
          defaultUserQuotaBytes: String(Number(form.get("defaultUserQuotaGb")) * 1024 ** 3),
          archiveEnabled: form.get("archiveEnabled") === "on",
          publicSharingEnabled: form.get("publicSharingEnabled") === "on",
          separationOfDuties: form.get("separationOfDuties") === "on",
          aiClassification: form.get("aiClassification") === "on",
          storageWarningPercent: form.get("storageWarningPercent"),
          storageCriticalPercent: form.get("storageCriticalPercent"),
        }),
      });
      setPortalSettings(settings);
      showNotice("success", "Sistem politikaları kaydedildi ve yeni işlemler için etkinleştirildi.");
    } catch (error) {
      focusFormError(error, formElement);
      showNotice("error", errorMessage(error, "Sistem ayarları kaydedilemedi."));
    } finally {
      setFormPending(formElement, false);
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
    if (!item.file) {
      updateUpload(item.localId, { status: "paused", error: "Devam etmek için aynı dosyayı yeniden seçin." });
      return;
    }
    const file = item.file;
    const startedAt = performance.now();
    try {
      const fingerprint = await digestFingerprint(file, item.spaceId, item.directory);
      const session = await api<{ id: string; uploadedBytes: string; chunkSize: number; nextChunk: number }>("/api/uploads", {
        method: "POST",
        body: JSON.stringify({
          spaceId: item.spaceId,
          directory: item.directory,
          filename: item.name,
          fileSize: String(item.size),
          lastModified: String(item.lastModified),
          fingerprint,
        }),
      });
      let offset = Number(session.uploadedBytes);
      let index = session.nextChunk;
      const chunkSize = session.chunkSize;
      updateUpload(item.localId, { sessionId: session.id, status: "uploading", uploadedBytes: offset, progress: offset / item.size * 100, error: undefined });

      while (offset < item.size) {
        if (pausedRef.current.has(item.localId)) return;
        const chunk = file.slice(offset, Math.min(offset + chunkSize, item.size));
        let attempt = 0;
        while (true) {
          try {
            const response = await filehubFetch(`/api/uploads/${session.id}/chunks/${index}`, {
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
        updateUpload(item.localId, { status: "uploading", uploadedBytes: offset, progress: offset / item.size * 100, speed: offset / elapsedSeconds });
      }
      await api<void>(`/api/uploads/${session.id}/complete`, { method: "POST" });
      updateUpload(item.localId, { status: "done", progress: 100, uploadedBytes: item.size });
      if (selectedSpace?.id === item.spaceId && currentPath === item.directory) setFiles(await api<DavFile[]>(`/api/spaces/${item.spaceId}/files?path=${encodeURIComponent(item.directory)}`));
    } catch (error) {
      updateUpload(item.localId, { status: "error", error: error instanceof Error ? error.message : "Upload tamamlanamadı." });
    }
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    if (!selectedSpace || !user) return;
    const pending = Array.from(fileList).map((file): UploadItem => ({
      localId: crypto.randomUUID(),
      file,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      spaceId: selectedSpace.id,
      directory: currentPath,
      ownerUserId: user.id,
      progress: 0,
      uploadedBytes: 0,
      speed: 0,
      status: "waiting",
    }));
    pending.forEach(saveUploadState);
    setUploads((current) => [...current, ...pending]);
    setUploadOpen(true);
    const concurrency = portalSettings?.maxConcurrentUploads ?? 3;
    for (let cursor = 0; cursor < pending.length; cursor += concurrency) {
      await Promise.all(pending.slice(cursor, cursor + concurrency).map(uploadFile));
    }
  };

  const pauseUpload = async (item: UploadItem) => {
    pausedRef.current.add(item.localId);
    updateUpload(item.localId, { status: "paused" });
    if (item.sessionId) await api(`/api/uploads/${item.sessionId}/pause`, { method: "POST" }).catch(() => undefined);
  };

  const resumeUpload = async (item: UploadItem) => {
    try {
      if (!item.file) {
        updateUpload(item.localId, { status: "paused", error: "Devam etmek için aynı dosyayı yeniden seçin." });
        return;
      }
      pausedRef.current.delete(item.localId);
      if (item.sessionId) await api(`/api/uploads/${item.sessionId}/resume`, { method: "POST" });
      void uploadFile(item);
    } catch (error) {
      updateUpload(item.localId, { status: "error", error: errorMessage(error) });
    }
  };

  const recoverUpload = async (item: UploadItem, file: File) => {
    if (file.name !== item.name || file.size !== item.size || file.lastModified !== item.lastModified) {
      showNotice("error", `“${item.name}” ile aynı ad, boyut ve değiştirilme tarihine sahip dosyayı seçin.`);
      return;
    }
    const recovered = { ...item, file, status: "paused" as const, error: undefined };
    saveUploadState(recovered);
    setUploads((current) => current.map((upload) => upload.localId === item.localId ? recovered : upload));
    await resumeUpload(recovered);
  };

  const cancelUpload = async (item: UploadItem) => {
    pausedRef.current.add(item.localId);
    if (item.sessionId) await api(`/api/uploads/${item.sessionId}`, { method: "DELETE" }).catch(() => undefined);
    removeUploadState(item.localId);
    setUploads((current) => current.filter((upload) => upload.localId !== item.localId));
  };

  const filteredSpaces = useMemo(() => spaces.filter((space) => space.name.toLocaleLowerCase("tr-TR").includes(search.toLocaleLowerCase("tr-TR"))), [spaces, search]);
  const filteredFiles = useMemo(() => files.filter((file) => {
    const matchesSearch = file.name.toLocaleLowerCase("tr-TR").includes(search.toLocaleLowerCase("tr-TR"));
    const matchesType = fileFilter === "all" || (fileFilter === "folders" ? file.isDirectory : !file.isDirectory);
    return matchesSearch && matchesType;
  }), [files, search, fileFilter]);

  if (workspaceView && previousRoute !== workspaceView) {
    setPreviousRoute(workspaceView);
    setView(workspaceView);
    setSelectedSpace(null);
    setCurrentPath("");
    setSearch("");
    setSidebarOpen(false);
  }

  if (booting) return <div className="boot"><div className="brand-mark">FH</div><LoaderCircle className="spin" size={22} /><span>Güvenli çalışma alanı hazırlanıyor</span></div>;
  if (!user && integrated) return <section className="fh-unavailable" role="alert"><h2>FileHub açılamadı</h2><p>{authError || "FileHub bağlantısı şu anda kullanılamıyor."}</p><button className="secondary-button" onClick={() => window.location.reload()}>Yeniden dene</button></section>;
  if (!user) return <LoginScreen onSubmit={login} onReset={completePasswordReset} error={authError} success={authSuccess} connectionError={connectionError} />;
  if (user.mustChangePassword) return <ForcedPasswordChangeScreen user={user} onSubmit={changeForcedPassword} onLogout={() => void logout()} notice={notice} onDismissNotice={() => setNotice(null)}/>;

  if (workspaceView && user.role !== "SYSTEM_ADMIN" && ["users","system","access"].includes(workspaceView)) {
    return <section className="fh-unavailable" role="alert"><h2>Bu bölüme erişim yetkiniz yok</h2><button className="secondary-button" onClick={() => navigate("documents")}>Belge Merkezi’ne dön</button></section>;
  }
  const ContentTag = integrated ? "section" : "main";
  const activeView: PortalView = user.role !== "SYSTEM_ADMIN" && (view === "users" || view === "system" || view === "access") ? "overview" : view;
  const totalUsed = spaces.reduce((sum, space) => sum + Number(space.usedBytes), 0);
  const totalQuota = spaces.reduce((sum, space) => sum + Number(space.quotaBytes), 0);
  const granted = new Set(selectedSpace?.permissions ?? []);
  const canDownload = granted.has("DOWNLOAD");
  const canUpload = granted.has("UPLOAD");
  const canEdit = granted.has("EDIT");
  const canDelete = granted.has("DELETE");

  return (
    <div className={integrated ? "fh-integrated" : "portal-shell"}>
      {integrated ? <WorkspaceNavigation view={activeView} canManage={user.role === "SYSTEM_ADMIN"} onNavigate={navigate} /> : <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        {portalSettings?.meditechPortalUrl && <a className="suite-return" href={portalSettings.meditechPortalUrl}>← Meditech çalışma alanı</a>}
        <div className="sidebar-brand"><div className="brand-mark small">FH</div><div><strong>Buray File Hub</strong><span>Buray Demiryolu</span></div><button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Menüyü kapat"><X size={18} /></button></div>
        <div className="sidebar-content">
          <nav className="main-nav" aria-label="Ana menü">
            <button className={!selectedSpace && activeView === "overview" ? "active" : ""} onClick={() => navigate("overview")}><LayoutDashboard size={18} /><span>Genel Bakış</span></button>
            <button className={!selectedSpace && activeView === "spaces" ? "active" : ""} onClick={() => navigate("spaces")}><FolderKanban size={18} /><span>Ortak Alanlar</span><b>{spaces.length}</b></button>
            <button className={!selectedSpace && activeView === "documents" ? "active" : ""} onClick={() => navigate("documents")}><FileText size={18} /><span>Belge Merkezi</span></button>
            <button className={!selectedSpace && activeView === "quality" ? "active" : ""} onClick={() => navigate("quality")}><ShieldCheck size={18} /><span>Kalite Merkezi</span></button>
            <button className={!selectedSpace && activeView === "intake" ? "active" : ""} onClick={() => navigate("intake")}><ScanText size={18} /><span>Belge Kabul</span></button>
            <button className={!selectedSpace && activeView === "activity" ? "active" : ""} onClick={() => navigate("activity")}><Activity size={18} /><span>Aktivite</span></button>
            <button className={!selectedSpace && activeView === "archives" ? "active" : ""} onClick={() => navigate("archives")}><Archive size={18} /><span>Arşivler</span></button>
          </nav>
          {user.role === "SYSTEM_ADMIN" && <div className="nav-section"><p>YÖNETİM</p><button className={view === "users" ? "active" : ""} onClick={() => navigate("users")}><Users size={18} /><span>Kullanıcılar</span></button><button className={view === "access" ? "active" : ""} onClick={() => navigate("access")}><ShieldCheck size={18} /><span>Roller ve Yetkiler</span></button><button className={view === "system" ? "active" : ""} onClick={() => navigate("system")}><Gauge size={18} /><span>Sistem Durumu</span></button><button className={view === "settings" ? "active" : ""} onClick={() => navigate("settings")}><Settings size={18} /><span>Ayarlar</span></button></div>}
          <div className="sidebar-storage"><div className="storage-title"><span>Alan kullanımı</span><HardDrive size={16} /></div><strong>{formatBytes(totalUsed)}</strong><span>{totalQuota ? `${formatBytes(totalQuota)} ortak alan kotası` : "Henüz kota ayrılmadı"}</span><div className="mini-progress"><i style={{ width: `${totalQuota ? Math.min(totalUsed / totalQuota * 100, 100) : 0}%` }} /></div></div>
        </div>
        <button className="profile-chip" onClick={logout} aria-label="Oturumu kapat" title="Oturumu kapat"><span className="avatar">{initials(user.displayName)}</span><span><strong>{user.displayName}</strong><small>{user.role === "SYSTEM_ADMIN" ? "Sistem yöneticisi" : "Şirket kullanıcısı"}</small></span><LogOut size={17} /></button>
      </aside>}

      <ContentTag className={integrated ? "fh-body" : "main-area"}>
        <header className={integrated ? "fh-tools" : "topbar"}>
          {!integrated && <button className="icon-button mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Menüyü aç"><Menu size={20} /></button>}
          <div className="global-search"><Search size={18} /><input ref={searchInputRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={selectedSpace ? (spaceTab === "documents" ? "Bu alanın belgelerinde ara" : "Bu alanda dosya ara") : activeView === "documents" ? "Belge adı, numarası veya içerikte ara" : "Ekranda ara"} aria-label="Ara"/><kbd>⌘ K</kbd></div>
          <div className="top-actions"><button className="icon-button" aria-label="Yardım" onClick={() => setHelpOpen(true)}><CircleHelp size={19} /></button><NotificationBell key={user.id} onQuality={integrated ? () => navigate("quality") : undefined} api={api} settings={dmsSettings} notify={showNotice} />{!integrated && <><span className="top-divider"/><button className="compact-user" onClick={() => navigate("settings")}><span className="avatar light">{initials(user.displayName)}</span><span>{user.displayName}</span><ChevronDown size={15} /></button></>}</div>
        </header>

        {contentLoading && <div className="content-progress" role="status"><LoaderCircle className="spin" size={16}/> İçerik güncelleniyor</div>}

        {!selectedSpace && (activeView === "overview" || activeView === "spaces") ? (
          <section className="content dashboard-content">
            <div className="page-heading"><div><span className="eyebrow">{activeView === "overview" ? "ÇALIŞMA ALANI" : "DOSYA MERKEZİ"}</span><h1>{activeView === "overview" ? `Günaydın, ${user.displayName.split(" ")[0]}` : "Ortak Alanlar"}</h1><p>{activeView === "overview" ? "Erişebildiğiniz ortak alanlar ve güncel depolama durumu." : "Departman ve proje dosyalarınız için erişebildiğiniz güvenli alanlar."}</p></div><button className="primary-button" onClick={() => setCreateOpen(true)}><Plus size={18} />Ortak Alan Oluştur</button></div>

            {activeView === "overview" && <><div className="status-strip"><div className="status-icon"><ShieldCheck size={21} /></div><div><strong>Dosyalarınız Nextcloud üzerinde korunuyor</strong><span>Portal doğrudan depolama alanına erişmez; tüm işlemler yetki denetiminden geçer.</span></div><span className="secure-badge"><i /> GÜVENLİ BAĞLANTI</span></div>

            <div className="summary-grid">
              <article><div className="summary-icon blue"><FolderKanban size={20} /></div><span>Aktif ortak alan</span><strong>{spaces.length}</strong><small>Erişiminiz olan alanlar</small></article>
              <article><div className="summary-icon green"><HardDrive size={20} /></div><span>Kullanılan alan</span><strong>{formatBytes(totalUsed)}</strong><small>{totalQuota ? `%${formatter.format(totalUsed / totalQuota * 100)} ayrılan kotadan` : "Kota ayrılmadı"}</small></article>
              <article><div className="summary-icon amber"><CloudUpload size={20} /></div><span>Devam eden yükleme</span><strong>{uploads.filter((item) => !["done", "error"].includes(item.status)).length}</strong><small>Tarayıcıda aktif oturum</small></article>
            </div></>}

            <div className="section-heading"><div><h2>Ortak Alanlar</h2><span>{filteredSpaces.length} alan</span></div>{activeView === "overview" && <button className="text-button" onClick={() => navigate("spaces")}>Tümünü görüntüle <ChevronRight size={16}/></button>}</div>
            {filteredSpaces.length ? <div className="space-grid">{filteredSpaces.map((space) => {
              const used = Number(space.usedBytes); const quota = Number(space.quotaBytes); const percent = quota ? used / quota * 100 : 0;
              const notReady = space.provisioningStatus && space.provisioningStatus !== "ACTIVE";
              return <button className={`space-card ${space.closedAt ? "closed" : ""} ${notReady ? "provisioning-card" : ""}`} key={space.id} disabled={Boolean(notReady && space.provisioningStatus !== "FAILED")} onClick={() => space.provisioningStatus === "FAILED" ? void reconcileSpace(space) : space.closedAt ? void reopenSpace(space) : void openSpace(space)}><div className="space-top"><span className={`space-folder ${space.visibility === "COMPANY_PUBLIC" ? "public" : ""}`}><Folder size={23} fill="currentColor" /></span>{space.provisioningStatus === "FAILED" ? <span className="closed-space-badge error"><RefreshCw size={12}/>Kurulum hatası · yeniden dene</span> : notReady ? <StatusBadge value={space.provisioningStatus!}/> : space.closedAt ? <span className="closed-space-badge"><LockKeyhole size={12}/>Kapalı · yeniden aç</span> : <MoreHorizontal size={19}/>}</div><h3>{space.name}</h3><p>{space.description || "Bu ortak alan için açıklama eklenmemiş."}</p><div className="space-meta"><span><Users size={15}/>{(space._count?.members ?? 0) + 1} üye</span><span className={`visibility ${space.visibility === "COMPANY_PUBLIC" ? "company" : ""}`}>{space.visibility === "COMPANY_PUBLIC" ? <Building2 size={13}/> : <LockKeyhole size={13}/>} {space.visibility === "COMPANY_PUBLIC" ? "Şirket içi" : "Özel"}</span>{space.kind && space.kind !== "SHARED" && <span className="visibility">{space.kind === "PERSONAL" ? "Kişisel" : "Belge kabul"}</span>}</div><div className="space-usage"><div><span>{formatBytes(used)} kullanıldı</span><b>{formatBytes(quota)}</b></div><div className="mini-progress"><i style={{ width: `${Math.min(percent, 100)}%` }}/></div></div></button>;
            })}</div> : <EmptySpaces onCreate={() => setCreateOpen(true)} />}
          </section>
        ) : selectedSpace ? (
          <section className="content files-content space-detail-content">
            <div className="breadcrumbs"><button onClick={() => navigate("spaces")}>Ortak Alanlar</button><ChevronRight size={15}/><b>{selectedSpace.name}</b></div>
            <article className="space-detail-hero">
              <div className="space-identity"><span className={`space-detail-icon ${selectedSpace.visibility === "COMPANY_PUBLIC" ? "public" : ""}`}><Folder size={29} fill="currentColor"/></span><div><div className="space-title-line"><h1>{selectedSpace.name}</h1><span className={`visibility ${selectedSpace.visibility === "COMPANY_PUBLIC" ? "company" : ""}`}>{selectedSpace.visibility === "COMPANY_PUBLIC" ? <Building2 size={13}/> : <LockKeyhole size={13}/>} {selectedSpace.visibility === "COMPANY_PUBLIC" ? "Şirket içi" : "Özel"}</span><StatusBadge value={selectedSpace.provisioningStatus ?? "ACTIVE"}/></div><p>{selectedSpace.description || "Bu ortak alan için açıklama eklenmemiş."}</p><div className="space-detail-meta"><span><Users size={14}/>{(selectedSpace._count?.members ?? 0) + 1} üye</span><span><ShieldCheck size={14}/>{selectedSpace.isOwner ? "Alan sahibi" : "Yetkili üye"}</span><span><CalendarDays size={14}/>Oluşturulma {formatDate(selectedSpace.createdAt ?? null)}</span><span><Activity size={14}/>Son aktivite {formatDateTime(spaceActivity[0]?.createdAt ?? selectedSpace.updatedAt ?? null)}</span><span><File size={14}/>{files.filter((entry) => !entry.isDirectory).length} dosya · {files.filter((entry) => entry.isDirectory).length} klasör (açık dizin)</span><span><Activity size={14}/>Son 30 gün {selectedSpace.activityCount30d ?? 0} işlem</span></div></div></div>
              <div className="space-quota-card"><div><span>Depolama kullanımı</span><strong>%{formatter.format(spaceUsage?.usagePercent ?? selectedSpace.usagePercent ?? 0)}</strong></div><div className="space-progress" role="progressbar" aria-label="Ortak alan depolama kullanımı" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(spaceUsage?.usagePercent ?? selectedSpace.usagePercent ?? 0)}><i style={{ width: `${Math.min(spaceUsage?.usagePercent ?? selectedSpace.usagePercent ?? 0, 100)}%` }}/></div><div className="quota-amounts"><span><b>{formatBytes(Number(spaceUsage?.usedBytes ?? selectedSpace.usedBytes))}</b> kullanıldı</span><span><b>{formatBytes(Number(spaceUsage?.availableBytes ?? Math.max(0, Number(selectedSpace.quotaBytes) - Number(selectedSpace.usedBytes))))}</b> kaldı</span><span><b>{formatBytes(Number(spaceUsage?.quotaBytes ?? selectedSpace.quotaBytes))}</b> toplam</span></div></div>
            </article>

            <div className="space-tabs" role="tablist" aria-label="Ortak alan detayları">
              <button role="tab" aria-selected={spaceTab === "files"} className={spaceTab === "files" ? "active" : ""} onClick={() => { setSpaceTab("files"); setSearch(""); }}><Folder size={16}/>Dosyalar</button>
              <button role="tab" aria-selected={spaceTab === "documents"} className={spaceTab === "documents" ? "active" : ""} onClick={() => { setSpaceTab("documents"); setSearch(""); }}><FileText size={16}/>Belgeler</button>
              {selectedSpace.isOwner && <button role="tab" aria-selected={spaceTab === "members"} className={spaceTab === "members" ? "active" : ""} onClick={() => { setSpaceTab("members"); setSearch(""); }}><Users size={16}/>Üyeler ve İzinler</button>}
              <button role="tab" aria-selected={spaceTab === "activity"} className={spaceTab === "activity" ? "active" : ""} onClick={() => { setSpaceTab("activity"); setSearch(""); }}><Activity size={16}/>Etkinlik</button>
              {granted.has("SHARE") && <button role="tab" aria-selected={spaceTab === "shares"} className={spaceTab === "shares" ? "active" : ""} onClick={() => { setSpaceTab("shares"); setSearch(""); }}><Link2 size={16}/>Paylaşımlar</button>}
              {selectedSpace.isOwner && <button role="tab" aria-selected={spaceTab === "settings"} className={spaceTab === "settings" ? "active" : ""} onClick={() => { setSpaceTab("settings"); setSearch(""); }}><Settings size={16}/>Alan Ayarları</button>}
            </div>

            <div className="space-tab-panel" role="tabpanel" key={spaceTab}>
              {spaceTab === "files" && <>
                {currentPath && <div className="breadcrumbs folder-breadcrumbs"><button onClick={() => void navigateToPath("")}>{selectedSpace.name}</button>{currentPath.split("/").filter(Boolean).map((segment, index, segments) => <span key={`${segment}-${index}`}><ChevronRight size={15}/><button onClick={() => void navigateToPath(segments.slice(0, index + 1).join("/"))}>{segment}</button></span>)}</div>}
                <div className="page-heading file-heading"><div><div className="title-row"><span className="large-folder"><Folder size={26} fill="currentColor"/></span><div><h2>{currentPath.split("/").at(-1) || "Dosyalar"}</h2><p>{currentPath ? "Bu klasördeki dosya ve alt klasörler" : "Ortak alanın güncel dosya ve klasörleri"}</p></div></div></div>{canUpload && <div className="heading-actions"><button className="secondary-button" onClick={() => setFolderOpen(true)}><FolderPlus size={17}/>Yeni Klasör</button><button className="primary-button" onClick={() => fileInputRef.current?.click()}><Upload size={17}/>Dosya Yükle</button><input ref={fileInputRef} hidden type="file" multiple onChange={(event) => event.target.files && void handleFiles(event.target.files)}/></div>}</div>
                <div className="file-toolbar"><div><button className={`toolbar-button ${fileFilter === "all" ? "active" : ""}`} onClick={() => setFileFilter("all")}>Tümü</button><button className={`toolbar-button ${fileFilter === "files" ? "active" : ""}`} onClick={() => setFileFilter("files")}>Dosyalar</button><button className={`toolbar-button ${fileFilter === "folders" ? "active" : ""}`} onClick={() => setFileFilter("folders")}>Klasörler</button></div><span>{filteredFiles.length} öğe</span></div>
                {canUpload ? <div className="drop-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void handleFiles(event.dataTransfer.files); }}><CloudUpload size={20}/><span>Dosyaları yüklemek için buraya sürükleyin</span><button onClick={() => fileInputRef.current?.click()}>Dosya seç</button></div> : <div className="drop-zone readonly"><LockKeyhole size={18}/><span>Bu alanda yalnızca görüntüleme yetkiniz bulunuyor.</span></div>}
                <div className="file-table-wrap"><table className="file-table"><thead><tr><th className="check-cell"><input type="checkbox" aria-label="Tümünü seç" checked={filteredFiles.length > 0 && filteredFiles.every((file) => selectedFiles.has(file.href))} onChange={(event) => setSelectedFiles(event.target.checked ? new Set(filteredFiles.map((file) => file.href)) : new Set())}/></th><th>Ad</th><th>Sahibi</th><th>Değiştirilme</th><th>Boyut</th><th aria-label="İşlemler"/></tr></thead><tbody>{filteredFiles.map((file) => <tr key={file.href} onDoubleClick={() => file.isDirectory && void openFolder(file.name)}><td className="check-cell"><input type="checkbox" checked={selectedFiles.has(file.href)} onChange={(event) => setSelectedFiles((current) => { const next = new Set(current); if (event.target.checked) next.add(file.href); else next.delete(file.href); return next; })} aria-label={`${file.name} seç`}/></td><td><button className="file-name" disabled={!file.isDirectory && !canDownload} onClick={() => file.isDirectory ? void openFolder(file.name) : window.open(filehubUrl(`/api/spaces/${selectedSpace.id}/files/download?path=${encodeURIComponent([currentPath, file.name].filter(Boolean).join("/"))}&disposition=inline`), "_blank")}><span className={`file-icon ${file.isDirectory ? "folder" : ""}`}>{fileIcon(file)}</span><span><strong>{file.name}</strong><small>{file.isDirectory ? "Klasör" : file.contentType || "Dosya"}</small></span></button></td><td>{selectedSpace.owner?.displayName || user.displayName}</td><td>{formatDate(file.modifiedAt)}</td><td>{file.isDirectory ? "—" : formatBytes(file.size)}</td><td><div className="row-actions">{!file.isDirectory && canDownload && <button className="icon-button" title="İndir" onClick={() => window.open(filehubUrl(`/api/spaces/${selectedSpace.id}/files/download?path=${encodeURIComponent([currentPath, file.name].filter(Boolean).join("/"))}`), "_blank")}><ArrowDownToLine size={16}/></button>}{canEdit && <button className="icon-button" title="Yeniden adlandır" onClick={() => setFileAction({ mode: "rename", file })}><Pencil size={15}/></button>}{canDelete && <button className="icon-button danger" title="Çöp kutusuna taşı" onClick={() => setFileAction({ mode: "delete", file })}><Trash2 size={15}/></button>}</div></td></tr>)}</tbody></table>{!filteredFiles.length && <div className="empty-files"><Folder size={36}/><strong>{search || fileFilter !== "all" ? "Eşleşen öğe yok" : "Bu klasör boş"}</strong><span>{search || fileFilter !== "all" ? "Arama veya filtre seçiminizi değiştirin." : canUpload ? "Dosyaları sürükleyin veya “Dosya Yükle” ile başlayın." : "Bu alanda henüz dosya bulunmuyor."}</span></div>}</div>
                <div className="file-footer"><span>{filteredFiles.length} öğe</span><span>{formatBytes(filteredFiles.reduce((sum, file) => sum + file.size, 0))}</span></div>
              </>}
              {spaceTab === "documents" && <DocumentCenter api={api} spaces={spaces} settings={dmsSettings} search={search} notify={showNotice} onSpacesChanged={loadSpaces} onCatalogueChanged={loadPortalData} spaceId={selectedSpace.id} spaceName={selectedSpace.name} />}
              {spaceTab === "members" && <SpaceMembersPanel members={spaceMembers} owner={selectedSpace.owner} search={search} onAdd={() => setMemberOpen(true)} onUpdate={updateSpaceMember} onRemove={removeSpaceMember}/>}
              {spaceTab === "activity" && <SpaceActivityPanel items={spaceActivity} search={search} hasMore={Boolean(spaceActivityCursor)} onRefresh={() => void refreshSpaceActivity()} onLoadMore={() => void loadMoreSpaceActivity()}/>}
              {spaceTab === "shares" && <SpaceSharesPanel shares={publicShares} onCreate={() => { setCreatedShareUrl(""); setShareOpen(true); }} onRevoke={revokePublicShare}/>}
              {spaceTab === "settings" && <SpaceSettingsPanel space={selectedSpace} ownerOptions={[...spaceMembers.map((member) => member.user), ...memberCandidates]} archiveEnabled={portalSettings?.archiveEnabled ?? false} onSubmit={updateSpaceSettings} onTransfer={transferSpaceOwner} onCreateArchive={createArchive} onCloseSpace={closeSpace}/>}
            </div>
          </section>
        ) : activeView === "documents" ? <DocumentCenter api={api} spaces={spaces} settings={dmsSettings} search={search} notify={showNotice} onSpacesChanged={loadSpaces} onCatalogueChanged={loadPortalData} />
          : activeView === "quality" ? <QualityCenter api={api} spaces={spaces} settings={dmsSettings} notify={showNotice} reloadSpaces={loadSpaces} />
          : activeView === "intake" ? <IntakeCenter api={api} spaces={spaces} settings={dmsSettings} search={search} notify={showNotice} onSpacesChanged={loadSpaces} />
          : activeView === "activity" ? <ActivityView items={activityItems} search={search} isAdmin={user.role === "SYSTEM_ADMIN"} hasMore={Boolean(activityCursor)} onRefresh={() => void loadView("activity")} onLoadMore={() => void loadMoreCentralActivity()} onExport={() => void exportAdminActivity()} />
          : activeView === "archives" ? <ArchivesView items={archiveItems} search={search} onRefresh={() => void loadView("archives")} onCancel={(item) => void cancelArchive(item)} />
            : activeView === "users" && user.role === "SYSTEM_ADMIN" ? <UsersView users={managedUsers} currentUserId={user.id} search={search} onCreate={() => setCreateUserOpen(true)} onInspect={(target) => void openManagedUserDetail(target)} onUpdate={updateManagedUser} onReset={resetManagedUserPassword} onDelete={safelyDeleteManagedUser} onRefresh={() => void loadView("users")} />
              : activeView === "system" && user.role === "SYSTEM_ADMIN" ? <SystemView status={systemStatus} onRefresh={() => void loadView("system")} />
                : activeView === "access" && user.role === "SYSTEM_ADMIN" ? <AccessAdmin api={api} notify={showNotice} search={search} />
                : activeView === "settings" ? <SettingsView api={api} notify={showNotice} user={user} settings={portalSettings} dms={dmsSettings} onRevokeSessions={() => void revokeOtherSessions()} onUpdateSystemSettings={updateSystemSettings} />
                  : null}
      </ContentTag>

      {createOpen && <CreateSpaceModal onClose={() => setCreateOpen(false)} onSubmit={createSpace} saving={savingSpace} />}
      {folderOpen && <CreateFolderModal onClose={() => setFolderOpen(false)} onSubmit={createFolder} />}
      {createUserOpen && <CreateUserModal defaultQuotaBytes={portalSettings?.defaultUserQuotaBytes ?? String(50 * 1024 ** 3)} onClose={() => setCreateUserOpen(false)} onSubmit={createManagedUser} />}
      {memberOpen && <AddMemberModal candidates={memberCandidates} onClose={() => setMemberOpen(false)} onSubmit={addSpaceMember}/>}
      {shareOpen && <CreateShareModal createdUrl={createdShareUrl} onClose={() => setShareOpen(false)} onSubmit={createPublicShare}/>}
      {resetCredential && <PasswordResetTokenModal credential={resetCredential} onClose={() => setResetCredential(null)}/>}
      {managedUserDetail && <ManagedUserDetailModal detail={managedUserDetail} onClose={() => setManagedUserDetail(null)} onUpdate={updateManagedUser}/>}
      {fileAction && <FileActionModal action={fileAction} onClose={() => setFileAction(null)} onSubmit={applyFileAction} />}
      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
      {stepUpOpen && <StepUpModal onClose={cancelStepUp} onSubmit={completeStepUp} error={stepUpError} ttlMinutes={stepUpTtlMinutes} />}
      {(uploadOpen || uploads.length > 0) && <UploadPanel items={uploads} open={uploadOpen} onToggle={() => setUploadOpen((value) => !value)} onPause={pauseUpload} onResume={resumeUpload} onRecover={recoverUpload} onCancel={cancelUpload} />}
      {notice && <div className={`toast ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}><span>{notice.message}</span><button onClick={() => setNotice(null)} aria-label="Bildirimi kapat"><X size={16}/></button></div>}
    </div>
  );
}

type DevLoginHint = { username: string; password: string; users?: Array<{ username: string; password: string }> };

/** Yerel test kullanıcılarını kullanıcı adının nokta öncesi departman kısaltmasına göre gruplar (ör. hukuk.mudur → hukuk). */
function groupDevUsers(users: Array<{ username: string; password: string }>): Array<{ label: string; users: Array<{ username: string; password: string }> }> {
  const groups = new Map<string, Array<{ username: string; password: string }>>();
  for (const user of users) {
    const label = user.username.includes(".") ? user.username.slice(0, user.username.indexOf(".")) : "diğer";
    groups.set(label, [...(groups.get(label) ?? []), user]);
  }
  return [...groups].map(([label, entries]) => ({ label, users: entries }));
}

const activityLabels: Record<string, string> = {
  DOCUMENT_FORWARDED: "Belge havale edildi",
  DOCUMENT_ASSIGNED: "Belge görevi atandı",
  DOCUMENT_CONTROLLED: "Belge kontrol edildi",
  DOCUMENT_RETURNED: "Belge iade edildi",
  DOCUMENT_CANCELLED: "Belge iptal edildi",
  DOCUMENT_DELETED: "Taslak silindi",
  DOCUMENT_REVISION_STARTED: "Belge revizyonu başlatıldı",
  DOCUMENT_COMMENT_ADDED: "Belgeye not eklendi",
  DOCUMENT_OPINION_ADDED: "Belge görüşü bildirildi",
  DOCUMENT_ACCESS_GRANTED: "Belge erişimi verildi",
  DOCUMENT_ACCESS_REVOKED: "Belge erişimi kaldırıldı",
  ACCESS_ROLE_CREATED: "Rol oluşturuldu",
  ACCESS_ROLE_UPDATED: "Rol güncellendi",
  ACCESS_ROLE_DELETED: "Rol silindi",
  ACCESS_ASSIGNMENT_CREATED: "Rol ataması yapıldı",
  ACCESS_ASSIGNMENT_REVOKED: "Rol ataması kaldırıldı",
  ACCESS_OVERRIDE_CREATED: "Yetki istisnası tanımlandı",
  ACCESS_OVERRIDE_REVOKED: "Yetki istisnası kaldırıldı",
  ACCESS_DELEGATION_CREATED: "Vekalet verildi",
  ACCESS_DELEGATION_REVOKED: "Vekalet iptal edildi",
  ACCESS_WORKFLOW_CREATED: "İş akışı oluşturuldu",
  ACCESS_WORKFLOW_UPDATED: "İş akışı güncellendi",
  ACCESS_WORKFLOW_DELETED: "İş akışı silindi",
  ACCESS_WORKFLOW_DEACTIVATED: "İş akışı devre dışı bırakıldı",
  ACCESS_UNIT_CREATED: "Birim oluşturuldu",
  ACCESS_UNIT_UPDATED: "Birim güncellendi",
  ACCESS_UNITS_SYNCED: "Birimler eşlendi",
  USER_LOGIN: "Oturum açtı",
  USER_LOGIN_FAILED: "Başarısız giriş denemesi",
  USER_LOGOUT: "Oturumu kapattı",
  USER_CREATED: "Kullanıcı oluşturdu",
  USER_UPDATED: "Kullanıcı ayarlarını güncelledi",
  SPACE_CREATED: "Ortak alan oluşturdu",
  SPACE_UPDATED: "Ortak alan ayarlarını güncelledi",
  SPACE_MEMBER_ADDED: "Ortak alana üye ekledi",
  SPACE_MEMBER_UPDATED: "Üye rolünü ve izinlerini güncelledi",
  SPACE_MEMBER_REMOVED: "Ortak alandan üye çıkardı",
  SPACE_OWNERSHIP_TRANSFERRED: "Ortak alan sahipliğini devretti",
  SPACE_CLOSED: "Ortak alanı kapattı",
  SPACE_REOPENED: "Ortak alanı yeniden açtı",
  SPACE_FILES_VIEWED: "Dosya listesini görüntüledi",
  FILE_DOWNLOADED: "Dosya indirdi",
  FILE_PREVIEWED: "Dosyayı önizledi",
  FILE_UPLOADED: "Dosya yükledi",
  UPLOAD_STARTED: "Dosya yüklemeyi başlattı",
  UPLOAD_PAUSED: "Yüklemeyi duraklattı",
  UPLOAD_RESUMED: "Yüklemeyi sürdürdü",
  UPLOAD_CANCELLED: "Yüklemeyi iptal etti",
  UPLOAD_FAILED: "Dosya yükleme hatası yaşadı",
  FOLDER_CREATED: "Klasör oluşturdu",
  FILE_RENAMED: "Öğeyi yeniden adlandırdı",
  FILE_DELETED: "Öğeyi çöp kutusuna taşıdı",
  PUBLIC_SHARE_CREATED: "Paylaşım bağlantısı oluşturdu",
  PUBLIC_SHARE_REVOKED: "Paylaşım bağlantısını iptal etti",
  ARCHIVE_REQUESTED: "Ortak alan arşivi talep etti",
  ARCHIVE_PROCESSING: "Arşiv paketini hazırlamaya başladı",
  ARCHIVE_READY: "Arşiv paketini hazırladı",
  ARCHIVE_DOWNLOADED: "Arşiv paketini indirdi",
  ARCHIVE_CANCELLED: "Arşiv işini iptal etti",
  ARCHIVE_FAILED: "Arşiv işi başarısız oldu",
  ARCHIVE_EXPIRED: "Arşiv paketinin süresi doldu",
  USER_PASSWORD_RESET_REQUESTED: "Parola sıfırlama kodu oluşturdu",
  USER_PASSWORD_RESET_COMPLETED: "Parola sıfırlamayı tamamladı",
  DOCUMENT_CREATED: "Belge yükledi",
  DOCUMENT_VERSION_ADDED: "Belgeye yeni sürüm yükledi",
  DOCUMENT_METADATA_UPDATED: "Belge bilgilerini güncelledi",
  DOCUMENT_ROLLED_BACK: "Önceki belge sürümünden taslak oluşturdu",
  DOCUMENT_PROCESSED: "Belge metnini işledi",
  DOCUMENT_PROCESSING_FAILED: "Belge metin çıkarımı başarısız oldu",
  DOCUMENT_SUBMITTED: "Belgeyi iş akışına gönderdi",
  DOCUMENT_APPROVED: "Belgeyi kurumsal olarak onayladı",
  DOCUMENT_REJECTED: "Belgeyi reddetti",
  DOCUMENT_ARCHIVED: "Belgeyi arşivledi",
  DOCUMENT_RESTORED: "Belgeyi arşivden çıkardı",
  DOCUMENT_HOLD_UPDATED: "Belge saklama kilidini güncelledi",
  DOCUMENT_FILE_DOWNLOADED: "Belge dosyasını indirdi",
  DOCUMENT_FILE_PREVIEWED: "Belge dosyasını önizledi",
  DOCUMENT_MANIFEST_EXPORTED: "Belge envanterini dışa aktardı",
  DOCUMENT_ROUTED_AUTOMATICALLY: "Belge otomatik yönlendirildi",
  DOCUMENT_ROUTED_MANUALLY: "Belgeyi elle yönlendirdi",
  DOCUMENT_TRANSFERRED: "Belgeyi başka departmana yönlendirdi",
  DOCUMENT_TRANSFER_RECEIVED: "Belge başka departmandan yönlendirildi",
  INTAKE_DOCUMENT_ROUTED: "Belge kabulden yönlendirildi",
  INTAKE_RULE_UPDATED: "Yönlendirme kuralını güncelledi",
  GMAIL_ATTACHMENTS_IMPORTED: "Gmail eklerini içe aldı",
  DEPARTMENTS_CONFIGURED: "Departman alanlarını yapılandırdı",
  PERSONAL_SPACE_CREATED: "Çalışan için kişisel alan açtı",
  PERSONAL_SPACE_SKIPPED: "Kişisel alan açılamadı",
  PERSONAL_SPACE_INSPECTOR_ADDED: "Kişisel alana denetim üyesi (sistem yöneticisi) eklendi",
  CONTRACT_REVIEW_COMPLETED: "Sözleşme AI incelemesini tamamladı",
  CONTRACT_REVIEW_FAILED: "Sözleşme AI incelemesi başarısız oldu",
  CONTRACT_DRAFT_CREATED: "AI önerilerinden sözleşme taslağı oluşturdu",
};

const spaceRoleLabels: Record<SpaceMember["role"], string> = {
  VIEWER: "Görüntüleyici",
  CONTRIBUTOR: "Katkıcı",
  EDITOR: "Editör",
  REVIEWER: "Onaylayan",
  MANAGER: "İçerik yöneticisi",
  CUSTOM: "Özel izin",
};

function permissionSummary(permissions: number): string {
  const items = [
    [1, "Görüntüleme"],
    [2, "İndirme"],
    [4, "Yükleme"],
    [8, "Düzenleme"],
    [16, "Silme"],
    [32, "Paylaşma"],
    [64, "Belge onaylama"],
  ].filter(([bit]) => (permissions & Number(bit)) === Number(bit)).map(([, label]) => label);
  return items.join(", ");
}

function SpaceMembersPanel({ members, owner, search, onAdd, onUpdate, onRemove }: { members: SpaceMember[]; owner?: Space["owner"]; search: string; onAdd: () => void; onUpdate: (member: SpaceMember, role: SpaceMember["role"]) => void; onRemove: (member: SpaceMember) => void }) {
  const query = search.toLocaleLowerCase("tr-TR");
  const filtered = members.filter((member) => [member.user.displayName, member.user.username, member.user.email, spaceRoleLabels[member.role]].some((value) => value?.toLocaleLowerCase("tr-TR").includes(query)));
  return <div className="space-panel-section"><div className="panel-heading"><div><span className="eyebrow">ERİŞİM KONTROLÜ</span><h2>Üyeler ve İzinler</h2><p>Yalnız alan sahibi üyeleri ekleyebilir, rollerini değiştirebilir veya erişimlerini kaldırabilir.</p></div><button className="primary-button" onClick={onAdd}><UserPlus size={16}/>Üye Ekle</button></div><div className="management-card"><table className="management-table member-table"><thead><tr><th>Kullanıcı</th><th>Rol</th><th>İzin özeti</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>{owner && <tr className="owner-row"><td><div className="table-user"><span className="avatar light">{initials(owner.displayName)}</span><span><strong>{owner.displayName}</strong><small>@{owner.username}</small></span></div></td><td><span className="owner-badge"><ShieldCheck size={13}/>Alan sahibi</span></td><td>Tüm içerik, üye ve alan ayarları</td><td><StatusBadge value="ACTIVE"/></td><td><span className="locked-action"><LockKeyhole size={13}/>Değiştirilemez</span></td></tr>}{filtered.map((member) => <tr key={member.id}><td><div className="table-user"><span className="avatar light">{initials(member.user.displayName)}</span><span><strong>{member.user.displayName}</strong><small>{member.user.email || `@${member.user.username}`}</small></span></div></td><td><select className="inline-select" value={member.role} onChange={(event) => onUpdate(member, event.target.value as SpaceMember["role"])} aria-label={`${member.user.displayName} rolü`}>{member.role === "CUSTOM" && <option value="CUSTOM">Özel izin</option>}<option value="VIEWER">Görüntüleyici</option><option value="CONTRIBUTOR">Katkıcı</option><option value="EDITOR">Editör</option><option value="REVIEWER">Onaylayan</option><option value="MANAGER">İçerik yöneticisi</option></select></td><td className="permission-summary">{permissionSummary(member.permissions)}</td><td><StatusBadge value={member.user.status}/></td><td><button className="table-action danger-text" onClick={() => onRemove(member)}>Erişimi kaldır</button></td></tr>)}</tbody></table>{!filtered.length && <EmptyPanel icon={<Users size={28}/>} title={search ? "Üye bulunamadı" : "Henüz üye eklenmedi"} text={search ? "Arama kriterinizi değiştirin." : "Alan sahibi dışında atanmış bir üye bulunmuyor."}/>}</div></div>;
}

function SpaceActivityPanel({ items, search, hasMore, onRefresh, onLoadMore }: { items: ActivityItem[]; search: string; hasMore: boolean; onRefresh: () => void; onLoadMore: () => void }) {
  const [outcome, setOutcome] = useState<"ALL" | NonNullable<ActivityItem["outcome"]>>("ALL");
  const query = search.toLocaleLowerCase("tr-TR");
  const filtered = items.filter((item) => (outcome === "ALL" || (item.outcome ?? "SUCCESS") === outcome) && [activityLabels[item.action] ?? item.action, item.objectName, item.user?.displayName, item.outcome].some((value) => value?.toLocaleLowerCase("tr-TR").includes(query)));
  return <div className="space-panel-section"><div className="panel-heading"><div><span className="eyebrow">DEĞİŞTİRİLEMEZ DENETİM İZİ</span><h2>Ortak Alan Etkinliği</h2><p>Bu alanda yapılan dosya, üyelik, paylaşım ve ayar işlemleri.</p></div><button className="secondary-button" onClick={onRefresh}><RefreshCw size={16}/>Yenile</button></div><div className="activity-filter-bar"><label>Sonuç<select value={outcome} onChange={(event) => setOutcome(event.target.value as typeof outcome)}><option value="ALL">Tüm sonuçlar</option><option value="SUCCESS">Başarılı</option><option value="DENIED">Reddedildi</option><option value="FAILED">Başarısız</option></select></label><span>{filtered.length} kayıt gösteriliyor</span></div><div className="panel-list activity-timeline">{filtered.map((item) => <article className="activity-row" key={item.id}><span className={`activity-icon ${item.outcome?.toLowerCase() ?? "success"}`}><Activity size={18}/></span><div><strong>{item.user?.displayName ?? "Sistem"} · {activityLabels[item.action] ?? item.action}</strong><p>{item.objectName || item.objectType}<span className={`audit-outcome ${item.outcome?.toLowerCase() ?? "success"}`}>{item.outcome === "FAILED" ? "Başarısız" : item.outcome === "DENIED" ? "Reddedildi" : "Başarılı"}</span></p></div><time>{formatDateTime(item.createdAt)}</time></article>)}{!filtered.length && <EmptyPanel icon={<Activity size={28}/>} title="Etkinlik bulunamadı" text={search || outcome !== "ALL" ? "Arama veya sonuç filtrenize uygun denetim kaydı yok." : "Bu ortak alanda henüz işlem kaydı yok."}/>}</div>{hasMore && <div className="activity-load-more"><button className="secondary-button" onClick={onLoadMore}>Daha Eski Kayıtları Yükle</button></div>}</div>;
}

function SpaceSharesPanel({ shares, onCreate, onRevoke }: { shares: PublicShareItem[]; onCreate: () => void; onRevoke: (share: PublicShareItem) => void }) {
  return <div className="space-panel-section"><div className="panel-heading"><div><span className="eyebrow">GÜVENLİ DIŞ PAYLAŞIM</span><h2>Paylaşım Bağlantıları</h2><p>Parola, son kullanma tarihi ve indirme/yükleme kısıtlarıyla oluşturulan bağlantılar.</p></div><button className="primary-button" onClick={onCreate}><Link2 size={16}/>Bağlantı Oluştur</button></div><div className="management-card">{shares.length ? <table className="management-table shares-table"><thead><tr><th>Konum</th><th>Oluşturan</th><th>Güvenlik</th><th>Son kullanma</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>{shares.map((share) => <tr key={share.id}><td><strong>{share.path || "Alan kökü"}</strong><small className="token-hint">Bağlantı …{share.tokenHint || "gizli"}</small></td><td>{share.createdBy.displayName}</td><td>{share.passwordRequired ? "Parolalı" : "Parolasız"} · {share.allowUpload ? "Yükleme açık" : "Yalnız indirme"}</td><td>{formatDate(share.expiresAt ?? null)}</td><td><StatusBadge value={share.status}/></td><td>{share.status === "ACTIVE" ? <button className="table-action danger-text" onClick={() => onRevoke(share)}>Bağlantıyı iptal et</button> : "—"}</td></tr>)}</tbody></table> : <EmptyPanel icon={<Link2 size={28}/>} title="Aktif paylaşım bağlantısı yok" text="Gerektiğinde süreli ve parolalı bir bağlantı oluşturabilirsiniz."/>}</div></div>;
}

function SpaceSettingsPanel({ space, ownerOptions, archiveEnabled, onSubmit, onTransfer, onCreateArchive, onCloseSpace }: { space: Space; ownerOptions: MemberCandidate[]; archiveEnabled: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onTransfer: (userId: string) => void; onCreateArchive: () => void; onCloseSpace: () => void }) {
  const [nextOwnerId, setNextOwnerId] = useState("");
  const uniqueOptions = [...new Map(ownerOptions.filter((candidate) => candidate.id !== space.owner?.id).map((candidate) => [candidate.id, candidate])).values()];
  return <div className="space-panel-section"><div className="panel-heading"><div><span className="eyebrow">SAHİBE ÖZEL</span><h2>Ortak Alan Ayarları</h2><p>Bu değerleri yalnız alan sahibi değiştirebilir; her değişiklik denetim izine yazılır.</p></div></div><form className="space-settings-form" onSubmit={onSubmit}><label>Ortak alan adı<input name="name" required minLength={2} maxLength={120} defaultValue={space.name}/><small>Departman veya proje adını açık biçimde yazın.</small></label><label>Görünürlük<select name="visibility" defaultValue={space.visibility}><option value="PRIVATE">Özel — yalnız eklenen üyeler</option><option value="COMPANY_PUBLIC">Şirket içi — tüm aktif kullanıcılar görüntüler</option></select><small>Şirket içi alanlarda üye olmayanlar yalnız görüntüleme ve indirme yapar.</small></label><label className="span-two">Açıklama<textarea name="description" maxLength={500} defaultValue={space.description}/></label><label>Kota (GB)<input name="quotaGb" type="number" required min={1} max={50} step={1} defaultValue={Math.round(Number(space.quotaBytes) / 1024 ** 3)}/><small>Kota kullanılan miktarın altına indirilemez.</small></label><div className="settings-owner-card"><ShieldCheck size={21}/><span><strong>Alan sahibi</strong><small>{space.owner?.displayName ?? "—"} · Üyeleri ve alan ayarlarını yöneten tek kişi</small></span></div><div className="space-settings-actions"><button className="primary-button"><Check size={16}/>Değişiklikleri Kaydet</button></div></form><section className="ownership-transfer-card"><div><span className="eyebrow">KRİTİK İŞLEM</span><h3>Sahipliği Devret</h3><p>Yeni sahip üye ve alan ayarlarının tek yetkilisi olur. Mevcut sahip içerik yöneticisi olarak kalır.</p></div><div><select value={nextOwnerId} onChange={(event) => setNextOwnerId(event.target.value)} aria-label="Yeni alan sahibi"><option value="">Yeni sahip seçin</option>{uniqueOptions.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.displayName} · {candidate.email || candidate.username}</option>)}</select><button className="secondary-button danger-outline" disabled={!nextOwnerId} onClick={() => onTransfer(nextOwnerId)}>Sahipliği Devret</button></div></section><section className="ownership-transfer-card archive-space-card"><div><span className="eyebrow">UZUN SÜRELİ SAKLAMA</span><h3>ZIP Arşivi Oluştur</h3><p>Alan içeriği arka planda paketlenir. İlerleme, sonuç, indirme ve iptal işlemleri denetim izinde tutulur; hazır paket 7 gün saklanır.</p></div><div><button className="secondary-button" disabled={!archiveEnabled} onClick={onCreateArchive}><Archive size={16}/>{archiveEnabled ? "Arşiv İşi Başlat" : "Arşiv Politikası Kapalı"}</button></div></section><section className="ownership-transfer-card close-space-card"><div><span className="eyebrow">ALAN YAŞAM DÖNGÜSÜ</span><h3>Ortak Alanı Kapat</h3><p>Üyelerin erişimi durur; aktif paylaşım bağlantıları ve devam eden yüklemeler iptal edilir. Alan sahibi daha sonra yeniden açabilir.</p></div><div><button className="danger-button" onClick={onCloseSpace}><LockKeyhole size={16}/>Ortak Alanı Kapat</button></div></section></div>;
}

function ActivityView({ items, search, isAdmin, hasMore, onRefresh, onLoadMore, onExport }: { items: ActivityItem[]; search: string; isAdmin: boolean; hasMore: boolean; onRefresh: () => void; onLoadMore: () => void; onExport: () => void }) {
  const [outcome, setOutcome] = useState<"ALL" | NonNullable<ActivityItem["outcome"]>>("ALL");
  const query = search.toLocaleLowerCase("tr-TR");
  const filtered = items.filter((item) => (outcome === "ALL" || (item.outcome ?? "SUCCESS") === outcome) && [activityLabels[item.action] ?? item.action, item.objectName, item.user?.displayName, item.space?.name].some((value) => value?.toLocaleLowerCase("tr-TR").includes(query)));
  return <section className="content"><PageTitle eyebrow={isAdmin ? "YÖNETİM DENETİM İZİ" : "DENETİM İZİ"} title="Aktivite" description={isAdmin ? "Platformdaki yönetim, güvenlik ve ortak alan işlemlerinin değiştirilemez denetim kayıtları." : "Erişebildiğiniz alanlarda gerçekleşen son işlemler."} action={<div className="row-actions">{isAdmin && <button className="secondary-button" onClick={onExport}><ArrowDownToLine size={16}/>CSV Dışa Aktar</button>}<button className="secondary-button" onClick={onRefresh}><RefreshCw size={16}/>Yenile</button></div>}/><div className="activity-filter-bar"><label>Sonuç<select value={outcome} onChange={(event) => setOutcome(event.target.value as typeof outcome)}><option value="ALL">Tüm sonuçlar</option><option value="SUCCESS">Başarılı</option><option value="DENIED">Reddedildi</option><option value="FAILED">Başarısız</option></select></label><span>{filtered.length} kayıt gösteriliyor</span></div><div className="panel-list">{filtered.map((item) => <article className="activity-row" key={item.id}><span className={`activity-icon ${item.outcome?.toLowerCase() ?? "success"}`}><Activity size={18}/></span><div><strong>{item.user?.displayName ?? "Sistem"} · {activityLabels[item.action] ?? item.action}</strong><p>{item.objectName || item.objectType}{item.space ? ` · ${item.space.name}` : ""}<span className={`audit-outcome ${item.outcome?.toLowerCase() ?? "success"}`}>{item.outcome === "FAILED" ? "Başarısız" : item.outcome === "DENIED" ? "Reddedildi" : "Başarılı"}</span></p></div><time>{formatDateTime(item.createdAt)}</time></article>)}{!filtered.length && <EmptyPanel icon={<Activity size={28}/>} title="Aktivite bulunamadı" text={search || outcome !== "ALL" ? "Arama veya sonuç filtrenize uygun kayıt yok." : "Henüz görüntülenecek bir işlem kaydı yok."}/>}</div>{hasMore && <div className="activity-load-more"><button className="secondary-button" onClick={onLoadMore}>Daha Eski Kayıtları Yükle</button></div>}</section>;
}

function ArchivesView({ items, search, onRefresh, onCancel }: { items: ArchiveItem[]; search: string; onRefresh: () => void; onCancel: (item: ArchiveItem) => void }) {
  const query = search.toLocaleLowerCase("tr-TR");
  const filtered = items.filter((item) => item.space.name.toLocaleLowerCase("tr-TR").includes(query));
  const errors: Record<string, string> = {
    DOCUMENT_QUARANTINED: "Belge taraması tamamlanmadığı veya karantina nedeniyle arşiv hazırlanamadı.",
    PERMISSION_DENIED: "Arşivdeki tüm belgeleri indirme yetkiniz bulunmuyor.",
    NOT_FOUND: "Arşivdeki belgeye erişim artık doğrulanamıyor.",
    ARCHIVE_DOCUMENT_CHANGED: "Belge dosyaları doğrulanamadı. Alanı kontrol edip arşivi yeniden oluşturun.",
    ARCHIVE_DOCUMENT_CHECKSUM: "Belge dosyasının bütünlüğü doğrulanamadı. Sistem yöneticisine bildirin.",
    ARCHIVE_SOURCE_SIZE_CHANGED: "Dosya boyutu doğrulanamadı. Alanı kontrol edip arşivi yeniden oluşturun.",
    ARCHIVE_TOO_MANY_FILES: "Arşiv dosya sayısı sistem sınırını aşıyor.",
    SPACE_CLOSED: "Ortak alan kapalı olduğu için arşiv hazırlanamadı.",
  };
  return <section className="content">
    <PageTitle eyebrow="ZIP ARŞİVLERİ" title="Arşivler" description="Hazır paketler 7 gün boyunca, güncel alan ve belge erişiminiz doğrulanarak indirilebilir. ZIP, tam sunucu yedeğinin veya belge saklama politikasının yerine geçmez." action={<button className="secondary-button" onClick={onRefresh}><RefreshCw size={16}/>Yenile</button>}/>
    <div className="management-card">{filtered.length ? <table className="management-table archive-table">
      <thead><tr><th>Ortak alan</th><th>Talep eden</th><th>Durum</th><th>İlerleme</th><th>Oluşturulma</th><th>Boyut</th><th>İşlem</th></tr></thead>
      <tbody>{filtered.map((item) => <tr key={item.id}>
        <td><strong>{item.space.name}</strong>{item.status === "FAILED" && <small className="archive-error">{errors[item.errorCode ?? ""] ?? "Arşiv hazırlanamadı. Alanı kontrol edin veya sistem yöneticisine bildirin."}</small>}{item.requiresRebuild && <small className="archive-error">Bu eski paketin belge güvenliği doğrulanamıyor. Ortak alan ayarlarından arşivi yeniden oluşturun.</small>}</td>
        <td>{item.requestedBy.displayName}</td><td><StatusBadge value={item.status}/></td><td><div className="archive-progress"><i style={{ width: `${item.progress}%` }}/></div><small>%{item.progress}</small></td><td>{formatDateTime(item.createdAt)}</td><td>{item.sizeBytes ? formatBytes(Number(item.sizeBytes)) : "—"}</td>
        <td><div className="row-actions">{item.status === "READY" && !item.requiresRebuild && <button className="table-action" onClick={() => window.open(filehubUrl(`/api/archives/${item.id}/download`), "_blank")}><ArrowDownToLine size={14}/>İndir</button>}{["QUEUED", "PROCESSING", "READY"].includes(item.status) && <button className="table-action danger-text" onClick={() => onCancel(item)}>İptal</button>}</div></td>
      </tr>)}</tbody>
    </table> : <EmptyPanel icon={<Archive size={28}/>} title="Arşiv işi bulunmuyor" text="Alan sahibi, ortak alan ayarlarından gerçek bir ZIP arşivi talep edebilir."/>}</div>
  </section>;
}

function UsersView({ users, currentUserId, search, onCreate, onInspect, onUpdate, onReset, onDelete, onRefresh }: {
  users: ManagedUser[];
  currentUserId: string;
  search: string;
  onCreate: () => void;
  onInspect: (user: ManagedUser) => void;
  onUpdate: (user: ManagedUser, patch: { role?: "USER" | "SYSTEM_ADMIN"; status?: "ACTIVE" | "DISABLED"; quotaBytes?: string }) => void;
  onReset: (user: ManagedUser) => void;
  onDelete: (user: ManagedUser) => void;
  onRefresh: () => void;
}) {
  const [roleFilter, setRoleFilter] = useState<"ALL" | ManagedUser["role"]>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | ManagedUser["status"]>("ALL");
  const [sortBy, setSortBy] = useState<"name" | "newest" | "oldest" | "role">("name");
  const [page, setPage] = useState(1);
  const pageSize = 6;
  const query = search.toLocaleLowerCase("tr-TR").trim();
  const filtered = useMemo(() => users.filter((item) => {
    const matchesSearch = [item.displayName, item.username, item.email ?? ""].some((value) => value.toLocaleLowerCase("tr-TR").includes(query));
    return matchesSearch && (roleFilter === "ALL" || item.role === roleFilter) && (statusFilter === "ALL" || item.status === statusFilter);
  }).sort((left, right) => {
    if (sortBy === "newest") return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
    if (sortBy === "oldest") return new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
    if (sortBy === "role") return left.role.localeCompare(right.role, "tr-TR") || left.displayName.localeCompare(right.displayName, "tr-TR");
    return left.displayName.localeCompare(right.displayName, "tr-TR");
  }), [query, roleFilter, sortBy, statusFilter, users]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return <section className="content">
    <PageTitle eyebrow="YÖNETİM" title="Kullanıcılar" description="Şirket hesaplarını, rollerini, parolalarını ve erişim durumlarını yönetin." action={<div className="heading-actions"><button className="secondary-button" onClick={onRefresh}><RefreshCw size={16}/>Yenile</button><button className="primary-button" onClick={onCreate}><UserPlus size={17}/>Yeni Kullanıcı</button></div>}/>
    <div className="management-summary" aria-label="Kullanıcı özeti"><span><b>{users.length}</b> toplam hesap</span><span><b>{users.filter((item) => item.status === "ACTIVE").length}</b> aktif</span><span><b>{users.filter((item) => item.role === "SYSTEM_ADMIN").length}</b> sistem yöneticisi</span><span><b>{users.filter((item) => item.passwordResetPending).length}</b> sıfırlama bekliyor</span></div>
    <div className="management-card">
      <div className="management-filters"><label>Rol<select value={roleFilter} onChange={(event) => { setRoleFilter(event.target.value as typeof roleFilter); setPage(1); }}><option value="ALL">Tüm roller</option><option value="USER">Kullanıcı</option><option value="SYSTEM_ADMIN">Sistem yöneticisi</option></select></label><label>Durum<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value as typeof statusFilter); setPage(1); }}><option value="ALL">Tüm durumlar</option><option value="ACTIVE">Aktif</option><option value="DISABLED">Devre dışı</option></select></label><label>Sıralama<select value={sortBy} onChange={(event) => { setSortBy(event.target.value as typeof sortBy); setPage(1); }}><option value="name">Ada göre</option><option value="newest">En yeni</option><option value="oldest">En eski</option><option value="role">Role göre</option></select></label><span>{filtered.length} eşleşen hesap</span></div>
      <div className="management-table-scroll"><table className="management-table users-table"><thead><tr><th>Kullanıcı</th><th>Rol</th><th>Durum</th><th>Alanlar</th><th>Oluşturulma</th><th>İşlem</th></tr></thead><tbody>{visible.map((item) => <tr key={item.id}><td><div className="table-user"><span className="avatar light">{initials(item.displayName)}</span><span><strong>{item.displayName}</strong><small>{item.email || item.username}{item.erpManaged ? " · ERP hesabı" : ""}{item.passwordResetPending ? " · Sıfırlama kodu bekleniyor" : item.mustChangePassword ? " · Parola değişimi bekleniyor" : ""}</small></span></div></td><td><StatusBadge value={item.role}/></td><td><StatusBadge value={item.status}/></td><td>{(item._count?.ownedSpaces ?? 0) + (item._count?.memberships ?? 0)}</td><td>{formatDate(item.createdAt)}</td><td><div className="row-actions user-actions"><button className="table-action" onClick={() => onInspect(item)}>Detay</button><button className="table-action" disabled={item.erpManaged || item.id === currentUserId || item.status !== "ACTIVE"} title={item.erpManaged ? "Parola ERP üzerinden yönetilir" : undefined} onClick={() => onReset(item)}>Parolayı sıfırla</button><button className="table-action" disabled={item.id === currentUserId} onClick={() => onUpdate(item, { role: item.role === "SYSTEM_ADMIN" ? "USER" : "SYSTEM_ADMIN" })}>{item.role === "SYSTEM_ADMIN" ? "Yetkiyi düşür" : "Sistem yöneticisi yap"}</button><button className={`table-action ${item.status === "ACTIVE" ? "danger-text" : ""}`} disabled={item.id === currentUserId} onClick={() => onUpdate(item, { status: item.status === "ACTIVE" ? "DISABLED" : "ACTIVE" })}>{item.status === "ACTIVE" ? "Devre dışı bırak" : "Etkinleştir"}</button><button className="table-action danger-text" disabled={item.id === currentUserId} onClick={() => onDelete(item)}>Güvenli sil</button></div></td></tr>)}</tbody></table></div>
      {!visible.length && <EmptyPanel icon={<Users size={28}/>} title="Kullanıcı bulunamadı" text="Arama ve filtre kriterlerinizi değiştirin."/>}
      <div className="management-pagination"><span>{filtered.length ? `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, filtered.length)} / ${filtered.length}` : "0 sonuç"}</span><div><button className="secondary-button" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Önceki</button><b>{currentPage} / {pageCount}</b><button className="secondary-button" disabled={currentPage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Sonraki</button></div></div>
    </div>
  </section>;
}

function ManagedUserDetailModal({ detail, onClose, onUpdate }: {
  detail: ManagedUserDetail;
  onClose: () => void;
  onUpdate: (user: ManagedUser, patch: { quotaBytes?: string }) => void;
}) {
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  const activeSessions = detail.sessions.filter((session) => !session.revokedAt && new Date(session.expiresAt) > new Date());
  const submitQuota = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const quotaGb = Number(new FormData(event.currentTarget).get("quotaGb"));
    if (Number.isFinite(quotaGb) && quotaGb >= 1 && quotaGb <= 1024) onUpdate(detail, { quotaBytes: String(Math.round(quotaGb * 1024 ** 3)) });
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section ref={dialogRef} tabIndex={-1} className="modal user-detail-modal" role="dialog" aria-modal="true" aria-labelledby="user-detail-title">
      <div className="modal-head"><div><span className="eyebrow">KULLANICI DETAYI</span><h2 id="user-detail-title">{detail.displayName}</h2><p>{detail.email || detail.username} · oluşturulma {formatDate(detail.createdAt)}</p></div><button className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div>
      <div className="user-detail-hero"><span className="avatar settings-avatar">{initials(detail.displayName)}</span><div><strong>{detail.displayName}</strong><span>@{detail.username}</span></div><StatusBadge value={detail.role}/><StatusBadge value={detail.status}/>{detail.passwordResetPending && <span className="status-badge queued">Sıfırlama bekliyor</span>}</div>
      <div className="user-detail-stats"><article><span>Aktif oturum</span><b>{activeSessions.length}</b></article><article><span>Sahip olunan alan</span><b>{detail.ownedSpaces.length}</b></article><article><span>Üyelik</span><b>{detail.memberships.length}</b></article><article><span>Başarısız giriş</span><b>{detail.failedLoginCount}</b></article></div>
      <div className="user-detail-grid">
        <article className="user-detail-section"><div className="panel-heading"><div><h3>Hesap ve kota</h3><p>Parola son değişikliği: {formatDateTime(detail.passwordChangedAt)}</p></div></div><dl><div><dt>Hesap durumu</dt><dd>{detail.status === "ACTIVE" ? "Aktif" : "Devre dışı"}</dd></div><div><dt>Kilit</dt><dd>{detail.lockedUntil && new Date(detail.lockedUntil) > new Date() ? formatDateTime(detail.lockedUntil) : "Kilitli değil"}</dd></div><div><dt>Mevcut kota</dt><dd>{formatBytes(Number(detail.quotaBytes))}</dd></div></dl><form className="inline-quota-form" onSubmit={submitQuota}><label>Kullanıcı kotası (GB)<input name="quotaGb" type="number" min={1} max={1024} required defaultValue={Math.round(Number(detail.quotaBytes) / 1024 ** 3)}/></label><button className="secondary-button"><HardDrive size={15}/>Kotayı Güncelle</button></form></article>
        <article className="user-detail-section"><div className="panel-heading"><div><h3>Oturumlar</h3><p>Son 20 oturum ve iptal durumu</p></div></div><div className="detail-list">{detail.sessions.map((session) => { const active = !session.revokedAt && new Date(session.expiresAt) > new Date(); return <div key={session.id}><span className={`detail-state ${active ? "active" : ""}`}/><div><strong>{active ? "Aktif oturum" : session.revokedAt ? "İptal edildi" : "Süresi doldu"}</strong><small>{session.ipAddress || "IP yok"} · son kullanım {formatDateTime(session.lastSeenAt)}</small><small title={session.userAgent}>{session.userAgent?.slice(0, 72) || "Cihaz bilgisi yok"}</small></div></div>; })}{!detail.sessions.length && <p className="detail-empty">Oturum kaydı yok.</p>}</div></article>
        <article className="user-detail-section"><div className="panel-heading"><div><h3>Alan sahiplikleri</h3><p>Silme öncesi devredilmesi gereken alanlar</p></div></div><div className="detail-list">{detail.ownedSpaces.map((space) => <div key={space.id}><FolderKanban size={17}/><div><strong>{space.name}</strong><small>{space.visibility === "PRIVATE" ? "Özel" : "Şirket içi"} · {formatBytes(Number(space.usedBytes))} / {formatBytes(Number(space.quotaBytes))}</small></div></div>)}{!detail.ownedSpaces.length && <p className="detail-empty">Sahip olduğu ortak alan yok.</p>}</div></article>
        <article className="user-detail-section"><div className="panel-heading"><div><h3>Alan üyelikleri</h3><p>İçerik rolleri ve erişimler</p></div></div><div className="detail-list">{detail.memberships.map((membership) => <div key={membership.id}><ShieldCheck size={17}/><div><strong>{membership.space.name}</strong><small>{membership.role} · eklenme {formatDate(membership.createdAt)}</small></div></div>)}{!detail.memberships.length && <p className="detail-empty">Ortak alan üyeliği yok.</p>}</div></article>
        <article className="user-detail-section span-two"><div className="panel-heading"><div><h3>Son hareketler</h3><p>Kullanıcının yaptığı ve hesap üzerinde yapılan son 30 işlem</p></div></div><div className="detail-activity">{detail.activity.slice(0, 12).map((item) => <div key={item.id}><span className={`activity-outcome ${item.outcome?.toLowerCase() || "success"}`}/><div><strong>{activityLabels[item.action] ?? item.action}</strong><small>{item.objectName || item.objectType} · {item.user?.displayName || "Sistem"}</small></div><time>{formatDateTime(item.createdAt)}</time></div>)}{!detail.activity.length && <p className="detail-empty">Hareket kaydı yok.</p>}</div></article>
        <article className="user-detail-section span-two"><div className="panel-heading"><div><h3>Parola sıfırlama geçmişi</h3><p>Kod değerleri hiçbir zaman bu ekranda veya loglarda gösterilmez.</p></div></div><div className="reset-history">{detail.passwordResetTokens.map((token) => <div key={token.id}><StatusBadge value={token.usedAt ? "READY" : token.revokedAt ? "CANCELLED" : new Date(token.expiresAt) <= new Date() ? "EXPIRED" : "QUEUED"}/><span>{formatDateTime(token.createdAt)} · {token.createdBy?.displayName || "Sistem"}</span><small>{token.usedAt ? `Kullanıldı ${formatDateTime(token.usedAt)}` : token.revokedAt ? "İptal edildi" : `Son kullanım ${formatDateTime(token.expiresAt)}`}</small></div>)}{!detail.passwordResetTokens.length && <p className="detail-empty">Sıfırlama kaydı yok.</p>}</div></article>
      </div>
      <div className="modal-actions"><button className="primary-button" onClick={onClose}>Kapat</button></div>
    </section>
  </div>;
}

function SystemView({ status, onRefresh }: { status: SystemStatus | null; onRefresh: () => void }) {
  return <section className="content"><PageTitle eyebrow="OPERASYON" title="Sistem Durumu" description="File Hub bileşenlerinin canlı sağlık ve kullanım özeti." action={<button className="secondary-button" onClick={onRefresh}><RefreshCw size={16}/>Kontrol Et</button>}/>{status ? <><div className={`system-banner ${status.status}`}><ShieldCheck size={22}/><div><strong>{status.status === "operational" ? "Tüm sistemler çalışıyor" : "Bazı servisler dikkat gerektiriyor"}</strong><span>Son kontrol: {formatDateTime(status.checkedAt)}</span></div></div><div className="service-grid"><ServiceCard icon={<Server size={20}/>} name="Portal API" value={status.services.api}/><ServiceCard icon={<Database size={20}/>} name="PostgreSQL" value={status.services.database}/><ServiceCard icon={<Cloud size={20}/>} name="Nextcloud" value={status.services.fileService}/></div><div className="summary-grid system-counts"><article><span>Aktif kullanıcı</span><strong>{status.counts.users}</strong><small>Şirket hesabı</small></article><article><span>Ortak alan</span><strong>{status.counts.spaces}</strong><small>Aktif dosya alanı</small></article><article><span>Aktif oturum</span><strong>{status.counts.sessions}</strong><small>Doğrulanmış oturum</small></article></div></> : <EmptyPanel icon={<Gauge size={28}/>} title="Sistem bilgisi yükleniyor" text="Sağlık kontrolünü yenileyin."/>}</section>;
}

function SettingsView({ api, notify, user, settings, dms, onRevokeSessions, onUpdateSystemSettings }: { api: ApiClient; notify: (kind: Notice["kind"], message: string) => void; user: User; settings: PortalSettings | null; dms: DmsSettings | null; onRevokeSessions: () => void; onUpdateSystemSettings: (event: FormEvent<HTMLFormElement>) => void }) {
  // Checkbox labels contain their visible text in the adjacent strong/small content block.
  // eslint-disable-next-line jsx-a11y/label-has-associated-control
  return <section className="content"><PageTitle eyebrow="HESAP VE GÜVENLİK" title="Ayarlar" description={user.role === "SYSTEM_ADMIN" ? "Hesap güvenliğinizi ve platform politikalarını yönetin." : "Hesap bilgilerinizi ve aktif oturum güvenliğini yönetin."}/><div className="settings-grid"><article className="settings-card"><div className="settings-card-head"><span className="avatar settings-avatar">{initials(user.displayName)}</span><div><h2>{user.displayName}</h2><p>{user.email || user.username}</p></div></div><dl><div><dt>Rol</dt><dd>{user.role === "SYSTEM_ADMIN" ? "Sistem yöneticisi" : "Şirket kullanıcısı"}</dd></div><div><dt>Kullanıcı adı</dt><dd>{user.username}</dd></div><div><dt>Hesap kotası</dt><dd>{formatBytes(Number(user.quotaBytes))}</dd></div></dl></article><article className="settings-card"><h2>Oturum güvenliği</h2><p>Bu cihaz dışındaki açık oturumları güvenli şekilde sonlandırın.</p><button className="secondary-button danger-outline" onClick={onRevokeSessions}><LogOut size={16}/>Diğer oturumları kapat</button></article><MyDelegationsCard api={api} notify={notify} /><article className="settings-card"><h2>Sistem sınırları</h2>{settings ? <dl><div><dt>Oturum süresi</dt><dd>{settings.sessionTtlHours} saat</dd></div><div><dt>En büyük dosya</dt><dd>{formatBytes(Number(settings.maxUploadSizeBytes))}</dd></div><div><dt>Eşzamanlı yükleme</dt><dd>{settings.maxConcurrentUploads}</dd></div><div><dt>Dış paylaşım</dt><dd>{settings.publicSharingEnabled ? "Etkin" : "Kapalı"}</dd></div><div><dt>Arşiv</dt><dd>{settings.archiveEnabled ? "Etkin" : "Kapalı"}</dd></div></dl> : <p>Ayar bilgileri yükleniyor.</p>}</article><article className="settings-card"><h2>Belge Merkezi</h2><p>Belge yönetimi sınırları ve bağlı dış servisler.</p>{dms ? <dl><div><dt>Belge dosyası sınırı</dt><dd>{formatBytes(dms.maxDocumentBytes)}</dd></div><div><dt>Belge türleri</dt><dd>{dms.documentTypes.length} tür</dd></div><div><dt>Metin çıkarımı / OCR</dt><dd>{dms.serverProcessing ? "Sunucuda · Türkçe, İngilizce" : "Tarayıcıda · Türkçe, İngilizce"}</dd></div><div><dt>AI sözleşme incelemesi</dt><dd>{!dms.contractReviewEnabled ? "Bu ortamda kapalı" : dms.contractReviewConfigured ? `Sunucu anahtarı · ${dms.contractModel}` : dms.contractUserKeyAllowed ? "Geliştirme · istek başına anahtar" : "Bağlantı hazır değil"}</dd></div><div><dt>Gmail belge kabul</dt><dd>{!dms.gmailIntakeEnabled ? "Bu ortamda kapalı" : dms.gmailIntakeSpaceId ? "Bağlı" : "Bağlı değil"}</dd></div></dl> : <p>Belge Merkezi bilgileri yükleniyor.</p>}</article></div>{user.role === "SYSTEM_ADMIN" && settings && <form className="system-settings-form" onSubmit={onUpdateSystemSettings}><div className="panel-heading"><div><span className="eyebrow">PLATFORM POLİTİKALARI</span><h2>Sistem Ayarları</h2><p>Değişiklikler kalıcıdır, denetim izine yazılır ve yeni işlemlerde uygulanır.</p></div></div><div className="system-settings-fields"><label>Oturum süresi (saat)<input name="sessionTtlHours" type="number" min={1} max={168} required defaultValue={settings.sessionTtlHours}/></label><label>En büyük dosya (GB)<input name="maxUploadSizeGb" type="number" min={1} max={100} required defaultValue={Math.round(Number(settings.maxUploadSizeBytes) / 1024 ** 3)}/></label><label>Eşzamanlı yükleme<input name="maxConcurrentUploads" type="number" min={1} max={10} required defaultValue={settings.maxConcurrentUploads}/></label><label>Kullanıcı başına alan limiti<input name="maxSharedSpacesPerUser" type="number" min={1} max={100} required defaultValue={settings.maxSharedSpacesPerUser}/></label><label>Varsayılan kullanıcı kotası (GB)<input name="defaultUserQuotaGb" type="number" min={1} max={1024} required defaultValue={Math.round(Number(settings.defaultUserQuotaBytes) / 1024 ** 3)}/></label><label>Depolama uyarı eşiği (%)<input name="storageWarningPercent" type="number" min={1} max={98} required defaultValue={settings.storageWarningPercent}/></label><label>Depolama kritik eşiği (%)<input name="storageCriticalPercent" type="number" min={2} max={99} required defaultValue={settings.storageCriticalPercent}/></label><fieldset><legend>Özellik politikaları</legend><label className="setting-toggle"><input name="publicSharingEnabled" type="checkbox" defaultChecked={settings.publicSharingEnabled}/><span><strong>Dış paylaşım bağlantıları</strong><small>Yetkili alan kullanıcıları güvenli bağlantı oluşturabilir.</small></span></label><label className="setting-toggle"><input name="archiveEnabled" type="checkbox" defaultChecked={settings.archiveEnabled}/><span><strong>Arşiv işleri</strong><small>Uzun süreli saklama taleplerine izin ver.</small></span></label><label className="setting-toggle"><input name="separationOfDuties" type="checkbox" defaultChecked={settings.separationOfDuties ?? true}/><span><strong>Görev ayrılığı</strong><small>İş akışına bağlı belgelerde hazırlayan kişi nihai onayı veremez.</small></span></label><label className="setting-toggle"><input name="aiClassification" type="checkbox" defaultChecked={settings.aiClassification ?? true}/><span><strong>Belge kabulde yapay zekâ sınıflandırması</strong><small>Deployment DMS_AI_CLASSIFICATION_ENABLED ve sunucu anahtarı açıkken belge türü ve departman önerisi modelden alınır; kapalıysa anahtar kelime kuralları kullanılır.</small></span></label></fieldset></div><div className="space-settings-actions"><button className="primary-button"><Check size={16}/>Sistem Ayarlarını Kaydet</button></div></form>}</section>;
}

function ServiceCard({ icon, name, value }: { icon: React.ReactNode; name: string; value: string }) {
  return <article className="service-card"><span>{icon}</span><div><strong>{name}</strong><small>{value === "online" ? "Çalışıyor" : "Erişilemiyor"}</small></div><i className={value}/></article>;
}

function CreateFolderModal({ onClose, onSubmit }: { onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef} className="modal compact-modal" role="dialog" aria-modal="true" aria-label="Klasör oluştur" onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">YENİ ÖĞE</span><h2>Klasör Oluştur</h2><p>Dosyaları düzenlemek için yeni bir klasör ekleyin.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="modal-body"><label>Klasör adı<input name="name" required minLength={1} maxLength={255} placeholder="Örn. Sözleşmeler"/></label></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button"><FolderPlus size={16}/>Oluştur</button></div></form></div>;
}

function StepUpModal({ onClose, onSubmit, error, ttlMinutes }: {
  onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; error: string; ttlMinutes: number | null;
}) {
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <form ref={dialogRef} className="modal compact-modal" role="dialog" aria-modal="true" aria-labelledby="step-up-title" onSubmit={onSubmit}>
      <div className="modal-head"><div><span className="eyebrow">KRİTİK İŞLEM KORUMASI</span><h2 id="step-up-title">Yönetici Doğrulaması</h2><p>Devam etmek için kendi hesap parolanızı yeniden girin.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div>
      <div className="modal-body"><label>Mevcut parolanız<input name="password" type="password" required minLength={8} maxLength={256} autoComplete="current-password" aria-describedby="step-up-help"/></label>{error && <div className="form-error" role="alert">{error}</div>}<p id="step-up-help">Doğrulama yalnız bu oturumda{ttlMinutes ? ` ve en fazla ${ttlMinutes} dakika` : " kısa süreyle"} geçerlidir. ERP hesabınız bağlıysa ERP parolanızı kullanın. Parola tarayıcı depolamasına veya işlem loguna yazılmaz.</p></div>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button"><LockKeyhole size={16}/>Doğrula ve Devam Et</button></div>
    </form>
  </div>;
}

function CreateUserModal({ defaultQuotaBytes, onClose, onSubmit }: { defaultQuotaBytes: string; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label="Kullanıcı oluştur" onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">YENİ ŞİRKET HESABI</span><h2>Kullanıcı Oluştur</h2><p>File Hub’a erişecek çalışan hesabını tanımlayın.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="modal-body two-column-form"><label>Ad soyad<input name="displayName" required minLength={2} maxLength={120}/><small>Çalışanın uygulamada görünecek tam adı.</small></label><label>Kullanıcı adı<input name="username" required minLength={2} maxLength={64} pattern="[\p{L}\p{N}._\-]+"/><small>Harf, sayı, nokta, tire ve alt çizgi kullanın.</small></label><label className="span-two">E-posta (opsiyonel)<input name="email" type="email" maxLength={254} autoComplete="email"/></label><label>Geçici parola<input name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password"/><small>En az 12 karakter; büyük/küçük harf, rakam ve özel karakter.</small></label><label>Rol<select name="role" defaultValue="USER"><option value="USER">Kullanıcı</option><option value="SYSTEM_ADMIN">Sistem yöneticisi</option></select><small>Sistem yöneticiliği ortak alan içeriğine erişim vermez.</small></label><label>Kullanıcı kotası (GB)<input name="quotaGb" type="number" required min={1} max={1024} step={1} defaultValue={Math.max(1, Math.round(Number(defaultQuotaBytes) / 1024 ** 3))}/><small>Bu kullanıcıya ait ortak alanların üst sınırı.</small></label></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button"><UserPlus size={16}/>Kullanıcı Oluştur</button></div></form></div>;
}

function AddMemberModal({ candidates, onClose, onSubmit }: { candidates: MemberCandidate[]; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef} className="modal compact-modal" role="dialog" aria-modal="true" aria-label="Ortak alana üye ekle" onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">ERİŞİM ATA</span><h2>Ortak Alana Üye Ekle</h2><p>Kullanıcıyı ve içerik üzerinde kullanacağı rolü seçin.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div>{candidates.length ? <><div className="modal-body"><label>Kullanıcı<select name="userId" required defaultValue=""><option value="" disabled>Kullanıcı seçin</option>{candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.displayName} · {candidate.email || candidate.username}</option>)}</select></label><label>Alan rolü<select name="role" required defaultValue="VIEWER"><option value="VIEWER">Görüntüleyici — görüntüle ve indir</option><option value="CONTRIBUTOR">Katkıcı — görüntüle, indir ve yükle</option><option value="EDITOR">Editör — içerik düzenle ve sil</option><option value="REVIEWER">Onaylayan — görüntüle, indir ve belge onayla</option><option value="MANAGER">İçerik yöneticisi — paylaşım ve belge onayı dahil içerik yetkileri</option></select></label><div className="role-warning"><ShieldCheck size={17}/><p>Bu roller üyeleri veya alan ayarlarını yönetme yetkisi vermez. Bu yetki yalnız alan sahibindedir.</p></div></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button"><UserPlus size={16}/>Üye Ekle</button></div></> : <div className="modal-body"><EmptyPanel icon={<Users size={28}/>} title="Eklenebilecek kullanıcı yok" text="Tüm aktif kullanıcılar bu alana zaten eklenmiş olabilir."/><button type="button" className="secondary-button" onClick={onClose}>Kapat</button></div>}</form></div>;
}

function CreateShareModal({ createdUrl, onClose, onSubmit }: { createdUrl: string; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [copied, setCopied] = useState(false);
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  if (createdUrl) return <div className="modal-backdrop" role="presentation"><section ref={dialogRef} tabIndex={-1} className="modal compact-modal" role="dialog" aria-modal="true" aria-label="Paylaşım bağlantısı hazır"><div className="modal-head"><div><span className="eyebrow">BAĞLANTI HAZIR</span><h2>Paylaşım Oluşturuldu</h2><p>Güvenlik nedeniyle bağlantının tamamı yalnız bu adımda gösterilir.</p></div><button className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="modal-body"><label>Paylaşım bağlantısı<div className="copy-link-row"><input readOnly value={createdUrl} onFocus={(event) => event.target.select()}/><button type="button" className="secondary-button" onClick={() => void navigator.clipboard.writeText(createdUrl).then(() => setCopied(true))}>{copied ? <Check size={16}/> : <Link2 size={16}/>}{copied ? "Kopyalandı" : "Kopyala"}</button></div></label><div className="role-warning"><LockKeyhole size={17}/><p>Bağlantıyı yalnız yetkili alıcılarla paylaşın. Pencere kapatıldıktan sonra bağlantının tamamı yeniden gösterilmez.</p></div></div><div className="modal-actions"><button className="primary-button" onClick={onClose}>Tamam</button></div></section></div>;
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef as React.RefObject<HTMLFormElement | null>} className="modal compact-modal" role="dialog" aria-modal="true" aria-label="Paylaşım bağlantısı oluştur" onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">GÜVENLİ PAYLAŞIM</span><h2>Bağlantı Oluştur</h2><p>Ortak alan kökü için süreli ve isteğe bağlı parolalı bağlantı.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="modal-body"><label>Bağlantı parolası (önerilir)<input name="password" type="password" minLength={10} maxLength={128} autoComplete="new-password" placeholder="En az 10 karakter"/></label><label>Son kullanma tarihi<input name="expiresOn" type="date" min={minimumShareDate}/></label><fieldset className="share-options"><legend>İzinler</legend><label><input name="allowDownload" type="checkbox" defaultChecked/>Dosya indirmeye izin ver</label><label><input name="allowUpload" type="checkbox"/>Dosya yüklemeye izin ver</label></fieldset><div className="role-warning"><ShieldCheck size={17}/><p>Parola ve son kullanma tarihi özellikle şirket dışı paylaşımlar için önerilir.</p></div></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button"><Link2 size={16}/>Bağlantı Oluştur</button></div></form></div>;
}

function FileActionModal({ action, onClose, onSubmit }: { action: FileAction; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const deleting = action.mode === "delete";
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef} className="modal compact-modal" role="dialog" aria-modal="true" aria-label={deleting ? "Dosyayı çöp kutusuna taşı" : "Dosyayı yeniden adlandır"} onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">DOSYA İŞLEMİ</span><h2>{deleting ? "Çöp Kutusuna Taşı" : "Yeniden Adlandır"}</h2><p>{deleting ? `“${action.file.name}” öğesi çöp kutusuna taşınacak.` : "Öğe için yeni bir ad girin."}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div>{!deleting && <div className="modal-body"><label>Yeni ad<input name="name" required minLength={1} maxLength={255} defaultValue={action.file.name}/></label></div>}<div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className={deleting ? "danger-button" : "primary-button"}>{deleting ? <Trash2 size={16}/> : <Pencil size={16}/>} {deleting ? "Çöp Kutusuna Taşı" : "Kaydet"}</button></div></form></div>;
}

function HelpModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section ref={dialogRef} tabIndex={-1} className="modal compact-modal" role="dialog" aria-modal="true" aria-label="File Hub kullanım yardımı"><div className="modal-head"><div><span className="eyebrow">YARDIM</span><h2>File Hub Kullanımı</h2><p>Sık kullanılan işlemler için kısa rehber.</p></div><button className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="help-list"><article><FolderKanban size={18}/><div><strong>Ortak alanlar</strong><p>Departman veya proje bazında kontrollü dosya alanları oluşturun.</p></div></article><article><CloudUpload size={18}/><div><strong>Büyük dosya yükleme</strong><p>Dosyaları sürükleyin; kesinti halinde yükleme kaldığı yerden devam eder.</p></div></article><article><FileText size={18}/><div><strong>Belge Merkezi</strong><p>Belgeleri sürümleyin, tarayıcıda OCR ile aranabilir yapın ve onay akışından geçirin.</p></div></article><article><ShieldCheck size={18}/><div><strong>Güvenli erişim</strong><p>Yetki sorunları için sistem yöneticinizle iletişime geçin.</p></div></article></div></section></div>;
}

function PasswordResetTokenModal({ credential, onClose }: { credential: { user: ManagedUser; resetToken: string; expiresAt: string }; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const dialogRef = useModalFocus<HTMLElement>(onClose);
  return <div className="modal-backdrop" role="presentation"><section ref={dialogRef} tabIndex={-1} className="modal compact-modal" role="dialog" aria-modal="true" aria-label="Tek kullanımlık parola sıfırlama kodu"><div className="modal-head"><div><span className="eyebrow">TEK SEFER GÖSTERİLİR</span><h2>Sıfırlama Kodu Hazır</h2><p>{credential.user.displayName} tüm açık oturumlarından çıkarıldı.</p></div><button className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="modal-body"><label>Tek kullanımlık sıfırlama kodu<div className="copy-link-row"><input readOnly value={credential.resetToken} onFocus={(event) => event.target.select()}/><button type="button" className="secondary-button" onClick={() => void navigator.clipboard.writeText(credential.resetToken).then(() => setCopied(true))}>{copied ? <Check size={16}/> : <LockKeyhole size={16}/>}{copied ? "Kopyalandı" : "Kopyala"}</button></div></label><div className="role-warning"><ShieldCheck size={17}/><p>Kod {formatDateTime(credential.expiresAt)} tarihine kadar geçerlidir, yalnız bir kez kullanılabilir ve yeniden görüntülenemez. Kullanıcı giriş ekranındaki “Sıfırlama kodum var” bağlantısını kullanmalıdır.</p></div></div><div className="modal-actions"><button className="primary-button" onClick={onClose}>Kodu güvenle aldım</button></div></section></div>;
}

function ForcedPasswordChangeScreen({ user, onSubmit, onLogout, notice, onDismissNotice }: { user: User; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onLogout: () => void; notice: Notice | null; onDismissNotice: () => void }) {
  return <main className="password-change-page"><section className="password-change-card"><div className="password-change-brand"><div className="brand-mark">FH</div><div><strong>Buray File Hub</strong><span>Hesap güvenliği</span></div></div><span className="password-shield"><ShieldCheck size={28}/></span><h1>Geçici parolanızı değiştirin</h1><p>Merhaba {user.displayName}. Sistem yöneticisinin verdiği geçici parola yalnız ilk giriş içindir. Devam etmek için size özel güçlü bir parola belirleyin.</p><form onSubmit={onSubmit}><label>Geçici parola<input name="currentPassword" type="password" required minLength={8} maxLength={256} autoComplete="current-password"/></label><label>Yeni parola<input name="newPassword" type="password" required minLength={12} maxLength={256} pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{12,}" autoComplete="new-password" aria-describedby="password-rules"/></label><label>Yeni parola tekrar<input name="confirmPassword" type="password" required minLength={12} maxLength={256} autoComplete="new-password"/></label><div id="password-rules" className="password-rules"><strong>Parola gereksinimleri</strong><span>En az 12 karakter · Büyük ve küçük harf · Rakam · Özel karakter</span></div><button className="primary-button"><Check size={17}/>Parolayı Değiştir ve Devam Et</button><button type="button" className="text-button logout-link" onClick={onLogout}>Başka hesapla giriş yap</button></form></section>{notice && <div className={`toast ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}><span>{notice.message}</span><button onClick={onDismissNotice} aria-label="Bildirimi kapat"><X size={16}/></button></div>}</main>;
}

function LoginScreen({ onSubmit, onReset, error, success, connectionError }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void; onReset: (event: FormEvent<HTMLFormElement>) => void; error: string; success: string; connectionError: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [resetMode, setResetMode] = useState(false);
  // Yerel geliştirme yığını giriş ipucu: API yalnız geliştirme modunda döndürür; üretimde 404 alınır ve kutu çizilmez.
  const [devHint, setDevHint] = useState<DevLoginHint | null>(null);
  const [devUser, setDevUser] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/auth/dev-login-hint", { credentials: "include" })
      .then((response) => response.ok ? response.json() as Promise<DevLoginHint> : null)
      .then((hint) => { if (active && hint?.username && hint.password) setDevHint(hint); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const loginAsDevAdmin = () => {
    if (!devHint || !formRef.current || !usernameRef.current || !passwordRef.current) return;
    usernameRef.current.value = devHint.username;
    passwordRef.current.value = devHint.password;
    // Alanlar doldurulduktan sonra normal giriş akışı tetiklenir; hata ve bekleme durumları aynı yoldan işlenir.
    formRef.current.requestSubmit();
  };

  const loginAsDevUser = () => {
    const entry = devHint?.users?.find((user) => user.username === devUser);
    if (!entry || !formRef.current || !usernameRef.current || !passwordRef.current) return;
    usernameRef.current.value = entry.username;
    passwordRef.current.value = entry.password;
    formRef.current.requestSubmit();
  };

  return (
    <main className="login-page erp-login" data-theme={theme}>
      <section className="login-story">
        <div className="login-brand">
          <img className="buray-logo" src="/buray-logo.svg" alt="Buray Demiryolu" width="499" height="82" />
        </div>

        <div className="story-content">
          <h1>Dosyalarınızı <em>Tek Platformda</em> Yönetin</h1>
          <p>Buray Demiryolu’nun tüm departmanları için proje, operasyon ve kurumsal dosyaları bütünleşik, denetlenebilir ve güvenli şekilde yönetin.</p>
          <div className="story-features">
            <div><span className="feature-icon"><FolderKanban size={20}/></span><span><strong>Merkezi Dosya Yönetimi</strong><small>Tüm departmanların güncel dosyaları tek merkezde.</small></span></div>
            <div><span className="feature-icon"><CloudUpload size={20}/></span><span><strong>Kesintisiz Büyük Dosya Yükleme</strong><small>Bağlantı kesilse bile kaldığınız yerden devam edin.</small></span></div>
            <div><span className="feature-icon"><ShieldCheck size={20}/></span><span><strong>Kurumsal Güvenlik</strong><small>Rol tabanlı erişim, denetim izi ve güvenli paylaşım.</small></span></div>
            <div><span className="feature-icon"><Users size={20}/></span><span><strong>Çok Kullanıcılı Yapı</strong><small>Ekip ve departman bazlı kontrollü ortak alanlar.</small></span></div>
          </div>
        </div>

        <div className="login-stats">
          <span><b>File Hub</b><small>Kurumsal Dosya Merkezi</small></span>
          <span><b>Tüm Departmanlar</b><small>Ortak kullanım</small></span>
          <span className="secure-access"><ShieldCheck size={18}/><small>RBAC korumalı erişim</small></span>
        </div>
      </section>

      <section className="login-form-side">
        <button className="theme-toggle" type="button" onClick={() => setTheme((value) => value === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? "Açık temaya geç" : "Koyu temaya geç"}>
          {theme === "dark" ? <Sun size={17}/> : <Moon size={17}/>}<span>{theme === "dark" ? "Açık tema" : "Koyu tema"}</span>
        </button>

        <form ref={formRef} className="login-card" onSubmit={resetMode ? onReset : onSubmit}>
          <div className="mobile-login-brand"><img className="mobile-buray-logo" src="/buray-logo.svg" alt="Buray Demiryolu" width="499" height="82" /></div>
          <header className="login-card-head">
            <span className="login-title-icon"><LockKeyhole size={22}/></span>
            <div><h2>{resetMode ? "Parolanızı Güvenle Yenileyin" : "Hesabınıza Giriş Yapın"}</h2><p>{resetMode ? "Sistem yöneticinizin ilettiği tek kullanımlık kodu girin" : "Kimliğinizi doğrulayarak devam edin"}</p></div>
          </header>

          <div className="company-card">
            <span className="company-icon"><Building2 size={21}/></span>
            <span><strong>Buray Demiryolu İnşaat A.Ş.</strong><small>Kurumsal File Hub</small></span>
            <Check size={18}/>
          </div>

          {connectionError && <div className="connection-notice"><Cloud size={17}/><span>Portal API bağlantısı bekleniyor. Sunucu çalıştığında giriş kullanılabilir olacak.</span></div>}

          {resetMode ? <>
            <label className="login-field">SIFIRLAMA KODU
              <span className="input-shell"><LockKeyhole size={17}/><input name="token" autoComplete="one-time-code" required minLength={32} maxLength={200} placeholder="Tek kullanımlık kod"/></span>
            </label>
            <label className="login-field">YENİ PAROLA
              <span className="input-shell"><LockKeyhole size={17}/><input name="newPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={256} pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{12,}" placeholder="En az 12 güçlü karakter"/><button className="password-toggle" type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Şifreyi gizle" : "Şifreyi göster"}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></span>
            </label>
            <label className="login-field">YENİ PAROLA TEKRAR
              <span className="input-shell"><ShieldCheck size={17}/><input name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={256} placeholder="Yeni parolayı tekrar girin"/></span>
            </label>
          </> : <>
            <label className="login-field">E-POSTA VEYA KULLANICI ADI
              <span className="input-shell"><Mail size={17}/><input ref={usernameRef} name="username" autoComplete="username" required minLength={2} placeholder="ornek@buray.com"/></span>
            </label>
            <label className="login-field">ŞİFRE
              <span className="input-shell"><LockKeyhole size={17}/><input ref={passwordRef} name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required minLength={8} placeholder="••••••••••••"/><button className="password-toggle" type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Şifreyi gizle" : "Şifreyi göster"}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></span>
            </label>
            <label className="remember-row"><input name="remember" type="checkbox"/><span>Beni hatırla</span></label>
            {devHint && <div className="dev-login-hint" role="note" aria-label="Yerel test yöneticisi">
              <span className="dev-login-hint-icon"><FlaskConical size={17}/></span>
              <div className="dev-login-hint-body">
                <strong>Yerel test yöneticisi</strong>
                <small>Kullanıcı adı <code>{devHint.username}</code> · Parola <code>{devHint.password}</code></small>
                <small>Yalnız yerel geliştirme yığınında görünür.</small>
              </div>
              <button type="button" className="dev-login-hint-button" onClick={loginAsDevAdmin}>Test yöneticisiyle oturum aç <ChevronRight size={16}/></button>
              {devHint.users && devHint.users.length > 0 && <div className="dev-login-hint-users">
                <label>Departman test kullanıcısı<select value={devUser} onChange={(event) => setDevUser(event.target.value)}><option value="">Kullanıcı seçin</option>{groupDevUsers(devHint.users).map((group) => <optgroup key={group.label} label={group.label}>{group.users.map((user) => <option key={user.username} value={user.username}>{user.username}</option>)}</optgroup>)}</select></label>
                {devUser && <small>Parola <code>{devHint.users.find((user) => user.username === devUser)?.password}</code></small>}
                <button type="button" className="dev-login-hint-button" disabled={!devUser} onClick={loginAsDevUser}>Seçili kullanıcıyla oturum aç <ChevronRight size={16}/></button>
              </div>}
            </div>}
          </>}
          {error && <div className="form-error" role="alert">{error}</div>}
          {success && <div className="form-success" role="status">{success}</div>}
          <button className="login-button" type="submit">{resetMode ? "Parolayı Değiştir" : "Giriş Yap"} <ChevronRight size={18}/></button>
          <button className="login-mode-toggle" type="button" onClick={() => { setResetMode((value) => !value); setShowPassword(false); }}>{resetMode ? "Giriş ekranına dön" : "Sıfırlama kodum var"}</button>

          <div className="login-card-footer"><span><ShieldCheck size={14}/> TLS 1.3 ile güvenli bağlantı</span><span>v0.1 · Enterprise</span></div>
        </form>
        <footer className="login-copyright">© {new Date().getFullYear()} Buray Demiryolu İnşaat A.Ş. · Tüm hakları saklıdır.</footer>
      </section>
    </main>
  );
}

function EmptySpaces({ onCreate }: { onCreate: () => void }) {
  return <div className="empty-spaces"><span className="empty-art"><FolderKanban size={34}/></span><h3>Henüz ortak alanınız yok</h3><p>Proje dosyalarını ekibinizle paylaşmak için ilk ortak alanı oluşturun.</p><button className="secondary-button" onClick={onCreate}><Plus size={17}/>Ortak Alan Oluştur</button></div>;
}

function CreateSpaceModal({ onClose, onSubmit, saving }: { onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; saving: boolean }) {
  const dialogRef = useModalFocus<HTMLFormElement>(onClose);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label="Ortak alan oluştur" onSubmit={onSubmit}><div className="modal-head"><div><span className="eyebrow">YENİ ÇALIŞMA ALANI</span><h2>Ortak Alan Oluştur</h2><p>Alan görünürlüğünü ve depolama sınırını belirleyin.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Pencereyi kapat"><X size={19}/></button></div><div className="modal-body"><label>Alan adı<input name="name" required minLength={2} maxLength={120} placeholder="Örn. Ankara Hızlı Tren Projesi"/></label><label>Açıklama<textarea name="description" maxLength={500} placeholder="Bu alanda hangi proje dosyalarının tutulacağını kısaca açıklayın."/></label><fieldset><legend>Görünürlük</legend><label className="choice-card"><input type="radio" name="visibility" value="PRIVATE" defaultChecked/><span className="choice-icon"><LockKeyhole size={18}/></span><span><strong>Özel alan</strong><small>Yalnızca eklediğiniz kullanıcılar görebilir.</small></span><Check size={18}/></label><label className="choice-card"><input type="radio" name="visibility" value="COMPANY_PUBLIC"/><span className="choice-icon"><Building2 size={18}/></span><span><strong>Şirket içi</strong><small>Tüm aktif şirket kullanıcıları görüntüleyebilir.</small></span><Check size={18}/></label></fieldset><label>Alan kotası<div className="quota-input"><input name="quotaGb" type="number" min="1" max="100" defaultValue="20" required/><span>GB</span></div></label></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Vazgeç</button><button className="primary-button" disabled={saving}>{saving ? <LoaderCircle className="spin" size={17}/> : <Plus size={17}/>}Alanı Oluştur</button></div></form></div>;
}

function UploadPanel({ items, open, onToggle, onPause, onResume, onRecover, onCancel }: { items: UploadItem[]; open: boolean; onToggle: () => void; onPause: (item: UploadItem) => void; onResume: (item: UploadItem) => void; onRecover: (item: UploadItem, file: File) => void; onCancel: (item: UploadItem) => void }) {
  const finished = items.filter((item) => item.status === "done").length;
  return <aside className={`upload-panel ${open ? "open" : "collapsed"}`}><button className="upload-panel-head" onClick={onToggle}><span><CloudUpload size={18}/><strong>Yüklemeler</strong><small>{finished}/{items.length} tamamlandı</small></span><ChevronDown size={18}/></button>{open && <div className="upload-list">{items.map((item) => <div className="upload-row" key={item.localId}><div className="upload-file-icon"><FileArchive size={19}/></div><div className="upload-info"><div><strong title={item.name}>{item.name}</strong><span>{item.status === "done" ? <><Check size={13}/>Tamamlandı</> : item.status === "paused" ? item.error || "Duraklatıldı" : item.status === "retrying" ? "Bağlantı bekleniyor" : item.status === "error" ? item.error : `%${Math.round(item.progress)}`}</span></div><div className={`upload-progress ${item.status}`}><i style={{ width: `${item.progress}%` }}/></div><small>{formatBytes(item.uploadedBytes)} / {formatBytes(item.size)}{item.speed > 0 && item.status === "uploading" ? ` · ${formatBytes(item.speed)}/sn` : ""}</small></div><div className="upload-controls">{item.status === "uploading" || item.status === "retrying" ? <button onClick={() => void onPause(item)} title="Duraklat"><Pause size={16}/></button> : (item.status === "paused" || item.status === "error") && item.file ? <button onClick={() => void onResume(item)} title="Devam et"><Play size={16}/></button> : (item.status === "paused" || item.status === "error") ? <label className="upload-reselect" title="Aynı dosyayı yeniden seç"><Play size={16}/><input type="file" onChange={(event) => { const file = event.target.files?.[0]; if (file) void onRecover(item, file); event.target.value = ""; }}/></label> : null}{item.status !== "done" && <button onClick={() => void onCancel(item)} title="İptal"><X size={16}/></button>}</div></div>)}</div>}</aside>;
}
