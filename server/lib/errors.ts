export type ErrorCode =
  | 'unauthenticated' | 'forbidden' | 'bad_request' | 'not_found' | 'conflict'
  | 'not_working_day' | 'outside_geofence' | 'location_required'
  | 'already_clocked_in' | 'not_clocked_in' | 'already_clocked_out' | 'early_out_needed'
  | 'stage_mismatch' | 'field_not_allowed' | 'invite_invalid' | 'invite_expired'
  | 'rate_limited' | 'team_needs_manager' | 'already_invited' | 'already_member';

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401, forbidden: 403, not_found: 404, rate_limited: 429,
  conflict: 409, team_needs_manager: 409, already_invited: 409, already_member: 409, already_clocked_in: 409, already_clocked_out: 409,
  bad_request: 400, not_working_day: 400, outside_geofence: 400, location_required: 400,
  not_clocked_in: 400, early_out_needed: 400, stage_mismatch: 400,
  field_not_allowed: 400, invite_invalid: 400, invite_expired: 400,
};

export class ApiError extends Error {
  constructor(public code: ErrorCode, public status: number = STATUS[code]) {
    super(code);
    this.name = 'ApiError';
  }
}
