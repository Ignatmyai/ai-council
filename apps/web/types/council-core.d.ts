declare module "../../../packages/council-core/src/index" {
  export type CouncilType = "architecture" | "business" | "security";
  export type SessionStatus = "draft" | "queued" | "running" | "completed" | "failed";

  export interface CouncilSession {
    id: string;
    title: string;
    prompt: string;
    councilType: CouncilType;
    status: SessionStatus;
    createdAt: string;
    updatedAt: string;
  }

  export interface CreateSessionInput {
    title: string;
    prompt: string;
    councilType: CouncilType;
  }

  export interface CreateSessionResponse {
    session: CouncilSession;
  }
}
