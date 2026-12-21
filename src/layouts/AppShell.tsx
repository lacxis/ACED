import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { Logo } from '@/components/ui';
import { IconGrid, IconClock, IconLeaf, IconUsers, IconBell, IconCog, IconChart, IconAward, IconSun, IconMoon, IconInbox } from '@/lib/icons';
import { clocksIn, managesPeople, seesCompanyWide, roleLabel, canConfigure, canDecideCorrections, myReports } from '@/domain/permissions';
import { useStaff, useApprovalCount } from '@/services/hooks';
import { Button, Sheet } from '@/ui/components';
import './AppShell.css';

interface Item { to: string; icon: typeof IconGrid; label: string }

/** Nav is built from the person's combined capabilities, not a single role. The first four are the phone's tabs. */
export function navFor(roles: Parameters<typeof clocksIn>[0], manages: boolean): Item[] {
  const own = clocksIn(roles);
  const items: Item[] = [{ to: '/', icon: own ? IconClock : IconGrid, label: own ? 'Today' : 'Overview' }];
  items.push({ to: '/leave', icon: IconLeaf, label: 'Leave' });
  if (own) items.push({ to: '/month', icon: IconAward, label: 'My month' });
  if (manages) items.push({ to: '/attendance', icon: IconUsers, label: 'Team' });
  items.push({ to: '/appraisals', icon: IconInbox, label: 'Appraisals' });
  if (manages || seesCompanyWide(roles)) {
    items.push({ to: '/reports', icon: IconChart, label: 'Reports' }, { to: '/directory', icon: IconUsers, label: 'People' });
  }
  items.push({ to: '/notifications', icon: IconBell, label: 'Notifications' });
  if (canConfigure(roles)) items.push({ to: '/settings', icon: IconCog, label: 'Settings' });
  return items;
}

const initials = (a: string, b: string) => `${a[0] ?? ''}${b[0] ?? ''}`.toUpperCase();
const TABS = 4;

export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const { staff } = useStaff();
  const { pathname } = useLocation();
  const [more, setMore] = useState(false);
  if (!user) return null;
  const themeLabel = theme === 'dark' ? 'Light look' : 'Dark look';
  const ThemeIcon = theme === 'dark' ? IconSun : IconMoon;
  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  const items = navFor(user.roles, manages);
  const companyWide = seesCompanyWide(user.roles);
  const decidesCorrections = canDecideCorrections(user.roles);
  const canApprove = manages || canConfigure(user.roles) || decidesCorrections;
  const reportUids = canApprove && !companyWide ? myReports(user.uid, staff).map((s) => s.uid) : [];
  const attention = useApprovalCount(canApprove && companyWide, reportUids, decidesCorrections);
  const count = (to: string) => (to === '/notifications' && attention > 0 ? <span className="shell-n">{attention}<span className="shell-sr"> waiting</span></span> : null);
  const tabs = items.slice(0, TABS);
  const rest = items.slice(TABS);
  const inRest = rest.some((it) => pathname.startsWith(it.to));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Logo height={30} />
        <nav aria-label="Main">
          {items.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.to === '/'} className="nav-item"><it.icon size={20} /><span>{it.label}</span>{count(it.to)}</NavLink>
          ))}
        </nav>
        <div className="sidebar__foot">
          <button type="button" onClick={toggle} className="nav-item"><ThemeIcon size={19} /><span>{themeLabel}</span></button>
          <div className="shell-me"><span className="shell-av" aria-hidden="true">{initials(user.firstName, user.lastName)}</span><div><b>{user.firstName} {user.lastName}</b><small>{roleLabel(user.roles)}</small></div></div>
          <button type="button" onClick={signOut} className="nav-item">Sign out</button>
        </div>
      </aside>

      <header className="mobile-top">
        <Logo height={22} pad={5} />
        <NavLink to="/notifications" className="shell-icon" aria-label={attention ? `Notifications, ${attention} waiting` : 'Notifications'}>
          <IconBell size={21} />{attention > 0 && <span className="shell-n" aria-hidden="true">{attention}</span>}
        </NavLink>
      </header>

      <main className="main"><div className="main-inner">{children}</div></main>

      <nav className="bottom-nav" aria-label="Main">
        {tabs.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.to === '/'}><it.icon size={22} /><span>{it.label}</span></NavLink>
        ))}
        <button type="button" className={inRest ? 'active' : ''} aria-haspopup="dialog" onClick={() => setMore(true)}><IconGrid size={22} /><span>More</span></button>
      </nav>

      <div className="ui-new">
        <Sheet open={more} onClose={() => setMore(false)} title={`${user.firstName} ${user.lastName}`}>
          <p className="shell-role">{roleLabel(user.roles)}</p>
          <nav aria-label="More" className="shell-more">
            {rest.map((it) => (
              <NavLink key={it.to} to={it.to} className="nav-item" onClick={() => setMore(false)}><it.icon size={20} /><span>{it.label}</span>{count(it.to)}</NavLink>
            ))}
            <button type="button" onClick={toggle} className="nav-item"><ThemeIcon size={20} /><span>{themeLabel}</span></button>
          </nav>
          <Button variant="ghost" onClick={() => { setMore(false); void signOut(); }}>Sign out</Button>
        </Sheet>
      </div>
    </div>
  );
}
