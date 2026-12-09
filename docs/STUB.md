# Local OpenRouter stub

`apps/web/tests/stub-openrouter/server.mjs` — a small Node server (only `node:http`, no
dependencies) that answers like OpenRouter. It costs nothing, needs no key and lets the whole flow
(brief → Round 1 → comparison → Round 2 → final decision) run locally.

## Start

```bash
cd apps/web
npm run stub                                   # http://127.0.0.1:4100
STUB_PORT=4100 STUB_MODE=slow:2000 node tests/stub-openrouter/server.mjs
```

| Env | Default | Meaning |
| --- | --- | --- |
| `STUB_PORT` | `4100` | port |
| `STUB_HOST` | `127.0.0.1` | host |
| `STUB_MODE` | `ok` | default mode (see below) |
| `STUB_SLOW_MS` | `3000` | delay for `slow` without a number |
| `STUB_BRIEF_QUESTIONS` | off | `1` / `true`: brief answers carry clarifying questions (see "Clarifying questions") |

Point the app at it (in `apps/web/.env.local`, never committed):

```
OPENROUTER_API_KEY=stub-key
OPENROUTER_BASE_URL=http://127.0.0.1:4100/api/v1
```

Every OpenRouter call reads `OPENROUTER_BASE_URL` (since fix-engine: brief, Round 1, comparator,
Round 2, chair and the balance route all use `lib/openrouter-base-url.ts`; without the variable they call
`https://openrouter.ai/api/v1`). So `npm run dev` with the two lines above talks only to the stub.

The test preload `tests/stub-openrouter/redirect-openrouter.mjs` (`STUB_OPENROUTER_REDIRECT` +
`NODE_OPTIONS=--import=...`, still started by Playwright) was the workaround for the hard-coded URLs. It is
no longer needed and can be removed in a separate change; while it stays it is harmless (it only rewrites
`https://openrouter.ai/api/v1/...`, which the app no longer calls when `OPENROUTER_BASE_URL` is set).

## API covered

| Request | Answer |
| --- | --- |
| `POST <any>/chat/completions` | OpenAI-style `{id, model, provider, choices[0].message.content, finish_reason, usage}` |
| `POST <any>/messages` | Anthropic-style `{id, model, content:[{type:"tool_use", name, input}], stop_reason, usage}` (Claude roles) |
| `GET <any>/key` | current OpenRouter endpoint (byok): `{data:{label, usage, limit, limit_remaining, is_free_tier}}`; test keys below change the answer |
| `GET <any>/auth/key` | `{data:{label, usage, limit, limit_remaining, is_free_tier}}` (balance in the top bar) |
| `GET <any>/credits` | `{data:{total_credits, total_usage}}` |
| `GET <any>/models` | `{data:[{id,name}]}` — models seen so far |
| `GET <any>/generation?id=` | `{data:{id,total_cost,provider_name}}` |

`<any>` is any prefix; normally `/api/v1`.

**Usage and cost.** Every answer has `usage` with `prompt_tokens`, `completion_tokens`,
`total_tokens`, `cost`, `prompt_tokens_details.cached_tokens`, `completion_tokens_details.reasoning_tokens`
(Messages API: `input_tokens`, `output_tokens`, `cost`). Tokens ≈ characters / 4. Cost uses a fake
price: $1 per 1M prompt tokens + $4 per 1M completion tokens.

**What is answered in mode `ok`.** The stub finds the step from the system prompt, the
`response_format.json_schema.name` or the Claude tool name, and returns JSON that the app's parsers
accept. All texts start with `[STUB]`.

| Step (`step` in the log) | Detected by | Shape |
| --- | --- | --- |
| `brief` | "Fast Brief Council", tool `submit_brief` | `decision, context[], objectives[], constraints[], successCriteria[], knownFacts[], assumptions[], unknowns[], domains[], riskLevel, clarifyingQuestions[]` (empty: no questions to answer) |
| `round1` | "This is Round 1.", tool `submit_role_decision` | `summary, recommendation, reasoning[], assumptions[], alternatives[], evidence[], risks[], confidence{value,rationale}, dissent[], nextActions[]` |
| `compare` | "Semantic Comparator" | `summary, overallAgreement, agreedPoints[], disagreements[] (positions use the real roleIds from the request), sharedRisks[], unresolvedQuestions[], roundTwoRequired:true` |
| `round2` | "in Round 2 of MY AI Council", tool `submit_round_two` | `stance:"partially_revise", answer, responsesToOthers[], resolvedPoints[], remainingDisagreements[], proposedResolution, confidence` |
| `final` | "Chair Synthesizer" | `recommendation{summary,rationale[]}, alternatives[], assumptions[], evidence[], remainingDissent[], risks[], nextActions[], confidenceRationale, humanReviewReason` |
| `unknown` | anything else | object built from the request's JSON schema, or plain text |

## Modes

| Mode | Behaviour |
| --- | --- |
| `ok` | normal answer |
| `slow` / `slow:<ms>` | normal answer after a delay (`STUB_SLOW_MS` or `<ms>`) |
| `error429` | HTTP 429 `{error:{code,message}}` (the app retries this once with the fallback model) |
| `error500` | HTTP 500 `{error:{code,message}}` |
| `drop` | the connection is closed without an answer |
| `badjson` | HTTP 200 with a body that is not valid JSON |
| `badcontent` | valid envelope, but `content` is markdown, not JSON (Messages API: a tool input of the wrong shape) |

Which mode is used, first match wins:

1. request header `x-stub-mode: <mode>` (direct tests);
2. `byModel[<model id>]` from `/__stub/config`;
3. `byStep[<step>]` from `/__stub/config` (`brief`, `round1`, `compare`, `round2`, `final`, `unknown`);
4. `default` from `/__stub/config`;
5. env `STUB_MODE`;
6. `ok`.

Note: Round 1 retries a failed role once with its fallback model on HTTP 429/502/503/504, timeouts and
network errors (not on HTTP 500) (e.g. `z-ai/glm-5.2` →
`google/gemini-2.5-flash`). To make a role fail for good, fail both models or use `byStep`.

## Control endpoints

```bash
# one expert fails (and its fallback), everything else ok
curl -s -X POST http://127.0.0.1:4100/__stub/config \
  -H "content-type: application/json" \
  -d '{"default":"ok","byModel":{"z-ai/glm-5.2":"error500","google/gemini-2.5-flash":"error500"}}'

# the chair is slow
curl -s -X POST http://127.0.0.1:4100/__stub/config -d '{"byStep":{"final":"slow:5000"}}'

# remove one override (null), read the config
curl -s -X POST http://127.0.0.1:4100/__stub/config -d '{"byModel":{"z-ai/glm-5.2":null}}'
curl -s http://127.0.0.1:4100/__stub/config

# request log: [{at, path, api:"chat"|"messages", model, step, mode, promptChars, promptTokens}]
# (promptChars = characters of system + user text, promptTokens = promptChars / 4; added by cost-fast)
curl -s http://127.0.0.1:4100/__stub/requests

# back to STUB_MODE, empty log
curl -s -X POST http://127.0.0.1:4100/__stub/reset

curl -s http://127.0.0.1:4100/__stub/health

# direct call with a mode header
curl -s http://127.0.0.1:4100/api/v1/chat/completions -H "x-stub-mode: error429" \
  -d '{"model":"openai/gpt-4o","messages":[{"role":"user","content":"hi"}]}'
```

`/__stub/config` merges: fields you do not send stay as they are. Unknown modes or steps → HTTP 400.
The log keeps the last 1000 requests.

## Clarifying questions (`briefQuestions`, release-prep)

By default every `brief` answer has `clarifyingQuestions: []`, so the brief is ready at once and the
app skips the question screen (all existing tests rely on this).

```bash
curl -s -X POST http://127.0.0.1:4100/__stub/config -d '{"briefQuestions":true}'
```

With the flag on, every `brief` answer (chat and Messages API) carries the same three questions
(`STUB_BRIEF_QUESTIONS` in `server.mjs`):

1. `[STUB] What budget is available for this change?`
2. `[STUB] Who will own the result after the decision?`
3. `[STUB] What is the latest acceptable date for the first step?`

The app merges the five contributions and keeps up to three unique questions
(`lib/briefs/brief-builder.ts`, `mergeContributions`), so the brief comes back with
`status: "needs_clarification"` and the screen "Уточните важные детали" with three answer fields.

- The flag is a boolean (anything else → HTTP 400); it is kept when other config fields are sent;
  `POST /__stub/reset` turns it off (back to `STUB_BRIEF_QUESTIONS` env, default off).
- It works together with modes: e.g. `{"briefQuestions":true,"byStep":{"brief":"slow:2000"}}`.
- e2e: `tests/e2e/brief-questions.spec.ts` (turns it on in `beforeEach`, resets in `afterEach`).

## Comparator agreement (`compareAgreement`, `compareCriticality`, speed-skip)

By default the `compare` answer has `overallAgreement: 0.7` and one disagreement of criticality
`important`, so Round 2 runs (all older tests rely on this).

```bash
# 85 % agreement, nobody against -> the app skips Round 2 (COUNCIL_ROUND2_SKIP_AGREEMENT, default 80)
curl -s -X POST http://127.0.0.1:4100/__stub/config -d '{"compareAgreement":0.85,"compareCriticality":"important"}'
# 95 % but a "critical" disagreement (someone is against) -> Round 2 runs
curl -s -X POST http://127.0.0.1:4100/__stub/config -d '{"compareAgreement":0.95,"compareCriticality":"critical"}'
```

`compareAgreement` is a number 0..1, `compareCriticality` is `critical` / `important` / `optional`;
`null` returns to the default; anything else -> HTTP 400; `POST /__stub/reset` clears both.
e2e: `tests/e2e/speed-skip.spec.ts`, `tests/e2e/byok-speed-skip.spec.ts`.

## Test keys and the access log (byok)

The `Authorization` header picks the answer (substring of the key):

| Key contains | `GET /key` | model calls (`/chat/completions`, `/messages`) |
| --- | --- | --- |
| `BADKEY` | HTTP 401 | HTTP 401 |
| `PAY402` | HTTP 402 | HTTP 402 |
| `NOCREDIT` | 200 with `limit_remaining: 0` | HTTP 402 |
| `KEYDOWN` | HTTP 503 | normal |
| anything else (e.g. `stub-key`) | 200, `limit_remaining: 98.75` | normal |

```bash
# every non-control request: [{at, method, path, auth}] (auth = the Authorization header as received)
curl -s http://127.0.0.1:4100/__stub/access
```

The access log is separate from `/__stub/requests` (model calls only), so older tests keep their counts;
`POST /__stub/reset` clears both. byok e2e uses it to prove that no request leaves the server without a
visitor key and that the owner's key never reaches the stub.
