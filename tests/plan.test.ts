import { describe, expect, it } from "vitest";
import type { Plan } from "../contract.js";
import type { ThreadEvent } from "../src/activity.js";
import { Crew } from "../src/crew.js";
import { at, delegation, planSteps, recorder, task } from "./events.js";

function crewOf(events: readonly ThreadEvent[]) {
  const crew = new Crew();
  for (const event of events) crew.apply(event);
  return crew;
}
const chatOf = (events: readonly ThreadEvent[]) => crewOf(events).chat();

const MARK = { done: "✓", active: "●", next: "○", failed: "✗", dropped: "–" };
/** A plan as a person would jot it down: "✓ Read the code". */
const jot = (plan: Plan | null | undefined) =>
  plan && plan.steps.map(({ state, title }) => `${MARK[state]} ${title}`);

describe("the steps that the chat's agent sets itself", () => {
  it("are none until it tells some", () => {
    const log = recorder();
    log.turnAsked(at(0));
    expect(chatOf(log.events).plan).toBeNull();
    expect(crewOf(log.events).glance().progress).toBeNull();
  });

  it("are shown as last told, with how many are done", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["● Read", "○ Write", "○ Test"]), at(1));
    log.completed(planSteps("p2", ["✓ Read", "● Write", "○ Test", "○ Tidy up"]), at(2));
    expect(jot(chatOf(log.events).plan)).toEqual([
      "✓ Read",
      "● Write",
      "○ Test",
      "○ Tidy up",
    ]);
    expect(crewOf(log.events).glance().progress).toEqual({ done: 1, total: 4 });
  });

  // Claude Code words a step differently while at it, and may reorder the rest.
  // From a real chat of 2026-12-29, shortened.
  it("keep their times under the other words for a step under way", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(
      planSteps("p1", ["● Writing the tool", "○ Run the tests", "○ Try it", "○ Write the README", "○ Review the code"]),
      at(1),
    );
    log.completed(
      planSteps("p2", ["✓ Write the tool", "✓ Run the tests", "● Trying it", "○ Write the README", "○ Review the code"]),
      at(4),
    );
    log.completed(
      planSteps("p3", ["✓ Write the tool", "✓ Run the tests", "✓ Try it", "● Reviewing the code", "○ Write the README"]),
      at(6),
    );
    const times = chatOf(log.events).plan?.steps.map(({ startedAt, endedAt }) => [
      startedAt,
      endedAt,
    ]);
    expect(times).toEqual([
      [at(1), at(4)],
      // Told as done at once: nobody knows when it began.
      [null, at(4)],
      [at(4), at(6)],
      [at(6), null],
      [null, null],
    ]);
  });

  it("do not count the rest between two turns as work on a step", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Read", "● Writing"]), at(1));
    log.turnCompleted(at(2));
    log.turnAsked(at(60));
    log.completed(planSteps("p2", ["✓ Read", "● Writing"]), at(61));
    expect(chatOf(log.events).plan?.steps[1]?.startedAt).toBe(at(61));
  });

  it("stay after the turn, and go with the next one when all are done", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Read", "✓ Write"]), at(1));
    log.turnCompleted(at(2));
    expect(jot(chatOf(log.events).plan)).toEqual(["✓ Read", "✓ Write"]);
    log.turnAsked(at(3));
    expect(chatOf(log.events).plan).toBeNull();
  });

  it("are marked as earlier ones while a new turn leaves them open, for one turn", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Read", "○ Write"]), at(1));
    log.turnCompleted(at(2));
    log.turnAsked(at(3));
    expect(chatOf(log.events).plan?.isEarlier).toBe(true);
    // Another chat's row says nothing about steps that may be out of date.
    expect(crewOf(log.events).glance().progress).toBeNull();

    const goesOn = [...log.events];
    log.completed(planSteps("p2", ["✓ Read", "● Write"]), at(4));
    expect(chatOf(log.events).plan?.isEarlier).toBe(false);

    const other = recorder();
    other.events.push(...goesOn);
    other.turnAsked(at(5));
    expect(chatOf(other.events).plan).toBeNull();
  });

  it("go on when a workflow comes back and the chat takes them up again", () => {
    // The chat ends its turn meanwhile; seen in a real one on 2026-12-29.
    const log = recorder();
    const flow = (status: "running" | "completed") =>
      task("w1", status, { taskType: "local_workflow" });
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Write", "● Reviewing it", "○ Fix"]), at(1));
    log.started(flow("running"), at(2));
    log.turnCompleted(at(3));
    log.taskCompleted(flow("completed"), at(8));
    log.turnStarted(at(9));
    expect(chatOf(log.events).plan).toMatchObject({
      isEarlier: false,
      steps: [{}, { state: "active", startedAt: at(1) }, {}],
    });
    log.completed(planSteps("p2", ["✓ Write", "✓ Review it", "✓ Fix"]), at(10));
    expect(chatOf(log.events).plan?.steps[1]).toMatchObject({
      startedAt: at(1),
      endedAt: at(10),
    });
    // The turn after that is a new one.
    log.turnCompleted(at(11));
    log.turnAsked(at(12));
    expect(chatOf(log.events).plan).toBeNull();
  });

  it("are earlier ones to a message after the workflow was stopped", () => {
    const log = recorder();
    const flow = (status: "running" | "stopped") =>
      task("w1", status, { taskType: "local_workflow" });
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Write", "● Reviewing it", "○ Fix"]), at(1));
    log.started(flow("running"), at(2));
    log.turnCompleted(at(3));
    log.taskCompleted(flow("stopped"), at(4));
    log.turnAsked(at(50));
    expect(chatOf(log.events).plan?.isEarlier).toBe(true);
  });

  it("go on through messages while a workflow is at them", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Write", "● Reviewing it", "○ Fix"]), at(1));
    log.messageAdded(at(2));
    expect(chatOf(log.events).plan?.isEarlier).toBe(false);
    log.started(task("w1", "running", { taskType: "local_workflow" }), at(3));
    log.turnCompleted(at(4));
    log.turnAsked(at(5));
    log.turnCompleted(at(6));
    log.turnAsked(at(7));
    expect(chatOf(log.events).plan).toMatchObject({
      isEarlier: false,
      steps: [{}, { state: "active", startedAt: at(1) }, {}],
    });
  });

  /** When each step began and ended, in minutes, after one list and another. */
  const minutes = (first: string[], second: string[]) => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", first), at(1));
    log.completed(planSteps("p2", second), at(30));
    const inMinutes = (time: number | null) => time && (time - at(0)) / 60_000;
    return chatOf(log.events).plan?.steps.map(({ startedAt, endedAt }) => [
      inMinutes(startedAt),
      inMinutes(endedAt),
    ]);
  };

  it("begin their own time when they take the place of others", () => {
    const now = [[30, null], [null, null]];
    expect(minutes(["● Writing", "○ Test"], ["● Looking at the logs", "○ Explain"])).toEqual(now);
    expect(minutes(["✓ Read", "● Writing", "○ Test", "○ Tidy"], ["● Testing", "○ Tidy"])).toEqual(now);
    expect(minutes(["● Writing", "○ Test", "○ Tidy"], ["● Testing", "○ Tidy"])).toEqual(now);
  });

  it("have their own time when two go by the same words or change places", () => {
    expect(
      minutes(["● Running the tests", "○ Write", "○ Run the tests"], ["✓ Run the tests", "● Writing", "○ Run the tests"]),
    ).toEqual([[1, 30], [30, null], [null, null]]);
    expect(
      minutes(["✓ Run the tests", "● Write", "○ Run the tests"], ["✓ Run the tests", "✓ Write", "● Run the tests"]),
    ).toEqual([[null, 1], [1, 30], [30, null]]);
    // The first was not begun when last told; the clock is the other's.
    expect(minutes(["● Writing", "○ Test", "○ Tidy"], ["✓ Test", "● Tidying", "○ Write"])?.[0]).toEqual([null, 30]);
  });

  it("leave out what was done before, when one list runs through the session", () => {
    // Claude Code's older task tools add to one list for as long as it runs.
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Read", "✓ Write"]), at(1));
    log.turnAsked(at(2));
    log.completed(planSteps("p2", ["✓ Read", "✓ Write", "● Test", "○ Tidy up"]), at(3));
    expect(jot(chatOf(log.events).plan)).toEqual(["● Test", "○ Tidy up"]);
    log.completed(planSteps("p3", ["✓ Read", "✓ Write", "✓ Test", "✓ Tidy up"]), at(4));
    log.turnAsked(at(5));
    log.completed(
      planSteps("p4", ["✓ Read", "✓ Write", "✓ Test", "✓ Tidy up", "○ Ship"]),
      at(6),
    );
    expect(jot(chatOf(log.events).plan)).toEqual(["○ Ship"]);
  });

  it("show a step that a new list shares with the one before", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["✓ Read", "✓ Run the tests"]), at(1));
    log.turnAsked(at(2));
    log.completed(planSteps("p2", ["✓ Read", "● Run the tests"]), at(3));
    expect(jot(chatOf(log.events).plan)).toEqual(["✓ Read", "● Run the tests"]);
  });

  it("go when it clears the list", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.completed(planSteps("p1", ["● Read"]), at(1));
    log.completed(planSteps("p2", []), at(2));
    expect(chatOf(log.events).plan).toBeNull();
  });
});

describe("the steps of a subagent", () => {
  it("are its own, and a stranger's are nobody's", () => {
    const log = recorder();
    log.turnAsked(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.completed(planSteps("p1", ["● Look around"], { by: "d1" }), at(2));
    log.completed(planSteps("p2", ["● Elsewhere"], { by: "unknown" }), at(3));
    const chat = chatOf(log.events);
    expect(chat.plan).toBeNull();
    expect(chat.running.map(({ plan }) => jot(plan))).toEqual([["● Look around"]]);
  });
});

describe("the phases of a workflow", () => {
  const PHASES = ["Scan", "Review", "Fix", "Report"];
  const flow = (status: "running" | "completed" | "stopped", agents: object[], phases = PHASES) =>
    task("w1", status, { taskType: "local_workflow", agents, phases });
  /** `phase` counts from 1, as Claude Code does. */
  const worker = (index: number, phase: number, state: string, over: object = {}) => ({
    index,
    label: `worker ${index}`,
    phaseIndex: phase,
    state,
    ...over,
  });
  const phasesOf = (...items: ReturnType<typeof flow>[]) => {
    const log = recorder();
    log.turnStarted(at(0));
    items.forEach((item, i) =>
      item.taskStatus === "running"
        ? log.taskProgress(item, at(10 + i))
        : log.taskCompleted(item, at(10 + i)),
    );
    const { running, finished } = chatOf(log.events);
    return [...running, ...finished].find(({ kind }) => kind === "workflow")?.plan;
  };

  it("are done, under way and still to come, with their agents and times", () => {
    const plan = phasesOf(
      flow("running", [
        worker(0, 1, "done", { startedAt: at(11), durationMs: 60_000 }),
        worker(1, 1, "done", { startedAt: at(11, 30), durationMs: 90_000 }),
        worker(2, 2, "done", { startedAt: at(13), durationMs: 30_000 }),
        worker(3, 2, "running", { startedAt: at(13, 10) }),
        worker(4, 2, "queued"),
      ]),
    );
    expect(plan).toEqual({
      isEarlier: false,
      steps: [
        { title: "Scan", state: "done", startedAt: at(11), endedAt: at(13), agents: { done: 2, total: 2 } },
        { title: "Review", state: "active", startedAt: at(13), endedAt: null, agents: { done: 1, total: 3 } },
        { title: "Fix", state: "next", startedAt: null, endedAt: null, agents: { done: 0, total: 0 } },
        { title: "Report", state: "next", startedAt: null, endedAt: null, agents: { done: 0, total: 0 } },
      ],
    });
  });

  it("never end before they begin", () => {
    // A resumed workflow hands over what it had: no start, an earlier end.
    const kept = [1, 2].map((phase) => worker(phase, phase, "done", { lastProgressAt: at(9, 59) }));
    const plan = phasesOf(flow("running", kept));
    expect(plan?.steps[0]).toMatchObject({ startedAt: at(10), endedAt: at(10) });
  });

  it("are not over while an earlier one can still send them agents", () => {
    // In a pipeline each finding is checked as soon as it is there.
    expect(
      jot(phasesOf(flow("running", [worker(0, 1, "running"), worker(1, 2, "done")]))),
    ).toEqual(["● Scan", "● Review", "○ Fix", "○ Report"]);
  });

  it("are not over before the workflow goes on", () => {
    expect(jot(phasesOf(flow("running", [worker(0, 1, "done")])))?.[0]).toBe("● Scan");
  });

  it("are left out when the workflow passes over them", () => {
    const agents = [worker(0, 1, "done"), worker(1, 3, "done")];
    expect(jot(phasesOf(flow("running", agents)))).toEqual([
      "✓ Scan",
      "– Review",
      "● Fix",
      "○ Report",
    ]);
    expect(jot(phasesOf(flow("running", agents), flow("completed", agents)))).toEqual([
      "✓ Scan",
      "– Review",
      "✓ Fix",
      "– Report",
    ]);
  });

  it("are not left out while an earlier one can still send them agents", () => {
    // Small findings can go straight to the fix.
    expect(
      jot(
        phasesOf(
          flow("running", [worker(0, 1, "done"), worker(1, 1, "running"), worker(2, 3, "running")]),
        ),
      ),
    ).toEqual(["● Scan", "○ Review", "● Fix", "○ Report"]);
  });

  it("have failed when all of their agents have", () => {
    const agents = [
      worker(0, 1, "done"),
      worker(1, 1, "failed", { durationMs: 5 }),
      worker(2, 2, "failed", { durationMs: 5 }),
    ];
    expect(jot(phasesOf(flow("running", agents), flow("completed", agents)))).toEqual([
      "✓ Scan",
      "✗ Review",
      "– Fix",
      "– Report",
    ]);
  });

  it("are cut short with the workflow", () => {
    // Claude Code calls the agents of a stopped workflow failed.
    const agents = [worker(0, 1, "done"), worker(1, 2, "failed")];
    expect(jot(phasesOf(flow("running", agents), flow("stopped", agents)))?.[1]).toBe(
      "– Review",
    );
  });

  it("say nothing when there is only one, or no agent belongs to any", () => {
    expect(phasesOf(flow("running", [worker(0, 1, "running")], ["Scan"]))).toBeNull();
    const stray = { ...worker(0, 1, "running"), phaseIndex: undefined };
    expect(phasesOf(flow("running", [stray]))).toBeNull();
    // Before the first agent, all of them are still to come.
    expect(jot(phasesOf(flow("running", [])))).toEqual([
      "○ Scan",
      "○ Review",
      "○ Fix",
      "○ Report",
    ]);
  });
});
