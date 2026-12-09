# Testing MY AI Council

All commands run from `apps/web` unless said otherwise. No real OpenRouter key is needed or allowed:
tests talk only to the local stub (`docs/STUB.md`).


## One-time setup

```bash
cd apps/web
npm install
npx playwright install chromium
```

## Unit tests (Vitest)

```bash
npm test               # = vitest run (from the repo root: npm test)
npm run test:watch     # watch mode
npx vitest run tests/unit/model-capabilities.test.ts   # one file
```

- Config: `apps/web/vitest.config.mts`. Test files: `tests/unit/**/*.test.ts` and
  `tests/stub-openrouter/**/*.test.ts`.
- The `@/...` alias from `tsconfig.json` works in tests (`import ... from "@/lib/..."`).
- Environment is `node` (engine code, no DOM).

## End-to-end tests (Playwright)

```bash
npm run e2e                                  # = playwright test
npx playwright test -g "full path"           # one test
E2E_SKIP_BUILD=1 npm run e2e                 # reuse the existing .next build
npx playwright show-report                   # open the last HTML report
```

What `npm run e2e` does (`apps/web/playwright.config.ts`):

1. Deletes `apps/web/.e2e-run/.data` (fresh app data for every run).
2. Starts the stub on `http://127.0.0.1:<E2E_STUB_PORT>` (default 4100) (`node tests/stub-openrouter/server.mjs`, mode `ok`).
3. Runs `next build`, then `next start` on `http://127.0.0.1:<E2E_APP_PORT>` (default 3100) with:
   - `OPENROUTER_API_KEY=stub-key`, `OPENROUTER_BASE_URL=http://127.0.0.1:<E2E_STUB_PORT>/api/v1`;
   - `NODE_OPTIONS=--import=<tests/stub-openrouter/redirect-openrouter.mjs>` and
     `STUB_OPENROUTER_REDIRECT=http://127.0.0.1:<E2E_STUB_PORT>/api/v1`, which send the hard-coded
     `https://openrouter.ai/api/v1/...` calls (brief, Round 2, chair, balance) to the stub;
   - working directory `apps/web/.e2e-run`, so the app writes its data to
     `apps/web/.e2e-run/.data` and never touches `apps/web/.data`.
4. Runs `tests/e2e/*.spec.ts` in Chromium, one worker. Both servers are stopped afterwards.

Why `build + start` and not `next dev`: same code path as production, no on-demand compilation
or dev overlay, stable timings. Cost: about 20-40 s of build per run (`E2E_SKIP_BUILD=1` skips it
when the build is fresh).

Ports: Next `E2E_APP_PORT` (default 3100), stub `E2E_STUB_PORT` (default 4100). The base URL, the
stub URL, `OPENROUTER_BASE_URL` and the redirect address (`STUB_OPENROUTER_REDIRECT`) are all built from
these two variables, and tests read `E2E_STUB_PORT` to reach the stub control API. When several
worktrees run e2e at the same time, give each its own pair:

```bash
E2E_APP_PORT=3150 E2E_STUB_PORT=4150 npm run e2e
```

If a port is busy the run fails at start (no reuse of foreign servers).

### byok mode (byok)

`playwright.config.ts` has two projects: `chromium` (owner mode, every spec except `byok*.spec.ts`) and
`byok` (only `tests/e2e/byok*.spec.ts`). A third webServer starts the same build with `COUNCIL_MODE=byok`
on `E2E_BYOK_APP_PORT` (default `E2E_APP_PORT + 2`; `+1` is the budget spec's own server), working
directory `.e2e-run/byok` (data `.e2e-run/byok/.data`, stdout+stderr in `.e2e-run/byok/server.log`) and
`OPENROUTER_API_KEY=sk-or-v1-OWNERSENTINEL…` (must never reach the stub).

```bash
npx playwright test --project=byok          # only byok
npx playwright test --project=chromium      # only owner mode
```

Current e2e tests (`tests/e2e/home.spec.ts`):

- home page at 1440 px and 390 px: the main input `#council-challenge` and the "Подготовить бриф →"
  button are visible; screenshots go to `.e2e-run/screenshots/foundation/home-<width>.png`;
- full path on the stub: brief → Round 1 → comparison → Round 2 → final Decision Card; checks the
  stub log (5 brief, 5 Round 1, 1 comparison, 5 Round 2, 1 chair request).

Simulating failures in e2e: call the stub control API from the test, e.g.
`await request.post("http://127.0.0.1:4100/__stub/config", { data: { byModel: { "z-ai/glm-5.2": "error500" } } })`.
Each test should start with `POST /__stub/reset`. Use a unique challenge text per test: identical
input is de-duplicated and served from `.data`.

## Abuse guard (rate limits, sizes) — abuse-guard

`apps/web/proxy.ts` (Next 16 Proxy, formerly middleware) checks every `/api/**` request; settings in
`lib/abuse/config.ts`, all optional (defaults keep the whole e2e run from 127.0.0.1 inside the limits).
**Live server: `TRUST_PROXY=1` is required, together with the nginx line
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`** — otherwise every visitor is the one
address `local` and the limits (2 councils at a time) apply to the whole site.

| Variable | Default | Meaning |
|---|---|---|
| `ABUSE_GUARD` | on | `off` disables every check below |
| `TRUST_PROXY` | 0 | `1` = client address from the last `X-Forwarded-For` hop (then `X-Real-IP`), only behind nginx with Next on 127.0.0.1; `0` = no header is trusted, all requests count as one address `local` (Next 16 gives no real address) |
| `ABUSE_API_LIMIT` / `ABUSE_API_WINDOW_SEC` | 1200 / 600 | any `/api/**` request per address per window |
| `ABUSE_EXPENSIVE_LIMIT` / `ABUSE_EXPENSIVE_WINDOW_SEC` | 600 / 3600 | POST brief, Round 1, comparison, Round 2, final, retries |
| `ABUSE_EXPENSIVE_PATHS` | built-in list | comma-separated exact paths that count as expensive |
| `ABUSE_KEY_LIMIT` / `ABUSE_KEY_WINDOW_SEC` | 120 / 600 | key check endpoints (BYOK) |
| `ABUSE_KEY_PREFIXES` | `/api/key,/api/byok` | comma-separated path prefixes of the key check |
| `ABUSE_MAX_CONCURRENT` | 2 | expensive requests running at the same time per address |
| `ABUSE_MAX_BODY_BYTES` | 2097152 | request body size by `Content-Length` |
| `ABUSE_MAX_QUESTION_CHARS` | 30000 | question length in `/api/briefs/prepare` (= input field limit) |
| `ABUSE_MAX_CHALLENGE_CHARS` | question limit + 20000 | prepared text in `/api/council` (question + brief + answers); always on |
| `ABUSE_ROUTE_TIMEOUT_SEC` | 900 | ceiling for one expensive request (504), 0 = off |

Answers: 429 + `Retry-After` + `{error, errorCode: "rate_limited"}`, 413 `errorCode: "too_large"`;
`error` is a plain-Russian sentence shown as is. Counters live in the memory of the one Node process
(a fresh e2e server starts from zero). The full e2e run makes ~412 `/api` and ~164 expensive requests;
if new tests push it past a default, run with a softer value: the webServer inherits the shell env,
e.g. `ABUSE_EXPENSIVE_LIMIT=5000 npm run e2e`.
`tests/e2e/abuse-guard.spec.ts` starts its own server with small limits on `E2E_ABUSE_APP_PORT`
(default `E2E_APP_PORT + 3`; +1 budget, +2 byok); `tests/e2e/abuse-guard-long-question.spec.ts` runs a 29 500-character
question through brief and council on the main server; unit tests: `tests/unit/abuse-guard.test.ts`.

## Round 2 skip (speed-skip)

`COUNCIL_ROUND2_SKIP_AGREEMENT` (default **80**): Round 2 is skipped (free, no model request, the
decision says "Эксперты согласились, спор не понадобился.") when the comparator agreement is at or
above the threshold and no disagreement is `critical`; with no disagreements and no open questions it
is skipped at any agreement. Values: `80`, `85.5`, `90%` = percent; without `%` a number from 0 to 1 is
a fraction (`0.8` = 80, `1` = 100); empty / not a number / below 0 / above 100 -> 80. Code:
`lib/council/round-two-skip.ts`; unit: `tests/unit/speed-skip.test.ts`; e2e: `tests/e2e/speed-skip.spec.ts`,
`tests/e2e/byok-speed-skip.spec.ts` (stub `compareAgreement` / `compareCriticality`, see `docs/STUB.md`).

## Fast brief / chair models — speed-fast-models

`COUNCIL_BRIEF_MODEL` set (and no `BRIEF_COUNCIL_MODEL_<ROLE>`) → the brief is ONE model call to that
model (one prompt with all five perspectives, same output and question rules) instead of five; unset →
five calls as before. `COUNCIL_CHAIR_MODEL` → the chair model. `tests/e2e/speed-fast-models.spec.ts`
starts its own server with both variables on `E2E_FAST_APP_PORT` (default `E2E_APP_PORT + 4`) and
writes `.e2e-run/screenshots/speed-fast-models/compare-5-questions.json`; unit tests:
`tests/unit/speed-fast-models.test.ts`.

## Static checks

```bash
npx tsc --noEmit
npx eslint .
npm run build
```

## Full regression

Regression = full `npm test` + full `npm run e2e` + `npx tsc --noEmit` + `npm run build`
(plus `npx eslint .`: 0 errors, no new warnings). Compare with the result on the base branch before
your change: no new failures.


From the repository root `npm run build`, `npm test`, `npm run e2e`, `npm run lint` delegate to
`apps/web`.

## Static demo for GitHub Pages (pages-demo)

```bash
npm run build:pages          # apps/web/out, base path COUNCIL_BASE_PATH (default /ai-council)
npm run e2e:pages            # serves out/ under /ai-council/ on PAGES_PORT (3478), walks the demo at 1440/390
npm run serve:pages          # the same static server by hand: http://127.0.0.1:3478/ai-council/
npm run demo:record          # re-record lib/demo/recorded-example.json on the stub (after npm run build)
```

`scripts/build-pages.mjs` moves `app/api`, `proxy.ts` and the normal `.next` aside, runs `next build` with
`COUNCIL_STATIC=1` (output export, `next.config.ts`) and `NEXT_PUBLIC_COUNCIL_DEMO=1`, and always moves them
back (also after a failed or killed run). In the demo every `/api/*` request of the browser is answered from
the recorded example (`components/demo/demo-api.ts`), history is kept in the browser. `e2e:pages` and
`demo:record` use their own configs (`playwright.pages.config.ts`, `playwright.demo-record.config.ts`) and are
not part of `npm run e2e`. Deploy: `.github/workflows/pages.yml`.
