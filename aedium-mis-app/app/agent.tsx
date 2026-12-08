"use client";
// Aedium Agent: a panel docked on the right of every screen (Ctrl+K). Chat with the MIS data; every answer shows its
// reasoning (the lookups) and sources. Changes are never made directly: the agent proposes them as a "Ready to review"
// card and nothing is applied until the person clicks Approve (/api/agent/apply). Prompts can be saved and favourited.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dash } from "@/lib/data";
import { kbSourceUrl } from "./actions";

type Source = { n: number; document_id: number; label: string; cited: string; file?: boolean };
type Step = { tool: string; input: Record<string, unknown>; label: string; detail: string };
type Proposal = { summary: string; steps: Step[] };
type Review = { state: "open" | "applying" | "applied" | "failed" | "cancelled"; note?: string };
type Turn = { id: number; q: string; a: string | null; trace: string[]; sources?: Source[]; proposal?: Proposal | null; review?: Review; error?: boolean; stopped?: boolean };
type Prompt = { id: string; name: string; prompt: string; fav: boolean };

const STORE = "aedium-agent-prompts-v1";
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

// Invoice and project numbers stand out in answers, as ALICE does with activity ids.
const REF = /(INV-[A-Z0-9-]+|R-\d{4}-\d{3}(?:[-.]Add\d+)?)/g;
const withRefs = (t: string) => t.split(REF).map((p, i) => (i % 2 ? <b key={i} className="ag-ref">{p}</b> : p));

export default function Agent({ d, question, onClose, onApplied }: {
  d: Dash & { studio: string | null }; question?: { q: string; n: number } | null; onClose: () => void; onApplied: () => void;
}) {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [reason, setReason] = useState<Set<number>>(new Set());
  const [details, setDetails] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [lib, setLib] = useState(false);
  const [libTab, setLibTab] = useState<"all" | "fav">("all");
  const [libQ, setLibQ] = useState("");
  const [manage, setManage] = useState(false);
  const [edit, setEdit] = useState<{ id?: string; name: string; prompt: string } | null>(null);
  const [prompts, setPrompts] = useState<Prompt[]>(SEED);
  const [depts, setDepts] = useState<string[]>([]);
  const [mode, setMode] = useState("all");
  const [srcMsg, setSrcMsg] = useState<string | null>(null);
  const busy = turns.some((t) => t.a === null);
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { try { const s = localStorage.getItem(STORE); if (s) setPrompts(JSON.parse(s)); } catch { /* keep seed */ } }, []);
  const savePrompts = (p: Prompt[]) => { setPrompts(p); try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* storage full or blocked */ } };
  useEffect(() => { fetch("/api/ask").then((r) => r.json()).then((j) => setDepts(Array.isArray(j.departments) ? j.departments : [])).catch(() => setDepts([])); }, []);
  useEffect(() => { if (turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns]);
  useEffect(() => { const b = boxRef.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, 120)}px`; } }, [q]);
  useEffect(() => { if (!busy && turns.length) boxRef.current?.focus(); }, [busy, turns.length]);

  async function ask(text: string) {
    const t = text.trim(); if (!t || busy) return;
    const id = Date.now();
    const history = turns.filter((x) => x.a && !x.error).slice(-4).map((x) => ({ q: x.q, a: x.a! }));
    setTurns((p) => [...p, { id, q: t, a: null, trace: [] }]); setQ(""); setLib(false);
    const done = (patch: Partial<Turn>) => setTurns((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const ctrl = new AbortController(); abortRef.current = ctrl;
    try {
      const r = await fetch("/api/ask", { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ question: t, studio: d.studio, history, mode: mode === "all" ? null : mode }) });
      const j = await r.json();
      const proposal: Proposal | null = j.proposal?.steps?.length ? j.proposal : null;
      done({ a: j.answer || (proposal ? "" : j.error ?? "No answer came back."), trace: j.trace ?? [], sources: Array.isArray(j.sources) ? j.sources : [], proposal, review: proposal ? { state: "open" } : undefined, error: !j.answer && !proposal });
    } catch {
      if (ctrl.signal.aborted) done({ a: "You stopped this answer.", error: true, stopped: true });
      else done({ a: "The request did not reach the server. Check your connection and try again.", error: true });
    } finally { if (abortRef.current === ctrl) abortRef.current = null; }
  }

  // A question handed over from elsewhere (the Brief's "Ask why"): ask it once per request.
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
  const openSource = async (s: Source) => { setSrcMsg(null); const r = await kbSourceUrl(s.document_id); if (r.ok) window.open(r.url, "_blank", "noopener"); else setSrcMsg(r.message); };

  const shown = useMemo(() => {
    const n = libQ.trim().toLowerCase();
    return prompts.filter((p) => (libTab === "all" || p.fav) && (!n || `${p.name} ${p.prompt}`.toLowerCase().includes(n)));
  }, [prompts, libTab, libQ]);
  const pick = (p: Prompt) => { setQ(p.prompt); setLib(false); setTimeout(() => boxRef.current?.focus(), 0); };
  const saveEdit = () => {
    if (!edit || !edit.name.trim() || !edit.prompt.trim()) return;
    const next = edit.id ? prompts.map((p) => (p.id === edit.id ? { ...p, name: edit.name.trim(), prompt: edit.prompt.trim() } : p))
      : [{ id: `p${Date.now()}`, name: edit.name.trim(), prompt: edit.prompt.trim(), fav: false }, ...prompts];
    savePrompts(next); setEdit(null);
  };
  const star = (id: string) => savePrompts(prompts.map((p) => (p.id === id ? { ...p, fav: !p.fav } : p)));

  // Steps grouped by action, as one box per kind of change.
  const groups = (steps: Step[]) => {
    const g: { label: string; details: string[] }[] = [];
    for (const s of steps) { const last = g[g.length - 1]; if (last && last.label === s.label) last.details.push(s.detail); else g.push({ label: s.label, details: [s.detail] }); }
    return g;
  };

  const Icon = ({ p }: { p: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={p} /></svg>;
  const I = {
    copy: "M9 9h10v10H9zM5 15V5h10", save: "M7 4h10v16l-5-4-5 4z", close: "M6 6l12 12M18 6 6 18", more: "M5 12h.01M12 12h.01M19 12h.01",
    send: "M12 19V5M5.5 11.5 12 5l6.5 6.5", check: "M5 12.5l4.5 4.5L19 7", star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
    search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4", chev: "M9 6l6 6-6 6",
  };

  return (
    <section className="ag" aria-label="Aedium Agent">
      <header className="ag-head">
        <span className="ag-mark" aria-hidden>✦</span>
        <h2>Aedium Agent</h2>
        <div className="ag-hbtns">
          <div className="ag-menu-wrap">
            <button type="button" className="ag-ib" aria-label="More options" aria-expanded={menu} onClick={() => setMenu((v) => !v)}><Icon p={I.more} /></button>
            {menu && (
              <div className="ag-menu" role="menu" onMouseLeave={() => setMenu(false)}>
                <button role="menuitem" disabled={busy || !turns.length} onClick={() => { setTurns([]); setMenu(false); }}>New chat</button>
                <button role="menuitem" onClick={() => { setManage(true); setMenu(false); }}>Manage prompts</button>
              </div>
            )}
          </div>
          <button type="button" className="ag-ib" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon p={I.close} /></button>
        </div>
      </header>

      <div className="ag-thread" aria-live="polite">
        <div className="ag-ai ag-hello">
          <p>Hi! I&apos;m here to help you understand and manage the order book, billing and collections. I look things up in the tracker and Zoho Books{d.zohoIsSample ? " (sample data)" : ""}, and I can propose changes, like marking a stage complete or approving a queue item, for you to review. What would you like to do?</p>
          {!turns.length && (
            <>
              <div className="ag-can"><b>The agent can help</b><ul>{CAN.map((c) => <li key={c}><Icon p={I.check} />{c}</li>)}</ul></div>
              <div className="ag-starts">
                {[...prompts].sort((a, b) => Number(b.fav) - Number(a.fav)).slice(0, 4).map((p) => (
                  <button key={p.id} type="button" onClick={() => ask(p.prompt)}><span>{p.name}</span><small>{p.prompt}</small></button>
                ))}
              </div>
            </>
          )}
        </div>

        {turns.map((t) => (
          <div key={t.id} className="ag-turn">
            <div className="ag-me">
              <div className="ag-bubble">{t.q}</div>
              <div className="ag-tools">
                <button type="button" className="ag-ib sm" title={copied === `q${t.id}` ? "Copied" : "Copy"} aria-label="Copy question" onClick={() => copy(`q${t.id}`, t.q)}><Icon p={copied === `q${t.id}` ? I.check : I.copy} /></button>
                <button type="button" className="ag-ib sm" title="Save prompt" aria-label="Save as prompt" onClick={() => setEdit({ name: "", prompt: t.q })}><Icon p={I.save} /></button>
              </div>
            </div>

            <div className="ag-ai">
              {t.a === null ? (
                <p className="ag-wait"><span className="ag-dots" aria-hidden><i /><i /><i /></span>Working through the tracker and Zoho Books…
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
                      {t.sources.map((s) => <li key={s.n}><button type="button" title={s.cited} onClick={() => openSource(s)}><b>{s.n}</b>{s.label}</button></li>)}
                    </ol>
                  )}
                  {srcMsg && !!t.sources?.length && <p className="ag-note failed">{srcMsg}</p>}
                  {!t.error && t.a && (
                    <div className="ag-tools left">
                      <button type="button" className="ag-ib sm" title={copied === `a${t.id}` ? "Copied" : "Copy answer"} aria-label="Copy answer" onClick={() => copy(`a${t.id}`, t.a ?? "")}><Icon p={copied === `a${t.id}` ? I.check : I.copy} /></button>
                      <span className="ag-meta">{t.trace.length ? `${t.trace.length} lookup${t.trace.length > 1 ? "s" : ""}` : "No data lookup: check before relying on it"}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="ag-bottom">
        {lib && (
          <div className="ag-lib" role="dialog" aria-label="Saved prompts">
            <label className="ag-lib-search"><Icon p={I.search} /><input autoFocus placeholder="Search prompts" value={libQ} onChange={(e) => setLibQ(e.target.value)} /></label>
            <div className="ag-seg" role="group" aria-label="Prompt list">
              <button type="button" aria-pressed={libTab === "all"} onClick={() => setLibTab("all")}>All prompts</button>
              <button type="button" aria-pressed={libTab === "fav"} onClick={() => setLibTab("fav")}>Favorites</button>
            </div>
            <ul>
              {shown.map((p) => (
                <li key={p.id}>
                  <button type="button" className="ag-lib-item" onClick={() => pick(p)}><b>{p.name}</b><small>{p.prompt}</small></button>
                  <button type="button" className={`ag-star${p.fav ? " on" : ""}`} aria-label={p.fav ? "Remove from favorites" : "Add to favorites"} aria-pressed={p.fav} onClick={() => star(p.id)}><Icon p={I.star} /></button>
                </li>
              ))}
              {!shown.length && <li className="ag-empty">{libTab === "fav" ? "No favorites yet. Star a prompt to add it." : "No prompts match."}</li>}
            </ul>
            <div className="ag-lib-f"><span>Pick a prompt to add it to the chat box</span><button type="button" className="ag-link" onClick={() => { setManage(true); setLib(false); }}>Manage prompts</button></div>
          </div>
        )}
        <form className="ag-compose" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
          <textarea ref={boxRef} id="askInput" rows={1} aria-label="Message Aedium Agent" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(q); } }}
            placeholder="Ask anything or request a change…" />
          <div className="ag-bar">
            <button type="button" className={`ag-spark${lib ? " on" : ""}`} aria-label="Saved prompts" aria-expanded={lib} title="Saved prompts" onClick={() => setLib((v) => !v)}>✦ Prompts</button>
            {depts.length > 0 && (
              <select className="ag-mode" aria-label="Documents to search" title="Documents to search" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="all">All docs</option>
                {depts.map((x) => <option key={x} value={x}>{MODE_LABEL[x] ?? x}</option>)}
              </select>
            )}
            {busy
              ? <button type="button" className="ag-send stop" onClick={() => abortRef.current?.abort()} aria-label="Stop answering" title="Stop"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg></button>
              : <button type="submit" className="ag-send" disabled={!q.trim()} aria-label="Send" title="Send (Enter)"><Icon p={I.send} /></button>}
          </div>
        </form>
        <p className="ag-disc">AI can make mistakes. Changes apply only after you approve.</p>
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
  );
}
