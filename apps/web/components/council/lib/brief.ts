// Brief helpers (moved 1:1 from app/page.tsx).
// NOTE: briefRiskLabel / briefRiskClass were unused in the old page.tsx (dead code); kept unchanged.
import type {
  BriefRiskLevel,
  CouncilBrief,
  CouncilType,
} from "@/components/council/types";

export function briefRiskLabel(
  riskLevel: BriefRiskLevel,
): string {
  const labels: Record<
    BriefRiskLevel,
    string
  > = {
    low: "Низкий риск",
    medium: "Средний риск",
    high: "Высокий риск",
    critical: "Критический риск",
  };

  return labels[riskLevel];
}

export function briefRiskClass(
  riskLevel: BriefRiskLevel,
): string {
  if (riskLevel === "critical") {
    return "border-red-500/30 bg-red-500/10 text-red-200";
  }

  if (riskLevel === "high") {
    return "border-orange-500/30 bg-orange-500/10 text-orange-200";
  }

  if (riskLevel === "low") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-200";
  }

  return "border-amber-500/30 bg-amber-500/10 text-amber-200";
}

export function inferCouncilType(
  brief: CouncilBrief,
): CouncilType {
  const searchableText = [
    brief.decision,
    ...brief.domains,
    ...brief.objectives,
    ...brief.constraints,
    ...brief.unknowns,
  ]
    .join(" ")
    .toLowerCase();

  const securityMarkers = [
    "security",
    "cyber",
    "privacy",
    "compliance",
    "threat",
    "vulnerability",
    "безопасност",
    "кибер",
    "конфиденциаль",
    "уязвимост",
    "угроз",
    "персональн",
    "комплаенс",
  ];

  if (
    securityMarkers.some(
      (marker) =>
        searchableText.includes(marker),
    )
  ) {
    return "security";
  }

  const architectureMarkers = [
    "architecture",
    "software",
    "platform",
    "infrastructure",
    "database",
    "api",
    "integration",
    "technical",
    "архитектур",
    "платформ",
    "инфраструктур",
    "база данных",
    "интеграц",
    "техническ",
    "программ",
    "искусственн",
    "модель ии",
  ];

  if (
    architectureMarkers.some(
      (marker) =>
        searchableText.includes(marker),
    )
  ) {
    return "architecture";
  }

  return "business";
}

export function briefListSection(
  title: string,
  values: string[],
): string {
  if (values.length === 0) {
    return "";
  }

  return [
    title,
    ...values.map(
      (value) => `- ${value}`,
    ),
  ].join("\n");
}

export function buildCouncilChallenge(
  sourceText: string,
  brief: CouncilBrief,
  answers: string[],
): string {
  const clarificationSection =
    brief.clarifyingQuestions.length > 0
      ? [
          "УТОЧНЯЮЩИЕ ВОПРОСЫ И ОТВЕТЫ",
          ...brief.clarifyingQuestions.flatMap(
            (question, index) => [
              `Вопрос ${index + 1}: ${question}`,
              `Ответ ${index + 1}: ${
                answers[index]?.trim() ||
                "Ответ не предоставлен"
              }`,
            ],
          ),
        ].join("\n")
      : "";

  return [
    "ИСХОДНЫЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ",
    sourceText.trim(),

    "ПОДГОТОВЛЕННЫЙ COUNCIL BRIEF",
    `Решение, которое требуется принять: ${brief.decision}`,

    briefListSection(
      "Контекст:",
      brief.context,
    ),

    briefListSection(
      "Цели:",
      brief.objectives,
    ),

    briefListSection(
      "Ограничения:",
      brief.constraints,
    ),

    briefListSection(
      "Критерии успеха:",
      brief.successCriteria,
    ),

    briefListSection(
      "Подтверждённые факты:",
      brief.knownFacts,
    ),

    briefListSection(
      "Предположения:",
      brief.assumptions,
    ),

    briefListSection(
      "Неизвестные факторы:",
      brief.unknowns,
    ),

    briefListSection(
      "Области анализа:",
      brief.domains,
    ),

    `Уровень риска: ${brief.riskLevel}`,

    clarificationSection,

    [
      "ТРЕБОВАНИЯ К АНАЛИЗУ",
      "- Не смешивать подтверждённые факты и предположения.",
      "- Явно указывать, где требуется дополнительная проверка.",
      "- Учитывать бюджет, ограничения, риски и критерии успеха.",
      "- Дать практическую рекомендацию и следующие действия.",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
