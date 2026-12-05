import { runDemo } from "@/lib/demo";
import { runCouncil } from "@/lib/pipeline";
import type { CouncilEvent, CouncilRequest, Lang, Mode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const MAX_QUESTION = 4000;
const MAX_CONTEXT = 8000;

function serverCap(): number {
  const value = Number(process.env.COUNCIL_MAX_BUDGET_USD ?? "1");
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function parseRequest(body: unknown, usingServerKey: boolean): CouncilRequest | string {
  if (!body || typeof body !== "object") return "bad request";
  const b = body as Record<string, unknown>;
  const question = typeof b.question === "string" ? b.question.trim() : "";
  if (question.length < 10) return "question too short";
  if (question.length > MAX_QUESTION) return "question too long";
  const context = typeof b.context === "string" ? b.context.trim().slice(0, MAX_CONTEXT) : "";
  const mode: Mode = b.mode === "consilium" ? "consilium" : "consultation";
  const lang: Lang = b.lang === "en" ? "en" : "ru";
  let budgetUsd = Number(b.budgetUsd);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) budgetUsd = 0.5;
  budgetUsd = Math.min(budgetUsd, usingServerKey ? serverCap() : 20);
  return { question, context, mode, lang, budgetUsd };
}

export async function POST(request: Request): Promise<Response> {
  const userKey = request.headers.get("x-openrouter-key")?.trim() ?? "";
  const serverKey = process.env.OPENROUTER_API_KEY?.trim() ?? "";
  const apiKey = userKey || serverKey;
  const body = await request.json().catch(() => null);
  const demo = !apiKey || (body as { demo?: unknown } | null)?.demo === true;

  const parsed = demo
    ? ({ question: "demo", mode: "consultation", lang: (body as { lang?: Lang })?.lang === "en" ? "en" : "ru", budgetUsd: 0.5 } as CouncilRequest)
    : parseRequest(body, !userKey);
  if (typeof parsed === "string") {
    return Response.json({ error: parsed }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const emit = (event: CouncilEvent) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        if (demo) await runDemo(parsed.lang, emit);
        else await runCouncil(parsed, apiKey, emit, request.signal);
      } catch (error) {
        emit({ type: "error", message: error instanceof Error ? error.message : "unknown" });
      } finally {
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
