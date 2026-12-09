# MY AI Council

You describe one hard decision. Five AI experts with fixed roles answer it independently (Round 1).
A comparator finds where they agree and where they disagree, and the experts debate the disputed
points (Round 2) — unless they already agree, then the debate is skipped. A neutral chair writes
one final decision with risks and the minority view.

The whole product is one Next.js app in `apps/web` (Next.js 16, React 19, Tailwind 4, TypeScript).
There is no database: everything is stored as JSON files in `apps/web/.data/` (in "own key" mode
the visitor's history is kept in the browser instead). Models are called through OpenRouter.
The interface is in Russian.

**Demo: https://ignatmyai.github.io/ai-council/** — a static build of this app on GitHub Pages. It
plays a pre-recorded example (a banner on every page says so): no server, no key, nothing is sent
anywhere. A real council needs your own OpenRouter key — run the app yourself (see "Run locally").

![Demo: final decision of the recorded example (1440 px)](docs/screenshots/demo-decision-1440.png)

| Home (1440 px) | Brief with clarifying questions (1440 px) |
| --- | --- |
| ![Home](docs/screenshots/home-1440.png) | ![Brief](docs/screenshots/brief-1440.png) |
| **Waiting screen: stage and elapsed time (1440 px)** | **Final decision (1440 px)** |
| ![Progress](docs/screenshots/progress-1440.png) | ![Final decision](docs/screenshots/decision-1440.png) |
| **Round 2 skipped, time of each step (1440 px)** | **History with the full decision (1440 px)** |
| ![Step times](docs/screenshots/steps-1440.png) | ![History](docs/screenshots/history-1440.png) |
| **Own key mode: key screen (1440 px)** | |
| ![Key screen](docs/screenshots/byok-key-1440.png) | |

| Phone: home (390 px) | Phone: final decision (390 px) | Phone: key screen (390 px) |
| --- | --- | --- |
| ![Home on a phone](docs/screenshots/home-390.png) | ![Decision on a phone](docs/screenshots/decision-390.png) | ![Key screen on a phone](docs/screenshots/byok-key-390.png) |

Screenshots were taken on the local OpenRouter stub (see below), so all model texts are `[STUB]`
placeholders, the balance in the top bar is the stub's and step times are the stub's delays.

> Earlier plans described a separate API service, a gateway, PostgreSQL and Redis. None of that
> exists. The code is the source of truth; this README describes the code.

## Two modes

`COUNCIL_MODE` is read at request time (a restart is enough, no rebuild).

- **Owner mode** (`owner`, default). Every model call is paid with the server's `OPENROUTER_API_KEY`.
  All cases and runs are stored on the server in one shared `.data/`; the top bar shows the
  key's balance. Meant for a private installation.
- **Own key mode** (`byok`). The first screen asks the visitor for their own OpenRouter key
  (`sk-or-…`, with a link to openrouter.ai/keys). The key is checked with one free OpenRouter
  request (`POST /api/key/check` → `GET /key`); invalid key, no credit and "OpenRouter unavailable"
  get their own messages. The key lives only in the browser (`sessionStorage`, or `localStorage`
  when "Запомнить на этом устройстве" is ticked) and is sent with every `/api/**` request in the
  `x-openrouter-key` header; it is never written to disk or to the logs. The server's own key is
  never used. The visitor pays OpenRouter directly. History is kept in the browser
  (`localStorage`), can be downloaded ("Скачать мои решения") and cleared; the shared server
  history (`/api/cases`) answers 404. The engine's working data of a visitor lives in
  `.data/byok/<HMAC of the key>/` and is deleted after `COUNCIL_BYOK_TTL_HOURS` (default 24) without
  requests. Requests without a key are refused with 401 before any model call.

The page `/privacy` ("Как это работает и конфиденциальность", Russian and English) explains, for the
current mode, where the key and the data go, how long they are kept and which model companies see the
question. Its numbers come from the engine itself (`lib/privacy/facts.ts`).

## Run locally

Requirements: Node.js 22 or 24, npm.

```bash
cd apps/web
npm install
# create apps/web/.env.local (git-ignored) with the variables below
npm run dev            # http://localhost:3000
```

From the repository root the same scripts are available: `npm run setup` (installs `apps/web`),
`npm run dev`, `npm run build`, `npm run lint`, `npm test`, `npm run e2e`, `npm run stub`.

### Environment variables (names only)

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | OpenRouter key (required in owner mode; never used in byok mode). |
| `COUNCIL_MODE` | `owner` (default) or `byok` (see "Two modes"). |
| `COUNCIL_BYOK_TTL_HOURS` | byok: a visitor's working space is deleted after this many hours without requests (default 24). |
| `COUNCIL_BYOK_SALT` | byok: salt of the HMAC that names visitor spaces. Not set: a random salt is created once in `.data/byok/.salt`. |
| `OPENROUTER_BASE_URL` | API base, default `https://openrouter.ai/api/v1`. Every OpenRouter call reads it (`lib/openrouter-base-url.ts`): brief, Round 1, comparator, Round 2, chair, balance and key check. |
| `OPENROUTER_APP_NAME`, `OPENROUTER_APP_URL` | Sent as `X-Title` / `HTTP-Referer` (defaults `MY AI Council` / `http://localhost:3000`). |
| `COUNCIL_MODEL_CHIEF_ARCHITECT`, `COUNCIL_MODEL_CHIEF_CRITIC`, `COUNCIL_MODEL_INDEPENDENT_RESEARCHER`, `COUNCIL_MODEL_CHIEF_PRODUCT`, `COUNCIL_MODEL_CHIEF_SECURITY` | Override the model of a role. |
| `BRIEF_COUNCIL_MODEL_<ROLE>` | Override the model of one role for the brief step only (then the brief is five calls). |
| `COUNCIL_BRIEF_MODEL` | Fast brief: when set (and no `BRIEF_COUNCIL_MODEL_<ROLE>` is set), the brief is **one** call to this model covering all five perspectives instead of five calls. |
| `COUNCIL_COMPARATOR_MODEL` | Semantic comparator model (default `google/gemini-3.1-pro-preview`). |
| `COUNCIL_CHAIR_MODEL` | Chair model (default `openai/gpt-5.6-sol-pro`). `COUNCIL_SYNTHESIZER_MODEL` is the older name and is still honoured when `COUNCIL_CHAIR_MODEL` is not set. |
| `COUNCIL_ROUND2_SKIP_AGREEMENT` | Round 2 skip threshold, comparator agreement in percent (default `80`; `85`, `85.5`, `90%` or a fraction `0.8` are accepted; invalid values fall back to 80). |
| `COUNCIL_MAX_BUDGET_USD` | Budget stop per council run (default 8). |
| `COUNCIL_BRIEF_MAX_BUDGET_USD` | Budget stop for preparing one brief (default 1), separate from the council budget. |
| `COUNCIL_REQUEST_TIMEOUT_MS`, `COUNCIL_KIMI_TIMEOUT_MS`, `COUNCIL_GLM_TIMEOUT_MS`, `COUNCIL_MAX_OUTPUT_TOKENS` | Round 1 timeouts and output limit. |
| `TRUST_PROXY`, `ABUSE_GUARD`, `ABUSE_*` | Abuse limits for `/api/**`, see below; full list with defaults in `docs/TESTING.md`. |

Never commit `.env*` files.

### Abuse limits

`apps/web/proxy.ts` checks every `/api/**` request (settings in `lib/abuse/config.ts`, all optional):
requests per address per window, a separate limit for the paid steps (brief, rounds, comparison,
final, retries) and for the key check, at most 2 paid requests running at the same time per
address, request body up to 2 MB, question up to 30 000 characters, a time ceiling for one paid
request. Answers are 429 with `Retry-After`, 413 or 504 with a plain Russian message.
`ABUSE_GUARD=off` turns the checks off.

The visitor's address: with `TRUST_PROXY=0` (default) no header is trusted and all requests count as
one address, so on a public server behind nginx set `TRUST_PROXY=1` and
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` in nginx (Next.js listening on
127.0.0.1 only). Counters live in the memory of the one server process.

### Tests and the local OpenRouter stub

```bash
cd apps/web
npm test                          # unit tests (Vitest)
npx playwright install chromium   # once
npm run e2e                       # browser tests (Playwright) against the stub, owner and byok mode
npm run stub                      # run the stub alone on http://127.0.0.1:4100
```

`npm run e2e` builds the app and starts the stub and the app servers itself (default ports 3100–3104
and 4100; `E2E_APP_PORT` / `E2E_STUB_PORT` move them).

To use the app with the stub instead of a real key, put `OPENROUTER_API_KEY=stub-key` and
`OPENROUTER_BASE_URL=http://127.0.0.1:4100/api/v1` into `apps/web/.env.local` and run `npm run stub`
next to `npm run dev`. The stub can also ask three clarifying questions on the brief step
(`POST /__stub/config {"briefQuestions": true}` or `STUB_BRIEF_QUESTIONS=1`) and return a chosen
comparator agreement (`{"compareAgreement": 0.85}`) to see Round 2 skipped.

The stub (`apps/web/tests/stub-openrouter/server.mjs`) answers like OpenRouter, costs nothing and
lets the whole flow run without a real key. Details: `docs/TESTING.md`, `docs/STUB.md`.

### Demo build (GitHub Pages)

```bash
cd apps/web
npm run build:pages    # static site in apps/web/out
npm run e2e:pages      # serves out/ under /ai-council/ and walks the demo at 1440 and 390 px
```

`npm run build:pages` (`scripts/build-pages.mjs`) makes a static export with base path
`COUNCIL_BASE_PATH` (default `/ai-council`, the repository name). For the build it moves `app/api`,
`proxy.ts` and the normal `.next` aside and always moves them back. In the demo build
(`NEXT_PUBLIC_COUNCIL_DEMO=1`) every `/api/*` request of the browser is answered from the recorded
example `lib/demo/recorded-example.json` (`components/demo/demo-api.ts`) and history is kept in the
browser. The example was recorded from the app on the local stub (`npm run demo:record`), with the
stub texts translated to Russian; it is not a real model run.

`.github/workflows/pages.yml` builds and deploys the demo on every push to `main` (and by hand):
Node 22, `npm ci`, `npm run build:pages` with `COUNCIL_BASE_PATH=/<repository name>`, upload of
`apps/web/out` to GitHub Pages. In the repository settings, Pages → Source must be "GitHub Actions".

### CI

`.github/workflows/test.yml` runs on every push and pull request (ubuntu, Node 22, in `apps/web`):
`npm ci`, `npx tsc --noEmit`, `npx eslint .`, `npm test`. The browser tests (`npm run e2e`) are not
part of CI; run them locally.

## How a decision is made

The roles are defined in `apps/web/lib/council/registry.ts`
(`apps/web/lib/council-models.ts` is an older list that nothing imports).

| Role | Mission (short) | Default model |
| --- | --- | --- |
| Chief Architect | strongest coherent solution, system boundaries, long-term consequences | `anthropic/claude-opus-5` |
| Chief Critic | try to disprove the direction, find weak assumptions and failure modes | `openai/gpt-5.6-sol-pro` |
| Independent Researcher | independent view, alternatives, facts vs assumptions | `moonshotai/kimi-k3` |
| Chief Product and Business | user value, delivery, monetization, operating cost | `google/gemini-3.1-pro-preview` |
| Chief Security and Risk | security, privacy, reliability, compliance, irreversibility | `z-ai/glm-5.2` |

Per-model quirks (JSON schema support, privacy routing, timeout, fallback model, whether Claude is
called through the Messages API) live in `apps/web/lib/council/model-capabilities.ts`.

1. **Brief** (`lib/briefs/brief-builder.ts`, `POST /api/briefs/prepare`). The user's text becomes a
   structured brief (decision, context, objectives, constraints, facts, assumptions, unknowns, risk
   level). By default all five roles write a contribution (five calls, all must succeed) and the
   contributions are merged. With `COUNCIL_BRIEF_MODEL` set it is **one call** to that model with
   all five perspectives in one prompt; the answer has the same shape and goes through the same
   merge. Up to three clarifying questions are shown and the user must answer all of them before
   the council starts. Briefs are cached by the text hash. Under the brief, before the council is
   started, the app shows an estimate of time and cost (`GET /api/council/estimate`): the average of
   recent completed runs, or a fixed estimate when there is no history yet.
2. **Round 1** (`lib/council/round-one.ts`, `POST /api/council`). The five roles answer
   independently and in parallel, each without seeing the others. Each answer is a structured
   decision: summary, recommendation, reasoning, assumptions, alternatives, evidence, risks,
   confidence, expected dissent, next actions. A failed call is retried once (only for network
   errors, timeouts and HTTP 429/502/503/504) with the role's fallback model. **Quorum: all five
   roles must complete**; otherwise the run stops with the list of failed roles and only those can
   be retried (`POST /api/council/executions/retry`).
3. **Comparison** (`lib/council/semantic-comparator.ts`, `POST /api/council/compare`). A separate
   comparator model (not a sixth voter) needs exactly five Round 1 answers. It returns the overall
   agreement, agreed points, disagreements (each with criticality `critical` / `important` /
   `optional` and each role's position), shared risks and unresolved questions.
4. **Round 2** (`lib/council/round-two.ts`, `lib/council/round-two-skip.ts`,
   `POST /api/council/round-two`). **Skipped** — free, no model request, every role keeps its
   Round 1 position — when the comparator agreement is at or above `COUNCIL_ROUND2_SKIP_AGREEMENT`
   (default 80 %) and no disagreement is `critical`, or when there are no disagreements and no open
   questions at all. The decision then says "Эксперты согласились, спор не понадобился." and
   "1 раунд"; non-critical disagreements still reach the chair as remaining dissent. Otherwise all
   five roles are asked (the API needs at least three Round 1 answers): each sees its own Round 1
   position plus the agreed and disputed points, answers only the disputed ones (keeps, revises or
   partially revises its position), responds to the others and proposes one resolution. Failed
   roles can be retried (`POST /api/council/round-two/retry`).
5. **Final decision** (`lib/council/final-synthesizer.ts`, `POST /api/council/finalize`). A chair
   model, not a voting member, writes one Decision Card: recommendation with rationale, rejected
   alternatives, assumptions, evidence, risks with mitigations, next actions and **remaining
   dissent** (the minority view). Confidence is computed in code, not by the model:
   `0.6 × comparator agreement + 0.4 × average Round 2 confidence` (Round 1 confidence when Round 2
   was skipped), minus 0.05 if questions remain open and 0.08 if a disagreement is critical.
   "Требует проверки" (human review) is shown only when the chair flags it, with its reason.

**Time is visible.** While the council works the screen shows "Этап N из 4 · прошло m:ss" (the brief
has its own elapsed counter). Under "Подробнее" of the decision card — right after the council and
in History — the seconds of each step are listed: brief, Round 1, comparison, Round 2 ("пропущен"
when skipped), final.

**Budget** (`lib/council/budget-guard.ts`). Each council run (`councilId`) has a hard limit
(`COUNCIL_MAX_BUDGET_USD`, default $8). Before every paid model call of the council (Round 1,
comparator, Round 2, chair, retries) $0.03 is reserved; after the call the reservation is replaced
by the real cost reported by OpenRouter. When a round stops on the budget, the app says whether the
missing experts can still be retried within the remaining limit and about how much it costs.
Preparing a brief has its own limit per brief text (`COUNCIL_BRIEF_MAX_BUDGET_USD`, default $1).
The reservation is in memory (one server process); spend is also written to `.data/council-budget/`.

**Duplicates** (`lib/council/duplicate-guard.ts`). The same input gives the same `councilId`, so
repeating a request reuses the stored results instead of paying again.

**History** (`lib/cases/*`, `/history`). Every decision is saved as a case with its brief versions
and runs, including time per step and cost. The title of a case is the person's own question (up to
120 characters), the brief is the subtitle. An opened case shows the full final decision of its run
(`GET /api/cases/<caseId>/runs/<runId>`). In byok mode the same page reads the browser's history.

**Export.** The final decision (after the council and in History) can be copied to the clipboard
or downloaded as a Markdown file ("Скопировать решение" / "Скачать .md").

**Phone layout.** Below 760 px the sidebar is hidden and opened with the "Меню" button in the top
bar; the pages have no horizontal scrolling.

## Known limits

- The data folder is always `<working directory>/.data`; there is no variable to move it.
- The budget reservation and the abuse counters live in the memory of one server process; running
  several processes against the same `.data` is not supported.
- The e2e setup still starts a test-only preload (`tests/stub-openrouter/redirect-openrouter.mjs`)
  from the time when some calls ignored `OPENROUTER_BASE_URL`. It is no longer needed and is harmless.

## Repository layout

- `apps/web` — the app: `app/` (pages and API routes), `lib/` (engine), `components/`, `proxy.ts`
  (abuse limits), `tests/` (unit, e2e, stub).
- `packages/council-core` — small shared types.
- `docs/` — testing and stub docs (`TESTING.md`, `STUB.md`), cost and speed notes in Russian (`COST-SPEED.md`), screenshots.
- `.github/workflows` — `test.yml` (CI) and `pages.yml` (demo on GitHub Pages).

## License

MIT, see [LICENSE](LICENSE).
