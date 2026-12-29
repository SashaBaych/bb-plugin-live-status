import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account, Chat, Glance } from "../contract.js";
import plugin from "../server.js";
import type { ThreadEvent } from "../src/activity.js";
import { at, command, delegation, recorder, task } from "./events.js";

interface ListInput {
  threadId: string;
  afterSeq?: number;
  limit: number;
  order: "asc" | "desc";
  types: readonly string[];
}
interface RpcInput {
  pluginId: string;
  method: string;
  input: { resourceId?: string };
  outputSchema: { parse(value: unknown): unknown };
}

const LIST = "provider-usage.v1.listResources";

let dispose: () => Promise<void> = async () => {};
afterEach(async () => {
  await dispose();
  vi.useRealTimers();
});

/** The plugin on a pretend bb that holds these chats and usage sources. */
async function start({
  chats = { thr_1: [] },
  sources = {},
  beforeList = async () => {},
}: {
  chats?: Record<string, ThreadEvent[]>;
  /** By plugin id: what a source answers, or throws. */
  sources?: Record<string, (method: string, resourceId?: string) => unknown>;
  beforeList?: (input: ListInput) => Promise<void>;
}) {
  const { bb, harness } = createFakePluginHost({
    pluginId: "live-status",
    sdk: {
      threads: {
        events: {
          list: async (input: ListInput) => {
            const { threadId, afterSeq = 0, limit, order, types } = input;
            const events = chats[threadId];
            if (!events) throw new Error("no such chat");
            const found = events.filter(
              ({ seq, type }) => seq > afterSeq && types.includes(type),
            );
            const page = (order === "desc" ? found.reverse() : found).slice(0, limit);
            await beforeList(input);
            return page;
          },
        },
      },
      plugins: {
        experimental_discoverRpc: async () =>
          Object.keys(sources).map((pluginId) => ({ pluginId })),
        callRpc: async ({ pluginId, method, input, outputSchema }: RpcInput) =>
          outputSchema.parse(sources[pluginId]!(method, input.resourceId)),
      },
    } as never,
  });
  await plugin(bb);
  dispose = () => harness.lifecycle.dispose();
  const { behavior, inspection } = harness;
  return {
    inspection,
    behavior,
    chat: (threadId: string) =>
      behavior.callRpc("chat", { threadId }) as Promise<Chat>,
    glances: (...keys: string[]) =>
      behavior.callRpc("glances", { keys }) as Promise<Record<string, Glance>>,
    limits: async ({
      threadId = "thr_1",
      providerId = "claude-code",
      hostId = "host_1",
    }: { threadId?: string; providerId?: string; hostId?: string | null } = {}) =>
      ((await behavior.callRpc("limits", { threadId, providerId, hostId })) as {
        accounts: Account[];
      }).accounts,
    movedOn: (id: string) =>
      behavior.emitThreadEvent("experimental_thread.events", {
        thread: makeThreadResponse({ id }),
        sequence: 1,
      }),
    deleted: (id: string) =>
      behavior.emitThreadEvent("thread.deleted", { thread: makeThreadResponse({ id }) }),
    reads: () =>
      inspection.sdk
        .callsTo("threads.events.list")
        .map(([input]) => (input as ListInput).afterSeq),
  };
}

describe("a chat", () => {
  it("is read page by page, then only from where it left off", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    // 1 + 2 × 75 = 151 events: a full page and a half.
    for (let i = 0; i < 75; i++) {
      log.started(command(`c${i}`, `run ${i}`), at(1, i));
      log.completed(command(`c${i}`, `run ${i}`, { status: "completed" }), at(1, i));
    }
    const app = await start({ chats: { thr_1: log.events } });
    expect((await app.chat("thr_1")).lead.activity?.label).toBe("Thinking");
    expect(app.reads()).toEqual([undefined, 100]);

    // Nothing new: nothing is read.
    await app.chat("thr_1");
    expect(app.reads()).toHaveLength(2);

    log.started(command("last", "npm test"), at(5));
    await app.movedOn("thr_1");
    expect((await app.chat("thr_1")).lead.activity?.detail).toBe("npm test");
    expect(app.reads()).toEqual([undefined, 100, 151]);
  });

  it("tells when its turn and its background agents end", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Audit"), at(1));
    log.started(task("t1", "running", { by: "d1" }), at(1));
    log.completed(delegation("d1", "agent-1", "Audit", { status: "completed" }), at(1));
    log.mainRun(at(2), "idle");
    const app = await start({ chats: { thr_1: log.events } });
    const glance = async () => (await app.glances("thr_1")).thr_1;
    expect(await glance()).toMatchObject({
      lead: { activity: { kind: "waiting" } },
      runningCount: 1,
    });

    log.taskCompleted(task("t1", "completed", { by: "d1", summary: "All fine." }), at(3));
    log.turnCompleted(at(4));
    await app.movedOn("thr_1");
    expect(await glance()).toMatchObject({ lead: { outcome: "done" }, runningCount: 0 });
    expect((await app.chat("thr_1")).finished).toMatchObject([{ report: "All fine." }]);
  });

  it("forgets the agents of turns that an edited message erased", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    log.started(delegation("d1", "agent-1", "Kept"), at(1));
    log.completed(delegation("d1", "agent-1", "Kept", { status: "completed" }), at(2));
    log.turnCompleted(at(3)); // The fourth event; the next one is erased.
    log.turnStarted(at(4));
    log.started(delegation("d2", "agent-2", "Erased"), at(5));
    log.started(task("t2", "running", { by: "d2" }), at(5));
    const app = await start({ chats: { thr_1: log.events } });
    expect((await app.chat("thr_1")).runningCount).toBe(1);

    log.editMessage(at(6), 5);
    log.turnStarted(at(6));
    await app.movedOn("thr_1");
    const chat = await app.chat("thr_1");
    expect(chat.runningCount).toBe(0);
    expect(chat.finished.map(({ title }) => title)).toEqual(["Kept"]);
    expect(chat.lead.startedAt).toBe(at(6));

    // The edit stays on record and must not make every later read begin anew.
    log.turnCompleted(at(7));
    await app.movedOn("thr_1");
    await app.chat("thr_1");
    expect(app.reads().at(-1)).toBe(log.events.at(-2)?.seq);
  });

  it("is read once for several who ask at a time", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    const app = await start({ chats: { thr_1: log.events } });
    await Promise.all([app.chat("thr_1"), app.chat("thr_1"), app.glances("thr_1")]);
    expect(app.reads()).toHaveLength(1);
  });

  it("is read again if it moves on during a read", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    let isFirst = true;
    const app = await start({
      chats: { thr_1: log.events },
      beforeList: async () => {
        if (!isFirst) return;
        isFirst = false;
        log.started(command("c1", "npm test"), at(1));
        await app.movedOn("thr_1");
      },
    });
    expect((await app.chat("thr_1")).lead.activity?.detail).toBe("npm test");
  });

  it("can be asked for again after a failed read", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    let isDown = true;
    const app = await start({
      chats: { thr_1: log.events },
      beforeList: async () => {
        if (isDown) throw new Error("down");
      },
    });
    await expect(app.chat("thr_1")).rejects.toThrow();
    isDown = false;
    expect((await app.chat("thr_1")).lead.startedAt).toBe(at(0));
  });

  it("announces a change only when some panel has asked about it", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    const app = await start({ chats: { thr_1: log.events } });
    await app.movedOn("thr_1");
    expect(app.inspection.experimental_rpcInvalidations).toEqual([]);
    await app.chat("thr_1");
    await app.movedOn("thr_1");
    await app.movedOn("thr_2");
    expect(app.inspection.experimental_rpcInvalidations).toEqual([["chat:thr_1"]]);
    await app.deleted("thr_1");
    await app.movedOn("thr_1");
    expect(app.inspection.experimental_rpcInvalidations).toHaveLength(1);
  });
});

describe("step lists", () => {
  /** What a chat's session gets when it starts. */
  async function gets(
    app: Awaited<ReturnType<typeof start>>,
    providerId = "claude-code",
  ) {
    const env = await app.behavior.resolveProviderEnv(providerId, {
      threadId: "thr_1",
      projectId: "proj_1",
      hostId: "host_1",
    } as never);
    const { tools, skills, instructions } = await app.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({ provider: { id: providerId } }),
    );
    expect([tools, skills]).toEqual([[], []]);
    return {
      env: Object.fromEntries(env.map((entry) => ["name" in entry ? entry.name : "?", "value" in entry ? entry.value : "?"])),
      instructions,
    };
  }
  const nothing = { env: {}, instructions: null };

  it("are not asked for unless the user wants them", async () => {
    const app = await start({});
    expect(await gets(app)).toEqual(nothing);
  });

  it("come from Claude's own tool, once switched on and until switched off", async () => {
    const app = await start({});
    await app.behavior.setSettings({ stepLists: true });
    const { env, instructions } = await gets(app);
    // The names are Claude Code's: https://code.claude.com/docs/en/env-vars
    expect(env).toEqual({
      CLAUDE_CODE_ENABLE_TODO_TOOLS: "1",
      CLAUDE_CODE_ENABLE_TASKS: "0",
    });
    expect(instructions).toContain("TodoWrite");
    await app.behavior.setSettings({ stepLists: false });
    expect(await gets(app)).toEqual(nothing);
  });

  it("are not asked of other providers", async () => {
    const app = await start({});
    await app.behavior.setSettings({ stepLists: true });
    // Codex keeps a plan by itself.
    expect(await gets(app, "codex")).toEqual(nothing);
  });
});

describe("glances", () => {
  it("still show the other chats when one cannot be read", async () => {
    const log = recorder();
    log.turnStarted(at(0));
    const app = await start({ chats: { thr_1: log.events } });
    const glances = await app.glances("thr_1", "thr_gone");
    expect(glances.thr_1?.lead.startedAt).toBe(at(0));
    expect(glances.thr_gone).toEqual({
      lead: { startedAt: null, endedAt: null, outcome: null, activity: null },
      progress: null,
      runningCount: 0,
    });
  });
});

it("keeps what a glance showed when the next read fails", async () => {
  const log = recorder();
  log.turnStarted(at(0));
  let isDown = false;
  const app = await start({
    chats: { thr_1: log.events },
    beforeList: async () => {
      if (isDown) throw new Error("down");
    },
  });
  await app.glances("thr_1");
  isDown = true;
  await app.movedOn("thr_1");
  expect((await app.glances("thr_1")).thr_1?.lead.startedAt).toBe(at(0));
});

const resource = (id: string, providerId: string, scope: object) => ({
  accountKey: null,
  id,
  providerId,
  label: `Account ${id}`,
  scope,
});
/** As bb reports a machine's own sign-in, down to the id. */
const window = (over: object) => ({
  id: "0:Current session",
  kind: "five-hour",
  label: "Five-hour limit",
  usedPercent: 28,
  resetsAt: "2026-01-05T12:00:00.000Z",
  ...over,
});
const ok = (over: object = {}) => ({
  usage: { status: "ok", windows: [window({})], ...over },
});

describe("limits", () => {
  const own = (method: string) =>
    method === LIST
      ? {
          resources: [
            resource("mine", "claude-code", { kind: "host", hostId: "host_1" }),
            resource("elsewhere", "claude-code", { kind: "host", hostId: "host_2" }),
            resource("codex", "codex", { kind: "host", hostId: "host_1" }),
          ],
        }
      : ok();

  it("are those of the chat's provider and machine", async () => {
    const app = await start({ sources: { claude: own } });
    expect((await app.limits()).map(({ id }) => id)).toEqual(["mine"]);
    const codex = await app.limits({ providerId: "codex" });
    expect(codex.map(({ id }) => id)).toEqual(["codex"]);
    expect(await app.limits({ hostId: null })).toEqual([]);
  });

  it("are the machine's own for a chat taken off the pool", async () => {
    const pooled = recorder("thr_pooled");
    pooled.envResolved(at(0), "account-pool", "some-other");
    const bypassed = recorder("thr_bypassed");
    bypassed.envResolved(at(0), "account-pool");
    bypassed.envResolved(at(5), "some-other");
    const app = await start({
      chats: { thr_pooled: pooled.events, thr_bypassed: bypassed.events, thr_new: [] },
      sources: {
        claude: own,
        "account-pool": (method) =>
          method === LIST
            ? { resources: [resource("pooled", "claude-code", { kind: "shared" })] }
            : ok(),
      },
    });
    const idsFor = async (threadId: string) =>
      (await app.limits({ threadId })).map(({ id }) => id);
    expect(await idsFor("thr_pooled")).toEqual(["pooled"]);
    expect(await idsFor("thr_bypassed")).toEqual(["mine"]);
    // Before its first turn a chat does not say; most go through the pool.
    expect(await idsFor("thr_new")).toEqual(["pooled"]);
  });

  it("are the pool's when there is one, with a model's window once used", async () => {
    const app = await start({
      sources: {
        claude: own,
        pool: (method) =>
          method === LIST
            ? { resources: [resource("pooled", "claude-code", { kind: "shared" })] }
            : ok({
                accountEmail: "someone@example.com",
                planLabel: "Max",
                windows: [
                  window({}),
                  window({ id: "weekly:opus", kind: "weekly", label: "Opus", model: "opus", usedPercent: 3 }),
                  window({ id: "weekly:fable", kind: "weekly", label: "Fable", model: "fable", usedPercent: 0 }),
                ],
              }),
      },
    });
    expect(await app.limits()).toEqual([
      {
        id: "pooled",
        label: "someone@example.com",
        plan: "Max",
        problem: null,
        windows: [
          {
            id: "0:Current session",
            kind: "five-hour",
            label: "Five-hour limit",
            model: null,
            usedPercent: 28,
            resetsAt: Date.UTC(2026, 0, 5, 12),
          },
          {
            id: "weekly:opus",
            kind: "weekly",
            label: "Opus",
            model: "opus",
            usedPercent: 3,
            resetsAt: Date.UTC(2026, 0, 5, 12),
          },
        ],
      },
    ]);
  });

  it("say what is wrong with an account and still show the others", async () => {
    const app = await start({
      sources: {
        pool: (method, resourceId) => {
          if (method === LIST) {
            return {
              resources: ["a", "b", "c", "d"].map((id) =>
                resource(id, "claude-code", { kind: "shared" }),
              ),
            };
          }
          if (resourceId === "a") throw new Error("boom");
          if (resourceId === "b") return { usage: { status: "expired" } };
          if (resourceId === "c") return { usage: { status: "error", message: "Try later" } };
          return ok();
        },
      },
    });
    expect((await app.limits()).map(({ problem }) => problem)).toEqual([
      "Could not read the limits",
      "Sign-in has expired",
      "Try later",
      null,
    ]);
  });

  it("survive a source that is down, unless it is the only one", async () => {
    const down = () => {
      throw new Error("down");
    };
    const both = await start({ sources: { down, claude: own } });
    expect(await both.limits()).toHaveLength(1);
    await dispose();
    const alone = await start({ sources: { down } });
    await expect(alone.limits()).rejects.toThrow("down");
  });

  it("are asked for at most every twenty seconds", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: at(0) });
    let asked = 0;
    const app = await start({
      sources: {
        claude: (method) => {
          if (method === LIST) asked += 1;
          return own(method);
        },
      },
    });
    await app.limits();
    vi.setSystemTime(at(0, 19));
    await app.limits();
    expect(asked).toBe(1);
    vi.setSystemTime(at(0, 20));
    await app.limits();
    expect(asked).toBe(2);
  });
});
