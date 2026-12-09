// Russian labels for what the interface shows (ru-texts). Display only: role ids, role names in
// prompts, JSON values in .data and the API contract stay as they are (English); the screen maps them here.

// Role ids and English names from lib/council/registry.ts -> one Russian name everywhere.
const ROLE_LABELS_BY_ID: Record<string, string> = {
  chief_architect: "Архитектор",
  chief_critic: "Критик",
  independent_researcher: "Исследователь",
  chief_product: "Продукт и бизнес",
  chief_security: "Безопасность и риски",
};

const ROLE_LABELS_BY_NAME: Record<string, string> = {
  "chief architect": "Архитектор",
  "chief critic": "Критик",
  "independent researcher": "Исследователь",
  "chief product and business": "Продукт и бизнес",
  "chief security and risk": "Безопасность и риски",
};

// By id first, then by the English name; an unknown role keeps the name it came with.
export function roleLabel(
  roleId: string | null | undefined,
  roleName?: string | null,
): string {
  if (roleId && ROLE_LABELS_BY_ID[roleId]) {
    return ROLE_LABELS_BY_ID[roleId];
  }

  const byName = roleName
    ? ROLE_LABELS_BY_NAME[roleName.trim().toLowerCase()]
    : undefined;

  return byName ?? roleName ?? roleId ?? "Эксперт";
}

export function roleLabels(roleIds: string[]): string {
  return roleIds.map((id) => roleLabel(id)).join(", ");
}

// Round 2 stance (maintain / revise / partially_revise).
export function stanceLabel(stance: string): string {
  if (stance === "maintain") return "позиция сохранена";
  if (stance === "revise") return "позиция изменена";
  if (stance === "partially_revise") return "позиция частично изменена";
  return stance;
}

// Risk severity (low / medium / high / critical).
export function severityLabel(severity: string): string {
  if (severity === "low") return "низкий";
  if (severity === "medium") return "средний";
  if (severity === "high") return "высокий";
  if (severity === "critical") return "критический";
  return severity;
}

// Disagreement criticality (critical / important / optional).
export function criticalityLabel(criticality: string): string {
  if (criticality === "critical") return "критично";
  if (criticality === "important") return "важно";
  if (criticality === "optional") return "второстепенно";
  return criticality;
}

// Agreement strength (strong / moderate).
export function strengthLabel(strength: string): string {
  if (strength === "strong") return "уверенно";
  if (strength === "moderate") return "умеренно";
  return strength;
}

// Final decision confidence level (Low / Medium / High).
export function confidenceLevelLabel(level: string): string {
  if (level === "Low") return "низкая";
  if (level === "Medium") return "средняя";
  if (level === "High") return "высокая";
  return level;
}
