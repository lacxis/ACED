import { describe, expect, it } from 'vitest';
import { navFor, phoneNav } from './AppShell';

const names = (l: { label: string }[]) => l.map((i) => i.label);
describe('the menu', () => {
  it('HR: Team is a tab on the phone, and the sidebar parts their own things from the company’s', () => {
    const items = navFor({ employee: true, hr: true }, true);
    expect(names(phoneNav(items).tabs)).toEqual(['Today', 'Overview', 'Team', 'Leave']);
    expect(names(phoneNav(items).rest)).toEqual(['My month', 'Profile', 'Appraisals', 'Reports', 'People']);
    expect(names(items.filter((i) => i.part === 'you'))).toEqual(['Today', 'Leave', 'My month', 'Profile', 'Notifications']);
    expect(names(items.filter((i) => i.part === 'company'))).toEqual(['Overview', 'Team', 'Appraisals', 'Reports', 'People', 'Arrivals board']);
  });
  it('staff and line managers keep the tabs they know; executives get the company’s', () => {
    expect(names(phoneNav(navFor({ employee: true }, false)).tabs)).toEqual(['Today', 'Leave', 'My month', 'Appraisals']);
    expect(names(phoneNav(navFor({ employee: true, manager: true }, true)).tabs)).toEqual(['Today', 'Leave', 'My month', 'Team']);
    const exec = navFor({ executive: true }, true);
    expect(names(phoneNav(exec).tabs)).toEqual(['Overview', 'Team', 'Appraisals', 'Reports']);
    expect(exec.filter((i) => i.to === '/')).toHaveLength(1);
  });
});
