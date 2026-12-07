import type { Db } from "./supabase/server";

export type HandledState = "snoozed" | "dismissed" | "drafted" | "approved";
export type Handled = Record<string, HandledState>;

export const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export async function briefHandled(sb: Db, email: string, day: string): Promise<Handled> {
  const { data, error } = await sb.from("brief_handled").select("finding_id,state").eq("user_email", email).eq("day", day);
  if (error) throw new Error(error.message);
  return Object.fromEntries((data ?? []).map((r) => [r.finding_id, r.state as HandledState]));
}

export async function setBriefHandled(sb: Db, email: string, day: string, id: string, state: HandledState | null) {
  const q = state
    ? sb.from("brief_handled").upsert({ user_email: email, day, finding_id: id, state, updated_at: new Date().toISOString() })
    : sb.from("brief_handled").delete().eq("user_email", email).eq("day", day).eq("finding_id", id);
  const { error } = await q;
  if (error) throw new Error(error.message);
}
