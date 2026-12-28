import { Injectable } from "@nestjs/common";

interface Window {
  count: number;
  resetAt: number;
}

/** Counts events per key in fixed windows. In memory: fine for one API instance (see docs/operations.md). */
class FixedWindowCounter {
  private readonly windows = new Map<string, Window>();

  constructor(
    readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 50_000,
  ) {}

  /** Milliseconds until the key may try again, or 0 when it is not blocked. */
  blockedFor(key: string, now: number): number {
    const w = this.windows.get(key);
    if (!w || w.resetAt <= now || w.count < this.limit) return 0;
    return w.resetAt - now;
  }

  hit(key: string, now: number): void {
    const w = this.windows.get(key);
    if (w && w.resetAt > now) {
      w.count++;
      return;
    }
    // Bounded memory: under a flood of distinct keys, forget the oldest one.
    if (this.windows.size >= this.maxKeys) this.windows.delete(this.windows.keys().next().value!);
    this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  reset(key: string): void {
    this.windows.delete(key);
  }
}

export interface LoginLimits {
  windowMs: number;
  /** Wrong passwords for one username from one IP. Stops guessing without locking out the real user elsewhere. */
  perUserAndIp: number;
  /** Wrong passwords for one username from anywhere. Stops a guesser who rotates IPs. */
  perUser: number;
  /** Wrong passwords from one IP across all usernames. Stops credential stuffing. */
  perIp: number;
}

export const DEFAULT_LOGIN_LIMITS: LoginLimits = {
  windowMs: 15 * 60_000,
  perUserAndIp: 5,
  perUser: 30,
  // Mobile carriers put many phones behind one IP (CGNAT), so this is deliberately generous.
  perIp: 100,
};

/**
 * Only failed logins count. A cashier who types the right password is never throttled by
 * other people's typos, and many users behind one carrier IP do not lock each other out.
 */
@Injectable()
export class LoginLimiter {
  private readonly pair: FixedWindowCounter;
  private readonly user: FixedWindowCounter;
  private readonly ip: FixedWindowCounter;

  constructor(limits: LoginLimits = DEFAULT_LOGIN_LIMITS) {
    this.pair = new FixedWindowCounter(limits.perUserAndIp, limits.windowMs);
    this.user = new FixedWindowCounter(limits.perUser, limits.windowMs);
    this.ip = new FixedWindowCounter(limits.perIp, limits.windowMs);
  }

  /** Milliseconds the caller must wait, or 0. Applies to usernames that do not exist too, so it leaks nothing. */
  retryAfterMs(username: string, ip: string, now = Date.now()): number {
    return Math.max(
      this.pair.blockedFor(`${username}|${ip}`, now),
      this.user.blockedFor(username, now),
      this.ip.blockedFor(ip, now),
    );
  }

  recordFailure(username: string, ip: string, now = Date.now()): void {
    this.pair.hit(`${username}|${ip}`, now);
    this.user.hit(username, now);
    this.ip.hit(ip, now);
  }

  /** A correct password clears only this user's counter for this IP, so it cannot be used to reset an attacker's budget elsewhere. */
  recordSuccess(username: string, ip: string): void {
    this.pair.reset(`${username}|${ip}`);
  }
}
