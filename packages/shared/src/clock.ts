/**
 * `occurredAt` comes from the phone's clock, so the server never trusts it blindly.
 * Phones may be a little fast, so small skew is tolerated; beyond that the time is clamped to "now".
 * Old timestamps are legitimate (a phone can be offline for days), so they are accepted
 * but flagged for the treasurer once they arrive more than LATE_ENTRY_DAYS after they supposedly happened.
 */
export const MAX_FUTURE_SKEW_MS = 10 * 60_000;
export const LATE_ENTRY_DAYS = 3;
/** How far back the dashboard looks for late entries, by arrival time. */
export const LATE_ENTRY_LOOKBACK_DAYS = 30;

export interface EffectiveTime {
  at: Date;
  /** True when the device claimed a time in the future and it was replaced with `now`. */
  clamped: boolean;
}

export function effectiveOccurredAt(claimed: Date, now: Date): EffectiveTime {
  if (claimed.getTime() > now.getTime() + MAX_FUTURE_SKEW_MS) return { at: now, clamped: true };
  return { at: claimed, clamped: false };
}
