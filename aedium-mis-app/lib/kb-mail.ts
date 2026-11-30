// Original PO PDFs from Outlook (pilot, personal Microsoft account). The Cowork agent stages a PO from an email
// but its Microsoft 365 connector returns attachments as text only, so the file never reaches the MIS. This pulls
// the attachment bytes with Microsoft Graph (delegated Mail.Read) for every approved email PO that has no PDF,
// and saves it into the OneDrive PO folder, named so the folder sync attaches it.
// Sign-in: device code flow, once (`npm run kb-sync -- --login`); the refresh token stays in a local file that is
// git-ignored. Needs KB_GRAPH_CLIENT_ID: an app registration for personal Microsoft accounts with Mail.Read.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./supabase/server";

const AUTH = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPE = "offline_access Mail.Read";
export const TOKEN_FILE = join(process.cwd(), ".kb-graph-token.json");
const clientId = () => process.env.KB_GRAPH_CLIENT_ID?.trim() || "";
export const mailPullOn = () => !!clientId() && existsSync(TOKEN_FILE);

async function post(path: string, body: Record<string, string>) {
  const r = await fetch(`${AUTH}/${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  return { ok: r.ok, j: await r.json().catch(() => ({})) as Record<string, string> };
}

// One-time sign-in: prints a code to enter at microsoft.com/devicelogin, then stores the refresh token.
export async function deviceLogin(log: (s: string) => void) {
  if (!clientId()) throw new Error("Set KB_GRAPH_CLIENT_ID in .env.local first (see cowork/po-intake/RUNBOOK.md, PDF capture).");
  const d = await post("devicecode", { client_id: clientId(), scope: SCOPE });
  if (!d.ok) throw new Error(`Sign-in could not start: ${d.j.error_description ?? d.j.error ?? "unknown error"}`);
  log(d.j.message);
  const until = Date.now() + Number(d.j.expires_in ?? 900) * 1000;
  let wait = Number(d.j.interval ?? 5) * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, wait));
    const t = await post("token", { client_id: clientId(), grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: d.j.device_code });
    if (t.ok) { await writeFile(TOKEN_FILE, JSON.stringify({ refresh_token: t.j.refresh_token }), { mode: 0o600 }); return; }
    if (t.j.error === "slow_down") wait += 5000;
    else if (t.j.error !== "authorization_pending") throw new Error(`Sign-in failed: ${t.j.error_description ?? t.j.error}`);
  }
  throw new Error("Sign-in timed out. Run --login again.");
}

async function accessToken(): Promise<string> {
  const { refresh_token } = JSON.parse(await readFile(TOKEN_FILE, "utf8")) as { refresh_token: string };
  const t = await post("token", { client_id: clientId(), grant_type: "refresh_token", refresh_token, scope: SCOPE });
  if (!t.ok) throw new Error(`Outlook sign-in expired (${t.j.error ?? "error"}). Run: npm run kb-sync -- --login`);
  if (t.j.refresh_token) await writeFile(TOKEN_FILE, JSON.stringify({ refresh_token: t.j.refresh_token }), { mode: 0o600 });
  return t.j.access_token;
}

type Att = { id: string; name: string; contentType: string | null; size: number; isInline: boolean; "@odata.type": string; contentBytes?: string };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const safe = (s: string) => s.replace(/[<>:"/\\|?*]+/g, "-").trim();

export type MailReport = { saved: string[]; noPdf: string[]; failed: string[] };

// Approved POs that came from email and still have no PDF → save the email's PDF attachment into <root>/PO/<Client>/.
export async function pullEmailPdfs(sb: Db, root: string): Promise<MailReport> {
  const rep: MailReport = { saved: [], noPdf: [], failed: [] };
  const { data: rows, error } = await sb.from("po_inbox").select("po_id,message_id,attachment_name,file_path,purchase_orders!po_inbox_po_id_fkey(po_number,version,status,client_name)")
    .eq("source", "mailbox").not("po_id", "is", null).is("file_path", null);
  if (error) throw new Error(error.message);
  type Row = { po_id: number; message_id: string; attachment_name: string | null; purchase_orders: { po_number: string; version: number; status: string; client_name: string | null } | null };
  const todo = ((rows ?? []) as unknown as Row[]).filter((r) => r.purchase_orders?.status === "approved");
  if (!todo.length) return rep;
  const token = await accessToken();
  const graph = async <T>(messageId: string, rest: string): Promise<T> => {
    const r = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}${rest}`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`Graph ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return r.json() as Promise<T>;
  };
  for (const r of todo) {
    const po = r.purchase_orders!, label = `${po.po_number} v${po.version}`;
    try {
      const out = join(root, "PO", safe(po.client_name ?? "Unknown client"), `${safe(po.po_number)} v${po.version}.pdf`);
      if (existsSync(out)) continue;                       // already saved; the folder sync attaches it
      const list = await graph<{ value: Att[] }>(r.message_id, "/attachments?$select=id,name,contentType,size,isInline");
      const pdfs = list.value.filter((a) => a["@odata.type"] === "#microsoft.graph.fileAttachment" && !a.isInline && (/pdf/i.test(a.contentType ?? "") || /\.pdf$/i.test(a.name)));
      if (!pdfs.length) { rep.noPdf.push(`${label}: the email has no PDF attachment`); continue; }
      // The attachment the agent recorded, else the one naming the PO number, else the largest.
      const pick = pdfs.find((a) => a.name === r.attachment_name) ?? pdfs.find((a) => norm(a.name).includes(norm(po.po_number))) ?? [...pdfs].sort((a, b) => b.size - a.size)[0];
      const full = await graph<Att>(r.message_id, `/attachments/${encodeURIComponent(pick.id)}`);
      const bytes = Buffer.from(full.contentBytes ?? "", "base64");
      if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error(`${pick.name} is not a PDF`);
      await mkdir(join(out, ".."), { recursive: true });
      await writeFile(out, bytes);
      rep.saved.push(`${label} ← ${pick.name}`);
    } catch (e) { rep.failed.push(`${label}: ${e instanceof Error ? e.message : e}`); }
  }
  return rep;
}
