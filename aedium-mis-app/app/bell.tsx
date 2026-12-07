"use client";
import { useEffect, useRef, useState } from "react";
import { timeOf, niceDate } from "@/lib/format";
import { readNotifications } from "./actions";

type Note = { id: number; title: string; body: string | null; tab: string | null; created_at: string; read_at: string | null };

// In-app notifications per role (email notifications come with the Outlook connection).
// Closes like the other pop-ups: Esc (focus back on the bell), a click outside, or picking an item.
export default function Bell({ notes }: { notes: Note[] }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const unread = notes.filter((n) => !n.read_at);
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>("a, [tabindex]")?.focus();
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="bell" ref={wrap}>
      <button ref={btn} type="button" className="icon" title="Notifications" aria-label={`Notifications${unread.length ? `, ${unread.length} unread` : ""}`} aria-expanded={open} aria-haspopup="dialog"
        onClick={() => { setOpen(!open); if (!open && unread.length) void readNotifications(unread.map((n) => n.id)); }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unread.length > 0 && <i className="badge" />}
      </button>
      {open && (
        <div ref={pop} className="bell-pop card" role="dialog" aria-label="Notifications">
          <h2>Notifications</h2>
          {notes.length ? notes.map((n) => (
            <a key={n.id} className={`bell-item${n.read_at ? "" : " new"}`} href={`#${n.tab ?? "brief"}`} onClick={() => setOpen(false)}>
              <b>{n.title}</b>{n.body && <small>{n.body}</small>}<span>{niceDate(n.created_at)} {timeOf(n.created_at)}</span>
            </a>
          )) : <div className="empty" tabIndex={-1}>Nothing new.</div>}
        </div>
      )}
    </div>
  );
}
