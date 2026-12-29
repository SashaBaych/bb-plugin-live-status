import { useMemo, useState } from "react";
import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { rpcContract, type Agent } from "../contract.js";
import { Card, Note, ReadError, TextButton } from "./Card.js";
import { ROLE, roleOf } from "./roles.js";
import { Steps } from "./Steps.js";
import { agentView, isAtWork, leadView, roster, type ChatState } from "./view.js";
import { Worker } from "./Worker.js";

function subtitleOf({ kind, title, type, parentTitle }: Agent): string {
  const who =
    kind === "workflow" ? "Workflow" : ROLE[roleOf(title, type)].name;
  return parentTitle ? `${who} · in ${parentTitle}` : who;
}

const isRunningAgent = ({ kind, outcome }: Agent): boolean =>
  kind === "subagent" && outcome === null;

const MARK = { done: "✓", failed: "✗", stopped: "–" } as const;

function FinishedRow({ agent, chat, now }: { agent: Agent; chat: ChatState; now: number }) {
  const view = agentView(agent, chat, now);
  return (
    <li className="flex gap-2 text-xs">
      <span aria-label={view.label} role="img" className="w-3 shrink-0 text-center text-muted-foreground">
        {MARK[agent.outcome ?? "stopped"]}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-foreground" title={agent.title}>
            {agent.title}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {view.clock}
          </span>
        </div>
        {agent.report && (
          <div className="line-clamp-2 text-muted-foreground" title={agent.report}>
            {agent.report}
          </div>
        )}
      </div>
    </li>
  );
}

export function CrewCard({
  threadId,
  chat,
  isVisible,
  isMoving,
  now,
}: {
  threadId: string;
  chat: ChatState;
  isVisible: boolean;
  isMoving: boolean;
  now: number;
}) {
  const { data, error, refetch } = experimental_useRpcQuery({
    contract: rpcContract,
    method: "chat",
    input: { threadId },
    enabled: isVisible,
  });
  const [isListOpen, setIsListOpen] = useState(false);
  const { present, finished } = useMemo(
    () => roster(data?.running ?? [], data?.finished ?? [], chat, now),
    [data, chat, now],
  );
  const running = present.filter(isRunningAgent).length;
  // Beyond what the server sends, agents are only counted.
  const unseenRunning = running > 0 ? data!.runningCount - running : 0;
  const unseenFinished = data ? data.finishedCount - data.finished.length : 0;
  const finishedCount = finished.length + unseenFinished;

  // Of a machine out of reach only what was last heard is known.
  const stepsNow = chat.isOffline ? null : now;
  // bb calls a chat active before its new turn is there to be read.
  const isLeadRunning =
    data?.lead.endedAt == null ? isAtWork(chat) : chat.backgroundCount > 0;

  const counts = [
    running > 0 && `${running + unseenRunning} at work`,
    finishedCount > 0 && `${finishedCount} finished`,
  ].filter(Boolean);
  return (
    <Card title="This chat" note={counts.join(" · ")}>
      {(data || !error) && (
        <ul className="space-y-2">
          <li>
            <Worker
              role="lead"
              view={leadView(data?.lead ?? null, chat, running + unseenRunning, now)}
              title={ROLE.lead.name}
              subtitle="Runs this chat"
              isMoving={isMoving}
            />
            {data?.plan && (
              <Steps
                plan={data.plan}
                noun="steps"
                isRunning={isLeadRunning}
                foldsWhenOver
                now={stepsNow}
              />
            )}
          </li>
          {present.map((agent) => (
            <li key={agent.id}>
              <Worker
                role={roleOf(agent.title, agent.type)}
                view={agentView(agent, chat, now)}
                title={agent.title}
                subtitle={subtitleOf(agent)}
                isMoving={isMoving}
              />
              {agent.plan && (
                <Steps
                  plan={agent.plan}
                  noun={agent.kind === "workflow" ? "phases" : "steps"}
                  isRunning={agent.outcome === null}
                  now={stepsNow}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <ReadError hasOldData={!!data} onRetry={() => void refetch()} />}
      {unseenRunning > 0 && <Note>and {unseenRunning} more at work</Note>}
      {finishedCount > 0 && (
        <div className="space-y-2">
          <TextButton
            isExpanded={isListOpen}
            onClick={() => setIsListOpen((isOpen) => !isOpen)}
          >
            {isListOpen ? "Hide" : "Show"} {finishedCount} finished
          </TextButton>
          {isListOpen && (
            <ul className="space-y-2">
              {finished.map((agent) => (
                <FinishedRow key={agent.id} agent={agent} chat={chat} now={now} />
              ))}
              {unseenFinished > 0 && (
                <li>
                  <Note>and {unseenFinished} earlier ones</Note>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
