// Stored thread events, shaped like the ones bb 0.52 records for Claude Code.
import type { EventItem, ItemOf, ThreadEvent } from "../src/activity.js";

/** A readable clock: every test begins at ten in the morning. */
export const at = (minutes: number, seconds = 0): number =>
  Date.UTC(2026, 0, 5, 10, minutes, seconds);

/** Numbers events as bb does: one sequence per chat. */
export function recorder(threadId = "thr_1") {
  let seq = 0;
  const events: ThreadEvent[] = [];
  const add = (
    type: ThreadEvent["type"],
    data: unknown,
    createdAt: number,
    turnId = "turn_1",
  ) => {
    seq += 1;
    const event = {
      id: `evt_${seq}`,
      scope: { kind: "turn", turnId },
      threadId,
      seq,
      createdAt,
      type,
      data,
    };
    events.push(event as unknown as ThreadEvent);
  };
  return {
    events,
    /** A turn that a message began; others begin when something comes back. */
    turnAsked: (when: number) => {
      add("turn/started", { providerThreadId: "p" }, when);
      add("turn/input/accepted", { providerThreadId: "p", clientRequestId: "c" }, when);
    },
    /** A message sent into the turn that runs. */
    messageAdded: (when: number) =>
      add("turn/input/accepted", { providerThreadId: "p", clientRequestId: "d" }, when),
    /** `by` is the call that launched a subagent with a turn of its own. */
    turnStarted: (when: number, turnId?: string, by?: string) =>
      add("turn/started", { providerThreadId: "p", ...parent(by) }, when, turnId),
    turnCompleted: (
      when: number,
      status: "completed" | "failed" | "interrupted" = "completed",
      turnId?: string,
    ) => add("turn/completed", { providerThreadId: "p", status }, when, turnId),
    mainRun: (when: number, state: "idle" | "running") =>
      add("turn/mainRun/updated", { providerThreadId: "p", state }, when),
    interrupted: (when: number) =>
      add("system/thread/interrupted", { reason: "manual-stop" }, when),
    envResolved: (when: number, ...plugins: string[]) =>
      add(
        "provider.env-resolved",
        {
          providerThreadId: "p",
          entries: [
            { name: "PATH", source: "shell" },
            { name: "GH_TOKEN", source: { core: "machine-git" } },
            ...plugins.map((plugin) => ({ name: "SOME_URL", source: { plugin } })),
          ],
        },
        when,
      ),
    /** As bb does it: the old events go, and one that says so is added. */
    editMessage: (when: number, cutoffSequence: number) => {
      const oldMaxSequence = seq;
      events.splice(events.findIndex((event) => event.seq >= cutoffSequence));
      add(
        "system/operation",
        {
          operation: "edit_message",
          metadata: { cutoffSequence, oldMaxSequence, removedTurnId: "turn_1" },
        },
        when,
      );
    },
    started: (item: EventItem, when: number) =>
      add("item/started", { providerThreadId: "p", item }, when),
    completed: (item: EventItem, when: number) =>
      add("item/completed", { providerThreadId: "p", item }, when),
    taskProgress: (item: EventItem, when: number) =>
      add("item/backgroundTask/progress", { providerThreadId: "p", item }, when),
    taskCompleted: (item: EventItem, when: number) =>
      add("item/backgroundTask/completed", { providerThreadId: "p", item }, when),
  };
}

const presentation = (pending: string, title: string, detail?: string) => ({
  label: { pending, completed: pending },
  icon: { glyph: "Terminal" },
  title,
  ...(detail ? { detail } : {}),
});

type Status = "pending" | "completed" | "failed" | "interrupted";
interface Common {
  status?: Status;
  /** The call of the agent that this happens in. */
  by?: string;
}
const parent = (by: string | undefined) => (by ? { parentToolCallId: by } : {});

export const command = (
  id: string,
  text: string,
  { status = "pending", by }: Common = {},
): EventItem =>
  ({
    type: "commandExecution",
    id,
    command: text,
    cwd: "/work",
    status,
    approvalStatus: null,
    presentation: presentation("Running command", text),
    ...parent(by),
  }) as unknown as EventItem;

export const fileRead = (
  id: string,
  path: string,
  { status = "pending", by }: Common = {},
): EventItem =>
  ({
    type: "fileRead",
    id,
    path,
    status,
    presentation: presentation("Reading file", path.split("/").at(-1)!),
    ...parent(by),
  }) as unknown as EventItem;

export const message = (id: string, text: string, by?: string): EventItem =>
  ({ type: "agentMessage", id, text, ...parent(by) }) as unknown as EventItem;

export const toolCall = (
  id: string,
  tool: string,
  { status = "pending", by, message }: Common & { message?: string } = {},
): EventItem =>
  ({
    type: "toolCall",
    id,
    tool,
    status,
    ...(message ? { arguments: { message } } : {}),
    ...parent(by),
  }) as unknown as EventItem;

export const compaction = (id: string): EventItem =>
  ({
    type: "contextCompaction",
    id,
    presentation: { label: { pending: "Compacting context", completed: "" } },
  }) as unknown as EventItem;

export const delegation = (
  id: string,
  childRef: string,
  label: string,
  {
    status = "pending",
    by,
    summary,
    background = false,
    type = "Explore",
  }: Common & { summary?: string; background?: boolean; type?: string } = {},
): ItemOf<"delegation"> =>
  ({
    type: "delegation",
    id,
    childRef,
    label,
    status,
    background,
    presentation: presentation("Running agent", label, `${type} agent`),
    ...(summary ? { summary } : {}),
    ...parent(by),
  }) as unknown as ItemOf<"delegation">;

export const task = (
  id: string,
  taskStatus: ItemOf<"backgroundTask">["taskStatus"],
  {
    taskType = "local_agent",
    description = "A task",
    familyId = id,
    by,
    summary,
    agents,
    phases = [],
  }: {
    taskType?: string;
    description?: string;
    familyId?: string;
    by?: string;
    summary?: string;
    agents?: object[];
    /** Titles, numbered from 1 as Claude Code does it. */
    phases?: string[];
  } = {},
): ItemOf<"backgroundTask"> =>
  ({
    type: "backgroundTask",
    id,
    familyId,
    taskType,
    description,
    status: taskStatus === "running" ? "pending" : "completed",
    taskStatus,
    skipTranscript: false,
    foreground: false,
    ...(summary ? { summary } : {}),
    ...(agents
      ? {
          workflow: {
            phases: phases.map((title, i) => ({ index: i + 1, title })),
            agents,
          },
        }
      : {}),
    ...parent(by),
  }) as unknown as ItemOf<"backgroundTask">;

const STEP = { "✓": "completed", "●": "active", "○": "pending", "✗": "failed" };

/** A list of steps as an agent tells it: "✓ Read the code". */
export const planSteps = (
  id: string,
  steps: readonly string[],
  { by }: { by?: string } = {},
): EventItem =>
  ({
    type: "planSteps",
    id,
    steps: steps.map((line) => ({
      step: line.slice(2),
      status: STEP[line[0] as keyof typeof STEP],
    })),
    status: "completed",
    ...parent(by),
  }) as unknown as EventItem;
