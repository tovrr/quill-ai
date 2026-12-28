# Nirlo

**The secure control center for AI agents.** Approve what runs, see what happened, and keep usage under a limit. Hosted, nothing to install.

[Try it free](https://nirlo.app) · [Guides](https://nirlo.app/docs)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./public/home/approvals-dark.webp">
  <img src="./public/home/approvals-light.webp" width="420" alt="Approvals: an Autopilot workflow in dry run, with the buttons Review and Turn on">
</picture>

- **Approvals.** New Autopilot workflows start as a dry run. You approve them before they go live.
- **Agent activity.** See what ran, when, and whether it worked. Download it as CSV.
- **Usage limits.** Each plan has a monthly cap, and you can follow it in Settings.

## What you can do

- Research the web, with numbered sources you can open.
- Write emails, posts and documents.
- Build pages, React apps and Next.js projects, with a live preview.
- Schedule recurring tasks with Autopilot.

Not available yet: connecting your own local model, shared workspaces for a team, and using the tools of a connected MCP server in the chat.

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
| What comes next | [ROADMAP.md](./ROADMAP.md) |
| Release steps and database changes | [DEPLOYMENT_CHECKLIST.md](./DEPLOYMENT_CHECKLIST.md) |
| Terminal client, for your own server. It does not read `.env.local`: in your terminal, set `NIRLO_URL=http://localhost:3000` and `NIRLO_CLI_KEY` (the same key as on the server), or put `url` and `key` in `~/.quillrc`. Without an address, it sends your key to nirlo.app | `cli/`, `npm run cli` |
| Desktop app (Tauri) | `desktop/` |
| Android app | `mobile/` |

Built with Next.js 16, React 19, TypeScript, Tailwind CSS 4, Drizzle ORM, Neon Postgres, Better Auth and the AI SDK.

The repository keeps the product's former name, Quill AI.

## Security and license

Report a vulnerability as described in [SECURITY.md](./SECURITY.md). Everyone who takes part follows the [Code of Conduct](./CODE_OF_CONDUCT.md).

All rights reserved, see [LICENSE](./LICENSE). Versions published before this change stay under the MIT License.
