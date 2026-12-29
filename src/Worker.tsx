// One figure with what it is doing beside it.
import { memo, type ReactNode } from "react";
import { figureSvg, TILE, type Mood } from "./figure.js";
import { useShade } from "./hooks.js";
import { ROLE, type Role } from "./roles.js";
import type { WorkerView } from "./view.js";

const TONE: Partial<Record<Mood, readonly [string, string]>> = {
  asking: ["#a36500", "#f2bc4b"],
  done: ["#1b7f53", "#5fcb98"],
  failed: ["#c03631", "#f58a84"],
};

// As a picture of its own, the figure keeps its styles out of bb's page.
const Figure = memo(function Figure({
  role,
  mood,
  isMoving,
}: {
  role: Role;
  mood: Mood;
  isMoving: boolean;
}) {
  const svg = figureSvg(role, mood, isMoving);
  return (
    <img
      src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
      alt=""
      draggable={false}
      width={TILE.width}
      height={TILE.height}
    />
  );
});

export function Worker({
  role,
  view,
  title,
  subtitle,
  isMoving,
}: {
  role: Role;
  view: WorkerView;
  title: string;
  subtitle: ReactNode;
  isMoving: boolean;
}) {
  const shade = useShade();
  const accent = shade(ROLE[role].color);
  const tone = TONE[view.mood];
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div
        className="shrink-0 overflow-hidden rounded-lg"
        style={{
          width: TILE.width,
          height: TILE.height,
          backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`,
        }}
      >
        <Figure role={role} mood={view.mood} isMoving={isMoving} />
      </div>
      <div className="min-w-0 flex-1 text-xs leading-snug">
        <div className="flex items-baseline gap-2">
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
            title={title}
          >
            {title}
          </span>
          {view.clock !== null && (
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {view.clock}
            </span>
          )}
        </div>
        <div className="truncate" style={{ color: accent }}>
          {subtitle}
        </div>
        <div
          className="truncate text-muted-foreground"
          title={view.detail ?? undefined}
        >
          <span
            className={tone ? "font-medium" : "text-foreground"}
            style={tone && { color: shade(tone) }}
          >
            {view.label}
          </span>
          {view.detail !== null && ` · ${view.detail}`}
        </div>
      </div>
    </div>
  );
}
