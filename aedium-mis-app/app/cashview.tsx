"use client";
// Cash › tabbed workspace (design A, "Cash redesign" canvas): five KPI cards that jump to a tab, then
// Overview (stage-to-cash, next actions, ageing) · Approvals (grouped, bulk record) · Receivables (bucket filter,
// invoice pop-up) · Projects (clients by yet to bill, client drawer, milestone tree) · Leakage (full list).
// Tabs live in the URL hash (#cash/<tab>) like the other sub-pages. All writes go through the existing actions.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { inr, niceDate } from "@/lib/format";
import { can, type Role } from "@/lib/rbac";
import type { Dash, ClientNode } from "@/lib/data";

export const CASH_TABS: [string, string][] = [["overview", "Overview"], ["approvals", "Approvals"], ["receivables", "Receivables"], ["projects", "Projects"], ["leakage", "Leakage"]];
type Pipe = Dash["pipeline"][number];
type Item = Pipe["items"][number];
type Inv = Dash["open"][number];
type Result = { ok: boolean; message: string };
type Mark = (s: { project_number: string; studio: string | null; seq: number; event: "client_approved" | "finance_notified" }) => Promise<Result>;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const cut = (s: string | null | undefined, n = 60) => { const t = (s ?? "stage").replace(/^upon\s+/i, ""); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const daysSince = (at: string | null | undefined) => (at ? Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 86400000)) : null);
const BUCKETS = ["90+", "46-90", "31-45", "16-30", "0-15"];
const bucketLabel = (b: string) => b.replace("-", "–");
const TITLE: Record<string, ReactNode> = {
  overview: <>Where is the cash? <em>From stage to bank.</em></>,
  approvals: <>Stages ready to bill. <em>Approve, then send to Finance.</em></>,
  receivables: <>Who owes us, <em>and for how long.</em></>,
  projects: <>Every project line, <em>by what is left to bill.</em></>,
};
const go = (t: string) => { location.hash = t === "overview" ? "cash" : `cash/${t}`; };

export default function CashWorkspace(p: {
  sub: string; d: Dash & { studio: string | null; client: string | null; project: string | null; stage: number | null }; kpi: Dash["kpi"]; pipeline: Dash["pipeline"]; open: Dash["open"]; lastPay: Dash["lastPay"];
  clients: ClientNode[]; role: Role; pending: boolean; run: (p: Promise<Result>) => void; mark: Mark;
  onDraft: (invoiceNumber: string) => void; onPickClient: (c: string) => void;
  leakCount: number | null; leakTop: { owner: string; amount: number } | null; aiNote: string;
  rangePicker: ReactNode; filterChips: ReactNode; filters: ReactNode; filtersActive: boolean; leakageNode: ReactNode; treeNode: ReactNode;
}) {
  const { d, kpi, pipeline, open, role } = p;
  const tab = CASH_TABS.some(([k]) => k === p.sub) ? p.sub : "overview";
  const [showFilters, setShowFilters] = useState(false);
  const filtersOn = showFilters || p.filtersActive;
  const [complete, approved, withFin] = pipeline;
  const late90 = open.filter((i) => i.bucket === "90+");
  const latePct = kpi.outstanding ? Math.round((kpi.late / kpi.outstanding) * 100) : 0;
  const counts: Record<string, number | null> = { approvals: complete.count + approved.count, receivables: open.length, leakage: p.leakCount };

  const kpis = [
    { l: d.studio ? "Studio value" : d.project ? "Project value" : "Contract value", v: inr(kpi.contract), s: plural(kpi.activeLines, "active line"), tone: "", link: "Projects", to: "projects" },
    { l: "Billed to date", v: inr(kpi.billedTotal), s: kpi.contract ? `${Math.round((kpi.billedTotal / kpi.contract) * 100)}% of contract` : "—", tone: "", link: "Projects", to: "projects" },
    { l: "Yet to bill", v: inr(kpi.yetToBill), s: complete.count ? `${inr(complete.value + approved.value)} ready now` : "Nothing ready to bill", tone: complete.count ? "warn" : "", link: "Approvals", to: "approvals" },
    { l: d.period.custom ? "Outstanding · raised in period" : "Outstanding", v: inr(kpi.outstanding), s: kpi.outstanding ? `${latePct}% past due` : "Nothing open", tone: latePct ? "bad" : "", link: "Receivables", to: "receivables" },
    { l: d.period.custom ? "Collected in period" : `Collected · ${d.period.label}`, v: inr(kpi.collectedMonth), s: p.lastPay ? `Last receipt ${niceDate(p.lastPay.date)}` : "No receipts in period", tone: "", link: "Receivables", to: "receivables" },
  ];

  return (
    <div className="cx">
      {tab !== "leakage" && (
        <div className="page-top">
          <div className="cx-title">
            <div className="eyebrow">Stage-to-cash · {d.period.label}</div>
            <h1>{TITLE[tab]}</h1>
          </div>
          {p.rangePicker}
        </div>
      )}
      {p.filterChips}
      <div className="cx-bar">
        <div className="cx-tabs" role="tablist" aria-label="Cash views">
          {CASH_TABS.map(([k, label]) => (
            <a key={k} role="tab" aria-selected={tab === k} href={k === "overview" ? "#cash" : `#cash/${k}`} className={tab === k ? "on" : undefined}>
              {label}{counts[k] ? <span className="cx-n">{counts[k]}</span> : null}
            </a>
          ))}
        </div>
        {tab !== "leakage" && (
          <button type="button" className={`cx-fbtn${filtersOn ? " on" : ""}`} aria-pressed={filtersOn} onClick={() => setShowFilters((x) => !x)} disabled={p.filtersActive && !showFilters}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>Filters{p.filtersActive ? " · on" : ""}
          </button>
        )}
      </div>
      {filtersOn && tab !== "leakage" && <div className="cx-filters">{p.filters}</div>}

      {tab !== "leakage" && (
        <section className="cx-kpis num" aria-label="Key figures">
          {kpis.map((k) => (
            <button key={k.l} type="button" className="cx-kpi" onClick={() => go(k.to)}>
              <span className="cx-kl"><span>{k.l}</span><span className="cx-link">{k.link} ›</span></span>
              <span className="cx-kv">{k.v}</span>
              <span className={`cx-ks${k.tone ? ` cx-${k.tone}` : ""}`}>{k.s}</span>
            </button>
          ))}
        </section>
      )}

      {tab === "overview" && <Overview {...p} complete={complete} approved={approved} withFin={withFin} late90={late90} />}
      {tab === "approvals" && <Approvals {...p} complete={complete} approved={approved} withFin={withFin} />}
      {tab === "receivables" && <Receivables {...p} />}
      {tab === "projects" && <Projects {...p} />}
      {tab === "leakage" && p.leakageNode}
    </div>
  );
}

type P = Parameters<typeof CashWorkspace>[0];

// ---------- Overview ----------
function Overview(p: P & { complete: Pipe; approved: Pipe; withFin: Pipe; late90: Inv[] }) {
  const { kpi, complete, approved, withFin, late90, d } = p;
  const oldestFin = Math.max(0, ...withFin.items.map((i) => daysSince(i.last_event_at) ?? 0));
  const stages = [
    { label: "STAGE COMPLETE", n: complete.count, sub: complete.count ? `${inr(complete.value)} · awaiting client` : "Nothing waiting", to: "approvals", live: true },
    { label: "CLIENT APPROVED", n: approved.count, sub: approved.count ? `${inr(approved.value)} · send to Finance` : "Nothing waiting", to: "approvals", live: true },
    { label: "WITH FINANCE", n: withFin.count, sub: withFin.count ? `${inr(withFin.value)} · ${oldestFin} day${oldestFin === 1 ? "" : "s"}` : "Nothing waiting", to: "approvals", live: true },
    { label: "INVOICED, UNPAID", n: inr(kpi.outstanding), sub: `${plural(kpi.openCount, "open")} · ${inr(kpi.late)} late`, to: "receivables", hot: true },
    { label: "COLLECTED", n: inr(kpi.collectedMonth), sub: `${d.period.label}${d.zohoIsSample ? " · Zoho sample data" : ""}`, to: "receivables" },
  ];
  const topClients = (items: Item[]) => {
    const m = new Map<string, number>(); for (const i of items) m.set(i.label, (m.get(i.label) ?? 0) + 1);
    const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
    return top.length > 1 ? `${top.map((t) => t[0]).join(" and ")} are ${top[0][1] + top[1][1]} of them` : top[0]?.[0] ?? "";
  };
  const biggest = [...late90].sort((a, b) => b.balance - a.balance)[0];
  const actions = [
    complete.count && { t: `Record client approval on ${plural(complete.count, "stage")}`, s: `${inr(complete.value)}${topClients(complete.items) ? ` · ${topClients(complete.items)}` : ""}`, btn: "Review", to: "approvals" },
    approved.count && { t: `Send ${plural(approved.count, "approved stage")} to Finance`, s: inr(approved.value), btn: "Send", to: "approvals" },
    late90.length && { t: `Chase ${plural(late90.length, "invoice")} over 90 days`, s: `${inr(late90.reduce((a, i) => a + i.balance, 0))}${biggest ? ` · ${biggest.invoice_number} alone is ${inr(biggest.balance)}` : ""}`, btn: "Chase", to: "receivables" },
    p.leakCount && { t: `Clear ${plural(p.leakCount, "leakage item")}`, s: p.leakTop ? `Largest owner: ${p.leakTop.owner}, ${inr(p.leakTop.amount)}` : "Weekly billing leakage list", btn: "Assign", to: "leakage" },
  ].filter(Boolean) as { t: string; s: string; btn: string; to: string }[];
  const vals = BUCKETS.slice().reverse().map((b) => ({ b, v: p.open.filter((i) => i.bucket === b).reduce((a, i) => a + i.balance, 0) }));
  const max = Math.max(1, ...vals.map((x) => x.v));

  return (
    <>
      <section className="cx-card" aria-label="Stage to cash">
        <div className="cx-h"><h2>Stage to cash</h2><small>Click a stage to open its list</small></div>
        <div className="cx-stages">
          {stages.map((s, i) => (
            <button key={s.label} type="button" className={`cx-stage${s.hot ? " hot" : ""}`} onClick={() => go(s.to)}>
              <span className="cx-sl"><span>{s.label}{s.live && d.period.custom ? <em className="live" title="Work waiting now, whatever the date range">Live</em> : null}</span><span>{i + 1}</span></span>
              <span className="cx-sn num">{s.n}</span>
              <span className="cx-ss">{s.sub}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="cx-two">
        <section className="cx-card" aria-label="Next actions">
          <div className="cx-h"><h2>Next actions</h2></div>
          {actions.length ? actions.map((a) => (
            <div key={a.t} className="cx-act">
              <div><b>{a.t}</b><small>{a.s}</small></div>
              <button type="button" className="pill pink sm" onClick={() => go(a.to)}>{a.btn}</button>
            </div>
          )) : <p className="empty">Nothing needs you right now.</p>}
        </section>
        <section className="cx-card" aria-label="Receivables ageing">
          <div className="cx-h"><h2>Receivables ageing</h2><button type="button" className="cx-linkbtn" onClick={() => go("receivables")}>All {plural(p.open.length, "invoice")} →</button></div>
          {vals.map((x) => (
            <div key={x.b} className="cx-age">
              <span>{bucketLabel(x.b)}</span>
              <span className="cx-track"><i className={x.b === "90+" ? "hot" : x.b === "46-90" ? "warn" : ""} style={{ width: `${Math.round((x.v / max) * 100)}%` }} /></span>
              <span className="num">{x.v ? inr(x.v) : "₹0"}</span>
            </div>
          ))}
          <p className="cx-ai"><b>AI · Collections</b> {p.aiNote}</p>
        </section>
      </div>
    </>
  );
}

// ---------- Approvals ----------
function Approvals(p: P & { complete: Pipe; approved: Pipe; withFin: Pipe }) {
  const { complete, approved, withFin, role, pending } = p;
  const [by, setBy] = useState<"client" | "studio">("client");
  const [openG, setOpenG] = useState<Record<string, boolean>>({});
  const [sel, setSel] = useState<Set<number>>(new Set());
  const canApprove = can(role, "stage.approve"), canSend = can(role, "stage.notify_finance");
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of complete.items) { const k = (by === "client" ? i.label : i.studio) ?? "Unassigned"; m.set(k, [...(m.get(k) ?? []), i]); }
    return [...m.entries()].map(([k, items]) => ({
      k, items, total: items.reduce((a, i) => a + (Number(i.fee) || 0), 0),
      meta: [...new Set(items.map((i) => (by === "client" ? `${i.studio ?? "—"} · ${i.project_number}` : `${i.label}`)))].slice(0, 2).join(", "),
    })).sort((a, b) => b.total - a.total || b.items.length - a.items.length);
  }, [complete.items, by]);
  const toggleSel = (ids: number[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  const approve = (items: Item[]) => p.run((async () => {
    let ok = 0; const errs: string[] = [];
    for (const i of items) { const r = await p.mark({ project_number: i.project_number, studio: i.studio, seq: i.seq, event: "client_approved" }); if (r.ok) ok++; else errs.push(r.message); }
    setSel(new Set());
    return { ok: !errs.length, message: errs.length ? `${ok} recorded, ${errs.length} failed: ${errs[0]}` : `Client approval recorded on ${plural(ok, "stage")}` };
  })());
  const selected = complete.items.filter((i) => sel.has(i.id));

  return (
    <>
      <section className="cx-card" aria-label="Awaiting client approval">
        <div className="cx-h cx-hw">
          <div><h2>Awaiting client approval</h2><small>{plural(complete.count, "stage")} · {inr(complete.value)} · grouped by {by}</small></div>
          <div className="cx-tools">
            <span className="cx-mute">Group by</span>
            <div className="seg sm" role="group" aria-label="Group by">
              <button aria-pressed={by === "client"} onClick={() => setBy("client")}>Client</button>
              <button aria-pressed={by === "studio"} onClick={() => setBy("studio")}>Studio</button>
            </div>
            {canApprove && <button type="button" className="pill pink sm" disabled={!selected.length || pending} onClick={() => approve(selected)}>Record approval{selected.length ? ` · ${selected.length} selected` : ""}</button>}
          </div>
        </div>
        {groups.length ? groups.map((g) => {
          const isOpen = openG[g.k] ?? groups.length <= 2;
          const allOn = g.items.every((i) => sel.has(i.id));
          return (
            <div key={g.k} className="cx-group">
              <button type="button" className="cx-ghead" aria-expanded={isOpen} onClick={() => setOpenG((o) => ({ ...o, [g.k]: !isOpen }))}>
                <span className={`cx-chev${isOpen ? " open" : ""}`} aria-hidden="true">›</span>
                <span className="cx-gname"><b>{g.k}</b><small> · {g.meta}</small></span>
                <span className="cx-count">{g.items.length}</span>
                <span className="cx-gtotal num">{inr(g.total)}</span>
                {g.total === 0 && <span className="cx-flag">Zero value</span>}
              </button>
              {isOpen && (
                <div className="cx-items">
                  {canApprove && g.items.length > 1 && (
                    <label className="cx-item cx-all"><input type="checkbox" checked={allOn} onChange={(e) => toggleSel(g.items.map((i) => i.id), e.target.checked)} /><span>Select all {g.items.length}</span></label>
                  )}
                  {g.items.map((i) => (
                    <div key={i.id} className="cx-item">
                      {canApprove && <input type="checkbox" checked={sel.has(i.id)} onChange={(e) => toggleSel([i.id], e.target.checked)} aria-label={`Select ${cut(i.stage)}`} />}
                      <span className="cx-it"><b>{cut(i.stage, 80)}</b><small>{by === "client" ? `${i.studio ?? "—"} · ${i.project_number}` : `${i.label} · ${i.project_number}`}</small></span>
                      <span className="num">{inr(i.fee)}</span>
                      {canApprove && <button type="button" className="pill sm" disabled={pending} onClick={() => approve([i])}>Record approval</button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        }) : <p className="empty">No stages are waiting for client approval. Studio directors mark stages complete under Projects.</p>}
      </section>

      <div className="cx-two">
        <section className="cx-card" aria-label="Client approved">
          <div className="cx-h"><div><h2>Client approved · {approved.count}</h2><small>{approved.count ? `${inr(approved.value)} · send to Finance to invoice` : "Nothing waiting"}</small></div></div>
          {approved.items.map((i) => (
            <div key={i.id} className="cx-item flat">
              <span className="cx-it"><b>{i.label} · {cut(i.stage, 54)}</b><small>{i.studio ?? "—"} · {i.project_number} · approved {daysSince(i.last_event_at) ?? 0} d ago</small></span>
              <span className="num">{inr(i.fee)}</span>
              {canSend && <button type="button" className="pill sm" disabled={pending} onClick={() => p.run(p.mark({ project_number: i.project_number, studio: i.studio, seq: i.seq, event: "finance_notified" }))}>Send to Finance</button>}
            </div>
          ))}
        </section>
        <section className="cx-card" aria-label="With Finance">
          <div className="cx-h"><div><h2>With Finance · {withFin.count}</h2><small>{withFin.count ? `${inr(withFin.value)} · invoice to be raised in Zoho Books` : "Nothing waiting"}</small></div>{can(role, "finance.invoice") && withFin.count ? <a className="cx-linkbtn" href="#finance">Open Finance →</a> : null}</div>
          {withFin.items.map((i) => (
            <div key={i.id} className="cx-item flat">
              <span className="cx-it"><b>{i.label} · {cut(i.stage, 54)}</b><small>{i.studio ?? "—"} · {i.project_number} · waiting {daysSince(i.last_event_at) ?? 0} day{daysSince(i.last_event_at) === 1 ? "" : "s"}</small></span>
              <span className="num">{inr(i.fee)}</span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

// ---------- Receivables ----------
function Receivables(p: P) {
  const { open, d, role } = p;
  const [bucket, setBucket] = useState("all");
  const [inv, setInv] = useState<Inv | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const present = BUCKETS.filter((b) => open.some((i) => i.bucket === b));
  const rows = [...open].filter((i) => bucket === "all" || i.bucket === bucket).sort((a, b) => b.days_overdue - a.days_overdue || b.balance - a.balance);
  const total = open.reduce((a, i) => a + i.balance, 0);
  const show = (i: Inv) => { setInv(i); dlg.current?.showModal(); };
  return (
    <section className="cx-card" aria-label="Open invoices">
      <div className="cx-h cx-hw">
        <div><h2>Open invoices</h2><small>{inr(total)} · 30-day terms{d.zohoIsSample ? " · Zoho Books sample data" : " · Zoho Books"} · click a bucket to filter, a row to open it</small></div>
        <div className="cx-pills" role="group" aria-label="Ageing bucket">
          <button type="button" aria-pressed={bucket === "all"} onClick={() => setBucket("all")}>All {open.length}</button>
          {present.map((b) => <button key={b} type="button" aria-pressed={bucket === b} onClick={() => setBucket(b)}>{bucketLabel(b)} · {open.filter((i) => i.bucket === b).length}</button>)}
        </div>
      </div>
      {rows.length ? (
        <div className="cx-table" role="table" aria-label="Open invoices">
          <div className="cx-tr cx-th" role="row"><span role="columnheader">Invoice</span><span role="columnheader">Project</span><span role="columnheader">Studio</span><span role="columnheader" className="r">Balance</span><span role="columnheader" className="r">Days late</span></div>
          {rows.map((i) => (
            <button key={i.invoice_id} type="button" role="row" className="cx-tr" onClick={() => show(i)}>
              <span role="cell"><b>{i.invoice_number}</b></span>
              <span role="cell" className="cx-proj">{i.project_name ?? i.customer_name ?? "—"}<small>{i.client_name ?? i.customer_name ?? ""}{i.project_number ? ` · ${i.project_number}` : ""}</small></span>
              <span role="cell" className="cx-mute">{i.studio ?? "—"}</span>
              <span role="cell" className="r num">{inr(i.balance)}</span>
              <span role="cell" className={`r num${i.days_overdue > 90 ? " cx-bad" : i.days_overdue > 45 ? " cx-warn" : ""}`}>{i.days_overdue || "—"}</span>
            </button>
          ))}
        </div>
      ) : <p className="empty">No open invoices{bucket !== "all" ? " in this bucket" : ""}.</p>}

      <dialog ref={dlg} className="cx-modal" aria-label="Invoice detail" onClose={() => setInv(null)} onClick={(e) => { if (e.target === dlg.current) dlg.current?.close(); }}>
        {inv && (
          <div className="cx-mbody">
            <div className="cx-mhead">
              <div><small>{inv.client_name ?? inv.customer_name}</small><h2>{inv.invoice_number} · {inr(inv.balance)}</h2><div className="cx-mute">{inv.project_name ?? "—"}{inv.project_number ? ` · ${inv.project_number}` : ""}</div></div>
              <button type="button" className="cx-x" aria-label="Close" onClick={() => dlg.current?.close()}>×</button>
            </div>
            <div className="cx-facts">
              <div><small>Issued</small>{niceDate(inv.date)}</div>
              <div><small>Due</small>{niceDate(inv.due_date)}</div>
              <div><small>Overdue</small><span className={inv.days_overdue ? "cx-bad" : ""}>{inv.days_overdue ? `${inv.days_overdue} days` : "Not yet"}</span></div>
            </div>
            {inv.total !== inv.balance && <div className="cx-mute">Invoice total {inr(inv.total)} · {inr(inv.total - inv.balance)} received</div>}
            {!!inv.line_items?.length && (
              <div className="cx-lines">{inv.line_items.slice(0, 6).map((l, n) => <div key={n}><span>{l.description ?? "Line"}</span><span className="num">{inr(l.amount ?? 0)}</span></div>)}</div>
            )}
            <div className="cx-mute">{inv.studio ?? "No"} studio · bucket {bucketLabel(inv.bucket)}{d.zohoIsSample ? " · Zoho Books sample data" : ""}</div>
            <div className="cx-mact">
              {can(role, "agent.collections") && <button type="button" className="pill pink" onClick={() => { dlg.current?.close(); p.onDraft(inv.invoice_number); }}>Draft reminder</button>}
              {can(role, "finance.payment") && <a className="pill" href="#finance" onClick={() => dlg.current?.close()}>Record payment in Finance</a>}
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}

// ---------- Projects ----------
function Projects(p: P) {
  const { clients } = p;
  const [all, setAll] = useState(false);
  const [pick, setPick] = useState<ClientNode | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const rows = [...clients].sort((a, b) => b.yetToBill - a.yetToBill);
  const shown = all ? rows : rows.slice(0, 10);
  const lines = useMemo(() => (pick ? pick.projects.flatMap((pr) => pr.studios.map((s) => ({
    key: `${pr.project_number}|${s.studio ?? ""}|${s.line_name ?? ""}`, name: `${s.line_name ?? pr.name ?? pr.project_number} · ${s.studio ?? "—"}`,
    meta: `${pr.project_number} · ${inr(s.value)} · ${Math.round((s.billedPct ?? (s.value ? s.billed / s.value : 0)) * 100)}% billed${s.stages.length ? ` · ${plural(s.stages.length, "milestone")}, ${s.stages.filter((st) => !st.billed_on && !["billed", "invoiced"].includes(st.workflow_status ?? "")).length} pending` : ""}${s.stage ? ` · ${s.stage}` : ""}`,
    tb: s.yetToBill, pct: Math.round((s.billedPct ?? (s.value ? s.billed / s.value : 0)) * 100), status: s.status,
  }))).sort((a, b) => b.tb - a.tb) : []), [pick]);
  const openClient = (c: ClientNode) => { setPick(c); dlg.current?.showModal(); };
  const pct = (c: ClientNode) => (c.contract ? Math.round((c.billed / c.contract) * 100) : 0);
  return (
    <>
      <section className="cx-card" aria-label="Clients by yet to bill">
        <div className="cx-h cx-hw">
          <div><h2>Clients by yet to bill</h2><small>{all ? `All ${rows.length}` : `Top ${Math.min(10, rows.length)} of ${rows.length}`} · click a client for its project lines</small></div>
          {rows.length > 10 && <button type="button" className="pill sm" onClick={() => setAll((x) => !x)}>{all ? "Show top 10" : `Show all ${rows.length}`}</button>}
        </div>
        {shown.length ? (
          <div className="cx-table" role="table" aria-label="Clients">
            <div className="cx-tr cx-th cx-c" role="row"><span role="columnheader">Client</span><span role="columnheader">Contract</span><span role="columnheader">Billed</span><span role="columnheader" className="r">Yet to bill</span><span aria-hidden="true" /></div>
            {shown.map((c) => (
              <button key={c.client} type="button" role="row" className="cx-tr cx-c" onClick={() => openClient(c)}>
                <span role="cell"><b>{c.client}</b><small>{plural(c.projects.length, "project")} · {plural(c.lines, "studio scope")}</small></span>
                <span role="cell" className="num">{inr(c.contract)}</span>
                <span role="cell" className="cx-billed"><span className="cx-track"><i style={{ width: `${pct(c)}%` }} /></span><span className="num">{pct(c)}%</span></span>
                <span role="cell" className="r num big">{inr(c.yetToBill)}</span>
                <span role="cell" className="r cx-link" aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        ) : <p className="empty">No active project lines match these filters.</p>}
      </section>
      <details className="cx-card cx-tree" open={p.filtersActive}>
        <summary><h2>Milestones by client</h2><small>Mark stages complete, filter by project and studio</small></summary>
        {p.treeNode}
      </details>

      <dialog ref={dlg} className="cx-drawer" aria-label="Client projects" onClose={() => setPick(null)} onClick={(e) => { if (e.target === dlg.current) dlg.current?.close(); }}>
        {pick && (
          <div className="cx-dbody">
            <div className="cx-mhead">
              <div><small>Client</small><h2>{pick.client}</h2><div className="cx-mute">{inr(pick.contract)} contract · {pct(pick)}% billed · {inr(pick.yetToBill)} to bill</div></div>
              <button type="button" className="cx-x" aria-label="Close" onClick={() => dlg.current?.close()}>×</button>
            </div>
            <div className="cx-eyebrow">ACTIVE PROJECT LINES · SORTED BY YET TO BILL</div>
            {lines.map((l) => (
              <div key={l.key} className="cx-line">
                <div className="cx-lt"><b>{l.name}</b><span className="num">{/hold/i.test(l.status ?? "") ? "On hold" : inr(l.tb)}</span></div>
                <small>{l.meta}</small>
                <span className="cx-track thin"><i style={{ width: `${l.pct}%` }} /></span>
              </div>
            ))}
            <button type="button" className="pill" onClick={() => { dlg.current?.close(); p.onPickClient(pick.client); }}>Filter the page to {pick.client}</button>
          </div>
        )}
      </dialog>
    </>
  );
}
