import { QuickAdd } from './quick-add';
import { workplaceContext, type Organization } from '../modules/operations/context';
import { useEffect, useId, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { z } from 'zod';
import {
  BookOpen,
  type LucideIcon,
  Factory,
  FolderOpen,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  CalendarClock,
  BadgeCheck,
  Layers3,
  LayoutDashboard,
  Grid3X3,
  LogOut,
  Menu as MenuIcon,
  Settings,
  HardHat,
  Users,
  X,
} from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { managesDocs, managesHr, organizationContext, roleNames, type Role } from '@portal/contracts';
import { orgKey, request, useActor, useRead } from './api';
import { Avatar, Boundary, ErrorLine, Menu, Result } from './ui';

type NavItem = {
  path: string;
  label: string;
  icon?: LucideIcon;
  footer?: boolean;
  allow?: (role: Role) => boolean;
};
const groups: { name: string; icon: LucideIcon; items: NavItem[] }[] = [
  {
    name: 'Çalışma Alanım',
    icon: LayoutDashboard,
    items: [
      { path: '/', label: 'Ana sayfa', icon: LayoutDashboard },
      { path: '/personel', label: 'Çalışanlar', icon: Users },
      { path: '/izinler', label: 'İzinler', icon: CalendarClock },
      { path: '/onaylar', label: 'Onay merkezi', footer: true, icon: ClipboardCheck },
      {
        path: '/isyerleri',
        label: 'İşyeri yönetimi',
        footer: true,
        icon: Factory,
        allow: (role) => role === 'admin',
      },
    ],
  },
  { name: 'İSG', icon: HardHat, items: [{ path: '/isg', label: 'Ramak kala bildirimleri' }] },
  { name: 'Kalite', icon: BadgeCheck, items: [{ path: '/kalite', label: 'Düzeltici faaliyetler' }] },
  {
    name: 'İnsan Kaynakları',
    icon: Users,
    items: [
      { path: '/gorevlendirmeler', label: 'Çalışan Görevlendirme' },
      { path: '/puantaj', label: 'Puantaj ve Tevzi' },
      { path: '/ise-giris', label: 'İşe giriş' },
      { path: '/organizasyon', label: 'Organizasyon' },
      { path: '/sgk-sorgula', label: 'SGK kontrol kayıtları', allow: managesHr },
      { path: '/kara-liste', label: 'Kara Liste', allow: managesHr },
    ],
  },
  {
    name: 'Dokümanlar',
    icon: BookOpen,
    items: [
      { path: '/dokumanlar', label: 'Genel Dokümanlar' },
      { path: '/filehub', label: 'FileHub · Doküman ve kalite merkezi' },
      { path: '/dokumanlar/cevrimici-arsiv', label: 'Çevrimiçi Belge Arşivi' },
      { path: '/dokumanlar/dijital-arsiv', label: 'Dijital Belge Arşivi' },
      { path: '/dokumanlar/e-imzali', label: 'E-imzalı Belgeler' },
      { path: '/dokumanlar/dijital-imza', label: 'Dijital İmza', allow: managesDocs },
      { path: '/dokumanlar/teslim-edilen', label: 'Teslim Edilen Belgeler' },
    ],
  },
  {name:'Sistem Tanımları',icon:Settings,items:[{path:'/sistem-tanimlari/is-akislari',label:'İş Akışları'}]},
];
const navItems = groups.flatMap((g) => g.items).sort((a, b) => b.path.length - a.path.length);
function currentItem(pathname: string) {
  return (
    navItems.find((i) => i.path === pathname || (i.path !== '/' && pathname.startsWith(i.path + '/'))) ??
    groups[0]!.items[0]!
  );
}
export function Brand({ subtitle = 'Kurumsal Portal' }: { subtitle?: string }) {
  return (
    <div className="brand">
      <span className="brand-symbol">
        <Layers3 size={25} strokeWidth={2.1} />
      </span>
      <div>
        <b>
          Buray<span>.</span>
        </b>
        <small>{subtitle}</small>
      </div>
    </div>
  );
}
function Nav({
  current,
  signOut,
  close,
}: {
  current: NavItem;
  signOut: () => void;
  close?: () => void;
}) {
  const user = useActor(),
    role = user.role;
  const prefix = useId();
  const go = useNavigate();
  const activeGroup = groups.find((group) => group.items.includes(current));
  const [expanded, setExpanded] = useState(activeGroup?.name);
  const flowAccess=useRead('/system/flows/capability',z.object({design:z.boolean()}),role!=='admin');
  const visible = (item: NavItem) => item.path==='/sistem-tanimlari/is-akislari' ? role==='admin'||flowAccess.data?.design===true : !item.allow || item.allow(role);
  function pageLink(item: NavItem) {
    const Icon = item.icon;
    return (
      <Link
        key={item.path}
        to={item.path}
        onClick={close}
        className="rail-page"
        aria-current={current === item ? 'page' : undefined}
      >
        {Icon && <Icon size={18} aria-hidden="true" />}
        {item.label}
      </Link>
    );
  }
  return (
    <>
      <Link to="/" onClick={close} className="rail-brand" aria-label="Buray Portal ana sayfa">
        <Brand />
      </Link>
      <nav className="rail-navigation" aria-label="Ana menü">
        <QuickAdd close={close} />
        <div className="rail-shortcuts">
          {groups[0]!.items
            .filter((item) => !item.footer)
            .filter(visible)
            .map(pageLink)}
        </div>
        <div className="rail-modules">
          {groups.slice(1).map((group, index) => {
            const items = group.items.filter(visible);
            if (!items.length) return null;
            const isOpen = expanded === group.name;
            return (
              <div key={group.name}>
                <button
                  type="button"
                  className="rail-toggle"
                  aria-controls={prefix + index}
                  aria-expanded={isOpen}
                  data-current={activeGroup === group || undefined}
                  onClick={() => setExpanded(isOpen ? undefined : group.name)}
                >
                  <group.icon size={18} aria-hidden="true" />
                  <span>{group.name}</span>
                  <ChevronRight size={15} className="rail-arrow" aria-hidden="true" />
                </button>
                <div className="rail-children" id={prefix + index} hidden={!isOpen}>
                  {items.map(pageLink)}
                </div>
              </div>
            );
          })}
        </div>
      </nav>
      <div className="rail-footer">
        {groups[0]!.items
          .filter((item) => item.footer)
          .filter(visible)
          .map(pageLink)}
        <Menu
          trigger={
            <button className="rail-account" aria-label="Hesap menüsü">
              <Avatar name={user.name} small />
              <span>
                <b>{user.name}</b>
                <small>{roleNames[user.role]}</small>
              </span>
              <ChevronDown size={14} />
            </button>
          }
          items={[
            ...(user.employeeId
              ? [
                  {
                    name: 'Personel kartım',
                    icon: Users,
                    action: () => {
                      close?.();
                      go('/personel/' + user.employeeId);
                    },
                  },
                ]
              : []),
            { name: 'Oturumu kapat', icon: LogOut, action: signOut },
          ]}
        />
      </div>
    </>
  );
}
export function Layout() {
  const context = useRead('/organization/context', organizationContext);
  return <Result query={context}>{(data) => <PortalLayout data={data} />}</Result>;
}
function PortalLayout({ data }: { data: Organization }) {
  const user = useActor(),
    location = useLocation(),
    [open, setOpen] = useState(false);
  const current = currentItem(location.pathname);
  const navigate = useNavigate();
  const group = groups.find((g) => g.items.includes(current)) ?? groups[0]!;
  const storageKey = 'portal.site.' + user.id + '.' + user.organizationId;
  const [selected, setSelected] = useState(
    () => Number(sessionStorage.getItem(storageKey)) || data.sites[0]?.id,
  );
  const site = data.sites.find((s) => s.id === selected) ?? data.sites[0] ?? null;
  const showWorkplace =
    site && (group.name === 'İSG' || group.name === 'Kalite' || current.path === '/isyerleri');
  const logout = useMutation({
    mutationFn: () => request('/auth/logout', z.null(), { method: 'POST', body: '{}' }),
    onSuccess: () => {
      sessionStorage.removeItem(orgKey);
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith('portal.draft.')) sessionStorage.removeItem(key);
      window.location.replace('/');
    },
  });
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        İçeriğe geç
      </a>
      <aside className="sidebar portal-rail">
        <Nav key={current.path} current={current} signOut={() => logout.mutate()} />
      </aside>
      <div className="workspace">
        <header className="topbar workspace-header">
          <div className="crumb">
            <button
              className="icon-btn mobile-nav"
              aria-label="Menüyü aç"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen(true)}
            >
              <MenuIcon size={21} />
            </button>
            {location.pathname === '/' ? (
              <div className="home-greeting">
                <small>Merhaba {user.name.split(' ')[0]}!</small>
                <span>
                  Bugün{' '}
                  <b>
                    {new Intl.DateTimeFormat('tr-TR', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                      weekday: 'long',
                      timeZone: 'Europe/Istanbul',
                    }).format(new Date())}
                  </b>
                </span>
              </div>
            ) : (
              <>
                <span className="crumb-root">{group.name}</span>
                <ChevronRight size={14} aria-hidden="true" />
                <span className="page-crumb">{current.label}</span>
              </>
            )}
          </div>
          <div className="top-right">
            <Menu
              trigger={
                <button className="app-launcher" aria-label="Uygulamalar">
                  <Grid3X3 size={20} />
                </button>
              }
              items={[
                { name: 'İnsan Kaynakları', icon: Users, action: () => navigate('/personel') },
                { name: 'İş Sağlığı ve Güvenliği', icon: HardHat, action: () => navigate('/isg') },
                { name: 'Kalite', icon: BadgeCheck, action: () => navigate('/kalite') },
                { name: 'Doküman Yönetimi', icon: BookOpen, action: () => navigate('/dokumanlar') },
                { name: 'FileHub', icon: FolderOpen, action: () => navigate('/filehub') },
              ]}
            />
          </div>
        </header>
        <ErrorLine error={logout.error} />
        <main id="main" className="content" tabIndex={-1}>
          {(data.organizations.length > 1 || showWorkplace) && (
            <div className="location-controls">
              {data.organizations.length > 1 && (
                <label>
                  Kurum
                  <select
                    aria-label="Kurum"
                    value={data.organization.id}
                    onChange={(e) => {
                      sessionStorage.setItem(orgKey, e.target.value);
                      window.location.assign('/');
                    }}
                  >
                    {data.organizations.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {showWorkplace && site && (
                <label>
                  İşyeri
                  <select
                    aria-label="İşyeri"
                    value={site.id}
                    onChange={(e) => {
                      sessionStorage.setItem(storageKey, e.target.value);
                      setSelected(Number(e.target.value));
                      if (location.pathname.startsWith('/isg/')) navigate('/isg');
                      if (location.pathname.startsWith('/kalite/')) navigate('/kalite');
                    }}
                  >
                    {data.sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          <Boundary key={location.pathname}>
            <workplaceContext.Provider value={site}>
              <div key={site?.id}>
                <Outlet />
              </div>
            </workplaceContext.Provider>
          </Boundary>
        </main>
      </div>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="modal-overlay" />
          <Dialog.Content className="nav-drawer portal-rail" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">Gezinme menüsü</Dialog.Title>
            <Dialog.Close asChild>
              <button className="drawer-close" aria-label="Menüyü kapat">
                <X size={20} />
              </button>
            </Dialog.Close>
            <Nav current={current} signOut={() => logout.mutate()} close={() => setOpen(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
