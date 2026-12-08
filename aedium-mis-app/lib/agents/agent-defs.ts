// The agents, the MCP tools each one uses, and which agent owns a tool call. Single source for the Connect AI
// catalog, the Agents tab activity (lib/agents/status.ts) and the audit log (lib/agents/keys.ts agentForTool).
// Shared by the server and the browser, so it holds no server code.
export type AgentKind = "rule" | "on_request" | "scheduled";
type Def = { id: string; name: string; title: string; kind: AgentKind; what: string; tools: string[]; decisions?: string; ask?: boolean };

// `tools`: every MCP tool the agent's instructions use (lib/agents/agents.ts). A tool can serve several agents;
// OWNER below says which agent a call is credited to.
export const AGENT_DEFS: Def[] = [
  { id: "collections", name: "Collections", title: "Collections agent", kind: "rule", what: "Overdue-invoice list by rule; reminder drafts when asked",
    tools: ["agent_queue", "open_invoices", "draft_email", "decide_agent_item"], decisions: "collections" },
  { id: "invoice_trigger", name: "Invoice trigger", title: "Invoice trigger agent", kind: "rule", what: "Completed stages not yet invoiced, by rule",
    tools: ["agent_queue", "project_stages", "mark_stage", "draft_email", "decide_agent_item"], decisions: "invoice_trigger" },
  { id: "contract_watch", name: "Contract watch", title: "Contract watch agent", kind: "rule", what: "Contracts past end date with fee unbilled, by rule",
    tools: ["agent_queue", "contracts_ending", "escalations", "decide_escalation", "draft_email", "decide_agent_item"], decisions: "contract_watch" },
  { id: "code_compliance", name: "Code checklist", title: "Code compliance agent", kind: "rule", what: "Rule checklist by project type and area; not a full NBC 2016 review",
    tools: ["code_compliance_check", "decide_code_compliance"], decisions: "code_compliance" },
  { id: "po_intake", name: "Work-order extraction", title: "PO intake agent", kind: "on_request", what: "Claude reads the PO, rules check it, a person approves",
    tools: ["get_po_schema", "stage_po", "po_emails_seen", "log_po_email", "add_review_note", "list_pos", "get_po", "review_po", "tracker_rows_for_excel"] },
  { id: "analyst", name: "Aedium analyst", title: "Aedium analyst", kind: "on_request", what: "Claude answers from MIS data and documents (Ask tab, MCP)",
    tools: ["get_summary", "get_insights", "search", "fetch", "order_book", "find_projects", "project_stages", "billing_by_month", "open_invoices", "payments", "search_documents", "tracker_sheet", "audit_log"], ask: true },
  { id: "finance", name: "Finance", title: "Finance agent", kind: "on_request", what: "Finance queue, invoices and payments (Zoho mirror)",
    tools: ["finance_queue", "draft_email", "raise_invoice", "record_payment", "open_invoices", "payments"] },
  { id: "planner", name: "Planning", title: "Planning agent", kind: "on_request", what: "FY outlook, escalation estimates, monthly projection",
    tools: ["fy_plan", "escalations", "monthly_projection", "add_projection", "autofill_projection", "set_fy_target", "set_construction_schedule"] },
  { id: "email_evidence", name: "Email evidence", title: "Email evidence agent", kind: "on_request", what: "Searches emails logged into the MIS; no mailbox connection yet",
    tools: ["email_evidence_search", "log_project_email"], decisions: "email_evidence" },
];

// Tools whose input names the agent (input.agent), so the call belongs to that agent.
const PER_AGENT = new Set(["agent_queue", "draft_email", "decide_agent_item"]);
// Shared tools credited to one agent. Every other tool belongs to the only agent that lists it.
const OWNER: Record<string, string> = {
  open_invoices: "finance", payments: "finance", project_stages: "invoice_trigger", escalations: "contract_watch",
  // Dashboard-only actions (logged by the UI, not MCP tools).
  sample_po: "po_intake", delete_projection: "planner", escalation_draft: "contract_watch",
};

// The agent a tool call is credited to, or null for calls that belong to no agent (get_agent, API keys).
export function ownerOf(tool: string, input?: unknown): string | null {
  if (PER_AGENT.has(tool)) {
    const a = String(((input && typeof input === "object" ? input : {}) as Record<string, unknown>).agent ?? "");
    return AGENT_DEFS.some((d) => d.id === a) ? a : "collections";
  }
  if (OWNER[tool]) return OWNER[tool];
  return AGENT_DEFS.find((d) => d.tools.includes(tool))?.id ?? null;
}

// One MCP tool as the Connect AI catalog shows it: `allowed` = the signed-in role may call it (lib/rbac).
export type CatalogTool = { name: string; title: string; scope: "read" | "act"; allowed: boolean };

export type AgentActivity = { id: string; lastAt: string | null; lastBy: string | null; uses7d: number; uses30d: number };
export type Accuracy = { label: string; target: number; value: number | null; sample: number; unit: string; note: string };
export type AgentStatus = { agents: AgentActivity[]; poPending: number; accuracy: Accuracy[] };
