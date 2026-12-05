(() => {
  /* ---------- Instellingen: komen uit js/config.js (later uit het beheerdersdashboard) ---------- */
  const C = window.TB_CONFIG;
  const { NL_ZONES, NL_RUSH, RUSH_HOURS, SR_PRICES, SR_BAG_VEHICLE, CAPACITY, MAX_VEHICLES, TZ, WA_NUMBER, MAIL_BOOKINGS } = C;
  const waUrl = t => `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(t)}`;
  const waPretty = () => "+" + WA_NUMBER.replace(/^31(6)(\d{8})$/, "31 $1 $2");

  /* Gebieden in Nederland → corridor (A–D) */
  const AREAS = Object.entries(NL_ZONES).flatMap(([zone, d]) => d.areas.map(area => [area, zone]));
  const zoneOf = area => (AREAS.find(([a]) => a === area) || [])[1] || null;
  const OTHER = "Anders";

  /* Ritdelen. airport: de klant wordt op het vliegveld opgehaald (vluchtnummer verplicht). */
  const LEG = {
    "nl-to":   { country: "NL", title: "Naar Schiphol", airport: false, fields: ["area", "addr", "date", "time", "flight"] },
    "nl-from": { country: "NL", title: "Van Schiphol",  airport: true,  fields: ["flight", "date", "time", "area", "addr"] },
    "sr-from": { country: "SR", title: "Van Zanderij",  airport: true,  fields: ["flight", "date", "place", "addr"] },
    "sr-to":   { country: "SR", title: "Naar Zanderij", airport: false, fields: ["place", "addr", "date", "time", "flight"] }
  };
  const DIRS = {
    nl: [["to", "Naar Schiphol"], ["from", "Van Schiphol"]],
    sr: [["from", "Van Zanderij"], ["to", "Naar Zanderij"]],
    combi: [["out", "Naar Suriname"], ["home", "Naar Nederland"]]
  };

  const pad = n => String(n).padStart(2, "0");
  const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const state = {
    step: 0, type: "nl", dir: "to", trip: "enkel",
    pax: 2, bag: 2, trolley: 2, upgrade: false,
    legs: {},
    done: null
  };

  function legKinds() {
    const r = state.trip === "retour";
    if (state.type === "nl") return state.dir === "to" ? ["nl-to", ...(r ? ["nl-from"] : [])] : ["nl-from", ...(r ? ["nl-to"] : [])];
    if (state.type === "sr") return state.dir === "from" ? ["sr-from", ...(r ? ["sr-to"] : [])] : ["sr-to", ...(r ? ["sr-from"] : [])];
    return state.dir === "out" ? ["nl-to", "sr-from", ...(r ? ["sr-to", "nl-from"] : [])] : ["sr-to", "nl-from", ...(r ? ["nl-to", "sr-from"] : [])];
  }
  const legData = k => (state.legs[k] ||= { area: "", place: "Paramaribo", addr: "", date: "", time: "", flight: "" });

  /* ---------- Tijdzones ---------- */
  function tzOffset(ts, tz) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ts)).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - ts;
  }
  function zonedToUtc(date, time, tz) {
    const [y, m, d] = date.split("-").map(Number); const [hh, mm] = (time || "00:00").split(":").map(Number);
    const guess = Date.UTC(y, m - 1, d, hh, mm);
    let utc = guess - tzOffset(guess, tz);
    const off2 = tzOffset(utc, tz); if (guess - off2 !== utc) utc = guess - off2;
    return utc;
  }
  const legUtc = k => { const L = legData(k); return L.date ? zonedToUtc(L.date, LEG[k].fields.includes("time") ? L.time : "00:00", TZ[LEG[k].country]) : null; };

  /* ---------- Voertuigen ----------
     Alle combinaties van auto's en bussen (max. MAX_VEHICLES) die passagiers, koffers en trolleys aankunnen.
     Past het in één voertuig: het kleinste. Anders: de goedkoopste combinatie volgens de tarieven van dat land. */
  function combos() {
    const { auto, bus } = CAPACITY, out = [];
    for (let n = 1; n <= MAX_VEHICLES; n++) for (let b = 0; b <= n; b++) {
      const a = n - b;
      if (state.pax <= a * auto.pax + b * bus.pax && state.bag <= a * auto.bags + b * bus.bags && state.trolley <= a * auto.trolleys + b * bus.trolleys) out.push({ a, b });
    }
    return out;
  }
  const nlCost = (c, zone) => { const z = NL_ZONES[zone || "A"]; return c.a * z.auto + c.b * z.bus; };
  /* Suriname: prijs per voertuig op basis van de passagiers in dat voertuig; een voertuig zonder passagiers (alleen bagage) kost SR_BAG_VEHICLE */
  function srSplit(c) {
    const caps = [...Array(c.b).fill(CAPACITY.bus.pax), ...Array(c.a).fill(CAPACITY.auto.pax)];
    let best = { cost: Infinity, split: null };
    (function rec(i, left, acc, split) {
      if (acc >= best.cost) return;
      if (i === caps.length) { if (left === 0) best = { cost: acc, split: [...split] }; return; }
      for (let p = 0; p <= Math.min(caps[i], left); p++) { split.push(p); rec(i + 1, left - p, acc + (p ? SR_PRICES[p] : SR_BAG_VEHICLE), split); split.pop(); }
    })(0, state.pax, 0, []);
    return best;
  }
  function basePlan(country, zone) {
    const list = combos();
    if (!list.length) return null;                              // groepsvervoer op maat
    const single = list.find(c => c.a + c.b === 1);
    if (single) return single;
    const cost = c => country === "SR" ? srSplit(c).cost : nlCost(c, zone);
    return [...list].sort((x, y) => cost(x) - cost(y) || (x.a + x.b) - (y.a + y.b))[0];
  }
  const canUpgrade = () => { const p = basePlan("NL"); return !!p && p.a === 1 && p.b === 0; };
  function plan(country, zone) {
    const p = basePlan(country, zone);
    if (p && state.upgrade && p.a === 1 && p.b === 0) return { a: 0, b: 1, upgraded: true };
    return p;
  }
  const vehText = c => [c.b ? `${c.b} ${c.b === 1 ? "bus" : "bussen"}` : "", c.a ? `${c.a} ${c.a === 1 ? "auto" : "auto's"}` : ""].filter(Boolean).join(" + ");

  /* ---------- Prijs per rit ---------- */
  function priced() {
    const now = Date.now();
    return legKinds().map((k, i) => {
      const def = LEG[k], L = legData(k), t = legUtc(k);
      let status = "ok", price = null, why = "", veh = null, split = null;
      if (def.country === "NL") {
        const zone = L.area && L.area !== OTHER ? zoneOf(L.area) : null;
        veh = plan("NL", zone);
        if (!L.area) { status = "todo"; why = "kies je gebied"; }
        else if (!zone) { status = "quote"; why = "andere plaats"; }
        else if (!veh) { status = "quote"; why = "groep"; }
        else price = nlCost(veh, zone);
      } else {
        veh = plan("SR");
        if (L.place !== "Paramaribo") { status = "quote"; why = "andere bestemming"; }
        else if (!veh) { status = "quote"; why = "groep"; }
        else { const s = srSplit(veh); price = s.cost; split = s.split; }
      }
      const rush = def.country === "NL" && t !== null && t - now <= RUSH_HOURS * 3600e3;
      const fee = rush && price !== null ? Math.round(price * NL_RUSH * 100) / 100 : 0;
      return { k, i, def, L, status, price, fee, rush, why, veh, split };
    });
  }
  const eur = n => "€" + n.toLocaleString("nl-NL", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const fmtDay = s => s ? new Date(s + "T12:00").toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" }) : "datum nog kiezen";
  function mode(P) {
    if (P.some(p => p.status === "quote")) return "offerte";
    if (P.some(p => p.rush)) return "spoed";
    return "betaal";
  }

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
    area: (k, L) => `<div class="f"><label for="${k}-area">${k === "nl-to" ? "Ophalen in" : "Afzetten in"}</label><select id="${k}-area" data-f="area">${opt("", "Kies je gebied", L.area)}${Object.entries(NL_ZONES).map(([z, d]) => `<optgroup label="Gebied ${z}: auto ${eur(d.auto)}, bus ${eur(d.bus)}">${d.areas.map(a => opt(a, a, L.area)).join("")}</optgroup>`).join("")}${opt(OTHER, "Andere plaats (offerte)", L.area)}</select><span class="f__err"></span></div>`,
    place: (k, L) => `<div class="f"><label for="${k}-place">${k === "sr-from" ? "Bestemming" : "Ophalen in"}</label><select id="${k}-place" data-f="place">${opt("Paramaribo", "Paramaribo", L.place)}${opt("Anders", "Andere plaats in Suriname (offerte)", L.place)}</select><span class="f__err"></span></div>`,
    addr: (k, L) => `<div class="f"><label for="${k}-addr">${{ "nl-to": "Ophaaladres", "nl-from": "Afleveradres", "sr-from": "Adres in Suriname", "sr-to": "Ophaaladres in Suriname" }[k]}</label><input id="${k}-addr" data-f="addr" value="${esc(L.addr)}" autocomplete="street-address" placeholder="${LEG[k].country === "SR" ? "Straat, wijk, district" : "Straat, huisnummer, postcode"}"><span class="f__err"></span></div>`,
    flight: (k, L) => `<div class="f"><label for="${k}-flight">Vluchtnummer${LEG[k].airport ? "" : " (optioneel)"}</label><input id="${k}-flight" data-f="flight" value="${esc(L.flight || "")}" placeholder="Bijv. KL 713" autocapitalize="characters"><span class="f__err"></span></div>`,
    date: (k, L) => `<div class="f"><label for="${k}-date">${LEG[k].airport ? "Aankomstdatum" : "Datum"}</label><input id="${k}-date" data-f="date" type="date" value="${L.date}" min="${isoDay(new Date())}"><span class="f__err"></span></div>`,
    time: (k, L) => `<div class="f"><label for="${k}-time">${k === "nl-from" ? "Geplande landingstijd" : "Ophaaltijd"}</label><input id="${k}-time" data-f="time" type="time" value="${L.time}"><span class="f__err"></span></div>`
  };
  function renderLegs() {
    $("#legs").innerHTML = legKinds().map((k, i) => {
      const def = LEG[k], L = legData(k);
      const note = k === "sr-from"
        ? `<div class="note"><svg aria-hidden="true"><use href="#plane"/></svg><span>Je kiest hier geen tijd. Je chauffeur volgt je vlucht. 60 minuten wachten na de werkelijke landing is inbegrepen. <a class="note__link" href="#wachten">Zo werkt het wachten</a></span></div>`
        : k === "nl-from"
        ? `<div class="note"><svg aria-hidden="true"><use href="#plane"/></svg><span>Je chauffeur wacht in <b>Vertrekhal 3C</b>. 60 minuten wachten na de werkelijke landing is inbegrepen.</span></div>`
        : "";
      return `<div class="leg" data-leg="${k}"><div class="leg__head"><span class="leg__n">RIT ${i + 1}</span><h4>${def.title}</h4><span class="leg__flag">${def.country === "NL" ? "NEDERLAND · NL-TIJD" : "SURINAME · SR-TIJD"}</span></div>
        <div class="grid2">${def.fields.map(f => FIELD[f](k, L)).join("")}</div>${note}</div>`;
    }).join("");
  }
  const clearErr = el => { const f = el.closest(".f"); if (f) { f.classList.remove("is-err"); f.querySelector(".f__err").textContent = ""; } };
  $("#legs").addEventListener("input", e => { const f = e.target.dataset.f; if (!f) return; legData(e.target.closest("[data-leg]").dataset.leg)[f] = e.target.value; clearErr(e.target); renderSum(); });
  $("#legs").addEventListener("change", e => { const f = e.target.dataset.f; if (f !== "area" && f !== "place") return; legData(e.target.closest("[data-leg]").dataset.leg)[f] = e.target.value; clearErr(e.target); renderVeh(); renderSum(); });

  const FLIGHT = /^[A-Z0-9]{2}\s?\d{1,4}[A-Z]?$/i;
  function validateLegs() {
    let ok = true, prev = null;
    const err = (k, f, msg) => { const el = document.getElementById(`${k}-${f}`); if (!el) return; el.closest(".f").classList.add("is-err"); el.closest(".f").querySelector(".f__err").textContent = msg; ok = false; };
    for (const k of legKinds()) {
      const L = legData(k), def = LEG[k], fl = (L.flight || "").trim();
      if (def.fields.includes("area") && !L.area) err(k, "area", "Kies je gebied, of Andere plaats.");
      if (!L.addr.trim()) err(k, "addr", "Vul een adres in.");
      if (def.airport && !FLIGHT.test(fl)) err(k, "flight", "Vul een vluchtnummer in, zoals KL 713.");
      if (!def.airport && fl && !FLIGHT.test(fl)) err(k, "flight", "Dit lijkt geen vluchtnummer. Bijvoorbeeld KL 713.");
      if (!L.date) err(k, "date", "Kies een datum.");
      if (def.fields.includes("time") && !L.time) err(k, "time", "Kies een tijd.");
      const t = legUtc(k);
      if (t !== null && def.fields.includes("time") && L.time && t < Date.now()) err(k, "time", "Deze tijd is al voorbij.");
      if (t !== null && prev !== null && L.date && t < prev.t - 36 * 3600e3) err(k, "date", `Deze rit ligt vóór rit ${prev.i + 1}. Controleer de volgorde.`);
      if (t !== null) prev = { t, i: legKinds().indexOf(k) };
    }
    return ok;
  }

  /* ---------- Stap 3: passagiers en bagage ---------- */
  const LIMITS = { pax: [1, 28], bag: [0, 24], trolley: [0, 16] };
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
    const nlZone = zoneOf(legKinds().map(k => legData(k).area).find(a => zoneOf(a)) || "");
    const plans = countries.map(c => [c, plan(c, nlZone)]);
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
      const right = p.status === "ok" ? `<em>${eur(p.price)}</em>` : p.status === "quote" ? `<em class="q">offerte</em>` : `<em class="q">kies gebied</em>`;
      return `<li><b>RIT ${p.i + 1}</b><span>${p.def.title}<small>${when}${veh}</small></span>${right}</li>${p.fee ? `<li><b></b><span>Spoedtoeslag ${Math.round(NL_RUSH * 100)}%<small>alleen op deze Nederlandse rit</small></span><em>${eur(p.fee)}</em></li>` : ""}`;
    }).join("");
    $("#sumVeh").textContent = `${state.pax} ${state.pax === 1 ? "persoon" : "personen"} · ${state.bag} ${state.bag === 1 ? "koffer" : "koffers"} · ${state.trolley} ${state.trolley === 1 ? "trolley" : "trolleys"}`;
    const total = P.reduce((s, p) => s + (p.price || 0) + p.fee, 0);
    const open = P.some(p => p.status !== "ok");
    $("#sumTotalLabel").textContent = open ? (total ? "Bekend deel" : "Totaal") : "Totaal";
    $("#sumTotal").textContent = open && !total ? (P.some(p => p.status === "quote") ? "Offerte" : "–") : eur(total);
    $("#sumMode").innerHTML = m === "betaal"
      ? "<b>Prijs bekend.</b> Verstuur je aanvraag. Wij checken je rit en mailen je een betaallink. Na je betaling staat je rit vast."
      : m === "spoed"
      ? `<b>Spoedaanvraag.</b> Je rit is binnen ${RUSH_HOURS} uur. We kijken eerst of er een chauffeur vrij is. Daarna krijg je een betaallink die 30 minuten geldig is. Een bevestigde spoedrit wordt bij annuleren niet terugbetaald.`
      : "<b>Offerte.</b> Voor (een deel van) je reis maken we een prijs op maat. Je krijgt een vrijblijvende prijsopgave per e-mail of WhatsApp. Je betaalt nu niets.";
    const ms = $("#modeNote");
    ms.className = "note " + (m === "betaal" ? "note--ok" : "note--warn");
    ms.querySelector("span").innerHTML = $("#sumMode").innerHTML;
    $("#next").hidden = state.step === 3 || !!state.done;
    $("#send").hidden = state.step !== 3 || !!state.done;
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
  function validateContact() {
    let ok = true;
    const chk = (id, test, msg) => { const el = $(id), f = el.closest(".f"); const bad = !test(el.value.trim()); f.classList.toggle("is-err", bad); f.querySelector(".f__err").textContent = bad ? msg : ""; if (bad) ok = false; };
    chk("#c-name", v => v.length > 1, "Vul je naam in.");
    chk("#c-mail", v => /^\S+@\S+\.\S+$/.test(v), "Vul een geldig e-mailadres in.");
    chk("#c-tel", v => v.replace(/\D/g, "").length >= 9, "Vul je telefoonnummer in, met landcode.");
    const t = $("#c-terms").checked; $("#termsErr").textContent = t ? "" : "Ga akkoord met de voorwaarden om verder te gaan."; if (!t) ok = false;
    return ok;
  }
  $("#next").addEventListener("click", () => {
    if (state.step === 1 && !validateLegs()) { document.querySelector(".f.is-err input, .f.is-err select")?.focus(); return; }
    if (state.step < 3) { showStep(state.step + 1); document.getElementById("boeken").scrollIntoView({ block: "start" }); }
  });

  /* ---------- Versturen via Netlify Forms (tot Mollie en de backend er zijn) ---------- */
  const val = id => $(id).value.trim();
  const makeRef = () => "TB-A-" + (Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).slice(-6).toUpperCase();
  function message(ref) {
    const P = priced(), lines = [`Aanvraagcode: ${ref}`, `Soort: ${{ betaal: "vaste prijs", spoed: "SPOED, eerst beschikbaarheid checken", offerte: "offerte" }[mode(P)]}`, ""];
    for (const p of P) {
      const L = p.L, f = p.def.fields, tz = p.def.country === "NL" ? "NL-tijd" : "SR-tijd";
      lines.push(`Rit ${p.i + 1}: ${p.def.title} (${p.def.country === "NL" ? "Nederland" : "Suriname"})`);
      if (f.includes("area")) lines.push(`- Gebied: ${L.area === OTHER ? "andere plaats (offerte)" : `${L.area} (gebied ${zoneOf(L.area)})`}`);
      if (f.includes("place")) lines.push(`- Plaats: ${L.place === "Paramaribo" ? "Paramaribo" : "andere plaats (offerte)"}`);
      lines.push(`- Adres: ${L.addr}`);
      lines.push(`- ${p.def.airport ? "Aankomstdatum" : "Datum"}: ${fmtDay(L.date)}${f.includes("time") && L.time ? `, ${p.k === "nl-from" ? "landing" : "ophalen"} ${L.time} (${tz})` : ""}`);
      if ((L.flight || "").trim()) lines.push(`- Vlucht: ${L.flight.trim().toUpperCase()}`);
      if (p.veh) lines.push(`- Voertuig: ${vehText(p.veh)}${p.veh.upgraded ? " (vrijwillige upgrade)" : ""}${p.split && p.split.length > 1 ? ` (verdeling passagiers: ${p.split.join(" + ")})` : ""}`);
      lines.push(`- Prijs: ${p.status === "ok" ? eur(p.price) : "offerte"}${p.fee ? ` + spoedtoeslag ${eur(p.fee)}` : ""}`);
      lines.push("");
    }
    lines.push(`Passagiers: ${state.pax} · grote koffers: ${state.bag} · trolleys: ${state.trolley}`);
    lines.push(`Totaal: ${$("#sumTotalLabel").textContent} ${$("#sumTotal").textContent}`);
    return lines.join("\n");
  }
  $("#send").addEventListener("click", async () => {
    $("#sendErr").hidden = true;
    if (!validateContact()) { document.querySelector(".f.is-err input")?.focus(); return; }
    const btn = $("#send"), label = btn.querySelector(".lbl"), was = label.textContent;
    btn.disabled = true; label.textContent = "Versturen…";
    const ref = makeRef(), P = priced();
    const data = {
      "form-name": "boeking", "bot-field": "",
      aanvraagcode: ref, soort: mode(P), reis: message(ref), totaal: $("#sumTotal").textContent,
      naam: val("#c-name"), email: val("#c-mail"), telefoon: val("#c-tel"), opmerkingen: val("#c-note"), akkoord: "ja"
    };
    try {
      const r = await fetch("/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(data).toString() });
      if (!r.ok) throw new Error(r.status);
      finish(ref, mode(P));
    } catch (_) {
      $("#sendErr").hidden = false;
    } finally {
      btn.disabled = false; label.textContent = was;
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
      ["on", "Je aanvraag is binnen", `Bewaar je aanvraagcode <b>${ref}</b>. Daarmee vinden we je aanvraag snel terug.`],
      ["now", m === "spoed" ? "Wij zoeken een chauffeur" : m === "offerte" ? "Je krijgt een prijsopgave" : "Wij checken je rit",
        m === "spoed" ? "Is er een vrij? Dan krijg je een betaallink die 30 minuten geldig is." : m === "offerte" ? "Vrijblijvend, per e-mail of WhatsApp. Je betaalt nu niets." : "Daarna mailen we je een betaallink."],
      ["", "Betalen en klaar", "Na je betaling staat je rit vast en krijg je je boekingsnummer."],
      ["", "Gegevens van je chauffeur", "Binnen 24 uur voor je rit krijg je de naam en het nummer van je chauffeur, en het merk, de kleur en het kenteken van de auto."]
    ];
    $("#doneCard").innerHTML = `<div class="done"><h3>Bedankt. We hebben je aanvraag ontvangen.</h3>
      <p class="card__hint" style="margin:0">Vragen over je aanvraag? Mail <a href="mailto:${MAIL_BOOKINGS}">${MAIL_BOOKINGS}</a> of app ons op <b>${waPretty()}</b>.</p>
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
  const mbar = $("#mbar"); let inBook = false, sumSeen = false;
  new IntersectionObserver(([en]) => { inBook = en.isIntersecting; mbar.classList.toggle("is-hidden", !inBook || sumSeen); }).observe($("#boeken"));
  new IntersectionObserver(([en]) => { sumSeen = en.isIntersecting; mbar.classList.toggle("is-hidden", !inBook || sumSeen); }).observe($("#sum"));

  /* ---------- WhatsApp-knoppen: alleen voor vragen en offertes ---------- */
  document.querySelectorAll("[data-wa]").forEach(a => {
    if (WA_NUMBER) { a.href = waUrl(a.dataset.wa); a.target = "_blank"; a.rel = "noopener"; }
    else a.hidden = true;
  });

  render(); showStep(0);
})();
