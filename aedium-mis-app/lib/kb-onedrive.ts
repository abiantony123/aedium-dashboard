// OneDrive folder sync for Ask (pilot): the OneDrive folder is the master copy of each source file.
//   <root>/PO/**.pdf     → matched to an approved PO version by the PO number in the file name, attached and re-indexed
//   <root>/Legal/**.pdf  → one Legal document each (type, project and sensitivity read from folder and file names)
// Reads the folder that the OneDrive client keeps in sync on this computer; the MIS keeps a private copy
// (po-files / kb-files) so the deployed app can search and open it. New or changed files are indexed,
// a Legal file deleted from OneDrive leaves Ask on the next run. Tracker data is never touched (BR13).
import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Db } from "./supabase/server";
import type { Actor } from "./agents/actions";
import { linkPoFile, type LegalType } from "./kb-docs";
import { indexUpload, ensureKbBucket, KB_BUCKET } from "./kb-index";

const MAX = 20 * 1024 * 1024;
const SYSTEM: Actor = { id: null, email: "onedrive-sync", via: "OneDrive folder sync", role: "admin", studio: null };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

async function pdfsUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name.startsWith("~$")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await pdfsUnder(p)));
    else if (/\.pdf$/i.test(e.name)) out.push(p);
  }
  return out;
}
// Top-level folder by name, ignoring case ("PO", "POs", "Legal").
async function folder(root: string, names: string[]): Promise<string | null> {
  const entries = await readdir(root, { withFileTypes: true });
  const hit = entries.find((e) => e.isDirectory() && names.includes(e.name.toLowerCase()));
  return hit ? join(root, hit.name) : null;
}

// "CLP-PO-2026-00418 v2.pdf" → version 2; no version in the name → the original (v1).
export function versionFromName(name: string): number {
  const m = name.replace(/\.pdf$/i, "").match(/(?:^|[^a-z0-9])(?:v|ver|version|rev)[\s._-]*(\d{1,2})(?![0-9])/i);
  return m ? Number(m[1]) : 1;
}
export function legalTypeFromPath(rel: string): LegalType {
  const t = rel.toLowerCase();
  if (/\bnda\b|non[\s_-]?disclosure/.test(t)) return "nda";
  if (/letter[\s_-]?of[\s_-]?award|\bloa\b/.test(t)) return "letter_of_award";
  if (/agreement|\bmou\b/.test(t)) return "agreement";
  if (/contract/.test(t)) return "contract";
  if (/polic/.test(t)) return "policy";
  if (/letter|correspondence|notice/.test(t)) return "correspondence";
  return "other";
}
const projectFrom = (rel: string) => { const m = rel.match(/R[\s_-]?(\d{4})[\s_-]?(\d{3})/i); return m ? `R-${m[1]}-${m[2]}` : null; };

export type SyncReport = { po: { exported: string[]; attached: string[]; unchanged: number; unmatched: string[]; failed: string[] }; legal: { added: string[]; updated: string[]; unchanged: number; removed: string[]; failed: string[] } };

export async function syncOneDrive(sb: Db, root: string, opts: { dryRun?: boolean; log?: (s: string) => void } = {}): Promise<SyncReport> {
  const log = opts.log ?? (() => {});
  const rep: SyncReport = { po: { exported: [], attached: [], unchanged: 0, unmatched: [], failed: [] }, legal: { added: [], updated: [], unchanged: 0, removed: [], failed: [] } };
  const rel = (p: string) => relative(root, p).split(sep).join("/");
  const read = async (p: string) => { const s = await stat(p); if (s.size > MAX) throw new Error("larger than 20 MB"); const b = await readFile(p); if (b.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("not a PDF"); return b; };

  // ---------- PO: export first ----------
  // An approved PO whose PDF is only in the MIS (manual intake, RAG "Attach PDF") is copied into
  // <root>/PO/<Client>/<PO number> v<n>.pdf, so OneDrive holds every source file; the import below links it.
  const poDir0 = await folder(root, ["po", "pos", "purchase orders"]);
  {
    const { data: rows } = await sb.from("po_inbox").select("po_id,file_path,purchase_orders!po_inbox_po_id_fkey(po_number,version,status,client_name)").not("po_id", "is", null).not("file_path", "is", null).order("id", { ascending: false });
    type Row = { po_id: number; file_path: string; purchase_orders: { po_number: string; version: number; status: string; client_name: string | null } | null };
    const seenPo = new Set<number>();
    for (const r of (rows ?? []) as unknown as Row[]) {
      if (seenPo.has(r.po_id)) continue;
      seenPo.add(r.po_id);
      const po = r.purchase_orders;
      if (!po || po.status !== "approved" || r.file_path.startsWith("onedrive/")) continue;
      const safe = (x: string) => x.replace(/[<>:"/\\|?*]+/g, "-").trim();
      const dir = join(poDir0 ?? join(root, "PO"), safe(po.client_name ?? "Unknown client"));
      const out = join(dir, `${safe(po.po_number)} v${po.version}.pdf`);
      if (existsSync(out)) continue;
      try {
        if (!opts.dryRun) {
          const dl = await sb.storage.from("po-files").download(r.file_path);
          if (dl.error) throw new Error(dl.error.message);
          await mkdir(dir, { recursive: true });
          await writeFile(out, Buffer.from(await dl.data.arrayBuffer()));
        }
        rep.po.exported.push(`${po.po_number} v${po.version} → ${rel(out)}`);
      } catch (e) { rep.po.failed.push(`export ${po.po_number} v${po.version}: ${e instanceof Error ? e.message : e}`); }
    }
  }

  // ---------- PO: import ----------
  const poDir = await folder(root, ["po", "pos", "purchase orders"]);
  if (poDir) {
    const { data: pos, error } = await sb.from("purchase_orders").select("id,po_number,version,project_number").eq("status", "approved");
    if (error) throw new Error(error.message);
    const approved = (pos ?? []) as { id: number; po_number: string; version: number; project_number: string | null }[];
    for (const file of await pdfsUnder(poDir)) {
      const r = rel(file), name = r.split("/").pop()!;
      try {
        const n = norm(name.replace(/\.pdf$/i, ""));
        // Longest PO number found in the file name wins ("CLP/PO/2026/00418" → "clppo202600418").
        const nums = [...new Set(approved.map((p) => p.po_number))].filter((pn) => norm(pn).length >= 5 && n.includes(norm(pn))).sort((a, b) => norm(b).length - norm(a).length);
        const v = versionFromName(name);
        const po = nums.length ? approved.find((p) => p.po_number === nums[0] && p.version === v) : undefined;
        if (!po) { rep.po.unmatched.push(nums.length ? `${r} (no approved v${v} of ${nums[0]})` : `${r} (no approved PO number in the name)`); continue; }
        const bytes = await read(file);
        const sha = createHash("sha256").update(bytes).digest("hex");
        const path = `onedrive/${po.po_number.replace(/[^\w-]+/g, "_")}-v${po.version}-${sha.slice(0, 12)}.pdf`;
        const { data: same } = await sb.from("po_inbox").select("id").eq("po_id", po.id).eq("file_path", path).limit(1);
        if ((same ?? []).length) { rep.po.unchanged++; continue; }
        if (opts.dryRun) { rep.po.attached.push(`${r} → ${po.po_number} v${po.version}`); continue; }
        const res = await linkPoFile(sb, SYSTEM, po, bytes, path, name, { source: "folder", message_id: `onedrive:${r}` });
        if (res.status !== "indexed") throw new Error(res.error ?? res.status);
        rep.po.attached.push(`${r} → ${po.po_number} v${po.version} (${res.chunks} passages)`);
        log(`PO   ${r} → ${po.po_number} v${po.version}`);
      } catch (e) { rep.po.failed.push(`${r}: ${e instanceof Error ? e.message : e}`); }
    }
  }

  // ---------- Legal ----------
  const legalDir = await folder(root, ["legal"]);
  if (legalDir) {
    const { data: docs } = await sb.from("kb_documents").select("id,source_ref,content_hash,file_path").eq("source", "onedrive");
    const known = new Map(((docs ?? []) as { id: number; source_ref: string; content_hash: string | null; file_path: string | null }[]).map((d) => [d.source_ref, d]));
    const seen = new Set<string>();
    if (!opts.dryRun) await ensureKbBucket(sb);
    for (const file of await pdfsUnder(legalDir)) {
      const r = rel(file);
      seen.add(r);
      try {
        const bytes = await read(file);
        const sha = createHash("sha256").update(bytes).digest("hex");
        const prev = known.get(r);
        if (prev?.content_hash === sha) { rep.legal.unchanged++; continue; }
        if (opts.dryRun) { (prev ? rep.legal.updated : rep.legal.added).push(r); continue; }
        const path = `onedrive/legal/${sha.slice(0, 12)}-${r.split("/").pop()!.replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, "_").slice(0, 120)}`;
        const up = await sb.storage.from(KB_BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: true });
        if (up.error) throw new Error(`Storage: ${up.error.message}`);
        const type = legalTypeFromPath(r), project = projectFrom(r);
        let studios: string[] | null = null;
        if (project) {
          const { data } = await sb.from("project_lines").select("studio").eq("project_number", project);
          const s = [...new Set(((data ?? []) as { studio: string | null }[]).map((x) => x.studio).filter((x): x is string => !!x))];
          studios = s.length ? s : null;
        }
        const row = {
          source: "onedrive", source_ref: r, title: r.split("/").pop()!.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim(), departments: ["legal"], doc_type: type,
          project_number: project, studios, sensitivity: type === "nda" || /confidential/i.test(r) ? "confidential" : "normal",
          file_path: path, content_hash: sha, status: "pending", error: null,
        };
        const { data: doc, error } = await sb.from("kb_documents").upsert(row, { onConflict: "source,source_ref" }).select("id").single();
        if (error) throw new Error(error.message);
        if (prev?.file_path && prev.file_path !== path) await sb.storage.from(KB_BUCKET).remove([prev.file_path]);
        const res = await indexUpload(sb, (doc as { id: number }).id);
        if (res.status !== "indexed") throw new Error(res.error ?? "not read");
        (prev ? rep.legal.updated : rep.legal.added).push(`${r} (${res.pages} pages)`);
        log(`LEGAL ${r}`);
      } catch (e) { rep.legal.failed.push(`${r}: ${e instanceof Error ? e.message : e}`); }
    }
    // Deleted from OneDrive → out of Ask (the passages go with the row; the private copy is removed).
    for (const [r, d] of known) {
      if (seen.has(r)) continue;
      if (!opts.dryRun) {
        await sb.from("kb_documents").delete().eq("id", d.id);
        if (d.file_path) await sb.storage.from(KB_BUCKET).remove([d.file_path]);
      }
      rep.legal.removed.push(r);
    }
  }
  if (!poDir && !legalDir) throw new Error(`No PO or Legal folder found in ${root}.`);
  return rep;
}
