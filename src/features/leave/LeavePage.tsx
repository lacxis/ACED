import { useAuth } from '@/context/AuthContext';
import { clocksIn, managesPeople } from '@/domain/permissions';
import { useStaff } from '@/services/hooks';
import { LeavePlanner } from './LeavePlanner';
import { ApprovalQueue, TeamLeaveCalendar } from './LeaveApprovals';

export function LeavePage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  if (!user) return null;
  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  const own = clocksIn(user.roles);
  return (
    <>
      {own ? <LeavePlanner me={user} staff={staff} /> : <h1 style={{ fontSize: '1.4rem' }}>Leave</h1>}
      {manages && <ApprovalQueue me={user} staff={staff} />}
      {manages && <TeamLeaveCalendar me={user} staff={staff} />}
    </>
  );
}
