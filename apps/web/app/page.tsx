"use client";

import { WorkflowSteps } from "@/components/council/WorkflowSteps";
import { TaskStep } from "@/components/council/task/TaskStep";
import { BriefStep } from "@/components/council/brief/BriefStep";
import { DecisionStep } from "@/components/council/decision/DecisionStep";
import { ExpertDetails } from "@/components/council/details/ExpertDetails";
import { useCouncilWorkflow } from "@/components/council/use-council-workflow";

// Main screen. State and handlers: components/council/use-council-workflow.ts;
// screens: components/council/**. Split 1:1 from the old single-file page (split-page).
export default function HomePage() {
  const council =
    useCouncilWorkflow();

  const { workflowStep } =
    council;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Новое решение
        </h1>
      </header>

      <form
        onSubmit={council.handleComposerSubmit}
        className="overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/20"
      >
        <WorkflowSteps
          workflowStep={workflowStep}
        />

        {workflowStep === 1 && (
          <TaskStep
            challenge={council.challenge}
            setChallenge={council.setChallenge}
            setBriefError={council.setBriefError}
            composerBusy={council.composerBusy}
            briefError={council.briefError}
            briefLoading={council.briefLoading}
          />
        )}

        {workflowStep === 2 && (
          <BriefStep council={council} />
        )}

        {workflowStep === 3 && (
          <DecisionStep council={council} />
        )}
      </form>

      <ExpertDetails council={council} />
    </div>
  );
}
