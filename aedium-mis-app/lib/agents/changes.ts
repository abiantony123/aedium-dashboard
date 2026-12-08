// Aedium Agent changes: the agent never writes data itself. It proposes steps (one or more act tools, in order);
// the person reviews them in the panel and clicks Approve, and only then /api/agent/apply runs them.
// Both ends check the same allow-list and the person's role, so a proposal can never do more than the person may.
import { z } from "zod";
import { toolsFor, jsonSchema, type AnyTool } from "./tools";
import type { Role } from "../rbac";

// Changes the agent may propose. Money and PO approval (raise_invoice, record_payment, stage_po, review_po)
// stay on their own screens.
export const CHANGE_TOOLS = [
  "mark_stage", "decide_agent_item", "decide_escalation", "decide_code_compliance", "log_project_email",
  "add_projection", "autofill_projection", "set_fy_target", "set_construction_schedule",
] as const;

export type Step = { tool: string; input: Record<string, unknown>; label: string; detail: string };

export const changeToolsFor = (role: Role): AnyTool[] =>
  toolsFor("act", role).filter((t) => (CHANGE_TOOLS as readonly string[]).includes(t.name)) as AnyTool[];

// Check every step against the allow-list, the role and the tool's input schema. Returns clean steps or throws.
export function validateSteps(raw: unknown, role: Role): Step[] {
  const tools = changeToolsFor(role);
  const list = z.array(z.object({
    tool: z.string(), input: z.record(z.string(), z.unknown()).default({}),
    label: z.string().min(1).max(80), detail: z.string().max(400).default(""),
  })).min(1).max(12).parse(raw);
  return list.map((s, i) => {
    const t = tools.find((x) => x.name === s.tool);
    if (!t) throw new Error(`Step ${i + 1}: ${s.tool} is not a change your role can make here.`);
    const input = z.object(t.input as z.ZodRawShape).parse(s.input) as Record<string, unknown>;
    return { tool: s.tool, input, label: s.label, detail: s.detail };
  });
}

// The propose_changes tool given to Claude in the Ask route: lists each change it may propose with its input schema.
export function proposeToolDef(role: Role) {
  const tools = changeToolsFor(role);
  if (!tools.length) return null;
  const catalog = tools.map((t) => `- ${t.name}: ${t.description} Input JSON Schema: ${JSON.stringify(jsonSchema(t))}`).join("\n");
  return {
    name: "propose_changes",
    description: `Propose changes to Aedium data for the person to review. Nothing is applied until they click Approve in the panel. Put every step of a multi-step request in one call, in the order they must run. Each step names one tool and its exact input. Look up the real values first (project numbers, studios, stage seq, invoice numbers); never guess them. Changes you may propose:\n${catalog}`,
    input_schema: {
      type: "object" as const,
      properties: {
        summary: { type: "string", description: "One sentence: what will change, with the counts, e.g. 'I'll mark 2 stages complete on R-2627-007.'" },
        steps: {
          type: "array", minItems: 1, maxItems: 12,
          items: {
            type: "object",
            properties: {
              tool: { type: "string", enum: tools.map((t) => t.name) },
              input: { type: "object", description: "Exact input for the tool, matching its schema." },
              label: { type: "string", description: "Short action title, e.g. 'Mark stage complete'." },
              detail: { type: "string", description: "What it touches, e.g. 'R-2627-007 · Arch - Com · stage 3 GFC'." },
            },
            required: ["tool", "input", "label", "detail"],
          },
        },
      },
      required: ["summary", "steps"],
    },
  };
}
