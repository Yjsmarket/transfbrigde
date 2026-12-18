/* HTML-opmaak van de klantmails, in het design van TransferBridge (tabellen en inline stijlen: werkt in Gmail, Outlook en Apple Mail).
   Alles wat van de klant komt gaat door esc(), zodat het nooit als HTML of link in een mail terechtkomt.
   Elke mail heeft daarnaast een platte-tekstversie (mails.mjs). */
import { priced, SR_CITY } from "../../js/pricing.js";

const LOGO = "https://bujyhoxicuppadjerpet.supabase.co/storage/v1/object/public/brand-assets/TransferBridge-Logo-Dark.png";
const C = { brown: "#49372D", orange: "#ED7624", cream: "#FFF0D9", line: "#E8D5B8", muted: "#79665A" };
const FONT = "font-family:Arial,Helvetica,sans-serif;";

export const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const p = (html, style) => `<p style="margin:0;padding:0;${FONT}${style || ""}">${html}</p>`;

/* "Vrijdag 18 december 2026" */
export function longDay(d) {
  if (!d) return "-";
  const s = new Date(d + "T12:00:00Z").toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function vehicle(v) {
  if (!v) return "";
  if (v.a + v.b === 1) return v.b ? (v.upgraded ? "Bus (upgrade)" : "Bus") : "Auto";
  return [v.b ? `${v.b} ${v.b === 1 ? "bus" : "bussen"}` : "", v.a ? `${v.a} ${v.a === 1 ? "auto" : "auto's"}` : ""].filter(Boolean).join(" + ");
}

const AIRPORT = { NL: ["AMS", "Schiphol Airport"], SR: ["PBM", "Johan Adolf Pengel International Airport"] };

/* Ritblokken. full = met adressen (alleen na een echte betaling); anders alleen datum, tijd en aantallen. */
export function tripBlocks(b, now, { full }) {
  return priced(b, now).map(x => {
    const L = x.L, country = x.def.country, [code, airportName] = AIRPORT[country];
    const home = country === "NL" ? "Thuis" : "Verblijfadres";
    const toAirport = !x.def.airport;                            // nl-to en sr-to: naar het vliegveld
    const from = toAirport ? home : code, to = toAirport ? code : home;
    let addr = L.addr ? esc(L.addr) : "-";
    if (x.def.fields.includes("place") && L.place !== SR_CITY) addr += " (andere plaats in Suriname)";
    const rows = [["Datum", esc(longDay(L.date))]];
    if (x.def.fields.includes("time") && L.time) rows.push([x.k === "nl-from" ? "Verwachte landing (lokale tijd)" : "Ophaaltijd (lokale tijd)", `${esc(L.time)} uur`]);
    if (full) {
      rows.push(["Ophaaladres", toAirport ? addr : esc(airportName)]);
      rows.push(["Bestemming", toAirport ? esc(airportName) : addr]);
    }
    const pairs = [];
    if ((L.flight || "").trim()) pairs.push(["Vluchtnummer", esc(L.flight.trim().toUpperCase().replace(/\s+/g, ""))]);
    if (x.veh) pairs.push(["Voertuig", esc(vehicle(x.veh))]);
    pairs.push(["Passagiers", `${b.pax} ${b.pax === 1 ? "persoon" : "personen"}`]);
    pairs.push(["Ruimbagage", `${b.bag} ${b.bag === 1 ? "koffer" : "koffers"}`]);
    pairs.push(["Handbagage", `${b.trolley} ${b.trolley === 1 ? "trolley" : "trolleys"}`]);

    const field = ([k, v], last) => `<td valign="top" style="padding:12px 0;${last ? "" : `border-bottom:1px solid ${C.line};`}">${p(esc(k), `font-size:13px;color:${C.muted};`)}${p(v, `font-size:15px;font-weight:bold;color:${C.brown};padding-top:3px;`)}</td>`;
    const single = rows.map((r, i) => `<tr>${field(r, i === rows.length - 1)}</tr>`).join("");
    let grid = "";
    for (let i = 0; i < pairs.length; i += 2) {
      grid += `<tr><td valign="top" width="50%" style="padding:10px 8px 0 0;">${p(esc(pairs[i][0]), `font-size:13px;color:${C.muted};`)}${p(pairs[i][1], `font-size:15px;font-weight:bold;color:${C.brown};padding-top:3px;`)}</td>`
        + (pairs[i + 1] ? `<td valign="top" width="50%" style="padding:10px 0 0 8px;">${p(esc(pairs[i + 1][0]), `font-size:13px;color:${C.muted};`)}${p(pairs[i + 1][1], `font-size:15px;font-weight:bold;color:${C.brown};padding-top:3px;`)}</td>` : `<td width="50%"></td>`) + `</tr>`;
    }
    return `<table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${C.cream};border-radius:10px;margin:0 0 16px;">
<tr><td style="padding:12px 12px 16px;">
  <table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${C.brown};border-radius:8px;">
  <tr><td colspan="3" style="padding:14px 16px 4px;">${p(`RIT ${String(x.i + 1).padStart(2, "0")} &middot; ${country === "NL" ? "NEDERLAND" : "SURINAME"}`, `font-size:11px;letter-spacing:1px;color:${C.cream};`)}</td></tr>
  <tr><td style="padding:6px 16px 16px;">${p(esc(from), "font-size:20px;font-weight:bold;color:#FFFFFF;")}</td>
      <td align="center" style="padding:6px 0 16px;">${p("&rarr;", `font-size:20px;color:${C.orange};`)}</td>
      <td align="right" style="padding:6px 16px 16px;">${p(esc(to), "font-size:20px;font-weight:bold;color:#FFFFFF;")}</td></tr>
  </table>
  <table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="padding:4px 4px 0;">${single}</table>
  <table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="padding:0 4px;">${grid}</table>
</td></tr></table>`;
  }).join("");
}

/* Volledige mail. Alle tekstvelden hieronder zijn al veilig (zelf geschreven, of door esc() gegaan). */
export function layout({ preheader, label, title, intro, ref, refLabel, trips, payTitle, payLabel, payAmount, badge, notes }) {
  const block = inner => `<tr><td style="padding:0 24px 28px;background-color:#FFFFFF;">${inner}</td></tr>`;
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html lang="nl"><head><meta content="text/html; charset=UTF-8" http-equiv="Content-Type"><meta name="viewport" content="width=device-width"><meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background-color:#FFFFFF;">
<div style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0;">${esc(preheader)}</div>
<table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation"><tr><td align="center">
<table width="600" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;max-width:600px;color:${C.brown};">
<tr><td align="center" style="padding:30px 24px 24px;background-color:${C.brown};">
  <img src="${LOGO}" width="300" alt="TransferBridge" style="display:block;border:0;outline:none;width:300px;max-width:100%;height:auto;color:#FFFFFF;${FONT}font-size:24px;font-weight:bold;">
  ${p("Connecting Journeys", `margin-top:14px;font-size:12px;letter-spacing:2px;color:${C.cream};`)}
</td></tr>
<tr><td style="background-color:${C.orange};font-size:0;line-height:4px;height:4px;">&nbsp;</td></tr>
<tr><td style="padding:32px 24px 24px;background-color:#FFFFFF;">
  ${p(esc(label), `font-size:12px;font-weight:bold;letter-spacing:1.5px;color:${C.orange};padding-bottom:10px;`)}
  <h1 style="margin:0 0 20px;padding:0;${FONT}font-size:28px;line-height:36px;color:${C.brown};">${esc(title)}</h1>
  ${intro.map(t => p(t, `font-size:15px;line-height:24px;color:${C.brown};padding-bottom:14px;`)).join("")}
</td></tr>
${block(`<table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${C.cream};border-radius:8px;"><tr><td style="padding:18px 20px;">
  ${p(esc(refLabel), `font-size:11px;font-weight:bold;letter-spacing:1px;color:${C.brown};padding-bottom:6px;`)}
  ${p(esc(ref), `font-size:23px;font-weight:bold;color:${C.brown};`)}</td></tr></table>`)}
${block(`<h2 style="margin:0 0 16px;padding:0;${FONT}font-size:20px;color:${C.brown};">Jouw ritgegevens</h2>${trips}`)}
${block(`<table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${C.cream};border-radius:8px;">
  <tr><td colspan="2" style="padding:20px 20px 12px;">${p(esc(payTitle), `font-size:17px;font-weight:bold;color:${C.brown};`)}</td></tr>
  <tr><td style="padding:8px 20px;">${p(esc(payLabel), `font-size:14px;color:${C.brown};`)}</td>
      <td align="right" style="padding:8px 20px;">${p(esc(payAmount), `font-size:24px;font-weight:bold;color:${C.brown};`)}</td></tr>
  <tr><td colspan="2" style="padding:10px 20px 20px;"><table border="0" cellpadding="0" cellspacing="0" role="presentation"><tr>
    <td style="padding:8px 14px;background-color:${badge.bg};border-radius:5px;">${p(esc(badge.text), `font-size:12px;font-weight:bold;color:${badge.fg};`)}</td></tr></table></td></tr>
</table>`)}
${block(`<h2 style="margin:0 0 12px;padding:0;${FONT}font-size:20px;color:${C.brown};">Goed om te weten</h2>
  ${notes.map(t => p(t, `font-size:14px;line-height:23px;color:${C.brown};padding-bottom:12px;`)).join("")}`)}
<tr><td align="center" style="padding:0 24px 32px;background-color:#FFFFFF;"><table border="0" cellpadding="0" cellspacing="0" role="presentation"><tr>
  <td align="center" style="padding:14px 28px;background-color:${C.orange};border-radius:6px;"><a href="mailto:boekingen@transferbridge.nl" style="${FONT}color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:bold;">Neem contact met ons op</a></td>
</tr></table></td></tr>
<tr><td style="padding:0 24px 32px;background-color:#FFFFFF;">
  ${p("Wij wensen je alvast een prettige reis!", `font-size:15px;line-height:24px;color:${C.brown};padding-bottom:16px;`)}
  ${p("Met vriendelijke groet,<br><strong>Team TransferBridge</strong>", `font-size:15px;line-height:24px;color:${C.brown};`)}
</td></tr>
<tr><td style="background-color:${C.orange};font-size:0;line-height:4px;height:4px;">&nbsp;</td></tr>
<tr><td align="center" style="padding:30px 24px;background-color:${C.brown};">
  <img src="${LOGO}" width="220" alt="TransferBridge" style="display:block;border:0;outline:none;width:220px;max-width:100%;height:auto;color:#FFFFFF;${FONT}font-size:20px;font-weight:bold;">
  ${p("Connecting Journeys", `margin-top:12px;padding-bottom:20px;font-size:11px;letter-spacing:1.5px;color:${C.cream};`)}
  ${p("Airport transfers in Nederland en Suriname", `font-size:13px;line-height:22px;color:#FFFFFF;padding-bottom:6px;`)}
  ${p(`<a href="tel:+31852129571" style="color:#FFFFFF;text-decoration:none;">085 212 9571</a><br><a href="mailto:boekingen@transferbridge.nl" style="color:#FFFFFF;text-decoration:none;">boekingen@transferbridge.nl</a><br><a href="https://transferbridge.nl/" style="color:${C.cream};text-decoration:none;">www.transferbridge.nl</a>`, "font-size:13px;line-height:24px;color:#FFFFFF;")}
  <table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation"><tr><td style="padding-top:22px;border-bottom:1px solid ${C.muted};font-size:0;line-height:0;">&nbsp;</td></tr></table>
  ${p("TransferBridge is een handelsnaam van Taxi Vi<br>KvK 75199068", `margin-top:18px;font-size:11px;line-height:19px;color:${C.cream};`)}
  ${p(`<a href="https://transferbridge.nl/voorwaarden.html" style="color:${C.cream};">Algemene voorwaarden</a> &middot; <a href="https://transferbridge.nl/privacy.html" style="color:${C.cream};">Privacy</a>`, `margin-top:8px;font-size:11px;line-height:18px;color:${C.cream};`)}
  ${p("Dit is een automatisch verzonden e-mail.", `margin-top:12px;font-size:11px;line-height:18px;color:${C.cream};`)}
</td></tr>
</table></td></tr></table></body></html>`;
}
