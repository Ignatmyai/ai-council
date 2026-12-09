// pages-demo: Russian texts for the recorded demo example. The local stub
// (tests/stub-openrouter/server.mjs) answers in English with a "[STUB]" mark; the demo shows the same
// answers in Russian, fitted to the demo question (lib/demo/mode.ts). Every stub phrase must be here:
// record-demo.spec.ts fails if any "[STUB]" is left in the recording.

// English role names of the engine (lib/council/registry.ts) -> names on screen (role-labels.ts).
const ROLE_RU: Record<string, string> = {
  "Chief Architect": "Архитектор",
  "Chief Critic": "Критик",
  "Independent Researcher": "Исследователь",
  "Chief Product and Business": "Продукт и бизнес",
  "Chief Security and Risk": "Безопасность и риски",
};

export const DEMO_TITLE = "Переходить ли на CRM в этом квартале или подождать до следующего";

const PHRASES: Record<string, string> = {
  // brief
  "Context restated from the user's message.":
    "Команда из 8 человек ведёт заказы в общих таблицах; отдельного администратора нет.",
  "Reach a clear, reversible decision.": "Принять понятное и обратимое решение.",
  "Limited budget and a small team.": "Ограниченный бюджет и небольшая команда.",
  "The decision is accepted and a first step is taken within two weeks.":
    "Решение принято, первый шаг сделан в течение двух недель.",
  "The user described the situation in their own words.":
    "Ситуация описана своими словами, без цифр по заказам.",
  "The current setup keeps working while the change is prepared.":
    "Таблицы продолжают работать, пока готовится переход.",
  "Exact cost of the alternative option.": "Точная стоимость CRM для команды из 8 человек.",
  // Round 1
  "A staged rollout keeps the decision reversible.": "Поэтапный переход оставляет решение обратимым.",
  "The first step gives real data instead of guesses.": "Первый шаг даёт настоящие данные вместо догадок.",
  "The team can spend a few days on a pilot.": "Команда может выделить несколько дней на пилот.",
  "Do everything at once": "Перевести всё сразу",
  "Too risky without data.": "Слишком рискованно без данных.",
  "Pilots reduce rework": "Пилот снижает объём переделок",
  "General engineering practice": "Обычная практика внедрения",
  "The pilot is too small to be representative": "Пилот слишком мал, чтобы судить по нему",
  "Define success metrics before starting.": "Заранее договориться о мерах успеха.",
  "Reasonable, but key numbers are unknown.": "Разумно, но ключевые цифры неизвестны.",
  "Someone may argue the pilot only delays the decision.":
    "Кто-то скажет, что пилот только откладывает решение.",
  "Write down success metrics.": "Записать меры успеха.",
  "Run a one-week pilot.": "Провести пилот на одну неделю.",
  // comparison
  "Start with a small pilot.": "Начать с небольшого пилота.",
  "Decide now, the pilot only delays.": "Решать сейчас, пилот только оттягивает.",
  "The roles mostly agree on a staged approach; timing is disputed.":
    "Эксперты в основном согласны на поэтапный переход; спорят о сроках.",
  Reversibility: "Обратимость",
  "Keep the first step reversible.": "Первый шаг должен быть обратимым.",
  "Timing changes cost and risk.": "От сроков зависят затраты и риск.",
  "Is a one-week pilot worth the delay?": "Стоит ли недельный пилот такой задержки?",
  "Unclear success metrics": "Неясные меры успеха",
  "Agree on metrics before the pilot.": "Договориться о мерах успеха до пилота.",
  "What exact budget is available?": "Какой точно бюджет есть на переход?",
  // Round 2
  "The delay concern is valid; a fixed deadline answers it.":
    "Опасение о задержке справедливо; жёсткий срок его снимает.",
  "Timing: one-week pilot with a hard stop.": "Сроки: пилот на неделю с жёсткой остановкой.",
  "Budget size is still open.": "Размер бюджета пока не решён.",
  "Run a one-week pilot, then decide with the measured data.":
    "Провести недельный пилот, затем решать по измеренным данным.",
  // chair
  "Run a one-week pilot with fixed success metrics, then decide.":
    "Провести недельный пилот CRM на части заказов с заранее заданными мерами успеха, затем решать о полном переходе.",
  "All roles agreed the first step must be reversible.":
    "Все эксперты согласились, что первый шаг должен быть обратимым.",
  "Round 2 settled the timing dispute with a hard deadline.":
    "Второй раунд снял спор о сроках жёстким сроком пилота.",
  "Decide immediately": "Решить сразу",
  "Not enough data.": "Недостаточно данных.",
  "The team can run the pilot within a week.": "Команда успеет провести пилот за неделю.",
  "A pilot gives measurable data": "Пилот даёт измеримые данные",
  "Round 1 and Round 2 positions": "Позиции экспертов в первом и втором раундах",
  "Spend the minimum.": "Тратить минимум.",
  "Reserve budget for a full rollout.": "Сразу заложить бюджет на полный переход.",
  "Affects how fast the rollout can follow the pilot.":
    "Влияет на то, как быстро полный переход последует за пилотом.",
  "Pilot results are ambiguous": "Итоги пилота окажутся неоднозначными",
  "Define metrics in advance.": "Задать меры успеха заранее.",
  "Write success metrics.": "Записать меры успеха.",
  "Start the pilot.": "Запустить пилот.",
  "Review results in one week.": "Разобрать итоги через неделю.",
  "Broad agreement, open budget question.": "Широкое согласие, вопрос бюджета открыт.",
  "The budget decision needs a human owner.": "Решение о бюджете должен принять человек.",
  // short topics last (they are prefixes of longer phrases above)
  Timing: "Сроки",
  Budget: "Бюджет",
};

const role = (name: string) => ROLE_RU[name.trim()] ?? name.trim();

// Longest phrases first, so "[STUB] Timing" never eats "[STUB] Timing changes cost and risk.".
const ORDERED = Object.entries(PHRASES).sort((a, b) => b[0].length - a[0].length);

export function stubToRussian(text: string, question: string): string {
  let out = text
    .replace(/\[STUB\] ([^\n"]+?): independent view on "[\s\S]*?"\./g, (_m, name: string) =>
      `${role(name)}: независимый взгляд на переход с таблиц на CRM.`,
    )
    .replace(/\[STUB\] ([^\n"]+?) recommends a staged rollout with a review after the first step\./g, (_m, name: string) =>
      `${role(name)}: переходить поэтапно, с разбором итогов после первого шага.`,
    )
    .replace(/\[STUB\] ([^\n"]+?): accepts a short pilot with a fixed deadline\./g, (_m, name: string) =>
      `${role(name)}: согласен на короткий пилот с жёстким сроком.`,
    );
  for (const [english, russian] of ORDERED) {
    out = out.split(`[STUB] ${english}`).join(russian);
  }
  // Brief "decision": "[STUB] " + the start of the user's text (the stub echoes it).
  out = out.replace(/\[STUB\] [^\n"]*/g, (match) =>
    question.startsWith(match.slice(7, 40)) || match.includes(question.slice(0, 30)) ? DEMO_TITLE : match,
  );
  return out;
}

// Deep copy with every string translated.
export function translateDeep<T>(value: T, question: string): T {
  if (typeof value === "string") return stubToRussian(value, question) as T;
  if (Array.isArray(value)) return value.map((item) => translateDeep(item, question)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, translateDeep(item, question)]),
    ) as T;
  }
  return value;
}
