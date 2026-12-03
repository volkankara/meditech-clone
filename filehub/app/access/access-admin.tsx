"use client";

import { CheckCircle2, KeyRound, Layers, Plus, RefreshCw, ShieldCheck, Trash2, UserCog, Users, Workflow, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { EmptyPanel, PageTitle, errorMessage, formatDate, formatDateTime, type ApiClient, type NoticeKind } from "../portal-ui";

// Rol ve yetki yönetimi: roller (izin grupları), birim bazlı rol atamaları, kullanıcıya özel istisnalar, vekalet,
// iş akışı tanımları ve organizasyon birimleri. Tüm işlemler /api/admin/access/* uçlarında sistem yöneticisi
// yetkisiyle yapılır; arayüz yalnız görünürlüğü düzenler, karar backend'dedir.

type Notify = (kind: NoticeKind, message: string) => void;
type Catalog = {
  permissions: Array<{ key: string; label: string; group: string; description: string; systemOnly: boolean }>;
  scopes: Array<{ key: string; label: string }>;
  confidentiality: Array<{ value: string; label: string; rank: number }>;
  statuses: Array<{ value: string; label: string }>;
  documentTypes: string[];
};
type Unit = { id: string; name: string; code: string | null; parentId: string | null; parent?: { id: string; name: string } | null; _count?: { spaces: number; roleAssignments: number; workflows: number; children: number } };
type RolePermission = { permission: string; scope: string };
type Role = { id: string; key: string; name: string; description: string; clearance: number; isSystem: boolean; permissions: RolePermission[]; _count?: { assignments: number; delegations: number; workflowSteps: number } };
type UserLite = { id: string; username: string; displayName: string; role?: string; status?: string };
type Assignment = { id: string; user: UserLite; role: { id: string; key: string; name: string; clearance?: number }; unit: { id: string; name: string } | null; validFrom: string; validUntil: string | null; reason: string; createdBy?: { id: string; displayName: string } | null; revokedAt?: string | null };
type Override = { id: string; user: UserLite; permission: string; scope: string; effect: "ALLOW" | "DENY"; unit: { id: string; name: string } | null; validFrom: string; validUntil: string | null; reason: string };
type Delegation = { id: string; fromUser: UserLite; toUser: UserLite; role: { id: string; key: string; name: string }; unit: { id: string; name: string } | null; permissions: string[]; startsAt: string; endsAt: string; reason: string; revokedAt?: string | null };
type WorkflowStepRow = { order: number; name: string; status: "REVIEW" | "CONTROL_PENDING" | "APPROVAL_PENDING"; permission: string; roleId: string | null; role?: { id: string; key: string; name: string } | null };
type WorkflowRow = { id: string; key: string; name: string; description: string; documentType: string | null; unitId: string | null; unit?: { id: string; name: string } | null; active: boolean; steps: WorkflowStepRow[]; _count?: { documents: number } };
type MeAccess = {
  isSystemAdmin: boolean;
  roles: Array<{ roleId: string; roleKey: string; roleName: string; clearance: number; unitId: string | null; unitName: string | null; validUntil: string | null; viaDelegation: { fromUserId: string; fromDisplayName: string; endsAt: string } | null }>;
  delegationsGiven: Delegation[];
  delegationsReceived: Delegation[];
};
type AdminTab = "roles" | "assignments" | "overrides" | "delegations" | "workflows" | "units";

const clearanceLabels = ["", "Genel", "Birim içi", "Kısıtlı", "Gizli", "Çok gizli"];
const stepStatusOptions: Array<{ value: WorkflowStepRow["status"]; label: string; permission: string }> = [
  { value: "REVIEW", label: "İncelemede · inceleme (document.review)", permission: "document.review" },
  { value: "CONTROL_PENDING", label: "Kontrol bekliyor · teknik kontrol (document.control)", permission: "document.control" },
  { value: "APPROVAL_PENDING", label: "Onay bekliyor · nihai onay (document.approve)", permission: "document.approve" },
];

function isoDate(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : "";
}

function toIso(date: string, endOfDay = false): string | undefined {
  if (!date) return undefined;
  return new Date(`${date}T${endOfDay ? "23:59:59" : "00:00:00"}`).toISOString();
}

function matches(search: string, ...values: Array<string | null | undefined>): boolean {
  const needle = search.trim().toLocaleLowerCase("tr-TR");
  if (!needle) return true;
  return values.some((value) => (value ?? "").toLocaleLowerCase("tr-TR").includes(needle));
}

export function AccessAdmin({ api, notify, search }: { api: ApiClient; notify: Notify; search: string }) {
  const [tab, setTab] = useState<AdminTab>("roles");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [users, setUsers] = useState<UserLite[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [delegations, setDelegations] = useState<Delegation[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [loading, setLoading] = useState(true);

  type Loaded = { catalogData: Catalog; unitData: Unit[]; roleData: Role[]; userData: UserLite[]; assignmentData: Assignment[]; overrideData: Override[]; delegationData: Delegation[]; workflowData: WorkflowRow[] };
  const fetchAll = useCallback(async (): Promise<Loaded> => {
    const [catalogData, unitData, roleData, userData, assignmentData, overrideData, delegationData, workflowData] = await Promise.all([
      api<Catalog>("/api/access/catalog"),
      api<Unit[]>("/api/admin/access/units"),
      api<Role[]>("/api/admin/access/roles"),
      api<UserLite[]>("/api/access/users"),
      api<Assignment[]>("/api/admin/access/assignments"),
      api<Override[]>("/api/admin/access/overrides"),
      api<Delegation[]>("/api/admin/access/delegations"),
      api<WorkflowRow[]>("/api/admin/access/workflows"),
    ]);
    return { catalogData, unitData, roleData, userData, assignmentData, overrideData, delegationData, workflowData };
  }, [api]);
  const apply = useCallback((data: Loaded) => {
    setCatalog(data.catalogData);
    setUnits(data.unitData);
    setRoles(data.roleData);
    setUsers(data.userData);
    setAssignments(data.assignmentData);
    setOverrides(data.overrideData);
    setDelegations(data.delegationData);
    setWorkflows(data.workflowData);
  }, []);
  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      apply(await fetchAll());
    } catch (error) {
      notify("error", errorMessage(error, "Yetki bilgileri alınamadı."));
    } finally {
      setLoading(false);
    }
  }, [apply, fetchAll, notify]);

  useEffect(() => {
    let cancelled = false;
    fetchAll().then((data) => {
      if (cancelled) return;
      apply(data);
      setLoading(false);
    }).catch((error) => {
      if (cancelled) return;
      notify("error", errorMessage(error, "Yetki bilgileri alınamadı."));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [apply, fetchAll, notify]);

  const run = async (task: () => Promise<void>, success: string) => {
    try {
      await task();
      notify("success", success);
      await loadAll();
    } catch (error) {
      notify("error", errorMessage(error));
    }
  };

  const tabs: Array<{ key: AdminTab; label: string; icon: React.ReactNode }> = [
    { key: "roles", label: "Roller", icon: <ShieldCheck size={14} /> },
    { key: "assignments", label: "Atamalar", icon: <UserCog size={14} /> },
    { key: "overrides", label: "İstisnalar", icon: <KeyRound size={14} /> },
    { key: "delegations", label: "Vekaletler", icon: <Users size={14} /> },
    { key: "workflows", label: "İş akışları", icon: <Workflow size={14} /> },
    { key: "units", label: "Birimler", icon: <Layers size={14} /> },
  ];

  return <section className="content">
    <PageTitle eyebrow="YÖNETİM" title="Roller ve Yetkiler" description="Belge yetkilendirmesi rol + birim + gizlilik seviyesi + belge durumu + iş akışı görevi + sahiplik birlikte değerlendirilerek verilir. Roller izin gruplarıdır; kod değişikliği olmadan yeni rol tanımlanabilir." action={<div className="heading-actions"><button className="secondary-button" onClick={() => void loadAll()} disabled={loading}><RefreshCw size={16} />Yenile</button></div>} />
    <div className="space-tabs dms-detail-tabs" role="tablist" aria-label="Yetki yönetimi bölümleri" style={{ margin: "0 0 14px" }}>
      {tabs.map((entry) => <button key={entry.key} type="button" role="tab" aria-selected={tab === entry.key} className={tab === entry.key ? "active" : ""} onClick={() => setTab(entry.key)}>{entry.icon}{entry.label}</button>)}
    </div>
    {!catalog ? <EmptyPanel icon={<ShieldCheck size={28} />} title={loading ? "Yetki bilgileri yükleniyor" : "Yetki bilgileri alınamadı"} text="Rol kataloğu, birimler ve atamalar getiriliyor." /> : <>
      {tab === "roles" && <RolesPanel api={api} catalog={catalog} roles={roles} onChanged={run} />}
      {tab === "assignments" && <AssignmentsPanel api={api} roles={roles} units={units} users={users} assignments={assignments.filter((row) => matches(search, row.user.displayName, row.user.username, row.role.name, row.unit?.name))} onChanged={run} />}
      {tab === "overrides" && <OverridesPanel api={api} catalog={catalog} units={units} users={users} overrides={overrides.filter((row) => matches(search, row.user.displayName, row.user.username, row.permission, row.unit?.name))} onChanged={run} />}
      {tab === "delegations" && <DelegationsPanel api={api} roles={roles} units={units} users={users} delegations={delegations.filter((row) => matches(search, row.fromUser.displayName, row.toUser.displayName, row.role.name, row.unit?.name))} onChanged={run} />}
      {tab === "workflows" && <WorkflowsPanel api={api} catalog={catalog} roles={roles} units={units} workflows={workflows} onChanged={run} />}
      {tab === "units" && <UnitsPanel api={api} units={units.filter((row) => matches(search, row.name, row.code, row.parent?.name))} allUnits={units} onChanged={run} />}
    </>}
  </section>;
}

type ChangeRunner = (task: () => Promise<void>, success: string) => Promise<void>;

function RolesPanel({ api, catalog, roles, onChanged }: { api: ApiClient; catalog: Catalog; roles: Role[]; onChanged: ChangeRunner }) {
  const [selectedId, setSelectedId] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const selected = roles.find((role) => role.id === selectedId) ?? roles[0] ?? null;
  const assignable = catalog.permissions.filter((permission) => !permission.systemOnly);
  const groups = useMemo(() => [...new Set(assignable.map((permission) => permission.group))], [assignable]);

  return <div className="access-layout">
    <div className="access-list">
      <button type="button" className="secondary-button" onClick={() => setCreating(true)}><Plus size={15} />Yeni rol</button>
      {roles.map((role) => <button key={role.id} type="button" className={selected?.id === role.id && !creating ? "active" : ""} onClick={() => { setSelectedId(role.id); setCreating(false); }}><strong>{role.name}{role.isSystem ? " · sistem" : ""}</strong><small>{role.key} · gizlilik {clearanceLabels[role.clearance]} · {role._count?.assignments ?? 0} atama · {role.permissions.length} izin</small></button>)}
    </div>
    {creating
      ? <RoleEditor key="new" api={api} catalog={catalog} groups={groups} assignable={assignable} existing={null} onChanged={onChanged} onDone={() => setCreating(false)} />
      : selected
        ? <RoleEditor key={selected.id} api={api} catalog={catalog} groups={groups} assignable={assignable} existing={selected} onChanged={onChanged} onDone={() => undefined} />
        : <EmptyPanel icon={<ShieldCheck size={28} />} title="Rol yok" text="Yeni rol tanımlayın." />}
  </div>;
}

function RoleEditor({ api, catalog, groups, assignable, existing, onChanged, onDone }: { api: ApiClient; catalog: Catalog; groups: string[]; assignable: Catalog["permissions"]; existing: Role | null; onChanged: ChangeRunner; onDone: () => void }) {
  const role = existing;
  const [key, setKey] = useState(role?.key ?? "");
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [clearance, setClearance] = useState(String(role?.clearance ?? 2));
  const [scopesByPermission, setScopes] = useState<Record<string, string>>(() => Object.fromEntries((role?.permissions ?? []).map((entry) => [entry.permission, entry.scope])));
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const permissions = Object.entries(scopesByPermission).filter(([, scope]) => scope).map(([permission, scope]) => ({ permission, scope }));
    setBusy(true);
    void onChanged(async () => {
      if (role) await api(`/api/admin/access/roles/${role.id}`, { method: "PATCH", body: JSON.stringify({ name, description, clearance: Number(clearance), permissions }) });
      else await api("/api/admin/access/roles", { method: "POST", body: JSON.stringify({ key: key.trim().toLocaleUpperCase("en-US"), name, description, clearance: Number(clearance), permissions }) });
      onDone();
    }, role ? "Rol güncellendi." : "Rol oluşturuldu.").finally(() => setBusy(false));
  };

  const remove = () => {
    if (!role || !window.confirm(`"${role.name}" rolü silinsin mi? Aktif ataması olan rol silinemez.`)) return;
    void onChanged(async () => {
      await api(`/api/admin/access/roles/${role.id}`, { method: "DELETE" });
    }, "Rol silindi.");
  };

  return <form className="access-editor" onSubmit={submit}>
    <div className="dms-inline-actions start" style={{ justifyContent: "space-between" }}><h3>{role ? role.name : "Yeni rol"}</h3>{role && !role.isSystem && <button type="button" className="table-action danger-text" onClick={remove} disabled={busy}><Trash2 size={13} /> Rolü sil</button>}</div>
    <div className="access-form-grid">
      {!role && <label>Rol anahtarı<input className="dms-input" required pattern="[A-Za-z0-9_]{2,40}" value={key} onChange={(event) => setKey(event.target.value)} placeholder="ÖRN. GENEL_MUDUR" /></label>}
      <label className={role ? "span-two" : ""}>Rol adı<input className="dms-input" required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>Gizlilik yetkisi<select className="dms-select" value={clearance} onChange={(event) => setClearance(event.target.value)}>{catalog.confidentiality.map((level) => <option key={level.value} value={level.rank}>{level.rank} · {level.label}</option>)}</select></label>
      <label className="span-three">Açıklama<input className="dms-input" maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
    </div>
    <div className="access-matrix">
      {groups.map((group) => <div className="access-matrix-group" key={group}><h4>{group}</h4>{assignable.filter((permission) => permission.group === group).map((permission) => <div className="access-matrix-row" key={permission.key}><span>{permission.label}<small>{permission.key} · {permission.description}</small></span><label><span className="visually-hidden">{permission.label} kapsamı</span><select className="dms-select" value={scopesByPermission[permission.key] ?? ""} onChange={(event) => setScopes({ ...scopesByPermission, [permission.key]: event.target.value })}><option value="">Verilmedi</option>{catalog.scopes.map((scope) => <option key={scope.key} value={scope.key}>{scope.label}</option>)}</select></label></div>)}</div>)}
    </div>
    <p className="dms-muted">Kapsamlar iç içedir: “kendi belgeleri” ⊂ “atanmış” ⊂ “ekip” ⊂ “birim” ⊂ “kurum geneli”. Gizli (4) ve çok gizli (5) belgeler için gizlilik yetkisine ek olarak “Gizli belge görüntüleme” izni gerekir. Kullanıcı ve rol yönetimi izinleri yalnız sistem yöneticisine aittir, rollere verilemez.</p>
    <div className="dms-inline-actions"><button type="submit" className="primary-button" disabled={busy}><CheckCircle2 size={15} />{role ? "Rolü kaydet" : "Rolü oluştur"}</button></div>
  </form>;
}

function UserSelect({ users, value, onChange, label, required = true, exclude }: { users: UserLite[]; value: string; onChange: (value: string) => void; label: string; required?: boolean; exclude?: string }) {
  return <label>{label}<select className="dms-select" required={required} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Kullanıcı seçin</option>{users.filter((user) => user.id !== exclude).map((user) => <option key={user.id} value={user.id}>{user.displayName} · {user.username}</option>)}</select></label>;
}

function UnitSelect({ units, value, onChange, label = "Birim", allowAll = true }: { units: Unit[]; value: string; onChange: (value: string) => void; label?: string; allowAll?: boolean }) {
  return <label>{label}<select className="dms-select" value={value} onChange={(event) => onChange(event.target.value)}><option value="">{allowAll ? "Kurum geneli (tüm birimler)" : "Birim seçin"}</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.parent ? `${unit.parent.name} › ` : ""}{unit.name}</option>)}</select></label>;
}

function AssignmentsPanel({ api, roles, units, users, assignments, onChanged }: { api: ApiClient; roles: Role[]; units: Unit[]; users: UserLite[]; assignments: Assignment[]; onChanged: ChangeRunner }) {
  const [form, setForm] = useState({ userId: "", roleId: "", unitId: "", validFrom: "", validUntil: "", reason: "" });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onChanged(async () => {
      await api("/api/admin/access/assignments", { method: "POST", body: JSON.stringify({ userId: form.userId, roleId: form.roleId, unitId: form.unitId || null, validFrom: toIso(form.validFrom), validUntil: toIso(form.validUntil, true) ?? null, reason: form.reason }) });
      setForm({ userId: "", roleId: "", unitId: "", validFrom: "", validUntil: "", reason: "" });
    }, "Rol ataması yapıldı.");
  };
  return <div className="management-card" style={{ padding: 18, display: "grid", gap: 16 }}>
    <form className="access-form-grid" onSubmit={submit}>
      <UserSelect users={users} value={form.userId} onChange={(userId) => setForm({ ...form, userId })} label="Kullanıcı" />
      <label>Rol<select className="dms-select" required value={form.roleId} onChange={(event) => setForm({ ...form, roleId: event.target.value })}><option value="">Rol seçin</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
      <UnitSelect units={units} value={form.unitId} onChange={(unitId) => setForm({ ...form, unitId })} />
      <label>Başlangıç<input className="dms-input" type="date" value={form.validFrom} onChange={(event) => setForm({ ...form, validFrom: event.target.value })} /></label>
      <label>Bitiş (isteğe bağlı)<input className="dms-input" type="date" value={form.validUntil} onChange={(event) => setForm({ ...form, validUntil: event.target.value })} /></label>
      <label>Gerekçe<input className="dms-input" maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="Görev tanımı, geçici görevlendirme…" /></label>
      <div className="dms-inline-actions span-three"><button type="submit" className="primary-button"><Plus size={15} />Rol ata</button></div>
    </form>
    <div className="management-table-scroll"><table className="management-table"><thead><tr><th>Kullanıcı</th><th>Rol</th><th>Birim</th><th>Geçerlilik</th><th>Gerekçe</th><th>İşlem</th></tr></thead><tbody>{assignments.map((row) => <tr key={row.id}><td><strong>{row.user.displayName}</strong><small className="dms-muted block">{row.user.username}</small></td><td>{row.role.name}</td><td>{row.unit?.name ?? "Kurum geneli"}</td><td>{formatDate(row.validFrom)} → {row.validUntil ? formatDate(row.validUntil) : "süresiz"}</td><td>{row.reason || "—"}</td><td><button type="button" className="table-action danger-text" onClick={() => void onChanged(async () => { await api(`/api/admin/access/assignments/${row.id}`, { method: "DELETE" }); }, "Rol ataması kaldırıldı.")}>Kaldır</button></td></tr>)}</tbody></table></div>
    {!assignments.length && <EmptyPanel icon={<UserCog size={28} />} title="Rol ataması yok" text="Kullanıcılara birim bazlı rol atayın." />}
  </div>;
}

function OverridesPanel({ api, catalog, units, users, overrides, onChanged }: { api: ApiClient; catalog: Catalog; units: Unit[]; users: UserLite[]; overrides: Override[]; onChanged: ChangeRunner }) {
  const [form, setForm] = useState({ userId: "", permission: "", scope: "UNIT", effect: "ALLOW", unitId: "", validFrom: "", validUntil: "", reason: "" });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onChanged(async () => {
      await api("/api/admin/access/overrides", { method: "POST", body: JSON.stringify({ userId: form.userId, permission: form.permission, scope: form.scope, effect: form.effect, unitId: form.unitId || null, validFrom: toIso(form.validFrom), validUntil: toIso(form.validUntil, true) ?? null, reason: form.reason }) });
      setForm({ userId: "", permission: "", scope: "UNIT", effect: "ALLOW", unitId: "", validFrom: "", validUntil: "", reason: "" });
    }, "İstisna tanımlandı.");
  };
  return <div className="management-card" style={{ padding: 18, display: "grid", gap: 16 }}>
    <p className="dms-muted">İstisnalar rol izinlerine eklenir (İzin ver) ya da rolden gelen izni kapatır (Reddet). Ret her zaman kazanır; geçici yetkiler bitiş tarihinde kendiliğinden düşer.</p>
    <form className="access-form-grid" onSubmit={submit}>
      <UserSelect users={users} value={form.userId} onChange={(userId) => setForm({ ...form, userId })} label="Kullanıcı" />
      <label>İzin<select className="dms-select" required value={form.permission} onChange={(event) => setForm({ ...form, permission: event.target.value })}><option value="">İzin seçin</option>{catalog.permissions.filter((permission) => !permission.systemOnly).map((permission) => <option key={permission.key} value={permission.key}>{permission.label} ({permission.key})</option>)}</select></label>
      <label>Etki<select className="dms-select" value={form.effect} onChange={(event) => setForm({ ...form, effect: event.target.value })}><option value="ALLOW">İzin ver (geçici/özel yetki)</option><option value="DENY">Reddet (rolden gelen izni kapat)</option></select></label>
      <label>Kapsam<select className="dms-select" value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value })}>{catalog.scopes.map((scope) => <option key={scope.key} value={scope.key}>{scope.label}</option>)}</select></label>
      <UnitSelect units={units} value={form.unitId} onChange={(unitId) => setForm({ ...form, unitId })} />
      <label>Gerekçe<input className="dms-input" required maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></label>
      <label>Başlangıç<input className="dms-input" type="date" value={form.validFrom} onChange={(event) => setForm({ ...form, validFrom: event.target.value })} /></label>
      <label>Bitiş (isteğe bağlı)<input className="dms-input" type="date" value={form.validUntil} onChange={(event) => setForm({ ...form, validUntil: event.target.value })} /></label>
      <div className="dms-inline-actions"><button type="submit" className="primary-button"><Plus size={15} />İstisna ekle</button></div>
    </form>
    <div className="management-table-scroll"><table className="management-table"><thead><tr><th>Kullanıcı</th><th>İzin</th><th>Etki</th><th>Kapsam / birim</th><th>Geçerlilik</th><th>Gerekçe</th><th>İşlem</th></tr></thead><tbody>{overrides.map((row) => <tr key={row.id}><td><strong>{row.user.displayName}</strong></td><td>{row.permission}</td><td><span className={`status-badge ${row.effect === "DENY" ? "disabled" : "active"}`}>{row.effect === "DENY" ? "Reddet" : "İzin ver"}</span></td><td>{catalog.scopes.find((scope) => scope.key === row.scope)?.label ?? row.scope}{row.unit ? ` · ${row.unit.name}` : ""}</td><td>{formatDate(row.validFrom)} → {row.validUntil ? formatDate(row.validUntil) : "süresiz"}</td><td>{row.reason}</td><td><button type="button" className="table-action danger-text" onClick={() => void onChanged(async () => { await api(`/api/admin/access/overrides/${row.id}`, { method: "DELETE" }); }, "İstisna kaldırıldı.")}>Kaldır</button></td></tr>)}</tbody></table></div>
    {!overrides.length && <EmptyPanel icon={<KeyRound size={28} />} title="İstisna yok" text="Kullanıcıya özel geçici yetki veya ret tanımlanmadı." />}
  </div>;
}

function DelegationsPanel({ api, roles, units, users, delegations, onChanged }: { api: ApiClient; roles: Role[]; units: Unit[]; users: UserLite[]; delegations: Delegation[]; onChanged: ChangeRunner }) {
  const [form, setForm] = useState({ fromUserId: "", toUserId: "", roleId: "", unitId: "", startsAt: isoDate(new Date().toISOString()), endsAt: "", reason: "" });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onChanged(async () => {
      await api("/api/admin/access/delegations", { method: "POST", body: JSON.stringify({ fromUserId: form.fromUserId, toUserId: form.toUserId, roleId: form.roleId, unitId: form.unitId || null, startsAt: toIso(form.startsAt), endsAt: toIso(form.endsAt, true), reason: form.reason }) });
      setForm({ ...form, toUserId: "", reason: "", endsAt: "" });
    }, "Vekalet verildi.");
  };
  return <div className="management-card" style={{ padding: 18, display: "grid", gap: 16 }}>
    <p className="dms-muted">Vekalet, bir kullanıcının fiilen taşıdığı rolü belirli tarih aralığında başka bir kullanıcıya devreder. Süre bitince yetki kendiliğinden düşer; vekaleten yapılan işlemler denetim izinde asıl yetkiliyle birlikte görünür.</p>
    <form className="access-form-grid" onSubmit={submit}>
      <UserSelect users={users} value={form.fromUserId} onChange={(fromUserId) => setForm({ ...form, fromUserId })} label="Yetkiyi devreden" />
      <UserSelect users={users} value={form.toUserId} onChange={(toUserId) => setForm({ ...form, toUserId })} label="Vekil" exclude={form.fromUserId} />
      <label>Devredilen rol<select className="dms-select" required value={form.roleId} onChange={(event) => setForm({ ...form, roleId: event.target.value })}><option value="">Rol seçin</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
      <UnitSelect units={units} value={form.unitId} onChange={(unitId) => setForm({ ...form, unitId })} />
      <label>Başlangıç<input className="dms-input" type="date" required value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></label>
      <label>Bitiş<input className="dms-input" type="date" required value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} /></label>
      <label className="span-two">Gerekçe<input className="dms-input" required minLength={3} maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="Yıllık izin, görevlendirme…" /></label>
      <div className="dms-inline-actions"><button type="submit" className="primary-button"><Plus size={15} />Vekalet ver</button></div>
    </form>
    <div className="management-table-scroll"><table className="management-table"><thead><tr><th>Devreden</th><th>Vekil</th><th>Rol · birim</th><th>Tarih aralığı</th><th>Gerekçe</th><th>İşlem</th></tr></thead><tbody>{delegations.map((row) => <tr key={row.id}><td>{row.fromUser.displayName}</td><td>{row.toUser.displayName}</td><td>{row.role.name}{row.unit ? ` · ${row.unit.name}` : " · kurum geneli"}{row.permissions?.length ? <small className="dms-muted block">{row.permissions.join(", ")}</small> : null}</td><td>{formatDateTime(row.startsAt)} → {formatDateTime(row.endsAt)}</td><td>{row.reason}</td><td><button type="button" className="table-action danger-text" onClick={() => void onChanged(async () => { await api(`/api/access/delegations/${row.id}`, { method: "DELETE" }); }, "Vekalet iptal edildi.")}>İptal et</button></td></tr>)}</tbody></table></div>
    {!delegations.length && <EmptyPanel icon={<Users size={28} />} title="Aktif vekalet yok" text="Kullanıcılar Ayarlar ekranından kendi yetkilerini de devredebilir." />}
  </div>;
}

function WorkflowsPanel({ api, catalog, roles, units, workflows, onChanged }: { api: ApiClient; catalog: Catalog; roles: Role[]; units: Unit[]; workflows: WorkflowRow[]; onChanged: ChangeRunner }) {
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const selected = workflows.find((workflow) => workflow.id === selectedId) ?? workflows[0] ?? null;
  return <div className="access-layout">
    <div className="access-list">
      <button type="button" className="secondary-button" onClick={() => setCreating(true)}><Plus size={15} />Yeni iş akışı</button>
      {workflows.map((workflow) => <button key={workflow.id} type="button" className={selected?.id === workflow.id && !creating ? "active" : ""} onClick={() => { setSelectedId(workflow.id); setCreating(false); }}><strong>{workflow.name}{workflow.active ? "" : " · pasif"}</strong><small>{workflow.documentType ?? "Tüm türler"} · {workflow.unit?.name ?? "Tüm birimler"} · {workflow.steps.length} adım · {workflow._count?.documents ?? 0} belge</small></button>)}
    </div>
    {creating
      ? <WorkflowEditor key="new" api={api} catalog={catalog} roles={roles} units={units} workflow={null} onChanged={onChanged} onDone={() => setCreating(false)} />
      : selected
        ? <WorkflowEditor key={selected.id} api={api} catalog={catalog} roles={roles} units={units} workflow={selected} onChanged={onChanged} onDone={() => undefined} />
        : <EmptyPanel icon={<Workflow size={28} />} title="İş akışı yok" text="Belge türüne göre adımları tanımlayın." />}
  </div>;
}

function WorkflowEditor({ api, catalog, roles, units, workflow, onChanged, onDone }: { api: ApiClient; catalog: Catalog; roles: Role[]; units: Unit[]; workflow: WorkflowRow | null; onChanged: ChangeRunner; onDone: () => void }) {
  const [key, setKey] = useState(workflow?.key ?? "");
  const [name, setName] = useState(workflow?.name ?? "");
  const [description, setDescription] = useState(workflow?.description ?? "");
  const [documentType, setDocumentType] = useState(workflow?.documentType ?? "");
  const [unitId, setUnitId] = useState(workflow?.unitId ?? workflow?.unit?.id ?? "");
  const [active, setActive] = useState(workflow?.active ?? true);
  const [steps, setSteps] = useState<Array<{ name: string; status: WorkflowStepRow["status"]; roleId: string }>>(() => workflow
    ? workflow.steps.map((step) => ({ name: step.name, status: step.status, roleId: step.roleId ?? step.role?.id ?? "" }))
    : [{ name: "Müdür onayı", status: "APPROVAL_PENDING", roleId: "" }]);

  const updateStep = (index: number, patch: Partial<{ name: string; status: WorkflowStepRow["status"]; roleId: string }>) => setSteps(steps.map((step, position) => position === index ? { ...step, ...patch } : step));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const payload = {
      name,
      description,
      documentType: documentType || null,
      unitId: unitId || null,
      active,
      steps: steps.map((step, index) => ({ order: index + 1, name: step.name, status: step.status, permission: stepStatusOptions.find((option) => option.value === step.status)!.permission, roleId: step.roleId || null })),
    };
    void onChanged(async () => {
      if (workflow) await api(`/api/admin/access/workflows/${workflow.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      else await api("/api/admin/access/workflows", { method: "POST", body: JSON.stringify({ key: key.trim().toLocaleLowerCase("en-US"), ...payload }) });
      onDone();
    }, workflow ? "İş akışı güncellendi." : "İş akışı oluşturuldu.");
  };
  const remove = () => {
    if (!workflow || !window.confirm(`"${workflow.name}" akışı silinsin mi? Belgesi olan akış silinmez, pasife alınır.`)) return;
    void onChanged(async () => { await api(`/api/admin/access/workflows/${workflow.id}`, { method: "DELETE" }); onDone(); }, "İş akışı kaldırıldı.");
  };

  return <form className="access-editor" onSubmit={submit}>
    <div className="dms-inline-actions start" style={{ justifyContent: "space-between" }}><h3>{workflow ? workflow.name : "Yeni iş akışı"}</h3>{workflow && <button type="button" className="table-action danger-text" onClick={remove}><Trash2 size={13} /> Akışı sil</button>}</div>
    <div className="access-form-grid">
      {!workflow && <label>Akış anahtarı<input className="dms-input" required pattern="[a-z0-9_-]{2,60}" value={key} onChange={(event) => setKey(event.target.value)} placeholder="örn. sozlesme" /></label>}
      <label className={workflow ? "span-two" : ""}>Akış adı<input className="dms-input" required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>Belge türü<select className="dms-select" value={documentType} onChange={(event) => setDocumentType(event.target.value)}><option value="">Tüm türler (varsayılan)</option>{catalog.documentTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
      <UnitSelect units={units} value={unitId} onChange={setUnitId} label="Birim" />
      <label className="span-two">Açıklama<input className="dms-input" maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="dms-checkbox-row" style={{ alignSelf: "end" }}><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /><span>Aktif</span></label>
    </div>
    <div className="access-steps">
      {steps.map((step, index) => <div className="access-step" key={index}>
        <label>Sıra<input className="dms-input" value={index + 1} readOnly /></label>
        <label>Adım adı<input className="dms-input" required maxLength={120} value={step.name} onChange={(event) => updateStep(index, { name: event.target.value })} /></label>
        <label>Adım türü<select className="dms-select" value={step.status} onChange={(event) => updateStep(index, { status: event.target.value as WorkflowStepRow["status"] })}>{stepStatusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>Beklenen rol<select className="dms-select" value={step.roleId} onChange={(event) => updateStep(index, { roleId: event.target.value })}><option value="">Rol ipucu yok</option>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
        <button type="button" className="icon-button" aria-label="Adımı kaldır" onClick={() => setSteps(steps.filter((_, position) => position !== index))} disabled={steps.length <= 1}><X size={16} /></button>
      </div>)}
      <div className="dms-inline-actions start"><button type="button" className="secondary-button" onClick={() => setSteps([...steps.slice(0, -1), { name: "Yeni adım", status: "REVIEW", roleId: "" }, steps[steps.length - 1]])}><Plus size={14} />Adım ekle</button></div>
    </div>
    <p className="dms-muted">Son adım her zaman nihai onay (document.approve) adımı olmalıdır; “Kontrol edildi” kurumsal onay yerine geçmez. Belirli tür ve birim için tanımlı akış, genel varsayılan akışın önüne geçer.</p>
    <div className="dms-inline-actions"><button type="submit" className="primary-button"><CheckCircle2 size={15} />{workflow ? "Akışı kaydet" : "Akışı oluştur"}</button></div>
  </form>;
}

function UnitsPanel({ api, units, allUnits, onChanged }: { api: ApiClient; units: Unit[]; allUnits: Unit[]; onChanged: ChangeRunner }) {
  const [form, setForm] = useState({ name: "", code: "", parentId: "" });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onChanged(async () => {
      await api("/api/admin/access/units", { method: "POST", body: JSON.stringify({ name: form.name, code: form.code || undefined, parentId: form.parentId || null }) });
      setForm({ name: "", code: "", parentId: "" });
    }, "Birim oluşturuldu.");
  };
  return <div className="management-card" style={{ padding: 18, display: "grid", gap: 16 }}>
    <p className="dms-muted">Departman ortak alanları birime bağlanır; rol atamaları ve iş akışları birim üzerinden çalışır. Alt birimler (ekipler) üst birimin kapsamına girer.</p>
    <form className="access-form-grid" onSubmit={submit}>
      <label>Birim adı<input className="dms-input" required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label>Kod (isteğe bağlı)<input className="dms-input" maxLength={40} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} /></label>
      <UnitSelect units={allUnits} value={form.parentId} onChange={(parentId) => setForm({ ...form, parentId })} label="Üst birim" allowAll />
      <div className="dms-inline-actions span-three"><button type="button" className="secondary-button" onClick={() => void onChanged(async () => { await api("/api/admin/access/units/sync", { method: "POST", body: "{}" }); }, "Departman alanları birimlerle eşlendi.")}><RefreshCw size={14} />Departman alanlarını eşle</button><button type="submit" className="primary-button"><Plus size={15} />Birim ekle</button></div>
    </form>
    <div className="management-table-scroll"><table className="management-table"><thead><tr><th>Birim</th><th>Kod</th><th>Üst birim</th><th>Alan</th><th>Rol ataması</th><th>İş akışı</th></tr></thead><tbody>{units.map((unit) => <tr key={unit.id}><td><strong>{unit.name}</strong></td><td>{unit.code ?? "—"}</td><td>{unit.parent?.name ?? "—"}</td><td>{unit._count?.spaces ?? 0}</td><td>{unit._count?.roleAssignments ?? 0}</td><td>{unit._count?.workflows ?? 0}</td></tr>)}</tbody></table></div>
    {!units.length && <EmptyPanel icon={<Layers size={28} />} title="Birim yok" text="Departman alanı kurulduğunda birim otomatik oluşur; elle de ekleyebilirsiniz." />}
  </div>;
}

/** Ayarlar ekranı: kullanıcının kendi rollerini görmesi ve yetkisini belirli tarih aralığında bir vekile devretmesi. */
export function MyDelegationsCard({ api, notify }: { api: ApiClient; notify: Notify }) {
  const [me, setMe] = useState<MeAccess | null>(null);
  const [users, setUsers] = useState<UserLite[]>([]);
  const [form, setForm] = useState({ roleKey: "", toUserId: "", startsAt: isoDate(new Date().toISOString()), endsAt: "", reason: "" });
  const [open, setOpen] = useState(false);

  const fetchMe = useCallback(() => Promise.all([api<MeAccess>("/api/access/me"), api<UserLite[]>("/api/access/users")]), [api]);
  const load = useCallback(async () => {
    try {
      const [meData, userData] = await fetchMe();
      setMe(meData);
      setUsers(userData);
    } catch (error) {
      notify("error", errorMessage(error, "Yetki bilgileri alınamadı."));
    }
  }, [fetchMe, notify]);

  useEffect(() => {
    let cancelled = false;
    fetchMe().then(([meData, userData]) => {
      if (cancelled) return;
      setMe(meData);
      setUsers(userData);
    }).catch((error) => {
      if (!cancelled) notify("error", errorMessage(error, "Yetki bilgileri alınamadı."));
    });
    return () => {
      cancelled = true;
    };
  }, [fetchMe, notify]);

  const ownRoles = (me?.roles ?? []).filter((role) => !role.viaDelegation);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const role = ownRoles.find((entry) => `${entry.roleId}:${entry.unitId ?? ""}` === form.roleKey);
    if (!role) return;
    void (async () => {
      try {
        await api("/api/access/delegations", { method: "POST", body: JSON.stringify({ toUserId: form.toUserId, roleId: role.roleId, unitId: role.unitId, startsAt: toIso(form.startsAt), endsAt: toIso(form.endsAt, true), reason: form.reason }) });
        notify("success", "Vekalet verildi.");
        setOpen(false);
        setForm({ roleKey: "", toUserId: "", startsAt: isoDate(new Date().toISOString()), endsAt: "", reason: "" });
        await load();
      } catch (error) {
        notify("error", errorMessage(error));
      }
    })();
  };
  const revoke = (id: string) => void (async () => {
    try {
      await api(`/api/access/delegations/${id}`, { method: "DELETE" });
      notify("success", "Vekalet iptal edildi.");
      await load();
    } catch (error) {
      notify("error", errorMessage(error));
    }
  })();

  return <article className="settings-card">
    <h2>Rollerim ve vekalet</h2>
    {!me ? <p>Yetki bilgileri yükleniyor.</p> : <>
      {me.roles.length ? <dl>{me.roles.map((role, index) => <div key={index}><dt>{role.unitName ?? "Kurum geneli"}</dt><dd>{role.roleName}{role.viaDelegation ? ` (vekaleten: ${role.viaDelegation.fromDisplayName}, ${formatDate(role.viaDelegation.endsAt)} tarihine kadar)` : ""}{role.validUntil && !role.viaDelegation ? ` · ${formatDate(role.validUntil)} tarihine kadar` : ""}</dd></div>)}</dl> : <p>Belge yetkilendirmesi için tanımlı bir rolünüz yok; erişiminiz ortak alan üyeliklerinden gelir.</p>}
      {me.delegationsGiven.length > 0 && <div className="access-badges">{me.delegationsGiven.map((delegation) => <span key={delegation.id} className="status-badge">{delegation.toUser.displayName} · {delegation.role.name} · {formatDate(delegation.endsAt)} <button type="button" className="text-button" onClick={() => revoke(delegation.id)}>iptal</button></span>)}</div>}
      {ownRoles.length > 0 && (open
        ? <form className="dms-inline-form" style={{ margin: "12px 0 0" }} onSubmit={submit}>
          <label>Devredilecek rol<select className="dms-select" required value={form.roleKey} onChange={(event) => setForm({ ...form, roleKey: event.target.value })}><option value="">Rol seçin</option>{ownRoles.map((role) => <option key={`${role.roleId}:${role.unitId ?? ""}`} value={`${role.roleId}:${role.unitId ?? ""}`}>{role.roleName} · {role.unitName ?? "Kurum geneli"}</option>)}</select></label>
          <UserSelect users={users} value={form.toUserId} onChange={(toUserId) => setForm({ ...form, toUserId })} label="Vekil" />
          <label>Başlangıç<input className="dms-input" type="date" required value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></label>
          <label>Bitiş<input className="dms-input" type="date" required value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} /></label>
          <label>Gerekçe<input className="dms-input" required minLength={3} maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="Yıllık izin…" /></label>
          <div className="dms-inline-actions"><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Vazgeç</button><button type="submit" className="primary-button">Vekalet ver</button></div>
        </form>
        : <button type="button" className="secondary-button" style={{ marginTop: 12 }} onClick={() => setOpen(true)}><Users size={16} />Yetkimi devret</button>)}
    </>}
  </article>;
}
