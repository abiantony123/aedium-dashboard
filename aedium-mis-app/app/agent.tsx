"use client";
// Aedium Agent as a page (#ask). The conversation sits in the middle; a side panel shows the work behind it:
//   Progress   — the steps of the latest answer (lookups, document searches, proposal, approval)
//   Context    — Outputs (answers and change plans), Sources (cited documents and data looked up), Docs (the library Ask searches)
//   Prompts    — saved prompts with favourites
//   Properties — agent, knowledge, model and scope
// Changes are never made directly: the agent proposes them as a "Ready to review" card and nothing is applied until the
// person clicks Approve (/api/agent/apply). Chats are kept in this browser so they survive a reload and can be reopened.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dash } from "@/lib/data";
import type { PoDoc, LegalDoc } from "@/lib/kb-docs";
import { kbSourceUrl, kbLibrary } from "./actions";

type Source = { n: number; document_id: number; label: string; cited: string; file?: boolean };
type Step = { tool: string; input: Record<string, unknown>; label: string; detail: string };
type Proposal = { summary: string; steps: Step[] };
type Review = { state: "open" | "applying" | "applied" | "failed" | "cancelled"; note?: string };
type Turn = { id: number; q: string; docs?: string[]; a: string | null; trace: string[]; sources?: Source[]; proposal?: Proposal | null; review?: Review; error?: boolean; stopped?: boolean };
type Prompt = { id: string; name: string; prompt: string; fav: boolean };
type Chat = { id: number; title: string; at: number; turns: Turn[] };
type PStep = { label: string; state: "done" | "now" | "todo" | "fail" };
type Doc = { key: string; id: number | null; name: string; meta: string; kind: string };

const STORE = "aedium-agent-prompts-v1";
const CHATS = "aedium-agent-chats-v1";
const SEED: Prompt[] = [
  { id: "p1", name: "Overdue over 90 days", prompt: "Which invoices are more than 90 days overdue?", fav: true },
  { id: "p2", name: "Leakage this month", prompt: "Where is the leakage this month?", fav: false },
  { id: "p3", name: "Contracts ending", prompt: "Which contracts expire this quarter?", fav: true },
  { id: "p4", name: "Billable next 90 days", prompt: "What is billable in the next 90 days?", fav: false },
  { id: "p5", name: "Studio with most to bill", prompt: "Which studio has the most left to bill?", fav: false },
  { id: "p6", name: "Monthly billing this year", prompt: "How much did we bill each month this year?", fav: false },
  { id: "p7", name: "Escalation clauses", prompt: "Which approved POs have an escalation clause, and at what rate?", fav: false },
];
const CAN = ["Answer questions with sources", "Draft chase and invoice emails", "Mark stages complete or approved", "Approve or dismiss queue items", "Update targets and the projection", "Handle several steps in one plan"];
const MODE_LABEL: Record<string, string> = { legal: "Legal", finance: "Finance", project: "Project" };
const KIND: Record<string, string> = { new: "PO", amendment: "Amendment", additional: "Additional", rework: "Rework" };

// Invoice and project numbers stand out in answers.
const REF = /(INV-[A-Z0-9-]+|R-\d{4}-\d{3}(?:[-.]Add\d+)?)/g;
const withRefs = (t: string) => t.split(REF).map((p, i) => (i % 2 ? <b key={i} className="ag-ref">{p}</b> : p));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const modelName = (m: string) => m.replace(/^claude-/, "Claude ").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1").replace(/\b(opus|sonnet|haiku|fable)\b/, (x) => x[0].toUpperCase() + x.slice(1));

// One trace line ("tool {json}") as a plain step.
function toolLabel(x: string) {
  const sp = x.indexOf(" "); const name = sp > 0 ? x.slice(0, sp) : x;
  let input: Record<string, unknown> = {};
  try { input = sp > 0 ? JSON.parse(x.slice(sp + 1)) : {}; } catch { /* keep empty */ }
  if (name === "search_documents") return `Searched documents${input.query ? `: “${clip(String(input.query), 48)}”` : ""}`;
  const what = name.replace(/^(get|find|list|fetch)_/, "").replace(/_/g, " ");
  const scope = typeof input.studio === "string" ? ` · ${input.studio}` : typeof input.project_number === "string" ? ` · ${input.project_number}` : "";
  return `Looked up ${what}${scope}`;
}
function progressOf(t: Turn | undefined): PStep[] {
  if (!t) return [];
  if (t.a === null) return [
    { label: "Read the question", state: "done" },
    { label: "Look up the tracker and Zoho Books", state: "now" },
    { label: "Search the approved documents", state: "todo" },
    { label: "Write the answer with sources", state: "todo" },
  ];
  const out: PStep[] = [{ label: "Read the question", state: "done" }];
  const seen = new Set<string>();
  for (const x of t.trace) { if (x.startsWith("propose_changes")) continue; const l = toolLabel(x); if (!seen.has(l)) { seen.add(l); out.push({ label: l, state: "done" }); } }
  if (t.error) out.push({ label: t.stopped ? "You stopped the answer" : "The answer failed", state: "fail" });
  else if (t.a) out.push({ label: t.sources?.length ? `Wrote the answer with ${plural(t.sources.length, "source")}` : "Wrote the answer", state: "done" });
  if (t.proposal) {
    out.push({ label: `Drafted ${plural(t.proposal.steps.length, "change")} for review`, state: "done" });
    const r = t.review?.state;
    out.push(r === "applied" ? { label: "Changes approved and applied", state: "done" } : r === "cancelled" ? { label: "Changes cancelled", state: "fail" }
      : r === "failed" ? { label: "Changes not fully applied", state: "fail" } : { label: r === "applying" ? "Applying the changes" : "Waiting for your approval", state: "now" });
  }
  return out;
}
const asMarkdown = (title: string, turns: Turn[]) => [`# ${title}`, "", ...turns.flatMap((t) => [
  `**You:** ${t.q}`, "", t.a ?? "_No answer yet._", "",
  ...(t.sources?.length ? ["Sources:", ...t.sources.map((s) => `${s.n}. ${s.label}`), ""] : []),
  ...(t.proposal ? [`Proposed changes (${t.review?.state ?? "open"}): ${t.proposal.summary}`, ...t.proposal.steps.map((s) => `- ${s.label}: ${s.detail}`), ""] : []),
])].join("\n");

// One collapsible section of the side panel. Top level, so its contents keep focus across renders.
function Sec({ title, aside, on, onToggle, children }: { title: string; aside?: React.ReactNode; on: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section className="ap-sec">
      <button type="button" className="ap-sec-h" aria-expanded={on} onClick={onToggle}>
        <b>{title}</b>{aside && <span className="ap-sec-a">{aside}</span>}<span className={`ap-chev${on ? " on" : ""}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></span>
      </button>
      {on && <div className="ap-sec-b">{children}</div>}
    </section>
  );
}

export default function Agent({ d, question, active, onBack, onApplied }: {
  d: Dash & { studio: string | null }; question?: { q: string; n: number } | null; active: boolean; onBack: () => void; onApplied: () => void;
}) {
  const [q, setQ] = useState("");
  const [chatId, setChatId] = useState(() => Date.now());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [reason, setReason] = useState<Set<number>>(new Set());
  const [details, setDetails] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [menu, setMenu] = useState<"" | "more" | "history">("");
  const [plus, setPlus] = useState(false);       // the + menu: which folders to search, documents to attach
  const [plusQ, setPlusQ] = useState("");
  const [attached, setAttached] = useState<Doc[]>([]);
  const plusRef = useRef<HTMLDivElement>(null);
  const [manage, setManage] = useState(false);
  const [edit, setEdit] = useState<{ id?: string; name: string; prompt: string } | null>(null);
  const [prompts, setPrompts] = useState<Prompt[]>(SEED);
  const [depts, setDepts] = useState<string[]>([]);
  const [model, setModel] = useState<string | null>(null);
  const [mode, setMode] = useState("all");
  const [srcMsg, setSrcMsg] = useState<string | null>(null);
  const [panel, setPanel] = useState(true);
  useEffect(() => { if (window.innerWidth <= 1100) setPanel(false); }, []);
  const [open, setOpen] = useState({ progress: true, context: true, prompts: true, props: true });
  const [ctx, setCtx] = useState<"outputs" | "sources" | "docs">("outputs");
  const [ctxQ, setCtxQ] = useState("");
  const [ctxSearch, setCtxSearch] = useState(false);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [docsErr, setDocsErr] = useState<string | null>(null);
  const busy = turns.some((t) => t.a === null);
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { try { const s = localStorage.getItem(STORE); if (s) setPrompts(JSON.parse(s)); } catch { /* keep seed */ } }, []);
  useEffect(() => { try { const s = localStorage.getItem(CHATS); if (s) setChats(JSON.parse(s)); } catch { /* none */ } }, []);
  const savePrompts = (p: Prompt[]) => { setPrompts(p); try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* storage blocked */ } };
  useEffect(() => {
    fetch("/api/ask").then((r) => r.json()).then((j) => { setDepts(Array.isArray(j.departments) ? j.departments : []); if (typeof j.model === "string") setModel(j.model); }).catch(() => setDepts([]));
  }, []);
  useEffect(() => { if (turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns]);
  useEffect(() => { const b = boxRef.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 180)}px`; } }, [q]);
  useEffect(() => { if (active && !busy) setTimeout(() => boxRef.current?.focus(), 40); }, [active, busy, turns.length]);

  // Keep finished chats in this browser (last 12), newest first.
  useEffect(() => {
    const done = turns.filter((t) => t.a !== null);
    if (!done.length || busy) return;
    setChats((prev) => {
      const next = [{ id: chatId, title: clip(done[0].q, 80), at: Date.now(), turns: done }, ...prev.filter((c) => c.id !== chatId)].slice(0, 12);
      try { localStorage.setItem(CHATS, JSON.stringify(next)); } catch { /* storage full */ }
      return next;
    });
  }, [turns, busy, chatId]);

  async function ask(text: string) {
    const t = text.trim(); if (!t || busy) return;
    const id = Date.now();
    const history = turns.filter((x) => x.a && !x.error).slice(-4).map((x) => ({ q: x.q, a: x.a! }));
    const names = attached.map((x) => x.name);
    setTurns((p) => [...p, { id, q: t, docs: names.length ? names : undefined, a: null, trace: [] }]); setQ(""); setPlus(false); setAttached([]);
    // Attached documents go with the question as a focus hint; the server caps the question at 600 characters.
    const sent = names.length ? `${t.slice(0, 600 - 60 - Math.min(names.join("; ").length, 200))}\n\nFocus on these documents: ${clip(names.join("; "), 200)}` : t;
    const done = (patch: Partial<Turn>) => setTurns((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const ctrl = new AbortController(); abortRef.current = ctrl;
    try {
      const r = await fetch("/api/ask", { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ question: sent, studio: d.studio, history, mode: mode === "all" ? null : mode }) });
      const j = await r.json();
      const proposal: Proposal | null = j.proposal?.steps?.length ? j.proposal : null;
      done({ a: j.answer || (proposal ? "" : j.error ?? "No answer came back."), trace: j.trace ?? [], sources: Array.isArray(j.sources) ? j.sources : [], proposal, review: proposal ? { state: "open" } : undefined, error: !j.answer && !proposal });
    } catch {
      if (ctrl.signal.aborted) done({ a: "You stopped this answer.", error: true, stopped: true });
      else done({ a: "The request did not reach the server. Check your connection and try again.", error: true });
    } finally { if (abortRef.current === ctrl) abortRef.current = null; }
  }

  // A question handed over from elsewhere (the Brief's "Ask why", page buttons): ask it once per request.
  const askedN = useRef<number | null>(null);
  useEffect(() => {
    if (!question || askedN.current === question.n) return;
    askedN.current = question.n; void ask(question.q);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question]);

  const setReview = (id: number, review: Review) => setTurns((p) => p.map((x) => (x.id === id ? { ...x, review } : x)));
  async function approve(t: Turn) {
    if (!t.proposal) return;
    setReview(t.id, { state: "applying" });
    try {
      const r = await fetch("/api/agent/apply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ steps: t.proposal.steps }) });
      const j = await r.json();
      if (!r.ok) return setReview(t.id, { state: "failed", note: j.error ?? "The changes were not applied." });
      if (j.ok) { setReview(t.id, { state: "applied", note: `Applied ${j.total} change${j.total > 1 ? "s" : ""}. Recorded in the audit log.` }); onApplied(); return; }
      const bad = (j.results as { label: string; ok: boolean; error?: string }[]).find((x) => !x.ok);
      setReview(t.id, { state: "failed", note: `${j.done} of ${j.total} applied. Stopped at "${bad?.label}": ${bad?.error ?? "error"}` });
      if (j.done) onApplied();
    } catch { setReview(t.id, { state: "failed", note: "The request did not reach the server. Nothing new was applied." }); }
  }

  const copy = async (key: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 1400); } catch { /* clipboard blocked */ } };
  const toggle = (set: Set<number>, fn: (s: Set<number>) => void, id: number) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); };
  const openDoc = async (id: number | null) => { setSrcMsg(null); if (!id) { setSrcMsg("This document is not indexed yet."); return; } const r = await kbSourceUrl(id); if (r.ok) window.open(r.url, "_blank", "noopener"); else setSrcMsg(r.message); };
  const newChat = () => { if (busy) return; setTurns([]); setChatId(Date.now()); setMenu(""); setReason(new Set()); setDetails(new Set()); };
  const loadChat = (c: Chat) => { if (busy) return; setTurns(c.turns.map((t) => (t.review?.state === "applying" ? { ...t, review: { state: "failed", note: "The page was reloaded while applying. Check the audit log." } } : t))); setChatId(c.id); setMenu(""); };
  const clearHistory = () => { setChats([]); try { localStorage.removeItem(CHATS); } catch { /* blocked */ } setMenu(""); };
  const title = turns[0] ? clip(turns[0].q, 70) : "New chat";
  const download = () => {
    const blob = new Blob([asMarkdown(title, turns)], { type: "text/markdown" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `aedium-ask-${new Date().toISOString().slice(0, 10)}.md`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const jump = (id: number) => document.getElementById(`ap-t-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const pick = (p: Prompt) => { setQ(p.prompt); setTimeout(() => boxRef.current?.focus(), 0); };
  const attach = (x: Doc) => { setAttached((a) => (a.some((y) => y.key === x.key) ? a.filter((y) => y.key !== x.key) : [...a, x].slice(-5))); setTimeout(() => boxRef.current?.focus(), 0); };
  useEffect(() => {
    if (!plus) return;
    const off = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !plusRef.current?.contains(e.target as Node)) setPlus(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", off);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", off); };
  }, [plus]);
  const saveEdit = () => {
    if (!edit || !edit.name.trim() || !edit.prompt.trim()) return;
    const next = edit.id ? prompts.map((p) => (p.id === edit.id ? { ...p, name: edit.name.trim(), prompt: edit.prompt.trim() } : p))
      : [{ id: `p${Date.now()}`, name: edit.name.trim(), prompt: edit.prompt.trim(), fav: false }, ...prompts];
    savePrompts(next); setEdit(null);
  };
  const star = (id: string) => savePrompts(prompts.map((p) => (p.id === id ? { ...p, fav: !p.fav } : p)));

  // Side panel data.
  const last = turns[turns.length - 1];
  const steps = progressOf(last);
  const stepsDone = steps.filter((s) => s.state === "done").length;
  const outputs = turns.flatMap((t) => [
    ...(t.a && !t.error ? [{ key: `a${t.id}`, id: t.id, kind: "Answer", name: t.q, meta: `${plural(t.trace.length, "lookup")}${t.sources?.length ? ` · ${plural(t.sources.length, "source")}` : ""}`, text: t.a }] : []),
    ...(t.proposal ? [{ key: `p${t.id}`, id: t.id, kind: "Change plan", name: t.proposal.summary || "Proposed changes", meta: `${plural(t.proposal.steps.length, "change")} · ${t.review?.state === "open" ? "waiting for approval" : t.review?.state ?? "open"}`, text: asMarkdown("Change plan", [t]) }] : []),
  ]);
  const cited = useMemo(() => {
    const m = new Map<number, Source & { times: number }>();
    for (const t of turns) for (const s of t.sources ?? []) { const x = m.get(s.document_id); if (x) x.times++; else m.set(s.document_id, { ...s, times: 1 }); }
    return [...m.values()];
  }, [turns]);
  const looked = useMemo(() => [...new Set(turns.flatMap((t) => t.trace.map((x) => x.split(" ")[0]).filter((n) => n !== "propose_changes" && n !== "search_documents")))], [turns]);
  useEffect(() => {
    if ((ctx !== "docs" && !plus) || docs || docsErr) return;
    kbLibrary().then((r) => {
      if (!r.ok) { setDocsErr(r.message); return; }
      const po = (r.pos as PoDoc[]).map((p) => ({ key: `po${p.po_id}-${p.version}`, id: p.document_id, kind: KIND[p.kind] ?? "PO", name: `${p.po_number} v${p.version}${p.client_name ? ` · ${p.client_name}` : ""}`, meta: [p.project_number, p.pages ? plural(p.pages, "page") : null, p.has_pdf ? null : "no PDF"].filter(Boolean).join(" · ") }));
      const legal = (r.legal as LegalDoc[]).map((x) => ({ key: `lg${x.id}`, id: x.id, kind: "Legal", name: x.title, meta: [x.client_name, x.project_number, x.pages ? plural(x.pages, "page") : null].filter(Boolean).join(" · ") }));
      setDocs([...po, ...legal]);
    }).catch(() => setDocsErr("Could not load documents."));
  }, [ctx, plus, docs, docsErr]);
  const n = ctxQ.trim().toLowerCase();
  const match = (s: string) => !n || s.toLowerCase().includes(n);
  const ctxCount = ctx === "outputs" ? outputs.length : ctx === "sources" ? cited.length + looked.length : docs?.length ?? 0;

  // Steps grouped by action, as one box per kind of change.
  const groups = (st: Step[]) => {
    const g: { label: string; details: string[] }[] = [];
    for (const s of st) { const l = g[g.length - 1]; if (l && l.label === s.label) l.details.push(s.detail); else g.push({ label: s.label, details: [s.detail] }); }
    return g;
  };

  const Icon = ({ p }: { p: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={p} /></svg>;
  const I = {
    copy: "M9 9h10v10H9zM5 15V5h10", save: "M7 4h10v16l-5-4-5 4z", close: "M6 6l12 12M18 6 6 18", more: "M5 12h.01M12 12h.01M19 12h.01",
    send: "M12 19V5M5.5 11.5 12 5l6.5 6.5", check: "M5 12.5l4.5 4.5L19 7", star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
    search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4", chev: "M6 9l6 6 6-6", back: "M19 12H5M11 6l-6 6 6 6", panel: "M4 5h16v14H4zM14 5v14",
    clock: "M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z", plus: "M12 5v14M5 12h14", share: "M16 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10.6 13.5l2.8 1.6M13.4 8.9l-2.8 1.6",
    doc: "M7 3h7l5 5v13H7zM14 3v5h5", down: "M12 4v12M7 11l5 5 5-5M5 20h14", db: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  };

  return (
    <div className={`ap${panel ? "" : " no-panel"}`}>
      <section className="ag ap-chat" aria-label="Aedium Agent">
        <header className="ap-head">
          <button type="button" className="ag-ib" aria-label="Back" title="Back" onClick={onBack}><Icon p={I.back} /></button>
          <h1 className="ap-title" title={turns[0]?.q}>{title}</h1>
          <span className="ap-chip" title="Questions are scoped to this studio">{d.studio ?? "All studios"}</span>
          <div className="ap-hbtns">
            <button type="button" className="ap-hb" onClick={newChat} disabled={busy || !turns.length}><Icon p={I.plus} />New chat</button>
            <div className="ag-menu-wrap">
              <button type="button" className="ap-hb" aria-expanded={menu === "history"} onClick={() => setMenu(menu === "history" ? "" : "history")}><Icon p={I.clock} />History</button>
              {menu === "history" && (
                <div className="ag-menu ap-hist" role="menu" onMouseLeave={() => setMenu("")}>
                  {chats.length ? chats.map((c) => (
                    <button key={c.id} role="menuitem" disabled={busy} className={c.id === chatId ? "on" : undefined} onClick={() => loadChat(c)}>
                      <span>{c.title}</span><small>{new Date(c.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {plural(c.turns.length, "question")}</small>
                    </button>
                  )) : <p className="ag-empty">No earlier chats in this browser.</p>}
                  {!!chats.length && <button role="menuitem" className="ap-clear" onClick={clearHistory}>Clear history</button>}
                </div>
              )}
            </div>
            <button type="button" className="ap-hb" disabled={!turns.length} onClick={() => copy("chat", asMarkdown(title, turns))}><Icon p={copied === "chat" ? I.check : I.share} />{copied === "chat" ? "Copied" : "Share"}</button>
            <button type="button" className={`ag-ib${panel ? " on" : ""}`} aria-label={panel ? "Hide side panel" : "Show side panel"} aria-pressed={panel} title="Side panel" onClick={() => setPanel((v) => !v)}><Icon p={I.panel} /></button>
          </div>
        </header>

        <div className="ag-thread ap-thread" aria-live="polite">
          <div className="ap-col">
            {!turns.length && (
              <div className="ap-hello">
                <span className="ag-mark" aria-hidden>✦</span>
                <h2>What can I help you work through?</h2>
                <p>I look things up in the tracker and Zoho Books{d.zohoIsSample ? " (sample data)" : ""}, search the approved POs and legal documents, and propose changes, like marking a stage complete or approving a queue item, for you to review.</p>
                <div className="ag-can"><b>The agent can</b><ul>{CAN.map((c) => <li key={c}><Icon p={I.check} />{c}</li>)}</ul></div>
                <div className="ag-starts">
                  {[...prompts].sort((a, b) => Number(b.fav) - Number(a.fav)).slice(0, 4).map((p) => (
                    <button key={p.id} type="button" onClick={() => ask(p.prompt)}><span>{p.name}</span><small>{p.prompt}</small></button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((t) => (
              <div key={t.id} id={`ap-t-${t.id}`} className="ag-turn">
                <div className="ag-me">
                  <div className="ag-bubble">{t.q}</div>
                  {!!t.docs?.length && <div className="ap-chips me">{t.docs.map((x) => <span key={x} className="ap-chipx"><Icon p={I.doc} />{clip(x, 40)}</span>)}</div>}
                  <div className="ag-tools">
                    <button type="button" className="ag-ib sm" title={copied === `q${t.id}` ? "Copied" : "Copy"} aria-label="Copy question" onClick={() => copy(`q${t.id}`, t.q)}><Icon p={copied === `q${t.id}` ? I.check : I.copy} /></button>
                    <button type="button" className="ag-ib sm" title="Save prompt" aria-label="Save as prompt" onClick={() => setEdit({ name: "", prompt: t.q })}><Icon p={I.save} /></button>
                  </div>
                </div>

                <div className="ag-ai">
                  {t.a === null ? (
                    <p className="ag-wait"><span className="ag-dots" aria-hidden><i /><i /><i /></span>Working through the tracker, Zoho Books and documents…
                      <button type="button" className="ag-link" onClick={() => abortRef.current?.abort()}>Stop</button></p>
                  ) : (
                    <>
                      {t.trace.length > 0 && (
                        <button type="button" className="ag-reason" aria-expanded={reason.has(t.id)} onClick={() => toggle(reason, setReason, t.id)}>
                          {reason.has(t.id) ? "Hide reasoning" : "Show reasoning"} <span aria-hidden>{reason.has(t.id) ? "▴" : "▾"}</span>
                        </button>
                      )}
                      {reason.has(t.id) && (
                        <ol className="ag-trace">{t.trace.map((x, i) => {
                          const sp = x.indexOf(" "); const name = sp > 0 ? x.slice(0, sp) : x;
                          const rest = name === "propose_changes" ? "Proposed the changes below for your review" : sp > 0 ? x.slice(sp + 1) : "";
                          return <li key={i}><code>{name}</code><span>{rest}</span></li>;
                        })}</ol>
                      )}
                      {t.a && <div className={`ag-text${t.stopped ? " stopped" : t.error ? " err" : ""}`}>{t.a.split(/\n{2,}/).map((para, i) => <p key={i}>{withRefs(para)}</p>)}</div>}

                      {t.proposal && t.review && (
                        <div className={`ag-review is-${t.review.state}`}>
                          <div className="ag-review-h">
                            {t.review.state === "applied" ? <><Icon p={I.check} />Applied</> : t.review.state === "cancelled" ? "Cancelled" : t.review.state === "failed" ? "Not fully applied" : <><Icon p={I.check} />Ready to review</>}
                          </div>
                          <div className="ag-review-b">
                            {t.proposal.summary && <p>{withRefs(t.proposal.summary)}</p>}
                            {groups(t.proposal.steps).map((g, i) => (
                              <div key={i} className="ag-step">
                                <div className="ag-step-h"><b>{g.label}</b>{g.details.length > 1 && <span>{g.details.length} changes</span>}
                                  {i === 0 && <button type="button" className="ag-link" onClick={() => toggle(details, setDetails, t.id)}>{details.has(t.id) ? "Hide details" : "View details"} ›</button>}</div>
                                <p>{g.details.slice(0, 4).map((x, k) => <span key={k}>{withRefs(x)}{k < Math.min(g.details.length, 4) - 1 ? "; " : ""}</span>)}{g.details.length > 4 ? ` · +${g.details.length - 4} more` : ""}</p>
                              </div>
                            ))}
                            {details.has(t.id) && <pre className="ag-json">{t.proposal.steps.map((s, i) => `${i + 1}. ${s.tool} ${JSON.stringify(s.input)}`).join("\n")}</pre>}
                            {t.review.note && <p className={`ag-note ${t.review.state}`}>{t.review.note}</p>}
                          </div>
                          {(t.review.state === "open" || t.review.state === "applying") && (
                            <div className="ag-review-a">
                              <button type="button" className="ag-approve" disabled={t.review.state === "applying"} onClick={() => approve(t)}>{t.review.state === "applying" ? "Applying…" : "Approve"}</button>
                              <button type="button" className="ag-cancel" disabled={t.review.state === "applying"} onClick={() => setReview(t.id, { state: "cancelled", note: "Nothing was changed." })}>Cancel</button>
                            </div>
                          )}
                        </div>
                      )}

                      {!!t.sources?.length && (
                        <ol className="ag-src" aria-label="Cited documents">
                          {t.sources.map((s) => <li key={s.n}><button type="button" title={s.cited} onClick={() => openDoc(s.document_id)}><b>{s.n}</b>{s.label}</button></li>)}
                        </ol>
                      )}
                      {!t.error && t.a && (
                        <div className="ag-tools left">
                          <button type="button" className="ag-ib sm" title={copied === `a${t.id}` ? "Copied" : "Copy answer"} aria-label="Copy answer" onClick={() => copy(`a${t.id}`, t.a ?? "")}><Icon p={copied === `a${t.id}` ? I.check : I.copy} /></button>
                          <span className="ag-meta">{t.trace.length ? plural(t.trace.length, "lookup") : "No data lookup: check before relying on it"}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
            {srcMsg && <p className="ag-note failed">{srcMsg}</p>}
            <div ref={endRef} />
          </div>
        </div>

        <div className="ag-bottom ap-bottom">
          <div className="ap-col">
            <form className="ag-compose" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
              {(attached.length > 0 || mode !== "all") && (
                <div className="ap-chips">
                  {mode !== "all" && <span className="ap-chipx scope">{MODE_LABEL[mode] ?? mode} docs only<button type="button" aria-label="Search all documents" onClick={() => setMode("all")}>×</button></span>}
                  {attached.map((x) => <span key={x.key} className="ap-chipx" title={x.meta}><Icon p={I.doc} />{clip(x.name, 34)}<button type="button" aria-label={`Remove ${x.name}`} onClick={() => attach(x)}>×</button></span>)}
                </div>
              )}
              <textarea ref={boxRef} id="askInput" rows={1} aria-label="Message Aedium Agent" value={q} onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(q); } }}
                placeholder="Ask Aedium anything or request a change…" />
              <div className="ag-bar">
                <div className="ap-plus-wrap" ref={plusRef}>
                  <button type="button" className={`ap-plus${plus ? " on" : ""}`} aria-label="Add documents" aria-haspopup="menu" aria-expanded={plus} title="Documents" onClick={() => setPlus((v) => !v)}><Icon p={I.plus} /></button>
                  {plus && (
                    <div className="ap-pop" role="menu" aria-label="Documents">
                      {depts.length > 0 && <>
                        <div className="ap-pop-h">Search in</div>
                        {[["all", "All documents"], ...depts.map((x) => [x, `${MODE_LABEL[x] ?? x} documents`])].map(([k, label]) => (
                          <button key={k} type="button" role="menuitemradio" aria-checked={mode === k} className="ap-pop-i" onClick={() => setMode(k)}>
                            <Icon p={k === "all" ? I.db : I.doc} /><span>{label}</span>{mode === k && <i className="ap-tick"><Icon p={I.check} /></i>}
                          </button>
                        ))}
                        <div className="ap-pop-sep" />
                      </>}
                      <div className="ap-pop-h">Add a document{attached.length ? ` · ${attached.length} added` : ""}</div>
                      <label className="ap-pop-s"><Icon p={I.search} /><input autoFocus placeholder="Find a PO or legal file" value={plusQ} onChange={(e) => setPlusQ(e.target.value)} /></label>
                      <div className="ap-pop-list">
                        {!docs && !docsErr && <p className="ap-none">Loading documents…</p>}
                        {docsErr && <p className="ap-none">{docsErr}</p>}
                        {docs?.filter((x) => !plusQ.trim() || `${x.name} ${x.meta}`.toLowerCase().includes(plusQ.trim().toLowerCase())).slice(0, 30).map((x) => {
                          const on = attached.some((y) => y.key === x.key);
                          return (
                            <button key={x.key} type="button" role="menuitemcheckbox" aria-checked={on} className="ap-pop-i doc" onClick={() => attach(x)}>
                              <Icon p={I.doc} /><span><b>{x.name}</b><small>{x.kind}{x.meta ? ` · ${x.meta}` : ""}</small></span>{on && <i className="ap-tick"><Icon p={I.check} /></i>}
                            </button>
                          );
                        })}
                        {docs && !docs.length && <p className="ap-none">No documents in your folders yet.</p>}
                      </div>
                    </div>
                  )}
                </div>
                {busy
                  ? <button type="button" className="ag-send stop" onClick={() => abortRef.current?.abort()} aria-label="Stop answering" title="Stop"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg></button>
                  : <button type="submit" className="ag-send" disabled={!q.trim()} aria-label="Send" title="Send (Enter)"><Icon p={I.send} /></button>}
              </div>
            </form>
            <p className="ag-disc">AI can make mistakes. Changes apply only after you approve.</p>
          </div>
        </div>

        {manage && (
          <div className="ag-sheet" role="dialog" aria-label="Manage prompts" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setManage(false); } }}>
            <div className="ag-sheet-h"><b>Manage prompts</b><button type="button" className="ag-link" onClick={() => setEdit({ name: "", prompt: "" })}>+ New prompt</button><button type="button" className="ag-ib" aria-label="Done" onClick={() => setManage(false)}><Icon p={I.close} /></button></div>
            <ul className="ag-manage">
              {prompts.map((p) => (
                <li key={p.id}>
                  <button type="button" className={`ag-star${p.fav ? " on" : ""}`} aria-label={p.fav ? "Remove from favorites" : "Add to favorites"} aria-pressed={p.fav} onClick={() => star(p.id)}><Icon p={I.star} /></button>
                  <div><b>{p.name}</b><small>{p.prompt}</small></div>
                  <button type="button" className="ag-link" onClick={() => setEdit({ id: p.id, name: p.name, prompt: p.prompt })}>Edit</button>
                  <button type="button" className="ag-link danger" onClick={() => savePrompts(prompts.filter((x) => x.id !== p.id))}>Delete</button>
                </li>
              ))}
              {!prompts.length && <li className="ag-empty">No saved prompts.</li>}
            </ul>
          </div>
        )}

        {edit && (
          <div className="ag-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setEdit(null); }}>
            <form className="ag-modal" role="dialog" aria-label={edit.id ? "Edit prompt" : "Save prompt"} onSubmit={(e) => { e.preventDefault(); saveEdit(); }}
              onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEdit(null); } }}>
              <b>{edit.id ? "Edit prompt" : "Save prompt"}</b>
              <label>Name<input autoFocus value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Overdue chase list" /></label>
              <label>Prompt<textarea rows={4} value={edit.prompt} maxLength={600} onChange={(e) => setEdit({ ...edit, prompt: e.target.value })} /></label>
              <div className="ag-review-a"><button type="submit" className="ag-approve" disabled={!edit.name.trim() || !edit.prompt.trim()}>Save prompt</button><button type="button" className="ag-cancel" onClick={() => setEdit(null)}>Cancel</button></div>
            </form>
          </div>
        )}
      </section>

      {panel && (
        <aside className="ap-panel" aria-label="Chat details">
          <Sec on={open.progress} onToggle={() => setOpen((o) => ({ ...o, progress: !o.progress }))} title="Progress" aside={steps.length ? `${stepsDone} of ${steps.length} steps` : undefined}>
            {steps.length ? (
              <ol className="ap-steps">{steps.map((s, i) => <li key={i} className={s.state}><i aria-hidden>{s.state === "done" ? "✓" : s.state === "fail" ? "–" : ""}</i><span>{s.label}</span></li>)}</ol>
            ) : <p className="ap-none">Ask a question and the steps behind the answer show here.</p>}
          </Sec>

          <Sec on={open.context} onToggle={() => setOpen((o) => ({ ...o, context: !o.context }))} title="Context">
            <div className="ag-seg ap-seg3" role="tablist" aria-label="Context">
              {(["outputs", "sources", "docs"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={ctx === k} aria-pressed={ctx === k} onClick={() => { setCtx(k); setCtxQ(""); }}>{k === "docs" ? "Docs" : k[0].toUpperCase() + k.slice(1)}</button>)}
            </div>
            <div className="ap-ctx-h">
              <span>{ctx === "docs" && !docs ? (docsErr ? "Unavailable" : "Loading…") : plural(ctxCount, ctx === "outputs" ? "output" : ctx === "sources" ? "source" : "file")}</span>
              <button type="button" className="ag-ib sm" aria-label="Search" aria-pressed={ctxSearch} onClick={() => { setCtxSearch((v) => !v); setCtxQ(""); }}><Icon p={I.search} /></button>
            </div>
            {ctxSearch && <label className="ag-lib-search ap-ctx-s"><Icon p={I.search} /><input autoFocus placeholder={`Search ${ctx}`} value={ctxQ} onChange={(e) => setCtxQ(e.target.value)} /></label>}

            {ctx === "outputs" && (
              <ul className="ap-files">
                {outputs.filter((o) => match(o.name)).map((o) => (
                  <li key={o.key}>
                    <button type="button" className="ap-file" onClick={() => jump(o.id)} title="Show in chat">
                      <span className={`ap-fi ${o.kind === "Answer" ? "" : "plan"}`}><Icon p={o.kind === "Answer" ? I.doc : I.check} /></span>
                      <span className="ap-ft"><b>{clip(o.name, 60)}</b><small>{o.kind} · {o.meta}</small></span>
                    </button>
                    <button type="button" className="ag-ib sm" aria-label="Copy" title={copied === `o${o.key}` ? "Copied" : "Copy"} onClick={() => copy(`o${o.key}`, o.text)}><Icon p={copied === `o${o.key}` ? I.check : I.copy} /></button>
                  </li>
                ))}
                {!outputs.length && <li className="ap-none">Answers and change plans from this chat appear here.</li>}
              </ul>
            )}
            {ctx === "sources" && (
              <ul className="ap-files">
                {cited.filter((s) => match(s.label)).map((s) => (
                  <li key={s.document_id}>
                    <button type="button" className="ap-file" onClick={() => openDoc(s.document_id)} title={s.cited}>
                      <span className="ap-fi"><Icon p={I.doc} /></span>
                      <span className="ap-ft"><b>{s.label}</b><small>Cited {s.times > 1 ? `${s.times} times` : "once"} · “{clip(s.cited, 60)}”</small></span>
                    </button>
                  </li>
                ))}
                {looked.filter((x) => match(x)).map((x) => (
                  <li key={x}><div className="ap-file static"><span className="ap-fi db"><Icon p={I.db} /></span><span className="ap-ft"><b>{x.replace(/_/g, " ")}</b><small>Tracker / Zoho Books lookup</small></span></div></li>
                ))}
                {!cited.length && !looked.length && <li className="ap-none">Documents cited and data looked up in this chat appear here.</li>}
              </ul>
            )}
            {ctx === "docs" && (
              <ul className="ap-files tall">
                {docsErr && <li className="ap-none">{docsErr}</li>}
                {docs?.filter((x) => match(`${x.name} ${x.meta}`)).slice(0, 80).map((x) => (
                  <li key={x.key}>
                    <button type="button" className="ap-file" onClick={() => openDoc(x.id)} title="Open the file">
                      <span className="ap-fi"><Icon p={I.doc} /></span>
                      <span className="ap-ft"><b>{x.name}</b><small>{x.kind}{x.meta ? ` · ${x.meta}` : ""}</small></span>
                    </button>
                    <button type="button" className="ag-ib sm" aria-label={attached.some((y) => y.key === x.key) ? "Remove from the question" : "Add to the question"} title={attached.some((y) => y.key === x.key) ? "Added to the question" : "Add to the question"} onClick={() => attach(x)}><Icon p={attached.some((y) => y.key === x.key) ? I.check : I.plus} /></button>
                  </li>
                ))}
                {docs && !docs.length && <li className="ap-none">No documents in your folders yet.</li>}
              </ul>
            )}
            <div className="ap-ctx-a">
              <button type="button" className="bx-btn sm" disabled={!last?.q} onClick={() => last && setEdit({ name: "", prompt: last.q })}><Icon p={I.save} />Save prompt</button>
              <button type="button" className="bx-btn sm" disabled={!turns.some((t) => t.a)} onClick={download}><Icon p={I.down} />Download</button>
            </div>
          </Sec>

          <Sec on={open.prompts} onToggle={() => setOpen((o) => ({ ...o, prompts: !o.prompts }))} title="Prompts" aside={`${prompts.filter((p) => p.fav).length} starred`}>
            <ul className="ap-prompts">
              {[...prompts].sort((a, b) => Number(b.fav) - Number(a.fav)).slice(0, 6).map((p) => (
                <li key={p.id}>
                  <button type="button" className="ap-pr" onClick={() => pick(p)} title={p.prompt}>{p.name}</button>
                  <button type="button" className={`ag-star${p.fav ? " on" : ""}`} aria-label={p.fav ? "Remove from favorites" : "Add to favorites"} aria-pressed={p.fav} onClick={() => star(p.id)}><Icon p={I.star} /></button>
                </li>
              ))}
            </ul>
            <button type="button" className="ag-link" onClick={() => setManage(true)}>Manage prompts ›</button>
          </Sec>

          <Sec on={open.props} onToggle={() => setOpen((o) => ({ ...o, props: !o.props }))} title="Properties">
            <dl className="ap-props">
              <dt>Agent</dt><dd><span className="ap-tag"><i className="ap-dot">✦</i>Aedium Agent</span></dd>
              <dt>Knowledge</dt><dd><span className="ap-tag">Tracker</span><span className="ap-tag">Zoho Books{d.zohoIsSample ? " (sample)" : ""}</span>{depts.length > 0 && <span className="ap-tag">{mode === "all" ? "All docs" : `${MODE_LABEL[mode] ?? mode} docs`}</span>}</dd>
              <dt>Model</dt><dd><span className="ap-tag"><i className="ap-dot claude">✳</i>{model ? modelName(model) : "Claude"}</span></dd>
              <dt>Scope</dt><dd><span className="ap-tag">{d.studio ?? "All studios"}</span></dd>
              <dt>Changes</dt><dd><span className="ap-tag">Approve before apply</span></dd>
            </dl>
          </Sec>
        </aside>
      )}
    </div>
  );
}
