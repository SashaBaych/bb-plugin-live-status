// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { figureSvg, type Mood } from "../src/figure.js";
import { ROLE, roleOf, type Role } from "../src/roles.js";

const MOODS: Mood[] = [
  "working",
  "thinking",
  "coffee",
  "asking",
  "done",
  "failed",
  "asleep",
];
const ROLES = Object.keys(ROLE) as Role[];

describe("figureSvg", () => {
  // An image with one unclosed tag shows as a broken picture.
  it.each(ROLES)("draws a sound picture of the %s in every mood", (role) => {
    const pictures = MOODS.flatMap((mood) =>
      [true, false].map((isMoving) => figureSvg(role, mood, isMoving)),
    );
    for (const svg of pictures) {
      const { documentElement } = new DOMParser().parseFromString(svg, "image/svg+xml");
      expect(documentElement.localName).toBe("svg");
      expect(documentElement.querySelector("parsererror")).toBeNull();
      expect(svg).not.toMatch(/undefined|NaN|<script|href=/u);
    }
    // Each mood looks its own way.
    expect(new Set(pictures).size).toBe(pictures.length);
  });

  it("holds still when asked to", () => {
    expect(figureSvg("lead", "working", true)).toContain("@keyframes");
    expect(figureSvg("lead", "working", false)).not.toContain("animation");
  });
});

describe("roleOf", () => {
  it.each<[string, string | null, Role]>([
    ["Find the parser", null, "researcher"],
    ["Fix the login bug", null, "programmer"],
    ["Review code for bugs", null, "programmer"],
    ["verify:batch-2", null, "tester"],
    ["Проверить перевод и текст", null, "writer"],
    ["Исследовать рынок", null, "researcher"],
    ["Anything at all", "Explore", "researcher"],
    ["Fix the login bug", "Plan", "planner"],
    ["Say hello", "general-purpose", "assistant"],
    ["", null, "assistant"],
  ])("takes %j (%s) for the %s", (title, type, role) => {
    expect(roleOf(title, type)).toBe(role);
  });

  it("matches words from their beginning only", () => {
    // "latest" holds "test", "decode" holds "code".
    expect(roleOf("latest", null)).toBe("assistant");
    expect(roleOf("decode", null)).toBe("assistant");
  });
});
