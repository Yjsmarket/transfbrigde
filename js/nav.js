/* Mobiel menu: de knop klapt de hoofdnavigatie open en dicht */
(() => {
  const nav = document.querySelector(".nav"), btn = nav && nav.querySelector(".nav__menu");
  if (!btn) return;
  const set = open => { nav.classList.toggle("is-open", open); btn.setAttribute("aria-expanded", String(open)); btn.setAttribute("aria-label", open ? "Menu sluiten" : "Menu openen"); };
  btn.addEventListener("click", () => set(!nav.classList.contains("is-open")));
  nav.querySelectorAll(".nav__links a").forEach(a => a.addEventListener("click", () => set(false)));
  addEventListener("keydown", e => { if (e.key === "Escape") set(false); });
  document.addEventListener("click", e => { if (!nav.contains(e.target)) set(false); });
})();
