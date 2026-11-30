// Documents library upload (RAG tab). Two kinds:
//   kind=po    + po_id                      → original PDF of an approved PO / amendment version
//   kind=legal + title, doc_type, departments[, project_number, client_name, sensitivity] → Legal document
// The PDF is stored in a private bucket, read (OCR for scans when ANTHROPIC_API_KEY is set) and indexed for Ask.
import { NextResponse } from "next/server";
import { dataClient } from "@/lib/supabase/server";
import { can } from "@/lib/rbac";
import { attachPoPdf, addLegalDoc, isPdf, MAX_PDF, LEGAL_TYPES, type LegalType } from "@/lib/kb-docs";
import type { Dept } from "@/lib/kb";
import type { Actor } from "@/lib/agents/actions";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { sb, user } = await dataClient();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const kind = String(form?.get("kind") ?? "");
  if (kind === "po" && !can(user.role, "po.stage")) return NextResponse.json({ ok: false, message: "Your role cannot attach PO files." }, { status: 403 });
  if (kind === "legal" && !can(user.role, "kb.legal")) return NextResponse.json({ ok: false, message: "Only admin and leadership can add Legal documents." }, { status: 403 });
  if (kind !== "po" && kind !== "legal") return NextResponse.json({ ok: false, message: "Unknown upload type." }, { status: 400 });
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ ok: false, message: "Choose a PDF file." }, { status: 400 });
  if (file.size > MAX_PDF) return NextResponse.json({ ok: false, message: "The PDF is larger than 20 MB." }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!isPdf(bytes)) return NextResponse.json({ ok: false, message: "That file is not a PDF." }, { status: 400 });
  const actor: Actor = { id: user.id, email: user.email, via: "documents library", role: user.role, studio: user.studio };

  try {
    if (kind === "po") {
      const poId = Number(form!.get("po_id"));
      if (!Number.isInteger(poId) || poId <= 0) return NextResponse.json({ ok: false, message: "Pick a PO." }, { status: 400 });
      const r = await attachPoPdf(sb, actor, poId, bytes, file.name);
      if (r.status !== "indexed") return NextResponse.json({ ok: false, message: `The PDF is attached to ${r.po_number} v${r.version}, but it could not be read: ${r.error ?? r.status}` }, { status: 500 });
      return NextResponse.json({ ok: true, message: `PDF attached to ${r.po_number} v${r.version} · ${r.chunks} passages searchable in Ask.` });
    }
    const doc_type = String(form!.get("doc_type") ?? "") as LegalType;
    const departments = form!.getAll("departments").map(String).filter((d): d is Dept => d === "finance" || d === "project");
    const r = await addLegalDoc(sb, actor, {
      title: String(form!.get("title") ?? ""), doc_type: LEGAL_TYPES.includes(doc_type) ? doc_type : "other", departments,
      project_number: String(form!.get("project_number") ?? "") || null, client_name: String(form!.get("client_name") ?? "") || null,
      sensitivity: form!.get("sensitivity") === "confidential" ? "confidential" : "normal",
    }, bytes, file.name);
    if (r.status !== "indexed") return NextResponse.json({ ok: false, message: `Stored, but it could not be read: ${r.error}. Use "Read again" once fixed.` }, { status: 500 });
    return NextResponse.json({ ok: true, message: `Added · ${r.pages} page${r.pages === 1 ? "" : "s"}, ${r.chunks} passages searchable in Ask (Legal mode).` });
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "Upload failed." }, { status: 500 });
  }
}
