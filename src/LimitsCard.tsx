import { useEffect } from "react";
import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { rpcContract, type Account } from "../contract.js";
import { Card, Note, ReadError } from "./Card.js";
import { windowView, type WindowView } from "./format.js";
import { useShade } from "./hooks.js";

const LEVEL = {
  low: ["#1b7f53", "#5fcb98"],
  mid: ["#a36500", "#f2bc4b"],
  high: ["#c03631", "#f58a84"],
} as const;

const REFRESH_MS = 60_000;

// Name, bar, percent and reset, in line with those of the other accounts.
const COLUMNS =
  "grid-cols-[minmax(0,max-content)_minmax(2.5rem,1fr)_auto_auto] gap-x-2.5";
const ROW = "col-span-full grid grid-cols-subgrid";

function Window({ view }: { view: WindowView }) {
  const color = useShade()(LEVEL[view.level]);
  return (
    <div className={`${ROW} items-center`}>
      <span className="truncate text-foreground" title={view.name}>
        {view.name}
      </span>
      <div
        role="meter"
        aria-label={`${view.name} used`}
        aria-valuenow={view.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${view.percent}%`, backgroundColor: color }}
        />
      </div>
      <span className="text-right font-semibold tabular-nums" style={{ color }}>
        {view.percent}%
      </span>
      <span className="whitespace-nowrap text-muted-foreground">{view.reset}</span>
    </div>
  );
}

function AccountRow({ account, now }: { account: Account; now: number }) {
  const shade = useShade();
  const views = account.windows.map((window) => windowView(window, now));
  const reached = views.filter(({ percent }) => percent >= 100);
  return (
    <li className={`${ROW} gap-y-0.5`}>
      <div className="col-span-full flex items-baseline justify-between gap-2 text-muted-foreground">
        <span className="min-w-0 truncate" title={account.label}>
          {account.label}
        </span>
        <span className="shrink-0">{account.plan}</span>
      </div>
      {views.map((view) => (
        <Window key={view.id} view={view} />
      ))}
      {views.length === 0 && (
        <div className="col-span-full">
          <Note>{account.problem ?? "No limits reported"}</Note>
        </div>
      )}
      {reached.length > 0 && (
        <div
          className="col-span-full font-medium"
          style={{ color: shade(LEVEL.high) }}
        >
          Limit reached: {reached.map(({ name }) => name).join(", ")}
        </div>
      )}
    </li>
  );
}

export function LimitsCard({
  threadId,
  providerId,
  hostId,
  isVisible,
  now,
}: {
  threadId: string;
  providerId: string;
  hostId: string | null;
  isVisible: boolean;
  now: number;
}) {
  const { data, error, refetch } = experimental_useRpcQuery({
    contract: rpcContract,
    method: "limits",
    input: { threadId, providerId, hostId },
    enabled: isVisible,
  });
  // Nothing announces a changed limit, so look again now and then.
  useEffect(() => {
    if (!isVisible) return;
    const timer = setInterval(() => void refetch(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [isVisible, refetch]);

  const accounts = data?.accounts ?? [];
  return (
    <Card
      title="Usage limits"
      note={accounts.length > 1 ? `${accounts.length} accounts` : null}
    >
      {accounts.length > 0 ? (
        <ul className={`grid ${COLUMNS} gap-y-2 text-xs`}>
          {accounts.map((account) => (
            <AccountRow key={account.id} account={account} now={now} />
          ))}
        </ul>
      ) : (
        !error && (
          <Note>
            {!data
              ? "Reading limits…"
              : hostId === null
                ? "No limits known for this chat's machine."
                : "This provider reports no limits."}
          </Note>
        )
      )}
      {error && <ReadError hasOldData={!!data} onRetry={() => void refetch()} />}
    </Card>
  );
}
