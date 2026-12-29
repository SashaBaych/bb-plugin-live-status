import type { ReactNode } from "react";

export function Card({
  title,
  note,
  children,
}: {
  title: string;
  note?: string | null;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="space-y-2.5 rounded-lg border border-border bg-card p-3"
    >
      <header className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {note && (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {note}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

/** A line in place of content: loading, nothing there, or a failed read. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

export function ReadError({
  hasOldData,
  onRetry,
}: {
  hasOldData: boolean;
  onRetry: () => void;
}) {
  return (
    <Note>
      {hasOldData
        ? "Could not refresh this; it may be out of date."
        : "Could not read this."}{" "}
      <TextButton onClick={onRetry}>Try again</TextButton>
    </Note>
  );
}

export function TextButton({
  onClick,
  isExpanded,
  children,
}: {
  onClick: () => void;
  isExpanded?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={isExpanded}
      className="rounded text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {children}
    </button>
  );
}
