// The trade an agent seems to work in, which dresses its figure. A guess from
// words, after Claude Live Status (MIT, see licenses/claude-live-status.txt).

export type Role =
  | "lead"
  | "researcher"
  | "programmer"
  | "tester"
  | "planner"
  | "designer"
  | "artist"
  | "sound"
  | "writer"
  | "analyst"
  | "gamedev"
  | "technician"
  | "assistant";

type Pair = readonly [light: string, dark: string];

export const ROLE: Record<Role, { name: string; color: Pair }> = {
  lead: { name: "Main agent", color: ["#b94f29", "#f0906b"] },
  researcher: { name: "Researcher", color: ["#12806f", "#58c9b6"] },
  programmer: { name: "Programmer", color: ["#2472c8", "#74b3f2"] },
  tester: { name: "Tester", color: ["#1b7f53", "#5fcb98"] },
  planner: { name: "Planner", color: ["#a36500", "#f2bc4b"] },
  designer: { name: "Designer", color: ["#a8437f", "#ec92c5"] },
  artist: { name: "Graphic artist", color: ["#66770f", "#c3d45a"] },
  sound: { name: "Sound engineer", color: ["#94551a", "#e0a56a"] },
  writer: { name: "Writer", color: ["#6a5fd8", "#aba4ff"] },
  analyst: { name: "Data analyst", color: ["#1b7fa6", "#66c3e6"] },
  gamedev: { name: "Game developer", color: ["#8a3fc4", "#cf9cf5"] },
  technician: { name: "Technician", color: ["#5d6470", "#aab2bf"] },
  assistant: { name: "Assistant", color: ["#b94f29", "#f0906b"] },
};

/** Words that begin with one of these, in any script. */
const at = (words: string): RegExp =>
  new RegExp(`(?<!\\p{L})(?:${words})`, "giu");

// Of two trades that fit equally well, the one further up wins.
const WORDS: readonly (readonly [Role, RegExp])[] = [
  ["gamedev", at("game|unreal|blueprint|unity|godot|roblox|npc\\b|игр")],
  ["artist", at("graphic|logo|icon|svg|illustr|texture|sprite|photo|draw|picture|image|рис|иконк")],
  ["sound", at("audio|sound|music|voice|звук|музык")],
  ["designer", at("design|ui\\b|ux\\b|css|layout|colou?r|animation|styl|frontend|дизайн")],
  ["tester", at("test|review|verif|audit|check|valid|security|qa\\b|refut|тест|провер")],
  ["planner", at("plan|architect|concept|strateg|roadmap|план|архитект")],
  ["analyst", at("data\\b|csv|excel|sql|statistic|metric|analy|chart|diagram|table|данн|анализ|метрик")],
  ["writer", at("docs?\\b|document|readme|text|translat|report|summar|article|changelog|spec\\b|текст|перевод|документ")],
  ["technician", at("deploy|server|install|build|docker|git\\b|setup|config|pipeline|hook|migrat|настро|сборк")],
  ["researcher", at("search|find|research|explor|map\\b|web\\b|fetch|source|read\\b|investigat|hunt|locat|поиск|найти|исслед")],
  ["programmer", at("implement|refactor|code|bug|fix|feature|function|script|api\\b|modul|код|баг|исправ")],
];

/** What some kinds of agent do, whatever their task is called. */
const BY_TYPE: Record<string, Role> = {
  explore: "researcher",
  "web-fetch": "researcher",
  plan: "planner",
  "code-reviewer": "tester",
};

export function roleOf(title: string, type: string | null): Role {
  const known = BY_TYPE[type?.toLowerCase() ?? ""];
  if (known) return known;
  let best: Role = "assistant";
  let most = 0;
  for (const [role, words] of WORDS) {
    const score = title.match(words)?.length ?? 0;
    if (score > most) [best, most] = [role, score];
  }
  return best;
}
