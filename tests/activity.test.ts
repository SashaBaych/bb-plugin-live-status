import { describe, expect, it } from "vitest";
import type { EventItem } from "../src/activity.js";
import { clip, describeItem, describeTool, reportLine } from "../src/activity.js";
import { command, fileRead } from "./events.js";

const item = (value: object): EventItem => value as unknown as EventItem;

describe("describeItem", () => {
  it.each([
    ["npm test", "npm test"],
    ["cd /work && npm test", "npm test"],
    ['cd "/my work" ; npm test', "npm test"],
    ["cd /work\nnpm test", "npm test"],
    ["S=abc; cd /work && npm   test", "npm test"],
    ["CI=1 npm test", "CI=1 npm test"],
    ["X=$(date); echo $X", "X=$(date); echo $X"],
    ["cd /work", "cd /work"],
    ["cdk deploy && ls", "cdk deploy && ls"],
  ])("reads the command %j as %j", (text, detail) => {
    expect(describeItem(command("c", text), 5)).toEqual({
      kind: "tool",
      label: "Running command",
      detail,
      since: 5,
    });
  });

  it("prefers bb's own words", () => {
    expect(describeItem(fileRead("f", "/deep/down/a.ts"), 1)).toMatchObject({
      label: "Reading file",
      detail: "a.ts",
    });
  });

  it("manages without them", () => {
    expect(
      describeItem(item({ type: "webSearch", id: "w", queries: ["a", "b"] }), 1),
    ).toMatchObject({ label: "Searching the web", detail: "a, b" });
    expect(
      describeItem(item({ type: "toolCall", id: "t", tool: "mcp__my_db__run_query" }), 1),
    ).toMatchObject({ label: "my db: run query", detail: null });
    expect(
      describeItem(item({ type: "brandNewKind", id: "n" }), 1),
    ).toMatchObject({ label: "Working", detail: null });
  });

  it("stays quick on a command full of blank lines", () => {
    const start = performance.now();
    describeItem(command("c", `cd a${"\n ".repeat(100_000)}`), 1);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("describeTool", () => {
  it.each([
    ["Bash", "npm test", "Running command", "npm test"],
    ["Bash", "cd /work && npm test", "Running command", "npm test"],
    // Cut off before the command itself: the folder alone says nothing.
    ["Bash", "cd /a/very/long/pa…", "Running command", null],
    ["Read", undefined, "Reading file", null],
    ["mcp__my_db__run_query", null, "my db: run query", null],
    ["SomethingNew", "abc", "SomethingNew", "abc"],
  ])("%s with %j is %j, %j", (name, summary, label, detail) => {
    expect(describeTool(name, summary, 7)).toEqual({
      kind: "tool",
      label,
      detail,
      since: 7,
    });
  });
});

describe("clip", () => {
  it("never splits an emoji", () => {
    expect(clip("ab👍👍👍", 4)).toBe("ab👍…");
    expect(clip("ab👍👍", 4)).toBe("ab👍👍");
  });
});

describe("reportLine", () => {
  it.each([
    ["All 12 tests pass.\nDetails follow.", "All 12 tests pass."],
    ["# Report\n\n- **Fixed** the `parser`", "Fixed the parser"],
    ["1. Первое\n2. Второе", "Первое"],
    ["---\n\nIt works", "It works"],
    ['{"ok":true}', null],
    ["[1, 2]", null],
    ["Async agent launched successfully.", null],
    ["", null],
    [undefined, null],
  ])("of %j is %j", (text, line) => {
    expect(reportLine(text)).toBe(line);
  });
});
