/* Gedeelde hulpjes voor de Netlify Functions. Geen sleutels in dit bestand: die komen uit de
   environment variables van Netlify (MOLLIE_API_KEY, RESEND_API_KEY). */

import { getStore } from "@netlify/blobs";

const MOLLIE_API = "https://api.mollie.com/v2";
const LIVE_HOSTS = ["transferbridge.nl", "www.transferbridge.nl"];
const PAYMENT_ID = /^tr_[A-Za-z0-9]{4,40}$/;

export const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

export const originOf = req => new URL(req.url).origin;
/* Boekingsnummer: TB-1001, TB-1002, ... (doorlopend, uit Supabase) of TB-A-... (reserve als Supabase niet werkt). */
export const isRef = ref => typeof ref === "string" && /^TB-(A-[A-Z0-9]{6,12}|\d{4,9})$/.test(ref);
export const isLiveHost = origin => LIVE_HOSTS.includes(new URL(origin).hostname);
export const isLocal = origin => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
export const isPaymentId = id => typeof id === "string" && PAYMENT_ID.test(id);

/* De Mollie-sleutel, of null als online betalen uit staat.
   Een live-sleutel werkt alleen op transferbridge.nl, zodat een testversie nooit echt geld kan afschrijven. */
export function mollieKey(origin) {
  const key = process.env.MOLLIE_API_KEY || "";
  if (!/^(test|live)_[A-Za-z0-9]{20,}$/.test(key)) return null;
  if (key.startsWith("live_") && !LIVE_HOSTS.includes(new URL(origin).hostname)) return null;
  return key;
}
export const isTestKey = key => key.startsWith("test_");

/* Eén aanroep naar de Mollie API. Gooit bij een fout; de foutmelding bevat nooit de sleutel. */
export async function mollie(key, path, { method = "GET", body, idempotencyKey } = {}) {
  const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const r = await fetch(MOLLIE_API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(`Mollie ${method} ${path.split("?")[0]} gaf ${r.status}${data.detail ? `: ${data.detail}` : ""}`);
    err.status = r.status;
    throw err;
  }
  return data;
}

/* ---------- E-mail via Resend ----------
   De sleutel (RESEND_API_KEY) staat alleen in Netlify. Mails zijn platte tekst: wat een klant typt
   kan zo nooit als HTML of link in een mail terechtkomen. */
const RESEND_API = "https://api.resend.com/emails";
export const MAIL_FROM = "TransferBridge <boekingen@transferbridge.nl>";
export const mailEnabled = () => /^re_[A-Za-z0-9_]{10,}$/.test(process.env.RESEND_API_KEY || "");

/* Streng: één gewoon adres, geen komma's, spaties of hoekhaken (dus nooit meerdere ontvangers). */
export const isEmail = e => typeof e === "string" && e.length <= 200 && /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(e);

/* Stuurt één mail. Gooit bij een fout; de foutmelding bevat nooit de sleutel.
   idempotencyKey: dezelfde sleutel binnen 24 uur = Resend verstuurt de mail niet nog een keer. */
export async function sendMail({ to, subject, text, html, replyTo, idempotencyKey }) {
  if (!mailEnabled()) throw new Error("RESEND_API_KEY ontbreekt");
  if (!isEmail(to)) throw new Error("ongeldig ontvangstadres");
  const headers = { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey.slice(0, 256);
  const body = { from: MAIL_FROM, to: [to], subject: subject.replace(/[\r\n]+/g, " ").slice(0, 200), text };
  if (html) body.html = html;   // opgemaakte versie; text blijft de reserve voor mailprogramma's zonder HTML
  if (replyTo && isEmail(replyTo)) body.reply_to = replyTo;
  const r = await fetch(RESEND_API, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new Error(`Resend gaf ${r.status}${data.message ? `: ${String(data.message).slice(0, 200)}` : ""}`);
  }
}

/* ---------- Netlify Blobs ----------
   Kleine opslag bij Netlify. Werkt hij niet, dan gaat de website gewoon door (fail-open),
   zodat een storing nooit een echte boeking of betaalmelding tegenhoudt. */
const store = name => getStore({ name, consistency: "strong" });

/* Boekingsgegevens per aanvraagcode, zodat de webhook na betaling de klant kan mailen. */
export async function saveBooking(ref, data) {
  try { await store("boekingen").setJSON(ref, { ...data, created: new Date().toISOString() }); return true; }
  catch (e) { console.error(`Blobs: ${e.message}`); return false; }
}
export async function loadBooking(ref) {
  try { return typeof ref === "string" && isRef(ref) ? await store("boekingen").get(ref, { type: "json" }) : null; }
  catch (e) { console.error(`Blobs: ${e.message}`); return null; }
}

/* Teller per sleutel per tijdvak. Geeft true als de limiet is overschreden. */
export async function overLimit(name, key, limit, periodMs) {
  if (!key) return false;
  try {
    const s = store(name), k = String(key).replace(/[^0-9A-Za-z.:_-]/g, "_").slice(0, 100), slot = Math.floor(Date.now() / periodMs);
    const cur = (await s.get(k, { type: "json" })) || {};
    const n = cur.t === slot ? cur.n + 1 : 1;
    await s.setJSON(k, { t: slot, n });
    return n > limit;
  } catch (e) { console.error(`Blobs: ${e.message}`); return false; }
}

/* Laatst gemelde status per betaling (tegen herhaalde webhookmeldingen). */
export async function lastStatus(id) {
  try { return await store("mollie-webhook").get(id); } catch (e) { console.error(`Blobs: ${e.message}`); return undefined; }
}
export async function setLastStatus(id, status) {
  try { await store("mollie-webhook").set(id, status); } catch (e) { console.error(`Blobs: ${e.message}`); }
}

/* Leest de body met een maximale grootte, zodat niemand de functie met enorme verzoeken kan vullen. */
export async function readBody(req, max) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > max) throw Object.assign(new Error("te groot"), { status: 413 });
  const text = await req.text();
  if (text.length > max) throw Object.assign(new Error("te groot"), { status: 413 });
  return text;
}
