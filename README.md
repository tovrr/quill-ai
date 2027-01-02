<h1 align="center">Nirlo</h1>

<p align="center">
  <b>See what your AI agents do. Approve what matters. Stop them when you want.</b><br>
  Connect Claude Code to one activity log. With Pro, answer its risky commands from your computer or your phone.
</p>

<p align="center">
  <a href="https://nirlo.app"><b>Try it free</b></a> ·
  <a href="https://nirlo.app/docs/connect-claude-code">Connect Claude Code</a> ·
  <a href="https://nirlo.app/docs">Guides</a> ·
  <a href="https://nirlo.app/changelog">What's new</a>
</p>

<p align="center">
  <img src="./docs/images/approve.gif" width="860" alt="Claude Code asks to run git push. The user chooses Approve in Nirlo, and the command appears in the activity log.">
</p>

<p align="center"><sub>Claude Code asks before <code>git push</code>. You approve, it goes on, and the log keeps the trace. Example data.</sub></p>

## Keep control of your agents

<table>
  <tr>
    <td width="68%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="./docs/images/activity-dark.webp">
        <img src="./docs/images/activity-light.webp" alt="Agent activity: each command of Claude Code, with its status and its duration">
      </picture>
    </td>
    <td width="32%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="./docs/images/phone-dark.webp">
        <img src="./docs/images/phone-light.webp" alt="The same request on a phone, with the buttons Deny and Approve">
      </picture>
    </td>
  </tr>
  <tr>
    <td valign="top"><b>One log.</b> See what ran, when, and whether it worked. Download it as CSV.</td>
    <td valign="top"><b>Your answer, anywhere.</b> No answer within 5 minutes means no.</td>
  </tr>
</table>

- **Approve.** Commands that send code, delete files or put something online wait for you. Nirlo recognises the usual ones, not all of them.
- **Stop.** One button, and Nirlo refuses the next action it checks.
- **Schedule.** Autopilot writes a text for you on a schedule. A new workflow starts as a dry run, until you turn it on.
- **Limit.** Each plan has a monthly usage cap, which you can follow in Settings.

The activity log is free. Approving commands and stopping an agent are part of Pro, and of the 7-day trial. The trial needs no card. Pro is not on sale yet. Each email address gets one 7-day trial, once it is confirmed.

## Connect Claude Code

You need a [Nirlo](https://nirlo.app) account and Node.js 18 or later.

1. In Nirlo, open **Settings**, then **Connections**, and create an agent key.
2. In a terminal, run:

   ```bash
   claude plugin marketplace add https://nirlo.app/claude-code/marketplace.json
   claude plugin install nirlo@nirlo
   ```

3. In Claude Code, type `/plugin`, open **nirlo** in the **Installed** tab, choose **Configure options** and paste your key there, never in a conversation.
4. Start a new Claude Code session.

[What the plugin sends to Nirlo, and its limits](./integrations/claude-code/README.md)

## Not available yet

Connecting your own local model, shared workspaces for a team, and using the tools of a connected MCP server in the chat.

## Run it locally

You may run Nirlo on your own computer only to evaluate it, not in production and not for commercial use. [LICENSE](./LICENSE) lists what else is allowed. For the rest, ask for written permission: legal@nirlo.app.

You need Node.js 22 (22.19 or later), a [Neon](https://neon.tech) Postgres database and a [Google AI Studio](https://aistudio.google.com/app/apikey) key.

1. Install the packages and create your settings file.

   ```bash
   npm install
   cp .env.example .env.local
   ```

2. In `.env.local`, fill in:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | the connection string of a new, empty Neon database |
   | `BETTER_AUTH_SECRET` | a long random value, for example from `openssl rand -base64 48` |
   | `BETTER_AUTH_URL` | `http://localhost:3000` |
   | `GOOGLE_GENERATIVE_AI_API_KEY` | your Google AI Studio key |

   Web search also needs `TAVILY_API_KEY`. The other variables are optional and explained in [.env.example](./.env.example).

3. In the Neon SQL editor, turn on the vector type that the knowledge base uses:

   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   ```

4. Create the tables, then start the app.

   ```bash
   npm run db:push
   npm run dev
   ```

5. Open <http://localhost:3000>.

`db:push` changes the database named in `DATABASE_URL`. Never point it at a database in use.

## Contributing

Outside contributions are closed. If the owner has given you written permission, read [CONTRIBUTING.md](./CONTRIBUTING.md) and [AGENTS.md](./AGENTS.md) first. Before you open a pull request, run:

```bash
npm run guardrails:check
npm run typecheck
npm run lint
npx vitest run
npm run build
```

| To find | Look in |
|---|---|
| Pages and API routes | `src/app/` |
| Chat, tools, Autopilot and builder logic | `src/lib/` |
| How the parts fit together | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| Release steps and database changes | [DEPLOYMENT_CHECKLIST.md](./DEPLOYMENT_CHECKLIST.md) |
| Terminal client, for your own server. It does not read `.env.local`: in your terminal, set `NIRLO_URL=http://localhost:3000` and `NIRLO_CLI_KEY` (the same key as on the server), or put `url` and `key` in `~/.quillrc`. Without an address, it sends your key to nirlo.app | `cli/`, `npm run cli` |
| Desktop app (Tauri) | `desktop/` |
| Android app | `mobile/` |

Built with Next.js 16, React 19, TypeScript, Tailwind CSS 4, Drizzle ORM, Neon Postgres, Better Auth and the AI SDK.

The repository keeps the product's former name, Quill AI.

## Security and license

Report a vulnerability as described in [SECURITY.md](./SECURITY.md). Everyone who takes part follows the [Code of Conduct](./CODE_OF_CONDUCT.md).

All rights reserved, see [LICENSE](./LICENSE). Versions published before this change stay under the MIT License.
