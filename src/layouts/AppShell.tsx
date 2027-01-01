import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { Logo } from '@/components/ui';
import { IconGrid, IconClock, IconLeaf, IconUsers, IconBell, IconCog, IconChart, IconAward, IconSun, IconMoon, IconInbox, IconMore, IconUser, IconTv } from '@/lib/icons';
import { clocksIn, managesPeople, seesCompanyWide, roleLabel, canConfigure, isHR } from '@/domain/permissions';
import { useStaff } from '@/services/hooks';
import { useApprovals } from '@/features/team/useApprovals';
import type { Employee } from '@/types';
import { Button, Sheet, useCommandShortcut } from '@/ui/components';
import { Commands, usesCommands } from '@/features/commands/Commands';
import { RollCallBanner } from '@/features/rollcall/RollCallBanner';
import './AppShell.css';

interface Item { to: string; icon: typeof IconGrid; label: string; part: 'you' | 'company' }

/** Nav is built from the person's combined capabilities, not a single role. Their own things first, then the company's. */
export function navFor(roles: Parameters<typeof clocksIn>[0], manages: boolean): Item[] {
  const own = clocksIn(roles); const wide = seesCompanyWide(roles);
  const you: Omit<Item, 'part'>[] = []; const company: Omit<Item, 'part'>[] = [];
  if (own) you.push({ to: '/', icon: IconClock, label: 'Today' }, { to: '/leave', icon: IconLeaf, label: 'Leave' }, { to: '/month', icon: IconAward, label: 'My month' });
  if (wide) company.push({ to: own ? '/overview' : '/', icon: IconGrid, label: 'Overview' });
  if (manages) company.push({ to: '/attendance', icon: IconUsers, label: 'Team' });
  (wide ? company : you).push({ to: '/appraisals', icon: IconInbox, label: 'Appraisals' });
  if (manages || wide) company.push({ to: '/reports', icon: IconChart, label: 'Reports' }, canConfigure(roles) ? { to: '/directory', icon: IconCog, label: 'Admin' } : { to: '/directory', icon: IconUsers, label: 'People' });
  // The arrivals board, for a screen in reception: people who see everyone's day.
  if (wide) company.push({ to: '/board', icon: IconTv, label: 'Arrivals board' });
  you.push({ to: '/profile', icon: IconUser, label: 'Profile' }, { to: '/notifications', icon: IconBell, label: 'Notifications' });
  return [...you.map((i): Item => ({ ...i, part: 'you' })), ...company.map((i): Item => ({ ...i, part: 'company' }))];
}

/** The phone's four tabs, the most used first. The bell is at the top of every screen and the board is for a big one, so neither is repeated under More. */
export function phoneNav(items: Item[]): { tabs: Item[]; rest: Item[] } {
  const wide = items.some((i) => i.label === 'Overview');
  const first = wide ? ['Today', 'Overview', 'Team', 'Leave', 'Appraisals', 'Reports'] : ['Today', 'Leave', 'My month', 'Team', 'Appraisals', 'Profile'];
  const tabs = first.flatMap((l) => items.filter((i) => i.label === l)).slice(0, 4);
  return { tabs, rest: items.filter((i) => !tabs.includes(i) && i.to !== '/notifications' && i.to !== '/board') };
}

/** Set or clear the number on the installed app's icon. Quietly does nothing where it isn't supported. */
export async function appBadge(n: number, nav: Partial<Pick<Navigator, 'setAppBadge' | 'clearAppBadge'>> = navigator): Promise<void> {
  try { if (n > 0) await nav.setAppBadge?.(n); else await nav.clearAppBadge?.(); } catch { /* not allowed here */ }
}

const initials = (a: string, b: string) => `${a[0] ?? ''}${b[0] ?? ''}`.toUpperCase();

export function AppShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user ? <Shell user={user}>{children}</Shell> : null;
}

function Shell({ user, children }: { user: Employee; children: ReactNode }) {
  const { signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const { staff } = useStaff();
  const { pathname } = useLocation();
  const [more, setMore] = useState(false);
  const cmds = usesCommands(user);
  const [cmd, setCmd] = useState(false);
  useCommandShortcut(useCallback(() => { if (cmds) setCmd(true); }, [cmds]));
  const { items: approvals } = useApprovals(user, staff);
  const themeLabel = theme === 'dark' ? 'Light look' : 'Dark look';
  const ThemeIcon = theme === 'dark' ? IconSun : IconMoon;
  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  const items = navFor(user.roles, manages);
  const waiting = approvals.length;
  // The number on the app icon, where the phone supports it: what is waiting for this person.
  useEffect(() => { void appBadge(waiting); }, [waiting]);
  const badge = isHR(user.roles) ? '/overview' : '/attendance';
  const count = (to: string) => (to === badge && waiting > 0 ? <span className="shell-n">{waiting}<span className="shell-sr"> waiting for you</span></span> : null);
  const { tabs, rest } = phoneNav(items);
  const parts = [items.filter((i) => i.part === 'you'), items.filter((i) => i.part === 'company')].filter((l) => l.length);
  const grouped = seesCompanyWide(user.roles) && parts.length > 1;
  const inRest = rest.some((it) => pathname.startsWith(it.to));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Logo height={30} />
        <nav aria-label="Main">
          {parts.map((list) => (
            <div key={list[0].part} className="shell-part" role={grouped ? 'group' : undefined} aria-label={grouped ? (list[0].part === 'you' ? 'You' : 'Company') : undefined}>
              {grouped && <p aria-hidden="true">{list[0].part === 'you' ? 'You' : 'Company'}</p>}
              {list.map((it) => <NavLink key={it.to} to={it.to} end={it.to === '/'} className="nav-item"><it.icon size={20} /><span>{it.label}</span>{count(it.to)}</NavLink>)}
            </div>
          ))}
        </nav>
        {cmds && <button type="button" className="nav-item shell-cmd" aria-haspopup="dialog" onClick={() => setCmd(true)}><span>Commands</span><kbd>Ctrl K</kbd></button>}
        <div className="sidebar__foot">
          <button type="button" onClick={toggle} className="nav-item"><ThemeIcon size={19} /><span>{themeLabel}</span></button>
          <div className="shell-me"><span className="shell-av" aria-hidden="true">{initials(user.firstName, user.lastName)}</span><div><b>{user.firstName} {user.lastName}</b><small>{roleLabel(user.roles)}</small></div></div>
          <button type="button" onClick={signOut} className="nav-item">Sign out</button>
        </div>
      </aside>

      <header className="mobile-top">
        <Logo height={22} pad={5} />
        <NavLink to="/notifications" className="shell-icon" aria-label="Notifications"><IconBell size={21} /></NavLink>
      </header>

      <main className="main"><div className="main-inner"><RollCallBanner me={user} />{children}</div></main>

      <nav className="bottom-nav" aria-label="Main">
        {tabs.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.to === '/'}><it.icon size={22} /><span>{it.label}</span>{count(it.to)}</NavLink>
        ))}
        <button type="button" className={inRest ? 'active' : ''} aria-haspopup="dialog" onClick={() => setMore(true)}><IconMore size={22} /><span>More</span></button>
      </nav>

      {cmd && <Commands me={user} staff={staff} onClose={() => setCmd(false)} />}
      <div className="ui-new">
        <Sheet open={more} onClose={() => setMore(false)} title={`${user.firstName} ${user.lastName}`}>
          <p className="shell-role">{roleLabel(user.roles)}</p>
          <nav aria-label="More" className="shell-more">
            {rest.map((it) => (
              <NavLink key={it.to} to={it.to} className="nav-item" onClick={() => setMore(false)}><it.icon size={20} /><span>{it.label}</span>{count(it.to)}</NavLink>
            ))}
            {cmds && <button type="button" className="nav-item" onClick={() => { setMore(false); setCmd(true); }}><IconGrid size={20} /><span>Commands</span></button>}
            <button type="button" onClick={toggle} className="nav-item"><ThemeIcon size={20} /><span>{themeLabel}</span></button>
          </nav>
          <Button variant="ghost" onClick={() => { setMore(false); void signOut(); }}>Sign out</Button>
        </Sheet>
      </div>
    </div>
  );
}
