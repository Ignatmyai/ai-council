// Demo build for GitHub Pages (pages-demo): `npm run build:pages` sets NEXT_PUBLIC_COUNCIL_DEMO=1.
// Next inlines the value at build time, so in the normal build (owner / byok) DEMO_MODE is a
// constant false and nothing below changes the app.
// In the demo there is no server and no key: every same-origin /api/* request of the browser is
// answered from a recorded example (components/demo/demo-api.ts, data lib/demo/recorded-example.json,
// recorded from the local OpenRouter stub by `npm run demo:record`).
export const DEMO_MODE = process.env.NEXT_PUBLIC_COUNCIL_DEMO === "1";

export const DEMO_BANNER_TEXT =
  "Демо: ответы заранее записаны. Настоящий совет — со своим ключом OpenRouter";

// The question of the recorded example (prefilled on the main screen in the demo).
// Neutral, invented; no owner data.
export const DEMO_QUESTION =
  "Небольшая команда из 8 человек ведёт заказы в общих таблицах. Переходить на CRM уже в этом квартале или подождать до следующего? Бюджет ограничен, отдельного администратора нет.";
