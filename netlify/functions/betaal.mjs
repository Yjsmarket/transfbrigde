/* POST /api/betaal: start een online betaling.
   1. Controleert de boeking en rekent de prijs zelf opnieuw uit (js/pricing.js), los van wat de browser zegt.
   2. Maakt een Mollie-betaling aan.
   3. Bewaart de aanvraag in Netlify Forms (formulier "boeking"), met het Mollie-id erbij.
   4. Geeft de link naar de betaalpagina van Mollie terug.
   GET /api/betaal: vertelt de website of online betalen aan staat. */
import { randomBytes } from "node:crypto";
import {
  sanitizeBooking, sanitizeContact, validateLegs, validateContact,
  priced, mode, total, summary, eur, travellerText
} from "../../js/pricing.js";
import { json, originOf, isLocal, mollieKey, isTestKey, mollie, saveForm, readBody } from "../lib/server.mjs";

const MAX_AMOUNT = 5000;   // veiligheidsgrens: hogere bedragen gaan altijd via een offerte

export const config = {
  path: "/api/betaal",
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] }   // elke aanroep maakt een formulierinzending: krap houden
};

const newRef = () => "TB-A-" + randomBytes(5).toString("hex").toUpperCase();

export default async req => {
  const origin = originOf(req);
  const key = mollieKey(origin);

  if (req.method === "GET") return json(200, { online: !!key });
  if (req.method !== "POST") return json(405, { message: "Niet toegestaan." });
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) return json(415, { message: "Verkeerd formaat." });

  /* 1. Invoer lezen en controleren */
  let input;
  try { input = JSON.parse(await readBody(req, 20000)); }
  catch (e) { return json(e.status || 400, { message: "Ongeldige aanvraag." }); }

  let booking, contact;
  try { booking = sanitizeBooking(input.booking); contact = sanitizeContact(input.contact); }
  catch (_) { return json(422, { message: "Sommige gegevens kloppen niet. Controleer je boeking." }); }

  const now = Date.now();
  const errs = [...validateLegs(booking, now), ...validateContact(contact)];
  if (errs.length) return json(422, { message: errs[0].msg });

  /* 2. Prijs opnieuw uitrekenen. Alleen een vaste prijs zonder spoed mag direct betaald worden. */
  const P = priced(booking, now), m = mode(P), amount = total(P);
  if (m !== "betaal") return json(409, { message: m === "spoed"
    ? "Je rit is binnen 2 uur. Dat is een spoedaanvraag: we checken eerst of er een chauffeur vrij is. Verstuur je aanvraag opnieuw."
    : "Voor deze reis maken we een prijs op maat. Verstuur je aanvraag opnieuw voor een offerte." });
  if (!(amount > 0) || amount > MAX_AMOUNT) return json(409, { message: "Voor deze reis maken we een prijs op maat. Neem contact met ons op." });
  if (typeof input.expected !== "number" || Math.abs(input.expected - amount) > 0.001) {
    return json(409, { message: `De prijs is aangepast naar ${eur(amount)}. Controleer je boeking en probeer het opnieuw.` });
  }

  const ref = newRef();
  const form = {
    aanvraagcode: ref, soort: "betaal", reis: summary(booking, ref, now), totaal: eur(amount),
    naam: contact.name, email: contact.email, telefoon: contact.tel, reiziger: travellerText(contact), opmerkingen: contact.note, akkoord: "ja"
  };

  /* Online betalen staat uit: alleen de aanvraag bewaren, TransferBridge mailt een betaallink. */
  if (!key) {
    try { await saveForm(origin, "boeking", { ...form, betaling: "online betalen staat uit: betaallink mailen" }); }
    catch (e) { console.error(e.message); return json(502, { message: "Opslaan niet gelukt." }); }
    return json(200, { ref, checkoutUrl: null });
  }

  /* 3. Mollie-betaling aanmaken */
  let payment = null;
  try {
    payment = await mollie(key, "/payments", {
      method: "POST",
      idempotencyKey: ref,
      body: {
        amount: { currency: "EUR", value: amount.toFixed(2) },
        description: `TransferBridge ${ref}`,
        redirectUrl: `${origin}/bedankt.html?ref=${encodeURIComponent(ref)}`,
        ...(isLocal(origin) ? {} : { webhookUrl: `${origin}/api/mollie-webhook` }),
        locale: "nl_NL",
        metadata: { ref }
      }
    });
  } catch (e) {
    console.error(e.message);
  }
  const checkoutUrl = payment?._links?.checkout?.href || null;
  const mode_ = isTestKey(key) ? "TEST" : "LIVE";

  /* 4. Aanvraag bewaren. Lukt de betaling niet, dan staat dat erbij en mailt TransferBridge een betaallink. */
  try {
    await saveForm(origin, "boeking", {
      ...form,
      betaling: payment && checkoutUrl
        ? `${mode_} · Mollie ${payment.id} · wacht op betaling`
        : `${mode_} · Mollie-betaling aanmaken mislukt: betaallink mailen`
    });
  } catch (e) {
    console.error(e.message);
    if (payment?.isCancelable) await mollie(key, `/payments/${payment.id}`, { method: "DELETE" }).catch(() => {});
    return json(502, { message: "Opslaan niet gelukt." });
  }

  if (!checkoutUrl) return json(200, { ref, checkoutUrl: null });
  return json(200, { ref, paymentId: payment.id, checkoutUrl });
};
