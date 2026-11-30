// Rule findings + LLM narrative for the dashboard. The page shows rule text first, then swaps this in.
import { NextResponse } from "next/server";
import { dataClient } from "@/lib/supabase/server";
import { loadDashboard } from "@/lib/data";
import { parseRange } from "@/lib/period";
import { findings, narrate, forRole } from "@/lib/agents/insights";
import { canSee } from "@/lib/rbac";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { sb, user } = await dataClient();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  if (!canSee(user.role, "brief")) return NextResponse.json({ error: "Your role has no brief." }, { status: 403 });
  // A project director's brief is always their own studio, whatever the request says.
  const studio = user.role === "project_manager" && user.studio ? user.studio : sp.get("studio") || null;
  const stageRaw = sp.get("stage");
  const stage = stageRaw && /^\d+$/.test(stageRaw) ? Number(stageRaw) : null;
  const d = await loadDashboard(sb, studio, sp.get("client") || null, sp.get("project") || null, stage, parseRange(sp.get("from"), sp.get("to")));
  const fs = forRole(findings(d), user.role);
  const out = await narrate(fs, studio, user.role).catch((e) => ({ narrative: null, source: "rules" as const, generated_at: null, note: String(e) }));
  return NextResponse.json({ findings: fs, ...out });
}
