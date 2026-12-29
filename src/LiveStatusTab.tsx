import { useMemo } from "react";
import {
  experimental_useSidebarThreads,
  experimental_useTabVisible,
  experimental_useThread,
} from "@get-bb/plugin-sdk/app";
import { Note } from "./Card.js";
import { CrewCard } from "./CrewCard.js";
import { useNow, useReducedMotion } from "./hooks.js";
import { LimitsCard } from "./LimitsCard.js";
import { OthersCard } from "./OthersCard.js";
import { chatState } from "./view.js";

export function LiveStatusTab({ threadId }: { threadId: string }) {
  // bb keeps a closed panel's tab mounted: rest while nobody looks.
  const isVisible = experimental_useTabVisible();
  const isMoving = !useReducedMotion() && isVisible;
  const now = useNow(isVisible);
  const { status, thread } = experimental_useThread(threadId);
  const sidebar = experimental_useSidebarThreads();
  // The sidebar's row knows more, but an archived chat has none.
  const row = sidebar.threads.find(({ id }) => id === threadId);

  const threadStatus = row?.status ?? thread?.status ?? "idle";
  const isAsking = row?.hasPendingInteraction ?? false;
  const backgroundCount = row ? row.activity.backgroundAgents + row.activity.workflows : 0;
  const runtimeStatus = row?.runtimeStatus;
  const chat = useMemo(
    () => chatState(threadStatus, isAsking, backgroundCount, runtimeStatus),
    [threadStatus, isAsking, backgroundCount, runtimeStatus],
  );
  const providerId = row?.providerId ?? thread?.providerId;
  if (!providerId) {
    return (
      <Note>{status === "loading" ? "Loading…" : "This chat could not be found."}</Note>
    );
  }
  const hostId = row?.host?.id ?? null;
  return (
    <div className="space-y-3">
      <LimitsCard
        threadId={threadId}
        providerId={providerId}
        hostId={hostId}
        isVisible={isVisible}
        now={now}
      />
      <CrewCard
        // A chat's open list is its own.
        key={threadId}
        threadId={threadId}
        chat={chat}
        isVisible={isVisible}
        isMoving={isMoving}
        now={now}
      />
      <OthersCard
        sidebar={sidebar}
        threadId={threadId}
        hostId={hostId}
        isVisible={isVisible}
        isMoving={isMoving}
        now={now}
      />
    </div>
  );
}
