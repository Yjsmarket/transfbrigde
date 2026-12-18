import {
  CONFIG, LEG, DIRS, OTHER, LIMITS, NL_ZONES, NL_RUSH, RUSH_HOURS, MAX_VEHICLES,
  nlZone, fmtPc, legKinds as kindsOf, legData as dataOf, canUpgrade as upgradeOk, plan as planOf, vehText,
  priced as pricedOf, mode, total, eur, fmtDay, validateLegs as legErrors, validateContact as contactErrors
} from "./pricing.js";

(() => {
  /* ---------- Instellingen: komen uit js/config.js; prijslogica uit js/pricing.js (ook gebruikt door de server) ---------- */
  const { WA_NUMBER, MAIL_BOOKINGS, GOOGLE_PLACES_KEY } = CONFIG;
  const waUrl = t => `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(t)}`;
  const waPretty = () => "+" + WA_NUMBER.replace(/^31(6)(\d{8})$/, "31 $1 $2");

  const pad = n => String(n).padStart(2, "0");
  const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const state = {
    step: 0, type: "nl", dir: "to", trip: "enkel",
    pax: 2, bag: 2, trolley: 2, upgrade: false,
    legs: {},
    done: null,
    payOnline: false      // wordt true als de server meldt dat online betalen (Mollie) aan staat
  };
  const legKinds = () => kindsOf(state);
  const legData = k => dataOf(state, k);
  const canUpgrade = () => upgradeOk(state);
  const plan = (country, zone) => planOf(state, country, zone);
  const priced = () => pricedOf(state);

  /* ---------- Stap 1 ---------- */
  const $ = s => document.querySelector(s);
  function renderTrip() {
    document.querySelectorAll("#segType button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.type === state.type)));
    $("#segDir").innerHTML = DIRS[state.type].map(([v, t]) => `<button type="button" data-dir="${v}" aria-pressed="${v === state.dir}">${t}</button>`).join("");
    document.querySelectorAll("#segTrip button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.trip === state.trip)));
    const n = legKinds().length;
    $("#tripNote span").textContent = `Je boeking krijgt ${n} ${n === 1 ? "rit" : "ritten"}: ${legKinds().map(k => LEG[k].title.replace(/^\w/, c => c.toLowerCase())).join(", ")}.`;
  }
  $("#segType").addEventListener("click", e => { const b = e.target.closest("[data-type]"); if (!b) return; setType(b.dataset.type); });
  $("#segDir").addEventListener("click", e => { const b = e.target.closest("[data-dir]"); if (!b) return; state.dir = b.dataset.dir; render(); });
  $("#segTrip").addEventListener("click", e => { const b = e.target.closest("[data-trip]"); if (!b) return; state.trip = b.dataset.trip; render(); });
  function setType(t) { state.type = t; state.dir = DIRS[t][0][0]; render(); }

  /* ---------- Stap 2: ritten ---------- */
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${label}</option>`;
  const FIELD = {
    place: (k, L) => `<div class="f"><label for="${k}-place">${k === "sr-from" ? "Bestemming" : "Ophalen in"}</label><select id="${k}-place" data-f="place">${opt("Paramaribo", "Paramaribo", L.place)}${opt("Anders", "Andere plaats in Suriname (offerte)", L.place)}</select><span class="f__err"></span></div>`,
    addr: (k, L) => LEG[k].country === "NL"
      ? `<div class="f f--wide f--ac"><label for="${k}-addr">${k === "nl-to" ? "Ophaaladres" : "Afleveradres"}</label><div class="ac-wrap"><input id="${k}-addr" data-f="addr" value="${esc(L.addr)}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${k}-addr-list" aria-describedby="${k}-addr-hint" placeholder="Begin met je straat of postcode"><ul class="ac" id="${k}-addr-list" role="listbox" aria-label="Adressuggesties" hidden></ul></div><span class="f__hint" id="${k}-addr-hint" aria-live="polite">${zoneHint(L.addr)}</span><span class="f__err"></span></div>`
      : GOOGLE_PLACES_KEY
      ? `<div class="f f--wide f--ac"><label for="${k}-addr">${k === "sr-from" ? "Adres in Suriname" : "Ophaaladres in Suriname"}</label><div class="ac-wrap"><input id="${k}-addr" data-f="addr" value="${esc(L.addr)}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${k}-addr-list" placeholder="Straat, wijk, district"><ul class="ac" id="${k}-addr-list" role="listbox" aria-label="Adressuggesties" hidden></ul></div><span class="f__err"></span></div>`
      : `<div class="f"><label for="${k}-addr">${k === "sr-from" ? "Adres in Suriname" : "Ophaaladres in Suriname"}</label><input id="${k}-addr" data-f="addr" value="${esc(L.addr)}" autocomplete="street-address" placeholder="Straat, wijk, district"><span class="f__err"></span></div>`,
    flight: (k, L) => `<div class="f"><label for="${k}-flight">Vluchtnummer${LEG[k].airport ? "" : " (optioneel)"}</label><input id="${k}-flight" data-f="flight" value="${esc(L.flight || "")}" placeholder="Bijv. KL 713" autocapitalize="characters"><span class="f__err"></span></div>`,
    date: (k, L) => `<div class="f"><label for="${k}-date">${LEG[k].airport ? "Aankomstdatum" : "Datum"}</label><input id="${k}-date" data-f="date" type="date" value="${esc(L.date)}" min="${isoDay(new Date())}"><span class="f__err"></span></div>`,
    time: (k, L) => `<div class="f"><label for="${k}-time">${k === "nl-from" ? "Geplande landingstijd" : "Ophaaltijd"}</label><input id="${k}-time" data-f="time" type="time" value="${esc(L.time)}"><span class="f__err"></span></div>`
  };
  /* Gebied en prijs onder het adresveld (Nederland) */
  function zoneHint(addr) {
    if (!addr.trim()) return "Kies je adres uit de lijst. Je gebied en prijs zie je dan meteen.";
    const { pc, zone } = nlZone(addr);
    if (!pc) return "Vul ook je postcode in, dan zie je je prijs.";
    if (!zone) return `Postcode ${fmtPc(pc)} valt buiten onze vaste gebieden. Je krijgt een offerte.`;
    const d = NL_ZONES[zone];
    return `<b>Gebied ${zone}</b> · auto ${eur(d.auto)}, bus ${eur(d.bus)}`;
  }
  function renderLegs() {
    $("#legs").innerHTML = legKinds().map((k, i) => {
      const def = LEG[k], L = legData(k);
      const note = k === "sr-from"
        ? `<div class="note"><svg aria-hidden="true"><use href="#plane"/></svg><span>Je kiest hier geen ophaaltijd. Je chauffeur volgt je vlucht en wacht totdat je de normale aankomstformaliteiten hebt afgerond, zonder extra kosten. <a class="note__link" href="#wachten">Zo werkt het wachten</a></span></div>`
        : k === "nl-from"
        ? `<div class="note"><svg aria-hidden="true"><use href="#plane"/></svg><span>Je chauffeur wacht in <b>Vertrekhal 3C</b>. 75 minuten wachten na de werkelijke landing is inbegrepen.</span></div>`
        : "";
      return `<div class="leg" data-leg="${k}"><div class="leg__head"><span class="leg__n">RIT ${i + 1}</span><h4>${def.title}</h4><span class="leg__flag">${def.country === "NL" ? "NEDERLAND · NL-TIJD" : "SURINAME · SR-TIJD"}</span></div>
        <div class="grid2">${def.fields.map(f => FIELD[f](k, L)).join("")}</div>${note}</div>`;
    }).join("");
  }
  const clearErr = el => { const f = el.closest(".f"); if (f) { f.classList.remove("is-err"); f.querySelector(".f__err").textContent = ""; } };
  $("#legs").addEventListener("input", e => {
    const f = e.target.dataset.f; if (!f) return;
    const k = e.target.closest("[data-leg]").dataset.leg;
    legData(k)[f] = e.target.value; clearErr(e.target);
    if (f === "addr" && LEG[k].country === "NL") { const h = document.getElementById(`${k}-addr-hint`); if (h) h.innerHTML = zoneHint(e.target.value); renderVeh(); }
    renderSum();
  });
  $("#legs").addEventListener("change", e => { const f = e.target.dataset.f; if (f !== "place") return; legData(e.target.closest("[data-leg]").dataset.leg)[f] = e.target.value; clearErr(e.target); renderVeh(); renderSum(); });

  /* ---------- Adressuggesties (Nederland) via PDOK Locatieserver ----------
     Gratis adresdatabase van de overheid, geen sleutel nodig. Werkt PDOK even niet,
     dan typt de klant het adres gewoon zelf; de prijs komt uit de eigen postcodelijst. */
  const PDOK = "https://api.pdok.nl/bzk/locatieserver/search/v3_1/suggest";
  const ac = { input: null, items: [], idx: -1, timer: 0, ctrl: null };
  const acList = () => ac.input && document.getElementById(ac.input.getAttribute("aria-controls"));
  function acClose() {
    const ul = acList(); clearTimeout(ac.timer); ac.ctrl?.abort();
    if (ul) { ul.hidden = true; ul.textContent = ""; }
    if (ac.input) { ac.input.setAttribute("aria-expanded", "false"); ac.input.removeAttribute("aria-activedescendant"); }
    ac.items = []; ac.idx = -1;
  }
  function acShow() {
    const ul = acList(); if (!ul) return;
    ul.textContent = "";
    ac.items.forEach((t, i) => {
      const li = document.createElement("li");
      li.id = `${ul.id}-${i}`; li.setAttribute("role", "option"); li.textContent = t;
      li.setAttribute("aria-selected", String(i === ac.idx));
      li.addEventListener("mousedown", e => { e.preventDefault(); acPick(i); });
      ul.append(li);
    });
    ul.hidden = !ac.items.length;
    ac.input.setAttribute("aria-expanded", String(!!ac.items.length));
    if (ac.idx >= 0) ac.input.setAttribute("aria-activedescendant", `${ul.id}-${ac.idx}`); else ac.input.removeAttribute("aria-activedescendant");
  }
  function acPick(i) {
    const input = ac.input, t = ac.items[i]; if (!input || !t) return;
    input.value = t; acClose(); placesSession = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  /* Suriname: Google Places Autocomplete (alleen adressen in Suriname). Alleen de getypte tekst gaat naar Google. */
  const PLACES = "https://places.googleapis.com/v1/places:autocomplete";
  let placesSession = "";
  async function suggestNL(q, signal) {
    const r = await fetch(`${PDOK}?q=${encodeURIComponent(q)}&fq=type:adres&rows=6`, { signal });
    if (!r.ok) return [];
    const docs = (await r.json())?.response?.docs;
    return Array.isArray(docs) ? docs.map(d => d && d.weergavenaam) : [];
  }
  async function suggestSR(q, signal) {
    if (!placesSession) placesSession = crypto.randomUUID?.() || String(Date.now());
    const r = await fetch(PLACES, {
      method: "POST", signal,
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GOOGLE_PLACES_KEY },
      body: JSON.stringify({ input: q, includedRegionCodes: ["sr"], languageCode: "nl", sessionToken: placesSession })
    });
    if (!r.ok) return [];
    const list = (await r.json())?.suggestions;
    return Array.isArray(list) ? list.map(x => x?.placePrediction?.text?.text).slice(0, 6) : [];
  }
  async function acFetch(input, q) {
    ac.ctrl?.abort(); ac.ctrl = new AbortController();
    try {
      const sr = input.id.startsWith("sr-");
      const items = await (sr ? suggestSR : suggestNL)(q, ac.ctrl.signal);
      if (ac.input !== input || document.activeElement !== input) return;
      ac.items = items.filter(t => typeof t === "string" && t.length <= 200);
      ac.idx = -1; acShow();
    } catch (_) { /* geen suggesties: klant typt zelf verder */ }
  }
  $("#legs").addEventListener("input", e => {
    const el = e.target; if (el.getAttribute("role") !== "combobox" || !e.isTrusted) return;
    if (ac.input !== el) { acClose(); ac.input = el; }
    clearTimeout(ac.timer);
    const q = el.value.trim();
    if (q.length < 3) { acClose(); return; }
    ac.timer = setTimeout(() => acFetch(el, q), el.id.startsWith("sr-") ? 350 : 220);   // Google: iets minder aanvragen
  });
  $("#legs").addEventListener("keydown", e => {
    if (e.target !== ac.input || !ac.items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = ac.items.length;
      ac.idx = e.key === "ArrowDown" ? (ac.idx + 1) % n : (ac.idx <= 0 ? n - 1 : ac.idx - 1);
      acShow();
    } else if (e.key === "Enter" && ac.idx >= 0) { e.preventDefault(); acPick(ac.idx); }
    else if (e.key === "Escape") { e.preventDefault(); acClose(); }
  });
  $("#legs").addEventListener("focusout", e => { if (e.target === ac.input) setTimeout(() => { if (document.activeElement !== ac.input) acClose(); }, 120); });

  function validateLegs() {
    const errs = legErrors(state);
    document.querySelectorAll("#legs .f.is-err").forEach(box => { box.classList.remove("is-err"); box.querySelector(".f__err").textContent = ""; });
    for (const { k, f, msg } of errs) {
      const el = document.getElementById(`${k}-${f}`); if (!el) continue;
      const box = el.closest(".f"); if (box.classList.contains("is-err")) continue;
      box.classList.add("is-err"); box.querySelector(".f__err").textContent = msg;
    }
    return !errs.length;
  }

  /* ---------- Stap 3: passagiers en bagage ---------- */
  document.querySelector('[data-step="2"]').addEventListener("click", e => {
    const b = e.target.closest("[data-c]"); if (!b) return;
    const c = b.dataset.c, [lo, hi] = LIMITS[c];
    state[c] = Math.max(lo, Math.min(hi, state[c] + Number(b.dataset.d)));
    if (!canUpgrade()) state.upgrade = false;
    render();
  });
  $("#c-upgrade").addEventListener("change", e => { state.upgrade = e.target.checked; renderVeh(); renderSum(); });

  function vehLine(country, p) {
    const ico = p.b ? "bus" : "car";
    const why = p.upgraded ? "Je hebt gekozen voor een bus, voor meer ruimte."
      : p.a + p.b > 1 ? "Past niet in één bus. Elk voertuig krijgt een eigen chauffeur. Alles in één boeking en één betaling."
      : p.b ? "Te veel voor een auto. Een bus heeft plek voor 7 personen, 6 koffers en 4 trolleys."
      : "Een auto heeft plek voor 4 personen, 2 koffers en 2 trolleys.";
    return `<div class="veh"><span class="veh__ico"><svg aria-hidden="true"><use href="#${ico}"/></svg></span><span><strong>${country ? country + ": " : ""}wij sturen ${vehText(p)}</strong><span>${why}</span></span></div>`;
  }
  function renderVeh() {
    ["pax", "bag", "trolley"].forEach(c => $("#c-" + c).textContent = state[c]);
    const countries = [...new Set(legKinds().map(k => LEG[k].country))];
    const zone = legKinds().filter(k => LEG[k].country === "NL").map(k => nlZone(legData(k).addr).zone).find(Boolean) || null;
    const plans = countries.map(c => [c, plan(c, zone)]);
    let html;
    if (plans.some(([, p]) => !p)) {
      html = `<div class="veh"><span class="veh__ico"><svg aria-hidden="true"><use href="#bus"/></svg></span><span><strong>Groepsvervoer op maat</strong><span>Zoveel mensen of bagage past niet in ${MAX_VEHICLES} voertuigen. Je krijgt een vrijblijvende prijsopgave.</span></span></div>`;
    } else if (plans.length === 2 && vehText(plans[0][1]) === vehText(plans[1][1])) {
      html = vehLine("", plans[0][1]);
    } else {
      html = plans.map(([c, p]) => vehLine(plans.length > 1 ? (c === "NL" ? "Nederland" : "Suriname") : "", p)).join("");
    }
    $("#veh").innerHTML = html;
    const up = canUpgrade();
    $("#upgradeRow").hidden = !up;
    $("#c-upgrade").checked = up && state.upgrade;
  }

  /* ---------- Samenvatting ---------- */
  function renderSum() {
    const P = priced(), m = mode(P);
    $("#sumLegs").innerHTML = P.map(p => {
      const when = `${fmtDay(p.L.date)}${p.def.fields.includes("time") && p.L.time ? " · " + p.L.time : p.k === "sr-from" ? " · op je landingstijd" : ""}`;
      const veh = p.veh ? ` · ${vehText(p.veh)}` : "";
      const right = p.status === "ok" ? `<em>${eur(p.price)}</em>` : p.status === "quote" ? `<em class="q">offerte</em>` : `<em class="q">postcode?</em>`;
      return `<li><b>RIT ${p.i + 1}</b><span>${p.def.title}<small>${when}${veh}</small></span>${right}</li>${p.fee ? `<li><b></b><span>Spoedtoeslag ${Math.round(NL_RUSH * 100)}%<small>alleen op deze Nederlandse rit</small></span><em>${eur(p.fee)}</em></li>` : ""}`;
    }).join("");
    $("#sumVeh").textContent = `${state.pax} ${state.pax === 1 ? "persoon" : "personen"} · ${state.bag} ${state.bag === 1 ? "koffer" : "koffers"} · ${state.trolley} ${state.trolley === 1 ? "trolley" : "trolleys"}`;
    const sum = total(P);
    const open = P.some(p => p.status !== "ok");
    $("#sumTotalLabel").textContent = open ? (sum ? "Bekend deel" : "Totaal") : "Totaal";
    $("#sumTotal").textContent = open && !sum ? (P.some(p => p.status === "quote") ? "Offerte" : "–") : eur(sum);
    $("#sumMode").innerHTML = m === "betaal" && state.payOnline
      ? "<b>Prijs bekend.</b> Je betaalt direct via de beveiligde betaalpagina van Mollie, met iDEAL of een andere methode. Na je betaling staat je rit vast."
      : m === "betaal"
      ? "<b>Prijs bekend.</b> Verstuur je aanvraag. Wij checken je rit en mailen je een betaallink. Na je betaling staat je rit vast."
      : m === "spoed"
      ? `<b>Spoedaanvraag.</b> Je rit is binnen ${RUSH_HOURS} uur. We kijken eerst of er een chauffeur vrij is. Daarna krijg je een betaallink die 30 minuten geldig is. Een bevestigde spoedrit wordt bij annuleren niet terugbetaald.`
      : "<b>Offerte.</b> Voor (een deel van) je reis maken we een prijs op maat. Je krijgt een vrijblijvende prijsopgave per e-mail. Je betaalt nu niets.";
    const ms = $("#modeNote");
    ms.className = "note " + (m === "betaal" ? "note--ok" : "note--warn");
    ms.querySelector("span").innerHTML = $("#sumMode").innerHTML;
    $("#next").hidden = state.step === 3 || !!state.done;
    $("#send").hidden = state.step !== 3 || !!state.done;
    $("#send .lbl").textContent = m === "betaal" && state.payOnline ? `Betalen ${eur(sum)}` : "Aanvraag versturen";
    $("#mTotal").textContent = $("#sumTotal").textContent;
    $("#mLabel").textContent = `Jouw boeking · ${P.length} ${P.length === 1 ? "rit" : "ritten"}`;
  }

  /* ---------- Stappen ---------- */
  function showStep(n) {
    state.step = n;
    document.querySelectorAll("[data-step]").forEach(c => c.hidden = Number(c.dataset.step) !== n || !!state.done);
    document.querySelectorAll(".steps button").forEach((b, i) => { b.toggleAttribute("aria-current", false); if (i === n) b.setAttribute("aria-current", "step"); b.classList.toggle("is-done", i < n); });
    $("#prev").style.visibility = n === 0 ? "hidden" : "";
    renderSum();
  }
  const contact = () => ({ name: val("#c-name"), email: val("#c-mail"), tel: val("#c-tel"), tname: val("#c-tname"), ttel: val("#c-ttel"), note: val("#c-note"), terms: $("#c-terms").checked, news: $("#c-news").checked });
  function validateContact() {
    const errs = contactErrors(contact()), ids = { name: "#c-name", email: "#c-mail", tel: "#c-tel", ttel: "#c-ttel" };
    for (const [f, id] of Object.entries(ids)) {
      const e = errs.find(x => x.f === f), box = $(id).closest(".f");
      box.classList.toggle("is-err", !!e); box.querySelector(".f__err").textContent = e ? e.msg : "";
    }
    const t = errs.find(x => x.f === "terms"); $("#termsErr").textContent = t ? t.msg : "";
    return !errs.length;
  }
  $("#next").addEventListener("click", () => {
    if (state.step === 1 && !validateLegs()) { document.querySelector(".f.is-err input, .f.is-err select")?.focus(); return; }
    if (state.step < 3) { showStep(state.step + 1); document.getElementById("boeken").scrollIntoView({ block: "start" }); }
  });

  /* ---------- Versturen ----------
     Alles gaat via de server (/api/betaal): die rekent de prijs opnieuw uit en mailt de aanvraag naar TransferBridge.
     Vaste prijs en online betalen aan: de server maakt ook een Mollie-betaling en de klant gaat naar de betaalpagina.
     Spoed, offerte, of online betalen uit: alleen een aanvraag, wij mailen een betaallink of offerte. */
  const val = id => $(id).value.trim();
  const bookingData = () => ({
    type: state.type, dir: state.dir, trip: state.trip,
    pax: state.pax, bag: state.bag, trolley: state.trolley, upgrade: state.upgrade,
    legs: Object.fromEntries(legKinds().map(k => [k, legData(k)]))
  });
  const sendErrText = $("#sendErr span").innerHTML;
  const showErr = html => { $("#sendErr span").innerHTML = html || sendErrText; $("#sendErr").hidden = false; };
  const isMollie = u => { try { const x = new URL(u); return x.protocol === "https:" && (x.hostname === "mollie.com" || x.hostname.endsWith(".mollie.com")); } catch (_) { return false; } };
  const REF = /^TB-(A-[A-Z0-9]{6,12}|\d{4,9})$/;   // TB-1001 (doorlopend) of TB-A-... (reserve)

  /* Geeft "redirect" terug als de browser naar Mollie gaat, anders niets. */
  async function send(P) {
    const pay = state.payOnline && mode(P) === "betaal";
    let r, j = {};
    try {
      r = await fetch("/api/betaal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ booking: bookingData(), contact: contact(), expected: total(P), pay }) });
      j = await r.json().catch(() => ({}));
    } catch (_) { showErr(); return; }                                   // server niet bereikbaar
    if (r.ok && pay && j.checkoutUrl && isMollie(j.checkoutUrl)) {
      try { sessionStorage.setItem("tb_pay", JSON.stringify({ id: j.paymentId, ref: j.ref })); } catch (_) {}
      location.href = j.checkoutUrl;
      return "redirect";
    }
    if (r.ok && REF.test(j.ref || "")) { finish(j.ref, ["betaal", "spoed", "offerte"].includes(j.mode) ? j.mode : mode(P)); return; }
    if (r.status === 409 || r.status === 422) {                          // prijs of soort is veranderd (bijv. nu spoed), of invoer klopt niet
      if (r.status === 409) state.payOnline = false;                     // de volgende klik gaat als aanvraag, zodat de klant niet vast blijft zitten
      render(); showStep(3);
      showErr(j.message ? String(j.message).replace(/</g, "&lt;") : "");
      return;
    }
    if (r.status === 429) { showErr("Je hebt het net een paar keer geprobeerd. Wacht een minuut en probeer het opnieuw."); return; }
    showErr();
  }

  $("#send").addEventListener("click", async () => {
    $("#sendErr").hidden = true;
    if (!validateContact()) { document.querySelector(".f.is-err input")?.focus(); return; }
    const btn = $("#send"), label = btn.querySelector(".lbl"), was = label.textContent;
    btn.disabled = true;
    const P = priced();
    label.textContent = state.payOnline && mode(P) === "betaal" ? "Naar betalen…" : "Versturen…";
    let done;
    try { done = await send(P); }
    catch (_) { showErr(); }
    finally {
      if (done !== "redirect") { btn.disabled = false; label.textContent = was; renderSum(); }   // bij Mollie blijft de knop uit
    }
  });
  $("#prev").addEventListener("click", () => showStep(Math.max(0, state.step - 1)));
  document.querySelector(".steps").addEventListener("click", e => {
    const b = e.target.closest("[data-go]"); if (!b) return;
    const to = Number(b.dataset.go);
    if (to > 1 && state.step <= 1 && !validateLegs()) { showStep(1); return; }
    showStep(to);
  });

  function finish(ref, m) {
    state.done = m;
    const steps = [
      ["on", "Je aanvraag is binnen", `Bewaar je aanvraagcode <b>${ref}</b>. Je krijgt ook een bevestiging per e-mail.`],
      ["now", m === "spoed" ? "Wij zoeken een chauffeur" : m === "offerte" ? "Je krijgt een prijsopgave" : "Wij checken je rit",
        m === "spoed" ? "Is er een vrij? Dan krijg je een betaallink die 30 minuten geldig is." : m === "offerte" ? "Vrijblijvend, per e-mail. Je betaalt nu niets." : "Daarna mailen we je een betaallink."],
      ["", "Betalen en klaar", "Na je betaling staat je rit vast en krijg je je boekingsnummer."],
      ["", "Gegevens van je chauffeur", "Vóór je rit krijg je de naam en het nummer van je chauffeur, en het merk, de kleur en het kenteken van de auto."]
    ];
    $("#doneCard").innerHTML = `<div class="done"><h3>Bedankt. We hebben je aanvraag ontvangen.</h3>
      <p class="card__hint done__hint">Vragen over je aanvraag? Mail <a href="mailto:${MAIL_BOOKINGS}">${MAIL_BOOKINGS}</a>.</p>
      <ol class="track">${steps.map(([s, t, d]) => `<li class="${s === "on" ? "is-on" : s === "now" ? "is-now" : ""}"><i aria-hidden="true"></i><span><strong>${t}</strong><span>${d}</span></span></li>`).join("")}</ol>
      <button type="button" class="btn btn--ghost" id="again">Nog een rit boeken</button></div>`;
    $("#doneCard").hidden = false; $("#navSteps").hidden = true; document.querySelector(".steps").hidden = true;
    document.querySelectorAll("[data-step]").forEach(c => c.hidden = true);
    $("#doneCard").scrollIntoView({ block: "start" });
    $("#again").addEventListener("click", () => { state.done = null; $("#doneCard").hidden = true; $("#navSteps").hidden = false; document.querySelector(".steps").hidden = false; showStep(0); });
  }

  /* Het blok "Aankomst op Zanderij" hoort alleen bij reizen met een Surinaamse rit */
  function renderWait() { $("#wachten").hidden = state.type === "nl"; }

  function render() { renderTrip(); renderLegs(); renderVeh(); renderSum(); renderWait(); }

  /* ---------- Tijdlijn licht op bij scrollen ---------- */
  const items = [...document.querySelectorAll("#tl li")];
  const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) en.target.classList.add("is-lit"); }), { rootMargin: "0px 0px -40% 0px" });
  items.forEach(li => io.observe(li));
  const fill = () => {
    const tl = $("#tl"), r = tl.getBoundingClientRect(), mid = innerHeight * 0.6;
    tl.style.setProperty("--fill", Math.max(0, Math.min(r.height - 16, mid - r.top)) + "px");
  };
  addEventListener("scroll", fill, { passive: true }); fill();

  /* ---------- Mobiele balk ---------- */
  /* Alleen zichtbaar terwijl je in het boekingsformulier naar beneden scrollt; omhoog scrollen verbergt hem weer */
  const mbar = $("#mbar"); let inBook = false, sumSeen = false, goingDown = false, lastY = scrollY;
  const syncBar = () => mbar.classList.toggle("is-hidden", !inBook || sumSeen || !goingDown);
  new IntersectionObserver(([en]) => { inBook = en.isIntersecting; syncBar(); }).observe($("#boeken"));
  new IntersectionObserver(([en]) => { sumSeen = en.isIntersecting; syncBar(); }).observe($("#sum"));
  addEventListener("scroll", () => {
    const y = scrollY, d = y - lastY;
    if (Math.abs(d) < 8) return;               // kleine trillingen negeren
    goingDown = d > 0; lastY = y; syncBar();
  }, { passive: true });

  /* ---------- WhatsApp-knoppen: alleen voor vragen en offertes ---------- */
  document.querySelectorAll("[data-wa]").forEach(a => {
    if (WA_NUMBER) { a.href = waUrl(a.dataset.wa); a.target = "_blank"; a.rel = "noopener"; }
    else a.hidden = true;
  });

  /* Link vanaf een bestemmingspagina, bijvoorbeeld index.html?reis=sr#boeken: formulier staat meteen goed */
  const pre = new URLSearchParams(location.search).get("reis");
  if (Object.prototype.hasOwnProperty.call(DIRS, pre)) { state.type = pre; state.dir = DIRS[pre][0][0]; }

  render(); showStep(0);

  /* Terug van Mollie met de terugknop: de pagina kan uit de cache komen met de knop nog uit */
  addEventListener("pageshow", e => { if (e.persisted) { $("#send").disabled = false; renderSum(); } });

  /* Staat online betalen aan? (alleen als de Mollie-sleutel op de server is ingesteld) */
  fetch("/api/betaal", { headers: { Accept: "application/json" } })
    .then(r => r.ok ? r.json() : {})
    .then(j => { if (j && j.online === true) { state.payOnline = true; renderSum(); } })
    .catch(() => {});
})();
