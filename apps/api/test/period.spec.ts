import { daysIn, reportPeriod } from "../src/reports/period";

describe("report period", () => {
  // 01:00 on 16 December in Jakarta, still the 15th in UTC.
  const now = new Date("2026-12-15T18:00:00Z");

  it("counts back from today in Jakarta and compares with the days just before", () => {
    const { period, previous } = reportPeriod({ days: 14 }, now);
    expect(period).toEqual({ from: "2026-12-03", to: "2026-12-16" });
    expect(previous).toEqual({ from: "2026-11-19", to: "2026-12-02" });
    expect([daysIn(period), daysIn(previous)]).toEqual([14, 14]);
  });

  it("compares a running month with the same dates, and a finished one with the whole month before", () => {
    expect(reportPeriod({ days: 14, month: "2026-12" }, now)).toEqual({ period: { from: "2026-12-01", to: "2026-12-16" }, previous: { from: "2026-11-01", to: "2026-11-16" } });
    expect(reportPeriod({ days: 14, month: "2026-01" }, now)).toEqual({ period: { from: "2026-01-01", to: "2026-01-31" }, previous: { from: "2025-12-01", to: "2025-12-31" } });
  });

  it("stops at the end of a shorter month before", () => {
    expect(reportPeriod({ days: 14, month: "2027-03" }, new Date("2027-03-30T05:00:00Z")).previous).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("has no days in a month that has not started", () => {
    expect(daysIn(reportPeriod({ days: 14, month: "2027-02" }, now).period)).toBe(0);
  });
});
