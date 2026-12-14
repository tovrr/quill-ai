# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

Changes merged in December 2026 (pull requests #108 to #145). `main` is the release branch, so each
of these is in production once merged.

### Security
- MCP: server and OAuth URLs go through one outbound guard (`src/lib/extensions/mcp-url-guard.ts`):
  HTTPS only in production, private, loopback and link-local addresses refused after DNS
  resolution, no redirects, a timeout and a body cap. Bearer and basic tokens are encrypted at rest
  like OAuth tokens, and secrets never reach the browser (#135, #139)
- The builder validator no longer runs a shell or `npx`, and refuses file paths that leave its
  working folder (#118)
- `npm audit` critical and high advisories fixed with `overrides` (#115)

### Added
- Context compaction (`src/lib/chat/context-compaction.ts`): over the context budget of the plan
  and mode (`getContextTokenBudget` in `token-budgets.ts`), the oldest turns are replaced by a
  deterministic summary, with no model call. The log line `[chat] context compacted` carries
  counts only (#116, #117)
- `web_search` is a tool of the registry (`src/lib/tools/web-search.ts`): the model decides when
  to search, up to 3 searches per answer, and cites its sources as `[n](url)` with a Sources list.
  `WEB_SEARCH_MAX_RESULTS` (default 5, at most 8) is read by the tool too (#120, #121)
- Auto mode (`src/lib/chat/auto-mode.ts`) is the default: it picks fast, thinking or advanced per
  message before the access checks, within the plan and the daily limits. The home page shows
  four starter prompts (#122)
- Autopilot: a plain-language sentence such as "Every Monday at 9am, summarize AI news" fills the
  new-workflow form (schedule, name, prompt) through fixed rules in
  `src/lib/autopilot/natural-language.ts`, in English and French; the cron is shown in plain words
  (#130, #131, #132)
- Builder validation in memory with the TypeScript parser (`src/lib/tools/validator.ts`): syntax of
  JS and TS files (JSX and ESM included), JSON files and relative imports, with no process and no
  disk write. `typescript` moved to `dependencies` for this (#133)
- Builder repair: when a generated `react-app` or `nextjs-bundle` has validation errors, Quill asks
  the model once to fix them, keeps the better version, and shows a warning under the artifact if
  errors remain (#134)
- MCP: servers are reached with the real protocol (`initialize` then `tools/list`, Streamable HTTP)
  through `@ai-sdk/mcp` (`src/lib/extensions/mcp-client.ts`), with caps on tools, pages, schema
  size and time. The catalogue lists the vendors' real endpoints; OAuth-only servers (Slack,
  Notion) are left out until OAuth is wired (#141, #144)
- `ROADMAP.md` rewritten around the goal of 10 paying users before 2027-01-31; the August roadmap
  and to-do list moved to `docs/archive/` (#145)

### Fixed
- Chat bullets and several pages showed mojibake (`â€¢`, `â€”`); a test now fails if it comes
  back. The Tab key hint on the home page is readable in the light theme (#123)
- Canvas: no "could not render" text while a page is still being built; a page without its own
  CSS is retried, and gets a minimal baseline style if it still has none (#125, #126, #128)
- `/docs` no longer links to 33 articles that do not exist (#129)
- `getTokenUsageStats` takes the plan tier instead of assuming `free`; `/pricing` and `/settings`
  read prices from `PLANS` (#142)
- Legal pages, error pages and several components follow the light/dark theme; a test fails on a
  hard-coded hex colour class in `src/app` or `src/components` (#143)

### Dependencies
- `@stripe/stripe-js` 10 with `@stripe/react-stripe-js` 7 (#108), then `@stripe/react-stripe-js` 8
  (#138); Vitest 5 with unit tests in CI on Node 22 (#109); grouped minor and patch updates
  (#114, #136). `stripe` 23 is not merged: it needs an `apiVersion` migration

### Earlier unreleased changes

### Fixed
- Autopilot "Run now" runs the same tool-policy check as the cron (`refuseIfPolicyChanged`): a workflow approved under another policy gets a `refused` run (`policy_changed`) and keeps its `refused` status, instead of a placeholder `success` that hid "Approve and resume"
- Autopilot page: switching to active, approving the policy and "Run now" show the API's error (or a network error) in a toast when the call fails

### Added
- Autopilot schema guard (`src/lib/autopilot/schema-guard.ts`): when the database lacks an Autopilot column (Postgres 42703 on `autopilot_workflow` / `autopilot_run`), the Autopilot API and the cron answer `503` with `code: "autopilot_schema_outdated"` and the SQL file to run, and log `autopilot.schema.outdated`, instead of an opaque 500. A "Release checklist" in `DEPLOYMENT_CHECKLIST.md` says to run the SQL before merging a change that adds a column
- One canonical-JSON helper (`src/lib/canonical-json.ts`) for the loop-guard repeat key and the Autopilot tool-policy hash; the hash of the empty policy is unchanged
- Loop guards (`src/lib/agent/loop-guards.ts`): the chat route and the Autopilot runner stop a tool loop after `AGENT_MAX_UNUSABLE_STEPS` (default 3) consecutive empty, repeated or fully failed steps and tell the user in plain words; the two-pass builder stops when its rewrite is empty or identical to the draft
- Autopilot: each workflow stores the hash of the tool policy at the owner's approval and an active workflow is refused (`policy_changed`) when it differs; new workflows start in observe mode (a dry run that records the model's text and the tool calls it would make) until the owner switches them to active. Requires the SQL in `src/db/migrations/2026-11-02-autopilot-policy-observe.sql` (or `db:push`) before deploy
- Terminal CLI interface (`cli/index.mjs`) with one-shot and REPL modes, plus `/api/cli/chat` authenticated SSE endpoint (`QUILL_CLI_KEY`)
- CLI regression suite `scripts/test-cli.mjs` with coverage for auth, validation, streaming events, and multi-turn context
- Tauri v2 desktop app scaffold under `desktop/` with system tray, single-instance behavior, and global hotkey toggle
- Desktop icon generation workflow via `scripts/desktop-icons.mjs` and root scripts (`desktop:icons`, `desktop:dev`, `desktop:build`)
- Phase 2 batch 1 migration: AI domain modules moved to `src/lib/ai/` (`assistant-message-utils.ts`, `killer-autonomy.ts`, `killers.ts`) with import rewiring across app/components/lib
- Phase 2 batch 2 migration: execution modules moved to `src/lib/execution/` (`service.ts`, `docker.ts`, `providers.ts`) with import rewiring across chat/runtime/sandbox routes
- Phase 2 batch 3 migration: data modules moved to `src/lib/data/` (`db-helpers.ts`, `audit-log.ts`) with import rewiring across API routes, share page, and lib callers
- Phase 2 batch 4 migration: integration modules moved to `src/lib/integrations/` (`google-api.ts`, `web-search.ts`) with import rewiring across chat/google/me routes and lib access gates
- Phase 2 batch 5 migration: extensions modules moved to `src/lib/extensions/` (`mcp-registry.ts`, `skills.ts`, `autopilot.ts`, `customization.ts`) with import rewiring across agent/chat/autopilot/mcp/skills/settings callers
- Phase 2 batch 6 migration: observability modules moved to `src/lib/observability/` (`metrics.ts`, `logging.ts`, `rate-limit.ts`) with import rewiring across chat/health/admin/artifacts/skills/google/mcp routes
- Phase 2 batch 7 migration: remaining domain files moved (`builder/artifacts.ts`, `builder/metrics.ts`, `auth/security.ts`, `models/openrouter.ts`) with import rewiring across agent/chat/components/me/mcp/google routes

### Validated
- `npm run test:cli` (10/10 pass)
- `npm run typecheck`
- `npm run build`
- `npm run test:agent-remediation` (pass)
- `npm run test:execution` path fixed to moved module; runtime check now reaches Docker and fails only when local daemon is unavailable

## [1.0.0] - 2026-04-17

### Added
- MCP Registry V1 with curated source list and one-click install flow
- Repository structure audit report and machine-readable plan
- Executive summary for repository structure audit
- Phase 0 structure skeleton for `docs/` and `src/lib/` domain folders

### Changed
- Agent memory bank and development guidance moved to `.agents/`
- Documentation references aligned with `.agents/` memory bank location

### Fixed
- Recipe path consistency in memory context (`.kilocode/recipes/add-database.md`)

## [1.0.0] - 2026-04-01

### Added
- Public launch documentation and repository governance files
- Builder artifact flow through Step 6 hardening
- Autonomy policy scaffolding and sandbox provider registry

### Changed
- Launch versioning strategy finalized at `1.0.0`
