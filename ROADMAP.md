# Quill AI — Roadmap

**Last updated:** 2026-12-14 (issue #140, PR E).
**Supersedes:** the 2026-08-03 roadmap and TODO list, now in
`docs/archive/2026-08-03-ROADMAP.md` and `docs/archive/2026-08-03-TODOS.md`. Code comments that
cite "Track A–D" or "Track C.1/C.2/C.3" refer to that archived roadmap.

**Rule:** check every line against the code and `git log` before acting on it. When this file
and the code disagree, the code is right and this file needs a fix. Update it in the pull
request that changes what it says.

---

## Goal

**10 paying users before 2027-01-31.**

- **What counts:** a user on an active Pro or Team subscription in Stripe. A trial does not
  count, and neither does an e-mail listed in `PAID_USER_EMAILS`.
- **Where it is counted:** Stripe (active subscriptions), cross-checked with the
  `userEntitlements` table (`plan` `pro` or `team`, `status` `active`).
- **Not measured today:** signups, trial starts and trial-to-paid conversion have no report.
  Counting them is listed under Now.

## Now — in order, one pull request at a time

1. **Docs out of date** (#140, PR E, the rest of it):
   - `CHANGELOG.md` records nothing after 1.0.0, and the 1.0.0 heading appears twice.
   - `DESIGN.md` says dark is the default and teaches hex colours.
   - The README has a dead link, misses environment variables and lists the modes without
     Auto.
   - `ARCHITECTURE.md` gives wrong endpoint and coverage figures.
2. **Public copy that matches the code** (#140, PR B; Omer validates the texts):
   - positioning, plan names and mode names;
   - daily limits versus the "billing cycle" wording;
   - annual billing;
   - the price a trial user sees in Settings;
   - Team features that do not exist.
3. **Legal pages** (#140, PR D). This needs from Omer: the legal entity, address, VAT number,
   jurisdiction and contact domain. Then:
   - list every processor actually used;
   - fix the analytics and file-storage claims;
   - cover Autopilot, MCP tokens and web search.
4. **Real approvals for `approval=required` tools** (study of 12/12, PR 5). This must land
   before any MCP tool can be called from the chat.
5. **MCP tools in the chat.** Connected servers' tools go through `buildToolsForRequest`, with
   limits and the resolved address pinned (DNS rebinding). Slack and Notion come back to the
   catalogue only with an OAuth sign-in.
6. **Stripe 23 migration.** Dependabot's #137 breaks the build: `apiVersion` must change and
   `payment_method_types` was removed. It needs its own PR and Omer's GO, because it touches
   payments.
7. **benchmarkmd:** an "essayer dans Quill" link on each report (tovrr/benchmarkmd).
8. **Counting the funnel:** signups, trial starts, trial-to-paid, active paying users, readable
   without opening the database.

Small items, taken when one of the PRs above touches the same file:

- #132 review notes on the Autopilot sentence parser (verbs after "morning", description).
- Production audit leftovers: horizontal scroll from `hero-glow` on mobile, spacing of the
  Pricing cards, report-only CSP console noise.
- The theme toggle only shows on `/` and `/about`.

## Mobile app (decided 2026-12-15)

Store name **"Quill AI: Agent & App Builder"**. Android first, with Capacitor (`mobile/`), the
way multi-platform chat clients ship one web code base; no code copied. Quill needs its server,
so the app loads the hosted web app (`server.url`); iOS comes later because Apple rejects thin
web wrappers (guideline 4.2) and needs Sign in with Apple (4.8) and in-app purchase (3.1.1).

1. **Android shell:** `mobile/` with its own `package.json`, Quill icons, offline page, links to
   other hosts in the system browser, a debug APK built by `android-apk.yml`.
2. **Google sign-in:** Google blocks it inside a WebView (`disallowed_useragent`); open it in
   the system browser and return to the app with a deep link. Needs a server change.
3. **Autopilot notifications:** push through Firebase (Omer creates the project).
4. **In-app subscriptions:** Google Play Billing through RevenueCat, Stripe kept for the web.
   Needs the Play Console account and the legal pages (item 3 above) before any release.
5. **iOS:** bundled interface, Sign in with Apple, in-app purchase.

Before publishing: check the "Quill AI" trademark (EUIPO, Benelux); QuillBot holds a US mark
in the same field.

## Later

- **Side-by-side model comparison:** the same question to two models, answers next to each
  other. This links Quill to benchmarkmd: a report's "essayer dans Quill" link could open the
  comparison directly. Inspired by multi-model chat clients; no code or look copied.
- Desktop app (the Tauri shell in `desktop/` exists and is untouched).
- Apex_LLM (model gateway): paused until Quill has paying users.

## Done since August 2026

Pull request numbers are in tovrr/quill-ai.

**August — reactivation**
- CI repaired and CVEs fixed (#5, #7, #24). The nonce-based CSP fixed blank pages in
  production (#9, #10).
- Light and dark theme with tokens (#6, #12, #14–#22, #32).
- Minimal home page, with marketing moved to `/about` (#27). The sidebar went from 1192 to 608
  lines (#26), and `/agent` was reduced to three panels (#28).
- AI Elements in the chat: copy button and message actions (#30, #31, #34).
- GitHub: connection, repo picker, pull to canvas, publish (#38–#41).
- Inert, double-gated skeletons for Hermes and OpenClaw. The delegate SSRF was fixed (#35–#37).
- Stripe API version aligned with the SDK (#55, #56).

**October – November — foundations**
- Agent rules guide, and the AI-rules check made real (#91, #92). Vitest runs in CI (#94).
  Smoke test of the CSP header (#95).
- Autopilot cron really runs and is not re-billed on failure (#96, #97).
- Tool registry with a single policy guard (#105).
- Loop guards, policy hash and observe mode for Autopilot (#106, #107).

**December — the 12/12 plan**
- History compaction over a context budget (#116, #117).
- Validator security: no shell, files kept in its temp directory (#118).
- `web_search` as a registry tool with cited sources (#120, #121).
- Auto mode and starter prompts (#122). Mojibake and the Tab key repaired (#123).
- Canvas: no false "could not render", and unstyled pages are retried (#125, #126, #128).
- `/docs` no longer links to 33 missing articles (#129).
- Autopilot schedules from a plain-language sentence (#130–#132).
- Generated code is validated in memory, repaired once, then flagged (#133, #134).
- MCP: SSRF guard, encrypted tokens, route tests, then the real MCP protocol (#135, #139,
  #141, #144).
- Token-budget tier and a single price source (#142). Legal pages and components follow the
  theme (#143).
