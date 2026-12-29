// What is done, under way and still to come, below the figure it belongs to.
import { useState } from "react";
import type { Plan } from "../contract.js";
import { TextButton } from "./Card.js";
import { useShade } from "./hooks.js";
import { BLUE, GREEN, RED, type Tone } from "./tones.js";
import { planView, type StepView } from "./view.js";

const MARK: Record<StepView["state"], { sign: string; tone?: Tone }> = {
  done: { sign: "✓", tone: GREEN },
  active: { sign: "●", tone: BLUE },
  next: { sign: "○" },
  failed: { sign: "✗", tone: RED },
  dropped: { sign: "–" },
};

function StepRow({ step }: { step: StepView }) {
  const shade = useShade();
  const { sign, tone } = MARK[step.state];
  const isActive = step.state === "active";
  return (
    <li className="flex gap-2">
      <span
        role="img"
        aria-label={step.label}
        className="w-3 shrink-0 text-center"
        style={tone && { color: shade(tone) }}
      >
        {sign}
      </span>
      <span
        className={`min-w-0 flex-1 line-clamp-2 ${isActive ? "font-medium text-foreground" : ""}`}
        title={step.title}
      >
        {step.title}
        {step.note && <span className="font-normal text-muted-foreground"> · {step.note}</span>}
      </span>
      {step.clock && <span className="shrink-0 tabular-nums">{step.clock}</span>}
    </li>
  );
}

export function Steps({
  plan,
  noun,
  isRunning,
  foldsWhenOver = false,
  now,
}: {
  plan: Plan;
  noun: "steps" | "phases";
  isRunning: boolean;
  /** Shows no more than the count once all is done and nobody at work. */
  foldsWhenOver?: boolean;
  /** Null when nobody can know how long a step has gone on. */
  now: number | null;
}) {
  const shade = useShade();
  const [isOpen, setIsOpen] = useState(false);
  const { done, isOver, rows, ...view } = planView(plan, isRunning, now);
  const folded = foldsWhenOver && isOver && !isRunning ? [] : view.folded;
  const shown = isOpen ? rows : folded;
  return (
    <div className="mt-1.5 space-y-1 text-xs leading-snug text-muted-foreground">
      <div className="flex items-center gap-2">
        <div aria-hidden className="flex min-w-0 flex-1 gap-0.5">
          {rows.map(({ state }, i) => {
            const { tone } = MARK[state];
            return (
              <span
                key={i}
                className="h-1 min-w-0 flex-1 rounded-full bg-muted"
                style={tone && { backgroundColor: shade(tone) }}
              />
            );
          })}
        </div>
        <span className="shrink-0 tabular-nums">
          {done} of {rows.length} {noun} done
          {plan.isEarlier && ", from earlier"}
        </span>
      </div>
      {shown.length > 0 && (
        <ol className="space-y-0.5">
          {shown.map((step, i) => (
            <StepRow key={i} step={step} />
          ))}
        </ol>
      )}
      {folded.length < rows.length && (
        <TextButton isExpanded={isOpen} onClick={() => setIsOpen((was) => !was)}>
          {isOpen ? `Show fewer ${noun}` : `Show all ${rows.length} ${noun}`}
        </TextButton>
      )}
    </div>
  );
}
