import { chairModel, councilRoles } from "@/lib/roles";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({
    ok: true,
    version: "1.0.0",
    serverKey: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    roles: councilRoles().map((role) => ({ id: role.id, model: role.model, fallback: role.fallback })),
    chair: chairModel(),
  });
}
