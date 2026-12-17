/* POST /api/mollie-webhook: Mollie meldt dat de status van een betaling veranderd is.
   Mollie stuurt alleen het id mee. We geloven de melding niet blind: we vragen de status zelf op bij Mollie,
   met onze eigen sleutel. Alleen bij een betaalde betaling (of later een terugbetaling of terugboeking)
   mailen we TransferBridge, met alle boekingsgegevens, en krijgt de klant een bevestiging. */
import { json, originOf, mollieKey, isTestKey, isPaymentId, mollie, readBody, sendMail, mailEnabled,
  loadBooking, overLimit, lastStatus, setLastStatus } from "../lib/server.mjs";
import { eur } from "../../js/pricing.js";
import { internalPayment, customerPaid } from "../lib/mails.mjs";
import { dbPaymentStatus, dbHasBooking, dbInsertBooking, bookingRow } from "../lib/db.mjs";

/* Geen rateLimit-regel hier: het gratis Netlify-abonnement staat er 2 per project toe (betaal + status).
   Daarom een eigen limiet per IP-adres in Netlify Blobs, zodat niemand met verzonnen id's eindeloos
   aanvragen bij Mollie kan veroorzaken. Mollie zelf stuurt er veel minder. */
export const config = { path: "/api/mollie-webhook" };
const IP_LIMIT = 60;   // per minuut

const STATUS = {
  paid: "BETAALD",
  failed: "mislukt",
  canceled: "geannuleerd door klant",
  expired: "verlopen (niet betaald)"
};

export default async (req, context) => {
  if (req.method !== "POST") return json(405, {});
  if (await overLimit("mollie-webhook-ip", context?.ip, IP_LIMIT, 60000)) return json(429, {});   // Mollie probeert het later opnieuw
  const origin = originOf(req), key = mollieKey(origin);
  if (!key) return json(200, {});

  let id;
  try { id = new URLSearchParams(await readBody(req, 2000)).get("id"); }
  catch (_) { return json(400, {}); }
  if (!isPaymentId(id)) return json(200, {});      // onbekend: Mollie verwacht toch een 200

  let p;
  try { p = await mollie(key, `/payments/${id}`); }
  catch (e) {
    if (e.status === 404) return json(200, {});       // niet van ons
    console.error(e.message);
    return json(500, {});                             // tijdelijk probleem: Mollie probeert het later opnieuw
  }

  const refunded = Number(p.amountRefunded?.value || 0), chargedBack = Number(p.amountChargedBack?.value || 0);
  let status = STATUS[p.status];
  if (p.status === "paid" && chargedBack > 0) status = `TERUGGEBOEKT door de bank: ${eur(chargedBack)}`;
  else if (p.status === "paid" && refunded > 0) status = `terugbetaald: ${eur(refunded)}`;
  if (!status) return json(200, {});                // open of pending: nog niets te melden

  /* Beheerportaal (Supabase) bijwerken. Fail-open: een storing daar houdt de mails nooit tegen. */
  const ref = String(p.metadata?.ref || "onbekend").slice(0, 40);
  await portalStatus(ref, p, p.status === "paid" && (refunded > 0 || chargedBack > 0) ? "terugbetaald" : DB_STATUS[p.status], key);

  if (await lastStatus(p.id) === status) return json(200, {});   // al gemeld: niets nieuws
  if (p.status !== "paid") { await setLastStatus(p.id, status); return json(200, {}); }   // mislukt, geannuleerd of verlopen: geen mail
  if (!mailEnabled()) { console.error("RESEND_API_KEY ontbreekt"); return json(500, {}); }

  const amount = eur(Number(p.amount?.value || 0));
  const booking = await loadBooking(ref);

  /* Mail aan TransferBridge: moet lukken, anders 500 zodat Mollie het later opnieuw probeert.
     De idempotency-sleutel voorkomt een dubbele mail als het opnieuw geprobeerd wordt. */
  try {
    await sendMail({
      ...internalPayment({ ref, status, amount, method: String(p.method || "-").slice(0, 40), id: p.id, live: !isTestKey(key), booking }),
      idempotencyKey: `betaling-${p.id}-${status}`
    });
  } catch (e) {
    console.error(e.message);
    return json(500, {});
  }

  /* Bevestiging aan de klant, alleen bij een echte geslaagde betaling. */
  if (status === "BETAALD" && booking?.email) {
    try { await sendMail({ to: booking.email, ...customerPaid({ ref, amount, booking, now: Date.now() }), idempotencyKey: `klant-betaald-${p.id}` }); }
    catch (e) { console.error(e.message); }         // TransferBridge is al gemeld; die kan de klant zelf mailen
  }

  await setLastStatus(p.id, status);
  return json(200, {});
};

const DB_STATUS = { paid: "betaald", failed: "mislukt", canceled: "geannuleerd", expired: "verlopen" };

/* Zet de betaalstatus in het portaal. Staat de boeking er (nog) niet in, bijvoorbeeld omdat Supabase
   bij het boeken even niet werkte, dan zetten we hem er na een betaling alsnog in, uit de opgeslagen gegevens. */
async function portalStatus(ref, p, status, key) {
  if (!status || !/^TB-A-[A-Z0-9]{6,12}$/.test(ref)) return;
  const n = await dbPaymentStatus(ref, p.id, status);
  if (n !== 0 || status !== "betaald" || await dbHasBooking(ref)) return;
  const b = await loadBooking(ref);
  if (!b?.booking) return;
  const row = bookingRow({
    ref, booking: b.booking, amount: Number(b.amount) || Number(p.amount?.value || 0), m: "betaal",
    summaryText: b.summaryText || "", traveller: b.traveller || "", paymentId: p.id, test: isTestKey(key),
    contact: { name: b.name || "", email: b.email || "", tel: b.tel || "", note: b.note || "", news: b.news === true }
  });
  await dbInsertBooking({ ...row, betaalstatus: "betaald" });
}
