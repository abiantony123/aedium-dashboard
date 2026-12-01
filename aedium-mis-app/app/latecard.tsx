"use client";
// Brief › Late receivables: a donut of what is outstanding by age (not yet due → 90+), with a tooltip per slice,
// then who owes most that is late, as client bars. Same Zoho Books open invoices as Cash › Receivables.
// Colours run along one lime ramp: brightest = not yet due, deepest olive = 90+ days.
import { useRef, useState } from "react";
import { inr } from "@/lib/format";
import type { Dash } from "@/lib/data";

const SEGS = [
  { key: "due", label: "Not yet due", test: (d: number) => d <= 0, color: "var(--age0)" },
  { key: "1-30", label: "1–30 days", test: (d: number) => d > 0 && d <= 30, color: "var(--age1)" },
  { key: "31-90", label: "31–90 days", test: (d: number) => d > 30 && d <= 90, color: "var(--age2)" },
  { key: "90+", label: "90+ days", test: (d: number) => d > 90, color: "var(--age3)" },
];
const R = 62, SW = 22, C = 2 * Math.PI * R, GAP = 3;

export default function LateCard({ open, sample }: { open: Dash["open"]; sample: boolean }) {
  const total = open.reduce((a, i) => a + i.balance, 0);
  const late = open.filter((i) => i.days_overdue > 0);
  const lateTotal = late.reduce((a, i) => a + i.balance, 0);
  const pct = total ? Math.round((lateTotal / total) * 100) : 0;
  const segs = SEGS.map((s) => { const xs = open.filter((i) => s.test(i.days_overdue)); return { ...s, n: xs.length, v: xs.reduce((a, i) => a + i.balance, 0) }; });
  const byClient = new Map<string, { v: number; n: number; oldest: number }>();
  for (const i of late) {
    const c = i.client_name ?? i.customer_name ?? "Unknown client";
    const x = byClient.get(c) ?? { v: 0, n: 0, oldest: 0 };
    x.v += i.balance; x.n++; x.oldest = Math.max(x.oldest, i.days_overdue); byClient.set(c, x);
  }
  const clients = [...byClient.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 3);
  const max = Math.max(1, ...clients.map(([, x]) => x.v));

  const [active, setActive] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const shown = segs.filter((s) => s.v > 0);
  // Slices start at 12 o'clock and run clockwise; each leaves a small gap so neighbours stay distinct.
  let acc = 0;
  const arcs = shown.map((s) => {
    const len = (s.v / total) * C;
    const a = { ...s, dash: Math.max(0.5, len - (shown.length > 1 ? GAP : 0)), off: -acc, mid: (acc + len / 2) / C };
    acc += len; return a;
  });
  const cur = arcs.find((a) => a.key === active) ?? null;
  const share = (v: number) => (total ? `${Math.round((v / total) * 100)}%` : "0%");
  const place = (a: (typeof arcs)[number], e?: React.MouseEvent) => {
    const box = wrap.current?.getBoundingClientRect();
    if (e && box) setTip({ x: e.clientX - box.left, y: e.clientY - box.top });
    else if (box) { const ang = a.mid * 2 * Math.PI - Math.PI / 2, k = box.width / 168; setTip({ x: (84 + Math.cos(ang) * R) * k, y: (84 + Math.sin(ang) * R) * k }); }   // keyboard: middle of the slice
    setActive(a.key);
  };
  const clear = () => { setActive(null); setTip(null); };

  return (
    <section className="card lr">
      <div className="lr-h"><h2>Late receivables</h2><a className="lr-link" href="#cash/receivables">Open →</a></div>
      <div className="lr-big num">{inr(lateTotal)} <small>late of {inr(total)}</small></div>
      <div className="lr-pct"><b>{pct}%</b> past due · {late.length} of {open.length} invoices · Zoho Books{sample ? " sample" : ""}</div>
      {total > 0 ? (
        <>
          <div className="lr-viz">
            <div className="lr-donut" ref={wrap} onMouseLeave={clear}>
              <svg viewBox="0 0 168 168" role="img" aria-label={segs.filter((s) => s.v).map((s) => `${s.label} ${inr(s.v)}, ${share(s.v)}`).join("; ")}>
                <circle cx="84" cy="84" r={R} fill="none" stroke="var(--raised)" strokeWidth={SW} />
                <g transform="rotate(-90 84 84)">
                  {arcs.map((a) => (
                    <circle key={a.key} cx="84" cy="84" r={R} fill="none" stroke={a.color} strokeWidth={active === a.key ? SW + 6 : SW}
                      strokeDasharray={`${a.dash} ${C}`} strokeDashoffset={a.off} className={`lr-arc${active && active !== a.key ? " dim" : ""}`}
                      tabIndex={0} aria-label={`${a.label}: ${inr(a.v)}, ${share(a.v)}, ${a.n} invoice${a.n === 1 ? "" : "s"}`}
                      onMouseMove={(e) => place(a, e)} onFocus={() => place(a)} onBlur={clear} />
                  ))}
                </g>
              </svg>
              <div className="lr-center" aria-hidden="true">
                <b className="num">{cur ? share(cur.v) : `${pct}%`}</b>
                <span>{cur ? cur.label : "past due"}</span>
              </div>
              {cur && tip && (
                <div className="lr-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
                  <span className="lr-tip-h"><i style={{ background: cur.color }} />{cur.label}</span>
                  <b className="num">{inr(cur.v)}</b>
                  <small>{share(cur.v)} of open · {cur.n} invoice{cur.n === 1 ? "" : "s"}</small>
                </div>
              )}
            </div>
            <ul className="lr-legend">
              {segs.map((s) => (
                <li key={s.key} className={active === s.key ? "on" : active ? "dim" : ""} onMouseEnter={() => { if (s.v) setActive(s.key); }} onMouseLeave={clear}>
                  <i style={{ background: s.color }} /><span>{s.label}</span><b className="num">{s.v ? inr(s.v) : "₹0"}</b><small className="num">{share(s.v)}</small>
                </li>
              ))}
            </ul>
          </div>
          {clients.length > 0 && (
            <div className="lr-clients">
              <div className="lr-sub">Who owes most</div>
              {clients.map(([c, x]) => (
                <div key={c} className="lr-c" title={`${x.n} invoice${x.n === 1 ? "" : "s"} · oldest ${x.oldest} days`}>
                  <div className="lr-ct"><span>{c} <small>· {x.n} inv · {x.oldest} d</small></span><b className="num">{inr(x.v)}</b></div>
                  <span className="lr-track"><i style={{ width: `${Math.round((x.v / max) * 100)}%` }} /></span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : <p className="lr-sub">No open invoices.</p>}
    </section>
  );
}
