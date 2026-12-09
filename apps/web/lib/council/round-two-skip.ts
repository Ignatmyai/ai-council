// When Round 2 (the debate) is skipped (speed-skip).
//
// Round 2 costs five flagship calls and most of the council time. It is skipped — free, no
// model request, every role keeps its Round 1 position — when:
//   1. there is nothing to argue about: no disagreements and no open questions (fix-engine); or
//   2. the comparator's agreement is at or above COUNCIL_ROUND2_SKIP_AGREEMENT (default 80 %)
//      and nobody is "against": no disagreement of criticality "critical".
//
// "Against" = a disagreement the comparator marked "critical" (its schema: critical / important /
// optional; the UI shows "критично"). That is the only structured "a role holds the opposite
// position on a point that changes the decision" in the comparison. "important" / "optional"
// disagreements and open questions do not block the skip: the chair still receives them in the
// comparison and keeps them as remaining dissent.
//
// No node imports: the phrase is also used by the client components.

export const ROUND_TWO_SKIP_AGREEMENT_ENV =
  "COUNCIL_ROUND2_SKIP_AGREEMENT";

export const DEFAULT_ROUND_TWO_SKIP_AGREEMENT_PERCENT = 80;

// Shown to the person in the final decision when Round 2 was skipped.
export const ROUND_TWO_SKIPPED_NOTE =
  "Эксперты согласились, спор не понадобился.";

// COUNCIL_ROUND2_SKIP_AGREEMENT -> threshold in percent (0..100).
//   "80", "85.5", "80%", "0.5%" -> percent (with "%" always percent);
//   without "%" a number from 0 to 1 is a fraction: "0.8" -> 80, "1" -> 100, "0" -> 0;
//   a comma works as the decimal point ("0,8" -> 80);
//   unset, empty, not a number, negative or above 100 -> default 80.
// "100" means: skip only at full agreement (and still never with a "critical" disagreement).
export function parseRoundTwoSkipAgreement(
  raw: string | undefined | null,
): number {
  const trimmed =
    (raw ?? "").trim();

  const percentSign =
    trimmed.endsWith("%");

  const text =
    trimmed
      .replace(/%$/, "")
      .trim()
      .replace(",", ".");

  if (
    !text ||
    !/^\d+(\.\d+)?$/.test(text)
  ) {
    return DEFAULT_ROUND_TWO_SKIP_AGREEMENT_PERCENT;
  }

  const value =
    Number(text);

  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > 100
  ) {
    return DEFAULT_ROUND_TWO_SKIP_AGREEMENT_PERCENT;
  }

  return !percentSign && value <= 1
    ? value * 100
    : value;
}

export function roundTwoSkipAgreementPercent(): number {
  return parseRoundTwoSkipAgreement(
    process.env[
      ROUND_TWO_SKIP_AGREEMENT_ENV
    ],
  );
}

// Comparator agreement (schema 0..1) in percent. A model that answered in percent (e.g. 85)
// is read as percent instead of 8500 %.
export function agreementPercent(
  overallAgreement: number,
): number {
  if (
    typeof overallAgreement !==
      "number" ||
    !Number.isFinite(
      overallAgreement,
    ) ||
    overallAgreement < 0
  ) {
    return 0;
  }

  return overallAgreement <= 1
    ? overallAgreement * 100
    : Math.min(
        100,
        overallAgreement,
      );
}

type ComparisonForSkip = {
  overallAgreement: number;
  disagreements: ReadonlyArray<{
    criticality: string;
  }>;
  unresolvedQuestions: readonly string[];
};

export function shouldSkipRoundTwo(
  comparison: ComparisonForSkip,
  thresholdPercent: number =
    roundTwoSkipAgreementPercent(),
): boolean {
  const disagreements =
    comparison.disagreements ?? [];

  const questions =
    comparison.unresolvedQuestions ?? [];

  if (
    disagreements.length === 0 &&
    questions.length === 0
  ) {
    return true;
  }

  const hasAgainst =
    disagreements.some(
      (item) =>
        item.criticality ===
        "critical",
    );

  // 1e-9: 0.8 * 100 must count as 80, not 79.99999.
  return (
    !hasAgainst &&
    agreementPercent(
      comparison.overallAgreement,
    ) +
      1e-9 >=
      thresholdPercent
  );
}
