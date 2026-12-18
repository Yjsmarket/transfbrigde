/* Teksten van de e-mails. Interne mails: platte tekst. Klantmails: opgemaakt (mailhtml.mjs) met platte tekst als reserve.
   Gebruikt door netlify/functions/betaal.mjs en mollie-webhook.mjs. */
import { priced, eur, fmtDay, vehText, SR_CITY, CONFIG } from "../../js/pricing.js";
import { layout, tripBlocks, esc } from "./mailhtml.mjs";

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
const firstName = n => String(n || "").trim().split(/\s+/)[0] || "klant";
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
    /* Bewust zonder naam, adressen of opmerking: deze mail gaat uit vóór er betaald is, naar het adres dat iemand
       invult. Zo kan niemand de site gebruiken om eigen tekst naar een vreemde te sturen. */
    html: layout({
      preheader: "We hebben je aanvraag ontvangen. Bekijk hier wat er nu gebeurt.",
      label: m === "offerte" ? "OFFERTE-AANVRAAG" : m === "spoed" ? "SPOEDAANVRAAG" : "AANVRAAG ONTVANGEN",
      title: "We hebben je aanvraag ontvangen",
      intro: ["Hallo,", `Bedankt voor je aanvraag bij TransferBridge. ${esc(next)}`],
      ref, refLabel: "AANVRAAGCODE",
      trips: tripBlocks(booking, now, { full: false }),
      payTitle: "Prijs",
      payLabel: m === "offerte" ? "Prijs" : "Te betalen",
      payAmount: m === "offerte" || !amount ? "Op maat" : eur(amount),
      badge: m === "offerte" ? { text: "OFFERTE VOLGT", bg: "#FFEFCF", fg: "#9A5A00" }
           : m === "spoed" ? { text: "WE CHECKEN BESCHIKBAARHEID", bg: "#FFEFCF", fg: "#9A5A00" }
           : { text: "BETAALLINK VOLGT", bg: "#FFEFCF", fg: "#9A5A00" },
      notes: [
        "Je rit staat pas vast na je betaling.",
        "Alle vermelde tijden zijn lokale tijden van het land waarin de rit plaatsvindt.",
        "Noem je aanvraagcode als je contact met ons opneemt."
      ]
    }),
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
    html: layout({
      preheader: "Je boeking is bevestigd. Bekijk hier alle gegevens van jouw transfer.",
      label: "BOEKINGSBEVESTIGING",
      title: "Jouw transfer is bevestigd!",
      intro: [`Beste ${esc(firstName(booking.name))},`, "Bedankt voor je boeking bij TransferBridge. Je betaling is succesvol ontvangen en jouw vervoer is bevestigd. Hieronder vind je alle gegevens van jouw boeking."],
      ref, refLabel: "BOEKINGSREFERENTIE",
      trips: tripBlocks(booking.booking, now, { full: true }),
      payTitle: "Betalingsoverzicht", payLabel: "Totaal betaald", payAmount: amount,
      badge: { text: "✓ BETALING VOLTOOID", bg: "#E5F4E9", fg: "#237A43" },
      notes: [
        "Vóór je rit krijg je de naam en het nummer van je chauffeur, en het merk, de kleur en het kenteken van de auto.",
        "Alle vermelde tijden zijn lokale tijden van het land waarin de rit plaatsvindt.",
        "Bewaar deze bevestiging en houd jouw boekingsreferentie bij de hand wanneer je contact met ons opneemt.",
        "Heb je vragen of wil je iets doorgeven over jouw boeking? Neem gerust contact met ons op."
      ]
    }),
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
