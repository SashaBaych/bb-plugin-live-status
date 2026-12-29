import { describe, expect, it } from "vitest";
import type { ThreadEvent } from "../src/activity.js";
import { Crew } from "../src/crew.js";
import {
  at,
  command,
  compaction,
  delegation,
  fileRead,
  message,
  recorder,
  task,
  toolCall,
} from "./events.js";

function chatOf(events: readonly ThreadEvent[]) {
  const crew = new Crew();
  for (const event of events) crew.apply(event);
  return crew.chat();
}

describe("the chat's own agent", () => {
  it("shows the tool in hand, and thinking between tools", () => {
    const log = recorder();
    log.turnStarted(at(0));
    expect(chatOf(log.events).lead).toEqual({
      startedAt: at(0),
      endedAt: null,
      outcome: null,
      activity: { kind: "thinking", label: "Thinking", detail: null, since: at(0) },
    });

    log.started(command("c1", "cd /work && npm test"), at(1));
    expect(chatOf(log.events).lead.activity).toEqual({
      kind: "tool",
      label: "Running command",
      detail: "npm test",
      since: at(1),
    });

    log.completed(command("c1", "cd /work && npm test", { status: "completed" }), at(3));
    expect(chatOf(log.events).lead.activity).toEqual({
      kind: "thinking",
      label: "Thinking",
      detail: null,
      since: at(3),
    });
  });

  it("goes back to the tool that still runs when a parallel one ends", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(command("c1", "npm test"), at(1));
    log.started(fileRead("f1", "/work/a.ts"), at(2));
    expect(chatOf(log.events).lead.activity?.detail).toBe("a.ts");
    log.completed(fileRead("f1", "/work/a.ts", { status: "completed" }), at(3));
    expect(chatOf(log.events).lead.activity).toMatchObject({
      detail: "npm test",
      since: at(1),
    });
  });

  it("writes while a message is under way", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(message("m1", ""), at(1));
    expect(chatOf(log.events).lead.activity?.kind).toBe("writing");
    log.completed(message("m1", "Done."), at(2));
    expect(chatOf(log.events).lead.activity?.kind).toBe("thinking");
  });

  it.each([
    ["completed", "done"],
    ["failed", "failed"],
    ["interrupted", "stopped"],
  ] as const)("rests after a turn that %s", (status, outcome) => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(command("c1", "npm test"), at(1));
    log.turnCompleted(at(4), status);
    expect(chatOf(log.events).lead).toEqual({
      startedAt: at(0),
      endedAt: at(4),
      outcome,
      activity: null,
    });
  });

  it("starts the next turn with empty hands", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(command("c1", "npm test"), at(1));
    log.turnCompleted(at(2), "interrupted");
    log.turnStarted(at(5));
    expect(chatOf(log.events).lead).toMatchObject({
      startedAt: at(5),
      activity: { kind: "thinking", since: at(5) },
    });
  });

  it("counts a compaction from the first of its announcements", () => {
    const log = recorder();
    log.turnStarted(at(0));
    // bb announces one that goes on every half minute.
    log.started(compaction("k1"), at(1, 0));
    log.started(compaction("k2"), at(1, 30));
    log.started(compaction("k3"), at(2, 0));
    expect(chatOf(log.events).lead.activity?.since).toBe(at(1, 0));
  });

  it("leaves a compaction behind that bb never reports as ended", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(compaction("k1"), at(1));
    expect(chatOf(log.events).lead.activity?.label).toBe("Compacting context");
    log.started(command("c1", "npm test"), at(2));
    log.completed(command("c1", "npm test", { status: "completed" }), at(3));
    expect(chatOf(log.events).lead.activity?.label).toBe("Thinking");
  });
});

describe("a turn that stays open for background agents", () => {
  it("says that it waits, until an agent reports back", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(command("c1", "ls"), at(1));
    log.completed(command("c1", "ls", { status: "completed" }), at(2));
    log.mainRun(at(3), "idle");
    expect(chatOf(log.events).lead).toMatchObject({
      endedAt: null,
      activity: { kind: "waiting", label: "Waiting for its agents", since: at(3) },
    });
    log.mainRun(at(9), "running");
    expect(chatOf(log.events).lead.activity).toMatchObject({
      kind: "thinking",
      since: at(9),
    });
  });
});

describe("subagents with turns of their own, as Codex reports them", () => {
  const log = () => {
    const events = recorder();
    events.turnStarted(at(0), "main");
    events.started(delegation("d1", "agent-1", "One"), at(1));
    events.turnStarted(at(1), "child-1", "d1");
    events.started(delegation("d2", "agent-2", "Two"), at(2));
    events.turnStarted(at(2), "child-2", "d2");
    return events;
  };

  it("do not start or end the chat's own turn", () => {
    const events = log();
    events.turnCompleted(at(3), "completed", "child-1");
    events.started(command("c1", "npm test"), at(4));
    expect(chatOf(events.events).lead).toMatchObject({
      startedAt: at(0),
      endedAt: null,
      activity: { detail: "npm test" },
    });
    events.turnCompleted(at(5), "failed", "main");
    expect(chatOf(events.events).lead).toMatchObject({
      endedAt: at(5),
      outcome: "failed",
    });
  });

  it("do not stop each other", () => {
    const events = log();
    events.turnCompleted(at(3), "interrupted", "child-1");
    expect(chatOf(events.events).running.map(({ id }) => id)).toContain("agent-2");
  });

  it("leave the chat's agent free to write while they work", () => {
    const events = log();
    expect(chatOf(events.events).lead.activity?.kind).toBe("waiting");
    events.started(message("m1", ""), at(3));
    expect(chatOf(events.events).lead.activity?.kind).toBe("writing");
    events.completed(message("m1", "So far so good."), at(4));
    expect(chatOf(events.events).lead.activity?.kind).toBe("thinking");
  });
});

describe("subagents", () => {
  it("follows one that the chat waits for", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Find the parser"), at(1));
    log.started(fileRead("f1", "/work/parser.ts", { by: "d1" }), at(2));
    const during = chatOf(log.events);
    expect(during.runningCount).toBe(1);
    expect(during.running[0]).toEqual({
      id: "agent-1",
      kind: "subagent",
      title: "Find the parser",
      type: "Explore",
      parentTitle: null,
      startedAt: at(1),
      endedAt: null,
      outcome: null,
      activity: {
        kind: "tool",
        label: "Reading file",
        detail: "parser.ts",
        since: at(2),
      },
      plan: null,
      report: null,
    });
    // Its file is not what the chat's own agent is at: that one waits.
    expect(during.lead.activity).toEqual({
      kind: "waiting",
      label: "Running agent",
      detail: "Find the parser",
      since: at(1),
    });

    log.completed(
      delegation("d1", "agent-1", "Find the parser", {
        status: "completed",
        summary: "## Result\n\nThe parser is in **src/parse.ts**.",
      }),
      at(4),
    );
    const after = chatOf(log.events);
    expect(after.running).toEqual([]);
    expect(after.finished).toMatchObject([
      {
        outcome: "done",
        startedAt: at(1),
        endedAt: at(4),
        activity: null,
        report: "The parser is in src/parse.ts.",
      },
    ]);
  });

  it("keeps a background one at work after its launch call and the turn", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit", { background: true }), at(1));
    log.started(task("t1", "running", { by: "d1", familyId: "fam" }), at(1, 1));
    log.completed(
      delegation("d1", "agent-1", "Audit", {
        background: true,
        status: "completed",
        summary: "Async agent launched successfully.",
      }),
      at(1, 2),
    );
    log.turnCompleted(at(2));
    const during = chatOf(log.events);
    expect(during.lead.outcome).toBe("done");
    expect(during.running).toMatchObject([{ id: "agent-1", report: null }]);

    log.taskCompleted(
      task("t1", "completed", { by: "d1", familyId: "fam", summary: "No defects found." }),
      at(9),
    );
    expect(chatOf(log.events).finished).toMatchObject([
      { outcome: "done", endedAt: at(9), report: "No defects found." },
    ]);
  });

  it("stops with an interrupted turn, unless it runs in the background", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Waited for"), at(1));
    log.started(delegation("d2", "agent-2", "In the background"), at(1));
    log.started(task("t2", "running", { by: "d2" }), at(1));
    log.turnCompleted(at(3), "interrupted");
    const chat = chatOf(log.events);
    expect(chat.running.map(({ id }) => id)).toEqual(["agent-2"]);
    expect(chat.finished).toMatchObject([
      { id: "agent-1", outcome: "stopped", endedAt: at(3) },
    ]);
  });

  it("sets a finished one to work again when a message resumes it", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.completed(
      delegation("d1", "agent-1", "Audit", { status: "completed", summary: "First answer." }),
      at(2),
    );
    log.started(delegation("d2", "agent-1", "Audit"), at(5));
    const chat = chatOf(log.events);
    expect(chat.finished).toEqual([]);
    expect(chat.running).toMatchObject([
      { id: "agent-1", startedAt: at(5), endedAt: null, report: null },
    ]);
  });

  it("is one and the same when only its task tells of the resumption", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.started(task("t1", "running", { by: "d1", familyId: "fam" }), at(1));
    log.taskCompleted(task("t1", "completed", { by: "d1", familyId: "fam" }), at(2));
    log.started(task("t2", "running", { by: "send", familyId: "fam" }), at(5));
    expect(chatOf(log.events)).toMatchObject({
      running: [{ id: "agent-1", startedAt: at(5) }],
      finishedCount: 0,
    });
    // By then bb may have forgotten the call and given it another id.
    log.taskCompleted(task("t2", "completed", { by: "new-id", familyId: "fam" }), at(50));
    expect(chatOf(log.events).finished).toMatchObject([
      { id: "agent-1", startedAt: at(5), endedAt: at(50) },
    ]);
  });

  it("reports what it hands back, not what it or its task says besides", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.completed(message("m1", "I will read the files first.", "d1"), at(2));
    log.started(toolCall("h1", "SubagentHandback", { by: "d1", message: "Three bugs found." }), at(3));
    log.completed(toolCall("h1", "SubagentHandback", { by: "d1", status: "completed" }), at(3));
    log.completed(
      delegation("d1", "agent-1", "Audit", { status: "completed", summary: "Report delivered." }),
      at(4),
    );
    expect(chatOf(log.events).finished[0]?.report).toBe("Three bugs found.");
  });

  it("shows no report when it hands back data for a program", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.completed(message("m1", "I will read the files first.", "d1"), at(2));
    log.completed(
      toolCall("h1", "SubagentHandback", { by: "d1", status: "completed", message: '{"bugs":3}' }),
      at(3),
    );
    expect(chatOf(log.events).running[0]?.report).toBeNull();
  });

  it("stops when the chat is stopped by hand", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.interrupted(at(2));
    expect(chatOf(log.events)).toMatchObject({
      lead: { outcome: "stopped", endedAt: at(2) },
      runningCount: 0,
      finished: [{ id: "agent-1", outcome: "stopped" }],
    });
  });

  it("does not go back to a command whose end fell between two turns", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.started(task("t1", "running", { by: "d1" }), at(1));
    log.started(command("c1", "npm test", { by: "d1" }), at(2));
    log.turnCompleted(at(3), "failed");
    log.turnStarted(at(5), "turn_2");
    expect(chatOf(log.events).running).toMatchObject([
      { id: "agent-1", activity: { kind: "thinking" } },
    ]);
  });

  it("names the agent that launched another one", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Outer"), at(1));
    log.started(delegation("d2", "agent-2", "Inner", { by: "d1" }), at(2));
    expect(chatOf(log.events).running).toMatchObject([
      { title: "Outer", parentTitle: null, activity: { kind: "waiting" } },
      { title: "Inner", parentTitle: "Outer" },
    ]);
  });

  it("goes on under the new call id that bb gives a long-running one", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Long"), at(1));
    log.started(command("c1", "make", { by: "d1" }), at(2));
    log.completed(command("c1", "make", { by: "new-id", status: "completed" }), at(3));
    log.started(command("c2", "make check", { by: "new-id" }), at(4));
    const chat = chatOf(log.events);
    expect(chat.running).toMatchObject([
      { id: "agent-1", activity: { detail: "make check" } },
    ]);
  });

  it("does not take a stranger's work for the chat's own", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(command("c1", "rm -r build", { by: "nobody-known" }), at(1));
    expect(chatOf(log.events).lead.activity?.label).toBe("Thinking");
  });
});

describe("background commands", () => {
  it("are not agents", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(task("t1", "running", { taskType: "local_bash" }), at(1));
    expect(chatOf(log.events)).toMatchObject({ runningCount: 0, finishedCount: 0 });
  });
});

describe("workflows", () => {
  const flow = (
    status: Parameters<typeof task>[1],
    agents?: object[],
  ) =>
    task("w1", status, {
      taskType: "local_workflow",
      description: "Review the change",
      ...(agents ? { agents } : {}),
    });

  it("shows the workflow, its workers at work, and none that still queue", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(flow("running"), at(1));
    log.taskProgress(
      flow("running", [
        {
          index: 0,
          label: "review:bugs",
          state: "running",
          startedAt: at(2),
          lastToolName: "Bash",
          lastToolSummary: "cd /work && npm\n  test",
          lastProgressAt: at(3),
        },
        { index: 1, label: "review:perf", state: "queued" },
      ]),
      at(3),
    );
    const chat = chatOf(log.events);
    expect(chat.runningCount).toBe(1);
    expect(chat.running).toMatchObject([
      { kind: "workflow", title: "Review the change", startedAt: at(1) },
      {
        kind: "subagent",
        title: "review:bugs",
        parentTitle: "Review the change",
        startedAt: at(2),
        activity: { label: "Running command", detail: "npm test", since: at(3) },
      },
    ]);
  });

  it("stands above its workers, though Claude Code's clock is a little ahead", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(
      flow("running", [
        { index: 0, label: "one", state: "running", startedAt: at(1) - 40 },
      ]),
      at(1),
    );
    expect(chatOf(log.events).running.map(({ title }) => title)).toEqual([
      "Review the change",
      "one",
    ]);
  });

  it("goes by its short name and says that it waits", () => {
    const log = recorder();
    log.turnStarted(at(0));
    const named = { ...flow("running"), workflowName: "review-change" };
    log.started(named, at(1));
    log.taskProgress(
      {
        ...named,
        workflow: {
          phases: [],
          agents: [{ index: 0, label: "review:bugs", state: "running", startedAt: at(2) }],
        },
      } as unknown as typeof named,
      at(3),
    );
    expect(chatOf(log.events).running).toMatchObject([
      {
        title: "review-change",
        activity: {
          kind: "waiting",
          label: "Waiting for its agents",
          detail: "Review the change",
          since: at(1),
        },
      },
      { title: "review:bugs", parentTitle: "review-change" },
    ]);
  });

  it("keeps when each began and how long it took", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(flow("running"), at(1));
    log.taskCompleted(
      flow("completed", [
        {
          index: 0,
          label: "review:bugs",
          state: "done",
          startedAt: at(2),
          durationMs: 180_000,
          resultPreview: "Two bugs found.",
        },
        { index: 1, label: "review:perf", state: "failed", startedAt: at(2), durationMs: 60_000, error: "Timed out" },
      ]),
      at(8),
    );
    expect(chatOf(log.events).finished).toMatchObject([
      { title: "Review the change", startedAt: at(1), endedAt: at(8), outcome: "done" },
      { title: "review:bugs", endedAt: at(5), outcome: "done", report: "Two bugs found." },
      { title: "review:perf", endedAt: at(3), outcome: "failed", report: "Timed out" },
    ]);
  });

  it("takes its unfinished workers down with it", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(flow("running"), at(1));
    log.taskCompleted(
      flow("stopped", [
        { index: 0, label: "one", state: "running", startedAt: at(2) },
        // Most often Claude Code reports them like this.
        { index: 1, label: "two", state: "failed", startedAt: at(2), lastProgressAt: at(3), error: "Workflow stopped" },
        { index: 2, label: "three", state: "failed", startedAt: at(2), durationMs: 60_000, error: "Timed out" },
      ]),
      at(6),
    );
    const chat = chatOf(log.events);
    expect(chat.running).toEqual([]);
    const ended = Object.fromEntries(
      chat.finished.map(({ title, outcome, endedAt }) => [title, [outcome, endedAt]]),
    );
    expect(ended).toEqual({
      "Review the change": ["stopped", at(6)],
      one: ["stopped", at(6)],
      two: ["stopped", at(6)],
      three: ["failed", at(3)],
    });
  });

  it("names the subagent that launched it", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Outer"), at(1));
    log.started(toolCall("w", "Workflow", { by: "d1" }), at(2));
    log.started({ ...flow("running"), parentToolCallId: "w" }, at(2));
    expect(chatOf(log.events).running).toMatchObject([
      { title: "Outer", parentTitle: null },
      { title: "Review the change", parentTitle: "Outer" },
    ]);
  });

  it("goes on through the end of the turn with what its workers do", () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(
      flow("running", [
        { index: 0, label: "one", state: "running", startedAt: at(1), lastToolName: "Bash", lastToolSummary: "npm test" },
      ]),
      at(1),
    );
    log.turnCompleted(at(2));
    expect(chatOf(log.events).running).toMatchObject([
      { kind: "workflow" },
      { title: "one", activity: { detail: "npm test" } },
    ]);
  });
});

describe("a large crew", () => {
  it("sends the fifty latest and counts the rest", () => {
    const log = recorder();
    log.turnStarted(at(0));
    for (let i = 0; i < 60; i++) {
      log.started(delegation(`d${i}`, `agent-${i}`, `Job ${i}`), at(1, i));
      log.completed(
        delegation(`d${i}`, `agent-${i}`, `Job ${i}`, { status: "completed" }),
        at(2, i),
      );
    }
    const chat = chatOf(log.events);
    expect(chat.finishedCount).toBe(60);
    expect(chat.finished).toHaveLength(50);
    expect(chat.finished[0]?.title).toBe("Job 59");
    expect(chat.finished.at(-1)?.title).toBe("Job 10");
  });
});
