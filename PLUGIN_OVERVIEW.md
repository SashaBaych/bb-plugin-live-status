A side tab for every chat. Each agent is a small animated figure, dressed for the trade its task sounds like: a researcher, a programmer, a tester.

## What you get

- **Usage limits.** Every account the chat can draw on, used or not: how much is used and when it resets.
- **This chat.** The main agent and every subagent and workflow worker it launched, what each is doing now and for how long. Finished ones fold into a list with the first line of their answer.
- **What is still to come.** The phases of a running workflow and the steps an agent has set itself: which are done, which is under way, which are left, and how long each took.
- **Other chats.** Your other chats at work and how many of their steps are done. Those that wait for your answer come first, and a click opens the chat.

## How it works

The tab reads what bb already records. It writes to no chat and contacts no outside service itself. It adds nothing to any prompt, unless you switch on **Ask Claude for step lists** in its settings: Claude Code's newer models keep no list of steps by default, and this gives new chats the tool for it and a short instruction. While it is open, it asks bb for the usage limits once a minute, and bb may then fetch them anew from the provider.

It does not guess how long a task or a limit will last.

## Requirements

- bb 0.52.1 or newer. The plugin uses bb functions marked experimental, so a bb update can break it.
- For the limits, a provider that reports them to bb. With Account Pooler, the tab lists the accounts in the pool; without it, the account signed in on the machine.
- It was made with Claude Code chats. Codex subagents have only been checked in tests.

## Credits

The idea and the figures come from [Claude Live Status](https://github.com/kromminga15-prog/Claude-Live-Status) and [busy-clawd](https://github.com/samyin999/busy-clawd). The figures show Clawd, who belongs to Anthropic. This is a fan-made plugin, not made, endorsed or supported by Anthropic.
