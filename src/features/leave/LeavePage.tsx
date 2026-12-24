import { Navigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { clocksIn } from '@/domain/permissions';
import { useStaff } from '@/services/hooks';
import { LeavePlanner } from './LeavePlanner';

export function LeavePage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  if (!user) return null;
  // Executives don't take leave here; what they approve is on Team.
  return clocksIn(user.roles) ? <LeavePlanner me={user} staff={staff} /> : <Navigate to="/attendance?view=approvals" replace />;
}
