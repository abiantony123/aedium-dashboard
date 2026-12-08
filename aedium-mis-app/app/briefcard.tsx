"use client";
// The daily brief, laid out per the "Aedium Brief" design system: a time-aware header with provenance, an
// action-first KPI strip, and one findings card in priority order (each row with a
// reason for its confidence, a source and a proposed next step).
// Every figure comes from the same dashboard data and rules as before; nothing is invented. Linked figures open
// their evidence (the invoices, stages or contracts behind them) with a link to the screen where they can be acted on.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { inr, niceDate, greeting, timeOf, MONTHS } from "@/lib/format";
import type { Dash, ClientNode, Trend } from "@/lib/data";
import type { BriefSection } from "@/lib/brief-scope";
import type { Handled, HandledState } from "@/lib/brief-handled";
import { saveBriefHandled } from "./actions";
import { BilledChart, AgeingChart, OwesBars, StudioBars } from "./briefcharts";

type D = Dash & { clients: ClientNode[]; studio: string | null; project: string | null; client?: string | null; trend?: Trend };
type Ev = { title: string; sub?: string; rows: { k: string; d?: string; v: string }[]; more?: number; href: string; link: string };
type Level = "High" | "Medium" | "Low";
type Pri = "urgent" | "watch" | "fyi";
type DraftAgent = "collections" | "invoice_trigger" | "contract_watch";
export type FyiItem = { id: string; fact: string; label: string; href: string };
// Counts as handled: snoozed, marked not useful, or approved. An opened draft still needs the person.
const DONE: HandledState[] = ["snoozed", "dismissed", "approved"];
const prevYm = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const count = (n: number, w: string, cap = false) => { const s = n <= 10 ? words[n] : String(n); return `${cap ? s[0].toUpperCase() + s.slice(1) : s} ${w}${n === 1 ? "" : "s"}`; };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const longDate = (iso: string) => { const [y, m, dd] = iso.split("-").map(Number); return `${DAYS[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]} ${dd} ${MONTHS[m - 1]} ${y}`; };
const istDay = (t: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(t));
const daysAgo = (today: string, t: string) => Math.round((Date.parse(today) - Date.parse(istDay(t))) / 86400000);
const ago = (n: number) => (n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`);
// First name from the sign-in email (abi.antony@… → Abi); left out when it does not look like a name.
const firstName = (email: string) => { const p = email.split("@")[0].split(/[._+-]/)[0]; return /^[a-z]{2,}$/i.test(p) ? p[0].toUpperCase() + p.slice(1).toLowerCase() : null; };

// One linked figure; click or Enter opens its evidence. Esc, a click elsewhere, scrolling or resizing closes it.
// The pop-up is portalled to <body> and placed with fixed coordinates: inside the glass cards (backdrop-filter)
// it would be clipped by the next card and positioned against the card instead of the viewport.
function Fig({ children, ev }: { children: ReactNode; ev: Ev }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const open = pos !== null;
  const place = () => {
    const b = btn.current; if (!b) return;
    const r = b.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
    if (vw <= 720) { setPos({ left: 16, right: 16, bottom: 16 }); return; }   // phone: bottom sheet
    const w = Math.min(360, vw - 32);
    const left = Math.max(16, Math.min(r.left, vw - w - 16));
    const below = vh - r.bottom, above = r.top;
    setPos(below >= 320 || below >= above
      ? { left, width: w, top: r.bottom + 8, maxHeight: below - 24 }
      : { left, width: w, bottom: vh - r.top + 8, maxHeight: above - 24 });
  };
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { const t = e.target as Node; if (!btn.current?.contains(t) && !pop.current?.contains(t)) setPos(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setPos(null); btn.current?.focus(); } };
    // Follow the link while the page scrolls; close once it has left the screen.
    const follow = (e: Event) => {
      if (pop.current?.contains(e.target as Node)) return;
      const r = btn.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > innerHeight) setPos(null); else place();
    };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    addEventListener("scroll", follow, true); addEventListener("resize", follow);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); removeEventListener("scroll", follow, true); removeEventListener("resize", follow); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" className="ab-link" aria-expanded={open} aria-haspopup="dialog" onClick={() => (open ? setPos(null) : place())}>{children}</button>
      {open && createPortal(
        <div ref={pop} className="bx-pop ab-pop" role="dialog" aria-label={ev.title} style={pos}>
          <b className="bx-pt">{ev.title}</b>
          {ev.sub && <small className="bx-ps">{ev.sub}</small>}
          {ev.rows.length ? (
            <span className="bx-rows">
              {ev.rows.map((r, i) => <span key={i} className="bx-row"><span><b>{r.k}</b>{r.d && <small>{r.d}</small>}</span><span className="num">{r.v}</span></span>)}
            </span>
          ) : null}
          {ev.more ? <small className="bx-ps">+ {ev.more} more</small> : null}
          <a className="bx-plink" href={ev.href} onClick={() => setPos(null)}>{ev.link} →</a>
        </div>, document.body)}
    </>
  );
}

// Confidence is neutral (never red/amber/green) and always says why.
function Conf({ level, why }: { level: Level; why: string }) {
  const on = level === "High" ? 3 : level === "Medium" ? 2 : 1;
  return (
    <span className="ab-conf">
      <span className="bars" aria-hidden>{[0, 1, 2].map((i) => <i key={i} className={i < on ? "on" : ""} />)}</span>
      <span><b>{level} confidence</b> · {why}</span>
    </span>
  );
}

type Finding = {
  id: string; pri: Pri; area: string; impact: number; conf: Level; why: string;
  say: ReactNode; context?: ReactNode; src: string;
  primary?: { label: string; agent: DraftAgent; ref: string };
  secondary?: { label: string; href: string };
};

export default function BriefScreen({ d, loading, sections, email, rangePicker, onDraft, initialHandled, approvedRefs, fyi, cashHref, onAsk, children }: {
  d: D; loading: boolean; sections: BriefSection[]; email: string; itemCount: number;
  rangePicker: ReactNode; onDraft: (agent: DraftAgent, ref: string) => void; children?: ReactNode;
  initialHandled: Handled; approvedRefs: string[]; fyi: FyiItem[]; zohoHref?: string;
  cashHref?: string; onAsk?: (q?: string) => void;
}) {
  const k = d.kpi;
  const custom = d.period.custom;
  const mon = (ym: string) => MONTHS[Number(ym.split("-")[1]) - 1];
  const month = custom ? "this period" : mon(d.reportMonth);
  const prevMonth = custom ? "the previous period" : mon(d.prevMonth);
  const closed = !custom && d.reportMonth < d.today.slice(0, 7);
  const sample = d.zohoIsSample;
  const synced = d.lastRun?.finished_at ?? null;
  const syncAge = synced ? daysAgo(d.today, synced) : null;

  // ---- Cash ----
  const openSorted = [...d.open].sort((a, b) => b.balance - a.balance);
  const lateCount = d.open.filter((i) => (i.days_overdue ?? 0) > 0).length;
  const invRow = (i: Dash["open"][number]) => ({ k: i.invoice_number, d: `${i.project_name ?? i.customer_name ?? "—"} · ${i.days_overdue ? `${i.days_overdue} days late` : `due ${niceDate(i.due_date)}`}`, v: inr(i.balance) });
  const evOpen: Ev = { title: `${plural(k.openCount, "open invoice")} · ${inr(k.outstanding)}`, sub: `${inr(k.late)} past due · 30-day terms · Zoho Books${sample ? " sample data" : ""}`, rows: openSorted.slice(0, 5).map(invRow), more: Math.max(0, openSorted.length - 5), href: "#cash/receivables", link: "Open receivables" };
  const old = [...d.old].sort((a, b) => b.balance - a.balance);
  const oldTotal = old.reduce((a, i) => a + i.balance, 0);
  const evOld: Ev = { title: `${plural(old.length, "invoice")} over 90 days`, sub: `${inr(oldTotal)} · ${k.late ? Math.round((oldTotal / k.late) * 100) : 0}% of what is late`, rows: old.slice(0, 5).map(invRow), more: Math.max(0, old.length - 5), href: "#cash/receivables", link: "Chase in receivables" };
  const top = old[0] ?? openSorted.find((i) => (i.days_overdue ?? 0) > 0);
  const evTop: Ev | null = top ? { title: `${top.invoice_number} · ${inr(top.balance)}`, sub: `${top.customer_name ?? ""}${top.project_name ? ` · ${top.project_name}` : ""}`, rows: [{ k: "Issued", v: niceDate(top.date) }, { k: "Due", v: niceDate(top.due_date) }, { k: "Overdue", v: `${top.days_overdue} days` }, ...(top.studio ? [{ k: "Studio", v: top.studio }] : [])], href: "#cash/receivables", link: "Open the invoice" } : null;
  const share = top && k.late ? top.balance / k.late : 0;
  const shareWords = share >= 0.95 ? "almost all of" : share >= 0.6 ? "two-thirds of" : share >= 0.45 ? "half of" : share >= 0.3 ? "a third of" : null;

  // ---- Billing ----
  const change = k.billedPrevMonth ? Math.round(((k.billedMonth - k.billedPrevMonth) / k.billedPrevMonth) * 100) : null;
  const it = d.queues.invoice_trigger;
  const itSorted = [...it].sort((a, b) => (Number(b.fee) || 0) - (Number(a.fee) || 0));
  const itValue = it.reduce((a, s) => a + (Number(s.fee) || 0), 0);
  const evStages: Ev = { title: `${plural(it.length, "completed stage")} without an invoice`, sub: `${inr(itValue)} · marked complete or client-approved, not yet invoiced`, rows: itSorted.slice(0, 5).map((s) => ({ k: s.label, d: `${s.studio ?? "—"} · ${(s.stage ?? "").slice(0, 48)}`, v: inr(s.fee) })), more: Math.max(0, it.length - 5), href: "#cash/approvals", link: "Open approvals" };

  // ---- Contracts ----
  const cw = d.queues.contract_watch;
  const lapsed = cw.filter((l) => l.days < 0), ending = cw.filter((l) => l.days >= 0);
  const lapsedYtb = lapsed.reduce((a, l) => a + (l.yet_to_bill_amount ?? 0), 0);
  const cwRow = (l: (typeof cw)[number]) => ({ k: l.client_name ?? l.project_number, d: `${l.studio ?? "—"} · ${l.days < 0 ? `lapsed ${-l.days} days ago` : l.days === 0 ? "ends today" : `ends in ${l.days} days`}`, v: inr(l.yet_to_bill_amount) });
  const evLapsed: Ev = { title: `${plural(lapsed.length, "lapsed contract")} with fee unbilled`, sub: `${inr(lapsedYtb)} still to bill · lapsed in the last 6 months`, rows: lapsed.slice(0, 5).map(cwRow), more: Math.max(0, lapsed.length - 5), href: "#agents", link: "Open contract watch" };
  const evEnding: Ev = { title: `${plural(ending.length, "contract")} ending within 60 days`, sub: `${inr(ending.reduce((a, l) => a + (l.yet_to_bill_amount ?? 0), 0))} still to bill`, rows: ending.slice(0, 5).map(cwRow), more: Math.max(0, ending.length - 5), href: "#agents", link: "Open contract watch" };
  const topCw = [...(lapsed.length ? lapsed : ending)].sort((a, b) => (b.yet_to_bill_amount ?? 0) - (a.yet_to_bill_amount ?? 0))[0];

  // ---- Findings, by priority then impact ----
  const cashConf: [Level, string] = sample ? ["Low", "Zoho Books is sample data, not the live ledger"]
    : syncAge != null && syncAge > 1 ? ["Low", `Zoho Books last synced ${ago(syncAge)}; payments since then are missing`]
    : ["High", `Zoho Books synced ${syncAge == null ? "recently" : ago(syncAge)}`];
  const billConf: [Level, string] = d.mismatches > 50 ? ["Medium", `${d.mismatches} tracker lines disagree with their billed stages`] : ["High", "based on stages marked complete in the tracker"];
  const fs: Finding[] = [];
  if (sections.includes("cash") && k.late > 0 && top) fs.push({
    id: "cash", pri: "urgent", area: "Cash", impact: k.late, conf: cashConf[0], why: cashConf[1],
    say: old.length > 1
      ? <><Fig ev={evTop!}>{top.invoice_number}</Fig> alone is <b>{inr(top.balance)}</b>{shareWords ? <>, {shareWords} everything overdue</> : null}. With the other {count(old.length - 1, "invoice")} over 90 days it makes <Fig ev={evOld}>{inr(oldTotal)}</Fig>.</>
      : old.length === 1
        ? <><Fig ev={evTop!}>{top.invoice_number}</Fig> is <b>{inr(top.balance)}</b> and more than 90 days overdue{shareWords ? <>: {shareWords} everything late</> : null}. Clearing it fixes most of the cash picture.</>
        : <><Fig ev={evOpen}>{plural(lateCount, "invoice")}</Fig> {lateCount === 1 ? "is" : "are"} past due, <b>{inr(k.late)}</b> in all. The largest is <Fig ev={evTop!}>{top.invoice_number}</Fig> at {inr(top.balance)}.</>,
    context: <><b>{top.customer_name ?? top.invoice_number}</b>{top.project_name ? ` · ${top.project_name}` : ""} · {plural(top.days_overdue ?? 0, "day")} overdue</>,
    src: `Source: ${plural(k.openCount, "open invoice")} · Zoho Books${sample ? " (sample data)" : ""}`,
    primary: { label: "Draft chase email", agent: "collections", ref: top.invoice_number },
    secondary: { label: old.length > 1 ? `Open ${plural(old.length, "invoice")}` : "Open receivables", href: "#cash/receivables" },
  });
  if (sections.includes("billing") && it.length > 0) fs.push({
    id: "billing", pri: "watch", area: "Billing", impact: itValue, conf: billConf[0], why: billConf[1],
    say: <><Fig ev={evStages}>{plural(it.length, "stage")}</Fig> {it.length === 1 ? "is" : "are"} complete but not invoiced, worth <b>{inr(itValue)}</b>. {change != null && change > 0 ? <>Raising {it.length === 1 ? "it" : "them"} now keeps billing moving after {month}&apos;s {change}% rise.</> : <>Raising {it.length === 1 ? "it" : "them"} now brings the cash forward.</>}</>,
    context: itSorted[0] ? <>Largest: <b>{itSorted[0].label}</b> ({itSorted[0].studio ?? "—"}){itSorted[0].stage ? ` · ${itSorted[0].stage.slice(0, 48)}` : ""} · {inr(itSorted[0].fee)}</> : undefined,
    src: "Source: project tracker · billing stages",
    primary: itSorted[0] ? { label: it.length > 1 ? "Draft request for the largest" : "Draft invoice request", agent: "invoice_trigger", ref: String(itSorted[0].id) } : undefined,
    secondary: { label: `Review ${plural(it.length, "stage")}`, href: "#cash/approvals" },
  });
  if (sections.includes("contracts") && cw.length > 0) fs.push({
    id: "contracts", pri: lapsed.length ? "watch" : "fyi", area: "Contracts", impact: lapsedYtb, conf: "High", why: "end dates from the tracker, checked against billing",
    say: lapsed.length
      ? <><Fig ev={evLapsed}>{plural(lapsed.length, "contract")}</Fig> {lapsed.length === 1 ? "has" : "have"} ended with <b>{inr(lapsedYtb)}</b> still unbilled. Extending {lapsed.length === 1 ? "it" : "them"} keeps the escalation clauses in force.{ending.length ? <> {count(ending.length, "more", true)} end{ending.length === 1 ? "s" : ""} within 60 days.</> : null}</>
      : <><Fig ev={evEnding}>{plural(ending.length, "contract")}</Fig> end{ending.length === 1 ? "s" : ""} within 60 days with fee still to bill.</>,
    context: topCw ? <>Largest: <b>{topCw.client_name ?? topCw.project_number}</b> ({topCw.studio ?? "—"}) · {topCw.days < 0 ? `lapsed ${plural(-topCw.days, "day")} ago` : topCw.days === 0 ? "ends today" : `ends in ${plural(topCw.days, "day")}`} · {inr(topCw.yet_to_bill_amount)} to bill</> : undefined,
    src: "Source: project tracker · contract end dates",
    primary: topCw ? { label: lapsed.length > 1 ? "Draft extension for the largest" : "Draft extension request", agent: "contract_watch", ref: String(topCw.row_no) } : undefined,
    secondary: { label: `See ${plural(cw.length, "contract")}`, href: "#agents" },
  });
  const rank = { urgent: 0, watch: 1, fyi: 2 };
  fs.sort((a, b) => rank[a.pri] - rank[b.pri] || b.impact - a.impact);

  // Snooze / Not useful / draft opened / approved: saved per person for today, so it follows them across devices.
  const [handled, setHandled] = useState<Handled>(initialHandled);
  const mark = (id: string, v: HandledState | null) => {
    setHandled((h) => { const n = { ...h }; if (v) n[id] = v; else delete n[id]; return n; });
    void saveBriefHandled({ day: d.today, id, state: v });
  };
  // A draft approved in the draft dialog marks its finding approved.
  useEffect(() => {
    for (const f of fs) if (f.primary && approvedRefs.includes(`${f.primary.agent}:${f.primary.ref}`) && handled[f.id] !== "approved") mark(f.id, "approved");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvedRefs]);
  const needYou = fs.filter((f) => f.pri !== "fyi");
  const isDone = (id: string) => DONE.includes(handled[id]);
  const open = needYou.filter((f) => !isDone(f.id)).length;
  const done = fs.filter((f) => isDone(f.id)).length;
  const waiting = fs.filter((f) => handled[f.id] === "drafted").length;
  const [fyiOpen, setFyiOpen] = useState(false);
  const fyiRef = useRef<HTMLDivElement>(null);

  // ---- Header ----
  const name = firstName(email);
  const scope = [d.studio, d.client, d.project].filter(Boolean).join(" · ");
  const trackerAge = syncAge;

  // ---- Freshness: the newest billing month against the last month that has closed ----
  const lastClosed = prevYm(d.today.slice(0, 7));
  const stale = !custom && d.reportMonth < lastClosed;

  // ---- Start here: the one line to read if nothing else ----
  const lead = fs.find((f) => !isDone(f.id));
  const startHere = !lead ? null
    : lead.id === "cash" ? (old.length && k.late ? <>Start with <em>collections:</em> {Math.round((oldTotal / k.late) * 100)}% of what is overdue is more than 90 days late.</> : <>Start with <em>collections:</em> {inr(k.late)} is past due.</>)
    : lead.id === "billing" ? <>Start with <em>invoicing:</em> {plural(it.length, "completed stage")} worth {inr(itValue)} still {it.length === 1 ? "needs" : "need"} an invoice.</>
    : lapsed.length ? <>Start with <em>contracts:</em> {plural(lapsed.length, "contract")} ended with {inr(lapsedYtb)} still to bill.</>
    : <>Start with <em>contracts:</em> {plural(ending.length, "contract")} end within 60 days with fee still to bill.</>;

  // ---- Figures for the cards ----
  const per = custom ? d.period.label : stale ? "Latest data" : `${mon(d.reportMonth)}${closed ? ", latest closed month" : ", month to date"}`;
  const allLate = k.openCount > 0 && lateCount >= k.openCount;
  const lastReceipt = d.since.last.receipt;
  const showCash = sections.includes("cash"), showBill = sections.includes("billing");
  const periodTitle = custom ? d.period.label : `${mon(d.reportMonth)} ${d.reportMonth.slice(0, 4)}`;
  const areaDot: Record<string, string> = { Cash: "var(--bx-red)", Contracts: "var(--bx-amber)", Billing: "var(--bx-bar)" };
  const priLabel = (p: Pri) => (p === "urgent" ? "Urgent" : p === "watch" ? "Watch" : "FYI");
  const snoozed = fs.filter((f) => handled[f.id] === "snoozed" || handled[f.id] === "dismissed").length;

  return (
    <div className={`ab-screen bx swap${loading ? " loading" : ""}`}>
      {/* Sticky bar: where you are, the period, and the two ways out (Cash, Ask). */}
      <div className="bx-bar">
        <div className="bx-crumb">Brief <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg> <b>{periodTitle}</b></div>
        <div className="bx-bar-r">
          {rangePicker}
          {cashHref && <a className="bx-btn" href={cashHref}>Open Cash</a>}
          {onAsk && <button type="button" className="bx-btn dark" onClick={() => onAsk()}><span aria-hidden>✦</span> Ask Aedium</button>}
        </div>
      </div>

      <header className="bx-head">
        <div className="ab-label">{longDate(d.today)}{scope ? ` · ${scope}` : ""}</div>
        <h1 className="ab-greet">{greeting()}{name ? `, ${name}` : ""}. <span>{open ? `${count(open, "thing", true)} need${open === 1 ? "s" : ""} you today.` : "Nothing needs you today."}</span></h1>
        <div className="ab-prov">
          {synced && trackerAge === 0 && <span>Prepared {timeOf(synced)}</span>}
          <span className="ab-fresh"><i className={`ab-dot${sample || (syncAge ?? 0) > 1 ? " stale" : ""}`} />{sample ? "Zoho Books: sample data" : `Zoho Books synced ${syncAge == null ? "—" : ago(syncAge)}`}</span>
          <span className="ab-fresh"><i className={`ab-dot${(trackerAge ?? 0) > 1 ? " stale" : ""}`} />Project tracker {trackerAge == null || !synced ? "not imported" : `imported ${niceDate(synced)} · ${ago(trackerAge)}`}</span>
          <span>Portfolio <b>{inr(k.contract)}</b> · <b>{inr(k.yetToBill)}</b> still to bill</span>
        </div>
      </header>

      {needYou.length > 0 && (
        <div className="bx-card bx-banner">
          <span className="bx-mk" aria-hidden>A</span>
          <p><b>{plural(needYou.length, "recommended action")}</b>{startHere ? <> · {startHere}</> : " · all handled for today"}</p>
          <div className="bx-prog">{done} of {fs.length} handled{waiting ? ` · ${plural(waiting, "draft")} waiting` : ""}<span className="bx-track"><i style={{ width: `${fs.length ? (done / fs.length) * 100 : 0}%` }} /></span></div>
        </div>
      )}

      <div className="bx-grid">
        {showBill && (
          <section className={`bx-card bx-pad ${showCash ? "c5" : "c6"}`}>
            <div className="bx-ch">
              <div className="bx-ttl">
                <div className="bx-big num">{inr(k.billedMonth)}{change != null && <small className={change >= 0 ? "up" : "dn"}>{change >= 0 ? "↑" : "↓"} {Math.abs(change)}%</small>}</div>
                <div className="bx-lbl">Billed in {custom ? "this period" : mon(d.reportMonth)}{change != null ? ` · vs ${prevMonth.slice(0, 3)}` : ""}</div>
              </div>
              <span className="bx-sel">12 months</span>
            </div>
            {d.trend ? <BilledChart trend={d.trend} studio={d.studio} month={d.reportMonth} /> : null}
            <div className="bx-foot">
              <span><i className="bx-dot" style={{ background: "var(--bx-bar)" }} />Billed</span>
              <span><i className="bx-dot" style={{ background: "var(--bx-stone)" }} />12-month trend</span>
              <span className="sp" />
              <span>{k.collectedMonth > 0 && !sample ? `Collected ${inr(k.collectedMonth)} · ${per}` : sample ? "Collections: sample data" : `No receipts${lastReceipt ? ` · last ${niceDate(lastReceipt)}` : ""}`}</span>
            </div>
          </section>
        )}

        {showCash && (
          <section className={`bx-card bx-pad ${showBill ? "c7" : "c12"}`}>
            <div className="bx-ch">
              <div className="bx-ttl"><h3>Receivables ageing</h3>
                <div className="bx-sub"><Fig ev={evOpen}>{inr(k.outstanding)}</Fig> outstanding · {k.late > 0 ? (allLate ? `all ${plural(k.openCount, "open invoice")} past due` : `${lateCount} of ${plural(k.openCount, "open invoice")} past due`) : "none late"}</div></div>
              <a className="bx-sel" href="#cash/receivables">Receivables →</a>
            </div>
            <AgeingChart open={d.open} />
            <div className="bx-foot">
              <span><i className="bx-dot" style={{ background: "var(--bx-bar)" }} />Outstanding</span>
              <span><i className="bx-dot" style={{ background: "var(--bx-rust)" }} />Needs attention</span>
              <span className="sp" /><span>Source: Zoho Books{sample ? " (sample)" : ""}</span>
            </div>
          </section>
        )}

        {showBill && (
          <section className={`bx-card bx-pad ${showCash ? "c5" : "c6"}`}>
            <div className="bx-ch">
              <div className="bx-ttl"><div className="bx-big num">{inr(k.yetToBill)}</div><div className="bx-lbl">Still to bill, of {inr(k.contract)} signed</div></div>
              <span className="bx-sel">By studio</span>
            </div>
            <StudioBars studios={d.studios} />
            {it.length > 0 && <div className="bx-note">Ready to invoice now: <Fig ev={evStages}>{inr(itValue)}</Fig> across {plural(it.length, "completed stage")}</div>}
            <div className="bx-foot"><span>Still to bill by studio · {plural(d.kpi.activeLines ?? 0, "active line")}</span></div>
          </section>
        )}

        <section className={`bx-card bx-pad ${showBill ? "c7" : "c12"}`}>
          {showCash && <>
            <div className="bx-ch">
              <div className="bx-ttl"><h3>Who owes most</h3><div className="bx-sub">Overdue balance by client, with the oldest invoice</div></div>
            </div>
            <OwesBars open={d.open} />
          </>}
          {children && <div className={`bx-since${showCash ? "" : " solo"}`}>{children}</div>}
        </section>

        {/* Needs you: one table, rows in priority order, each with its value, confidence and next step. */}
        <section className="bx-card bx-pad c12 bx-needs" aria-labelledby="ab-findings-h">
          <div className="bx-ch">
            <div className="bx-ttl"><h3 id="ab-findings-h">{fs.length ? "Needs you" : "Findings"}</h3>
              <div className="bx-sub">{fs.length ? `${plural(fs.length, "finding")} · sorted by priority, then value` : "Nothing is overdue, waiting for an invoice or past its contract end."}</div></div>
            {snoozed > 0 && <span className="bx-sel">Snoozed or dismissed ({snoozed})</span>}
            {onAsk && fs.length > 0 && <button type="button" className="bx-btn dark" onClick={() => onAsk("Walk me through today's brief: what needs me first, and why?")}><span aria-hidden>✦</span> Work through with Ask</button>}
          </div>
          {!sections.length && <p className="bx-empty">Your role&apos;s brief has no billing or cash figures. Studio and people views are under Studios.</p>}
          {fs.length > 0 && (
            <div className="bx-tbl" role="table" aria-label="Findings by priority">
              <div className="bx-tr bx-th" role="row">
                <span role="columnheader">Priority</span><span role="columnheader">Finding</span><span role="columnheader">Area</span>
                <span role="columnheader">Value</span><span role="columnheader">Confidence</span><span role="columnheader" className="r">Action</span>
              </div>
              {fs.map((f) => {
                const h = handled[f.id];
                const pri = <span role="cell"><span className={`bx-pri ${f.pri}`}>{priLabel(f.pri)}</span></span>;
                const area = <span role="cell"><span className="bx-tag"><i style={{ background: areaDot[f.area] ?? "var(--bx-bar)" }} />{f.area}</span></span>;
                if (h === "snoozed" || h === "dismissed" || h === "approved") return (
                  <div key={f.id} className="bx-tr folded" role="row">
                    {pri}
                    <span role="cell" className="bx-say">{h === "snoozed" ? "Snoozed until tomorrow" : h === "dismissed" ? "Marked not useful" : "Approved · send it from your mailbox"}</span>
                    {area}<span role="cell" className="num bx-v">{inr(f.impact)}</span><span role="cell" />
                    <span role="cell" className="bx-act">{h !== "approved" && <button type="button" className="bx-btn sm" onClick={() => mark(f.id, null)}>Undo</button>}</span>
                  </div>
                );
                return (
                  <div key={f.id} className="bx-tr" role="row">
                    {pri}
                    <span role="cell" className="bx-say">{f.say}{f.context && <span className="bx-meta">{f.context}</span>}<span className="bx-meta src">{f.src}</span></span>
                    {area}
                    <span role="cell" className="num bx-v">{inr(f.impact)}</span>
                    <span role="cell"><Conf level={f.conf} why={f.why} /></span>
                    <span role="cell" className="bx-act">
                      <span className="bx-act-row">
                        {h === "drafted" && f.primary
                          ? <button type="button" className="bx-btn dark sm" onClick={() => onDraft(f.primary!.agent, f.primary!.ref)}>Review &amp; approve</button>
                          : f.primary && <button type="button" className="bx-btn dark sm" onClick={() => { onDraft(f.primary!.agent, f.primary!.ref); mark(f.id, "drafted"); }}>{f.primary.label}</button>}
                        {f.secondary && <a className="bx-btn sm" href={f.secondary.href}>{f.secondary.label}</a>}
                      </span>
                      <span className="bx-act-row quiet">
                        {h === "drafted" && <span className="bx-wait">Draft waiting</span>}
                        <button type="button" className="bx-q" onClick={() => mark(f.id, "snoozed")}>Snooze</button>
                        <button type="button" className="bx-q" onClick={() => mark(f.id, "dismissed")}>Not useful</button>
                      </span>
                    </span>
                  </div>
                );
              })}
              {fyi.length > 0 && (
                <div className="bx-fyi" ref={fyiRef}>
                  <button type="button" className="bx-fyi-t" aria-expanded={fyiOpen} onClick={() => setFyiOpen(!fyiOpen)}>
                    <span aria-hidden>{fyiOpen ? "−" : "+"}</span> {plural(fyi.length, "more item")} for information · nothing to do today
                  </button>
                  {fyiOpen && <ul className="bx-fyi-list">
                    {fyi.map((x) => <li key={x.id}><span>{x.fact}</span>{x.href !== "#brief" && <a className="ab-link" href={x.href}>{x.label}</a>}</li>)}
                  </ul>}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
