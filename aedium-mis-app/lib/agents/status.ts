// Real status for the Agents tab: what each agent is, when it was last used and by whom, and measured accuracy.
// Nothing here is typed in by hand: activity comes from the MCP / dashboard call log (agent_runs), the decision log
// (agent_decisions), the PO inbox and the Ask log; accuracy from approved POs and open invoices.
import type { Db } from "../supabase/server";
import { all, LINE_COLS, OPEN_COLS, type Line, type OpenInvoice } from "../data";
import { AGENT_DEFS, type AgentActivity, type Accuracy, type AgentStatus } from "./agent-defs";
export type { AgentStatus } from "./agent-defs";

const PER_AGENT_TOOLS = new Set(["draft_email", "decide_agent_item"]);

const who = (client: string | null, key: string | null) => (client === "Dashboard UI" ? (key ?? "").split(" (")[0] || "Dashboard" : client || key || "MCP client");

export async function agentStatus(sb: Db): Promise<AgentStatus> {
  const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
  const since7 = Date.now() - 7 * 86400000;
  const [runs, decisions, asks, inbox, approved, lines, open] = await Promise.all([
    sb.from("agent_runs").select("tool,input,client,key_name,created_at").eq("ok", true).order("id", { ascending: false }).limit(3000),
    sb.from("agent_decisions").select("agent,actor_email,created_at").order("id", { ascending: false }).limit(1000),
    sb.from("kb_ask_log").select("user_email,created_at").order("id", { ascending: false }).limit(1000),
    sb.from("po_inbox").select("status"),
    sb.from("purchase_orders").select("id").eq("status", "approved"),
    all<Line>(sb, "project_lines", LINE_COLS),
    all<OpenInvoice>(sb, "v_open_invoices", OPEN_COLS, "invoice_id"),
  ]);

  // Every logged use of an agent, newest first: tool calls, decisions recorded, Ask questions.
  type Use = { at: string; by: string | null };
  const uses = new Map<string, Use[]>(AGENT_DEFS.map((d) => [d.id, []]));
  for (const r of runs.data ?? []) {
    const inp = (r.input && typeof r.input === "object" ? r.input : {}) as Record<string, unknown>;
    for (const d of AGENT_DEFS) {
      if (!d.tools.includes(r.tool)) continue;
      if (PER_AGENT_TOOLS.has(r.tool) && inp.agent !== d.id) continue;
      uses.get(d.id)!.push({ at: r.created_at, by: who(r.client, r.key_name) });
    }
  }
  for (const x of decisions.data ?? []) {
    const d = AGENT_DEFS.find((a) => a.decisions === x.agent);
    if (d) uses.get(d.id)!.push({ at: x.created_at, by: x.actor_email ?? null });
  }
  for (const a of asks.data ?? []) uses.get("analyst")!.push({ at: a.created_at, by: a.user_email ? `${a.user_email} · Ask` : "Ask tab" });

  const agents: AgentActivity[] = AGENT_DEFS.map((d) => {
    const u = uses.get(d.id)!.sort((a, b) => b.at.localeCompare(a.at));
    return {
      id: d.id, lastAt: u[0]?.at ?? null, lastBy: u[0]?.by ?? null,
      uses7d: u.filter((x) => Date.parse(x.at) >= since7).length,
      uses30d: u.filter((x) => x.at >= since30).length,
    };
  });

  // Accuracy 1: on approved POs, the share of extracted fields a reviewer did not have to correct.
  const ids = (approved.data ?? []).map((p) => p.id as number);
  let fields = 0, corrected = 0;
  if (ids.length) {
    const { data: fx } = await sb.from("po_field_extractions").select("note").in("po_id", ids);
    for (const f of fx ?? []) { fields++; if (/^Corrected by/i.test(String(f.note ?? ""))) corrected++; }
  }
  // Accuracy 2: open Zoho invoices that resolve to a project line in the tracker.
  const pns = new Set(lines.map((l) => l.project_number));
  const linked = open.filter((i) => { const pn = i.project_number ?? i.line_items?.[0]?.project_number ?? i.reference_number ?? null; return !!pn && pns.has(pn); }).length;

  const accuracy: Accuracy[] = [
    { label: "Work-order extraction", target: 0.98, value: fields ? 1 - corrected / fields : null, sample: ids.length, unit: "approved PO",
      note: fields ? `${corrected} of ${fields} extracted fields corrected by a reviewer` : "No approved POs yet" },
    { label: "Invoices linked to a tracker line", target: 0.95, value: open.length ? linked / open.length : null, sample: open.length, unit: "open invoice",
      note: open.length ? `${linked} of ${open.length} open invoices match a project in the tracker` : "No open invoices" },
    { label: "Ask answers with a source", target: 0.95, value: null, sample: 0, unit: "answer",
      note: "Not measured yet: Ask answers are not checked for sources" },
  ];
  const poPending = (inbox.data ?? []).filter((r) => r.status === "detected" || r.status === "staged").length;
  return { agents, poPending, accuracy };
}
