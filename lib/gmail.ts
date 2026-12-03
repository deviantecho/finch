import { parseBankAlert, toGmailAlert, type GmailAlert } from "./bank-alert";
import { validDate } from "./finance";

export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_SCAN_LIMIT = 100;
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me/";
const ALERT_LABEL = "Finch";
const PAGE_SIZE = 5;
const MAX_PART_LENGTH = 75_000;

type GmailPart = {
  mimeType?: string;
  filename?: string;
  headers?: { name?: string; value?: string }[];
  body?: { data?: string };
  parts?: GmailPart[];
};
type Message = { id?: string; labelIds?: string[]; payload?: GmailPart };

export type GmailAlertScan = { alerts: GmailAlert[]; scanned: number; skipped: number; limited: boolean };

function decodePart(data: string | undefined): string | null {
  if (!data || data.length > MAX_PART_LENGTH) return null;
  try {
    const binary = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
  } catch { return null; }
}

function plainText(html: string) {
  const entities: Record<string, string> = { amp: "&", nbsp: " ", rupee: "₹", apos: "'", quot: '"', lt: "<", gt: ">", ndash: "-", mdash: "-" };
  // Convert text without constructing a DOM or loading resources referenced in the email.
  return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\b[^>]*>|<\/(?:p|div|tr|li|h[1-6])\s*>/gi, "\n").replace(/<[^>]*>/g, " ")
    .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (_, value: string) => {
      if (!value.startsWith("#")) return entities[value.toLowerCase()] ?? " ";
      const code = value.toLowerCase().startsWith("#x") ? parseInt(value.slice(2), 16) : Number(value.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    });
}

function messageBody(part: GmailPart, type: "text/plain" | "text/html", depth = 0): string | null {
  if (part.filename || depth > 5) return null;
  if (part.mimeType === type) return decodePart(part.body?.data);
  if (!part.mimeType?.startsWith("multipart/") || !Array.isArray(part.parts)) return null;
  for (const child of part.parts.slice(0, 25)) {
    const body = messageBody(child, type, depth + 1);
    if (body) return body;
  }
  return null;
}

function header(part: GmailPart, key: string) {
  return part.headers?.find(item => item.name?.toLowerCase() === key)?.value ?? "";
}

function gmailRange(month: string) {
  if (!validDate(month + "-01") || month.length !== 7) throw new Error("Choose a valid month for the scan.");
  const first = Date.parse(month + "-01T00:00:00+05:30") / 1000;
  const last = new Date(month + "-01T12:00:00Z");
  last.setUTCMonth(last.getUTCMonth() + 1);
  const end = Date.parse(last.toISOString().slice(0, 10) + "T00:00:00+05:30") / 1000;
  return "after:" + (first - 1) + " before:" + end;
}

/** Uses the supplied short-lived token in the browser and only fetches bodies from the Finch label. */
export async function scanGmailAlerts(token: string, month: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<GmailAlertScan> {
  const range = gmailRange(month);
  async function get<T>(path: string, query?: URLSearchParams, allowMissing = false): Promise<T | null> {
    const url = new URL(path, GMAIL_API);
    if (query) url.search = query.toString();
    const response = await fetcher(url, {
      headers: { Authorization: "Bearer " + token }, credentials: "omit", cache: "no-store", redirect: "error",
      referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (response.status === 404 && allowMissing) return null;
    if (response.status === 401 || response.status === 403) throw new Error("Gmail access was unavailable. Reconnect the Google account that has your bank alerts.");
    if (response.status === 429) throw new Error("Gmail limited this scan. Wait a moment and try again.");
    if (!response.ok) throw new Error("Gmail could not complete the scan. Try again.");
    return await response.json() as T;
  }

  const labels = await get<{ labels?: { id: string; name: string; type: string }[] }>("labels", new URLSearchParams({ fields: "labels(id,name,type)" }));
  const label = labels?.labels?.find(item => item.type === "user" && item.name === ALERT_LABEL && /^[a-z0-9_-]{1,100}$/i.test(item.id));
  if (!label) throw new Error("Create a Gmail label named Finch and apply it to your bank transaction alerts first.");
  const list = await get<{ messages?: { id: string }[]; nextPageToken?: string }>("messages", new URLSearchParams({
    labelIds: label.id, q: range, maxResults: String(GMAIL_SCAN_LIMIT), includeSpamTrash: "false",
    fields: "messages(id),nextPageToken",
  }));
  const ids = [...new Set(list?.messages?.map(message => message.id).filter(id => /^[a-z0-9_-]{1,100}$/i.test(id)))].slice(0, GMAIL_SCAN_LIMIT);
  const alerts: GmailAlert[] = [];
  for (let index = 0; index < ids.length; index += PAGE_SIZE) {
    const results = await Promise.all(ids.slice(index, index + PAGE_SIZE).map(async id => {
      const message = await get<Message>("messages/" + id, new URLSearchParams({ format: "full", fields: "id,labelIds,payload" }), true);
      // The label can change between listing and reading a message.
      if (!message?.payload || message.id !== id || !message.labelIds?.includes(label.id)) return null;
      const from = header(message.payload, "from");
      const sender = (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
      if (sender.length > 160 || !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(sender)) return null;
      const body = messageBody(message.payload, "text/plain");
      const html = body ? null : messageBody(message.payload, "text/html");
      const parsed = parseBankAlert(body ?? (html ? plainText(html) : ""), header(message.payload, "subject"));
      if (!parsed || parsed.date.slice(0, 7) !== month) return null;
      return toGmailAlert(parsed, sender, id);
    }));
    alerts.push(...results.filter(alert => alert !== null));
  }
  return { alerts, scanned: ids.length, skipped: ids.length - alerts.length, limited: Boolean(list?.nextPageToken) };
}
