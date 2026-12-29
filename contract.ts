// What server.ts answers and app.tsx asks for. Both sides check against these
// schemas. All times are epoch milliseconds.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const activitySchema = z
  .object({
    kind: z.enum(["thinking", "writing", "tool", "waiting"]),
    /** What it is, in words: "Reading file". */
    label: z.string(),
    /** What it is about: a file name, a command, a search. */
    detail: z.string().nullable(),
    since: z.number(),
  })
  .strict();
export type Activity = z.infer<typeof activitySchema>;

export const outcomeSchema = z.enum(["done", "failed", "stopped"]);
export type Outcome = z.infer<typeof outcomeSchema>;

export const stepSchema = z
  .object({
    title: z.string(),
    /** "dropped" is one left out, or cut short with its workflow. */
    state: z.enum(["done", "active", "next", "failed", "dropped"]),
    /** Null when nobody said so: a step can be told as done at once. */
    startedAt: z.number().nullable(),
    endedAt: z.number().nullable(),
    /** In a phase of a workflow: its agents launched so far. */
    agents: z
      .object({ done: z.number().int(), total: z.number().int() })
      .strict()
      .nullable(),
  })
  .strict();
export type Step = z.infer<typeof stepSchema>;

/** What is done, under way and still to come, in order. */
export const planSchema = z
  .object({
    steps: z.array(stepSchema).min(1),
    /** Told in an earlier turn and not yet again in this one. */
    isEarlier: z.boolean(),
  })
  .strict();
export type Plan = z.infer<typeof planSchema>;

export const agentSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["subagent", "workflow"]),
    title: z.string(),
    /** The kind of agent it was launched as: "Explore". */
    type: z.string().nullable(),
    /** The workflow or agent that launched it; null when the chat itself did. */
    parentTitle: z.string().nullable(),
    startedAt: z.number(),
    /** Null while it runs. */
    endedAt: z.number().nullable(),
    outcome: outcomeSchema.nullable(),
    activity: activitySchema.nullable(),
    /** A workflow's phases, or the steps that an agent has set itself. */
    plan: planSchema.nullable(),
    /** The first line of what it came back with. */
    report: z.string().nullable(),
  })
  .strict();
export type Agent = z.infer<typeof agentSchema>;

/** The chat's own agent, in its latest turn. */
export const leadSchema = z
  .object({
    startedAt: z.number().nullable(),
    endedAt: z.number().nullable(),
    outcome: outcomeSchema.nullable(),
    activity: activitySchema.nullable(),
  })
  .strict();
export type Lead = z.infer<typeof leadSchema>;

/** Finished agents beyond this many are only counted. */
export const MAX_FINISHED = 50;
/** Running agents beyond this many are only counted. */
export const MAX_RUNNING = 50;
/** Chats that can be asked about at once. */
export const MAX_CHATS = 50;

const chatSchema = z
  .object({
    lead: leadSchema,
    /** The steps that the chat's own agent has set itself. */
    plan: planSchema.nullable(),
    /** Longest at work first. */
    running: z.array(agentSchema).max(MAX_RUNNING),
    /** Agents only: a workflow is a script that waits for its own. */
    runningCount: z.number().int().nonnegative(),
    /** Latest first. */
    finished: z.array(agentSchema).max(MAX_FINISHED),
    finishedCount: z.number().int().nonnegative(),
  })
  .strict();
export type Chat = z.infer<typeof chatSchema>;

const glanceSchema = z
  .object({
    lead: leadSchema,
    /** How many of its steps the chat has done in this turn. */
    progress: z
      .object({ done: z.number().int(), total: z.number().int() })
      .strict()
      .nullable(),
    runningCount: z.number().int().nonnegative(),
  })
  .strict();
export type Glance = z.infer<typeof glanceSchema>;

export const limitWindowSchema = z
  .object({
    id: z.string(),
    kind: z.string(),
    label: z.string(),
    /** Set when the window counts the use of one model only. */
    model: z.string().nullable(),
    usedPercent: z.number(),
    resetsAt: z.number().nullable(),
  })
  .strict();
export type LimitWindow = z.infer<typeof limitWindowSchema>;

export const accountSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    plan: z.string().nullable(),
    windows: z.array(limitWindowSchema),
    /** Why there are no numbers, in words; null when there are. */
    problem: z.string().nullable(),
  })
  .strict();
export type Account = z.infer<typeof accountSchema>;

const id = z.string().min(1).max(200);

export const chatTag = (threadId: string): string => `chat:${threadId}`;

export const rpcContract = defineRpcContract({
  /** One chat in full: its own agent and everyone it launched. */
  chat: {
    input: z.object({ threadId: id }).strict(),
    output: chatSchema,
    tags: ({ threadId }) => [chatTag(threadId)],
  },
  /** What the agents of several chats are doing right now. */
  glances: {
    input: z.object({ keys: z.array(id).max(MAX_CHATS) }).strict(),
    output: z.record(z.string(), glanceSchema),
    keyTags: (threadId) => [chatTag(threadId)],
  },
  /** The usage limits that a chat on this provider and machine draws on. */
  limits: {
    input: z
      .object({ threadId: id, providerId: id, hostId: id.nullable() })
      .strict(),
    output: z.object({ accounts: z.array(accountSchema) }).strict(),
  },
});
