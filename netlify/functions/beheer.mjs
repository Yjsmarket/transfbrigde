/* POST /api/beheer: de "portier" van het beheerportaal (beheer.html).
   - Inloggen gaat via Supabase Auth: e-mail + wachtwoord, daarna altijd een code uit een app (TOTP).
   - Alleen adressen in ADMIN_EMAILS (Netlify) komen erin. Aanmelden staat in Supabase uit.
   - De sessie zit in HttpOnly-cookies die alleen naar /api/beheer gaan: scripts op de pagina kunnen er niet bij.
   - Boekingen lezen en wijzigen gebeurt hier op de server met de geheime sleutel; de browser praat nooit
     rechtstreeks met de database. Elke aanroep controleert opnieuw: geldige sessie, code gebruikt (aal2), beheerder.
   - Het portaal kan geen geld bewegen: alleen werkstatus en interne notitie aanpassen. */
import { json, originOf, readBody, overLimit, isEmail } from "../lib/server.mjs";
import { SB_URL, SB_PUBLIC, rest, dbEnabled } from "../lib/db.mjs";

/* Geen rateLimit-regel: het gratis Netlify-abonnement staat er maar 2 toe (betaal + status).
   Daarom eigen limieten in Netlify Blobs (zie hieronder). */
export const config = { path: "/api/beheer" };

const WERK = ["nieuw", "bevestigd", "ingepland", "afgerond", "geannuleerd"];
const REF = /^[A-Z0-9-]{6,40}$/;
const PAGE = 50;
const SESSION_S = 8 * 3600;                       // na 8 uur niets doen: opnieuw inloggen
const COOKIE_ATTR = "Path=/api/beheer; HttpOnly; Secure; SameSite=Strict";
const C_ACCESS = "tb_a", C_REFRESH = "tb_r";
const MSG_LOGIN = "Onjuist e-mailadres of wachtwoord.";
const MSG_BUSY = "Te veel pogingen. Wacht 15 minuten en probeer het opnieuw.";

const admins = () => (process.env.ADMIN_EMAILS || "").split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
const isAdmin = email => typeof email === "string" && admins().includes(email.toLowerCase());

/* ---------- Antwoorden en cookies ---------- */
function reply(status, body, session) {
  const res = json(status, body);
  if (session === null) {
    for (const n of [C_ACCESS, C_REFRESH]) res.headers.append("Set-Cookie", `${n}=; ${COOKIE_ATTR}; Max-Age=0`);
  } else if (session) {
    res.headers.append("Set-Cookie", `${C_ACCESS}=${session.access}; ${COOKIE_ATTR}; Max-Age=${SESSION_S}`);
    res.headers.append("Set-Cookie", `${C_REFRESH}=${session.refresh}; ${COOKIE_ATTR}; Max-Age=${SESSION_S}`);
  }
  return res;
}
function readCookies(req) {
  const out = {};
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
const TOKEN = /^[A-Za-z0-9._-]{10,4000}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* Korte foutcode van Supabase, voor in de foutmelding en de logboeken (nooit een token of sleutel). */
const errCode = r => String(r.data?.error_code || r.data?.code || r.status).replace(/[^A-Za-z0-9_ -]/g, "").slice(0, 60);

/* ---------- Supabase Auth (met de openbare sleutel) ---------- */
async function auth(path, { method = "POST", body, token } = {}) {
  const headers = { apikey: SB_PUBLIC, Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(`${SB_URL}/auth/v1/${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  let data = {};
  try { data = JSON.parse(await r.text() || "{}"); } catch (_) {}
  return { ok: r.ok, status: r.status, data };
}
function claims(token) {
  try { return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); } catch (_) { return {}; }
}
/* De gebruiker bij een token, of null als het token niet (meer) geldig is. Gooit bij een storing. */
async function getUser(token) {
  const r = await auth("user", { method: "GET", token });
  if (r.ok && r.data?.id) return r.data;
  if (r.status === 401 || r.status === 403) return null;
  throw new Error(`Supabase Auth gaf ${r.status}`);
}
const verifiedFactor = u => (u?.factors || []).find(f => f.factor_type === "totp" && f.status === "verified");

/* Huidige sessie uit de cookies. null = geen sessie; { dead: true } = verlopen of ongeldig. Vernieuwt het token zo nodig. */
async function currentSession(req) {
  const c = readCookies(req);
  let access = TOKEN.test(c[C_ACCESS] || "") ? c[C_ACCESS] : "", refresh = TOKEN.test(c[C_REFRESH] || "") ? c[C_REFRESH] : "";
  if (!access && !refresh) return null;
  let renewed = false, user = null;
  const exp = access ? Number(claims(access).exp || 0) : 0;
  if (access && exp * 1000 > Date.now() + 30000) user = await getUser(access);
  if (!user) {
    if (!refresh) return { dead: true };
    const r = await auth("token?grant_type=refresh_token", { body: { refresh_token: refresh } });
    if (!r.ok || !r.data?.access_token) {
      if (r.status >= 500) throw new Error(`Supabase Auth gaf ${r.status}`);
      return { dead: true };
    }
    access = r.data.access_token; refresh = r.data.refresh_token; renewed = true;
    user = await getUser(access);
    if (!user) return { dead: true };
  }
  return { access, refresh, renewed, user, aal: claims(access).aal || "aal1", email: String(user.email || "").toLowerCase() };
}
function stepOf(s) {
  if (!s || s.dead || !isAdmin(s.email)) return "login";
  if (s.aal === "aal2") return "binnen";
  return verifiedFactor(s.user) ? "mfa-code" : "mfa-instellen";
}
/* Cookies alleen meesturen als ze veranderd zijn; wissen als de sessie niet (meer) deugt. */
const sessionOut = s => (s && !s.dead && isAdmin(s.email)) ? (s.renewed ? s : undefined) : (s ? null : undefined);

/* Tegen raden: per IP 10 pogingen per 15 minuten, en voor iedereen samen 40. */
async function tooManyTries(ip) {
  const a = await overLimit("beheer-poging", ip || "onbekend", 10, 15 * 60000);
  const b = await overLimit("beheer-poging", "alle", 40, 15 * 60000);
  return a || b;
}

/* ---------- Zoeken: alleen gewone tekens, zodat niemand de databasevraag kan ombouwen ---------- */
const cleanSearch = v => typeof v === "string" ? v.normalize("NFC").replace(/[^\p{L}\p{N} @.+_'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60) : "";
const strip = v => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

export default async (req, context) => {
  if (req.method !== "POST") return json(405, { message: "Niet toegestaan." });
  /* Alleen vanaf onze eigen pagina (tegen CSRF), naast SameSite=Strict op de cookies. */
  const origin = originOf(req);
  if (req.headers.get("origin") !== origin) return json(403, { message: "Niet toegestaan." });
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return json(403, { message: "Niet toegestaan." });
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) return json(415, { message: "Verkeerd formaat." });
  if (await overLimit("beheer-ip", context?.ip || "onbekend", 120, 60000)) return json(429, { message: "Te veel verzoeken. Wacht even." });
  if (!dbEnabled() || !admins().length) return json(503, { message: "Het portaal is nog niet ingesteld." });

  let input;
  try { input = JSON.parse(await readBody(req, 6000)); } catch (e) { return json(e.status || 400, { message: "Ongeldig verzoek." }); }
  if (!input || typeof input !== "object") return json(400, { message: "Ongeldig verzoek." });

  try { return await handle(String(input.actie || ""), input, req, context); }
  catch (e) {
    console.error(e.message);
    return json(503, { message: "Het portaal is even niet bereikbaar. Probeer het zo opnieuw." });
  }
};

async function handle(actie, input, req, context) {
  /* ----- Zonder geldige sessie ----- */
  if (actie === "login") {
    if (await tooManyTries(context?.ip)) return json(429, { message: MSG_BUSY });
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const password = typeof input.password === "string" ? input.password : "";
    if (!isEmail(email) || !password || password.length > 200 || !isAdmin(email)) return json(401, { message: MSG_LOGIN });
    const r = await auth("token?grant_type=password", { body: { email, password } });
    if (r.status >= 500) throw new Error(`Supabase Auth gaf ${r.status}`);
    if (!r.ok || !r.data?.access_token) return json(r.status === 429 ? 429 : 401, { message: r.status === 429 ? MSG_BUSY : MSG_LOGIN });
    const s = { access: r.data.access_token, refresh: r.data.refresh_token };
    s.user = await getUser(s.access);
    if (!s.user) return json(401, { message: MSG_LOGIN });
    s.email = String(s.user.email || "").toLowerCase(); s.aal = claims(s.access).aal || "aal1";
    return reply(200, { stap: stepOf(s) }, s);
  }

  const s = await currentSession(req);
  const stap = stepOf(s);

  if (actie === "status") return reply(200, { stap, email: stap === "binnen" ? s.email : undefined }, sessionOut(s));

  if (actie === "uitloggen") {
    if (s && !s.dead) await auth("logout?scope=local", { token: s.access }).catch(() => {});
    return reply(200, { stap: "login" }, null);
  }

  /* ----- Code-app koppelen (eerste keer) ----- */
  if (actie === "mfa-start") {
    if (stap !== "mfa-instellen") return reply(stap === "login" ? 401 : 200, { stap }, sessionOut(s));
    for (const f of (s.user.factors || []).filter(f => f.status !== "verified")) {
      await auth(`factors/${encodeURIComponent(f.id)}`, { method: "DELETE", token: s.access }).catch(() => {});
    }
    const r = await auth("factors", { body: { factor_type: "totp", issuer: "TransferBridge", friendly_name: `Portaal ${new Date().toISOString().slice(0, 16)}` }, token: s.access });
    /* De Supabase API geeft de QR-code als kale SVG; de supabase-js-bibliotheek zet er zelf "data:image/svg+xml" voor.
       Wij doen dat hier, zodat de browser hem als afbeelding toont (een <img> voert nooit scripts uit). */
    let qr = r.data?.totp?.qr_code;
    const secret = r.data?.totp?.secret;
    if (typeof qr === "string" && !qr.startsWith("data:")) {
      const i = qr.indexOf("<svg");
      qr = i >= 0 ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.slice(i))}` : "";
    }
    if (!r.ok || typeof qr !== "string" || !qr.startsWith("data:image/svg+xml") || typeof secret !== "string") {
      if (r.status >= 500 || r.ok) throw new Error(`Supabase MFA gaf ${r.status}`);
      return reply(400, { stap, message: "Koppelen lukt nu niet. Log opnieuw in." }, sessionOut(s));
    }
    return reply(200, { stap, qr, secret: secret.replace(/[^A-Z2-7]/g, ""), factor: typeof r.data.id === "string" && UUID.test(r.data.id) ? r.data.id : undefined }, sessionOut(s));
  }

  /* ----- Code uit de app controleren ----- */
  if (actie === "mfa-code") {
    if (stap === "login") return reply(401, { stap }, sessionOut(s));
    if (stap === "binnen") return reply(200, { stap }, sessionOut(s));
    if (await tooManyTries(context?.ip)) return reply(429, { stap, message: MSG_BUSY }, sessionOut(s));
    const code = typeof input.code === "string" ? input.code.replace(/\s/g, "") : "";
    if (!/^\d{6}$/.test(code)) return reply(400, { stap, message: "Vul de 6 cijfers uit de app in." }, sessionOut(s));
    /* Welke koppeling: een al bevestigde, anders die van de QR-code die op het scherm stond (de browser stuurt het id mee;
       Supabase controleert zelf dat die koppeling bij deze ingelogde gebruiker hoort), anders de nieuwste. */
    const fromQr = typeof input.factor === "string" && UUID.test(input.factor) ? { id: input.factor } : null;
    const f = verifiedFactor(s.user) || fromQr || (s.user.factors || []).filter(x => x.factor_type === "totp")
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (!f) {
      console.error("MFA: geen koppeling gevonden");
      return reply(400, { stap, message: "Koppeling niet gevonden. Ververs de pagina en scan de nieuwe QR-code." }, sessionOut(s));
    }
    const ch = await auth(`factors/${encodeURIComponent(f.id)}/challenge`, { body: {}, token: s.access });
    if (!ch.ok || !ch.data?.id) {
      if (ch.status >= 500) throw new Error(`Supabase MFA gaf ${ch.status}`);
      console.error(`MFA challenge: ${ch.status} ${errCode(ch)}`);
      return reply(400, { stap, message: `Dat lukte niet. Ververs de pagina en scan de nieuwe QR-code. (foutcode: ${errCode(ch)})` }, sessionOut(s));
    }
    const v = await auth(`factors/${encodeURIComponent(f.id)}/verify`, { body: { challenge_id: ch.data.id, code }, token: s.access });
    if (v.status >= 500) throw new Error(`Supabase MFA gaf ${v.status}`);
    if (!v.ok || !v.data?.access_token || claims(v.data.access_token).aal !== "aal2") {
      console.error(`MFA verify: ${v.status} ${errCode(v)}`);
      const wrong = /invalid|verification_failed|code/i.test(errCode(v));
      return reply(401, { stap, message: wrong
        ? `Deze code klopt niet. Vul de nieuwste code uit de app in. (foutcode: ${errCode(v)})`
        : `Koppelen lukt niet. (foutcode: ${errCode(v)})` }, sessionOut(s));
    }
    return reply(200, { stap: "binnen" }, { access: v.data.access_token, refresh: v.data.refresh_token });
  }

  /* ----- Vanaf hier: alleen ingelogd mét code ----- */
  if (stap !== "binnen") return reply(401, { stap }, sessionOut(s));
  const out = sessionOut(s);

  if (actie === "lijst") {
    const zoek = cleanSearch(input.zoek);
    const weergave = input.weergave === "alle" ? "alle" : "komend";
    const werk = WERK.includes(input.werkstatus) ? input.werkstatus : "";
    const pagina = Number.isInteger(input.pagina) && input.pagina >= 0 && input.pagina <= 200 ? input.pagina : 0;
    const p = new URLSearchParams();
    p.set("select", "ref,aangemaakt,naam,email,telefoon,bedrag,betaalstatus,werkstatus,ritdatum,mollie_id,soort:boeking->>soort,test:boeking->>test,rit:boeking->rit");
    const and = [];
    if (weergave === "komend") {
      p.set("ritdatum", `gte.${new Date(Date.now() - 12 * 3600e3).toISOString()}`);
      p.set("order", "ritdatum.asc,aangemaakt.desc");
      and.push("or(mollie_id.is.null,betaalstatus.in.(betaald,terugbetaald))");   // afgebroken online betalingen niet bij de ritten
    } else p.set("order", "aangemaakt.desc");
    if (werk) p.set("werkstatus", `eq.${werk}`);
    if (zoek) and.push(`or(${["naam", "email", "ref", "telefoon"].map(c => `${c}.ilike."*${zoek}*"`).join(",")})`);
    if (and.length) p.set("and", `(${and.join(",")})`);
    p.set("limit", String(PAGE + 1)); p.set("offset", String(pagina * PAGE));
    const rows = await rest(`boekingen?${p.toString().replace(/\+/g, "%20")}`);   // spatie als %20: een echte + is al %2B
    return reply(200, { stap, email: s.email, rijen: rows.slice(0, PAGE), meer: rows.length > PAGE }, out);
  }

  if (actie === "detail") {
    const ref = typeof input.ref === "string" && REF.test(input.ref) ? input.ref : null;
    if (!ref) return reply(400, { stap, message: "Onbekende boeking." }, out);
    const [rows, log] = await Promise.all([
      rest(`boekingen?ref=eq.${encodeURIComponent(ref)}&select=*`),
      rest(`boeking_log?ref=eq.${encodeURIComponent(ref)}&select=tijd,door,wijziging&order=tijd.desc&limit=100`)
    ]);
    if (!rows.length) return reply(404, { stap, message: "Deze boeking bestaat niet (meer)." }, out);
    return reply(200, { stap, boeking: rows[0], log }, out);
  }

  if (actie === "wijzig") {
    const ref = typeof input.ref === "string" && REF.test(input.ref) ? input.ref : null;
    if (!ref) return reply(400, { stap, message: "Onbekende boeking." }, out);
    const patch = {};
    if (input.werkstatus !== undefined) {
      if (!WERK.includes(input.werkstatus)) return reply(400, { stap, message: "Onbekende status." }, out);
      patch.werkstatus = input.werkstatus;
    }
    if (input.notitie !== undefined) {
      if (typeof input.notitie !== "string" || input.notitie.length > 2000) return reply(400, { stap, message: "De notitie is te lang (max. 2000 tekens)." }, out);
      patch.notitie_intern = strip(input.notitie).trim() || null;
    }
    if (!Object.keys(patch).length) return reply(400, { stap, message: "Niets om op te slaan." }, out);

    const cur = (await rest(`boekingen?ref=eq.${encodeURIComponent(ref)}&select=werkstatus,notitie_intern`))[0];
    if (!cur) return reply(404, { stap, message: "Deze boeking bestaat niet (meer)." }, out);
    const changes = [];
    if (patch.werkstatus !== undefined && patch.werkstatus !== cur.werkstatus) changes.push(`Status: ${cur.werkstatus} → ${patch.werkstatus}`);
    if (patch.notitie_intern !== undefined && patch.notitie_intern !== (cur.notitie_intern || null)) changes.push("Interne notitie aangepast");
    if (!changes.length) return reply(200, { stap, ok: true, ongewijzigd: true }, out);

    const upd = await rest(`boekingen?ref=eq.${encodeURIComponent(ref)}`, { method: "PATCH", body: patch, prefer: "return=representation" });
    await rest("boeking_log", { method: "POST", body: changes.map(w => ({ ref, door: s.email, wijziging: w })), prefer: "return=minimal" });
    return reply(200, { stap, ok: true, boeking: upd[0] }, out);
  }

  return reply(400, { stap, message: "Onbekende actie." }, out);
}
