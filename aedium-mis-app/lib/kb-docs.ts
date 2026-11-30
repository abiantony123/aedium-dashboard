// Documents library for Ask: (1) the original PDF of each approved PO / amendment version, (2) Legal documents.
// PO PDFs live in the private 'po-files' bucket and are linked through mis.po_inbox (where indexPo looks for them);
// Legal files live in the private 'kb-files' bucket as kb_documents rows with source 'upload'.
// Only kb_* rows, po_inbox file links and storage objects are written; tracker data is never touched (BR13).
import { createHash } from "node:crypto";
import type { Db } from "./supabase/server";
import type { Actor } from "./agents/actions";
import { assertCan, can } from "./rbac";
import { departmentsFor, type Dept } from "./kb";
import { indexPo, indexUpload, ensureKbBucket, KB_BUCKET } from "./kb-index";

export const LEGAL_TYPES = ["contract", "nda", "letter_of_award", "agreement", "policy", "correspondence", "other"] as const;
export type LegalType = (typeof LEGAL_TYPES)[number];
export const LEGAL_TYPE_LABEL: Record<LegalType, string> = {
  contract: "Contract", nda: "NDA", letter_of_award: "Letter of award", agreement: "Agreement",
  policy: "Policy", correspondence: "Correspondence", other: "Other",
};
export const MAX_PDF = 20 * 1024 * 1024;

const who = (a: Actor) => `${a.email} (${a.via})`;
const safeName = (n: string) => n.replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, "_").slice(0, 120) || "document.pdf";
export const isPdf = (b: Buffer) => b.subarray(0, 5).toString("latin1") === "%PDF-";

export type PoDoc = {
  po_id: number; po_number: string; version: number; kind: string; client_name: string | null; project_number: string | null;
  approved_at: string | null; file_name: string | null; from_onedrive: boolean; has_pdf: boolean; kb_status: string | null; pages: number | null; chunks: number | null; error: string | null; document_id: number | null;
};
export type LegalDoc = {
  id: number; source: string; source_ref: string; title: string; doc_type: string | null; departments: string[]; project_number: string | null; client_name: string | null;
  sensitivity: string; status: string; error: string | null; pages: number | null; chunks: number | null; created_at: string; file_name: string | null;
};

// What the Documents page lists for this person. PO PDFs: anyone who may read project or finance documents.
// Legal: admin and CEO (the roles with the legal department today).
export async function library(sb: Db, actor: Actor) {
  const depts = departmentsFor(actor.role);
  const seePo = depts.includes("project") || depts.includes("finance");
  const seeLegal = depts.includes("legal");
  let pos: PoDoc[] = [], legal: LegalDoc[] = [];
  if (seePo) {
    const [pq, iq, kq] = await Promise.all([
      sb.from("purchase_orders").select("id,po_number,version,kind,client_name,project_number,reviewed_at,status").eq("status", "approved").order("po_number").order("version", { ascending: false }).limit(300),
      sb.from("po_inbox").select("po_id,file_path,attachment_name,id").not("po_id", "is", null).not("file_path", "is", null).order("id", { ascending: false }),
      sb.from("kb_documents").select("id,po_id,status,pages,chunk_count,error").eq("source", "po"),
    ]);
    if (pq.error) throw new Error(pq.error.message);
    const fileBy = new Map<number, { file_path: string; attachment_name: string | null }>();
    for (const r of (iq.data ?? []) as { po_id: number; file_path: string; attachment_name: string | null }[]) if (!fileBy.has(r.po_id)) fileBy.set(r.po_id, r);
    const kbBy = new Map(((kq.data ?? []) as { id: number; po_id: number; status: string; pages: number | null; chunk_count: number | null; error: string | null }[]).map((k) => [k.po_id, k]));
    let rows = (pq.data ?? []) as { id: number; po_number: string; version: number; kind: string; client_name: string | null; project_number: string | null; reviewed_at: string | null }[];
    // A project director sees only POs with a line in their studio (same rule as document search).
    if (actor.role === "project_manager" && actor.studio) {
      const { data: lines } = await sb.from("po_lines").select("po_id").eq("studio", actor.studio).in("po_id", rows.map((r) => r.id));
      const mine = new Set(((lines ?? []) as { po_id: number }[]).map((l) => l.po_id));
      rows = rows.filter((r) => mine.has(r.id));
    }
    pos = rows.map((r) => {
      const f = fileBy.get(r.id), k = kbBy.get(r.id);
      return { po_id: r.id, po_number: r.po_number, version: r.version, kind: r.kind, client_name: r.client_name, project_number: r.project_number, approved_at: r.reviewed_at,
        file_name: f?.attachment_name ?? (f ? f.file_path.split("/").pop()! : null), from_onedrive: !!f?.file_path.startsWith("onedrive/"), has_pdf: !!f, kb_status: k?.status ?? null, pages: k?.pages ?? null, chunks: k?.chunk_count ?? null, error: k?.error ?? null, document_id: k?.id ?? null };
    });
  }
  if (seeLegal) {
    const { data, error } = await sb.from("kb_documents").select("id,source,source_ref,title,doc_type,departments,project_number,client_name,sensitivity,status,error,pages,chunk_count,created_at,file_path")
      .in("source", ["upload", "onedrive"]).contains("departments", ["legal"]).order("created_at", { ascending: false }).limit(300);
    if (error) throw new Error(error.message);
    legal = ((data ?? []) as (Omit<LegalDoc, "chunks" | "file_name"> & { chunk_count: number | null; file_path: string | null })[]).map((d) => ({
      ...d, chunks: d.chunk_count, file_name: d.source === "onedrive" ? d.source_ref : d.file_path ? d.file_path.split("/").pop()!.replace(/^[0-9a-f]{12}-/, "") : null,
    }));
  }
  const { data: sync } = await sb.from("kb_ingest_runs").select("finished_at,documents,failed,ok,error").eq("source", "onedrive").not("finished_at", "is", null).order("id", { ascending: false }).limit(1).maybeSingle();
  return { pos, legal, seePo, seeLegal, lastSync: (sync as { finished_at: string; documents: number; failed: number; ok: boolean; error: string | null } | null) ?? null, canAttachPo: can(actor.role, "po.stage"), canLegal: can(actor.role, "kb.legal"), departments: depts };
}

// Attach the original PDF to one approved PO version, then re-index it so its wording is searchable and the
// Ask source chip downloads it. Re-attaching replaces the earlier file link for that version.
export async function attachPoPdf(sb: Db, actor: Actor, poId: number, bytes: Buffer, fileName: string) {
  assertCan(actor.role, "po.stage");
  const { data: po, error } = await sb.from("purchase_orders").select("id,po_number,version,status,project_number").eq("id", poId).single();
  if (error || !po) throw new Error("PO not found.");
  if (po.status !== "approved") throw new Error("Attach the PDF after the PO is approved.");
  if (actor.role === "project_manager" && actor.studio) {
    const { data: l } = await sb.from("po_lines").select("id").eq("po_id", poId).eq("studio", actor.studio).limit(1);
    if (!(l ?? []).length) throw new Error(`You can only attach PDFs to ${actor.studio} POs.`);
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  const path = `attach/${String(po.po_number).replace(/[^\w-]+/g, "_")}-v${po.version}-${sha.slice(0, 12)}.pdf`;
  return linkPoFile(sb, actor, po as PoHead, bytes, path, safeName(fileName), { source: "upload", message_id: sha });
}

type PoHead = { id: number; po_number: string; version: number; project_number: string | null };
// Store a PO version's PDF at `path`, link it through po_inbox (where indexPo finds it) and re-index.
// Shared by the RAG "Attach PDF" button and the OneDrive folder sync.
export async function linkPoFile(sb: Db, actor: Actor, po: PoHead, bytes: Buffer, path: string, name: string, origin: { source: "upload" | "folder"; message_id: string }) {
  const up = await sb.storage.from("po-files").upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new Error(`Storage: ${up.error.message}`);
  // Prefer the intake row this PO came from (mailbox / assistant), so PO intake keeps one row per PO.
  const { data: rows } = await sb.from("po_inbox").select("id").eq("po_id", po.id).order("id", { ascending: false }).limit(1);
  const row = (rows ?? [])[0] as { id: number } | undefined;
  const patch = { file_path: path, attachment_name: name, attachment_bytes: bytes.length };
  if (row) {
    const r = await sb.from("po_inbox").update(patch).eq("id", row.id);
    if (r.error) throw new Error(r.error.message);
  } else {
    const r = await sb.from("po_inbox").upsert({ ...patch, ...origin, subject: `Original PDF · ${po.po_number} v${po.version}`, sender: actor.email,
      received_at: new Date().toISOString(), classification: "po", status: "merged", po_id: po.id, matched_project_number: po.project_number, detected_by: who(actor), merged_at: new Date().toISOString() }, { onConflict: "source,message_id" });
    if (r.error) throw new Error(r.error.message);
  }
  const res = await indexPo(sb, po.id);
  // A newer version without its own PDF keeps citing this one: re-index later versions so their passages
  // stay current/non-current correctly (indexPo applies the supersede rule).
  if (res.status === "indexed") {
    const { data: newer } = await sb.from("purchase_orders").select("id").eq("po_number", po.po_number).eq("status", "approved").gt("version", po.version);
    for (const n of (newer ?? []) as { id: number }[]) await indexPo(sb, n.id);
  }
  return { ...res, po_number: po.po_number, version: po.version };
}

export type LegalMeta = { title: string; doc_type: LegalType; departments: Dept[]; project_number?: string | null; client_name?: string | null; sensitivity: "normal" | "confidential" };

// Add a Legal document: store the PDF, create its kb_documents row, read and index it.
export async function addLegalDoc(sb: Db, actor: Actor, meta: LegalMeta, bytes: Buffer, fileName: string) {
  assertCan(actor.role, "kb.legal");
  const title = meta.title.trim().slice(0, 160);
  if (!title) throw new Error("Give the document a title.");
  if (!LEGAL_TYPES.includes(meta.doc_type)) throw new Error("Pick a document type.");
  const depts = [...new Set<Dept>(["legal", ...meta.departments.filter((d): d is Dept => d === "finance" || d === "project")])];
  const project = meta.project_number?.trim().toUpperCase().replace(/\s/g, "") || null;
  // Project documents shared with Project are limited to the studios on that project, like PO passages.
  let studios: string[] | null = null;
  if (project) {
    const { data } = await sb.from("project_lines").select("studio").eq("project_number", project);
    const s = [...new Set(((data ?? []) as { studio: string | null }[]).map((r) => r.studio).filter((x): x is string => !!x))];
    studios = s.length ? s : null;
  }
  await ensureKbBucket(sb);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const { data: dup } = await sb.from("kb_documents").select("id,title").eq("source", "upload").eq("content_hash", sha).maybeSingle();
  if (dup) throw new Error(`This PDF is already in the library as "${dup.title}".`);
  const path = `legal/${sha.slice(0, 12)}-${safeName(fileName)}`;
  const up = await sb.storage.from(KB_BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new Error(`Storage: ${up.error.message}`);
  const { data: doc, error } = await sb.from("kb_documents").insert({
    source: "upload", source_ref: `legal:${sha}`, title, departments: depts, doc_type: meta.doc_type, project_number: project,
    client_name: meta.client_name?.trim().slice(0, 120) || null, studios, sensitivity: meta.sensitivity === "confidential" ? "confidential" : "normal",
    file_path: path, content_hash: sha, status: "pending",
  }).select("id").single();
  if (error) { await sb.storage.from(KB_BUCKET).remove([path]); throw new Error(error.message); }
  const r = await indexUpload(sb, (doc as { id: number }).id);
  return { id: (doc as { id: number }).id, ...r, uploaded_by: who(actor) };
}

// Remove a Legal document from the library and from search (its passages go with it), and delete the stored file.
export async function removeLegalDoc(sb: Db, actor: Actor, id: number) {
  assertCan(actor.role, "kb.legal");
  const { data: d } = await sb.from("kb_documents").select("id,source,file_path").eq("id", id).single();
  if (!d) throw new Error("Document not found.");
  if (d.source === "onedrive") throw new Error("This file comes from OneDrive: delete it from the OneDrive Legal folder and the next sync removes it.");
  if (d.source !== "upload") throw new Error("Document not found.");
  const r = await sb.from("kb_documents").delete().eq("id", id);
  if (r.error) throw new Error(r.error.message);
  if (d.file_path) await sb.storage.from(KB_BUCKET).remove([d.file_path as string]);
}

// Read a Legal document again (after a failed read, or once an Anthropic key is set for scans).
export async function reindexLegalDoc(sb: Db, actor: Actor, id: number) {
  assertCan(actor.role, "kb.legal");
  return indexUpload(sb, id);
}
