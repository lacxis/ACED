import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { Avatar } from '@/components/ui';
import { IconGrid, IconClock, IconLeaf, IconUsers, IconBell, IconCog, IconChart, IconAward, IconSun, IconMoon } from '@/lib/icons';
import { clocksIn, managesPeople, seesCompanyWide, roleLabel, canConfigure, myReports } from '@/domain/permissions';
import { useStaff, useApprovalCount } from '@/services/hooks';

interface Item { to: string; icon: typeof IconGrid; label: string; short: string; }

/** Nav is built from the person's combined capabilities, not a single role. */
function navFor(roles: Parameters<typeof clocksIn>[0], manages: boolean): Item[] {
  const items: Item[] = [{ to: '/', icon: IconGrid, label: 'Dashboard', short: 'Home' }];
  // Attendance: a label that fits — your own clock-in, and/or a register you oversee
  if (clocksIn(roles) || manages) {
    items.push({ to: '/attendance', icon: IconClock, label: manages ? 'Attendance' : 'My Attendance', short: 'Clock' });
  }
  if (manages || seesCompanyWide(roles)) {
    items.push({ to: '/directory', icon: IconUsers, label: 'Directory', short: 'People' });
  }
  items.push({ to: '/leave', icon: IconLeaf, label: 'Leave', short: 'Leave' });
  items.push({ to: '/appraisals', icon: IconAward, label: 'Appraisals', short: 'Appraise' });
  if (manages || seesCompanyWide(roles)) items.push({ to: '/reports', icon: IconChart, label: 'Reports', short: 'Reports' });
  items.push({ to: '/notifications', icon: IconBell, label: 'Notifications', short: 'Alerts' });
  if (canConfigure(roles)) items.push({ to: '/settings', icon: IconCog, label: 'Settings', short: 'Settings' });
  return items;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const { staff } = useStaff();
  const [menu, setMenu] = useState(false);
  const themeLabel = theme === 'dark' ? 'Light mode' : 'Dark mode';
  const ThemeIcon = theme === 'dark' ? IconSun : IconMoon;
  if (!user) return null;
  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  const items = navFor(user.roles, manages);
  const companyWide = seesCompanyWide(user.roles);
  const isAdmin = canConfigure(user.roles);
  const canApprove = manages || isAdmin;
  const reportUids = canApprove && !companyWide ? myReports(user.uid, staff).map((s) => s.uid) : [];
  const attention = useApprovalCount(canApprove && companyWide, reportUids, isAdmin);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">ACED <small>Attendance</small></div>
        {items.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.to === '/'}
            className={({ isActive }) => 'nav-item' + (isActive ? ' active' : '')}>
            <it.icon size={20} /><span>{it.label}</span>
          </NavLink>
        ))}
        <button onClick={toggle} className="theme-toggle" title={themeLabel}>
          <ThemeIcon size={17} /><span>{themeLabel}</span>
        </button>
        <div className="user">
          <Avatar name={`${user.firstName} ${user.lastName}`} size={28} />
          <div style={{ fontSize: '.78rem', fontWeight: 700, lineHeight: 1.2 }}>
            {user.firstName}
            <small style={{ display: 'block', fontWeight: 500, color: 'var(--ink-3)', fontSize: '.66rem' }}>{roleLabel(user.roles)}</small>
          </div>
          <button onClick={signOut} title="Sign out" style={{ marginLeft: 'auto', background: 'none', border: 0, color: 'var(--ink-3)', fontSize: '1rem', cursor: 'pointer' }}>⎋</button>
        </div>
      </aside>

      <div className="mobile-top">
        <span className="m-logo">ACED</span>
        <div className="m-title">Attendance<small>{roleLabel(user.roles)} · {user.department}</small></div>
        <NavLink to="/notifications" className="m-bell" title="Notifications">
          <IconBell size={20} />
          {attention > 0 && <span className="m-badge">{attention}</span>}
        </NavLink>
        <button className="m-account" onClick={() => setMenu((v) => !v)} aria-label="Account">
          <Avatar name={`${user.firstName} ${user.lastName}`} size={32} />
        </button>
        {menu && (
          <>
            <div className="m-menu-scrim" onClick={() => setMenu(false)} />
            <div className="m-menu">
              <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', padding: '.2rem .2rem .6rem' }}>
                <Avatar name={`${user.firstName} ${user.lastName}`} size={38} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '.86rem' }}>{user.firstName} {user.lastName}</div>
                  <div className="muted" style={{ fontSize: '.72rem' }}>{roleLabel(user.roles)}</div>
                </div>
              </div>
              {isAdmin && (
                <NavLink to="/settings" onClick={() => setMenu(false)} className="m-menu-link">
                  <IconCog size={17} /><span>Settings</span>
                </NavLink>
              )}
              <button onClick={toggle} className="m-menu-link" style={{ border: 0, cursor: 'pointer', textAlign: 'left' }}>
                <ThemeIcon size={17} /><span>{themeLabel}</span>
              </button>
              <button onClick={() => { setMenu(false); signOut(); }} className="m-signout">Sign out</button>
            </div>
          </>
        )}
      </div>

      <main className="main"><div className="main-inner">{children}</div></main>

      <nav className="bottom-nav">
        {items.filter((it) => it.to !== '/notifications' && it.to !== '/settings').map((it) => (
          <NavLink key={it.to} to={it.to} end={it.to === '/'}
            className={({ isActive }) => (isActive ? 'active' : '')}>
            <it.icon size={21} /><span>{it.short}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
