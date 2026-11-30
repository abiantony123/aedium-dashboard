// Sync the OneDrive knowledge folder into Ask (pilot). Run from aedium-mis-app:
//   npm run kb-sync                 sync once
//   npm run kb-sync -- --watch      keep running, sync every 2 minutes (leave the window open, or schedule it)
//   npm run kb-sync -- --dry-run    show what would change, write nothing
//   npm run kb-sync -- --login      one-time Outlook sign-in so email POs get their original PDF (needs KB_GRAPH_CLIENT_ID)
// Each run: (1) save PDFs of approved email POs from Outlook into PO/, (2) copy MIS-only PO PDFs into PO/,
// (3) attach every PO PDF in PO/ to its approved version, (4) add / update / remove Legal documents.
// Folder: KB_ONEDRIVE_DIR in .env.local, e.g. C:\Users\<you>\OneDrive\Desktop\aedium_onedrive
// (with sub-folders PO and Legal). Writes only kb_* rows, po_inbox file links and private storage copies.
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { syncOneDrive, type SyncReport } from "../lib/kb-onedrive";
import { deviceLogin, mailPullOn, pullEmailPdfs, type MailReport } from "../lib/kb-mail";

config({ path: ".env.local" });
const args = new Set(process.argv.slice(2));
const root = process.env.KB_ONEDRIVE_DIR?.trim();
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { db: { schema: "mis" }, auth: { persistSession: false } });

function summary(r: SyncReport, m: MailReport | null) {
  const lines = [
    ...(m ? [`Outlook: ${m.saved.length} PDF(s) saved, ${m.noPdf.length} without a PDF, ${m.failed.length} failed`] : []),
    `PO: ${r.po.exported.length} copied to OneDrive, ${r.po.attached.length} attached, ${r.po.unchanged} unchanged, ${r.po.unmatched.length} not matched, ${r.po.failed.length} failed`,
    `Legal: ${r.legal.added.length} added, ${r.legal.updated.length} updated, ${r.legal.unchanged} unchanged, ${r.legal.removed.length} removed, ${r.legal.failed.length} failed`,
  ];
  const detail = (t: string, xs: string[]) => xs.forEach((x) => lines.push(`  ${t}: ${x}`));
  if (m) { detail("from Outlook", m.saved); detail("no PDF", m.noPdf); detail("Outlook failed", m.failed); }
  detail("copied to OneDrive", r.po.exported); detail("attached", r.po.attached); detail("not matched", r.po.unmatched); detail("PO failed", r.po.failed);
  detail("added", r.legal.added); detail("updated", r.legal.updated); detail("removed", r.legal.removed); detail("Legal failed", r.legal.failed);
  return lines.join("\n");
}

async function once() {
  const dry = args.has("--dry-run");
  const { data: run } = dry ? { data: null } : await sb.from("kb_ingest_runs").insert({ source: "onedrive", run_by: "kb-onedrive-sync" }).select("id").single();
  try {
    // Outlook first, so a PDF saved now is attached in the same run. A failure here never stops the folder sync.
    let m: MailReport | null = null;
    if (!dry && mailPullOn()) m = await pullEmailPdfs(sb as never, root!).catch((e) => ({ saved: [], noPdf: [], failed: [e instanceof Error ? e.message : String(e)] }));
    const r = await syncOneDrive(sb as never, root!, { dryRun: dry });
    const changed = (m?.saved.length ?? 0) + r.po.exported.length + r.po.attached.length + r.legal.added.length + r.legal.updated.length + r.legal.removed.length;
    const failed = (m?.failed.length ?? 0) + r.po.failed.length + r.legal.failed.length;
    // Unmatched PO files and email POs without a PDF are listed on the RAG tab (run error text).
    const note = [...r.po.unmatched.map((x) => `Not matched: ${x}`), ...(m?.noPdf ?? []), ...(m?.failed.map((x) => `Outlook: ${x}`) ?? []), ...r.po.failed, ...r.legal.failed].join(" | ").slice(0, 2000) || null;
    if (run) await sb.from("kb_ingest_runs").update({ finished_at: new Date().toISOString(), documents: changed, failed, ok: failed === 0, error: note }).eq("id", (run as { id: number }).id);
    console.log(`[${new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })} IST]${dry ? " (dry run)" : ""}${mailPullOn() ? "" : " · Outlook PDF capture off (run --login)"}\n${summary(r, m)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (run) await sb.from("kb_ingest_runs").update({ finished_at: new Date().toISOString(), ok: false, error: msg }).eq("id", (run as { id: number }).id);
    console.error(`Sync failed: ${msg}`);
    if (!args.has("--watch")) process.exit(1);
  }
}

async function main() {
  if (!root) { console.error("Set KB_ONEDRIVE_DIR in .env.local to the OneDrive folder that holds PO and Legal."); process.exit(1); }
  if (args.has("--login")) { await deviceLogin(console.log); console.log("Signed in. Email POs will get their PDF on every sync."); return; }
  console.log(`OneDrive folder: ${root}`);
  await once();
  if (args.has("--watch")) { console.log("Watching: syncing every 2 minutes. Ctrl+C to stop."); setInterval(() => { void once(); }, 120_000); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
