import { useSearchParams } from 'react-router-dom';
import type { Employee } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { canConfigure, myReports, seesCompanyWide } from '@/domain/permissions';
import { useStaff } from '@/services/hooks';
import { LoadingState, Tabs } from '@/ui/components';
import { Access } from './Access';
import { Activity } from './Activity';
import { People } from './People';
import { SettingsTab } from './SettingsTab';
import { Policies } from './Policies';
import './AdminPage.css';

const TABS = [{ id: 'people', label: 'People' }, { id: 'access', label: 'Access' }, { id: 'policies', label: 'Policies' }, { id: 'settings', label: 'Settings' }, { id: 'activity', label: 'Activity' }];

/** Admins run people, access, settings and the log from here. Everyone else with a team or a company view gets the list only. */
export function AdminPage() {
  const { user } = useAuth();
  const { staff, loading } = useStaff();
  const [params, setParams] = useSearchParams();
  if (!user) return null;
  if (loading) return <LoadingState label="Loading people…" />;
  if (!canConfigure(user.roles)) return <Directory staff={(seesCompanyWide(user.roles) ? staff : myReports(user.uid, staff)).filter((s) => !s.archived)} all={staff} />;
  const tab = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'people';
  return (
    <div className="adm ui-new">
      <div className="adm__tabs"><Tabs tabs={TABS} value={tab} onChange={(id) => setParams(id === 'people' ? {} : { tab: id }, { replace: true })} /></div>
      <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'people' ? <People me={user} staff={staff} /> : tab === 'access' ? <Access me={user} staff={staff} /> : tab === 'policies' ? <Policies staff={staff} /> : tab === 'settings' ? <SettingsTab /> : <Activity staff={staff} />}
      </div>
    </div>
  );
}

function Directory({ staff, all }: { staff: Employee[]; all: Employee[] }) {
  return (
    <div className="adm ui-new">
      <header className="adm__top"><div><h1>People</h1><p>{staff.length} {staff.length === 1 ? 'person' : 'people'}</p></div></header>
      {!staff.length && <p>Nobody reports to you yet.</p>}
      <ul className="adm__rows">
        {staff.map((p) => {
          const boss = all.find((s) => s.uid === p.reportingManager);
          return <li key={p.uid} className="adm__row"><span><b>{p.firstName} {p.lastName}</b><small>{p.position || p.department}</small></span><span><small>{p.email}</small></span><span><small>{boss ? `Reports to ${boss.firstName} ${boss.lastName}` : ''}</small></span></li>;
        })}
      </ul>
    </div>
  );
}
