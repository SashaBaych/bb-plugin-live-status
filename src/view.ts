// From what bb knows to what the panel says. Pure functions of the time.
// Lingering and coffee are from Claude Live Status (MIT, see
// licenses/claude-live-status.txt).
import type { Activity, Agent, Lead, Plan, Step } from "../contract.js";
import type { Mood } from "./figure.js";
import { clock } from "./format.js";

/** How long a finished agent stays to celebrate. */
export const LINGER_MS = 8_000;
/** A tool that runs this long is time for a coffee. */
export const COFFEE_MS = 20_000;

/** What bb itself says about a chat, wherever the panel got it from. */
export interface ChatState {
  isBusy: boolean;
  /** Blocked on the user: an approval or a question. */
  isAsking: boolean;
  hasFailed: boolean;
  /** Its machine is out of reach, so nothing is known of its work. */
  isOffline: boolean;
  /** Agents and workflows that go on while the chat itself rests. */
  backgroundCount: number;
}

const BUSY = new Set(["starting", "active", "stopping"]);

export function chatState(
  status: string,
  isAsking: boolean,
  backgroundCount: number,
  runtimeStatus: string = status,
): ChatState {
  return {
    isBusy: BUSY.has(status),
    isAsking,
    hasFailed: status === "error",
    isOffline: runtimeStatus === "waiting-for-host",
    backgroundCount,
  };
}

/** Whether anything happens in the chat, or waits for the user. */
export function isAtWork(chat: ChatState): boolean {
  return chat.isBusy || chat.isAsking || chat.backgroundCount > 0;
}

function moodOf(activity: Activity | null, now: number): Mood {
  if (!activity || activity.kind === "thinking") return "thinking";
  if (activity.kind === "waiting") return "coffee";
  if (activity.kind === "writing") return "working";
  return now - activity.since >= COFFEE_MS ? "coffee" : "working";
}

export interface WorkerView {
  mood: Mood;
  /** What it is doing: "Reading file". */
  label: string;
  /** What about: "CONTEXT.md". */
  detail: string | null;
  /** How long it has been at it, or took; null when that says nothing. */
  clock: string | null;
}

const OFFLINE: WorkerView = {
  mood: "asleep",
  label: "Machine disconnected",
  detail: null,
  clock: null,
};

const agentsText = (count: number): string =>
  count === 1 ? "1 agent" : `${count} agents`;

export function leadView(
  lead: Lead | null,
  chat: ChatState,
  runningAgents: number,
  now: number,
): WorkerView {
  const startedAt = lead?.startedAt ?? null;
  const endedAt = lead?.endedAt ?? null;
  const running =
    startedAt !== null && endedAt === null ? clock(now - startedAt) : null;
  if (chat.isAsking) {
    return { mood: "asking", label: "Needs your answer", detail: null, clock: running };
  }
  if (chat.isOffline) return OFFLINE;
  if (chat.isBusy) {
    const activity = lead?.activity ?? null;
    return {
      mood: moodOf(activity, now),
      label: activity?.label ?? "Working",
      detail: activity?.detail ?? null,
      clock: running,
    };
  }
  const waitingFor = Math.max(runningAgents, chat.backgroundCount);
  if (chat.backgroundCount > 0) {
    return {
      mood: "coffee",
      label: `Waiting for ${agentsText(waitingFor)}`,
      detail: null,
      clock: null,
    };
  }
  if (chat.hasFailed || lead?.outcome === "failed") {
    return { mood: "failed", label: "The last task failed", detail: null, clock: null };
  }
  const took =
    startedAt !== null && endedAt !== null ? clock(endedAt - startedAt) : null;
  return {
    mood: "asleep",
    label: lead?.outcome === "stopped" ? "Stopped" : "Ready",
    detail: took && `last turn took ${took}`,
    clock: null,
  };
}

const OUTCOME = {
  done: { mood: "done", label: "Done" },
  failed: { mood: "failed", label: "Failed" },
  stopped: { mood: "failed", label: "Stopped" },
} as const;

export function agentView(agent: Agent, chat: ChatState, now: number): WorkerView {
  const { outcome, activity, startedAt, endedAt, report } = agent;
  const time = clock((endedAt ?? now) - startedAt);
  if (outcome !== null) {
    return { ...OUTCOME[outcome], detail: report, clock: time };
  }
  if (chat.isOffline) return OFFLINE;
  return {
    mood: moodOf(activity, now),
    label: activity?.label ?? "Working",
    detail: activity?.detail ?? null,
    clock: time,
  };
}

/** A list of steps shows this many until it is unfolded. */
const MAX_ROWS = 6;

export interface StepView {
  title: string;
  state: Step["state"];
  /** The state in words. */
  label: string;
  /** The agents of a phase: "1 of 4 agents done". */
  note: string | null;
  /** How long it has gone on, or took; null when nobody knows. */
  clock: string | null;
}

export interface PlanView {
  done: number;
  /** Nothing is under way or still to come. */
  isOver: boolean;
  rows: StepView[];
  /** The rows to show at first. */
  folded: StepView[];
}

const STEP_LABEL = {
  done: "Done",
  active: "Under way",
  next: "Still to come",
  failed: "Failed",
  dropped: "Left out",
} as const;

/**
 * `isRunning` when whoever follows the plan is at work, as far as anybody knows;
 * `now` is null when nobody can know how long that has gone on.
 */
export function planView(plan: Plan, isRunning: boolean, now: number | null): PlanView {
  const isAtIt = isRunning && !plan.isEarlier;
  const rows = plan.steps.map(({ title, startedAt, endedAt, agents, ...step }): StepView => {
    const state = step.state === "active" && !isAtIt ? "next" : step.state;
    const until = state === "active" ? now : endedAt;
    const { done, total } = agents ?? { done: 0, total: 0 };
    return {
      title,
      state,
      label: STEP_LABEL[state],
      note:
        total < 2 ? null : done < total ? `${done} of ${total} agents done` : `${total} agents`,
      clock: startedAt !== null && until !== null ? clock(until - startedAt) : null,
    };
  });
  const first = (wanted: Step["state"]) => rows.findIndex(({ state }) => state === wanted);
  const current = first("active") >= 0 ? first("active") : first("next");
  // With the step before it, but no emptier than need be.
  const from = Math.max(
    0,
    Math.min(current < 0 ? Infinity : current - 1, rows.length - MAX_ROWS),
  );
  return {
    done: rows.filter(({ state }) => state === "done").length,
    isOver: current < 0,
    rows,
    folded: rows.slice(from, from + MAX_ROWS),
  };
}

export interface Roster {
  /** At work, then whoever has just finished. */
  present: Agent[];
  finished: Agent[];
}

/**
 * Who stands in the panel and who is listed as finished. An agent whose session
 * died never says so: once nothing runs in the chat, nobody does.
 */
export function roster(
  running: readonly Agent[],
  finished: readonly Agent[],
  chat: ChatState,
  now: number,
): Roster {
  const isAlive = isAtWork(chat);
  const lost = isAlive
    ? []
    : running.map(
        (agent): Agent => ({
          ...agent,
          outcome: "stopped",
          endedAt: Math.max(agent.startedAt, agent.activity?.since ?? 0),
          activity: null,
        }),
      );
  const isLingering = ({ endedAt }: Agent): boolean =>
    endedAt !== null && now - endedAt < LINGER_MS;
  return {
    present: [...(isAlive ? running : []), ...finished.filter(isLingering)],
    finished: [
      ...lost,
      ...finished.filter((agent) => !isLingering(agent)),
    ].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)),
  };
}
