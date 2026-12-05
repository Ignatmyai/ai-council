---
name: council
description: Run a hard, high-stakes decision through MY AI Council — five AI experts with fixed roles (Architect, Critic, Researcher, Business, Risk) answer independently, debate if they disagree, and a chair returns one Decision Card with dissent kept. Use for "council this", "pressure-test this decision", "should we X or Y" when the cost of a wrong call is high.
---

# MY AI Council

Use this when the user faces a decision that is expensive or hard to reverse.
Do not use it for simple factual questions — one model is cheaper and as good there.

## Requirements

A running MY AI Council server (local `npm run dev` or a deployed instance) and an
OpenRouter key, either on the server (`OPENROUTER_API_KEY`) or passed per request.

```bash
COUNCIL_URL="${COUNCIL_URL:-http://localhost:3000}"
```

## Run

1. Rewrite the user's request as one clear decision question. Put numbers and
   constraints into `context`. Ask at most one clarifying question if the
   decision itself is unclear.
2. Pick the mode: `consultation` (3 experts, cheap, default) or `consilium`
   (5 experts + debate round) when stakes are high.
3. Call the API and keep only the final events:

```bash
curl -sN "$COUNCIL_URL/api/council" \
  -H "Content-Type: application/json" \
  -H "x-openrouter-key: $OPENROUTER_API_KEY" \
  -d '{"question":"<decision>","context":"<facts>","mode":"consultation","budgetUsd":0.5,"lang":"en"}' \
  | grep '^data:' | sed 's/^data: //' \
  | jq -c 'select(.type=="decision" or .type=="comparison" or .type=="quorum" or .type=="error" or .type=="done")'
```

## Report back

- The decision in one sentence and the confidence.
- Next steps and stop conditions.
- The minority view (`dissentKept`) — never drop it.
- What it cost (`done.totals.costUsd`) and whether quorum was full.
- If quorum failed or the budget ran out, say so plainly; do not invent a decision.
