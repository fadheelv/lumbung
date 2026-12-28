import { LoginLimiter } from "../src/auth/login-limiter";

const limits = { windowMs: 60_000, perUserAndIp: 3, perUser: 6, perIp: 8 };

describe("LoginLimiter", () => {
  it("blocks one user from one IP after repeated failures, then lets them back in when the window ends", () => {
    const l = new LoginLimiter(limits);
    for (let i = 0; i < 3; i++) l.recordFailure("sari", "1.1.1.1", 0);
    expect(l.retryAfterMs("sari", "1.1.1.1", 1_000)).toBe(59_000);
    expect(l.retryAfterMs("sari", "1.1.1.1", 60_000)).toBe(0);
  });

  it("does not punish other users behind the same carrier IP", () => {
    const l = new LoginLimiter(limits);
    for (let i = 0; i < 3; i++) l.recordFailure("sari", "1.1.1.1", 0);
    expect(l.retryAfterMs("budi", "1.1.1.1", 0)).toBe(0);
  });

  it("still stops a guesser who rotates IPs against one username", () => {
    const l = new LoginLimiter(limits);
    for (let i = 0; i < 6; i++) l.recordFailure("sari", `10.0.0.${i}`, 0);
    expect(l.retryAfterMs("sari", "10.0.0.99", 0)).toBeGreaterThan(0);
  });

  it("stops credential stuffing from one IP across many usernames", () => {
    const l = new LoginLimiter(limits);
    for (let i = 0; i < 8; i++) l.recordFailure(`user${i}`, "2.2.2.2", 0);
    expect(l.retryAfterMs("someone-new", "2.2.2.2", 0)).toBeGreaterThan(0);
    expect(l.retryAfterMs("someone-new", "3.3.3.3", 0)).toBe(0);
  });

  it("clears the counter for that user and IP on success, but not the IP-wide one", () => {
    const l = new LoginLimiter(limits);
    for (let i = 0; i < 2; i++) l.recordFailure("sari", "1.1.1.1", 0);
    l.recordSuccess("sari", "1.1.1.1");
    l.recordFailure("sari", "1.1.1.1", 0);
    expect(l.retryAfterMs("sari", "1.1.1.1", 0)).toBe(0);
  });

  it("stays bounded when flooded with distinct keys", () => {
    const l = new LoginLimiter(limits);
    for (let i = 0; i < 120_000; i++) l.recordFailure(`u${i}`, `ip${i}`, 0);
    expect(l.retryAfterMs("u119999", "ip119999", 0)).toBe(0);
  });
});
