// Who works in a chat and on what, built up from the chat's events in order.
//
// Derived from the event adapter of Ideal Subagents and Subagents Inspector
// (MIT, see licenses/ideal-subagents.txt): how calls, background tasks, resumed
// agents and workflow workers belong together is theirs. This version also
// follows the chat's own agent, and keeps only what the panel shows.
import {
  MAX_FINISHED,
  MAX_RUNNING,
  type Activity,
  type Agent,
  type Chat,
  type Glance,
  type Lead,
  type Outcome,
  type Plan,
} from "../contract.js";
import {
  clip,
  describeItem,
  describeTool,
  reportLine,
  type EventItem,
  type ItemOf,
  type ThreadEvent,
} from "./activity.js";
import {
  outcomeOf,
  phasesOf,
  StepList,
  timesOf,
  type WorkflowWorker,
} from "./plan.js";

/** The events a crew is built from; reading only these keeps reads small. */
export const CREW_EVENTS = [
  "turn/started",
  "turn/input/accepted",
  "turn/completed",
  "turn/mainRun/updated",
  "system/thread/interrupted",
  "item/started",
  "item/completed",
  "item/delegation/progress",
  "item/delegation/completed",
  "item/backgroundTask/progress",
  "item/backgroundTask/completed",
] as const;

type Task = ItemOf<"backgroundTask">;

const MAX_TITLE = 200;

/** How far along bb's items and tasks say they are. */
const STATUS: Record<
  ItemOf<"delegation">["status"] | Task["taskStatus"],
  "running" | Outcome
> = {
  pending: "running",
  running: "running",
  paused: "running",
  completed: "done",
  failed: "failed",
  interrupted: "stopped",
  killed: "stopped",
  stopped: "stopped",
};

/** What somebody is doing: the tools in hand, or what goes on between them. */
class Hands {
  private readonly tools = new Map<string, Activity>();
  private between: Activity;

  constructor(at: number) {
    this.between = { kind: "thinking", label: "Thinking", detail: null, since: at };
  }

  take(itemId: string, activity: Activity): void {
    this.tools.set(itemId, activity);
  }

  drop(itemId: string, at: number): void {
    if (this.tools.delete(itemId) && this.tools.size === 0) this.rest(at);
  }

  /** bb does not say how a tool ended that outlived the turn. */
  dropAll(at: number): void {
    if (this.tools.size === 0) return;
    this.tools.clear();
    this.rest(at);
  }

  /** Whoever thinks or writes no longer waits, though the agent works on. */
  stopWaiting(): void {
    for (const [itemId, { kind }] of this.tools) {
      if (kind === "waiting") this.tools.delete(itemId);
    }
  }

  think(at: number): void {
    if (this.between.kind !== "thinking") this.rest(at);
  }

  write(at: number): void {
    if (this.between.kind === "writing") return;
    this.between = { kind: "writing", label: "Writing", detail: null, since: at };
  }

  /** Something that lasts until the next thing begins, however often told. */
  report(activity: Activity): void {
    const { label, detail, since } = this.between;
    const isSame = label === activity.label && detail === activity.detail;
    this.between = isSame ? { ...activity, since } : activity;
  }

  private rest(at: number): void {
    this.between = { kind: "thinking", label: "Thinking", detail: null, since: at };
  }

  /** The tool taken up last, when several run at a time. */
  now(): Activity {
    return [...this.tools.values()].at(-1) ?? this.between;
  }
}

interface Member {
  id: string;
  parent: Member | null;
  kind: Agent["kind"];
  title: string;
  type: string | null;
  startedAt: number;
  endedAt: number | null;
  outcome: Outcome | null;
  hands: Hands;
  steps: StepList;
  /** A workflow's, as last told. */
  phases: Plan | null;
  report: string | null;
  /** It handed its result back itself, which nothing overrides. */
  hasHandedBack: boolean;
  handbackDrafts: Map<string, string>;
  /** Background runs still going; they outlive the call that launched them. */
  liveTasks: Set<string>;
}

function run(member: Member): void {
  member.endedAt = null;
  member.outcome = null;
}

function settle(member: Member, outcome: Outcome, at: number): void {
  // A task and the call that launched it both report the same end.
  if (member.outcome === outcome) return;
  member.outcome = outcome;
  member.endedAt = at;
}

function setReport(member: Member, text: string | null | undefined): void {
  const line = reportLine(text);
  if (line && !member.hasHandedBack) member.report = line;
}

const waitingForAgents = (detail: string | null, since: number): Activity => ({
  kind: "waiting",
  label: "Waiting for its agents",
  detail,
  since,
});

/** Whether a background task runs the member or one above it, turn or no turn. */
function isInBackground({ liveTasks, parent }: Member): boolean {
  return liveTasks.size > 0 || (parent !== null && isInBackground(parent));
}

export class Crew {
  private lead: Omit<Lead, "activity"> & { hands: Hands } = {
    startedAt: null,
    endedAt: null,
    outcome: null,
    hands: new Hands(0),
  };
  private leadTurnId: string | null = null;
  private readonly leadSteps = new StepList();
  private readonly members = new Map<string, Member>();
  /** By the call that launched or resumed them. */
  private readonly byCall = new Map<string, Member>();
  /** By each item that is still open. */
  private readonly byItem = new Map<string, Member>();
  /** A member keeps its family id when a later message resumes it. */
  private readonly byFamily = new Map<string, Member>();

  apply({ type, data, scope, createdAt: at }: ThreadEvent): void {
    const turnId = scope.kind === "turn" ? scope.turnId : null;
    switch (type) {
      case "turn/started":
        // Codex gives each subagent turns of its own within the chat's.
        if (data.parentToolCallId) return;
        this.leadTurnId = turnId;
        this.lead = {
          startedAt: at,
          endedAt: null,
          outcome: null,
          hands: new Hands(at),
        };
        return;
      case "turn/input/accepted": {
        // A turn that no message begins takes up what came back meanwhile, and
        // a message sent later into a turn begins none.
        const isNewTurn = turnId === this.leadTurnId && at === this.lead.startedAt;
        const isAtSteps =
          this.leadSteps.isOpen && [...this.members.values()].some(isInBackground);
        if (isNewTurn && !isAtSteps) this.leadSteps.nextTurn();
        return;
      }
      case "turn/completed":
        if (turnId === this.leadTurnId) this.endTurn(STATUS[data.status], at);
        return;
      case "turn/mainRun/updated":
        // bb keeps a turn open while agents work on in the background.
        if (data.state === "idle") this.lead.hands.report(waitingForAgents(null, at));
        else this.lead.hands.think(at);
        return;
      case "system/thread/interrupted":
        this.endTurn("stopped", at);
        return;
      case "item/started":
      case "item/completed":
      case "item/delegation/progress":
      case "item/delegation/completed":
      case "item/backgroundTask/progress":
      case "item/backgroundTask/completed":
        this.applyItem(data.item, at, type === "item/completed");
    }
  }

  private endTurn(status: "running" | Outcome, at: number): void {
    if (this.lead.endedAt === null && this.lead.startedAt !== null) {
      this.lead.endedAt = at;
      this.lead.outcome = status === "running" ? null : status;
    }
    for (const { hands } of this.members.values()) hands.dropAll(at);
    if (status !== "stopped") return;
    // Members that an interrupted turn stopped never say so themselves.
    for (const member of this.members.values()) {
      if (member.outcome === null && !isInBackground(member)) {
        settle(member, "stopped", at);
      }
    }
  }

  /**
   * The member an item belongs to. bb forgets a call's id after 1024 newer
   * items in the thread and gives it a new one that no item has
   * (get-bb/bb#10462). An item that began under the old id and goes on under
   * the new one shows that both are the same call.
   */
  private memberOf(itemId: string, callId: string | undefined): Member | null {
    const began = this.byItem.get(itemId);
    if (began && callId && !this.byCall.has(callId)) {
      this.byCall.set(callId, began);
    }
    return began ?? this.byCall.get(callId ?? "") ?? null;
  }

  private applyItem(item: EventItem, at: number, isCompleted: boolean): void {
    const callId = item.parentToolCallId;
    const member = this.memberOf(item.id, callId);
    if (isCompleted) this.byItem.delete(item.id);
    else if (member) this.byItem.set(item.id, member);

    if (item.type === "backgroundTask") {
      this.applyTask(item, member, at);
      return;
    }
    if (item.type === "delegation") this.applyDelegation(item, member, at);

    // What somebody unknown does is not what the chat's own agent does.
    if (!member && callId) return;
    if (item.type === "planSteps") {
      (member?.steps ?? this.leadSteps).update(item.steps, at);
      return;
    }
    const hands = member?.hands ?? this.lead.hands;
    if (item.type === "userMessage") return;
    if (item.type === "reasoning") {
      hands.stopWaiting();
      hands.think(at);
    } else if (item.type === "agentMessage") {
      hands.stopWaiting();
      if (isCompleted) hands.think(at);
      else hands.write(at);
      if (member) setReport(member, item.text);
    } else if (item.type === "contextCompaction") {
      // bb often never says that one ended; whatever comes next shows it.
      if (isCompleted) hands.think(at);
      else hands.report(describeItem(item, at));
    } else if (isCompleted || ("status" in item && isOver(item.status))) {
      hands.drop(item.id, at);
    } else {
      hands.take(item.id, describeItem(item, at));
    }
    if (member && item.type === "toolCall" && item.tool === "SubagentHandback") {
      this.applyHandback(member, item);
    }
  }

  private ensure(
    id: string,
    parent: Member | null,
    kind: Agent["kind"],
    title: string,
    at: number,
  ): Member {
    let member = this.members.get(id);
    if (!member) {
      member = {
        id,
        parent,
        kind,
        title,
        type: null,
        startedAt: at,
        endedAt: null,
        outcome: null,
        hands: new Hands(at),
        steps: new StepList(),
        phases: null,
        report: null,
        hasHandedBack: false,
        handbackDrafts: new Map(),
        liveTasks: new Set(),
      };
      this.members.set(id, member);
    }
    return member;
  }

  /** A call that is new to a known member sets it to work again. */
  private recordCall(member: Member, callId: string, at: number): void {
    if (this.byCall.has(callId)) return;
    this.byCall.set(callId, member);
    member.startedAt = at;
    member.hands = new Hands(at);
    member.steps.nextTurn();
    member.report = null;
    member.hasHandedBack = false;
  }

  private applyDelegation(
    item: ItemOf<"delegation">,
    parent: Member | null,
    at: number,
  ): void {
    const member = this.ensure(item.childRef, parent, "subagent", item.label, at);
    this.recordCall(member, item.id, at);
    member.title = item.label;
    member.type =
      item.presentation?.detail?.replace(/\s+agent$/iu, "") ?? member.type;

    // A background launch completes its call at once; the member's own task
    // tells how it went.
    if (member.liveTasks.size > 0) return;
    const status = STATUS[item.status];
    if (status === "running") run(member);
    else settle(member, status, at);
    setReport(member, item.summary);
  }

  private applyTask(item: Task, launcher: Member | null, at: number): void {
    const isWorkflow = item.taskType.includes("workflow");
    // The rest are shell commands.
    if (!isWorkflow && !item.taskType.includes("agent")) return;

    let member = launcher ?? this.byFamily.get(item.familyId ?? "") ?? null;
    if (member) {
      // Under a call it was not launched by, a message has resumed it.
      if (item.parentToolCallId) {
        this.recordCall(member, item.parentToolCallId, at);
      }
      if (item.familyId) this.byFamily.set(item.familyId, member);
    } else {
      // Known only by its task, whose own id stays the same throughout.
      const kind = isWorkflow ? "workflow" : "subagent";
      const title = item.workflowName ?? item.description;
      const parent = this.byItem.get(item.parentToolCallId ?? "") ?? null;
      member = this.ensure(item.id, parent, kind, title, at);
      if (isWorkflow) {
        // The workflow itself is a script; its agents do the work.
        const about = item.workflowName ? clip(item.description, MAX_TITLE) : null;
        member.hands.report(waitingForAgents(about, at));
      }
    }
    // Its end may come under a call id that bb has since replaced.
    this.byItem.set(item.id, member);

    const status = STATUS[item.taskStatus];
    if (status === "running") {
      member.liveTasks.add(item.id);
      run(member);
    } else {
      member.liveTasks.delete(item.id);
      if (member.liveTasks.size === 0) settle(member, status, at);
    }
    if (!member.report && !isWorkflow) setReport(member, item.summary);
    if (item.workflow) {
      member.phases = phasesOf(item.workflow, member, at);
      for (const worker of item.workflow.agents) this.applyWorker(member, worker, at);
    }
    if (!isWorkflow || member.outcome === null) return;
    // Workers that it cut short do not say so themselves.
    for (const worker of this.members.values()) {
      if (worker.parent === member && worker.outcome === null) {
        settle(worker, "stopped", at);
      }
    }
  }

  private applyWorker(workflow: Member, worker: WorkflowWorker, at: number): void {
    // One that waits for its turn is not at work yet.
    if (worker.state === "queued") return;
    const id = `${workflow.id}:agent:${worker.index}`;
    const { startedAt, endedAt } = timesOf(worker, workflow.startedAt, at);
    const member = this.ensure(id, workflow, "subagent", worker.label, startedAt);
    member.title = worker.label;
    member.type = worker.agentType ?? member.type;
    member.startedAt = startedAt;
    if (worker.lastToolName) {
      const { lastToolName, lastToolSummary, lastProgressAt } = worker;
      member.hands.report(
        describeTool(lastToolName, lastToolSummary, lastProgressAt ?? at),
      );
    }
    const outcome = outcomeOf(worker, workflow.outcome);
    if (outcome === null) {
      run(member);
      return;
    }
    settle(member, outcome, endedAt);
    setReport(member, worker.resultPreview ?? worker.error);
  }

  /** A Claude Code agent hands its result back through a tool of its own. */
  private applyHandback(member: Member, item: ItemOf<"toolCall">): void {
    const said = item.arguments?.message;
    const message = typeof said === "string" ? said : undefined;
    const status = STATUS[item.status];
    if (status === "running") {
      if (message) member.handbackDrafts.set(item.id, message);
      return;
    }
    const result = message ?? member.handbackDrafts.get(item.id);
    member.handbackDrafts.delete(item.id);
    if (status !== "done" || !result) return;
    // Data for a program gives no line, and what it said before is no result.
    member.report = reportLine(result);
    member.hasHandedBack = true;
  }

  private leadNow(): Lead {
    const { startedAt, endedAt, outcome, hands } = this.lead;
    const isAtWork = startedAt !== null && endedAt === null;
    return { startedAt, endedAt, outcome, activity: isAtWork ? hands.now() : null };
  }

  private countRunning(): number {
    let count = 0;
    for (const { kind, outcome } of this.members.values()) {
      if (kind === "subagent" && outcome === null) count += 1;
    }
    return count;
  }

  glance(): Glance {
    return {
      lead: this.leadNow(),
      progress: this.leadSteps.progress(),
      runningCount: this.countRunning(),
    };
  }

  chat(): Chat {
    const all = [...this.members.values()].map(toAgent);
    const running = all
      .filter(({ outcome }) => outcome === null)
      .sort((a, b) => a.startedAt - b.startedAt);
    const finished = all
      .filter(({ outcome }) => outcome !== null)
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
    return {
      lead: this.leadNow(),
      plan: this.leadSteps.now(),
      running: running.slice(0, MAX_RUNNING),
      runningCount: this.countRunning(),
      finished: finished.slice(0, MAX_FINISHED),
      finishedCount: finished.length,
    };
  }
}

function isOver(status: string | null | undefined): boolean {
  return status === "completed" || status === "failed" || status === "interrupted";
}

function toAgent(member: Member): Agent {
  const { id, kind, type, startedAt, endedAt, outcome, report } = member;
  const plan = kind === "workflow" ? member.phases : member.steps.now();
  return {
    id,
    kind,
    title: clip(member.title.trim() || "Unnamed agent", MAX_TITLE),
    type,
    parentTitle: member.parent && clip(member.parent.title, MAX_TITLE),
    startedAt,
    endedAt,
    outcome,
    activity: outcome === null ? member.hands.now() : null,
    plan,
    report,
  };
}
