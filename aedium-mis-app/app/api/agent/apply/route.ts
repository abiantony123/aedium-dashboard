// Aedium Agent: run a proposal the person approved in the panel. The steps are checked again here (allow-list,
// role, input schema), run in order, stop at the first failure, and each one is written to the audit log.
import { NextResponse } from "next/server";
import { dataClient } from "@/lib/supabase/server";
import { runTool } from "@/lib/agents/tools";
import { validateSteps } from "@/lib/agents/changes";
import { logUiAction } from "@/lib/agents/keys";

export async function POST(req: Request) {
  const { sb, user } = await dataClient();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  let steps;
  try { steps = validateSteps(body.steps, user.role); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid proposal." }, { status: 400 }); }

  const actor = { id: user.id, email: user.email, via: "aedium-agent", role: user.role, studio: user.studio };
  const results: { label: string; ok: boolean; error?: string }[] = [];
  for (const s of steps) {
    try {
      await runTool(s.tool, { sb, actor }, s.input);
      await logUiAction(actor, s.tool, { ...s.input, _via: "Aedium Agent" });
      results.push({ label: s.label, ok: true });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await logUiAction(actor, s.tool, { ...s.input, _via: "Aedium Agent" }, false, error);
      results.push({ label: s.label, ok: false, error });
      break;
    }
  }
  const done = results.filter((r) => r.ok).length;
  return NextResponse.json({ ok: done === steps.length, done, total: steps.length, results });
}
