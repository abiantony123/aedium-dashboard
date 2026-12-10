import { headers, cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer, isAllowedEmail, demoMode, passHash, PASS_COOKIE, ROLE_COOKIE, dataClient } from "@/lib/supabase/server";
import { ROLES, ROLE_LABEL, ROLE_NOTE, isRole } from "@/lib/rbac";
import { AediumLockup, AediumMark } from "../logo";

export const dynamic = "force-dynamic";

async function sendLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) redirect("/login?e=email");
  if (!isAllowedEmail(email)) redirect("/login?e=denied");
  const h = await headers();
  const origin = h.get("origin") ?? `https://${h.get("host")}`;
  const sb = await supabaseServer();
  // shouldCreateUser: false keeps the dashboard invite-only (invite people in Supabase > Authentication > Users).
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback` } });
  redirect(error ? `/login?e=send` : `/login?sent=1`);
}

async function enterDemo(formData: FormData) {
  "use server";
  const need = process.env.DEMO_PASSCODE;
  const given = String(formData.get("passcode") ?? "");
  if (need && given !== need) redirect("/login?e=pass");
  const role = String(formData.get("role") ?? "admin");
  const studio = role === "project_manager" ? String(formData.get("studio") ?? "") : "";
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 14 };
  const c = await cookies();
  c.set(PASS_COOKIE, await passHash(need || "open"), opts);
  c.set(ROLE_COOKIE, encodeURIComponent(`${isRole(role) ? role : "admin"}|${studio}`), opts);
  redirect(role === "finance" ? "/#finance" : role === "employee" || role === "hr" ? "/#studios" : "/");
}

const MSG: Record<string, string> = {
  email: "Enter a valid email address.",
  denied: "This email is not on the list for this dashboard. Ask your admin for access.",
  send: "We could not send a link to that address. Check that you have been invited, then try again.",
  link: "That sign-in link has expired or was already used. Request a new one.",
  pass: "That passcode is not right.",
};

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const demo = demoMode();
  let studios: string[] = [];
  if (demo) try {
    const { sb } = await dataClient();
    const { data } = await sb.from("project_lines").select("studio").not("studio", "is", null).limit(3000);
    studios = [...new Set((data ?? []).map((r) => r.studio as string))].sort();
  } catch { /* studio list is optional */ }
  return (
    <main className="lx">
      <section className="lx-form">
        <div className="lx-inner">
          <AediumLockup />
          <h1>Sign in to the MIS</h1>
          {demo ? (
            <form action={enterDemo} className="lx-fields">
              {process.env.DEMO_PASSCODE && (
                <label className="lx-field"><span>Passcode</span>
                  <input id="passcode" name="passcode" type="password" required autoComplete="current-password" placeholder="Enter the demo passcode" /></label>
              )}
              <label className="lx-field"><span>Sign in as</span>
                <select id="role" name="role" defaultValue="admin">
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]} · {ROLE_NOTE[r]}</option>)}
                </select></label>
              {studios.length > 0 && (
                <label className="lx-field"><span>Studio <em>(project director only)</em></span>
                  <select id="studio" name="studio" defaultValue={studios[0]}>{studios.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
              )}
              <button className="lx-btn" type="submit">Continue</button>
            </form>
          ) : (
            <form action={sendLink} className="lx-fields">
              <label className="lx-field"><span>Email</span>
                <input id="email" name="email" type="email" autoComplete="email" required placeholder="name@company.com" /></label>
              <button className="lx-btn" type="submit">Continue</button>
              <p className="lx-hint">We&apos;ll email you a sign-in link for this device.</p>
            </form>
          )}
          {q.sent && <p className="lx-msg" role="status">Check your inbox for the sign-in link.</p>}
          {q.e && <p className="lx-msg err" role="alert">{MSG[q.e] ?? "Sign-in failed. Try again."}</p>}
        </div>
        <p className="lx-foot">Aedium MIS · Order book, billing and collections{demo ? " · Demo" : ""}</p>
      </section>
      <aside className="lx-art" aria-hidden>
        <svg viewBox="0 0 800 1000" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="lxSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2622" /><stop offset="1" stopColor="#4a4038" /></linearGradient>
            <linearGradient id="lxCol" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#8f7f6b" /><stop offset=".35" stopColor="#e9dcc6" /><stop offset=".6" stopColor="#d6c6ac" /><stop offset="1" stopColor="#6e604f" />
            </linearGradient>
            <linearGradient id="lxShade" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".55" /></linearGradient>
            <linearGradient id="lxSun" x1="0" y1="0" x2="1" y2=".6"><stop offset="0" stopColor="#ffd9a0" stopOpacity=".35" /><stop offset=".55" stopColor="#ffd9a0" stopOpacity="0" /></linearGradient>
            <linearGradient id="lxCast" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#000" stopOpacity=".5" /><stop offset="1" stopColor="#000" stopOpacity="0" /></linearGradient>
            <linearGradient id="lxFade" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".6" /></linearGradient>
            <pattern id="lxFlute" width="18" height="10" patternUnits="userSpaceOnUse"><rect width="9" height="10" fill="#000" opacity=".07" /></pattern>
            <filter id="lxGrain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch" /><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .18 0" /></filter>
          </defs>
          <rect width="800" height="1000" fill="url(#lxSky)" />
          {[40, 300, 560].map((x) => (
            <g key={x}>
              <rect x={x + 200} y="0" width="70" height="1000" fill="url(#lxCast)" />
              <rect x={x} y="0" width="200" height="1000" fill="url(#lxCol)" />
              <rect x={x} y="0" width="200" height="1000" fill="url(#lxFlute)" />
              <rect x={x - 22} y="760" width="244" height="34" rx="4" fill="#d9caaf" />
              <rect x={x - 34} y="794" width="268" height="40" rx="4" fill="#c7b697" />
              <rect x={x - 44} y="834" width="288" height="166" fill="#b5a382" />
            </g>
          ))}
          <rect width="800" height="1000" fill="url(#lxShade)" />
          <rect width="800" height="1000" fill="url(#lxSun)" />
          <rect width="800" height="1000" fill="url(#lxFade)" />
          <rect width="800" height="1000" filter="url(#lxGrain)" />
        </svg>
        <div className="lx-art-brand"><AediumMark size={26} /><span>AEDIUM</span></div>
        <blockquote>
          <p>One live view of every project, stage and invoice.</p>
          <cite>Aedium Design · Management information system</cite>
        </blockquote>
      </aside>
    </main>
  );
}
