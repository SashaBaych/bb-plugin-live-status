import { describe, expect, it } from "vitest";
import type { Activity, Agent, Lead, Step } from "../contract.js";
import {
  agentView,
  chatState,
  isAtWork,
  leadView,
  planView,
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
  plan: null,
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

describe("planView", () => {
  const step = (title: string, state: Step["state"], over: Partial<Step> = {}): Step => ({
    title,
    state,
    startedAt: null,
    endedAt: null,
    agents: null,
    ...over,
  });
  const view = (steps: Step[], isRunning = true, isEarlier = false) =>
    planView({ steps, isEarlier }, isRunning, NOW);

  it("tells how each step is and how long it took or takes", () => {
    const { done, rows } = view([
      step("Read", "done", { startedAt: NOW - 90 * SEC, endedAt: NOW - 60 * SEC }),
      step("Look", "done", { endedAt: NOW - 60 * SEC }),
      step("Write", "active", { startedAt: NOW - 60 * SEC }),
      step("Test", "next"),
      step("Lint", "failed", { startedAt: NOW - 9 * SEC, endedAt: NOW - 5 * SEC }),
      step("Ship", "dropped"),
    ]);
    expect(done).toBe(2);
    expect(rows.map(({ title, label, clock }) => [title, label, clock])).toEqual([
      ["Read", "Done", "0:30"],
      ["Look", "Done", null],
      ["Write", "Under way", "1:00"],
      ["Test", "Still to come", null],
      ["Lint", "Failed", "0:04"],
      ["Ship", "Left out", null],
    ]);
  });

  it("counts a phase's agents, where there are several", () => {
    const crew = (done: number, total: number) => ({ agents: { done, total } });
    const { rows } = view([
      step("Scan", "done", crew(1, 1)),
      step("Review", "done", crew(3, 3)),
      step("Check", "active", crew(1, 4)),
      step("Fix", "active", crew(0, 1)),
      step("Report", "next", crew(0, 0)),
    ]);
    expect(rows.map(({ note }) => note)).toEqual([
      null,
      "3 agents",
      "1 of 4 agents done",
      null,
      null,
    ]);
    // Out of reach, a phase half done is still half done.
    const lost = planView({ steps: [step("Check", "active", { startedAt: 1, ...crew(3, 14) })], isEarlier: false }, true, null);
    expect(lost.rows).toMatchObject([
      { label: "Under way", note: "3 of 14 agents done", clock: null },
    ]);
  });

  it("does not say that a step goes on when nobody is at it", () => {
    const steps = [step("Write", "active", { startedAt: NOW - 60 * SEC })];
    const open = { label: "Still to come", clock: null };
    expect(view(steps, false).rows).toMatchObject([open]);
    expect(view(steps, true, true).rows).toMatchObject([open]);
  });

  const many = (...states: Step["state"][]) =>
    states.map((state, i) => step(String(i + 1), state));
  const folded = (steps: Step[], isRunning?: boolean) =>
    view(steps, isRunning).folded.map(({ title }) => title).join(" ");

  it("folds a long list around the step under way", () => {
    const six = many("done", "done", "done", "done", "active", "next");
    expect(folded(six)).toBe("1 2 3 4 5 6");
    const nine = (at: number) =>
      many(...Array.from({ length: 9 }, (_, i) => (i < at ? "done" : i === at ? "active" : "next")));
    expect(folded(nine(0))).toBe("1 2 3 4 5 6");
    expect(folded(nine(2))).toBe("2 3 4 5 6 7");
    expect(folded(nine(8))).toBe("4 5 6 7 8 9");
    expect(folded(nine(9))).toBe("4 5 6 7 8 9");
    // Nor does one left open early on push it out of sight.
    const late = many("next", "done", "done", "done", "done", "done", "active", "next", "next");
    expect(folded(late)).toBe("4 5 6 7 8 9");
  });

  it("knows when nothing is left to do", () => {
    expect(view(many("done", "failed", "dropped")).isOver).toBe(true);
    expect(view(many("done", "next")).isOver).toBe(false);
    expect(view(many("done", "active")).isOver).toBe(false);
  });
});
