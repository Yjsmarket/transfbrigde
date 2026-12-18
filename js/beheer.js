/* Beheerportaal (beheer.html). Praat alleen met /api/beheer; die controleert bij elke aanroep wie je bent.
   Alles wat uit de database komt wordt als tekst getoond (textContent), nooit als HTML. */
import { legKinds, legUtc, LEG, CONFIG } from "./pricing.js";

const $ = s => document.querySelector(s);
const SCREENS = { login: "#scrLogin", "mfa-instellen": "#scrSetup", "mfa-code": "#scrCode", binnen: "#scrApp" };
const WERK = { nieuw: "Nieuw", bevestigd: "Bevestigd", ingepland: "Ingepland", afgerond: "Afgerond", geannuleerd: "Geannuleerd" };
const SOORT = { betaal: "Vaste prijs", spoed: "Spoed", offerte: "Offerte" };

let stap = null, pagina = 0, current = null, busy = false, factorId = "";

/* ---------- Server ---------- */
async function api(actie, data = {}) {
  let r, j = {};
  try {
    r = await fetch("/api/beheer", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store", body: JSON.stringify({ actie, ...data }) });
    j = await r.json().catch(() => ({}));
  } catch (_) { return { ok: false, message: "Geen verbinding. Controleer je internet en probeer het opnieuw." }; }
  if (j.stap && j.stap !== stap) show(j.stap);
  return { ok: r.ok, status: r.status, ...j };
}

/* ---------- Schermen ---------- */
function show(s) {
  const prev = stap;
  stap = s;
  $("#loading").hidden = true;
  for (const [k, sel] of Object.entries(SCREENS)) $(sel).hidden = k !== s;
  $("#who").hidden = s !== "binnen";
  if (s !== "binnen" && $("#dlg").open) $("#dlg").close();
  if (s === "login") { $("#lPass").value = ""; setTimeout(() => $("#lEmail").focus(), 0); }
  if (s === "mfa-code") { $("#cCode").value = ""; setTimeout(() => $("#cCode").focus(), 0); }
  if (s === "mfa-instellen" && prev !== s) startSetup();
  if (s === "binnen" && prev !== s) load(true);
}
const setErr = (sel, msg) => { $(sel).textContent = msg || ""; };
async function guard(btn, fn) {
  if (busy) return;
  busy = true; if (btn) btn.disabled = true;
  try { await fn(); } finally { busy = false; if (btn) btn.disabled = false; }
}

/* ---------- Inloggen ---------- */
$("#fLogin").addEventListener("submit", e => {
  e.preventDefault();
  guard(e.submitter, async () => {
    setErr("#lErr");
    const email = $("#lEmail").value.trim(), password = $("#lPass").value;
    if (!email || !password) return setErr("#lErr", "Vul je e-mailadres en wachtwoord in.");
    const r = await api("login", { email, password });
    $("#lPass").value = "";
    if (!r.ok) setErr("#lErr", r.message || "Inloggen lukt niet.");
  });
});

async function startSetup() {
  setErr("#sErr"); $("#qr").removeAttribute("src"); $("#secret").textContent = "";
  const r = await api("mfa-start");
  if (r.stap !== "mfa-instellen") return;
  if (!r.ok || !r.qr) return setErr("#sErr", r.message || "Koppelen lukt nu niet. Ververs de pagina.");
  factorId = r.factor || "";
  $("#qr").src = r.qr;
  $("#secret").textContent = (r.secret || "").replace(/(.{4})/g, "$1 ").trim();
  $("#sCode").value = ""; $("#sCode").focus();
}
async function sendCode(input, errSel) {
  setErr(errSel);
  const code = input.value.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return setErr(errSel, "Vul de 6 cijfers uit de app in.");
  const r = await api("mfa-code", { code, factor: stap === "mfa-instellen" ? factorId : undefined });
  input.value = "";
  if (r.stap !== "binnen") setErr(errSel, r.message || "Dat lukte niet. Ververs de pagina en probeer het opnieuw.");
}
$("#fSetup").addEventListener("submit", e => { e.preventDefault(); guard(e.submitter, () => sendCode($("#sCode"), "#sErr")); });
$("#fCode").addEventListener("submit", e => { e.preventDefault(); guard(e.submitter, () => sendCode($("#cCode"), "#cErr")); });

$("#logout").addEventListener("click", () => guard($("#logout"), async () => { await api("uitloggen"); show("login"); }));

/* ---------- Opmaak ---------- */
const eur = n => "€" + Number(n || 0).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = r => Number(r.bedrag) > 0 ? eur(r.bedrag) : "Op maat";
const fmtTs = (iso, tz = "Europe/Amsterdam") => iso ? new Date(iso).toLocaleString("nl-NL", { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-";

/* Eerste rit: datum, tijd en richting in de tijd van het land waar die rit is. */
function firstLeg(rit) {
  try {
    const b = { ...rit, legs: { ...(rit.legs || {}) } };
    let best = null;
    for (const k of legKinds(b)) { const t = legUtc(b, k); if (Number.isFinite(t) && (!best || t < best.t)) best = { k, t, L: b.legs[k] }; }
    if (!best) return null;
    const def = LEG[best.k], tz = CONFIG.TZ[def.country];
    const day = new Date(best.t).toLocaleDateString("nl-NL", { timeZone: tz, weekday: "short", day: "numeric", month: "short" });
    const time = def.fields.includes("time") && best.L.time ? best.L.time : "";
    return { when: time ? `${day} · ${time}` : day, title: def.title, land: def.country === "NL" ? "NL-tijd" : "SR-tijd", legs: legKinds(b).length };
  } catch (_) { return null; }
}
function payInfo(row) {
  if (!row.mollie_id) return ["Geen online betaling", "muted"];
  return {
    betaald: ["Betaald", "ok"], open: ["Wacht op betaling", "warn"], mislukt: ["Betaling mislukt", "bad"],
    verlopen: ["Niet betaald (verlopen)", "bad"], geannuleerd: ["Betaling afgebroken", "bad"], terugbetaald: ["Terugbetaald", "muted"]
  }[row.betaalstatus] || [row.betaalstatus, "muted"];
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
const tag = (text, kind) => el("span", `adm__tag adm__tag--${kind}`, text);

/* ---------- Lijst ---------- */
function filters() { return { zoek: $("#fZoek").value.trim(), weergave: $("#fWeergave").value, werkstatus: $("#fStatus").value }; }
async function load(reset) {
  if (reset) pagina = 0;
  setErr("#listErr");
  const r = await api("lijst", { ...filters(), pagina });
  if (r.stap !== "binnen") return;
  if (!r.ok) return setErr("#listErr", r.message || "Laden lukt niet.");
  $("#whoMail").textContent = r.email || "";
  if (reset) $("#list").replaceChildren();
  for (const row of r.rijen || []) $("#list").append(rowEl(row));
  $("#empty").hidden = $("#list").children.length > 0;
  $("#more").hidden = !r.meer;
}
function rowEl(row) {
  const b = el("button", "adm__row"); b.type = "button";
  const leg = row.rit ? firstLeg(row.rit) : null;
  const c1 = el("div", "adm__c adm__c--when");
  c1.append(el("b", "", leg ? leg.when : (row.ritdatum ? fmtTs(row.ritdatum) : "-")), el("small", "", leg ? `${leg.title}${leg.legs > 1 ? ` + ${leg.legs - 1} rit${leg.legs > 2 ? "ten" : ""}` : ""} · ${leg.land}` : ""));
  const c2 = el("div", "adm__c");
  c2.append(el("b", "", row.naam), el("small", "", row.telefoon || row.email));
  const c3 = el("div", "adm__c");
  c3.append(el("b", "", money(row)), el("small", "adm__wrap", `${SOORT[row.soort] || "-"} · ${row.ref}`));
  const c4 = el("div", "adm__c adm__c--tags");
  const [pt, pk] = payInfo(row);
  c4.append(tag(WERK[row.werkstatus] || row.werkstatus, `w-${row.werkstatus}`), tag(pt, pk));
  if (row.test === "true") c4.append(tag("TEST", "test"));
  b.append(c1, c2, c3, c4);
  b.addEventListener("click", () => openDetail(row.ref));
  return b;
}
let t;
$("#fZoek").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => load(true), 350); });
$("#fWeergave").addEventListener("change", () => load(true));
$("#fStatus").addEventListener("change", () => load(true));
$("#fFilter").addEventListener("submit", e => { e.preventDefault(); load(true); });
$("#more").addEventListener("click", () => guard($("#more"), async () => { pagina++; await load(false); }));

/* ---------- Detail ---------- */
async function openDetail(ref) {
  const r = await api("detail", { ref });
  if (r.stap !== "binnen") return;
  if (!r.ok) return setErr("#listErr", r.message || "Openen lukt niet.");
  fillDetail(r.boeking, r.log || []);
  if (!$("#dlg").open) $("#dlg").showModal();
}
function fillDetail(bk, log) {
  current = bk;
  const extra = bk.boeking || {};
  $("#dName").textContent = bk.naam;
  $("#dRef").textContent = bk.ref;
  $("#dTest").hidden = extra.test !== true;
  const tel = String(bk.telefoon || "").replace(/[^\d+]/g, "");
  $("#dTel").hidden = !tel; if (tel) $("#dTel").href = `tel:${tel}`;
  $("#dMail").href = `mailto:${encodeURIComponent(bk.email).replace(/%40/g, "@")}?subject=${encodeURIComponent(`Je rit bij TransferBridge (${bk.ref})`)}`;
  $("#dTelTxt").textContent = bk.telefoon || "-";
  $("#dMailTxt").textContent = bk.email;
  $("#dTraveller").textContent = extra.reiziger || "Zelfde als boeker";
  $("#dAmount").textContent = `${money(bk)} · ${SOORT[extra.soort] || "-"}`;
  $("#dPay").textContent = payInfo(bk)[0] + (bk.mollie_id ? ` (Mollie ${bk.mollie_id})` : "");
  $("#dCreated").textContent = fmtTs(bk.aangemaakt);
  $("#dNews").textContent = bk.nieuwsbrief ? "Ja, wil aanbiedingen ontvangen" : "Nee";
  $("#eStatus").value = bk.werkstatus;
  $("#eNote").value = bk.notitie_intern || "";
  setErr("#eErr"); $("#eOk").textContent = "";
  $("#dSummary").textContent = bk.samenvatting || "";
  $("#dNoteWrap").hidden = !bk.opmerking; $("#dNote").textContent = bk.opmerking || "";
  const ul = $("#dLog"); ul.replaceChildren();
  ul.append(el("li", "", `${fmtTs(bk.aangemaakt)} · Website · Boeking ontvangen`));
  for (const l of [...log].reverse()) ul.append(el("li", "", `${fmtTs(l.tijd)} · ${l.door} · ${l.wijziging}`));
}
$("#fEdit").addEventListener("submit", e => {
  e.preventDefault();
  if (!current) return;
  guard(e.submitter, async () => {
    setErr("#eErr"); $("#eOk").textContent = "";
    const r = await api("wijzig", { ref: current.ref, werkstatus: $("#eStatus").value, notitie: $("#eNote").value });
    if (r.stap !== "binnen") return;
    if (!r.ok) return setErr("#eErr", r.message || "Opslaan lukt niet.");
    if (r.ongewijzigd) { $("#eOk").textContent = "Er was niets veranderd."; return; }
    const d = await api("detail", { ref: current.ref });
    if (d.ok) fillDetail(d.boeking, d.log || []);
    $("#eOk").textContent = "Opgeslagen.";
    load(true);
  });
});
$("#dClose").addEventListener("click", () => $("#dlg").close());
$("#dlg").addEventListener("click", e => { if (e.target === $("#dlg")) $("#dlg").close(); });

/* ---------- Start ---------- */
(async () => {
  const r = await api("status");
  if (!r.stap) { $("#loading").textContent = r.message || "Het portaal is even niet bereikbaar. Ververs de pagina."; return; }
  if (r.email) $("#whoMail").textContent = r.email;
})();
