/* POST /api/mollie-webhook: Mollie meldt dat de status van een betaling veranderd is.
   Mollie stuurt alleen het id mee. We geloven de melding niet blind: we vragen de status zelf op bij Mollie,
   met onze eigen sleutel. Daarna bewaren we de uitkomst in Netlify Forms (formulier "betaling"),
   zodat TransferBridge een mail krijgt. */
import { json, originOf, mollieKey, isTestKey, isPaymentId, mollie, saveForm, readBody } from "../lib/server.mjs";
import { eur } from "../../js/pricing.js";
import { getStore } from "@netlify/blobs";

/* Geen rateLimit hier: het gratis Netlify-abonnement staat 2 regels per project toe (betaal + status).
   Deze functie vraagt elke melding zelf na bij Mollie, dus een nep-melding doet niets.
   Tegen herhaalde meldingen voor hetzelfde id onthouden we in Netlify Blobs de laatst opgeslagen status:
   is die gelijk, dan slaan we niets opnieuw op. Werkt Blobs niet, dan slaan we gewoon op. */
export const config = { path: "/api/mollie-webhook" };

const STATUS = {
  paid: "BETAALD",
  failed: "mislukt",
  canceled: "geannuleerd door klant",
  expired: "verlopen (niet betaald)"
};

/* Eigen limiet per IP-adres (Netlify heeft geen rateLimit-regel meer over): zo kan niemand met
   verzonnen id's eindeloos aanvragen bij Mollie veroorzaken. Werkt Blobs niet, dan laten we alles door. */
const IP_LIMIT = 60;   // per minuut; Mollie zelf stuurt er veel minder
async function tooMany(ip) {
  if (!ip) return false;
  try {
    const store = getStore({ name: "mollie-webhook-ip", consistency: "strong" });
    const minute = Math.floor(Date.now() / 60000), key = ip.replace(/[^0-9a-fA-F.:]/g, "_");
    const cur = (await store.get(key, { type: "json" })) || {};
    const count = cur.m === minute ? cur.n + 1 : 1;
    await store.setJSON(key, { m: minute, n: count });
    return count > IP_LIMIT;
  } catch (e) { console.error(`Blobs: ${e.message}`); return false; }
}

export default async (req, context) => {
  if (req.method !== "POST") return json(405, {});
  if (await tooMany(context?.ip)) return json(429, {});   // Mollie probeert het later gewoon opnieuw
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

  let store = null;
  try {
    store = getStore({ name: "mollie-webhook", consistency: "strong" });
    if (await store.get(p.id) === status) return json(200, {});   // al gemeld: niets nieuws
  } catch (e) { store = null; console.error(`Blobs: ${e.message}`); }

  try {
    await saveForm(origin, "betaling", {
      aanvraagcode: String(p.metadata?.ref || "onbekend").slice(0, 40),
      status,
      bedrag: eur(Number(p.amount?.value || 0)),
      methode: String(p.method || "-").slice(0, 40),
      mollie_id: p.id,
      modus: isTestKey(key) ? "TEST" : "LIVE",
      tijd: new Date().toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" })
    });
  } catch (e) {
    console.error(e.message);
    return json(500, {});                             // niet bewaard: laat Mollie het opnieuw proberen
  }
  if (store) {
    try { await store.set(p.id, status); }
    catch (e) { console.error(`Blobs: ${e.message}`); }  // melding is al bewaard, dus toch 200
  }
  return json(200, {});
};
