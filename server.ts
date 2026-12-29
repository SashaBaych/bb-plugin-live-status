// Live Status backend: reads what bb records and measures. It never writes to a
// chat, adds nothing to a prompt and contacts no outside service itself. Reading
// events once and then only what is new is after Ideal Subagents (MIT, see
// licenses/ideal-subagents.txt).
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { chatTag, rpcContract, type Account } from "./contract.js";
import type { ThreadEvent } from "./src/activity.js";
import { CREW_EVENTS, Crew } from "./src/crew.js";
import { readLimits, type LimitsQuery } from "./src/limits.js";

const PAGE = 100;
const MAX_CACHED_CHATS = 64;
const LIMITS_FRESH_MS = 20_000;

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
