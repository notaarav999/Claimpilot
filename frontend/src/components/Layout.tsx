import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isStaff, useAuth } from '../api/auth';
import type { Role } from '../api/types';
import { initials } from '../format';
import { CommandPalette, type Command } from './CommandPalette';
import { Icon, type IconName } from './icons';
import { Logo } from './Logo';

export const ROLE_LABEL: Record<Role, string> = { CUSTOMER: 'Customer', AGENT: 'Agent', ASSESSOR: 'Claims officer', MANAGER: 'Administrator' };

const SEGMENT_LABEL: Record<string, string> = {
  policies: 'Policies', quotes: 'Quotes', claims: 'Claims', new: 'New', officer: 'Claims queue', analytics: 'Analytics',
  admin: 'Administration', documents: 'Documents', notifications: 'Notifications', settings: 'Settings',
};

/** Breadcrumb trail from the URL: known segments get names, ids become "Details". */
export function crumbsFor(pathname: string): { label: string; to: string }[] {
  const parts = pathname.split('/').filter(Boolean);
  const out = [{ label: 'Dashboard', to: '/' }];
  let acc = '';
  for (const p of parts) {
    acc += `/${p}`;
    out.push({ label: SEGMENT_LABEL[p] ?? 'Details', to: acc });
  }
  return out;
}

function NavItem({ to, icon, label, end }: { to: string; icon: IconName; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} title={label} className={({ isActive }) => (isActive ? 'active' : undefined)}>
      <Icon name={icon} />
      <span className="nav-text">{label}</span>
    </NavLink>
  );
}

export function Layout() {
  const { me, signOut } = useAuth();
  const staff = isStaff(me);
  const nav = useNavigate();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('claimpilot.sidebar') === 'collapsed');
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  const [palette, setPalette] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setOpen(false); setMenu(false); }, [loc.pathname]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMenu(false); setOpen(false); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); }
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, []);

  const toggle = () => setCollapsed((c) => { localStorage.setItem('claimpilot.sidebar', c ? 'expanded' : 'collapsed'); return !c; });

  // The search box is a shortcut to the real list filters: a policy number goes to policies, anything else to claims.
  const search = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    nav(`${/^pol/i.test(v) ? '/policies' : '/claims'}?number=${encodeURIComponent(v)}`);
    setQ('');
  };

  const commands: Command[] = [
    { id: 'dash', label: 'Dashboard', icon: 'dashboard', to: '/', group: 'Go to' },
    { id: 'pol', label: 'Policies', icon: 'shield', to: '/policies', group: 'Go to' },
    { id: 'quo', label: 'Quotes', icon: 'quote', to: '/quotes', group: 'Go to' },
    { id: 'clm', label: 'Claims', icon: 'claim', to: '/claims', group: 'Go to' },
    { id: 'doc', label: 'Documents', icon: 'folder', to: '/documents', group: 'Go to' },
    { id: 'not', label: 'Notifications', icon: 'bell', to: '/notifications', group: 'Go to' },
    { id: 'set', label: 'Settings', icon: 'settings', to: '/settings', group: 'Go to' },
    ...(staff ? [
      { id: 'que', label: 'Claims queue', icon: 'inbox', to: '/officer', group: 'Operations' } as Command,
      { id: 'ana', label: 'Analytics', icon: 'chart', to: '/analytics', group: 'Operations' } as Command,
    ] : []),
    ...(me?.role === 'MANAGER' ? [{ id: 'adm', label: 'Administration', icon: 'users', to: '/admin', group: 'Operations' } as Command] : []),
    { id: 'new-claim', label: 'Report a claim', icon: 'plus', to: '/claims/new', group: 'Actions' },
    { id: 'new-quote', label: 'Get a new quote', icon: 'plus', to: '/quotes/new', group: 'Actions' },
  ];

  // Cards light up under the pointer: one delegated listener sets --mx/--my on whichever card is hovered.
  const light = (e: React.PointerEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.metric, .policy-card');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  };

  const crumbs = crumbsFor(loc.pathname);
  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}${open ? ' open' : ''}`}>
      <aside className="sidebar" aria-label="Sidebar">
        <div className="brand"><Logo /></div>
        <nav aria-label="Main">
          <NavItem to="/" end icon="dashboard" label="Dashboard" />
          <NavItem to="/policies" icon="shield" label="Policies" />
          <NavItem to="/quotes" icon="quote" label="Quotes" />
          <NavItem to="/claims" end icon="claim" label="Claims" />
          <NavItem to="/claims/new" icon="plus" label="Report a claim" />
          <div className="nav-label">Workspace</div>
          <NavItem to="/documents" icon="folder" label="Documents" />
          <NavItem to="/notifications" icon="bell" label="Notifications" />
          {staff && <div className="nav-label">Operations</div>}
          {staff && <NavItem to="/officer" icon="inbox" label="Claims queue" />}
          {staff && <NavItem to="/analytics" icon="chart" label="Analytics" />}
          {me?.role === 'MANAGER' && <NavItem to="/admin" icon="users" label="Administration" />}
          <div className="nav-label">Account</div>
          <NavItem to="/settings" icon="settings" label="Settings" />
        </nav>
        <div className="sidebar-foot">
          <div className="side-user">
            <span className="avatar" aria-hidden="true">{initials(me?.subject)}</span>
            <span className="who"><strong>{me?.subject}</strong><span>{me ? ROLE_LABEL[me.role] : ''}</span></span>
          </div>
          <button className="secondary sm collapse-btn" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
            <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={16} />{!collapsed && 'Collapse'}
          </button>
        </div>
      </aside>
      <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />

      <div className="main-col" onPointerMove={light}>
        <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Open navigation" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" /></button>
          <nav className="crumbs" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              i === crumbs.length - 1
                ? <span key={c.to} aria-current="page">{c.label}</span>
                : <span key={c.to} className="row" style={{ gap: '.4rem' }}><Link to={c.to}>{c.label}</Link><Icon name="chevronRight" size={12} /></span>
            ))}
          </nav>
          <div className="grow" />
          <form className="search" role="search" onSubmit={search}>
            <Icon name="search" size={16} />
            <input aria-label="Search policies and claims" placeholder="Search POL-… or CL-…" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="kbd" role="button" tabIndex={-1} aria-hidden="true" onClick={() => setPalette(true)}>Ctrl K</span>
          </form>
          <span className="role-pill">{me ? ROLE_LABEL[me.role] : ""}</span>
          <Link to="/notifications" className="icon-btn" aria-label="Notifications"><Icon name="bell" /></Link>
          <div className="profile" ref={menuRef}>
            <button className="profile-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <span className="avatar" aria-hidden="true">{initials(me?.subject)}</span>
              <span className="profile-meta"><strong>{me?.subject}</strong><span>{me ? ROLE_LABEL[me.role] : ''}</span></span>
              <Icon name="chevronDown" size={14} />
            </button>
            {menu && (
              <div className="popover" role="menu">
                <div className="who"><strong>{me?.subject}</strong><div className="small muted">{me ? ROLE_LABEL[me.role] : ''}</div></div>
                <Link to="/settings" role="menuitem"><Icon name="settings" size={16} />Settings</Link>
                <button role="menuitem" onClick={signOut}><Icon name="logout" size={16} />Sign out</button>
              </div>
            )}
          </div>
        </header>
        <main id="content" className="page" key={loc.pathname}>
          <Outlet />
        </main>
      </div>
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
    </div>
  );
}
