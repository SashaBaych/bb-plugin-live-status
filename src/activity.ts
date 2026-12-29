// What an agent is doing, in words, from the items bb records for it. The event
// types are after Ideal Subagents, the wording of tool names and reports after
// Claude Live Status (both MIT, see licenses/).
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Activity } from "../contract.js";

type EventsApi = BbPluginApi["sdk"]["threads"]["events"];
/** A stored thread event as bb types it. */
export type ThreadEvent = Awaited<ReturnType<EventsApi["list"]>>[number];
export type EventItem = Extract<
  ThreadEvent,
  { type: "item/started" }
>["data"]["item"];
export type ItemOf<Type extends EventItem["type"]> = Extract<
  EventItem,
  { type: Type }
>;

const MAX_DETAIL = 160;
const MAX_REPORT = 240;

/** Cut to whole characters, so that no emoji is split. */
export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** One line, however the text was laid out. */
function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

// Many commands first go to a folder or set a variable, which hides what they do.
const PREPARATION =
  /^\s*(?:(?:cd\s+|\w+=)(?:"[^"]*"|'[^']*'|[^\s;&|"'$(`]+)[ \t]*(?:&&|;|\n)\s*)+/u;

function subjectOf(item: EventItem): string | null {
  switch (item.type) {
    case "commandExecution":
      return item.command;
    case "fileRead":
      return item.presentation?.title ?? item.path;
    case "imageView":
      return item.presentation?.title ?? item.path.split("/").at(-1) ?? null;
    case "fileChange":
      return item.presentation?.title ?? item.changes[0]?.path ?? null;
    case "webFetch":
      return item.url;
    case "webSearch":
      return item.queries.join(", ");
    case "search":
      return item.query;
    case "userMessage":
    case "agentMessage":
    case "reasoning":
      return null;
    default:
      return item.presentation?.title ?? null;
  }
}

const FALLBACK_LABEL: Partial<Record<EventItem["type"], string>> = {
  commandExecution: "Running command",
  fileRead: "Reading file",
  fileChange: "Editing file",
  webFetch: "Fetching page",
  webSearch: "Searching the web",
  search: "Searching",
  imageView: "Looking at a picture",
  contextCompaction: "Compacting context",
};

/** What Claude Code's own tools do, where bb passes on only their names. */
const TOOL: Record<string, EventItem["type"]> = {
  Bash: "commandExecution",
  Read: "fileRead",
  Edit: "fileChange",
  Write: "fileChange",
  Grep: "search",
  Glob: "search",
  WebFetch: "webFetch",
  WebSearch: "webSearch",
};

/** "mcp__some_server__do_this" reads as "some server: do this". */
function toolName(tool: string): string {
  const known = FALLBACK_LABEL[TOOL[tool] ?? "toolCall"];
  if (known) return known;
  const [, server, action] = /^mcp__(.+?)__(.+)$/u.exec(tool) ?? [];
  if (!server || !action) return tool;
  return `${server.replace(/[-_]+/gu, " ")}: ${action.replace(/_+/gu, " ")}`;
}

function tooled(label: string, subject: string | null | undefined, since: number): Activity {
  const about = oneLine((subject ?? "").replace(PREPARATION, ""));
  return {
    kind: "tool",
    label: clip(oneLine(label), MAX_DETAIL),
    // Claude Code cuts summaries short, at times before the command itself.
    detail: about && !/^cd \S*…$/u.test(about) ? clip(about, MAX_DETAIL) : null,
    since,
  };
}

/** The activity that a tool stands for when only its name is known. */
export function describeTool(
  name: string,
  summary: string | null | undefined,
  since: number,
): Activity {
  return tooled(toolName(name), summary, since);
}

/** The activity that a tool call or another piece of work stands for. */
export function describeItem(item: EventItem, since: number): Activity {
  const label =
    (item.type === "userMessage"
      ? undefined
      : item.presentation?.label?.pending) ??
    (item.type === "toolCall" ? toolName(item.tool) : undefined) ??
    FALLBACK_LABEL[item.type] ??
    "Working";
  const activity = tooled(label, subjectOf(item), since);
  return item.type === "delegation" ? { ...activity, kind: "waiting" } : activity;
}

/** The first line of an answer that says something to a person. */
export function reportLine(text: string | null | undefined): string | null {
  // Data for a program, or what Claude Code notes when it launches an agent.
  if (!text || /^\s*(?:[[{]|Async agent launched)/u.test(text)) return null;
  for (const line of text.split("\n")) {
    if (/^\s*(?:#|```|\|)/u.test(line)) continue;
    const plain = oneLine(
      line.replace(/^\s*(?:[-*•>]|\d+[.)])\s+/u, "").replace(/\*\*|`/gu, ""),
    );
    if (/\p{L}{2}/u.test(plain)) return clip(plain, MAX_REPORT);
  }
  return null;
}
