---
name: nirlo-inbox
description: Send a short summary of finished work to the user's Nirlo Mission Inbox, and look up past missions. Use when a task ends, when a scheduled job ends, or when the user asks to save or find a mission.
version: 2.0.0
license: MIT
---

# Nirlo Mission Inbox for Hermes

With this skill, Hermes sends a short summary of its finished work to your **Mission Inbox** on https://nirlo.app/missions. You see what your agent did in one place, next to your other agents.

This guide is for [Hermes Agent](https://github.com/NousResearch/hermes-agent).

## Setup

### 1. Create a key

1. In Nirlo, open **Settings → Connections → Agent keys**.
2. Name the key and click **Create a key**. Copy it now: it is shown once.
3. On the machine that runs Hermes, add this line to `~/.hermes/.env`:

   ```bash
   NIRLO_API_KEY=qak_your_key_here
   ```

Never paste the key in a chat with your agent.

### 2. Connect Hermes to Nirlo

Add this to `~/.hermes/config.yaml`. If the file already has an `mcp_servers` section, add only the `nirlo` part to it.

```yaml
mcp_servers:
  nirlo:
    url: "https://nirlo.app/api/agent/mcp"
    headers:
      Authorization: "Bearer ${NIRLO_API_KEY}"
```

If you run your own Nirlo server, use its address instead of `https://nirlo.app`.

With this setting, Hermes can also read the titles of your Nirlo chats and the summaries sent by your other agents. To let it send only, add these two lines under `nirlo`, at the level of `url`:

```yaml
    tools:
      include: [send_session]
```

### 3. Check the connection

```bash
hermes mcp test nirlo
```

You should see `Connected` and the list of Nirlo tools.

### 4. Install the skill

```bash
hermes skills install https://raw.githubusercontent.com/tovrr/quill-ai/main/src/lib/integrations/hermes-skill/SKILL.md
```

Then start a new Hermes session. In a session that is already open, type `/reload-mcp`.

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
| `list_missions` | Lists your Nirlo chats and the summaries sent by your agents |
| `get_mission` | Shows one mission by its ID |
| `new_chat_url` | Gives the link to open a new Nirlo chat |

## If something goes wrong

| What you see | What to do |
|--------------|------------|
| `hermes mcp test nirlo` stops after 30 seconds | The key is usually wrong or revoked. Check `NIRLO_API_KEY` in `~/.hermes/.env`, or create a new key |
| `No MCP servers configured` | `mcp_servers` must hold `nirlo:` as in step 2, not a list that starts with `- name:` |
| The connection works, but nothing appears | Ask Hermes to "send a summary of this session to Nirlo", then reload the Mission Inbox |

To disconnect Hermes, revoke the key in **Settings → Connections → Agent keys**.
