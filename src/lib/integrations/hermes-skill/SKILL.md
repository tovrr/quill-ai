---
name: nirlo-inbox
description: Send a short summary of finished work to the user's Nirlo Mission Inbox, and look up past missions. Use when a task ends, when a scheduled job ends, or when the user asks to save or find a mission.
version: 2.0.0
license: MIT
---

# Nirlo Mission Inbox

Send a short summary of finished work to the user's Mission Inbox on https://nirlo.app/missions, with the tools of the `nirlo` MCP server.

If `send_session` is missing, tell the user to follow the Nirlo setup guide for Hermes. Do not ask for the key. The other tools are optional: the user may have left them out on purpose.

## When to send a summary

Call the Nirlo tool `send_session` once when:

- a task is finished;
- a scheduled job ends;
- the user asks to save or log the work.

Do not call it for small talk, for steps in the middle of a task, or twice for the same work.

Fields:

- `title`: what was done, in one line.
- `source`: always `hermes`.
- `summary`: the result in a few sentences, 2,000 characters at most.
- `sourceId` (optional): the Hermes session ID.
- `externalUrl` (optional): a link to the result.

Never put a password, a key, the content of a file or a customer's personal data in these fields.

If the call fails, tell the user in one line and go on. Do not retry in a loop.

## Tools

| Tool | What it does |
|------|--------------|
| `send_session` | Adds a summary to the Mission Inbox |
| `list_missions` | Lists the Nirlo chats and the summaries sent by agents |
| `get_mission` | Shows one mission by its ID |
| `new_chat_url` | Gives the link to open a new Nirlo chat |
