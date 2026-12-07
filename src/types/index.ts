export type Role = 'employee' | 'manager' | 'admin' | 'executive';
export type RoleSet = Partial<Record<Role, boolean>>;
export type WorkLocation = 'office' | 'home' | 'client_site';
export type AttendanceStatus =
  | 'not_started' | 'clocked_in' | 'present' | 'late'
  | 'incomplete' | 'absent' | 'on_leave' | 'holiday' | 'non_working';

export interface UserPublic {
  firstName: string; lastName: string; email: string;
  phone?: string; department: string; position: string;
}
export interface UserPrivate {
  joinDate: string; gender?: string; status: string; reportingManager?: string;
}
export interface Employee extends UserPublic {
  uid: string; roles: RoleSet; reportingManager?: string;
}

export interface ClientRef { clientId: string; projectRef?: string; siteLabel?: string; }
export interface AttendanceRecord {
  clockIn: string | null;
  clockOut: string | null;
  workLocation: WorkLocation;
  /** Present without a timed clock — a one-tap WFH confirmation or a client-site
   *  declaration. On office days attendance is timed (clockIn/clockOut); on WFH
   *  days and at client sites it is declared, so `declared` marks the day present. */
  declared?: boolean;
  clientRef?: ClientRef;
  note?: string;
  source: 'self' | 'correction' | 'import';
  locationInferred?: boolean;
  createdAt?: string;
}

export type LeaveStatus = 'pending' | 'manager_approved' | 'approved' | 'rejected' | 'cancelled';
export interface LeaveRequest {
  id: string; uid: string; type: string;
  startDate: string; endDate: string; days: number;
  reason?: string; status: LeaveStatus; createdAt: string;
  // Two-stage approval: line manager first, then admin (HR). Each stage stamped for the audit trail.
  managerApprovedBy?: string; managerApprovedAt?: string;
  approvedBy?: string; approvedAt?: string;       // final (HR)
  rejectedBy?: string; rejectedAt?: string;
}

export interface AttendanceSettings {
  workStart: string; workEnd: string; lateThreshold: string;
  onsiteDays: number[]; wfhDays: number[]; workingDays: number[]; timezone: string;
}

export interface Announcement { id: string; title: string; body: string; by: string; createdAt: string; }

/** A request to fix a day's recorded times. Approving it writes the record. */
export interface CorrectionRequest {
  id: string; uid: string;
  date: string;                 // the day being corrected (YYYY-MM-DD)
  clockIn?: string | null;      // requested correct time 'HH:MM'
  clockOut?: string | null;
  workLocation?: WorkLocation;  // location to record if the day had no record
  reason: string;
  status: LeaveStatus;          // reuses pending|approved|rejected|cancelled
  decidedBy?: string;
  createdAt: string;
}
