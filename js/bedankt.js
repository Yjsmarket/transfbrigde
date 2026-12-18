/* Bedankpagina na Mollie: vraagt aan de server (/api/status) of de betaling gelukt is.
   De status komt altijd van Mollie zelf; deze pagina toont alleen wat de server zegt. */
(() => {
  const $ = s => document.querySelector(s);
  const REF = /^TB-(A-[A-Z0-9]{6,12}|\d{4,9})$/;
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem("tb_pay") || "{}") || {}; } catch (_) {}
  const urlRef = new URLSearchParams(location.search).get("ref") || "";

  function show(title, text, ref, btn) {
    $("#payTitle").textContent = title;
    $("#payText").textContent = text;
    const r = REF.test(ref || "") ? ref : (REF.test(urlRef) ? urlRef : "");
    $("#payRef").hidden = !r; $("#payRef b").textContent = r;
    if (btn) { $("#payBtn").firstChild.textContent = btn[0] + " "; $("#payBtn").href = btn[1]; }
  }
  const unknown = () => show("Bedankt", "Is je betaling gelukt? Dan stuurt TransferBridge je een bevestiging per e-mail. Twijfel je, neem dan contact met ons op en noem je aanvraagcode.");

  if (!saved.id) { unknown(); return; }

  let tries = 0;
  async function check() {
    tries++;
    let j = {};
    try { const r = await fetch(`/api/status?id=${encodeURIComponent(saved.id)}`, { cache: "no-store" }); j = await r.json(); } catch (_) {}
    const s = j.status;
    if (s === "paid") {
      try { sessionStorage.removeItem("tb_pay"); } catch (_) {}
      return show("Betaald. Je rit staat vast.", "Bedankt voor je boeking. Je krijgt een bevestiging per e-mail. Binnen 24 uur voor je rit krijg je de gegevens van je chauffeur.", j.ref);
    }
    if (s === "failed" || s === "canceled" || s === "expired") {
      try { sessionStorage.removeItem("tb_pay"); } catch (_) {}
      return show("Betaling niet gelukt", "Er is niets afgeschreven en je rit is nog niet geboekt. Je kunt het opnieuw proberen.", j.ref, ["Opnieuw boeken", "index.html#boeken"]);
    }
    if ((s === "open" || s === "pending" || s === "authorized") && tries < 8) return setTimeout(check, 2500);
    if (s === "open" || s === "pending" || s === "authorized") {
      return show("We wachten op je bank", "Je betaling is nog niet bevestigd. Dat kan een paar minuten duren. Zodra hij binnen is, krijg je een bevestiging per e-mail. Ververs deze pagina om opnieuw te kijken.", j.ref);
    }
    unknown();
  }
  check();
})();
