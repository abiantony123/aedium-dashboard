// Sync the OneDrive knowledge folder into Ask (pilot). Run from aedium-mis-app:
//   npm run kb-sync                 sync once
//   npm run kb-sync -- --watch      keep running, sync every 2 minutes (leave the window open, or schedule it)
//   npm run kb-sync -- --dry-run    show what would change, write nothing
// Folder: KB_ONEDRIVE_DIR in .env.local, e.g. C:\Users\<you>\OneDrive\Desktop\aedium_onedrive
// (with sub-folders PO and Legal). Writes only kb_* rows, po_inbox file links and private storage copies.
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { syncOneDrive, type SyncReport } from "../lib/kb-onedrive";

config({ path: ".env.local" });
const args = new Set(process.argv.slice(2));
const root = process.env.KB_ONEDRIVE_DIR?.trim();
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { db: { schema: "mis" }, auth: { persistSession: false } });

function summary(r: SyncReport) {
  const lines = [
    `PO: ${r.po.attached.length} attached, ${r.po.unchanged} unchanged, ${r.po.unmatched.length} not matched, ${r.po.failed.length} failed`,
    `Legal: ${r.legal.added.length} added, ${r.legal.updated.length} updated, ${r.legal.unchanged} unchanged, ${r.legal.removed.length} removed, ${r.legal.failed.length} failed`,
  ];
  const detail = (t: string, xs: string[]) => xs.forEach((x) => lines.push(`  ${t}: ${x}`));
  detail("attached", r.po.attached); detail("not matched", r.po.unmatched); detail("PO failed", r.po.failed);
  detail("added", r.legal.added); detail("updated", r.legal.updated); detail("removed", r.legal.removed); detail("Legal failed", r.legal.failed);
  return lines.join("\n");
}

async function once() {
  const dry = args.has("--dry-run");
  const { data: run } = dry ? { data: null } : await sb.from("kb_ingest_runs").insert({ source: "onedrive", run_by: "kb-onedrive-sync" }).select("id").single();
  try {
    const r = await syncOneDrive(sb as never, root!, { dryRun: dry });
    const changed = r.po.attached.length + r.legal.added.length + r.legal.updated.length + r.legal.removed.length;
    const failed = r.po.failed.length + r.legal.failed.length;
    // Unmatched PO files are listed on the RAG tab (run error text) so someone can rename them.
    const note = [...r.po.unmatched.map((x) => `Not matched: ${x}`), ...r.po.failed, ...r.legal.failed].join(" | ").slice(0, 2000) || null;
    if (run) await sb.from("kb_ingest_runs").update({ finished_at: new Date().toISOString(), documents: changed, failed, ok: failed === 0, error: note }).eq("id", (run as { id: number }).id);
    console.log(`[${new Date().toLocaleTimeString("en-IN")}]${dry ? " (dry run)" : ""}\n${summary(r)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (run) await sb.from("kb_ingest_runs").update({ finished_at: new Date().toISOString(), ok: false, error: msg }).eq("id", (run as { id: number }).id);
    console.error(`Sync failed: ${msg}`);
    if (!args.has("--watch")) process.exit(1);
  }
}

async function main() {
  if (!root) { console.error("Set KB_ONEDRIVE_DIR in .env.local to the OneDrive folder that holds PO and Legal."); process.exit(1); }
  console.log(`OneDrive folder: ${root}`);
  await once();
  if (args.has("--watch")) { console.log("Watching: syncing every 2 minutes. Ctrl+C to stop."); setInterval(() => { void once(); }, 120_000); }
}
main();
