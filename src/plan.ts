// What is done, under way and still to come: the steps that an agent sets
// itself, and the phases of a workflow. Timing a step by when its state changes
// is after Claude Live Status (MIT, see licenses/claude-live-status.txt).
import type { Outcome, Plan, Step } from "../contract.js";
import { clip, type ItemOf } from "./activity.js";

type Told = ItemOf<"planSteps">["steps"][number];
type Workflow = NonNullable<ItemOf<"backgroundTask">["workflow"]>;
export type WorkflowWorker = Workflow["agents"][number];

const MAX_TITLE = 200;

const STATE: Record<NonNullable<Told["status"]>, Step["state"]> = {
  pending: "next",
  active: "active",
  completed: "done",
  failed: "failed",
};

/** The list of steps that one agent keeps, as it tells it anew each time. */
export class StepList {
  private steps: Step[] = [];
  private isEarlier = false;
  /** All of the list as last told. */
  private told: string[] = [];
  /** What an earlier turn finished; one that is added to begins with it. */
  private cleared: string[] = [];

  update(told: readonly Told[], at: number): void {
    const isAddedTo = this.cleared.every(
      (title, i) => told[i]?.step === title && told[i].status === "completed",
    );
    if (!isAddedTo) this.cleared = [];
    const current = told.slice(this.cleared.length);
    const before = this.steps;
    const titles = new Set(current.map(({ step }) => step));
    this.steps = current.map(({ step, status = "pending" }, i): Step => {
      const state = STATE[status];
      const isOver = state === "done" || state === "failed";
      // Claude words a step differently while at it: "Writing the README".
      const inPlace = before[i];
      const isReworded =
        isOver && inPlace?.state === "active" && !titles.has(inPlace.title);
      const known =
        // One of the same words that is still in its own place is another step.
        before.find(
          ({ title }, j) => title === step && (j === i || current[j]?.step !== title),
        ) ?? (isReworded ? inPlace : undefined);
      const began = known?.startedAt ?? (state === "active" ? at : null);
      return {
        title: step,
        state,
        startedAt: state === "next" ? null : began,
        endedAt: isOver ? (known?.endedAt ?? at) : null,
        agents: null,
      };
    });
    this.told = told.map(({ step }) => step);
    this.isEarlier = false;
  }

  get isOpen(): boolean {
    return this.steps.some(({ state }) => state === "next" || state === "active");
  }

  /** A finished list goes; an open one stays for the turn that may go on with it. */
  nextTurn(): void {
    if (this.steps.length > 0 && !this.isOpen) this.cleared = this.told;
    this.steps =
      this.isOpen && !this.isEarlier
        ? this.steps.map((step) =>
            step.state === "active" ? { ...step, startedAt: null } : step,
          )
        : [];
    this.isEarlier = true;
  }

  now(): Plan | null {
    if (this.steps.length === 0) return null;
    const steps = this.steps.map((step) => ({ ...step, title: clip(step.title, MAX_TITLE) }));
    return { steps, isEarlier: this.isEarlier };
  }

  progress(): { done: number; total: number } | null {
    if (this.steps.length === 0 || this.isEarlier) return null;
    const done = this.steps.filter(({ state }) => state === "done").length;
    return { done, total: this.steps.length };
  }
}

/**
 * How a workflow's agent fares; null while it is not over. A stopped workflow
 * reports those it cut short as failed, with no duration.
 */
export function outcomeOf(
  { state, durationMs }: WorkflowWorker,
  workflow: Outcome | null,
): Outcome | null {
  if (state === "queued" || state === "running") return null;
  if (state !== "failed") return "done";
  return workflow === "stopped" && durationMs == null ? null : "failed";
}

/** When it was at work, as of `at`. */
export function timesOf(
  { startedAt, durationMs, lastProgressAt }: WorkflowWorker,
  workflowStartedAt: number,
  at: number,
): { startedAt: number; endedAt: number } {
  // Claude Code's clock and bb's differ a little; no agent comes first.
  const began = Math.max(startedAt ?? at, workflowStartedAt);
  return {
    startedAt: began,
    endedAt:
      durationMs == null ? Math.max(began, lastProgressAt ?? at) : began + durationMs,
  };
}

/** The phases that a workflow announces, by how far their agents are. */
export function phasesOf(
  { phases, agents }: Workflow,
  workflow: { startedAt: number; outcome: Outcome | null },
  at: number,
): Plan | null {
  const crews = phases.map(({ index }) =>
    agents.filter(({ phaseIndex }) => phaseIndex === index),
  );
  const latest = crews.map((crew) => crew.length > 0).lastIndexOf(true);
  // One phase is no road map, and a script need not say which one it is in.
  if (phases.length < 2 || (agents.length > 0 && latest < 0)) return null;

  let isEarlierUnderWay = false;
  const steps = phases.map(({ title }, i): Step => {
    const crew = crews[i]!;
    const outcomes = crew.map((worker) => outcomeOf(worker, workflow.outcome));
    const done = outcomes.filter((outcome) => outcome !== null).length;
    // All of its agents so far being done, more may come from an earlier phase,
    // or from the script until that begins the next.
    const isUnderWay =
      workflow.outcome === null &&
      crew.length > 0 &&
      (done < crew.length || isEarlierUnderWay || i === latest);
    isEarlierUnderWay ||= isUnderWay;

    let state: Step["state"] = "done";
    if (isUnderWay) state = "active";
    else if (crew.length === 0) {
      const canStillCome = workflow.outcome === null && (i > latest || isEarlierUnderWay);
      state = canStillCome ? "next" : "dropped";
    } else if (done < crew.length) state = "dropped";
    else if (outcomes.every((outcome) => outcome === "failed")) state = "failed";

    const times = crew
      .filter((worker) => worker.state !== "queued")
      .map((worker) => timesOf(worker, workflow.startedAt, at));
    const isOver = state !== "active" && times.length > 0;
    return {
      title: clip(title, MAX_TITLE),
      state,
      startedAt: times.length > 0 ? Math.min(...times.map((time) => time.startedAt)) : null,
      endedAt: isOver ? Math.max(...times.map((time) => time.endedAt)) : null,
      agents: { done, total: crew.length },
    };
  });
  return { steps, isEarlier: false };
}
