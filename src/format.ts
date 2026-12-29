// Times and limits as a person reads them. The limits' levels are from
// Claude Live Status (MIT, see licenses/claude-live-status.txt).
import type { LimitWindow } from "../contract.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** A running clock: "0:07", "7:17", "1:02:03". */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / SECOND));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** A stretch of time still ahead: "12 min", "3 h 5 min", "23 h", "4 d 2 h". */
export function ahead(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 10) return `${hours} h ${minutes % 60} min`;
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

const WINDOW_NAME: Record<string, string> = {
  "five-hour": "5 hours",
  daily: "Day",
  weekly: "Week",
};

export interface WindowView {
  id: string;
  name: string;
  percent: number;
  level: "low" | "mid" | "high";
  /** "resets in 3 h 12 min". */
  reset: string;
}

/** A window whose reset has passed since it was measured is empty again. */
function usedAt({ usedPercent, resetsAt }: LimitWindow, now: number): number {
  return resetsAt !== null && resetsAt <= now ? 0 : usedPercent;
}

export function windowView(window: LimitWindow, now: number): WindowView {
  const { id, kind, label, model, resetsAt } = window;
  const used = usedAt(window, now);
  // 100 % only once the limit is really reached.
  const percent = used < 100 ? Math.min(99, Math.round(used)) : 100;
  return {
    id,
    // A model's window shares its kind with the one for all models.
    name: (model === null ? WINDOW_NAME[kind] : undefined) ?? label,
    percent,
    level: percent >= 85 ? "high" : percent >= 65 ? "mid" : "low",
    reset:
      resetsAt === null
        ? used === 0
          ? "not started"
          : "reset unknown"
        : resetsAt <= now
          ? "just reset"
          : `resets in ${ahead(resetsAt - now)}`,
  };
}
