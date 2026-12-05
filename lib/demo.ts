import type { CouncilEvent, Lang, RoleAnswer, RoleId } from "./types";

/**
 * Demo mode: no API key → the UI replays this scripted session so visitors can
 * see the whole flow. It is an illustrative, hand-written example, not a real
 * model run, and the UI says so.
 */

type DemoRole = { id: RoleId; label: string; model: string; answer: RoleAnswer };

const RU: { question: string; roles: DemoRole[]; comparison: Extract<CouncilEvent, { type: "comparison" }>["comparison"]; card: Extract<CouncilEvent, { type: "decision" }>["card"] } = {
  question: "Небольшой цветочный магазин: запускать подписку на букеты сейчас (декабрь) или подождать до весны?",
  roles: [
    {
      id: "architect", label: "Expert C", model: "anthropic/claude-opus-5",
      answer: {
        summary: "Запускать сейчас, но как пилот на 30 подписчиков, а не как полноценный продукт.",
        recommendation: "Пилот в декабре: 2 тарифа, ручная сборка, оплата помесячно, без автосписаний.",
        reasoning: ["Декабрь и февраль — пики спроса, на них проще набрать первых клиентов", "Пилот проверяет логистику до того, как в неё вкладываться"],
        assumptions: ["Есть свободные мощности флориста в будни"],
        missingInfo: ["Текущая маржа букета", "Сколько заказов в неделю магазин уже собирает"],
        risks: [{ risk: "Перегрузка в пиковые дни 14 февраля и 8 марта", severity: "high", mitigation: "Доставка подписчикам — за день до пика" }],
        confidence: 0.7,
        dissent: ["Критик, вероятно, скажет, что зимой выше закупочные цены"],
        nextActions: ["Посчитать маржу подписочного букета", "Опросить 20 постоянных клиентов"],
      },
    },
    {
      id: "critic", label: "Expert A", model: "openai/gpt-5.6-sol-pro",
      answer: {
        summary: "Сейчас запускать рискованно: зимой цветы дороже, а подписка фиксирует цену.",
        recommendation: "Ждать до марта, а в декабре только собрать лист ожидания.",
        reasoning: ["Закупка зимой дороже на 20–40% — маржа подписки может уйти в ноль", "Первые отписки после праздников испортят метрики пилота"],
        assumptions: ["Цена подписки фиксируется на 3 месяца"],
        missingInfo: ["Есть ли у поставщика фиксированные зимние цены"],
        risks: [{ risk: "Отрицательная маржа в январе", severity: "high", mitigation: "Цена подписки с зимней надбавкой или помесячная" }],
        confidence: 0.6,
        dissent: ["Не согласен, что пики спроса помогают подписке: в пик люди покупают разово"],
        nextActions: ["Запросить у поставщика цены на январь–март"],
      },
    },
    {
      id: "product", label: "Expert B", model: "google/gemini-3.1-pro-preview",
      answer: {
        summary: "Запускать сейчас как подарочную подписку на 3 месяца — это декабрьский товар.",
        recommendation: "Продавать «подписку в подарок» к Новому году, предоплата за 3 месяца.",
        reasoning: ["Подарочная подписка закрывает вопрос «что подарить» и даёт предоплату", "Предоплата снимает риск кассового разрыва"],
        assumptions: ["Клиенты магазина покупают подарки"],
        missingInfo: ["Средний чек новогодних заказов"],
        risks: [{ risk: "Получатели подарка не продлят", severity: "medium", mitigation: "Скидка на продление в третьем букете" }],
        confidence: 0.75,
        dissent: [],
        nextActions: ["Сделать открытку-сертификат", "Сделать страницу оплаты подписки"],
      },
    },
  ],
  comparison: {
    agreementScore: 0.55,
    consensus: ["Нужен небольшой пилот, а не полный запуск", "Без расчёта маржи решение принимать нельзя"],
    disagreements: [{ topic: "Когда стартовать", positions: [{ expert: "Expert A", stance: "В марте, сейчас только лист ожидания" }, { expert: "Expert C", stance: "В декабре, пилот на 30 человек" }, { expert: "Expert B", stance: "В декабре, как подарочный товар" }] }],
    uniqueInsights: [{ expert: "Expert B", insight: "Подарочная подписка с предоплатой снимает зимний риск по марже" }],
    ranking: ["Expert B", "Expert C", "Expert A"],
    needsRoundTwo: true,
  },
  card: {
    decision: "Запустить в декабре подарочную подписку на 3 месяца с предоплатой, ограниченную 30 местами; полный запуск — в марте по итогам пилота.",
    rationale: ["Предоплата снимает риск отрицательной маржи зимой", "Декабрь — естественный спрос на подарки", "Пилот проверяет логистику до больших вложений"],
    alternatives: [{ option: "Ждать до марта", whyNot: "Теряется новогодний спрос, а данные пилота появятся только летом" }],
    risks: [{ risk: "Зимние закупочные цены", severity: "high", mitigation: "Цена с зимней надбавкой, предоплата" }, { risk: "Перегрузка 14 февраля и 8 марта", severity: "medium", mitigation: "Доставка подписчикам за день до пика" }],
    openQuestions: ["Маржа подписочного букета при зимних ценах", "Сколько букетов в неделю флорист соберёт без найма"],
    nextSteps: ["Посчитать маржу на январских ценах", "Сделать открытку-сертификат и страницу оплаты", "Открыть 30 мест до 20 декабря"],
    stopConditions: ["Маржа ниже 25% при зимних ценах", "Больше 20% подписчиков жалуются на качество"],
    dissentKept: ["Критик: пиковые дни продают разовые букеты, а не подписки — не ждите большого роста от праздников"],
    confidence: 0.68,
    confidenceNote: "Эксперты сошлись на пилоте, но маржа не посчитана — это главный пробел.",
  },
};

const EN: typeof RU = {
  question: "A small flower shop: launch a bouquet subscription now (December) or wait until spring?",
  roles: [
    { ...RU.roles[0], answer: { ...RU.roles[0].answer, summary: "Launch now, but as a 30-subscriber pilot, not a full product.", recommendation: "December pilot: two plans, manual assembly, monthly payment, no auto-renewal.", reasoning: ["December and February are demand peaks, easier to win first customers", "A pilot tests delivery before money goes into it"], assumptions: ["The florist has spare capacity on weekdays"], missingInfo: ["Current bouquet margin", "Weekly order volume today"], risks: [{ risk: "Overload on Feb 14 and Mar 8", severity: "high", mitigation: "Deliver to subscribers the day before the peak" }], dissent: ["The Critic will likely point to higher winter prices"], nextActions: ["Compute subscription margin", "Ask 20 regular customers"] } },
    { ...RU.roles[1], answer: { ...RU.roles[1].answer, summary: "Launching now is risky: flowers cost more in winter and a subscription locks the price.", recommendation: "Wait until March; in December only collect a waiting list.", reasoning: ["Winter wholesale is 20–40% pricier, the margin may hit zero", "Post-holiday churn will spoil pilot metrics"], assumptions: ["Price is fixed for 3 months"], missingInfo: ["Whether the supplier offers fixed winter prices"], risks: [{ risk: "Negative margin in January", severity: "high", mitigation: "Winter surcharge or month-to-month price" }], dissent: ["Peaks sell one-off bouquets, not subscriptions"], nextActions: ["Get supplier prices for January–March"] } },
    { ...RU.roles[2], answer: { ...RU.roles[2].answer, summary: "Launch now as a 3-month gift subscription — it is a December product.", recommendation: "Sell a prepaid 'subscription as a gift' for New Year.", reasoning: ["Solves 'what to give' and brings prepayment", "Prepayment removes cash-flow risk"], assumptions: ["Customers buy gifts in this shop"], missingInfo: ["Average New Year order value"], risks: [{ risk: "Gift recipients will not renew", severity: "medium", mitigation: "Renewal discount in the third bouquet" }], nextActions: ["Design a gift card", "Build a subscription payment page"] } },
  ],
  comparison: {
    ...RU.comparison,
    consensus: ["A small pilot, not a full launch", "No decision without a margin calculation"],
    disagreements: [{ topic: "When to start", positions: [{ expert: "Expert A", stance: "March; only a waiting list now" }, { expert: "Expert C", stance: "December, 30-person pilot" }, { expert: "Expert B", stance: "December, as a gift product" }] }],
    uniqueInsights: [{ expert: "Expert B", insight: "A prepaid gift subscription removes the winter margin risk" }],
  },
  card: {
    ...RU.card,
    decision: "Launch a prepaid 3-month gift subscription in December, capped at 30 seats; full launch in March based on the pilot.",
    rationale: ["Prepayment removes the winter margin risk", "December has natural gift demand", "The pilot tests logistics before bigger spend"],
    alternatives: [{ option: "Wait until March", whyNot: "Misses New Year demand; pilot data would only arrive in summer" }],
    risks: [{ risk: "Winter wholesale prices", severity: "high", mitigation: "Winter surcharge, prepayment" }, { risk: "Overload on Feb 14 and Mar 8", severity: "medium", mitigation: "Deliver the day before the peak" }],
    openQuestions: ["Subscription bouquet margin at winter prices", "Bouquets per week the florist can handle without hiring"],
    nextSteps: ["Compute margin at January prices", "Make a gift card and payment page", "Open 30 seats before December 20"],
    stopConditions: ["Margin below 25% at winter prices", "More than 20% of subscribers complain about quality"],
    dissentKept: ["Critic: peak days sell one-off bouquets, not subscriptions — don't expect holiday growth"],
    confidenceNote: "Experts agree on a pilot, but the margin is not calculated yet — the main gap.",
  },
};

export function demoQuestion(lang: Lang): string {
  return (lang === "ru" ? RU : EN).question;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runDemo(lang: Lang, emit: (event: CouncilEvent) => void): Promise<void> {
  const data = lang === "ru" ? RU : EN;
  const fake = (model: string, cost: number, ms: number) => ({ model, promptTokens: 900, completionTokens: 700, costUsd: cost, latencyMs: ms, usedFallback: false });
  let spent = 0;
  emit({ type: "start", sessionId: "demo", mode: "consultation", roles: data.roles.map((r) => ({ id: r.id, model: r.model })), budgetUsd: 0.5, demo: true });
  emit({ type: "stage", stage: "round_one" });
  for (const role of data.roles) emit({ type: "role_start", round: 1, roleId: role.id, model: role.model });
  const order = [2, 0, 1];
  for (const index of order) {
    await wait(900 + index * 500);
    const role = data.roles[index];
    const usage = fake(role.model, 0.03 + index * 0.01, 9000 + index * 4000);
    spent += usage.costUsd;
    emit({ type: "role_done", round: 1, roleId: role.id, label: role.label, answer: role.answer, usage });
    emit({ type: "budget", spentUsd: spent, limitUsd: 0.5 });
  }
  emit({ type: "quorum", quorum: "full", completed: 3, requested: 3 });
  emit({ type: "stage", stage: "comparison" });
  await wait(1200);
  spent += 0.02;
  emit({ type: "comparison", comparison: data.comparison, labels: Object.fromEntries(data.roles.map((r) => [r.label, r.id])), usage: fake("google/gemini-2.5-pro", 0.02, 7000), skippedRoundTwo: "mode" });
  emit({ type: "budget", spentUsd: spent, limitUsd: 0.5 });
  emit({ type: "stage", stage: "synthesis" });
  await wait(1400);
  spent += 0.02;
  emit({ type: "decision", card: data.card, usage: fake("google/gemini-2.5-pro", 0.02, 8000) });
  emit({ type: "budget", spentUsd: spent, limitUsd: 0.5 });
  emit({ type: "stage", stage: "done" });
  emit({ type: "done", totals: { costUsd: spent, durationMs: 31000, tokens: 8000, calls: 5 } });
}
