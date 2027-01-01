export type Role = 'employee' | 'manager' | 'admin' | 'executive' | 'hr';
export type RoleSet = Partial<Record<Role, boolean>>;
/** Temporary role cover: roleGrants/$uid/<role>/until (ms epoch). Counts while until > now. */
export type RoleGrants = Partial<Record<Role, { until: number }>>;
export type WorkLocation = 'office' | 'home' | 'client_site';
export type AttendanceStatus =
  | 'not_started' | 'clocked_in' | 'present' | 'late'
  | 'incomplete' | 'absent' | 'on_leave' | 'holiday' | 'non_working';

export interface UserPublic {
  firstName: string; lastName: string; email: string;
  phone?: string; department: string; position: string;
  /** Used to offer the right leave types (maternity/paternity). */
  gender?: 'male' | 'female';
}
export interface UserPrivate {
  joinDate: string; gender?: string; status: string; reportingManager?: string;
}
export interface Employee extends UserPublic {
  uid: string; roles: RoleSet; reportingManager?: string;
  /** Soft-deleted: hidden from active lists, blocked from using the app, data preserved. */
  archived?: boolean;
  /** When they were archived (ms). Missing for people archived before this was kept. */
  archivedAt?: number;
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
  /** Who stamped the time: the server clock, or a trusted offline device stamp. */
  stampedBy?: 'server' | 'device';
  /** Set when an offline stamp could not be trusted, or was trusted but reached the server late; HR can look at it. */
  review?: { reason: 'offline_unverified' | 'offline_late'; at: number };
  /** What the server knew about an offline clock-in or clock-out: when it was tapped, when it arrived, and the phone's last sync. */
  offlineIn?: OfflineEvidence;
  offlineOut?: OfflineEvidence;
  deviceId?: string;
}

/** ms epoch. `tapAt` is the phone's time corrected by its last sync when that could be trusted, else the phone's own claim. */
export interface OfflineEvidence { tapAt: number; arrivedAt: number; lastSyncAt?: number; trusted: boolean }

/** HR's watchlist thresholds. Missing values use WATCH_DEFAULTS in domain/watchlist. */
export interface WatchlistSettings { lateSyncMin?: number; sameDeviceMin?: number; lateWeekdays?: number; longDayHours?: number; longDays?: number }

export type LeaveStatus = 'pending' | 'manager_approved' | 'approved' | 'rejected' | 'cancelled';
export interface LeaveRequest {
  id: string; uid: string; type: string;
  startDate: string; endDate: string; days: number;
  reason?: string; status: LeaveStatus; createdAt: string;
  /** Single-stage types (e.g. sick) are fully approved by a manager OR an admin in one step. */
  singleStage?: boolean;
  // Two-stage approval: line manager first, then admin (HR). Each stage stamped for the audit trail.
  managerApprovedBy?: string; managerApprovedAt?: string;
  approvedBy?: string; approvedAt?: string;       // final (HR)
  rejectedBy?: string; rejectedAt?: string;
  /** The colleague covering while they are away; they get the handover note (handovers/{cover}/{id}). */
  cover?: string;
}

export interface Holiday { date: string; name: string }

/** The working week from a date on. Earlier days keep the rules they had. */
export interface WeekVersion {
  from: string;
  workStart: string; workEnd: string; lateThreshold: string;
  onsiteDays: number[]; wfhDays: number[]; workingDays: number[];
}
export interface AttendanceSettings {
  workStart: string; workEnd: string; lateThreshold: string;
  onsiteDays: number[]; wfhDays: number[]; workingDays: number[]; timezone: string;
  /** Public holidays — non-working days that don't count as absent or consume leave. */
  holidays?: Holiday[];
  /** Later changes to the week, oldest first. The fields above are the rules before the first one: read them with `rulesOn`. */
  versions?: WeekVersion[];
  /** Late days a month that don't end someone's on-time run. Default 2. */
  graceDays?: number;
  /** Share of a team that should be available each day, in percent. Below it the day is flagged. Default 75. */
  minAvailablePct?: number;
  /** Optional geofence for office clock-in. When enabled, office clock-in is only allowed on site. */
  geofence?: { enabled: boolean; lat: number; lng: number; radiusM: number; label?: string };
  watchlist?: WatchlistSettings;
}

/** `createdAt` is the day; `at` (ms) is missing on notices from before it was kept. */
export interface Announcement { id: string; title: string; body: string; by: string; createdAt: string; at?: number; }

/** Where a colleague is today. The place only: never times, lateness or a client's name. Written by the server. */
export type Whereabout = 'office' | 'home' | 'client';
/** runningLate/{date}/{uid}: told before getting in. It informs; the late rule does not change. */
export interface RunningLate { at: number; eta?: string; note?: string }

/** rollCallLive: all that everyone may see of an open roll call. */
export interface RollCallLive { id: string; startedAt: number; byName: string; drill?: boolean }
/** One person in a roll call. `in`: clocked in at the office when it started. `out`: not in the building. */
export interface RollCallPerson { in?: boolean; status?: 'safe' | 'out'; at?: number; by?: string }
/** rollCalls/{id}: the full list, for HR, admin and executives. */
export interface RollCall { startedAt: number; byName: string; drill?: boolean; endedAt?: number; endedBy?: string; askedAt?: number; people?: Record<string, RollCallPerson> }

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
  /** Server-only: approved but the record update has not finished yet (retry approve to finish). */
  applying?: boolean;
  /** Why HR said no, if they gave a reason. */
  note?: string;
}

export type EarlyOutStatus = 'pending' | 'approved' | 'rejected';
/** A request to clock out before close of work (5pm). Must be approved before the
 *  clock-out is allowed. One per person per day: earlyOut/{uid}/{date}. */
export interface EarlyOut {
  uid: string; date: string;
  status: EarlyOutStatus; reason: string; requestedAt: string;
  decidedBy?: string; decidedByName?: string; decidedAt?: string;
  /** Why it was declined, if a reason was given. */
  note?: string;
}

// ---------- Appraisals (quarterly performance review) ----------

/** What is fixed when HR starts a quarter: appraisalCycles/{cycleId}, written only by the server. */
export interface AppraisalCycle {
  name: string; period: string;
  /** Due date of each stage. The reply and the talk run on working days from when they open. */
  due: { employee: string; pm: string; manager: string; hr: string };
  /** HR's formula as it was when the quarter started (or when applied once); null = provisional. */
  formula: { weights: { section: 'kpi' | 'qual'; rater: 'staff' | 'pm' | 'manager'; pct: number }[] } | null;
  startedAt?: string; startedBy?: string;
  formulaAppliedAt?: string; formulaAppliedBy?: string;
}

/** Who still has the form. employee → pm → manager → acknowledge (→ talk → reply) → hr → complete. */
export type AppraisalStage = 'employee' | 'pm' | 'manager' | 'acknowledge' | 'talk' | 'reply' | 'hr' | 'complete';

/** The employee's answer to the result. `none` = no answer in time (moved on automatically). */
export interface AppraisalResponse { answer: 'agree' | 'discuss' | 'disagree' | 'none'; items?: string[]; note?: string; at: string; auto?: boolean }
/** What the line manager recorded after the talk, or that it didn't happen. */
export interface AppraisalTalk { outcome?: 'changed' | 'kept'; reason?: string; changes?: { ref: string; from: number | null; to: number }[]; missed?: boolean; at: string }
export interface AppraisalReply { answer: 'agree' | 'disagree' | 'none'; note?: string; at: string; auto?: boolean }
export interface AppraisalEvent {
  kind: 'sendBack' | 'extend' | 'auto' | 'formula'; from: AppraisalStage; to: AppraisalStage; by: string; at: string; note?: string;
  /** What a send-back cleared, kept for the record. */
  cleared?: { response?: AppraisalResponse; reply?: AppraisalReply };
}

/** A Section-2 key-result row, scored 0–5 by staff, project manager and line manager. */
export interface KpiRow { kra: string; kpi: string; target: string; staff?: number; pm?: number; manager?: number; }
/** A Section-3 qualitative item, scored 0–5 by staff and line manager. */
export interface QualItem { item: string; staff?: number; manager?: number; }
export interface QualSection { key: string; title: string; items: QualItem[]; }

export interface Appraisal {
  id: string;            // = cycle id, e.g. "2026-Q4"
  uid: string;           // employee
  cycleName: string;     // e.g. "Q4 2026"
  period: string;        // e.g. "July to November 2026"
  stage: AppraisalStage;
  // participants
  pmUid?: string;
  lineManagerUid?: string;
  hrUid?: string;
  // personal (prefilled from profile where known)
  position?: string; qualification?: string; yearsInPosition?: string;
  // scored content
  kpis: KpiRow[];
  qualitative: QualSection[];
  // line-manager narrative
  strengths?: string[]; improvements?: string[];
  employeeComment?: string;
  lineManagerRecommendation?: string;
  hrSignOff?: string;
  /** Next quarter's key results, drafted by the line manager; they pre-fill the next quarter. */
  nextGoals?: { kra: string; kpi: string; target: string }[];
  // phase 5: the employee's answer, the talk, and what happened on the way
  response?: AppraisalResponse; talk?: AppraisalTalk; reply?: AppraisalReply;
  history?: AppraisalEvent[];
  /** When the current stage opened, and its deadline for the reply, talk and second reply. */
  stageAt?: string; dueBy?: string; extended?: boolean;
  /** At sign-off: what the scores worked out to, and HR's reasons where needed. */
  calculated?: { percent: number; provisional: boolean };
  overrideReason?: string; disagreeReason?: string;
  // outcome
  finalScore?: number; finalGrade?: string;
  createdAt: string;
  submittedEmployeeAt?: string; submittedPmAt?: string; submittedManagerAt?: string; completedAt?: string;
}

// ---------- People: the review's additions (25 Dec 2026) ----------

/** handovers/{coverUid}/{leaveId}: what the person covering needs to know. Written by the server. */
export interface Handover { from: string; fromName: string; startDate: string; endDate: string; note: string; at: number }
/** certs/{uid}/{id}: a certificate someone holds, e.g. SAP S/4HANA Plant Maintenance. */
export interface Certificate { name: string; issuer?: string; expires?: string; addedAt: number }
/** wins/{uid}/{id}: a one-line note of something that went well, for the quarter's appraisal. Private to them. */
export interface Win { text: string; date: string; at: number }
/** thanks/{toUid}/{id}: a thank-you from a colleague. `shown` = they chose to show it in their appraisal. */
export interface Thanks { from: string; fromName: string; text: string; at: number; shown?: boolean }
/** celebrate/{uid}: only for people who opted in. Birthday as MM-DD (no year); the day they joined ACED. */
export interface Celebrate { birthday?: string; joined?: string }
/** policies/{id}: a policy everyone is asked to read and accept (acks in policyAcks/{id}/{uid}). */
export interface Policy { title: string; body: string; postedAt: number; postedBy: string }
/** onboarding/{uid}: a new starter's first-week steps, ticked by HR. */
export interface Onboarding { startedAt: number; done?: Record<string, number> }
