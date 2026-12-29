# Live Status

A side tab in every bb chat that shows who is working and on what. Each worker
is a small animated figure, dressed for the trade its task sounds like.

![The tab with example data](screenshots/dark.webp)

- **Usage limits.** The accounts this chat draws on: how much is used and when it
  resets.
- **This chat.** The main agent and every subagent, workflow and workflow
  worker it launched: what each is doing now and for how long. Finished ones
  fold into a list, with the first line of their answer when it is text.
  Workflows and workers that return data show none.
- **What is still to come.** Below a running workflow its phases, and below an
  agent the steps it has set itself: which are done, which is under way, which
  are left, and how long each took.
- **Other chats.** Your other chats at work, with how many of their steps are
  done. Those that wait for your answer come first; a click opens the chat.

The plugin writes to no chat and contacts no outside service itself. It adds
nothing to any prompt either, unless you switch on step lists (see below). For
the usage limits it asks bb once a minute while the tab is open, and bb may then
fetch them anew from the provider.

## Step lists

A workflow announces its phases by itself. Steps are only there when an agent
keeps a list of them, and Claude Code's newer models keep none by default. The
plugin's setting **Ask Claude for step lists** changes that:

```sh
bb plugin config live-status set stepLists true
```

It is off at first, because it changes what Claude is told. When it is on, every
new Claude Code chat gets

- Claude Code's own to-do tool, `TodoWrite`, by way of the variables
  `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` and `CLAUDE_CODE_ENABLE_TASKS=0`
  ([documentation](https://code.claude.com/docs/en/tools-reference#task-tool-availability)).
  On models that have Claude Code's newer task tools by default, it takes their
  place;
- a short instruction to write such a list before work of several steps and to
  keep it current. You can read it at the top of `server.ts`.

Start a new chat to see steps: one that is already open gets the tool, but not
the instruction. Switch the setting off, and chats begun with it lose the tool
but keep the instruction until Claude Code compacts them. Only the chat's own
agent is asked for a list, not its subagents.

This costs about 300 tokens for the instruction and the tool, and one short call
each time the list changes. The list is what Claude says about its own work: it
can forget to update it, or tick off two steps at once. Then the time of a step
is missing.

## What it does not show

- **Time left or percent done.** No agent reports either, and a guess from
  earlier runs is too far off to be of use.
- **How long a limit will last.** That depends on what you do next, and an
  average of the past misleads after a break or a burst of work.
- **Which account a chat uses, with the Account Pooler plugin.** bb does not
  tell plugins, so all accounts in the pool are listed. Without that plugin you
  see the account signed in on the chat's machine.
- **Shell commands left running in the background.** Only agents count as work.

## Install

In bb, open the Plugins page, choose **Install from source** and paste:

```
git:https://github.com/SashaBaych/bb-plugin-live-status.git@^0.1.0
```

Or do it in a terminal. Outside bb this needs the `bb` command, which you install
under Settings → General → Command line.

```sh
bb plugin install "git:https://github.com/SashaBaych/bb-plugin-live-status.git@^0.1.0"
```

Then open a chat, open the panel on its right and pick the robot, **Live
status**. `bb plugin update live-status` fetches the newest 0.1.x version, and
`bb plugin remove live-status` takes the plugin out.

It needs bb 0.52.1 or newer. It relies on bb functions marked `experimental_`, so
a bb update can break it. It was made with Claude Code chats; Codex subagents
have only been checked in tests.

## Develop

```sh
git clone https://github.com/SashaBaych/bb-plugin-live-status.git
cd bb-plugin-live-status
npm install --ignore-scripts
bb plugin install .
```

bb then runs the plugin from this folder, so deleting or moving the folder
breaks it. If you installed it from GitHub before, remove that one first. After a
change, run `npm test`, `npm run typecheck`, `bb plugin build` and
`bb plugin reload live-status`.

`contract.ts` holds everything the server answers; `src/crew.ts` turns a chat's
events into its agents and `src/plan.ts` into steps and phases; `src/view.ts`
turns those into words and moods.

## Licence and credits

MIT, see `LICENSE`. It builds on the work of others, whose code is under MIT
too:

- The idea, the figures, the trades and how they are guessed, the colour levels
  of the limits, timing a step by when its state changes and some of the wording
  are from
  [Claude Live Status](https://github.com/kromminga15-prog/Claude-Live-Status)
  (`licenses/claude-live-status.txt`), which in turn includes
  [busy-clawd](https://github.com/samyin999/busy-clawd)
  (`licenses/busy-clawd.txt`).
- How bb's events are read and turned into agents is derived from
  [Ideal Subagents](https://github.com/idealatom/bb-plugin-ideal-subagents) and
  [Subagents Inspector](https://github.com/aggracer55/bb-plugin-subagents-inspector)
  (`licenses/ideal-subagents.txt`).

The figures show Clawd. The MIT licence covers the code that draws them, not the
character: Clawd belongs to Anthropic. This is a fan-made plugin, not made,
endorsed or supported by Anthropic.
