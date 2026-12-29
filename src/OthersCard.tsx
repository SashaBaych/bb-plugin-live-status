import {
  experimental_useRpcKeyedQuery,
  useBbNavigate,
  type PluginSidebarThreadsState,
} from "@get-bb/plugin-sdk/app";
import { MAX_CHATS, rpcContract } from "../contract.js";
import { Card, Note } from "./Card.js";
import { roleOf } from "./roles.js";
import { chatState, isAtWork, leadView } from "./view.js";
import { Worker } from "./Worker.js";

export function OthersCard({
  sidebar: { status, threads, projects },
  threadId,
  hostId,
  isVisible,
  isMoving,
  now,
}: {
  sidebar: PluginSidebarThreadsState;
  threadId: string;
  hostId: string | null;
  isVisible: boolean;
  isMoving: boolean;
  now: number;
}) {
  const navigate = useBbNavigate();
  const working = threads
    .filter(({ id, isHidden, isArchived }) => id !== threadId && !isHidden && !isArchived)
    .map((thread) => ({
      thread,
      chat: chatState(
        thread.status,
        thread.hasPendingInteraction,
        thread.activity.backgroundAgents + thread.activity.workflows,
        thread.runtimeStatus,
      ),
    }))
    .filter(({ chat }) => isAtWork(chat))
    // Whoever waits for the user comes first, then whoever began last.
    .sort(
      (a, b) =>
        Number(b.chat.isAsking) - Number(a.chat.isAsking) ||
        b.thread.experimental_statusChangedAt - a.thread.experimental_statusChangedAt,
    );
  const shown = working.slice(0, MAX_CHATS);
  const { data } = experimental_useRpcKeyedQuery({
    contract: rpcContract,
    method: "glances",
    keys: shown.map(({ thread }) => thread.id),
    enabled: isVisible,
  });
  const asking = working.filter(({ chat }) => chat.isAsking).length;

  return (
    <Card
      title="Other chats"
      note={[
        working.length > 0 && `${working.length} running`,
        asking > 0 && (asking === 1 ? "1 needs you" : `${asking} need you`),
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {shown.length === 0 ? (
        <Note>
          {status === "error"
            ? "Could not read your chats."
            : status === "loading"
              ? "Looking for running chats…"
              : "No other chat is running."}
        </Note>
      ) : (
        <ul className="space-y-1">
          {shown.map(({ thread, chat }) => {
            const glance = data?.[thread.id];
            const agents = glance?.runningCount ?? 0;
            const progress = glance?.progress;
            const project = projects.find(({ id }) => id === thread.projectId);
            // What changes comes first: a narrow panel cuts off the rest.
            const about = [
              progress ? `${progress.done} of ${progress.total} steps done` : null,
              agents > 0 && chat.isBusy ? `${agents} more at work` : null,
              project && !project.isPersonal ? project.name : null,
              thread.host && thread.host.id !== hostId ? thread.host.name : null,
            ].filter(Boolean);
            return (
              <li key={thread.id}>
                <a
                  href={thread.href}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    navigate.toThread(thread.id);
                  }}
                  className="-mx-1.5 block rounded-md px-1.5 py-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Worker
                    role={roleOf(thread.displayTitle, null)}
                    view={leadView(glance?.lead ?? null, chat, agents, now)}
                    title={thread.displayTitle}
                    subtitle={about.join(" · ") || "Chat"}
                    isMoving={isMoving}
                  />
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
