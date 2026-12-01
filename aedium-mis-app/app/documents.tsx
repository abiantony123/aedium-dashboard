"use client";
// RAG tab: the documents Ask can search and cite. Two folders:
//   PO / amendment — every approved PO version, with its original PDF attached or not
//   Legal          — contracts, NDAs, letters of award, policies (admin and leadership)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { niceDate } from "@/lib/format";
import { kbLibrary, kbSourceUrl, kbRemoveLegal, kbReindexLegal } from "./actions";
import type { PoDoc, LegalDoc } from "@/lib/kb-docs";

type Lib = Extract<Awaited<ReturnType<typeof kbLibrary>>, { ok: true }>;
type Folder = "po" | "legal";
const TYPES: [string, string][] = [["contract", "Contract"], ["nda", "NDA"], ["letter_of_award", "Letter of award"], ["agreement", "Agreement"], ["policy", "Policy"], ["correspondence", "Correspondence"], ["other", "Other"]];
const typeLabel = (t: string | null) => TYPES.find(([k]) => k === t)?.[1] ?? "Document";
const KIND: Record<string, string> = { new: "PO", amendment: "Amendment", additional: "Additional", rework: "Rework" };
const deptLabel = (d: string) => d[0].toUpperCase() + d.slice(1);
const pdfOk = (f: File | null | undefined, toast: (m: string) => void) => {
  if (!f) return false;
  if (f.type !== "application/pdf" && !/\.pdf$/i.test(f.name)) { toast("Choose a PDF file."); return false; }
  if (f.size > 20 * 1024 * 1024) { toast("The PDF is larger than 20 MB."); return false; }
  return true;
};

export default function Documents({ active, toast }: { active: boolean; toast: (m: string) => void }) {
  const [lib, setLib] = useState<Lib | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [folder, setFolder] = useState<Folder>("po");
  const load = useCallback(async () => {
    const r = await kbLibrary();
    if (!r.ok) { setErr(r.message); return; }
    setErr(null); setLib(r);
    setFolder((f) => (f === "po" && !r.seePo && r.seeLegal ? "legal" : f === "legal" && !r.seeLegal ? "po" : f));
  }, []);
  // Load the library the first time the tab is opened; uploads, removals and re-reads call load() themselves.
  const loaded = useRef(false);
  useEffect(() => { if (active && !loaded.current) { loaded.current = true; void load(); } }, [active, load]);
  const open = async (documentId: number | null) => {
    if (!documentId) { toast("Not indexed yet."); return; }
    const r = await kbSourceUrl(documentId);
    if (r.ok) window.open(r.url, "_blank", "noopener"); else toast(r.message);
  };

  if (err) return <div className="banner">{err}</div>;
  if (!lib) return <div className="empty">Loading documents…</div>;
  if (!lib.seePo && !lib.seeLegal) return <div className="empty">Your role has no document folders. Ask still answers tracker questions.</div>;
  const missing = lib.pos.filter((p) => !p.has_pdf).length;

  return (
    <div className="kd">
      <div className="eyebrow">Documents · what Ask searches and cites</div>
      <div className="e-head">
        <h1>Knowledge base. <em>Files behind every answer.</em></h1>
        {lib.seePo && lib.seeLegal && (
          <div className="seg sm" role="group" aria-label="Folder">
            <button aria-pressed={folder === "po"} onClick={() => setFolder("po")}>PO / amendment <span className="kd-n">{lib.pos.length}</span></button>
            <button aria-pressed={folder === "legal"} onClick={() => setFolder("legal")}>Legal <span className="kd-n">{lib.legal.length}</span></button>
          </div>
        )}
      </div>
      {lib.lastSync && <SyncLine s={lib.lastSync} />}
      {folder === "po" && lib.seePo && <PoFolder rows={lib.pos} missing={missing} canAttach={lib.canAttachPo} open={open} reload={load} toast={toast} />}
      {folder === "legal" && lib.seeLegal && <LegalFolder rows={lib.legal} canEdit={lib.canLegal} open={open} reload={load} toast={toast} />}
    </div>
  );
}

// ---------- PO / amendment ----------
function PoFolder({ rows, missing, canAttach, open, reload, toast }: { rows: PoDoc[]; missing: number; canAttach: boolean; open: (id: number | null) => void; reload: () => Promise<void>; toast: (m: string) => void }) {
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<PoDoc | null>(null);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (!only || !r.has_pdf) && (!t || `${r.po_number} ${r.client_name ?? ""} ${r.project_number ?? ""}`.toLowerCase().includes(t)));
  }, [rows, q, only]);
  const pick = (r: PoDoc) => { target.current = r; input.current?.click(); };
  const upload = async (f: File | undefined) => {
    const r = target.current;
    if (!r || !pdfOk(f, toast)) return;
    setBusy(r.po_id);
    const fd = new FormData(); fd.append("kind", "po"); fd.append("po_id", String(r.po_id)); fd.append("file", f!);
    try {
      const res = await fetch("/api/kb-upload", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({ ok: false, message: `Upload failed (${res.status}).` }));
      toast(j.message);
      await reload();
    } catch { toast("Network error. Try again."); }
    finally { setBusy(null); }
  };

  return (
    <section className="card kd-card">
      <div className="kd-top">
        <p className="kd-note">Approved POs are indexed automatically on approval. POs staged from email have no PDF until the original is in the OneDrive PO folder (named with the PO number, plus v2 for an amendment) or attached here.{missing ? <> <b>{missing} without a PDF.</b></> : null}</p>
        <div className="kd-tools">
          <input className="kd-search" type="search" placeholder="Search PO, client, project" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search POs" />
          <label className="kd-check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Without PDF</label>
        </div>
      </div>
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      {list.length ? (
        <ul className="kd-list">
          {list.map((r) => (
            <li key={r.po_id}>
              <span className={`kd-ico${r.has_pdf ? "" : " off"}`} aria-hidden="true">PDF</span>
              <div className="kd-main">
                <b>{r.client_name ?? "Client"} · {r.po_number} <span className="kd-v">v{r.version}</span> <span className="kd-tag">{KIND[r.kind] ?? r.kind}</span></b>
                <small>
                  {r.project_number ?? "No project number"}{r.approved_at ? ` · approved ${niceDate(r.approved_at)}` : ""} · {" "}
                  {r.has_pdf ? <span className="t-green">{r.from_onedrive ? "OneDrive · " : ""}{r.file_name}{r.pages ? ` · ${r.pages} pages` : ""}</span> : <span className="t-amber">No PDF · Ask cites the PO record only</span>}
                  {r.kb_status === "failed" && <span className="t-pink"> · not searchable: {r.error}</span>}
                </small>
              </div>
              <div className="kd-act">
                {r.has_pdf && <button type="button" className="pill sm" onClick={() => open(r.document_id)}>Open</button>}
                {canAttach && <button type="button" className={`pill sm${r.has_pdf ? "" : " pink"}`} disabled={busy !== null} onClick={() => pick(r)}>{busy === r.po_id ? "Reading…" : r.has_pdf ? "Replace" : "Attach PDF"}</button>}
              </div>
            </li>
          ))}
        </ul>
      ) : <div className="empty">{rows.length ? "No PO matches." : "No approved POs yet."}</div>}
    </section>
  );
}

// ---------- Legal ----------
function LegalFolder({ rows, canEdit, open, reload, toast }: { rows: LegalDoc[]; canEdit: boolean; open: (id: number | null) => void; reload: () => Promise<void>; toast: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("contract");
  const [share, setShare] = useState<string[]>([]);
  const [project, setProject] = useState("");
  const [client, setClient] = useState("");
  const [sens, setSens] = useState<"normal" | "confidential">("normal");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [working, setWorking] = useState<number | null>(null);
  const pick = (f: File | undefined) => {
    if (!pdfOk(f, toast)) return;
    setFile(f!); setMsg(null);
    if (!title) setTitle(f!.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim());
  };
  const reset = () => { setFile(null); setTitle(""); setType("contract"); setShare([]); setProject(""); setClient(""); setSens("normal"); };
  const add = async () => {
    if (!file || !title.trim()) return;
    setBusy(true); setMsg(null);
    const fd = new FormData();
    fd.append("kind", "legal"); fd.append("file", file); fd.append("title", title); fd.append("doc_type", type);
    share.forEach((d) => fd.append("departments", d));
    fd.append("project_number", project); fd.append("client_name", client); fd.append("sensitivity", sens);
    try {
      const res = await fetch("/api/kb-upload", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({ ok: false, message: `Upload failed (${res.status}).` }));
      setMsg({ ok: !!j.ok, text: j.message });
      if (j.ok) reset();
      await reload();
    } catch { setMsg({ ok: false, text: "Network error. Try again." }); }
    finally { setBusy(false); }
  };
  const act = async (id: number, fn: (id: number) => Promise<{ ok: boolean; message: string }>) => {
    setWorking(id);
    const r = await fn(id);
    toast(r.message); setConfirm(null); setWorking(null);
    await reload();
  };

  return (
    <div className="kd-legal">
      {canEdit && (
        <section className="card kd-card kd-form" aria-label="Add a Legal document">
          <h2>Add a Legal document</h2>
          <p className="kd-note">Best: save the PDF in the OneDrive Legal folder and the sync adds it. Or upload here (PDF up to 20 MB, stored privately). Searchable in Ask by admin and leadership (Legal mode).</p>
          <div className={`f1-drop${over ? " over" : ""}${file ? " has" : ""}`} role="button" tabIndex={0}
            onClick={() => input.current?.click()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}>
            <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            {file ? (
              <div className="f1-file">
                <span className="f1-pdf">PDF</span>
                <div><b>{file.name}</b><small>{file.size > 1048576 ? `${(file.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`}</small></div>
                <button type="button" className="linkbtn" onClick={(e) => { e.stopPropagation(); setFile(null); }}>Change</button>
              </div>
            ) : <><b>Drop the PDF here</b><small>or click to choose a file</small></>}
          </div>
          <div className="kd-grid">
            <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Crestmoor design services agreement" maxLength={160} /></label>
            <label>Type<select value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Project number <i>optional</i><input value={project} onChange={(e) => setProject(e.target.value)} placeholder="R-2627-007" /></label>
            <label>Client <i>optional</i><input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Client name" /></label>
          </div>
          <div className="kd-row">
            <fieldset className="kd-share"><legend>Also visible to</legend>
              {["finance", "project"].map((d) => (
                <label key={d} className="kd-check"><input type="checkbox" checked={share.includes(d)} onChange={(e) => setShare((s) => e.target.checked ? [...s, d] : s.filter((x) => x !== d))} /> {deptLabel(d)}</label>
              ))}
            </fieldset>
            <div className="seg sm" role="group" aria-label="Sensitivity">
              <button type="button" aria-pressed={sens === "normal"} onClick={() => setSens("normal")}>Normal</button>
              <button type="button" aria-pressed={sens === "confidential"} onClick={() => setSens("confidential")}>Confidential</button>
            </div>
            <button type="button" className="pill pink" disabled={!file || !title.trim() || busy} onClick={add}>{busy ? "Reading…" : "Add to library"}</button>
          </div>
          {msg && <p className={`kd-msg ${msg.ok ? "t-green" : "t-pink"}`} role="status">{msg.text}</p>}
        </section>
      )}
      <section className="card kd-card">
        {rows.length ? (
          <ul className="kd-list">
            {rows.map((r) => (
              <li key={r.id}>
                <span className={`kd-ico${r.status === "indexed" ? "" : " off"}`} aria-hidden="true">PDF</span>
                <div className="kd-main">
                  <b>{r.title} <span className="kd-tag">{typeLabel(r.doc_type)}</span>{r.sensitivity === "confidential" && <span className="kd-tag warn">Confidential</span>}</b>
                  <small>
                    {r.source === "onedrive" ? `OneDrive · ${r.source_ref} · ` : ""}{r.departments.map(deptLabel).join(" + ")}{r.project_number ? ` · ${r.project_number}` : ""}{r.client_name ? ` · ${r.client_name}` : ""} · added {niceDate(r.created_at)} · {" "}
                    {r.status === "indexed" ? <span className="t-green">{r.pages} pages · {r.chunks} passages</span> : <span className="t-pink">{r.status === "failed" ? `Not read: ${r.error}` : "Reading…"}</span>}
                  </small>
                </div>
                <div className="kd-act">
                  <button type="button" className="pill sm" onClick={() => open(r.id)}>Open</button>
                  {canEdit && r.status !== "indexed" && <button type="button" className="pill sm" disabled={working === r.id} onClick={() => act(r.id, kbReindexLegal)}>Read again</button>}
                  {canEdit && r.source !== "onedrive" && (confirm === r.id
                    ? <><button type="button" className="pill sm pink" disabled={working === r.id} onClick={() => act(r.id, kbRemoveLegal)}>Confirm remove</button><button type="button" className="pill sm" onClick={() => setConfirm(null)}>Keep</button></>
                    : <button type="button" className="pill sm" onClick={() => setConfirm(r.id)}>Remove</button>)}
                </div>
              </li>
            ))}
          </ul>
        ) : <div className="empty">No Legal documents yet.{canEdit ? " Add the first one above." : ""}</div>}
      </section>
    </div>
  );
}

// Last OneDrive folder sync (npm run kb-sync), with files that could not be matched to a PO.
function SyncLine({ s }: { s: { finished_at: string; documents: number; failed: number; ok: boolean; error: string | null } }) {
  const issues = (s.error ?? "").split(" | ").filter(Boolean);
  const at = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(s.finished_at));
  return (
    <div className={`kd-sync${issues.length ? " warn" : ""}`} role="status">
      <b>OneDrive sync</b> · last run {at} · {s.documents} change{s.documents === 1 ? "" : "s"}{issues.length ? ` · ${issues.length} need${issues.length === 1 ? "s" : ""} attention` : " · all files matched"}
      {!!issues.length && <ul>{issues.slice(0, 6).map((x) => <li key={x}>{x}</li>)}</ul>}
    </div>
  );
}
