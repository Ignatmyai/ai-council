export type RoadmapItem = {
  title: string;
  status: "done" | "active" | "planned";
  summary: string;
};

export const roadmapItems: RoadmapItem[] = [
  {
    title: "Sprint 1 — Foundation",
    status: "done",
    summary: "Shared models, web shell, and implementation bible are in place.",
  },
  {
    title: "Sprint 2 — Session flow",
    status: "active",
    summary: "Session creation, uploads, and progress tracking are next.",
  },
  {
    title: "Sprint 3 — Expert orchestration",
    status: "planned",
    summary: "Multi-expert review cards and synthesis will be added.",
  },
  {
    title: "Sprint 4 — Persistence and quality",
    status: "planned",
    summary: "History, retries, and quality evaluation will be introduced.",
  },
  {
    title: "Sprint 5 — Release hardening",
    status: "planned",
    summary: "CI, deployment, monitoring, and launch readiness will be completed.",
  },
];
