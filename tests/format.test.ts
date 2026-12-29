import { describe, expect, it } from "vitest";
import type { LimitWindow } from "../contract.js";
import { ahead, clock, windowView } from "../src/format.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 0, 5, 12);

const limit = (over: Partial<LimitWindow>): LimitWindow => ({
  id: "primary",
  kind: "five-hour",
  label: "Five-hour limit",
  model: null,
  usedPercent: 0,
  resetsAt: null,
  ...over,
});
describe("clock", () => {
  it.each([
    [0, "0:00"],
    [7_999, "0:07"],
    [59 * MIN + 59_000, "59:59"],
    [HOUR + 2 * MIN + 3_000, "1:02:03"],
    [-5_000, "0:00"],
  ])("shows %d ms as %s", (ms, text) => expect(clock(ms)).toBe(text));
});

describe("ahead", () => {
  it.each([
    [1, "1 min"],
    [12 * MIN, "12 min"],
    [59 * MIN + 1, "1 h 0 min"],
    [3 * HOUR + 5 * MIN, "3 h 5 min"],
    [9 * HOUR + 59 * MIN, "9 h 59 min"],
    [23 * HOUR + 48 * MIN, "23 h"],
    [4 * DAY + 2 * HOUR + 30 * MIN, "4 d 2 h"],
  ])("shows %d ms as %s", (ms, text) => expect(ahead(ms)).toBe(text));
});

describe("windowView", () => {
  it("names the time until the reset", () => {
    expect(
      windowView(limit({ usedPercent: 28.4, resetsAt: NOW + 35 * MIN }), NOW),
    ).toEqual({
      id: "primary",
      name: "5 hours",
      percent: 28,
      level: "low",
      reset: "resets in 35 min",
    });
  });

  it("counts a window as empty once its reset has passed", () => {
    expect(
      windowView(limit({ usedPercent: 90, resetsAt: NOW - 1 }), NOW),
    ).toMatchObject({ percent: 0, level: "low", reset: "just reset" });
  });

  it("tells a window that has not begun from one whose reset is not known", () => {
    expect(windowView(limit({ usedPercent: 0 }), NOW).reset).toBe("not started");
    expect(windowView(limit({ usedPercent: 40 }), NOW).reset).toBe("reset unknown");
  });

  it("says 100 % only when nothing is left", () => {
    expect(windowView(limit({ usedPercent: 99.7 }), NOW).percent).toBe(99);
    expect(windowView(limit({ usedPercent: 104 }), NOW).percent).toBe(100);
  });

  it.each([
    [64, "low"],
    [65, "mid"],
    [84, "mid"],
    [85, "high"],
  ])("colours %d %% as %s", (usedPercent, level) =>
    expect(windowView(limit({ usedPercent }), NOW).level).toBe(level),
  );

  it("keeps a model's window apart from the one for all models", () => {
    // A machine's own sign-in has ids like this one, a pool's has others.
    const week = limit({ kind: "weekly", id: "1:Weekly limit", label: "Weekly limit" });
    const opus = limit({ kind: "weekly", id: "weekly:opus", label: "Weekly · opus", model: "opus" });
    expect(windowView(week, NOW).name).toBe("Week");
    expect(windowView(opus, NOW).name).toBe("Weekly · opus");
  });
});
