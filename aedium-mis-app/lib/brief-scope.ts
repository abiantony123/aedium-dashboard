// What each role's brief covers. Admin and CEO: everything. Finance: cash and billing across the firm.
// Project director: billing, contracts and receivables for their own studio (the data is already limited to it).
// HR / employee: no money findings. Used by the server (findings, AI narrative) and by the brief card.
import type { Role } from "./rbac";

export type Area = "receivables" | "billing" | "contracts" | "workflow" | "data" | "studios";
export const AREAS_FOR: Record<Role, Area[]> = {
  admin: ["receivables", "billing", "contracts", "workflow", "data", "studios"],
  ceo: ["receivables", "billing", "contracts", "workflow", "data", "studios"],
  finance: ["receivables", "billing", "workflow", "data"],
  project_manager: ["receivables", "billing", "contracts", "workflow"],
  hr: ["studios"],
  employee: [],
};
export type BriefSection = "cash" | "billing" | "contracts";
export const SECTIONS_FOR: Record<Role, BriefSection[]> = {
  admin: ["cash", "billing", "contracts"], ceo: ["cash", "billing", "contracts"],
  finance: ["cash", "billing"], project_manager: ["billing", "contracts", "cash"], hr: [], employee: [],
};
