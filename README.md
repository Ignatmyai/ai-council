<div align="center">

# MY AI Council

**One hard decision. Five AI experts. One Decision Card.**

Five frontier models play fixed roles — Architect, Critic, Researcher, Business, Risk —
answer alone, argue where they disagree, and a neutral chair writes one card.
Dissent is kept, money is capped, and a weak quorum never produces a confident answer.

**[▶ Live demo](https://ignatmyai.github.io/ai-council/?demo=1)** · [Русская версия](#по-русски) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Benchmark](#honest-benchmark)

![MY AI Council — Decision Card](docs/screenshot-decision.png)

<table><tr>
<td><img src="docs/screenshot-start.png" alt="Start screen" /></td>
<td><img src="docs/screenshot-light-en.png" alt="Light theme, English" /></td>
<td width="22%"><img src="docs/screenshot-mobile.png" alt="Mobile" /></td>
</tr></table>

</div>

## Why another "LLM council"?

Asking several models at once is not new — Karpathy's `llm-council`, Perplexity's Model Council
and a dozen forks do it. Three things are different here:

| | Typical council | MY AI Council |
|---|---|---|
| Who answers | Model brands | **Roles with a mission and forbidden behaviour** (the Critic must try to disprove; Risk must find irreversible steps) |
| Spending | Pay whatever it costs | **Hard cap**: the worst-case price of each call is reserved *before* it starts, so total spend cannot exceed the limit |
| Partial failure | Answer anyway | **Quorum**: 5/5 full · 3–4 answered → card with lowered confidence and a warning · fewer → no card |
| Output | A merged answer | **Decision Card**: decision, why, next steps, risks, stop conditions, open questions, rejected options, **minority view** |
| Debate | Always, or never | **Only when it matters**: round 2 runs only if the chair finds real disagreement *and* the budget allows it |
| Language | English | **Russian and English** UI and answers |
| Your key | Sent to someone's server | **Runs in your browser**: with your own key the browser talks to OpenRouter directly, no backend involved |

## How it works

```
question ─▶ Round 1: experts answer alone, in parallel (anonymised as Expert A–E)
          ─▶ Quorum check
          ─▶ Chair maps consensus / disagreement / unique insights (blind to model names)
          ─▶ Round 2 (Consilium only, only if they disagree and money allows)
          ─▶ Chair writes the Decision Card, keeping the minority view
```

Two modes:

- **Консультация / Consultation** — 3 experts, one round. Fast and cheap.
- **Консилиум / Consilium** — 5 experts, debate round when they disagree.

Every expert has a same-tier fallback model used once on timeout or error.
Every model is configurable (`COUNCIL_MODEL_*`), any OpenRouter model works.

## Quick start

```bash
git clone https://github.com/Ignatmyai/ai-council.git
cd ai-council
npm install
npm run dev        # http://localhost:3000
```

- **No key** → click **Watch demo**: a prepared, clearly labelled example session
  (or open the [hosted demo](https://ignatmyai.github.io/ai-council/?demo=1)).
- **Your key** → paste an [OpenRouter](https://openrouter.ai/keys) key in the sidebar.
  The whole council then runs in your browser and calls OpenRouter directly;
  the key is stored only in `localStorage` and never reaches a server of ours.
- **Server key** → copy `.env.example` to `.env.local` and set `OPENROUTER_API_KEY`.
  ⚠️ If you deploy publicly with a server key, anyone can spend it up to
  `COUNCIL_MAX_BUDGET_USD` per session — put it behind auth.

### Deploy

- **Static (GitHub Pages / any CDN)**: `npm run build:pages` → `out/`. The included
  workflow `.github/workflows/pages.yml` publishes it on every push to `main`
  (Settings → Pages → Source: GitHub Actions). Visitors bring their own key.
- **Server (Vercel, VPS)**: `npm run build && npm start`; `/api/council` streams the
  same events with a server key and a per-session cap.

## Honest benchmark

Research is mixed: multi-agent debate sometimes beats a single model and sometimes
makes answers worse ([Wynn et al.](https://arxiv.org/abs/2509.05396),
[Li et al., Self-MoA](https://arxiv.org/abs/2502.00674)).
So this repo ships a script to measure it instead of claiming it:

```bash
npm run dev &
OPENROUTER_API_KEY=... npm run bench -- --mode consultation --limit 10
```

It runs the council and one strong model on the same 10 decisions, has a blind judge
pick the more useful answer, and prints win rate, average cost and time.
Results are written to `bench-results.json`. Publish whatever it shows.

## Use it from Claude Code / Codex

`skill/council/SKILL.md` is an Agent Skill that calls a running council and reports the
Decision Card back, including the minority view and the cost.

## Stack

Next.js 16 · React 19 · TypeScript · OpenRouter · zero UI dependencies · no database
(history lives in the browser).

## Story

Built in summer 2026 as the "board of directors" for MY AI OS, an AI operating system for
small businesses. The first version worked but had real bugs — a budget guard that let
$0.60 through a $0.05 limit, a UI that hung forever when experts agreed too fast, and a
3 700-line page. This is the cleaned-up, open version with those lessons built in.

## License

MIT

---

## По-русски

**MY AI Council** — совет из пяти ИИ-экспертов для сложных решений.

- Пять ролей: архитектор, критик, исследователь, бизнес, риски. У каждой своя задача и запреты.
- Эксперты отвечают независимо и анонимно; председатель показывает, где они согласны, где спорят и кто заметил то, чего не видят другие.
- **Консультация** — 3 эксперта, быстро и дёшево. **Консилиум** — 5 экспертов и раунд спора, если есть разногласия.
- **Жёсткий потолок расходов**: худшая цена вызова резервируется до его старта, превысить лимит нельзя.
- **Кворум**: если ответили меньше трёх экспертов, карточка не выдаётся.
- **Карточка решения**: решение, почему, шаги, риски, когда остановиться, что выяснить, отвергнутые варианты и **особое мнение**.
- Интерфейс и ответы на русском и английском, светлая и тёмная тема, выгрузка в Markdown.

- Со своим ключом всё работает прямо в браузере: ключ не уходит ни на какой сервер.

[Демо](https://ignatmyai.github.io/ai-council/?demo=1&lang=ru) · запуск у себя: `npm install && npm run dev`, затем ключ OpenRouter в боковой панели или кнопка «Смотреть демо».
