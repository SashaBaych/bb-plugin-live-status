// Live Status backend: reads what bb records and measures. It never writes to a
// chat and contacts no outside service itself. Only for step lists, which the
// user has to switch on, does it add to what an agent is told. Reading events
// once and then only what is new is after Ideal Subagents (MIT, see
// licenses/ideal-subagents.txt).
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { chatTag, rpcContract, type Account } from "./contract.js";
import type { ThreadEvent } from "./src/activity.js";
import { CREW_EVENTS, Crew } from "./src/crew.js";
import { readLimits, type LimitsQuery } from "./src/limits.js";

const PAGE = 100;
const MAX_CACHED_CHATS = 64;
const LIMITS_FRESH_MS = 20_000;

const STEP_LIST_INSTRUCTIONS =
  "The user follows your work in a side panel beside this chat. It shows your to-do list: what is done, what you are at and what is still to come. For work of several steps, write the list with your to-do tool (TodoWrite) before you begin, and keep it current as you go. Word each item as a short step the user would recognise. Quick answers and single small changes need no list.";

interface CachedCrew {
  crew: Crew;
  lastSeq: number;
  /** The chat moved on since the last read. */
  isStale: boolean;
  reading: Promise<void> | null;
}

/** The first event that an edit of a sent message erased, with all after it. */
function erasedFrom(event: ThreadEvent): number {
  if (event.type !== "system/operation") return Infinity;
  const { operation, metadata } = event.data;
  const cutoff = operation === "edit_message" ? metadata?.cutoffSequence : null;
  return typeof cutoff === "number" ? cutoff : Infinity;
}

export default async function plugin(bb: BbPluginApi) {
  const crews = new Map<string, CachedCrew>();
  /** Chats that some panel has asked about; no other needs an update sent. */
  const watched = new Set<string>();

  /** The chat's crew so far; the least recently used drop out. */
  function cached(threadId: string): CachedCrew {
    const entry = crews.get(threadId) ?? {
      crew: new Crew(),
      lastSeq: 0,
      isStale: true,
      reading: null,
    };
    crews.delete(threadId);
    crews.set(threadId, entry);
    if (crews.size > MAX_CACHED_CHATS) {
      const [oldest] = crews.keys();
      crews.delete(oldest!);
    }
    return entry;
  }

  async function readNewEvents(threadId: string, entry: CachedCrew): Promise<void> {
    entry.isStale = false;
    try {
      for (;;) {
        const events = await bb.sdk.threads.events.list({
          threadId,
          ...(entry.lastSeq > 0 ? { afterSeq: entry.lastSeq } : {}),
          limit: PAGE,
          order: "asc",
          types: [...CREW_EVENTS, "system/operation"],
        });
        if (events.some((event) => erasedFrom(event) <= entry.lastSeq)) {
          // What was read is no longer in the chat: begin again.
          entry.crew = new Crew();
          entry.lastSeq = 0;
          continue;
        }
        for (const event of events) {
          entry.crew.apply(event);
          entry.lastSeq = event.seq;
        }
        if (events.length < PAGE) return;
      }
    } catch (error) {
      entry.isStale = true;
      throw error;
    }
  }

  /** The chat's crew as of this call, read once for all who ask at a time. */
  async function crewOf(threadId: string): Promise<Crew> {
    watched.add(threadId);
    const entry = cached(threadId);
    // A read under way may have begun before the chat last moved on; the one
    // after it did not. What comes later still is for the next call.
    for (let read = 0; read < 2 && (entry.isStale || entry.reading); read++) {
      entry.reading ??= readNewEvents(threadId, entry).finally(() => {
        entry.reading = null;
      });
      await entry.reading;
    }
    return entry.crew;
  }

  const limits = new Map<string, { at: number; accounts: Promise<Account[]> }>();

  /**
   * The plugins that set up the chat's provider, by which a chat on the pool
   * differs from one taken off it. Null when bb does not say.
   */
  async function envPluginsOf(threadId: string): Promise<string[] | null> {
    const [event] = await bb.sdk.threads.events.list({
      threadId,
      limit: 1,
      order: "desc",
      types: ["provider.env-resolved"],
    });
    if (event?.type !== "provider.env-resolved") return null;
    const plugins = event.data.entries.flatMap(({ source }) =>
      typeof source === "object" && "plugin" in source ? [source.plugin] : [],
    );
    return [...new Set(plugins)].sort();
  }

  /** Several windows and chats ask for the same accounts. */
  function limitsOf(query: LimitsQuery): Promise<Account[]> {
    const key = JSON.stringify([query.providerId, query.hostId, query.envPlugins]);
    const known = limits.get(key);
    if (known && Date.now() - known.at < LIMITS_FRESH_MS) return known.accounts;
    const accounts = readLimits(bb.sdk, query);
    limits.set(key, { at: Date.now(), accounts });
    accounts.catch(() => limits.delete(key));
    return accounts;
  }

  const settings = bb.settings.define({
    stepLists: {
      type: "boolean",
      label: "Ask Claude for step lists",
      description:
        "Claude Code's newer models keep no list of steps by themselves. This gives them the tool for it and a short instruction, so that the tab shows what is done and what is still to come. It uses a little more of the context. It works in chats that you start from then on.",
      default: false,
    },
  });
  let { stepLists: isAsking } = await settings.get();
  settings.onChange(({ stepLists }) => {
    isAsking = stepLists;
  });

  // Of Claude Code's two kinds of list this is the plainer one: a call tells the
  // whole list, where the other takes one for each step and each change.
  // https://code.claude.com/docs/en/tools-reference#task-tool-availability
  bb.providers.experimental_contributeEnv("claude-code", () => {
    const variable = (name: string, value: string) => ({
      name,
      value,
      reason: "Live Status shows Claude's list of steps",
      recordValue: true,
    });
    return isAsking
      ? [
          variable("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1"),
          variable("CLAUDE_CODE_ENABLE_TASKS", "0"),
        ]
      : [];
  });
  bb.agents.configure(({ provider }) => ({
    tools: [],
    skills: [],
    ...(isAsking && provider.id === "claude-code"
      ? { instructions: STEP_LIST_INSTRUCTIONS }
      : {}),
  }));

  bb.rpc.register(rpcContract, {
    chat: async ({ threadId }) => (await crewOf(threadId)).chat(),
    glances: async ({ keys }) => {
      const rows = await Promise.all(
        keys.map(async (threadId) => {
          try {
            return [threadId, (await crewOf(threadId)).glance()] as const;
          } catch (error) {
            // One chat that cannot be read must not blank out the others.
            bb.log.warn(`Could not read chat ${threadId}: ${String(error)}`);
            const known = crews.get(threadId)?.crew ?? new Crew();
            return [threadId, known.glance()] as const;
          }
        }),
      );
      return Object.fromEntries(rows);
    },
    limits: async ({ threadId, providerId, hostId }) => {
      const envPlugins = await envPluginsOf(threadId);
      return { accounts: await limitsOf({ providerId, hostId, envPlugins }) };
    },
  });

  bb.events.on("experimental_thread.events", ({ thread }) => {
    const entry = crews.get(thread.id);
    if (entry) entry.isStale = true;
    if (watched.has(thread.id)) {
      bb.rpc.experimental_invalidate([chatTag(thread.id)]);
    }
  });

  bb.events.on("thread.deleted", ({ thread }) => {
    crews.delete(thread.id);
    watched.delete(thread.id);
  });
}
