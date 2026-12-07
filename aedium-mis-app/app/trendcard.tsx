"use client";
// Brief › Trend + decisions (design "Trend + decisions card · build-ready"). One card, two tabs:
//   Trend: monthly billing for the last 12 months (stage billed dates in the master tracker) with a least-squares
//          trend line, 12 / 6 / 3-month range, clickable months, high / low marks, three small multiples and a
//          details panel for the selected month.
//   Three decisions: the brief's three decision cards (picked by rules, worded from the findings).
// Hide / Show collapses it to one line; the choice is remembered on this device.
import { useEffect, useMemo, useState } from "react";
import type { Trend } from "@/lib/data";

export type Decision = { key: string; tag: string; tone: string; meta: string; title: string; body: string; href: string; action: string };
type Series = { key: string; label: string; values: number[]; color: string };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mLabel = (m: string) => `${MON[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
const mLong = (m: string) => `${MON[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
// Least-squares line through (i, v[i]).
function fit(v: number[]) {
  const n = v.length, mx = (n - 1) / 2, my = n ? sum(v) / n : 0;
  let nu = 0, de = 0; v.forEach((y, i) => { nu += (i - mx) * (y - my); de += (i - mx) ** 2; });
  const b = de ? nu / de : 0;
  return { b, at: (i: number) => my + b * (i - mx) };
}
const money = (v: number) => { const a = Math.abs(v); return a >= 1e7 ? `₹${(a / 1e7).toFixed(2)} Cr` : `₹${(a / 1e5).toFixed(1)} L`; };
const slope = (b: number) => `${b >= 0 ? "+" : "−"}${money(b)} a month`;
const niceMax = (m: number) => { if (m <= 0) return 1; const p = 10 ** Math.floor(Math.log10(m)); return [1, 1.5, 2, 2.5, 4, 5, 6, 8, 10].map((x) => x * p).find((x) => x >= m) ?? 10 * p; };
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

export default function TrendCard({ trend, studio, decisions }: { trend: Trend; studio: string | null; decisions: Decision[] }) {
  const [tab, setTab] = useState<"trend" | "dec">("trend");
  const [hidden, setHidden] = useState(false);
  const [rng, setRng] = useState<12 | 6 | 3>(12);
  const [serKey, setSerKey] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => { if (store.get("aedium.trendcard.hidden") === "1") setHidden(true); }, []);
  const toggleHide = () => { setHidden((h) => { store.set("aedium.trendcard.hidden", h ? "0" : "1"); return !h; }); };

  // Series: a picked studio vs the rest of the firm vs the whole firm; with no studio, the firm vs its two biggest studios.
  const series = useMemo<Series[]>(() => {
    const st = (name: string) => trend.byStudio.find((x) => x.studio === name)?.values ?? trend.months.map(() => 0);
    const out: Series[] = [];
    const focus = studio ?? trend.byStudio.find((x) => x.studio !== "Unassigned")?.studio ?? null;
    if (focus) out.push({ key: "studio", label: focus, values: st(focus), color: "#E0457B" });
    if (trend.firm) {
      if (focus) { const own = st(focus); out.push({ key: "rest", label: "Rest of firm", values: trend.firm.map((v, i) => Math.max(0, v - own[i])), color: "var(--blue-soft)" }); }
      out.push({ key: "firm", label: "Whole firm", values: trend.firm, color: focus ? "var(--green)" : "#E0457B" });
    }
    return out;
  }, [trend, studio]);
  // Light theme: each series keeps its own colour (as before). Dark theme: lime marks whatever is being charted and
  // the other cards are slate. light-dark() picks per theme, so nothing here needs to know the theme.
  const selC = (c: string) => `light-dark(${c}, var(--hl, #D6FD3A))`, quiet = (c: string) => `light-dark(${c}, var(--hl3, #A3ABBD))`;
  const ser = series.find((x) => x.key === serKey) ?? series[0];
  if (!ser) return null;

  const off = 12 - rng;
  const v = ser.values.slice(off), lab = trend.months.slice(off), n = v.length;
  const si = sel == null || sel < off ? n - 1 : sel - off;
  const f = fit(v), f12 = fit(ser.values);
  const max = niceMax(Math.max(...v, 1) * 1.1);
  const W = 1000, H = 260, P = { l: 64, r: 24, t: 30, b: 28 };
  const x = (i: number) => P.l + (n === 1 ? 0 : (i * (W - P.l - P.r)) / (n - 1));
  const y = (val: number) => P.t + (H - P.t - P.b) * (1 - val / max);
  const pct = (px: number) => `${((px / W) * 100).toFixed(2)}%`;
  const line = v.map((val, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(val).toFixed(1)}`).join(" ");
  const area = `${line} L${x(n - 1).toFixed(1)} ${y(0).toFixed(1)} L${x(0).toFixed(1)} ${y(0).toFixed(1)} Z`;
  const fitPath = `M${x(0).toFixed(1)} ${y(Math.max(0, f.at(0))).toFixed(1)} L${x(n - 1).toFixed(1)} ${y(Math.max(0, f.at(n - 1))).toFixed(1)}`;
  const lo = v.indexOf(Math.min(...v)), hi = v.indexOf(Math.max(...v));
  const up = f.b >= 0;
  const cur = v[si], prevAbs = off + si - 1, prev = prevAbs >= 0 ? ser.values[prevAbs] : null;
  const mom = prev ? ((cur - prev) / prev) * 100 : null;
  const res = cur - f.at(si);
  const firmVals = trend.firm;
  const share = ser.key !== "firm" && firmVals && firmVals[off + si] ? Math.round((cur / firmVals[off + si]) * 100) : null;
  let rises = 0; for (let i = n - 1; i > 0 && v[i] > v[i - 1]; i--) rises++;
  let falls = 0; for (let i = n - 1; i > 0 && v[i] < v[i - 1]; i--) falls++;
  const span = `${rng} months`;
  const note = `${ser.label} is trending ${up ? "up" : "down"} ${slope(f.b).slice(1)} over the last ${span}. High ${mLabel(lab[hi])} (${money(v[hi])}), low ${mLabel(lab[lo])} (${money(v[lo])}).${rises >= 2 ? ` Billing has risen ${rises} months in a row.` : falls >= 2 ? ` Billing has fallen ${falls} months in a row.` : ""}${rng !== 12 && Math.sign(f12.b) !== Math.sign(f.b) ? ` The 12-month trend points the other way (${slope(f12.b)}).` : ""}`;
  const half = fit(ser.values.slice(6));
  const stats = [
    { l: `${span} total`, v: money(sum(v)) },
    { l: "Monthly average", v: money(sum(v) / n) },
    { l: `Trend, ${span}`, v: slope(f.b), tone: f.b >= 0 ? "tc-good" : "tc-warn" },
    rng === 12 ? { l: "Trend, last 6 months", v: slope(half.b), tone: half.b >= 0 ? "tc-good" : "tc-warn" } : { l: "Trend, 12 months", v: slope(f12.b), tone: f12.b >= 0 ? "tc-good" : "tc-warn" },
    { l: "High · low", v: `${mLabel(lab[hi])} · ${mLabel(lab[lo])}` },
  ];
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => { const val = max * t; return { t: val === 0 ? "₹0" : val >= 1e7 ? `₹${(val / 1e7).toFixed(1)} Cr` : `₹${Math.round(val / 1e5)} L`, top: y(val) }; });
  const spark = (vals: number[]) => {
    const mx = Math.max(...vals, 1) * 1.1, gx = (i: number) => 2 + (i * 296) / Math.max(1, vals.length - 1), gy = (val: number) => 4 + 52 * (1 - val / mx), ff = fit(vals);
    return { path: vals.map((val, i) => `${i ? "L" : "M"}${gx(i).toFixed(1)} ${gy(val).toFixed(1)}`).join(" "), fit: `M${gx(0)} ${gy(Math.max(0, ff.at(0))).toFixed(1)} L${gx(vals.length - 1)} ${gy(Math.max(0, ff.at(vals.length - 1))).toFixed(1)}`, b: ff.b };
  };
  const scopeLabel = studio ?? (series[0].key === "studio" ? `${series[0].label} (largest studio)` : ser.label);
  const collapsed = `Hidden. ${ser.label} billed ${money(ser.values[11])} in ${mLong(trend.months[11])}; 12-month trend ${slope(f12.b)}. ${decisions.length} decision${decisions.length === 1 ? "" : "s"} pending.`;

  return (
    <section className="card tc" aria-label="Trend and decisions">
      <div className="tc-top">
        <div className="tc-tabs" role="tablist" aria-label="Panel view">
          <button type="button" role="tab" aria-selected={tab === "trend"} className={tab === "trend" ? "on" : undefined} onClick={() => { setTab("trend"); setHidden(false); }}>Trend</button>
          <button type="button" role="tab" aria-selected={tab === "dec"} className={tab === "dec" ? "on" : undefined} onClick={() => { setTab("dec"); setHidden(false); }}>Three decisions <span className="tc-n">{decisions.length}</span></button>
        </div>
        <span className="tc-sel">{scopeLabel} · {mLong(trend.months[0])} to {mLong(trend.months[11])} · follows the studio selected above</span>
        <button type="button" className="tc-hide" aria-expanded={!hidden} onClick={toggleHide}>{hidden ? "Show ▾" : "Hide ▴"}</button>
      </div>

      {hidden && <p className="tc-collapsed">{collapsed}</p>}

      {!hidden && tab === "trend" && (
        <div className="tc-body">
          <div className="tc-main">
            <div className="tc-head">
              <span className="tc-title">{ser.label} billing trend</span>
              <div className="tc-range" role="radiogroup" aria-label="Range">
                {([12, 6, 3] as const).map((r) => <button key={r} type="button" role="radio" aria-checked={rng === r} className={rng === r ? "on" : undefined} onClick={() => setRng(r)}>{r} months</button>)}
              </div>
              <span className={`tc-verdict ${up ? "tc-good" : "tc-warn"}`}>{up ? "▲ Trending up" : "▼ Trending down"} {slope(f.b).slice(1)} over {span}</span>
            </div>
            <div className="tc-chart" style={{ ["--h" as string]: `${H}px` }}>
              {ticks.map((t) => <div key={t.t} className="tc-grid" style={{ top: `${(t.top / H) * 100}%` }}><span>{t.t}</span></div>)}
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${ser.label} monthly billing, last ${span}, with trend line`}>
                <defs><linearGradient id="tcFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: selC(ser.color) }} stopOpacity="0.38" /><stop offset="1" style={{ stopColor: selC(ser.color) }} stopOpacity="0.02" /></linearGradient></defs>
                <path d={area} fill="url(#tcFill)" />
                <path d={line} fill="none" style={{ stroke: selC(ser.color) }} strokeWidth="3" vectorEffect="non-scaling-stroke" />
                <path d={fitPath} fill="none" stroke="var(--fit)" strokeWidth="2.5" strokeDasharray="8 6" vectorEffect="non-scaling-stroke" />
              </svg>
              <div className="tc-selline" style={{ left: pct(x(si)), top: `${(P.t / H) * 100}%`, bottom: `${(P.b / H) * 100}%` }} />
              {(lo === hi ? [{ i: hi, t: `High ${money(v[hi])}`, c: "tc-good" }] : [{ i: lo, t: `Low ${money(v[lo])}`, c: "tc-bad" }, { i: hi, t: `High ${money(v[hi])}`, c: "tc-good" }]).map((m) => (
                <div key={m.t} className={`tc-mark${m.i === 0 ? " edge-l" : m.i === n - 1 ? " edge-r" : ""}`} style={{ left: pct(x(m.i)), top: `${(y(v[m.i]) / H) * 100}%` }}><span className={m.c}>{m.t}</span></div>
              ))}
              {v.map((val, i) => (
                <button key={lab[i]} type="button" className={`tc-pt${i === si ? " on" : ""}`} style={{ left: pct(x(i)), top: `${(y(val) / H) * 100}%`, ["--c" as string]: ser.color }}
                  aria-label={`${mLabel(lab[i])}: ${money(val)}`} title={`${mLabel(lab[i])}: ${money(val)}`} aria-pressed={i === si} onClick={() => setSel(off + i)} />
              ))}
              {lab.map((m, i) => <span key={m} className="tc-x" style={{ left: pct(x(i)) }}>{mLabel(m)}</span>)}
            </div>
            {series.length > 1 && (
              <div className="tc-mults">
                {series.map((s) => {
                  const vv = s.values.slice(off), sp = spark(vv), on = s.key === ser.key;
                  return (
                    <button key={s.key} type="button" className={`tc-mult${on ? " on" : ""}`} style={{ ["--c" as string]: s.color }} aria-pressed={on} onClick={() => setSerKey(s.key)}>
                      <span className="tc-mt"><span>{s.label}</span><span className={sp.b >= 0 ? "tc-good" : "tc-warn"}>{slope(sp.b)}</span></span>
                      <span className="tc-mv num">{money(sum(vv))} <small>in range</small></span>
                      <svg viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true"><path d={sp.path} fill="none" style={{ stroke: on ? selC(s.color) : quiet(s.color) }} strokeWidth="2" vectorEffect="non-scaling-stroke" /><path d={sp.fit} fill="none" stroke="var(--fit)" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" /></svg>
                    </button>
                  );
                })}
              </div>
            )}
            <p className="tc-foot">Click a point for that month. Pick a range to refit the trend line{series.length > 1 ? ". Pick a card to chart it above" : ""}. Source: master tracker, billing stages · high confidence.</p>
          </div>
          <aside className="tc-aside" aria-label="Selected month">
            <div className="tc-box">
              <div className="tc-dm">{mLabel(lab[si]).toUpperCase()} · {ser.label.toUpperCase()}</div>
              <div className="tc-dv num">{money(cur)}</div>
              <div className={`tc-mom ${mom == null ? "" : mom >= 0 ? "tc-good" : "tc-bad"}`}>{mom == null ? (prev === 0 ? "Nothing billed the month before" : "No earlier month in the data") : `${mom >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(mom))}% vs ${mLabel(trend.months[prevAbs])}`}</div>
              <div className="tc-dsub">{money(Math.abs(res))} {res >= 0 ? "above" : "below"} the trend line</div>
              {share != null && <div className="tc-dsub">{share}% of firm billing this month</div>}
            </div>
            <div className="tc-box tc-stats">
              {stats.map((k) => <div key={k.l}><span>{k.l}</span><span className={k.tone ?? ""}>{k.v}</span></div>)}
            </div>
            <p className="tc-note">{note}</p>
          </aside>
        </div>
      )}

      {!hidden && tab === "dec" && (
        <div className="tc-decs">
          {decisions.map((d) => (
            <article key={d.key} className="tc-dec">
              <div className="tc-dect"><span className={`tag ${d.tone}`}>{d.tag}</span><span>{d.meta}</span></div>
              <h3>{d.title}</h3>
              <p>{d.body}</p>
              <a className="pill solid" href={d.href}>{d.action}</a>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
