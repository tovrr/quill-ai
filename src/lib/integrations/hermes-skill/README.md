# Connect Hermes to Nirlo

Hermes sends a short summary of its finished work to your **Mission Inbox** on https://nirlo.app/missions. You see what your agent did in one place, next to your other agents.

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

This limit is in Hermes only: the key itself can still read these titles and summaries.

### 3. Check the connection

```bash
hermes mcp test nirlo
```

You should see `Connected` and the list of Nirlo tools.

### 4. Install the skill

```bash
hermes skills install https://raw.githubusercontent.com/tovrr/quill-ai/main/src/lib/integrations/hermes-skill/SKILL.md
```

Then start a new Hermes session: it loads the connection and the skill. A session that is already open does not have them yet.

## If something goes wrong

| What you see | What to do |
|--------------|------------|
| `hermes mcp test nirlo` stops after 30 seconds | The key is usually wrong or revoked. Check `NIRLO_API_KEY` in `~/.hermes/.env`, or create a new key |
| `No MCP servers configured` | `mcp_servers` must hold `nirlo:` as in step 2, not a list that starts with `- name:` |
| The connection works, but nothing appears | In the Mission Inbox, choose **Hermes Agent** in the filter. If the list is still empty, ask Hermes to "send a summary of this session to Nirlo", then reload the page |

To disconnect Hermes, revoke the key in **Settings → Connections → Agent keys**.
