"use client";
// Brief dashboard charts: billed per month, receivables ageing, who owes most and still to bill by studio.
// Bars use a fine vertical-line texture (an SVG pattern, or a repeating gradient for HTML bars) in a neutral slate,
// with rust kept for the one band that needs attention. Every figure comes from the dashboard data; nothing is made up.
import { useId } from "react";
import { inr, MONTHS } from "@/lib/format";
import type { Dash, Trend } from "@/lib/data";

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const niceMax = (m: number) => { if (m <= 0) return 1; const p = 10 ** Math.floor(Math.log10(m)); return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((x) => x * p).find((x) => x >= m) ?? 10 * p; };
const short = (v: number) => { const a = Math.abs(v); return a >= 1e7 ? `₹${(a / 1e7).toFixed(a >= 1e8 ? 0 : 1)} Cr` : a >= 1e5 ? `₹${Math.round(a / 1e5)} L` : a ? `₹${Math.round(a / 1e3)} K` : "₹0"; };

// Textured fill: a light wash with a thin line every `gap` units, in the given CSS colour variable.
function Hatch({ id, color, gap = 3 }: { id: string; color: string; gap?: number }) {
  return (
    <pattern id={id} width={gap} height={4} patternUnits="userSpaceOnUse">
      <rect width={gap} height={4} style={{ fill: color, opacity: 0.2 }} />
      <rect width={1.2} height={4} style={{ fill: color }} />
    </pattern>
  );
}

// Billed per month for the last 12 months, the selected month darker, with a least-squares trend line.
export function BilledChart({ trend, studio, month }: { trend: Trend; studio: string | null; month: string }) {
  const uid = useId().replace(/:/g, "");
  const months = trend.months.slice(-12);
  const all = studio ? trend.byStudio.find((x) => x.studio === studio)?.values : trend.firm ?? trend.months.map((_, i) => sum(trend.byStudio.map((s) => s.values[i] ?? 0)));
  const v = (all ?? trend.months.map(() => 0)).slice(-12);
  if (!months.length) return <p className="bx-empty">No billing recorded yet.</p>;
  const W = 460, H = 176, top = 22, L = 4, max = niceMax(Math.max(...v, 1)), step = (W - L * 2) / v.length, bw = Math.min(26, step * 0.62);
  const y = (x: number) => H - (x / max) * (H - top);
  const at = months.indexOf(month), sel = at >= 0 ? at : months.length - 1;
  const n = v.length, mx = (n - 1) / 2, my = sum(v) / n;
  const de = v.reduce((a, _, i) => a + (i - mx) ** 2, 0), b = de ? v.reduce((a, x, i) => a + (i - mx) * (x - my), 0) / de : 0;
  const ty = (i: number) => y(Math.max(0, my + b * (i - mx)));
  const cx = (i: number) => L + i * step + step / 2;
  return (
    <svg className="bx-chart" viewBox={`0 0 ${W} ${H + 26}`} role="img" aria-label={`Billed per month: ${months.map((m, i) => `${MONTHS[Number(m.slice(5)) - 1]} ${short(v[i])}`).join(", ")}`}>
      <defs><Hatch id={`${uid}a`} color="var(--bx-bar)" /><Hatch id={`${uid}b`} color="var(--bx-bar)" gap={2.1} /></defs>
      {[0, 0.5, 1].map((g) => <line key={g} x1={0} x2={W} y1={y(max * g)} y2={y(max * g)} className="bx-grid" />)}
      {v.map((x, i) => {
        const h = Math.max(H - y(x), x ? 2 : 0);
        return (
          <g key={months[i]}>
            <title>{`${MONTHS[Number(months[i].slice(5)) - 1]} ${months[i].slice(0, 4)}: ${inr(x)}`}</title>
            <rect x={cx(i) - bw / 2} y={H - h} width={bw} height={h} rx={1.5} fill={`url(#${uid}${i === sel ? "b" : "a"})`} />
            <text x={cx(i)} y={H + 20} textAnchor="middle" className={i === sel ? "on" : undefined}>{MONTHS[Number(months[i].slice(5)) - 1].slice(0, 3)}</text>
          </g>
        );
      })}
      <line x1={cx(0)} y1={ty(0)} x2={cx(n - 1)} y2={ty(n - 1)} className="bx-trend" />
      {sel >= 0 && <text x={Math.min(cx(sel), W - 4)} y={Math.max(12, y(v[sel]) - 8)} textAnchor={sel > n - 3 ? "end" : "middle"} className="bx-val">{short(v[sel])}</text>}
    </svg>
  );
}

const BANDS = [
  { key: "due", label: "Not yet due", test: (d: number) => d <= 0 },
  { key: "1-30", label: "1–30 days", test: (d: number) => d > 0 && d <= 30 },
  { key: "31-90", label: "31–90 days", test: (d: number) => d > 30 && d <= 90 },
  { key: "90+", label: "90+ days", test: (d: number) => d > 90 },
];

// Receivables by age band: one textured bar per band, bands past 30 days in rust, with amount and share under each.
export function AgeingChart({ open }: { open: Dash["open"] }) {
  const uid = useId().replace(/:/g, "");
  const total = sum(open.map((i) => i.balance));
  const bands = BANDS.map((b) => { const xs = open.filter((i) => b.test(i.days_overdue ?? 0)); return { ...b, n: xs.length, v: sum(xs.map((i) => i.balance)) }; });
  const W = 640, H = 170, top = 12, left = 52, max = niceMax(Math.max(...bands.map((b) => b.v), 1));
  const y = (x: number) => H - (x / max) * (H - top);
  const step = (W - left) / bands.length, bw = Math.min(54, step * 0.36);
  return (
    <svg className="bx-chart" viewBox={`0 0 ${W} ${H + 46}`} role="img" aria-label={bands.map((b) => `${b.label} ${inr(b.v)}`).join("; ")}>
      <defs><Hatch id={`${uid}a`} color="var(--bx-bar)" /><Hatch id={`${uid}r`} color="var(--bx-rust)" /></defs>
      {[0, 0.25, 0.5, 0.75, 1].map((g) => (
        <g key={g}><line x1={left} x2={W} y1={y(max * g)} y2={y(max * g)} className="bx-grid" /><text x={0} y={y(max * g) + 4}>{short(max * g)}</text></g>
      ))}
      {bands.map((b, i) => {
        const cx = left + i * step + step / 2, h = Math.max(H - y(b.v), b.v ? 3 : 0);
        return (
          <g key={b.key}>
            <title>{`${b.label}: ${inr(b.v)} · ${b.n} invoice${b.n === 1 ? "" : "s"}`}</title>
            <rect x={cx - bw / 2} y={H - h} width={bw} height={h} rx={1.5} fill={`url(#${uid}${b.key === "31-90" || b.key === "90+" ? "r" : "a"})`} />
            <text x={cx} y={H + 20} textAnchor="middle">{b.label}</text>
            <text x={cx} y={H + 37} textAnchor="middle" className="bx-strong">{b.v ? `${inr(b.v)} · ${total ? Math.round((b.v / total) * 100) : 0}%` : "₹0"}</text>
          </g>
        );
      })}
    </svg>
  );
}

// Who owes most that is late, grouped by parent client.
export function OwesBars({ open }: { open: Dash["open"] }) {
  const by = new Map<string, { v: number; n: number; oldest: number }>();
  for (const i of open) {
    if ((i.days_overdue ?? 0) <= 0) continue;
    const c = i.client_name ?? i.customer_name ?? "Unknown client";
    const x = by.get(c) ?? { v: 0, n: 0, oldest: 0 };
    x.v += i.balance; x.n++; x.oldest = Math.max(x.oldest, i.days_overdue); by.set(c, x);
  }
  const rows = [...by.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 4);
  const max = Math.max(1, ...rows.map(([, x]) => x.v));
  if (!rows.length) return <p className="bx-empty">Nothing is overdue.</p>;
  return (
    <div className="bx-hbars">
      {rows.map(([c, x]) => (
        <div key={c} className="bx-hrow" title={`${x.n} invoice${x.n === 1 ? "" : "s"} · oldest ${x.oldest} days overdue`}>
          <span className="bx-hname"><b>{c}</b><small>{x.n} invoice{x.n === 1 ? "" : "s"} · {x.oldest} days</small></span>
          <span className="bx-htrack"><i style={{ width: `${Math.max(2, (x.v / max) * 100)}%` }} /></span>
          <b className="bx-hval num">{inr(x.v)}</b>
        </div>
      ))}
    </div>
  );
}

// Still to bill by studio: the three largest and the rest together.
export function StudioBars({ studios }: { studios: { studio: string; ytb?: number; tcv: number }[] }) {
  const xs = studios.map((s) => ({ studio: s.studio, v: s.ytb ?? 0 })).filter((s) => s.v > 0).sort((a, b) => b.v - a.v);
  const head = xs.slice(0, 3), rest = xs.slice(3);
  const restV = sum(rest.map((s) => s.v));
  const max = Math.max(1, ...head.map((s) => s.v), restV);
  if (!xs.length) return <p className="bx-empty">Nothing left to bill.</p>;
  return (
    <div className="bx-hbars studio">
      {head.map((s) => (
        <div key={s.studio} className="bx-hrow"><span className="bx-hname"><b>{s.studio}</b></span>
          <span className="bx-htrack"><i style={{ width: `${(s.v / max) * 100}%` }} /></span><b className="bx-hval num">{inr(s.v)}</b></div>
      ))}
      {rest.length > 0 && (
        <div className="bx-hrow rest" title={rest.map((s) => `${s.studio} ${inr(s.v)}`).join("\n")}><span className="bx-hname"><b>{rest.length} more studio{rest.length === 1 ? "" : "s"}</b></span>
          <span className="bx-htrack"><i style={{ width: `${(restV / max) * 100}%` }} /></span><b className="bx-hval num">{inr(restV)}</b></div>
      )}
    </div>
  );
}
