// @vitest-environment jsdom
import {
  loadPluginApp,
  renderSlot,
  type RenderSlotOptions,
} from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account, Agent, Chat, Glance, Lead, Plan, Step } from "../contract.js";
import { figureSvg } from "../src/figure.js";

const NOW = Date.UTC(2026, 0, 5, 12);
const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const lead = (over: Partial<Lead> = {}): Lead => ({
  startedAt: NOW - 5 * MIN,
  endedAt: null,
  outcome: null,
  activity: { kind: "tool", label: "Running command", detail: "npm test", since: NOW },
  ...over,
});
const agent = (over: Partial<Agent>): Agent => ({
  id: "a",
  kind: "subagent",
  title: "Find the parser",
  type: "Explore",
  parentTitle: null,
  startedAt: NOW - 2 * MIN,
  endedAt: null,
  outcome: null,
  activity: { kind: "tool", label: "Reading file", detail: "parser.ts", since: NOW },
  plan: null,
  report: null,
  ...over,
});
const chat = (over: Partial<Chat> = {}): Chat => ({
  lead: lead(),
  plan: null,
  running: [],
  runningCount: 0,
  finished: [],
  finishedCount: 0,
  ...over,
});
const plan = (states: Step["state"][], over: Partial<Plan> = {}): Plan => ({
  steps: states.map((state, i) => ({
    title: `Step ${i + 1}`,
    state,
    startedAt: state === "active" ? NOW - 2 * MIN : null,
    endedAt: null,
    agents: null,
  })),
  isEarlier: false,
  ...over,
});
const glance = (over: Partial<Glance> = {}): Glance => ({
  lead: lead(),
  progress: null,
  runningCount: 0,
  ...over,
});
const account = (over: Partial<Account> = {}): Account => ({
  id: "acc",
  label: "someone@example.com",
  plan: "Max",
  problem: null,
  windows: [
    {
      id: "primary",
      kind: "five-hour",
      label: "Five-hour limit",
      model: null,
      usedPercent: 28,
      resetsAt: NOW + 35 * MIN,
    },
  ],
  ...over,
});

/** A chat as bb's sidebar lists it, with the fields the panel reads. */
const row = (id: string, over: object = {}) => ({
  id,
  projectId: "proj_1",
  displayTitle: `Chat ${id}`,
  providerId: "claude-code",
  status: "active",
  runtimeStatus: "active",
  hasPendingInteraction: false,
  activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 0, planMode: 0 },
  isArchived: false,
  isHidden: false,
  href: `/projects/proj_1/threads/${id}`,
  host: { id: "host_1", name: "Laptop", experimental_icon: "Laptop" },
  experimental_statusChangedAt: NOW,
  ...over,
});

async function render({
  rows = [row("me")],
  crew = chat(),
  glances = {},
  accounts = [account()],
  ...options
}: {
  rows?: object[];
  crew?: Chat | (() => Chat);
  glances?: Record<string, Glance>;
  accounts?: Account[] | (() => Account[]);
} & RenderSlotOptions = {}) {
  const app = await loadPluginApp(() => import("../app.js"));
  return renderSlot(app.tabs[0] as never, { threadId: "me" } as never, {
    rpc: {
      chat: () => (typeof crew === "function" ? crew() : crew),
      glances: ({ keys }: { keys: string[] }) =>
        Object.fromEntries(
          keys.map((key) => [key, glances[key] ?? glance()]),
        ),
      limits: () => ({
        accounts: typeof accounts === "function" ? accounts() : accounts,
      }),
    } as never,
    sidebarThreads: {
      status: "ready",
      threads: rows,
      projects: [
        { id: "proj_1", name: "scratch", isPersonal: false, href: "", settingsHref: "" },
      ],
    } as never,
    ...options,
  });
}
type Slot = Awaited<ReturnType<typeof render>>;
const card = (slot: Slot, name: string) =>
  within(slot.getByRole("region", { name }));

it("shows the limits, this chat's agents and nobody else", async () => {
  const slot = await render({
    crew: chat({ running: [agent({})], runningCount: 1 }),
  });
  const limits = card(slot, "Usage limits");
  await limits.findByText("28%");
  limits.getByText("someone@example.com");
  limits.getByText("resets in 35 min");

  const crew = card(slot, "This chat");
  crew.getByText("Main agent");
  crew.getByText("5:00");
  crew.getByText("Find the parser");
  crew.getByText("Reading file");
  crew.getByText("2:00");
  crew.getByText("1 at work");
  card(slot, "Other chats").getByText("No other chat is running.");
});

it("counts agents, not the workflow they belong to, and those it cannot list", async () => {
  const flow = agent({ id: "w", kind: "workflow", title: "review-change", type: null });
  const slot = await render({
    crew: chat({ running: [flow, agent({})], runningCount: 12 }),
  });
  const crew = card(slot, "This chat");
  await crew.findByText("12 at work");
  crew.getByText("Workflow");
  crew.getByText("and 11 more at work");
});

it("lists finished agents on demand, with what they came back with", async () => {
  const done = agent({
    endedAt: NOW - MIN,
    outcome: "done",
    activity: null,
    report: "It is in src/parse.ts",
  });
  const slot = await render({ crew: chat({ finished: [done], finishedCount: 61 }) });
  const crew = card(slot, "This chat");
  const button = await crew.findByRole("button", { name: "Show 61 finished" });
  expect(crew.queryByText("Find the parser")).toBeNull();
  fireEvent.click(button);
  crew.getByText("Find the parser");
  crew.getByText("It is in src/parse.ts");
  crew.getByRole("img", { name: "Done" });
  crew.getByText("and 60 earlier ones");
});

const listed = (within: ReturnType<typeof card>) =>
  within.queryAllByRole("listitem").flatMap((item) => {
    const mark = item.querySelector(":scope > [role=img]")?.getAttribute("aria-label");
    return mark ? [`${mark}: ${item.textContent}`] : [];
  });

it("shows the steps the chat has set itself", async () => {
  const slot = await render({ crew: chat({ plan: plan(["done", "active", "next"]) }) });
  const crew = card(slot, "This chat");
  await crew.findByText("1 of 3 steps done");
  expect(listed(crew)).toEqual([
    "Done: ✓Step 1",
    "Under way: ●Step 22:00",
    "Still to come: ○Step 3",
  ]);
  expect(crew.queryByRole("button")).toBeNull();
});

it("unfolds a long list of steps, and a finished one of a chat at rest", async () => {
  const eight = plan(["done", "done", "done", "active", "next", "next", "next", "next"]);
  const slot = await render({ crew: chat({ plan: eight }) });
  const crew = card(slot, "This chat");
  await crew.findByText("3 of 8 steps done");
  expect(listed(crew)).toHaveLength(6);
  fireEvent.click(crew.getByRole("button", { name: "Show all 8 steps" }));
  expect(listed(crew)).toHaveLength(8);
  fireEvent.click(crew.getByRole("button", { name: "Show fewer steps" }));
  expect(listed(crew)).toHaveLength(6);
  cleanup();

  const resting = await render({
    rows: [row("me", { status: "idle" })],
    crew: chat({
      lead: lead({ endedAt: NOW, outcome: "done", activity: null }),
      plan: plan(["done", "done"]),
    }),
  });
  const rest = card(resting, "This chat");
  await rest.findByText("2 of 2 steps done");
  expect(listed(rest)).toEqual([]);
  fireEvent.click(rest.getByRole("button", { name: "Show all 2 steps" }));
  expect(listed(rest)).toEqual(["Done: ✓Step 1", "Done: ✓Step 2"]);
});

it("says when the steps are from an earlier turn", async () => {
  const slot = await render({
    crew: chat({ plan: plan(["done", "active"], { isEarlier: true }) }),
  });
  const crew = card(slot, "This chat");
  await crew.findByText("1 of 2 steps done, from earlier");
  expect(listed(crew)).toEqual(["Done: ✓Step 1", "Still to come: ○Step 2"]);
});

it("shows a workflow's phases with it", async () => {
  const phases = plan(["done", "active", "next"]);
  phases.steps[1]!.agents = { done: 1, total: 4 };
  const flow = agent({ id: "w", kind: "workflow", title: "review-change", plan: phases });
  const slot = await render({ crew: chat({ running: [flow, agent({})], runningCount: 1 }) });
  const crew = card(slot, "This chat");
  await crew.findByText("1 of 3 phases done");
  expect(listed(crew)[1]).toBe("Under way: ●Step 2 · 1 of 4 agents done2:00");
});

it("shows a subagent's own steps, which stand still when its machine is gone", async () => {
  const running = [agent({ plan: plan(["active", "next"]) })];
  const crew = chat({ plan: plan(["active"]), running, runningCount: 1 });
  const slot = await render({ crew });
  await card(slot, "This chat").findByText("0 of 2 steps done");
  expect(listed(card(slot, "This chat"))).toEqual([
    "Under way: ●Step 12:00",
    "Under way: ●Step 12:00",
    "Still to come: ○Step 2",
  ]);
  cleanup();
  const offline = await render({ rows: [row("me", { runtimeStatus: "waiting-for-host" })], crew });
  await card(offline, "This chat").findByText("0 of 2 steps done");
  expect(listed(card(offline, "This chat"))).toEqual([
    "Under way: ●Step 1",
    "Under way: ●Step 1",
    "Still to come: ○Step 2",
  ]);
});

it("does not count the hours a chat rested as work on a step", async () => {
  const resting = chat({
    lead: lead({ endedAt: NOW - 100 * MIN, outcome: "done", activity: null }),
    plan: plan(["active"]),
  });
  // bb calls the chat active before the new turn is there to be read.
  const begins = await render({ crew: resting });
  await card(begins, "This chat").findByText("0 of 1 steps done");
  expect(listed(card(begins, "This chat"))).toEqual(["Still to come: ○Step 1"]);
  cleanup();
  const waits = await render({
    rows: [row("me", { status: "idle", activity: { workflows: 1, backgroundAgents: 0 } })],
    crew: resting,
  });
  await card(waits, "This chat").findByText("0 of 1 steps done");
  expect(listed(card(waits, "This chat"))).toEqual(["Under way: ●Step 12:00"]);
});

it("leaves the phases of a workflow that has just ended in sight", async () => {
  const flow = agent({
    kind: "workflow",
    plan: plan(["done", "failed"]),
    endedAt: NOW,
    outcome: "done",
    activity: null,
  });
  const slot = await render({ crew: chat({ finished: [flow], finishedCount: 1 }) });
  const crew = card(slot, "This chat");
  await crew.findByText("1 of 2 phases done");
  expect(listed(crew)).toEqual(["Done: ✓Step 1", "Failed: ✗Step 2"]);
});

it("does not say that a step goes on once its agent is done", async () => {
  // It forgot to tick it off.
  const done = agent({ plan: plan(["active"]), endedAt: NOW, outcome: "done", activity: null });
  const slot = await render({ crew: chat({ finished: [done], finishedCount: 1 }) });
  const crew = card(slot, "This chat");
  await crew.findByText("0 of 1 steps done");
  expect(listed(crew)).toEqual(["Still to come: ○Step 1"]);
});

it("tells how far another chat is", async () => {
  const slot = await render({
    rows: [row("me"), row("other")],
    glances: { other: glance({ progress: { done: 2, total: 5 }, runningCount: 1 }) },
  });
  await card(slot, "Other chats").findByText("2 of 5 steps done · 1 more at work · scratch");
});

it("shows the other chats at work, whoever needs an answer first", async () => {
  const slot = await render({
    rows: [
      row("me"),
      row("new", { experimental_statusChangedAt: NOW }),
      row("asks", { hasPendingInteraction: true, experimental_statusChangedAt: 1 }),
      row("rests", { status: "idle" }),
      row("hidden", { isHidden: true }),
      row("archived", { isArchived: true }),
      row("far", {
        status: "idle",
        activity: { workflows: 1, backgroundAgents: 0 },
        host: { id: "host_2", name: "Server" },
        experimental_statusChangedAt: 2,
      }),
    ],
    glances: {
      far: glance({ lead: lead({ endedAt: NOW, activity: null }), runningCount: 3 }),
    },
  });
  const others = card(slot, "Other chats");
  await others.findByText("Waiting for 3 agents");
  expect(
    others.getAllByRole("link").map((link) => link.getAttribute("href")),
  ).toEqual([
    "/projects/proj_1/threads/asks",
    "/projects/proj_1/threads/new",
    "/projects/proj_1/threads/far",
  ]);
  others.getByText("Needs your answer");
  others.getByText("scratch · Server");
  others.getByText("3 running · 1 needs you");
});

it("opens another chat on a click, and leaves a new-window click alone", async () => {
  const slot = await render({ rows: [row("me"), row("other")] });
  const link = card(slot, "Other chats").getByRole("link");
  fireEvent.click(link, { metaKey: true });
  expect(slot.inspection.navigateCalls).toEqual([]);
  fireEvent.click(link);
  expect(slot.inspection.navigateCalls).toMatchObject([
    { method: "toThread", threadId: "other" },
  ]);
});

it("asks for nothing while the panel is closed", async () => {
  const slot = await render({
    rows: [row("me"), row("other")],
    tabVisible: false,
  });
  vi.advanceTimersByTime(5 * MIN);
  await Promise.resolve();
  expect(slot.inspection.rpcCalls).toEqual([]);
});

it("follows the chat as it moves on", async () => {
  let isDone = false;
  const slot = await render({
    crew: () =>
      isDone
        ? chat({
            finished: [agent({ endedAt: NOW, outcome: "done", activity: null })],
            finishedCount: 1,
          })
        : chat({ running: [agent({})], runningCount: 1 }),
  });
  const crew = card(slot, "This chat");
  await crew.findByText("Reading file");
  isDone = true;
  await slot.behavior.experimental_invalidateRpc(["chat:me"]);
  // It stays a moment to celebrate, and is not counted twice.
  await crew.findByText("Done");
  expect(crew.queryByText("1 at work")).toBeNull();
  expect(crew.queryByRole("button", { name: /finished/u })).toBeNull();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const callsTo = (slot: Slot, method: string) =>
  slot.inspection.rpcCalls.filter((call) => call.method === method).length;

it("says when this chat needs an answer", async () => {
  const slot = await render({ rows: [row("me", { hasPendingInteraction: true })] });
  await card(slot, "This chat").findByText("Needs your answer");
});

it("shows a background agent at work after the turn has ended", async () => {
  const slot = await render({
    rows: [row("me", { status: "idle", activity: { workflows: 0, backgroundAgents: 1 } })],
    crew: chat({
      lead: lead({ endedAt: NOW, outcome: "done", activity: null }),
      running: [agent({})],
      runningCount: 1,
    }),
  });
  const crew = card(slot, "This chat");
  await crew.findByText("Reading file");
  crew.getByText("Waiting for 1 agent");
});

it("says when a chat's machine is out of reach", async () => {
  const offline = { runtimeStatus: "waiting-for-host" };
  const slot = await render({ rows: [row("me", offline), row("other", offline)] });
  await waitFor(() => expect(callsTo(slot, "glances")).toBe(1));
  card(slot, "This chat").getByText("Machine disconnected");
  card(slot, "Other chats").getByText("Machine disconnected");
  expect(slot.queryByText("Running command")).toBeNull();
});

it("lets the clock run", async () => {
  const slot = await render();
  const crew = card(slot, "This chat");
  await crew.findByText("5:00");
  await wait(3_000);
  crew.getByText("5:03");
});

it("looks at the limits again every minute", async () => {
  const slot = await render();
  await card(slot, "Usage limits").findByText("28%");
  expect(callsTo(slot, "limits")).toBe(1);
  await wait(61_000);
  expect(callsTo(slot, "limits")).toBe(2);
});

it("follows another chat as it moves on", async () => {
  const glances = { other: glance() };
  const slot = await render({ rows: [row("me"), row("other")], glances });
  const others = card(slot, "Other chats");
  await others.findByText("Running command");
  glances.other.lead = lead({
    activity: { kind: "writing", label: "Writing", detail: null, since: NOW },
  });
  await slot.behavior.experimental_invalidateRpc(["chat:other"]);
  await others.findByText("Writing");
});

it("draws each figure for its trade and mood", async () => {
  const slot = await render({
    crew: chat({ running: [agent({})], runningCount: 1 }),
  });
  await card(slot, "This chat").findByText("Find the parser");
  const drawn = [...slot.container.querySelectorAll("img")].map(({ src }) => src);
  const picture = (...of: Parameters<typeof figureSvg>) =>
    `data:image/svg+xml,${encodeURIComponent(figureSvg(...of))}`;
  expect(drawn).toEqual([
    picture("lead", "working", true),
    picture("researcher", "working", true),
  ]);
});

it("keeps old numbers when a later read fails, and says that they are old", async () => {
  let isDown = false;
  const slot = await render({
    accounts: () => {
      if (isDown) throw new Error("down");
      return [account()];
    },
  });
  const limits = card(slot, "Usage limits");
  await limits.findByText("28%");
  isDown = true;
  await wait(61_000);
  await limits.findByText(/may be out of date/u);
  limits.getByText("28%");
});

it("does not blame the provider when the chat's machine is not known", async () => {
  const unknown = await render({ rows: [row("me", { host: null })], accounts: [] });
  await unknown.findByText("No limits known for this chat's machine.");
  cleanup();
  const known = await render({ accounts: [] });
  await known.findByText("This provider reports no limits.");
});

it("shows the limits of an account that nobody uses as well", async () => {
  // As the pool reports one: the short window begins with the next message.
  const [fiveHours] = account().windows;
  const unused = account({
    id: "b",
    label: "spare@example.com",
    windows: [
      { ...fiveHours!, usedPercent: 0, resetsAt: null },
      {
        ...fiveHours!,
        id: "secondary",
        kind: "weekly",
        usedPercent: 0,
        resetsAt: NOW + 23 * 60 * MIN,
      },
    ],
  });
  const slot = await render({ accounts: [account(), unused] });
  const limits = card(slot, "Usage limits");
  const row = within((await limits.findByText("spare@example.com")).closest("li")!);
  const meters = row.getAllByRole("meter");
  expect(
    meters.map((meter) => [meter.ariaLabel, meter.getAttribute("aria-valuenow")]),
  ).toEqual([
    ["5 hours used", "0"],
    ["Week used", "0"],
  ]);
  row.getByText("not started");
  row.getByText("resets in 23 h");
  row.getByText("Max");
});

it("names a limit that is reached, and foretells nothing", async () => {
  const [fiveHours] = account().windows;
  // 60 % after one day of seven tells nothing about the other six.
  const week = {
    ...fiveHours!,
    id: "secondary",
    kind: "weekly",
    usedPercent: 60,
    resetsAt: NOW + 6 * 24 * 60 * MIN,
  };
  const opus = { ...week, id: "weekly:opus", label: "Weekly · opus", model: "opus", usedPercent: 100 };
  const slot = await render({
    accounts: [
      account({ windows: [fiveHours!, week, opus] }),
      account({ id: "b", label: "spare@example.com", windows: [fiveHours!, week] }),
    ],
  });
  const limits = card(slot, "Usage limits");
  await limits.findByText("Limit reached: Weekly · opus");
  expect(limits.getAllByText(/limit reached/iu)).toHaveLength(1);
  expect(limits.queryByText(/pace|lasts|full in/iu)).toBeNull();
});

it("says why there are no numbers", async () => {
  const slot = await render({
    accounts: [
      account({ id: "a", windows: [], problem: "Sign-in has expired" }),
      account({ id: "b", windows: [] }),
    ],
  });
  const limits = card(slot, "Usage limits");
  await limits.findByText("Sign-in has expired");
  limits.getByText("No limits reported");
});

it("offers another try when a read fails", async () => {
  let isDown = true;
  const slot = await render({
    crew: () => {
      if (isDown) throw new Error("down");
      return chat();
    },
  });
  const crew = card(slot, "This chat");
  const again = await crew.findByRole("button", { name: "Try again" });
  isDown = false;
  fireEvent.click(again);
  await waitFor(() => crew.getByText("Main agent"));
});

it("works in an archived chat, which the sidebar does not list", async () => {
  const slot = await render({
    rows: [],
    threads: {
      me: {
        status: "ready",
        thread: { id: "me", providerId: "claude-code", status: "idle" },
      },
    } as never,
    crew: chat({
      lead: lead({ endedAt: NOW - MIN, outcome: "done", activity: null }),
    }),
  });
  const crew = slot.getByRole("region", { name: "This chat" });
  // The turn took from five minutes ago to one minute ago.
  await waitFor(() =>
    expect(crew.textContent).toContain("Ready · last turn took 4:00"),
  );
});

it("says so when there is no such chat", async () => {
  const slot = await render({ rows: [] });
  slot.getByText("This chat could not be found.");
  expect(slot.inspection.rpcCalls).toEqual([]);
});
