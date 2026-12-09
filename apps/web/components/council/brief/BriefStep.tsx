// Step 2 container (moved 1:1 from app/page.tsx).
import { BriefLoading } from "@/components/council/brief/BriefLoading";
import { BriefReview } from "@/components/council/brief/BriefReview";
import type { CouncilWorkflow } from "@/components/council/use-council-workflow";

export function BriefStep({
  council,
}: {
  council: CouncilWorkflow;
}) {
  const {
    briefLoading,
    briefResult,
    clarificationAnswers,
    setClarificationAnswers,
    loading,
    briefError,
    setBriefError,
    composerBusy,
    clearPreparedBrief,
    clarificationComplete,
  } = council;

  return (
    <section className="p-6 sm:p-8 lg:p-10">
      {briefLoading && (
        <BriefLoading />
      )}

      {briefResult && (
        <BriefReview
          briefResult={briefResult}
          clarificationAnswers={clarificationAnswers}
          setClarificationAnswers={setClarificationAnswers}
          loading={loading}
          briefError={briefError}
          setBriefError={setBriefError}
          composerBusy={composerBusy}
          clearPreparedBrief={clearPreparedBrief}
          clarificationComplete={clarificationComplete}
        />
      )}
    </section>
  );
}
