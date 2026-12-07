"use client";
// Ask tab: an AI copilot. An empty chat is a greeting with a large centred input (ChatGPT/Claude style)
// and suggestions; once a question is asked the input moves to the bottom of the conversation.
// Every answer shows its lookups; follow-ups carry the earlier turns.
import { useEffect, useRef, useState } from "react";
import type { Dash } from "@/lib/data";
import { greeting } from "@/lib/format";
import { kbSourceUrl } from "./actions";

const SUGGEST: { tag: string; q: string }[] = [
  { tag: "Overdue", q: "Which invoices are more than 90 days overdue?" },
  { tag: "Leakage", q: "Where is the leakage this month?" },
  { tag: "Contracts", q: "Which contracts expire this quarter?" },
  { tag: "Billing", q: "What is billable in the next 90 days?" },
  { tag: "Studios", q: "Which studio has the most left to bill?" },
  { tag: "Trend", q: "How much did we bill each month this year?" },
  { tag: "PO terms", q: "Which approved POs have an escalation clause, and at what rate?" },
  { tag: "Amendments", q: "What changed in the latest PO amendment?" },
];

type Source = { n: number; document_id: number; label: string; cited: string; file?: boolean };
type Turn = { id: number; q: string; a: string | null; trace: string[]; sources?: Source[]; error?: boolean; stopped?: boolean };
const MODE_LABEL: Record<string, string> = { legal: "Legal", finance: "Finance", project: "Project" };

// `starter` / `starterSource` are still passed by the dashboard; the copilot no longer shows a starter message.
export default function Ask({ d, studioPick, controls, question }: { d: Dash & { studio: string | null }; studioPick: React.ReactNode; starter?: string; starterSource?: "llm" | "rules"; controls?: React.ReactNode; question?: { q: string; n: number } | null }) {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const busy = turns.some((t) => t.a === null);
  const empty = turns.length === 0;
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Document departments this role may search (Legal / Finance / Project); empty = no document search.
  const [depts, setDepts] = useState<string[]>([]);
  const [mode, setMode] = useState("all");
  const [srcMsg, setSrcMsg] = useState<string | null>(null);
  useEffect(() => { fetch("/api/ask").then((r) => r.json()).then((j) => setDepts(Array.isArray(j.departments) ? j.departments : [])).catch(() => setDepts([])); }, []);
  const openSource = async (s: Source) => {
    setSrcMsg(null);
    const r = await kbSourceUrl(s.document_id);
    if (r.ok) window.open(r.url, "_blank", "noopener"); else setSrcMsg(r.message);
  };

  useEffect(() => { if (turns.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns]);
  useEffect(() => { const b = boxRef.current; if (b) { b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight, empty ? 220 : 160)}px`; } }, [q, empty]);

  async function ask(text: string) {
    const t = text.trim(); if (!t || busy) return;
    const id = Date.now();
    const history = turns.filter((x) => x.a && !x.error).slice(-4).map((x) => ({ q: x.q, a: x.a! }));
    setTurns((p) => [...p, { id, q: t, a: null, trace: [] }]); setQ("");
    const done = (patch: Partial<Turn>) => setTurns((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const ctrl = new AbortController(); abortRef.current = ctrl;
    try {
      const r = await fetch("/api/ask", { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ question: t, studio: d.studio, history, mode: mode === "all" ? null : mode }) });
      const j = await r.json();
      done({ a: j.answer ?? j.error ?? "No answer came back.", trace: j.trace ?? [], sources: Array.isArray(j.sources) ? j.sources : [], error: !j.answer });
    } catch {
      if (ctrl.signal.aborted) done({ a: "You stopped this answer.", error: true, stopped: true });
      else done({ a: "The request did not reach the server. Check your connection and try again.", error: true });
    } finally { if (abortRef.current === ctrl) abortRef.current = null; }
  }
  const stop = () => abortRef.current?.abort();

  // Back to the box once an answer lands, so a follow-up can be typed straight away.
  useEffect(() => { if (!busy && turns.length) boxRef.current?.focus(); }, [busy, turns.length]);

  // A question handed over from elsewhere (the Brief's ask bar, "Ask why"): ask it once per request.
  const askedN = useRef<number | null>(null);
  useEffect(() => {
    if (!question || askedN.current === question.n) return;
    askedN.current = question.n; void ask(question.q);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question]);

  const copy = async (t: Turn) => { try { await navigator.clipboard.writeText(t.a ?? ""); setCopied(t.id); setTimeout(() => setCopied(null), 1500); } catch { /* clipboard blocked */ } };

  const composer = (
    <form className={`cp-compose${empty ? " big" : ""}`} onSubmit={(e) => { e.preventDefault(); ask(q); }}>
      <textarea ref={boxRef} id="askInput" rows={empty ? 3 : 1} aria-label="Question" value={q} autoFocus={empty} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(q); } }}
        placeholder={empty ? "Ask anything about projects, invoices, studios, contracts or billing…" : "Ask a follow-up…"} />
      <div className="cp-tools">
        <div className="cp-opts">
          {depts.length > 0 && (
            <select id="askMode" className="cp-mode" aria-label="Documents to search" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="all">All documents</option>
              {depts.map((x) => <option key={x} value={x}>{MODE_LABEL[x] ?? x}</option>)}
            </select>
          )}
          {studioPick}
        </div>
        {busy
          ? <button type="button" className="cp-send stop" onClick={stop} aria-label="Stop answering" title="Stop"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg></button>
          : <button type="submit" className="cp-send" disabled={!q.trim()} aria-label="Send" title="Send (Enter)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg></button>}
      </div>
    </form>
  );

  return (
    <section className={`card cp${empty ? " is-empty" : ""}`}>
      <header className="cp-head">
        <div className="cp-id"><span className="cp-logo" aria-hidden>✦</span><div><b>Ask Aedium</b><small>Answers from the master tracker and Zoho Books{d.zohoIsSample ? " (sample)" : ""}</small></div></div>
        <div className="cp-headr">
          {!empty && <button className="cp-new" onClick={() => { setTurns([]); setOpen(null); }} disabled={busy}>New chat</button>}
          {controls}
        </div>
      </header>

      {empty ? (
        <div className="cp-start">
          <h1>{greeting()}. <em>What do you want to know?</em></h1>
          {composer}
          <div className="cp-sugg">
            {SUGGEST.map((s) => <button key={s.q} onClick={() => ask(s.q)}><small>{s.tag}</small>{s.q}</button>)}
          </div>
          <p className="cp-note">Read-only: the copilot looks data up but never changes it. Every answer shows the lookups behind it.</p>
        </div>
      ) : (
        <>
          <div className="cp-thread" aria-live="polite">
            {turns.map((t) => (
              <div key={t.id} className="cp-turn">
                <div className="cp-msg me"><div className="cp-text">{t.q}</div></div>
                <div className="cp-msg ai">
                  <span className="cp-av" aria-hidden>✦</span>
                  <div className="cp-body">
                    {t.a === null ? (
                      <div className="cp-text cp-wait"><span className="cp-dots" aria-hidden><i /><i /><i /></span>Reading the tracker and Zoho Books…</div>
                    ) : (
                      <>
                        <div className={`cp-text${t.stopped ? " stopped" : t.error ? " err" : ""}`}>{t.a}</div>
                        {!!t.sources?.length && (
                          <ol className="cp-src" aria-label="Cited documents">
                            {t.sources.map((s) => (
                              <li key={s.n}><button type="button" title={s.cited} onClick={() => openSource(s)}><b>{s.n}</b>{s.label}<em className="cp-srck">{s.file === false ? "PO record" : "Download PDF"}</em></button></li>
                            ))}
                          </ol>
                        )}
                        {srcMsg && !!t.sources?.length && <p className="cp-srcmsg">{srcMsg}</p>}
                        {!t.error && (
                          <div className="cp-foot">
                            <span>{t.trace.length ? `${t.trace.length} lookup${t.trace.length > 1 ? "s" : ""} in Supabase` : "No data lookup: check before relying on it"}</span>
                            {t.trace.length > 0 && <button className="cp-act" onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? "Hide sources" : "Sources"}</button>}
                            <button className="cp-act" onClick={() => copy(t)}>{copied === t.id ? "Copied" : "Copy"}</button>
                          </div>
                        )}
                        {open === t.id && <pre className="qtrace">{t.trace.join("\n")}</pre>}
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div ref={endRef} />
          </div>
          {composer}
          <p className="cp-note">Enter to send · Shift+Enter for a new line · answers can be wrong, check the sources</p>
        </>
      )}
    </section>
  );
}
