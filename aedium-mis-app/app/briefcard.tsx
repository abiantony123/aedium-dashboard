"use client";
// Brief card content: Cash / Billing / Contracts, one or two sentences each, with a confidence label per section.
// Every underlined figure is a button that opens its evidence (the invoices, stages or contracts behind it) and a
// link to the screen where it can be acted on. Built from the same dashboard data and rules as the findings, so
// no figure appears that the data does not hold.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { inr, niceDate } from "@/lib/format";
import type { Dash, ClientNode } from "@/lib/data";
import type { BriefSection } from "@/lib/brief-scope";

type D = Dash & { clients: ClientNode[]; studio: string | null; project: string | null };
type Ev = { title: string; sub?: string; rows: { k: string; d?: string; v: string }[]; more?: number; href: string; link: string };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const count = (n: number, w: string, cap = false) => { const s = n <= 10 ? words[n] : String(n); return `${cap ? s[0].toUpperCase() + s.slice(1) : s} ${w}${n === 1 ? "" : "s"}`; };

// One underlined figure; click or Enter opens its evidence. Esc or a click elsewhere closes it.
function Fig({ children, ev, hot }: { children: ReactNode; ev: Ev; hot?: boolean }) {
  const [open, setOpen] = useState(false);
  const [end, setEnd] = useState(false);   // figure in the right half of the card: open the pop-up leftwards
  const wrap = useRef<HTMLSpanElement>(null);
  const toggle = () => {
    if (!open && wrap.current) {
      const card = wrap.current.closest(".brief")?.getBoundingClientRect(), r = wrap.current.getBoundingClientRect();
      setEnd(!!card && r.left > card.left + card.width / 2);
    }
    setOpen((x) => !x);
  };
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <span className="bx-figw" ref={wrap}>
      <button type="button" className={`bx-fig${hot ? " hot" : ""}`} aria-expanded={open} aria-haspopup="dialog" onClick={toggle}>{children}</button>
      {open && (
        <span className={`bx-pop${end ? " end" : ""}`} role="dialog" aria-label={ev.title}>
          <b className="bx-pt">{ev.title}</b>
          {ev.sub && <small className="bx-ps">{ev.sub}</small>}
          {ev.rows.length ? (
            <span className="bx-rows">
              {ev.rows.map((r, i) => <span key={i} className="bx-row"><span><b>{r.k}</b>{r.d && <small>{r.d}</small>}</span><span className="num">{r.v}</span></span>)}
            </span>
          ) : null}
          {ev.more ? <small className="bx-ps">+ {ev.more} more</small> : null}
          <a className="bx-plink" href={ev.href} onClick={() => setOpen(false)}>{ev.link} →</a>
        </span>
      )}
    </span>
  );
}

function Conf({ level }: { level: "High" | "Medium" | "Low" }) {
  return <span className={`bx-conf ${level.toLowerCase()}`}>{level} confidence</span>;
}

export default function BriefCard({ d, loading, sections }: { d: D; loading: boolean; sections: BriefSection[] }) {
  const k = d.kpi;
  const month = d.period.custom ? "This period's" : new Date(`${d.reportMonth}-01`).toLocaleString("en-IN", { month: "long" });
  const prevMonth = d.period.custom ? "the previous period" : new Date(`${d.prevMonth}-01`).toLocaleString("en-IN", { month: "long" });
  const sample = d.zohoIsSample;

  // ---- Cash ----
  const openSorted = [...d.open].sort((a, b) => b.balance - a.balance);
  const invRow = (i: Dash["open"][number]) => ({ k: i.invoice_number, d: `${i.project_name ?? i.customer_name ?? "—"} · ${i.days_overdue ? `${i.days_overdue} days late` : `due ${niceDate(i.due_date)}`}`, v: inr(i.balance) });
  const evOpen: Ev = { title: `${plural(k.openCount, "open invoice")} · ${inr(k.outstanding)}`, sub: `${inr(k.late)} past due · 30-day terms · Zoho Books${sample ? " sample data" : ""}`, rows: openSorted.slice(0, 5).map(invRow), more: Math.max(0, openSorted.length - 5), href: "#cash/receivables", link: "Open receivables" };
  const old = [...d.old].sort((a, b) => b.balance - a.balance);
  const oldTotal = old.reduce((a, i) => a + i.balance, 0);
  const evOld: Ev = { title: `${plural(old.length, "invoice")} over 90 days`, sub: `${inr(oldTotal)} · ${k.late ? Math.round((oldTotal / k.late) * 100) : 0}% of what is late`, rows: old.slice(0, 5).map(invRow), more: Math.max(0, old.length - 5), href: "#cash/receivables", link: "Chase in receivables" };
  const top = old[0];
  const evTop: Ev | null = top ? { title: `${top.invoice_number} · ${inr(top.balance)}`, sub: `${top.customer_name ?? ""}${top.project_name ? ` · ${top.project_name}` : ""}`, rows: [{ k: "Issued", v: niceDate(top.date) }, { k: "Due", v: niceDate(top.due_date) }, { k: "Overdue", v: `${top.days_overdue} days` }, ...(top.studio ? [{ k: "Studio", v: top.studio }] : [])], href: "#cash/receivables", link: "Open the invoice" } : null;

  // ---- Billing ----
  const change = k.billedPrevMonth ? Math.round(((k.billedMonth - k.billedPrevMonth) / k.billedPrevMonth) * 100) : null;
  const byStudio = [...d.studios].filter((s) => s.revenue > 0).sort((a, b) => b.revenue - a.revenue);
  const evBilled: Ev = { title: `Billed ${inr(k.billedMonth)} · ${month}`, sub: `${prevMonth}: ${inr(k.billedPrevMonth)}${change != null ? ` · ${change >= 0 ? "+" : ""}${change}%` : ""} · stage billed dates in the master tracker`, rows: byStudio.slice(0, 5).map((s) => ({ k: s.studio, v: inr(s.revenue) })), more: Math.max(0, byStudio.length - 5), href: "#cash", link: "Open stage-to-cash" };
  const it = d.queues.invoice_trigger;
  const itValue = it.reduce((a, s) => a + (Number(s.fee) || 0), 0);
  const evStages: Ev = { title: `${plural(it.length, "completed stage")} without an invoice`, sub: `${inr(itValue)} · marked complete or client-approved, not yet invoiced`, rows: [...it].sort((a, b) => (Number(b.fee) || 0) - (Number(a.fee) || 0)).slice(0, 5).map((s) => ({ k: s.label, d: `${s.studio ?? "—"} · ${(s.stage ?? "").slice(0, 48)}`, v: inr(s.fee) })), more: Math.max(0, it.length - 5), href: "#cash/approvals", link: "Open approvals" };
  const topClients = [...d.clients].sort((a, b) => b.yetToBill - a.yetToBill);
  const evYtb: Ev = { title: `${inr(k.yetToBill)} left to bill`, sub: `${plural(k.activeLines, "active line")} · ${inr(k.designYtb)} of it is design value`, rows: topClients.slice(0, 5).map((c) => ({ k: c.client, d: `${plural(c.projects.length, "project")}`, v: inr(c.yetToBill) })), more: Math.max(0, topClients.length - 5), href: "#cash/projects", link: "Open projects" };

  // ---- Contracts ----
  const cw = d.queues.contract_watch;
  const lapsed = cw.filter((l) => l.days < 0), ending = cw.filter((l) => l.days >= 0);
  const cwRow = (l: (typeof cw)[number]) => ({ k: l.client_name ?? l.project_number, d: `${l.studio ?? "—"} · ${l.days < 0 ? `lapsed ${-l.days} days ago` : l.days === 0 ? "ends today" : `ends in ${l.days} days`}`, v: inr(l.yet_to_bill_amount) });
  const evLapsed: Ev = { title: `${plural(lapsed.length, "lapsed contract")} with fee unbilled`, sub: `${inr(lapsed.reduce((a, l) => a + (l.yet_to_bill_amount ?? 0), 0))} still to bill · lapsed in the last 6 months`, rows: lapsed.slice(0, 5).map(cwRow), more: Math.max(0, lapsed.length - 5), href: "#agents", link: "Open contract watch" };
  const evEnding: Ev = { title: `${plural(ending.length, "contract")} ending within 60 days`, sub: `${inr(ending.reduce((a, l) => a + (l.yet_to_bill_amount ?? 0), 0))} still to bill`, rows: ending.slice(0, 5).map(cwRow), more: Math.max(0, ending.length - 5), href: "#agents", link: "Open contract watch" };

  // Confidence: Cash is Low on Zoho sample data; Billing drops to Medium when many tracker lines disagree.
  const cashConf = sample ? "Low" : "High";
  const billConf = d.mismatches > 50 ? "Medium" : "High";
  const allLate = k.outstanding > 0 && k.late >= k.outstanding - 1;

  return (
    <div className={`bx swap${loading ? " loading" : ""}`}>
      {!sections.length && <p className="bx-txt">Your role's brief has no billing or cash figures. Studio and people views are under Studios.</p>}
      {sections.includes("cash") && k.outstanding > 0 && (
        <div className="bx-sec">
          <div className="bx-side"><span className="bx-lab">Cash</span><Conf level={cashConf} /></div>
          <p className="bx-txt">
            {allLate ? <>All <Fig ev={evOpen}>{inr(k.outstanding)}</Fig> outstanding across <Fig ev={evOpen}>{plural(k.openCount, "open invoice")}</Fig> is past due.</>
              : <><Fig ev={evOpen}>{inr(k.late)}</Fig> of {inr(k.outstanding)} outstanding across <Fig ev={evOpen}>{plural(k.openCount, "open invoice")}</Fig> is past due.</>}
            {old.length > 0 && <> {count(old.length, "invoice", true)} over 90 days make{old.length === 1 ? "s" : ""} up <Fig ev={evOld} hot>{inr(oldTotal)}</Fig>{top && evTop && old.length > 1 ? <>, and one of them, <Fig ev={evTop}>{top.invoice_number}</Fig>, is {inr(top.balance)} on its own.</> : "."}</>}
          </p>
        </div>
      )}
      {sections.includes("billing") && <div className="bx-sec">
        <div className="bx-side"><span className="bx-lab">Billing</span><Conf level={billConf} /></div>
        <p className="bx-txt">
          {month} billing {change == null ? "came to" : change >= 0 ? "rose to" : "fell to"} <Fig ev={evBilled}>{inr(k.billedMonth)}</Fig>{change != null ? <>, {change >= 0 ? "up" : "down"} {Math.abs(change)}% on {prevMonth}.</> : "."}
          {it.length > 0 && <> <Fig ev={evStages}>{plural(it.length, "completed stage")}</Fig> worth {inr(itValue)} {it.length === 1 ? "is" : "are"} still waiting for an invoice, and</>}
          {" "}<Fig ev={evYtb}>{inr(k.yetToBill)}</Fig> is left to bill across {d.studio ? "the studio" : d.project ? "the project" : "the portfolio"}.
        </p>
      </div>}
      {sections.includes("contracts") && cw.length > 0 && (
        <div className="bx-sec">
          <div className="bx-side"><span className="bx-lab">Contracts</span><Conf level="High" /></div>
          <p className="bx-txt">
            {lapsed.length > 0 && <><Fig ev={evLapsed}>{plural(lapsed.length, "contract")}</Fig> {lapsed.length === 1 ? "has" : "have"} lapsed with fee still unbilled. Extending {lapsed.length === 1 ? "it" : "them"} protects the value before escalation clauses are lost.</>}
            {ending.length > 0 && <>{lapsed.length ? " " : ""}<Fig ev={evEnding}>{plural(ending.length, "more contract")}</Fig> end{ending.length === 1 ? "s" : ""} within 60 days.</>}
          </p>
        </div>
      )}
    </div>
  );
}
