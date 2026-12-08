/* Gedeelde hulpjes voor de Netlify Functions. Geen sleutels in dit bestand: die komen uit de
   environment variables van Netlify (MOLLIE_API_KEY). */

const MOLLIE_API = "https://api.mollie.com/v2";
const LIVE_HOSTS = ["transferbridge.nl", "www.transferbridge.nl"];
const PAYMENT_ID = /^tr_[A-Za-z0-9]{4,40}$/;

export const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

export const originOf = req => new URL(req.url).origin;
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

/* Bewaart een inzending in Netlify Forms (zelfde plek als de aanvragen van de website). */
export async function saveForm(origin, formName, fields) {
  const body = new URLSearchParams({ "form-name": formName, "bot-field": "", ...fields });
  const r = await fetch(origin + "/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(10000)
  });
  if (r.status < 200 || r.status > 299) throw new Error(`Netlify Forms gaf ${r.status}`);   // ook een doorverwijzing telt als niet opgeslagen
}

/* Leest de body met een maximale grootte, zodat niemand de functie met enorme verzoeken kan vullen. */
export async function readBody(req, max) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > max) throw Object.assign(new Error("te groot"), { status: 413 });
  const text = await req.text();
  if (text.length > max) throw Object.assign(new Error("te groot"), { status: 413 });
  return text;
}
