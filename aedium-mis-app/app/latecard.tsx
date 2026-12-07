"use client";
// Brief › Receivables ageing: one stacked bar of what is outstanding by age (not yet due → 90+), a legend with the
// amount and share of each band, then who owes most that is late. Same Zoho Books open invoices as Cash › Receivables.
// A bar, not a donut: one band is usually most of the total, and a bar keeps the small bands readable.
import { inr } from "@/lib/format";
import type { Dash } from "@/lib/data";

const SEGS = [
  { key: "due", label: "Not yet due", test: (d: number) => d <= 0, color: "var(--age0)" },
  { key: "1-30", label: "1–30 days", test: (d: number) => d > 0 && d <= 30, color: "var(--age1)" },
  { key: "31-90", label: "31–90 days", test: (d: number) => d > 30 && d <= 90, color: "var(--age2)" },
  { key: "90+", label: "90+ days", test: (d: number) => d > 90, color: "var(--age3)" },
];

export default function LateCard({ open, sample }: { open: Dash["open"]; sample: boolean }) {
  const total = open.reduce((a, i) => a + i.balance, 0);
  const late = open.filter((i) => i.days_overdue > 0);
  const lateTotal = late.reduce((a, i) => a + i.balance, 0);
  const segs = SEGS.map((s) => { const xs = open.filter((i) => s.test(i.days_overdue)); return { ...s, n: xs.length, v: xs.reduce((a, i) => a + i.balance, 0) }; });
  // Grouped by parent client (e.g. a hospital group), so one row can cover several billed customers.
  const byClient = new Map<string, { v: number; n: number; oldest: number }>();
  for (const i of late) {
    const c = i.client_name ?? i.customer_name ?? "Unknown client";
    const x = byClient.get(c) ?? { v: 0, n: 0, oldest: 0 };
    x.v += i.balance; x.n++; x.oldest = Math.max(x.oldest, i.days_overdue); byClient.set(c, x);
  }
  const clients = [...byClient.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 3);
  const max = Math.max(1, ...clients.map(([, x]) => x.v));
  const share = (v: number) => (total ? `${Math.round((v / total) * 100)}%` : "0%");
  const allLate = total > 0 && lateTotal >= total;
  const src = `${open.length} invoice${open.length === 1 ? "" : "s"} · Zoho Books${sample ? " sample" : ""}`;

  return (
    <section className="card lr">
      <div className="lr-h"><h2>Receivables ageing</h2><a className="lr-link" href="#cash/receivables">Open Cash →</a></div>
      <div className="lr-big num">{inr(total)} <small>{allLate ? `all past due · ${src}` : `${inr(lateTotal)} past due · ${src}`}</small></div>
      {total > 0 ? (
        <>
          <div className="lr-bar" role="img" aria-label={segs.filter((s) => s.v).map((s) => `${s.label} ${inr(s.v)}, ${share(s.v)}`).join("; ")}>
            {segs.filter((s) => s.v > 0).map((s) => (
              <i key={s.key} style={{ width: `${(s.v / total) * 100}%`, background: s.color }} title={`${s.label}: ${inr(s.v)} · ${share(s.v)} · ${s.n} invoice${s.n === 1 ? "" : "s"}`} />
            ))}
          </div>
          <ul className="lr-bands">
            {segs.map((s) => (
              <li key={s.key} className={s.v ? "" : "zero"}>
                <span><i style={{ background: s.color }} />{s.label}</span>
                <b className="num">{s.v ? inr(s.v) : "₹0"}{s.v ? <small> · {share(s.v)}</small> : null}</b>
              </li>
            ))}
          </ul>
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
