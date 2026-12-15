/* Teksten van de e-mails (platte tekst). Gebruikt door netlify/functions/betaal.mjs en mollie-webhook.mjs. */
import { priced, eur, fmtDay, vehText, SR_CITY, CONFIG } from "../../js/pricing.js";

const SITE = "https://transferbridge.nl";
const FOOTER = [
  "",
  "Vragen? Beantwoord deze mail of mail naar boekingen@transferbridge.nl.",
  "Telefoon: 085 212 9571",
  "",
  "TransferBridge · Connecting Journeys",
  "TransferBridge is een handelsnaam van Taxi Vi · KvK 75199068",
  `${SITE}/voorwaarden.html · ${SITE}/privacy.html`
];
const SOORT = { betaal: "vaste prijs", spoed: "spoedaanvraag", offerte: "offerte" };

/* Korte ritregels, zonder vrije tekst van de klant (geen adres, naam of opmerking). */
function shortLegs(b, now) {
  return priced(b, now).map(p => `- Rit ${p.i + 1}: ${p.def.title}, ${fmtDay(p.L.date)}${p.def.fields.includes("time") && p.L.time ? ` om ${p.L.time}` : ""}`);
}

/* Volledige ritregels voor de klant (na een echte betaling). */
function fullLegs(b, now) {
  const out = [];
  for (const p of priced(b, now)) {
    const L = p.L, f = p.def.fields;
    out.push(`Rit ${p.i + 1}: ${p.def.title}`);
    out.push(`- ${p.def.airport ? "Aankomstdatum" : "Datum"}: ${fmtDay(L.date)}${f.includes("time") && L.time ? `, ${p.k === "nl-from" ? "landing" : "ophalen"} om ${L.time} (lokale tijd)` : ""}`);
    if (f.includes("place")) out.push(`- Plaats: ${L.place === SR_CITY ? SR_CITY : "andere plaats in Suriname"}`);
    if (L.addr) out.push(`- Adres: ${L.addr}`);
    if ((L.flight || "").trim()) out.push(`- Vlucht: ${L.flight.trim().toUpperCase()}`);
    if (p.veh) out.push(`- Voertuig: ${vehText(p.veh)}`);
    out.push("");
  }
  out.push(`Passagiers: ${b.pax} · koffers: ${b.bag} · trolleys: ${b.trolley}`);
  return out;
}

/* Aan TransferBridge: nieuwe aanvraag of boeking. */
export function internalNew({ ref, m, summaryText, contact, traveller, betaling }) {
  return {
    to: CONFIG.MAIL_BOOKINGS,
    subject: `${m === "spoed" ? "SPOED " : ""}Nieuwe ${betaling ? "boeking" : "aanvraag"} ${ref} (${SOORT[m]})`,
    replyTo: contact.email,
    text: [
      summaryText, "",
      "Klant",
      `- Naam: ${contact.name}`,
      `- E-mail: ${contact.email}`,
      `- Telefoon: ${contact.tel}`,
      ...(traveller ? [`- Reiziger: ${traveller}`] : []),
      `- Opmerkingen: ${contact.note || "-"}`,
      "- Akkoord algemene voorwaarden: ja",
      `- Aanbiedingen en nieuws: ${contact.news ? "ja" : "nee"}`, "",
      `Betaling: ${betaling || "nog niet: stuur een betaallink of offerte"}`
    ].join("\n")
  };
}

/* Aan de klant: aanvraag ontvangen (nog niet betaald). Bewust kort, zonder vrije tekst. */
export function customerRequest({ ref, m, booking, now, amount }) {
  const next = m === "spoed"
    ? "We kijken nu of er een chauffeur vrij is. Is dat zo, dan krijg je een betaallink die 30 minuten geldig is. Een bevestigde spoedrit wordt bij annuleren niet terugbetaald."
    : m === "offerte"
    ? "Je krijgt een vrijblijvende prijsopgave per e-mail. Je betaalt nu niets."
    : `We checken je rit en mailen je een betaallink${amount ? ` voor ${eur(amount)}` : ""}. Na je betaling staat je rit vast.`;
  return {
    subject: `We hebben je aanvraag ontvangen (${ref})`,
    text: [
      "Bedankt voor je aanvraag bij TransferBridge.", "",
      `Je aanvraagcode is ${ref}. Noem deze code als je contact met ons opneemt.`, "",
      ...shortLegs(booking, now), "",
      "Wat gebeurt er nu?", next, "",
      "Je rit staat pas vast na je betaling.",
      ...FOOTER
    ].join("\n")
  };
}

/* Aan TransferBridge: status van een betaling, met alle boekingsgegevens. */
export function internalPayment({ ref, status, amount, method, id, live, booking }) {
  const paid = status === "BETAALD";
  return {
    to: CONFIG.MAIL_BOOKINGS,
    subject: `${paid ? "BETAALD" : `Betaling ${status}`} · ${ref} · ${amount}${live ? "" : " (TEST)"}`,
    replyTo: booking?.email,
    text: [
      `Status: ${status}`,
      `Bedrag: ${amount}`,
      `Methode: ${method}`,
      `Mollie-id: ${id}`,
      `Modus: ${live ? "LIVE" : "TEST"}`, "",
      ...(booking ? [
        booking.summaryText || `Aanvraagcode: ${ref}`, "",
        "Klant",
        `- Naam: ${booking.name}`,
        `- E-mail: ${booking.email}`,
        `- Telefoon: ${booking.tel}`,
        ...(booking.traveller ? [`- Reiziger: ${booking.traveller}`] : []),
        `- Opmerkingen: ${booking.note || "-"}`,
        "- Akkoord algemene voorwaarden: ja",
        `- Aanbiedingen en nieuws: ${booking.news ? "ja" : "nee"}`
      ] : [`Aanvraagcode: ${ref}`, "Boekingsgegevens niet gevonden: zie de mail \"Nieuwe boeking\" met deze aanvraagcode, of Mollie."]),
      "",
      paid ? "De klant heeft automatisch een bevestiging gekregen. Controleer betalingen ook in het Mollie-dashboard."
           : "Controleer dit in het Mollie-dashboard."
    ].join("\n")
  };
}

/* Aan de klant: betaald, rit staat vast. */
export function customerPaid({ ref, amount, booking, now }) {
  return {
    subject: `Betaald: je rit staat vast (${ref})`,
    text: [
      `Hallo ${booking.name},`, "",
      `Bedankt voor je betaling van ${amount}. Je rit staat vast.`,
      `Je boekingscode is ${ref}.`, "",
      ...fullLegs(booking.booking, now), "",
      "Vóór je rit krijg je de naam en het nummer van je chauffeur, en het merk, de kleur en het kenteken van de auto.",
      "Klopt er iets niet? Laat het ons zo snel mogelijk weten.",
      ...FOOTER
    ].join("\n")
  };
}
