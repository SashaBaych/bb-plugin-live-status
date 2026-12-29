import { describe, expect, it } from "vitest";
import type { Activity, Agent, Lead } from "../contract.js";
import {
  agentView,
  chatState,
  isAtWork,
  leadView,
  roster,
} from "../src/view.js";

const NOW = 1_000_000;
const SEC = 1000;

const tool = (since: number): Activity => ({
  kind: "tool",
  label: "Reading file",
  detail: "a.ts",
  since,
});
const lead = (over: Partial<Lead> = {}): Lead => ({
  startedAt: NOW - 75 * SEC,
  endedAt: null,
  outcome: null,
  activity: tool(NOW - 2 * SEC),
  ...over,
});
const agent = (over: Partial<Agent> = {}): Agent => ({
  id: "a",
  kind: "subagent",
  title: "Audit",
  type: null,
  parentTitle: null,
  startedAt: NOW - 60 * SEC,
  endedAt: null,
  outcome: null,
  activity: tool(NOW - SEC),
  report: null,
  ...over,
});
const busy = chatState("active", false, 0);
const idle = chatState("idle", false, 0);

describe("isAtWork", () => {
  it.each([
    ["active", false, 0, true],
    ["starting", false, 0, true],
    ["stopping", false, 0, true],
    ["idle", false, 0, false],
    ["idle", true, 0, true],
    ["idle", false, 1, true],
    ["error", false, 0, false],
    ["some-new-status", false, 0, false],
  ])("%s, asking %s, %d in the background: %s", (status, asks, count, expected) => {
    expect(isAtWork(chatState(status, asks, count))).toBe(expected);
  });
});

describe("leadView", () => {
  it("shows what a busy chat is at, and for how long", () => {
    expect(leadView(lead(), busy, 0, NOW)).toEqual({
      mood: "working",
      label: "Reading file",
      detail: "a.ts",
      clock: "1:15",
    });
  });

  it("has a coffee once a tool runs for twenty seconds", () => {
    const after = (ms: number) =>
      leadView(lead({ activity: tool(NOW - ms) }), busy, 0, NOW).mood;
    expect(after(19.9 * SEC)).toBe("working");
    expect(after(20 * SEC)).toBe("coffee");
  });

  it("asks before all else", () => {
    expect(leadView(lead(), chatState("active", true, 2), 2, NOW)).toMatchObject({
      mood: "asking",
      label: "Needs your answer",
    });
  });

  it("claims no more than that a chat works before its data is there", () => {
    expect(leadView(null, busy, 0, NOW)).toEqual({
      mood: "thinking",
      label: "Working",
      detail: null,
      clock: null,
    });
  });

  it("waits for agents that outlive its turn", () => {
    const done = lead({ endedAt: NOW, outcome: "done", activity: null });
    expect(leadView(done, chatState("idle", false, 1), 1, NOW).label).toBe(
      "Waiting for 1 agent",
    );
    // A workflow counts as one with bb; its workers are known here.
    expect(leadView(done, chatState("idle", false, 1), 4, NOW).label).toBe(
      "Waiting for 4 agents",
    );
  });

  it("does not pretend to know what goes on on a machine out of reach", () => {
    const gone = chatState("active", false, 0, "waiting-for-host");
    const view = { mood: "asleep", label: "Machine disconnected", detail: null, clock: null };
    expect(leadView(lead(), gone, 1, NOW)).toEqual(view);
    expect(agentView(agent(), gone, NOW)).toEqual(view);
    expect(isAtWork(gone)).toBe(true);
    // Nor does it call its agents stopped.
    expect(roster([agent()], [], gone, NOW).present).toHaveLength(1);
  });

  it("rests, and tells how the last turn went", () => {
    const over = { endedAt: NOW - 10 * SEC, activity: null };
    expect(leadView(lead({ ...over, outcome: "done" }), idle, 0, NOW)).toEqual({
      mood: "asleep",
      label: "Ready",
      detail: "last turn took 1:05",
      clock: null,
    });
    expect(leadView(lead({ ...over, outcome: "stopped" }), idle, 0, NOW).label).toBe(
      "Stopped",
    );
    expect(leadView(lead({ ...over, outcome: "failed" }), idle, 0, NOW).mood).toBe(
      "failed",
    );
    expect(
      leadView(lead({ ...over, outcome: "done" }), chatState("error", false, 0), 0, NOW)
        .mood,
    ).toBe("failed");
  });
});

describe("agentView", () => {
  it("counts while it runs and stops when it ends", () => {
    expect(agentView(agent(), busy, NOW).clock).toBe("1:00");
    expect(
      agentView(
        agent({
          endedAt: NOW - 30 * SEC,
          outcome: "done",
          activity: null,
          report: "All fine",
        }),
        busy,
        NOW,
      ),
    ).toEqual({ mood: "done", label: "Done", detail: "All fine", clock: "0:30" });
  });
});

describe("roster", () => {
  const ended = (id: string, ago: number) =>
    agent({ id, endedAt: NOW - ago, outcome: "done", activity: null });

  it("lets a finished agent celebrate for eight seconds", () => {
    const { present, finished } = roster(
      [agent({ id: "runs" })],
      [ended("new", 7.9 * SEC), ended("old", 8 * SEC)],
      busy,
      NOW,
    );
    expect(present.map(({ id }) => id)).toEqual(["runs", "new"]);
    expect(finished.map(({ id }) => id)).toEqual(["old"]);
  });

  it("does not show an agent at work in a chat where nothing runs", () => {
    const { present, finished } = roster([agent({ id: "lost" })], [], idle, NOW);
    expect(present).toEqual([]);
    expect(finished).toMatchObject([
      { id: "lost", outcome: "stopped", endedAt: NOW - SEC, activity: null },
    ]);
  });

  it("keeps it while the chat has something in the background", () => {
    const { present } = roster([agent()], [], chatState("idle", false, 1), NOW);
    expect(present).toHaveLength(1);
  });
});
