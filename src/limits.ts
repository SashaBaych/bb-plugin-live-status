// Usage limits, from the plugins that publish them to bb.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { Account } from "../contract.js";

const LIST = "provider-usage.v1.listResources";
const GET = "provider-usage.v1.getResource";

// Loose on purpose: a source may add fields, and bb may add kinds.
const resourcesSchema = z.object({
  resources: z.array(
    z.object({
      accountKey: z.string().nullish(),
      id: z.string().min(1),
      providerId: z.string(),
      label: z.string(),
      scope: z.object({ kind: z.string(), hostId: z.string().optional() }),
    }),
  ),
});
type Resource = z.infer<typeof resourcesSchema>["resources"][number];

const usageSchema = z.object({
  usage: z.object({
    status: z.string(),
    message: z.string().optional(),
    accountEmail: z.string().nullish(),
    planLabel: z.string().nullish(),
    windows: z
      .array(
        z.object({
          id: z.string(),
          kind: z.string().default("custom"),
          label: z.string(),
          usedPercent: z.number(),
          resetsAt: z.string().nullish(),
          model: z.string().nullish(),
        }),
      )
      .default([]),
  }),
});

const PROBLEM: Record<string, string> = {
  not_installed: "Not installed on this machine",
  unauthenticated: "Not signed in on this machine",
  expired: "Sign-in has expired",
  error: "Could not read the limits",
};

function toAccount(
  { id, label }: Resource,
  { usage }: z.infer<typeof usageSchema>,
): Account {
  const isOk = usage.status === "ok";
  // A model's own window only matters once that model has been used.
  const windows = usage.windows.filter(
    ({ model, usedPercent }) => !model || usedPercent > 0,
  );
  return {
    id,
    label: usage.accountEmail || label,
    plan: usage.planLabel || null,
    windows: isOk
      ? windows.map((window) => {
          const resetsAt = Date.parse(window.resetsAt ?? "");
          return {
            id: window.id,
            kind: window.kind,
            label: window.label,
            model: window.model || null,
            usedPercent: Math.max(0, window.usedPercent),
            resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
          };
        })
      : [],
    problem: isOk
      ? null
      : (usage.message ?? PROBLEM[usage.status] ?? PROBLEM.error!),
  };
}

export interface LimitsQuery {
  providerId: string;
  hostId: string | null;
  /** The plugins that set up the chat's provider; null when not known. */
  envPlugins: string[] | null;
}

/**
 * The accounts that a chat draws on: those of the pool that routes it, or else
 * the machine's own sign-in.
 */
export async function readLimits(
  sdk: BbPluginApi["sdk"],
  { providerId, hostId, envPlugins }: LimitsQuery,
): Promise<Account[]> {
  const sources = await sdk.plugins.experimental_discoverRpc({ method: LIST });
  const listed = await Promise.allSettled(
    sources.map(async ({ pluginId }) => {
      const { resources } = await sdk.plugins.callRpc({
        pluginId,
        method: LIST,
        input: {},
        outputSchema: resourcesSchema,
      });
      return resources
        .filter((resource) => resource.providerId === providerId)
        .map((resource) => ({ pluginId, resource }));
    }),
  );
  const found = listed.flatMap((source) =>
    source.status === "fulfilled" ? source.value : [],
  );
  if (found.length === 0) {
    const failed = listed.find((source) => source.status === "rejected");
    if (failed) throw failed.reason;
  }
  const pooled = found.filter(
    ({ pluginId, resource }) =>
      resource.scope.kind === "shared" && (envPlugins?.includes(pluginId) ?? true),
  );
  const own = found.filter(
    ({ resource: { scope } }) => scope.kind === "host" && scope.hostId === hostId,
  );
  return Promise.all(
    (pooled.length > 0 ? pooled : own).map(async ({ pluginId, resource }) => {
      try {
        const answer = await sdk.plugins.callRpc({
          pluginId,
          method: GET,
          input: { resourceId: resource.id, refresh: false },
          outputSchema: usageSchema,
        });
        return toAccount(resource, answer);
      } catch {
        return toAccount(resource, { usage: { status: "error", windows: [] } });
      }
    }),
  );
}
