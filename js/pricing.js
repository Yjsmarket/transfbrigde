/* TransferBridge: ritten, voertuigen, prijs en controle.
   Gedeeld door de website (js/app.js) en de server (netlify/functions/betaal.mjs).
   De server rekent de prijs altijd zelf opnieuw uit met dit bestand; wat de browser stuurt wordt niet vertrouwd.
   Geen DOM en geen window hier: alleen gewone functies. */
import { TB_CONFIG as C } from "./config.js";
import { PC_ZONES, PC_EXCEPTIONS } from "./postcodes.js";

const { NL_ZONES, NL_RUSH, RUSH_HOURS, SR_PRICES, SR_BAG_VEHICLE, CAPACITY, MAX_VEHICLES, TZ } = C;
export { C as CONFIG };

export const OTHER = "Anders";

/* ---------- Nederland: adres → postcode → gebied (A–D) ----------
   Het gebied volgt uit de postcode (en bij een paar postcodes het huisnummer) in het adres,
   via de postcodedatabase in js/postcodes.js. Staat de postcode er niet in: offerte. */
const PC_RE = /\b(\d{4})\s?([A-Za-z]{2})\b/g;
export function parseAddr(addr) {
  const s = String(addr || ""), all = [...s.matchAll(PC_RE)];
  if (!all.length) return { pc: null, nr: null };
  const m = all[all.length - 1], pc = (m[1] + m[2]).toUpperCase();
  const nums = [...s.slice(0, m.index).matchAll(/\d+/g)];
  return { pc, nr: nums.length ? Number(nums[nums.length - 1][0]) : null };
}
const pick = (spec, item) => { for (const part of spec.split(";")) { const [z, list] = part.split(":"); if (list.split(",").includes(item)) return z; } return null; };
export function zoneOfPc(pc, nr) {
  if (!pc || !/^\d{4}[A-Z]{2}$/.test(pc)) return null;
  if (Object.prototype.hasOwnProperty.call(PC_EXCEPTIONS, pc)) {
    const z = nr ? pick(PC_EXCEPTIONS[pc], String(nr)) : null;
    return z && z !== "E" ? z : null;
  }
  const spec = Object.prototype.hasOwnProperty.call(PC_ZONES, pc.slice(0, 4)) ? PC_ZONES[pc.slice(0, 4)] : null;
  return spec ? pick(spec, pc.slice(4)) : null;
}
/* { pc, zone }: pc null = geen postcode gevonden; zone null = buiten de vaste gebieden (offerte) */
export function nlZone(addr) { const { pc, nr } = parseAddr(addr); return { pc, zone: zoneOfPc(pc, nr) }; }
export const fmtPc = pc => pc ? pc.slice(0, 4) + " " + pc.slice(4) : "";
export const SR_CITY = "Paramaribo";

/* Ritdelen. airport: de klant wordt op het vliegveld opgehaald (vluchtnummer verplicht). */
export const LEG = {
  "nl-to":   { country: "NL", title: "Naar Schiphol", airport: false, fields: ["addr", "date", "time", "flight"] },
  "nl-from": { country: "NL", title: "Van Schiphol",  airport: true,  fields: ["flight", "date", "time", "addr"] },
  "sr-from": { country: "SR", title: "Van Zanderij",  airport: true,  fields: ["flight", "date", "place", "addr"] },
  "sr-to":   { country: "SR", title: "Naar Zanderij", airport: false, fields: ["place", "addr", "date", "time", "flight"] }
};
export const DIRS = {
  nl: [["to", "Naar Schiphol"], ["from", "Van Schiphol"]],
  sr: [["from", "Van Zanderij"], ["to", "Naar Zanderij"]],
  combi: [["out", "Naar Suriname"], ["home", "Naar Nederland"]]
};
export const LIMITS = { pax: [1, 28], bag: [0, 24], trolley: [0, 16] };
export const MAX_LEN = { addr: 200, flight: 12, name: 100, email: 200, tel: 40, note: 1000 };
export const travellerText = c => (c.tname || c.ttel) ? `${c.tname || "naam niet opgegeven"} · ${c.ttel || "geen nummer"}` : "";

export function legKinds(b) {
  const r = b.trip === "retour";
  if (b.type === "nl") return b.dir === "to" ? ["nl-to", ...(r ? ["nl-from"] : [])] : ["nl-from", ...(r ? ["nl-to"] : [])];
  if (b.type === "sr") return b.dir === "from" ? ["sr-from", ...(r ? ["sr-to"] : [])] : ["sr-to", ...(r ? ["sr-from"] : [])];
  return b.dir === "out" ? ["nl-to", "sr-from", ...(r ? ["sr-to", "nl-from"] : [])] : ["sr-to", "nl-from", ...(r ? ["nl-to", "sr-from"] : [])];
}
export const emptyLeg = () => ({ place: SR_CITY, addr: "", date: "", time: "", flight: "" });
export const legData = (b, k) => (b.legs[k] ||= emptyLeg());

/* ---------- Tijdzones ---------- */
function tzOffset(ts, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - ts;
}
export function zonedToUtc(date, time, tz) {
  const [y, m, d] = date.split("-").map(Number); const [hh, mm] = (time || "00:00").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - tzOffset(guess, tz);
  const off2 = tzOffset(utc, tz); if (guess - off2 !== utc) utc = guess - off2;
  return utc;
}
export const legUtc = (b, k) => { const L = legData(b, k); return L.date ? zonedToUtc(L.date, LEG[k].fields.includes("time") ? L.time : "00:00", TZ[LEG[k].country]) : null; };

/* ---------- Voertuigen ----------
   Alle combinaties van auto's en bussen (max. MAX_VEHICLES) die passagiers, koffers en trolleys aankunnen.
   Past het in één voertuig: het kleinste. Anders: de goedkoopste combinatie volgens de tarieven van dat land. */
function combos(b) {
  const { auto, bus } = CAPACITY, out = [];
  for (let n = 1; n <= MAX_VEHICLES; n++) for (let x = 0; x <= n; x++) {
    const a = n - x;
    if (b.pax <= a * auto.pax + x * bus.pax && b.bag <= a * auto.bags + x * bus.bags && b.trolley <= a * auto.trolleys + x * bus.trolleys) out.push({ a, b: x });
  }
  return out;
}
export const nlCost = (c, zone) => { const z = NL_ZONES[zone || "A"]; return c.a * z.auto + c.b * z.bus; };
/* Suriname: prijs per voertuig op basis van de passagiers in dat voertuig; een voertuig zonder passagiers (alleen bagage) kost SR_BAG_VEHICLE */
export function srSplit(c, pax) {
  const caps = [...Array(c.b).fill(CAPACITY.bus.pax), ...Array(c.a).fill(CAPACITY.auto.pax)];
  let best = { cost: Infinity, split: null };
  (function rec(i, left, acc, split) {
    if (acc >= best.cost) return;
    if (i === caps.length) { if (left === 0) best = { cost: acc, split: [...split] }; return; }
    for (let p = 0; p <= Math.min(caps[i], left); p++) { split.push(p); rec(i + 1, left - p, acc + (p ? SR_PRICES[p] : SR_BAG_VEHICLE), split); split.pop(); }
  })(0, pax, 0, []);
  return best;
}
function basePlan(b, country, zone) {
  const list = combos(b);
  if (!list.length) return null;                              // groepsvervoer op maat
  const single = list.find(c => c.a + c.b === 1);
  if (single) return single;
  const cost = c => country === "SR" ? srSplit(c, b.pax).cost : nlCost(c, zone);
  return [...list].sort((x, y) => cost(x) - cost(y) || (x.a + x.b) - (y.a + y.b))[0];
}
export const canUpgrade = b => { const p = basePlan(b, "NL"); return !!p && p.a === 1 && p.b === 0; };
export function plan(b, country, zone) {
  const p = basePlan(b, country, zone);
  if (p && b.upgrade && p.a === 1 && p.b === 0) return { a: 0, b: 1, upgraded: true };
  return p;
}
export const vehText = c => [c.b ? `${c.b} ${c.b === 1 ? "bus" : "bussen"}` : "", c.a ? `${c.a} ${c.a === 1 ? "auto" : "auto's"}` : ""].filter(Boolean).join(" + ");

/* ---------- Prijs per rit ---------- */
export function priced(b, now = Date.now()) {
  return legKinds(b).map((k, i) => {
    const def = LEG[k], L = legData(b, k), t = legUtc(b, k);
    let status = "ok", price = null, why = "", veh = null, split = null;
    if (def.country === "NL") {
      const { pc, zone } = nlZone(L.addr);
      veh = plan(b, "NL", zone);
      if (!pc) { status = "todo"; why = "vul je postcode in"; }
      else if (!zone) { status = "quote"; why = "buiten onze vaste gebieden"; }
      else if (!veh) { status = "quote"; why = "groep"; }
      else price = nlCost(veh, zone);
    } else {
      veh = plan(b, "SR");
      if (L.place !== SR_CITY) { status = "quote"; why = "andere bestemming"; }
      else if (!veh) { status = "quote"; why = "groep"; }
      else { const s = srSplit(veh, b.pax); price = s.cost; split = s.split; }
    }
    const rush = def.country === "NL" && t !== null && t - now <= RUSH_HOURS * 3600e3;
    const fee = rush && price !== null ? Math.round(price * NL_RUSH * 100) / 100 : 0;
    return { k, i, def, L, status, price, fee, rush, why, veh, split };
  });
}
export function mode(P) {
  if (P.some(p => p.status === "quote")) return "offerte";
  if (P.some(p => p.rush)) return "spoed";
  return "betaal";
}
export const total = P => Math.round(P.reduce((s, p) => s + (p.price || 0) + p.fee, 0) * 100) / 100;

export const eur = n => "€" + n.toLocaleString("nl-NL", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
export const fmtDay = s => s ? new Date(s + "T12:00:00Z").toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "datum nog kiezen";

/* ---------- Controle ----------
   Geeft een lijst fouten terug: [{ k: ritsoort, f: veld, msg }]. Leeg = goed. */
export const FLIGHT = /^[A-Z0-9]{2}\s?\d{1,4}[A-Z]?$/i;
const todayIn = (tz, now) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
const realDate = s => { const [y, m, d] = s.split("-").map(Number), x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d; };
const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/* Een Nederlands adres moet meer zijn dan alleen een postcode: er moet een straatnaam én een huisnummer in staan.
   Zonder de postcode moet er dus nog een woord (minstens 3 letters) en een cijfer overblijven. */
export function fullNlAddr(addr) {
  const rest = String(addr || "").replace(PC_RE, " ");
  return /\p{L}{3,}/u.test(rest) && /\d/.test(rest);
}
/* Suriname: geen vaste postcodes; wel minstens een straatnaam (een woord van 3 letters of meer) en 5 tekens in totaal. */
export function fullSrAddr(addr) {
  const s = String(addr || "").trim();
  return s.length >= 5 && /\p{L}{3,}/u.test(s);
}
export function validateLegs(b, now = Date.now()) {
  const errs = [], err = (k, f, msg) => errs.push({ k, f, msg });
  let prev = null;
  for (const k of legKinds(b)) {
    const L = legData(b, k), def = LEG[k], fl = (L.flight || "").trim();
    if (!L.addr.trim()) err(k, "addr", "Vul een adres in.");
    else if (def.country === "NL" && !parseAddr(L.addr).pc) err(k, "addr", "Vul je adres in met postcode, bijvoorbeeld Damrak 1, 1012 LG Amsterdam.");
    else if (def.country === "NL" && !fullNlAddr(L.addr)) err(k, "addr", "Vul je volledige adres in: straat, huisnummer en postcode. Bijvoorbeeld Damrak 1, 1012 LG Amsterdam.");
    else if (def.country === "SR" && !fullSrAddr(L.addr)) err(k, "addr", "Vul je volledige adres in, met straat (en huisnummer als dat er is).");
    if (def.airport && !FLIGHT.test(fl)) err(k, "flight", "Vul een vluchtnummer in, zoals KL 713.");
    if (!def.airport && fl && !FLIGHT.test(fl)) err(k, "flight", "Dit lijkt geen vluchtnummer. Bijvoorbeeld KL 713.");
    if (!L.date) err(k, "date", "Kies een datum.");
    else if (L.date < todayIn(TZ[def.country], now)) err(k, "date", "Deze datum is al voorbij.");
    if (def.fields.includes("time") && !L.time) err(k, "time", "Kies een tijd.");
    const t = legUtc(b, k);
    if (t !== null && def.fields.includes("time") && L.time && t < now) err(k, "time", "Deze tijd is al voorbij.");
    if (t !== null && prev !== null && L.date && t < prev.t - 36 * 3600e3) err(k, "date", `Deze rit ligt vóór rit ${prev.i + 1}. Controleer de volgorde.`);
    if (t !== null) prev = { t, i: legKinds(b).indexOf(k) };
  }
  return errs;
}
export function validateContact(c) {
  const errs = [], err = (f, msg) => errs.push({ f, msg });
  if (c.name.trim().length < 2) err("name", "Vul je naam in.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) err("email", "Vul een geldig e-mailadres in.");
  if (c.tel.replace(/\D/g, "").length < 9) err("tel", "Vul je telefoonnummer in, met landcode.");
  if (c.ttel && c.ttel.replace(/\D/g, "").length < 7) err("ttel", "Vul het telefoonnummer van de reiziger in, met landcode.");
  if (c.terms !== true) err("terms", "Ga akkoord met de algemene voorwaarden om verder te gaan.");
  return errs;
}

/* ---------- Invoer van buiten (server) ----------
   Bouwt een schone boeking uit onbetrouwbare JSON: alleen bekende velden, juiste typen en lengtes.
   Gooit een Error met een korte reden als iets niet klopt. */
const str = (v, max) => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > max) throw new Error("ongeldige invoer");
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
};
/* Velden van één regel: witregels en tabs worden een spatie, zodat niemand nep-regels
   (zoals "- Prijs: € 5") in de samenvatting van de boekingsmail kan zetten. */
const line = (v, max) => str(v, max).replace(/[\r\n\t]/g, " ");
const int = (v, [lo, hi]) => { if (!Number.isInteger(v) || v < lo || v > hi) throw new Error("ongeldige aantallen"); return v; };
const oneOf = (v, list) => { if (!list.includes(v)) throw new Error("ongeldige keuze"); return v; };
export function sanitizeBooking(raw) {
  if (!raw || typeof raw !== "object") throw new Error("ongeldige invoer");
  const type = oneOf(raw.type, Object.keys(DIRS));
  const b = {
    type,
    dir: oneOf(raw.dir, DIRS[type].map(([v]) => v)),
    trip: oneOf(raw.trip, ["enkel", "retour"]),
    pax: int(raw.pax, LIMITS.pax), bag: int(raw.bag, LIMITS.bag), trolley: int(raw.trolley, LIMITS.trolley),
    upgrade: raw.upgrade === true,
    legs: {}
  };
  const legsIn = raw.legs && typeof raw.legs === "object" ? raw.legs : {};
  for (const k of legKinds(b)) {
    const L = legsIn[k] || {}, def = LEG[k];
    const date = line(L.date, 10), time = line(L.time, 5);
    if (date && (!DATE.test(date) || !realDate(date))) throw new Error("ongeldige datum");
    if (time && !TIME.test(time)) throw new Error("ongeldige tijd");
    b.legs[k] = {
      place: def.fields.includes("place") ? (line(L.place, 60) === SR_CITY ? SR_CITY : OTHER) : SR_CITY,
      addr: line(L.addr, MAX_LEN.addr),
      date,
      time: def.fields.includes("time") ? time : "",
      flight: line(L.flight, MAX_LEN.flight)
    };
  }
  if (b.upgrade && !canUpgrade(b)) b.upgrade = false;
  return b;
}
export function sanitizeContact(raw) {
  if (!raw || typeof raw !== "object") throw new Error("ongeldige invoer");
  return {
    name: line(raw.name, MAX_LEN.name).trim(),
    email: line(raw.email, MAX_LEN.email).trim(),
    tel: line(raw.tel, MAX_LEN.tel).trim(),
    note: str(raw.note, MAX_LEN.note).trim(),
    tname: line(raw.tname, MAX_LEN.name).trim(),
    ttel: line(raw.ttel, MAX_LEN.tel).trim(),
    terms: raw.terms === true,
    news: raw.news === true
  };
}

/* ---------- Tekst van de aanvraag (voor de mail aan TransferBridge) ---------- */
export function summary(b, ref, now = Date.now()) {
  const P = priced(b, now), m = mode(P), lines = [`Aanvraagcode: ${ref}`, `Soort: ${{ betaal: "vaste prijs", spoed: "SPOED, eerst beschikbaarheid checken", offerte: "offerte" }[m]}`, ""];
  for (const p of P) {
    const L = p.L, f = p.def.fields, tz = p.def.country === "NL" ? "NL-tijd" : "SR-tijd";
    lines.push(`Rit ${p.i + 1}: ${p.def.title} (${p.def.country === "NL" ? "Nederland" : "Suriname"})`);
    if (p.def.country === "NL") { const z = nlZone(L.addr); lines.push(`- Gebied: ${z.zone ? `${z.zone} (postcode ${fmtPc(z.pc)})` : z.pc ? `buiten de vaste gebieden, postcode ${fmtPc(z.pc)} (offerte)` : "geen postcode"}`); }
    if (f.includes("place")) lines.push(`- Plaats: ${L.place === SR_CITY ? SR_CITY : "andere plaats (offerte)"}`);
    lines.push(`- Adres: ${L.addr}`);
    lines.push(`- ${p.def.airport ? "Aankomstdatum" : "Datum"}: ${fmtDay(L.date)}${f.includes("time") && L.time ? `, ${p.k === "nl-from" ? "landing" : "ophalen"} ${L.time} (${tz})` : ""}`);
    if ((L.flight || "").trim()) lines.push(`- Vlucht: ${L.flight.trim().toUpperCase()}`);
    if (p.veh) lines.push(`- Voertuig: ${vehText(p.veh)}${p.veh.upgraded ? " (vrijwillige upgrade)" : ""}${p.split && p.split.length > 1 ? ` (verdeling passagiers: ${p.split.join(" + ")})` : ""}`);
    lines.push(`- Prijs: ${p.status === "ok" ? eur(p.price) : "offerte"}${p.fee ? ` + spoedtoeslag ${eur(p.fee)}` : ""}`);
    lines.push("");
  }
  lines.push(`Passagiers: ${b.pax} · grote koffers: ${b.bag} · trolleys: ${b.trolley}`);
  const open = P.some(p => p.status !== "ok"), t = total(P);
  lines.push(`Totaal: ${open ? (t ? `bekend deel ${eur(t)}, rest offerte` : "offerte") : eur(t)}`);
  return lines.join("\n");
}

export { NL_ZONES, NL_RUSH, RUSH_HOURS, MAX_VEHICLES };
