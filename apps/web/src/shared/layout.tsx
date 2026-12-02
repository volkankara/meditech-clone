import { useEffect, useId, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { z } from 'zod';
import {
  BookOpen,
  Archive,
  BriefcaseBusiness,
  CalendarClock,
  FileCheck2,
  Globe,
  PackageCheck,
  PenLine,
  ShieldCheck,
  UserRoundX,
  type LucideIcon,
  Building2,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  GitFork,
  Layers3,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  PanelLeft,
  UserRoundPlus,
  Users,
  X,
} from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { managesDocs, managesHr, roleNames, type Role } from '@portal/contracts';
import { request, useActor } from './api';
import { Avatar, Boundary, ErrorLine, Menu } from './ui';

type NavItem = { path: string; label: string; icon: LucideIcon; allow?: (role: Role) => boolean };
const groups: { name: string; items: NavItem[] }[] = [
  {
    name: 'Çalışma alanı',
    items: [
      { path: '/', label: 'Genel bakış', icon: LayoutDashboard },
      { path: '/onaylar', label: 'Onay merkezi', icon: ClipboardCheck },
    ],
  },
  {
    name: 'İnsan Kaynakları',
    items: [
      { path: '/kara-liste', label: 'Kara Liste', icon: UserRoundX, allow: managesHr },
      { path: '/gorevlendirmeler', label: 'Çalışan Görevlendirme', icon: BriefcaseBusiness },
      { path: '/personel', label: 'Çalışan Ara', icon: Users },
      { path: '/sgk-sorgula', label: 'SGK Sorgula', icon: ShieldCheck, allow: managesHr },
      { path: '/puantaj', label: 'Puantaj ve Tevzi', icon: CalendarClock },
      { path: '/izinler', label: 'İzin talepleri', icon: CalendarRange },
      { path: '/ise-giris', label: 'İşe giriş', icon: UserRoundPlus },
      { path: '/organizasyon', label: 'Organizasyon', icon: GitFork },
    ],
  },
  {
    name: 'Doküman Yönetimi',
    items: [
      { path: '/dokumanlar', label: 'Genel Dokümanlar', icon: BookOpen },
      { path: '/dokumanlar/cevrimici-arsiv', label: 'Çevrimiçi Belge Arşivi', icon: Globe },
      { path: '/dokumanlar/dijital-arsiv', label: 'Dijital Belge Arşivi', icon: Archive },
      { path: '/dokumanlar/e-imzali', label: 'E-imzalı Belgeler', icon: FileCheck2 },
      { path: '/dokumanlar/dijital-imza', label: 'Dijital İmza', icon: PenLine, allow: managesDocs },
      { path: '/dokumanlar/teslim-edilen', label: 'Teslim Edilen Belgeler', icon: PackageCheck },
    ],
  },
];
const navItems = groups.flatMap((g) => g.items).sort((a, b) => b.path.length - a.path.length);
function currentItem(pathname: string) {
  return (
    navItems.find((i) => i.path === pathname || (i.path !== '/' && pathname.startsWith(i.path + '/'))) ??
    groups[0]!.items[0]!
  );
}
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-symbol">
        <Layers3 size={25} strokeWidth={2.1} />
      </span>
      <div>
        <b>
          Buray<span>.</span>
        </b>
        <small>Kurumsal Portal</small>
      </div>
    </div>
  );
}
function Nav({ close }: { close?: () => void }) {
  const current = currentItem(useLocation().pathname),
    user = useActor(),
    prefix = useId();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  return (
    <>
      <Link to="/" onClick={close} aria-label="Buray Portal ana sayfa">
        <Brand />
      </Link>
      <nav aria-label="Ana menü">
        {groups.map((group, index) => (
          <div className="nav-group" key={group.name}>
            <button
              type="button"
              className="nav-group-toggle"
              aria-expanded={!collapsed.includes(group.name)}
              aria-controls={prefix + index}
              onClick={() =>
                setCollapsed((names) =>
                  names.includes(group.name)
                    ? names.filter((n) => n !== group.name)
                    : [...names, group.name],
                )
              }
            >
              {group.name}
              <ChevronDown size={15} />
            </button>
            <div id={prefix + index} hidden={collapsed.includes(group.name)}>
              {group.items
                .filter((item) => !item.allow || item.allow(user.role))
                .map((item) => (
                  <Link
                    key={item.path}
                    aria-current={current.path === item.path ? 'page' : undefined}
                    onClick={close}
                    to={item.path}
                    className={current.path === item.path ? 'nav-item selected' : 'nav-item'}
                  >
                    <item.icon size={18} />
                    {item.label}
                  </Link>
                ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="org-sign">
        <span>
          <Building2 size={20} />
        </span>
        <div>
          <strong>Buray Demiryolu</strong>
          <small>Kurum çalışma alanı</small>
        </div>
      </div>
    </>
  );
}
export function Layout() {
  const user = useActor(),
    location = useLocation(),
    [open, setOpen] = useState(false);
  const current = currentItem(location.pathname);
  const logout = useMutation({
    mutationFn: () => request('/auth/logout', z.null(), { method: 'POST', body: '{}' }),
    onSuccess: () => window.location.replace('/'),
  });
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        İçeriğe geç
      </a>
      <aside className="sidebar">
        <Nav />
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="crumb">
            <button className="icon-btn mobile-nav" aria-label="Menüyü aç" onClick={() => setOpen(true)}>
              <MenuIcon size={22} />
            </button>
            <PanelLeft size={18} className="desktop-sigil" />
            <span className="crumb-root">Çalışma alanı</span>
            <ChevronRight size={14} />
            <Link to={current.path}>{current.label}</Link>
          </div>
          <div className="top-right">
            <span className="today">
              <CalendarDays size={16} />
              {new Intl.DateTimeFormat('tr-TR', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'Europe/Istanbul',
              }).format(new Date())}
            </span>
            <Menu
              trigger={
                <button className="account" aria-label="Hesap menüsü">
                  <Avatar name={user.name} small />
                  <span>
                    <b>{user.name}</b>
                    <small>{roleNames[user.role]}</small>
                  </span>
                  <ChevronDown size={14} />
                </button>
              }
              items={[{ name: 'Oturumu kapat', icon: LogOut, action: () => logout.mutate() }]}
            />
          </div>
        </header>
        <ErrorLine error={logout.error} />
        <main id="main" className="content" tabIndex={-1}>
          <Boundary key={location.pathname}>
            <Outlet />
          </Boundary>
        </main>
      </div>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="modal-overlay" />
          <Dialog.Content className="nav-drawer" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">Gezinme menüsü</Dialog.Title>
            <Dialog.Close asChild>
              <button className="drawer-close" aria-label="Menüyü kapat">
                <X size={20} />
              </button>
            </Dialog.Close>
            <Nav close={() => setOpen(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
