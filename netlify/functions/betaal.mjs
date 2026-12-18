/* POST /api/betaal: verstuurt een aanvraag of boeking van de website.
   1. Controleert de boeking en rekent de prijs zelf opnieuw uit (js/pricing.js), los van wat de browser zegt.
   2. pay: true en een vaste prijs: maakt een Mollie-betaling aan en geeft de link naar de betaalpagina terug.
      Anders (spoed, offerte, of online betalen uit): alleen een aanvraag, TransferBridge mailt een betaallink of offerte.
   3. Aanvraag zonder betaling: mail aan TransferBridge en een ontvangstbevestiging aan de klant.
      Online betalen: de gegevens worden bewaard; TransferBridge en de klant krijgen pas een mail als er betaald is.
   Er is geen openbaar formulier meer: alleen deze functie kan een boeking melden.
   GET /api/betaal: vertelt de website of online betalen aan staat. */
import { randomBytes } from "node:crypto";
import {
  sanitizeBooking, sanitizeContact, validateLegs, validateContact,
  priced, mode, total, summary, eur, travellerText
} from "../../js/pricing.js";
import { json, originOf, isLocal, isLiveHost, mollieKey, isTestKey, mollie, readBody, sendMail, mailEnabled, saveBooking, overLimit } from "../lib/server.mjs";
import { internalNew, customerRequest } from "../lib/mails.mjs";
import { dbInsertBooking, bookingRow, nextBookingNumber } from "../lib/db.mjs";

const MAX_AMOUNT = 5000;          // veiligheidsgrens: hogere bedragen gaan altijd via een offerte
const CUSTOMER_MAILS_PER_DAY = 40; // ontvangstbevestigingen zonder betaling (tegen misbruik om mails naar vreemden te sturen)

export const config = {
  path: "/api/betaal",
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] }   // elke aanroep stuurt een mail: krap houden
};

/* Doorlopend boekingsnummer uit Supabase (TB-1001, TB-1002, ...). Werkt Supabase niet, dan een willekeurige
   reservecode (TB-A-...), zodat een boeking nooit blijft hangen. Een afgebroken betaling gebruikt ook een nummer. */
const newRef = async () => {
  const n = await nextBookingNumber();
  return n ? `TB-${String(n).padStart(4, "0")}` : "TB-A-" + randomBytes(5).toString("hex").toUpperCase();
};

export default async req => {
  const origin = originOf(req);
  const key = mollieKey(origin);

  if (req.method === "GET") return json(200, { online: !!key && mailEnabled() });
  if (req.method !== "POST") return json(405, { message: "Niet toegestaan." });
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) return json(415, { message: "Verkeerd formaat." });
  if (!mailEnabled()) { console.error("RESEND_API_KEY ontbreekt"); return json(503, { message: "Versturen kan nu niet." }); }

  /* 1. Invoer lezen en controleren */
  let input;
  try { input = JSON.parse(await readBody(req, 20000)); }
  catch (e) { return json(e.status || 400, { message: "Ongeldige aanvraag." }); }
  if (!input || typeof input !== "object") return json(400, { message: "Ongeldige aanvraag." });

  let booking, contact;
  try { booking = sanitizeBooking(input.booking); contact = sanitizeContact(input.contact); }
  catch (_) { return json(422, { message: "Sommige gegevens kloppen niet. Controleer je boeking." }); }

  const now = Date.now();
  const errs = [...validateLegs(booking, now), ...validateContact(contact)];
  if (errs.length) return json(422, { message: errs[0].msg });

  /* 2. Prijs opnieuw uitrekenen */
  const P = priced(booking, now), m = mode(P), amount = total(P);
  const pay = input.pay === true && !!key;
  if (pay) {
    if (m !== "betaal") return json(409, { message: m === "spoed"
      ? "Je rit is binnen 2 uur. Dat is een spoedaanvraag: we checken eerst of er een chauffeur vrij is. Verstuur je aanvraag opnieuw."
      : "Voor deze reis maken we een prijs op maat. Verstuur je aanvraag opnieuw voor een offerte." });
    if (!(amount > 0) || amount > MAX_AMOUNT) return json(409, { message: "Voor deze reis maken we een prijs op maat. Verstuur je aanvraag opnieuw." });
    if (typeof input.expected !== "number" || Math.abs(input.expected - amount) > 0.001) {
      return json(409, { message: `De prijs is aangepast naar ${eur(amount)}. Controleer je boeking en probeer het opnieuw.` });
    }
  }

  const ref = await newRef();
  const base = { ref, m, summaryText: summary(booking, ref, now), contact, traveller: travellerText(contact) };
  /* Voor het beheerportaal (Supabase). Mislukt dat, dan gaat de boeking gewoon door: de mails blijven leidend. */
  const toPortal = paymentId => dbInsertBooking(bookingRow({ ...base, booking, amount, paymentId, test: !isLiveHost(origin) }));

  /* 3a. Alleen een aanvraag: mail aan TransferBridge (verplicht) en ontvangstbevestiging aan de klant (als het kan) */
  if (!pay) {
    try { await sendMail({ ...internalNew({ ...base, betaling: "" }), idempotencyKey: `nieuw-${ref}` }); }
    catch (e) { console.error(e.message); return json(502, { message: "Versturen niet gelukt." }); }
    await toPortal(null);
    if (!(await overLimit("mail-limiet", "klant-aanvraag", CUSTOMER_MAILS_PER_DAY, 864e5))) {
      try { await sendMail({ to: contact.email, ...customerRequest({ ref, m, booking, now, amount }), idempotencyKey: `klant-${ref}` }); }
      catch (e) { console.error(e.message); }       // de aanvraag is binnen; alleen de bevestiging mislukte
    }
    return json(200, { ref, mode: m, checkoutUrl: null });
  }

  /* 3b. Mollie-betaling aanmaken */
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
  const modus = isTestKey(key) ? "TEST" : "LIVE";

  /* 4. Gegevens bewaren. TransferBridge krijgt pas een mail als er betaald is (webhook), met al deze gegevens. */
  const saved = checkoutUrl && await saveBooking(ref, {
    name: contact.name, email: contact.email, tel: contact.tel, booking, amount,
    summaryText: base.summaryText, traveller: base.traveller, note: contact.note, news: contact.news === true
  });
  if (saved) { await toPortal(payment.id); return json(200, { ref, mode: m, paymentId: payment.id, checkoutUrl }); }

  /* Niet bewaard, of Mollie-betaling mislukt: meteen mailen, zodat er nooit een boeking zoekraakt. */
  try {
    await sendMail({ ...internalNew({ ...base, betaling: checkoutUrl
      ? `${modus} · Mollie ${payment.id} · wacht op betaling (${eur(amount)}). Je krijgt een aparte mail zodra er betaald is.`
      : `${modus} · Mollie-betaling aanmaken mislukt: stuur zelf een betaallink (${eur(amount)})` }), idempotencyKey: `nieuw-${ref}` });
  } catch (e) {
    console.error(e.message);
    if (payment?.isCancelable) await mollie(key, `/payments/${payment.id}`, { method: "DELETE" }).catch(() => {});
    return json(502, { message: "Versturen niet gelukt." });
  }

  await toPortal(checkoutUrl ? payment.id : null);
  if (!checkoutUrl) return json(200, { ref, mode: m, checkoutUrl: null });
  return json(200, { ref, mode: m, paymentId: payment.id, checkoutUrl });
};
