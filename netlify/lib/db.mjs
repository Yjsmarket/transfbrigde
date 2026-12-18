/* Supabase: database met de boekingen, voor het beheerportaal (/beheer).
   - De GEHEIME sleutel (SUPABASE_SECRET_KEY) staat alleen in Netlify en wordt alleen hier op de server gebruikt.
   - De openbare sleutel (publishable) mag in de code: daarmee kun je alleen inloggen, niet bij de boekingen.
     De tabellen zijn in Supabase afgesloten (row level security, geen rechten voor anon/authenticated).
   - Fail-open: werkt Supabase niet, dan gaan boekingen, betalingen en mails gewoon door. */
import { legKinds, legUtc } from "../../js/pricing.js";

export const SB_URL = (process.env.SUPABASE_URL || "https://bujyhoxicuppadjerpet.supabase.co").replace(/\/+$/, "");
export const SB_PUBLIC = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_Ufo2sCX0poiTFvffOLUFwQ_TaYhN9pS";

/* De geheime sleutel, of null als hij ontbreekt of er vreemd uitziet. Nieuwe sleutel (sb_secret_) of oude service_role (JWT). */
export function secretKey() {
  const k = (process.env.SUPABASE_SECRET_KEY || "").trim();
  return /^sb_secret_[A-Za-z0-9_-]{20,}$/.test(k) || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(k) ? k : null;
}
export const dbEnabled = () => !!secretKey();

/* Eén aanroep naar de database (PostgREST) met de geheime sleutel. Gooit bij een fout; de melding bevat nooit de sleutel. */
export async function rest(path, { method = "GET", body, prefer, timeout = 8000 } = {}) {
  const key = secretKey();
  if (!key) throw new Error("SUPABASE_SECRET_KEY ontbreekt");
  const headers = { apikey: key, Accept: "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;   // alleen de oude sleutel is een JWT
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  const text = await r.text();
  if (!r.ok) {
    let msg = ""; try { msg = JSON.parse(text).message || ""; } catch (_) {}
    throw Object.assign(new Error(`Supabase ${method} ${path.split("?")[0]} gaf ${r.status}${msg ? `: ${String(msg).slice(0, 200)}` : ""}`), { status: r.status });
  }
  return text ? JSON.parse(text) : null;
}

/* Vroegste ritmoment van de boeking (UTC), voor "komende ritten" in het portaal. */
export function firstRide(booking) {
  try {
    const ts = legKinds(booking).map(k => legUtc(booking, k)).filter(t => Number.isFinite(t));
    return ts.length ? new Date(Math.min(...ts)).toISOString() : null;
  } catch (_) { return null; }
}

/* Rij voor de tabel boekingen, uit wat /api/betaal al gecontroleerd heeft. */
export function bookingRow({ ref, contact, booking, amount, m, summaryText, traveller, paymentId, test }) {
  return {
    ref,
    naam: contact.name,
    email: contact.email,
    telefoon: contact.tel || null,
    bedrag: Number.isFinite(amount) ? amount : 0,
    betaalstatus: "open",
    mollie_id: paymentId || null,
    werkstatus: "nieuw",
    ritdatum: firstRide(booking),
    samenvatting: summaryText,
    boeking: {
      soort: m,                                   // betaal, spoed of offerte
      betaalwijze: paymentId ? "online" : "aanvraag",
      test: !!test,
      reiziger: traveller || "",
      rit: booking
    },
    opmerking: contact.note || null,
    nieuwsbrief: contact.news === true
  };
}

/* Volgend doorlopend boekingsnummer (teller in Supabase, begint bij 1001), of null als dat niet lukt. */
export async function nextBookingNumber() {
  if (!dbEnabled()) return null;
  try {
    const n = await rest("rpc/volgend_boekingsnummer", { method: "POST", body: {}, timeout: 4000 });
    return Number.isSafeInteger(n) && n > 0 && n < 1e9 ? n : null;
  } catch (e) { console.error(e.message); return null; }
}

/* Nieuwe boeking opslaan. Geeft true/false; gooit nooit. */
export async function dbInsertBooking(row) {
  if (!dbEnabled()) return false;
  try { await rest("boekingen", { method: "POST", body: row, prefer: "return=minimal" }); return true; }
  catch (e) { console.error(e.message); return false; }
}

/* Betaalstatus bijwerken na een melding van Mollie. Alleen als ref én betaling bij elkaar horen
   en de status echt verandert; dan komt er ook een regel in het logboek. Geeft het aantal bijgewerkte rijen, of -1 bij een fout. */
export async function dbPaymentStatus(ref, paymentId, status) {
  if (!dbEnabled()) return -1;
  try {
    const q = `boekingen?ref=eq.${encodeURIComponent(ref)}&mollie_id=eq.${encodeURIComponent(paymentId)}&betaalstatus=neq.${encodeURIComponent(status)}&select=ref`;
    const rows = await rest(q, { method: "PATCH", body: { betaalstatus: status }, prefer: "return=representation" });
    if (rows?.length) await rest("boeking_log", { method: "POST", body: { ref, door: "Mollie", wijziging: `Betaalstatus: ${status}` }, prefer: "return=minimal" });
    return rows?.length || 0;
  } catch (e) { console.error(e.message); return -1; }
}
export async function dbHasBooking(ref) {
  try { return ((await rest(`boekingen?ref=eq.${encodeURIComponent(ref)}&select=ref`)) || []).length > 0; }
  catch (e) { console.error(e.message); return true; }   // bij twijfel niet dubbel aanmaken
}
