// Display formatting helpers (moved 1:1 from app/page.tsx).
import type {
  RiskSeverity,
  RoleTelemetry,
} from "@/components/council/types";

export function formatUsd(
  value: number | null | undefined,
): string {
  if (value === null || value === undefined) {
    return "—";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(value);
}

export function formatDuration(milliseconds: number): string {
  const seconds = milliseconds / 1000;

  if (seconds < 60) {
    return `${seconds.toFixed(1).replace(".", ",")} с`;
  }

  return `${Math.floor(seconds / 60)} мин ${Math.round(
    seconds % 60,
  )} с`;
}

export function privacyLabel(
  privacyMode: RoleTelemetry["privacyMode"],
): string {
  return privacyMode === "zdr"
    ? "данные не хранятся у провайдера (ZDR)"
    : "без сбора данных (тестовый режим)";
}

export function riskClass(
  severity: RiskSeverity,
): string {
  if (severity === "critical") {
    return "border-red-500/30 bg-red-500/10 text-red-200";
  }

  if (severity === "high") {
    return "border-orange-500/30 bg-orange-500/10 text-orange-200";
  }

  if (severity === "low") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-200";
  }

  return "border-amber-500/30 bg-amber-500/10 text-amber-200";
}
