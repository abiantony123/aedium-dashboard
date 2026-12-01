// The agents shown on the Agents tab and how each one runs. Shared by the server loader (lib/agents/status.ts)
// and the browser, so it holds no server code.
export type AgentKind = "rule" | "on_request" | "scheduled";
type Def = { id: string; name: string; kind: AgentKind; what: string; tools: string[]; decisions?: string; ask?: boolean };

// `tools` are agent_runs.tool names; draft_email / decide_agent_item count only when their input.agent is this agent.
export const AGENT_DEFS: Def[] = [
  { id: "collections", name: "Collections", kind: "rule", what: "Overdue-invoice list by rule; reminder drafts when asked", tools: ["draft_email", "decide_agent_item"], decisions: "collections" },
  { id: "invoice_trigger", name: "Invoice trigger", kind: "rule", what: "Completed stages not yet invoiced, by rule", tools: ["draft_email", "decide_agent_item", "mark_stage"], decisions: "invoice_trigger" },
  { id: "contract_watch", name: "Contract watch", kind: "rule", what: "Contracts past end date with fee unbilled, by rule", tools: ["draft_email", "decide_agent_item", "decide_escalation", "contracts_ending", "escalations"], decisions: "contract_watch" },
  { id: "code_compliance", name: "Code checklist", kind: "rule", what: "Rule checklist by project type and area; not a full NBC 2016 review", tools: ["code_compliance_check", "decide_code_compliance"], decisions: "code_compliance" },
  { id: "po_intake", name: "Work-order extraction", kind: "on_request", what: "Claude reads the PO, rules check it, a person approves", tools: ["get_po_schema", "stage_po", "log_po_email", "po_emails_seen", "add_review_note", "review_po", "sample_po"] },
  { id: "analyst", name: "Aedium analyst", kind: "on_request", what: "Claude answers from MIS data and documents (Ask tab, MCP)", tools: ["get_summary", "get_insights", "search", "fetch", "order_book", "find_projects", "project_stages", "billing_by_month", "open_invoices", "payments", "search_documents", "tracker_sheet"], ask: true },
  { id: "finance", name: "Finance", kind: "on_request", what: "Finance queue, invoices and payments (Zoho mirror)", tools: ["finance_queue", "raise_invoice", "record_payment"] },
  { id: "planner", name: "Planning", kind: "on_request", what: "FY outlook, escalation estimates, monthly projection", tools: ["fy_plan", "monthly_projection", "add_projection", "autofill_projection", "set_fy_target", "set_construction_schedule"] },
  { id: "email_evidence", name: "Email evidence", kind: "on_request", what: "Searches emails logged into the MIS; no mailbox connection yet", tools: ["email_evidence_search", "log_project_email"], decisions: "email_evidence" },
];
export type AgentActivity = { id: string; lastAt: string | null; lastBy: string | null; uses7d: number; uses30d: number };
export type Accuracy = { label: string; target: number; value: number | null; sample: number; unit: string; note: string };
export type AgentStatus = { agents: AgentActivity[]; poPending: number; accuracy: Accuracy[] };

