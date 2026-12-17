# TransferBridge

Publieke website van TransferBridge: vervoer van huis naar Schiphol en vanaf Zanderij (PBM) in Suriname, in één boeking.

Boekingen met een vaste prijs worden online betaald via Mollie (zodra `MOLLIE_API_KEY` in Netlify staat). Spoed en offertes gaan als aanvraag; TransferBridge mailt dan zelf een betaallink of offerte. Alle meldingen gaan per e-mail via Resend naar boekingen@transferbridge.nl. Er is geen openbaar formulier: alleen de server kan een boeking of betaling melden.

## Boeken, betalen en mails

1. De website stuurt de boeking naar `/api/betaal` (`netlify/functions/betaal.mjs`), met `pay: true` als de klant online wil betalen.
2. De server controleert alles en rekent de prijs zelf opnieuw uit met `js/pricing.js`. Bij betalen: spoed, offerte of een andere prijs dan de browser toonde wordt geweigerd.
3. Aanvraag zonder betaling: mail aan boekingen@ (met alle gegevens) en een korte ontvangstbevestiging aan de klant (zonder adres of opmerking, maximaal 40 per dag, tegen misbruik).
4. Betalen: de server maakt een Mollie-betaling, bewaart de gegevens in Netlify Blobs (store `boekingen`) en stuurt de klant naar Mollie. Er gaat nog geen mail uit (wens van TransferBridge). Lukt het bewaren of de Mollie-betaling niet, dan mailt de server boekingen@ meteen, zodat er niets zoekraakt.
5. Mollie meldt de uitkomst aan `/api/mollie-webhook`. De server vraagt de status zelf na bij Mollie. Alleen bij BETAALD (en later bij een terugbetaling of terugboeking) mailt hij boekingen@, met alle boekingsgegevens, en krijgt de klant een bevestiging met de ritgegevens. Mislukt, geannuleerd of verlopen: geen mail. Dezelfde status wordt maar één keer gemeld.
6. De klant komt terug op `bedankt.html`, die de status opvraagt via `/api/status`.

Mailteksten staan in `netlify/lib/mails.mjs` (platte tekst). Zonder `RESEND_API_KEY` kan de site niets versturen en staat online betalen uit. Een `live_`-sleutel van Mollie werkt alleen op transferbridge.nl, zodat testversies nooit echt geld afschrijven.

### Instellen in Netlify

| Wat | Waar |
| --- | --- |
| `MOLLIE_API_KEY`. Production: `live_...`. Deploy previews en branch deploys: `test_...` | Project configuration → Environment variables |
| `RESEND_API_KEY` (Resend, alleen "Sending access", domein transferbridge.nl geverifieerd) | Project configuration → Environment variables |
| `SUPABASE_SECRET_KEY` (Supabase, geheime sleutel `sb_secret_...`, "Contains secret values" aan, alleen Functions) | Project configuration → Environment variables |
| `ADMIN_EMAILS`: e-mailadres(sen) dat in het beheerportaal mag, gescheiden door komma's | Project configuration → Environment variables |
| Formulierdetectie mag uit: de site gebruikt geen Netlify Forms meer | Forms |

Netlify Blobs hoeft niet aangezet te worden. Limieten: `/api/betaal` 6 per minuut per IP (Netlify), webhook 60 per minuut per IP (eigen teller in Blobs).

### Beheerportaal (`/beheer`)

- Elke boeking komt ook in Supabase (tabel `boekingen`, project in Frankfurt). De webhook werkt de betaalstatus bij. Werkt Supabase niet, dan gaan boekingen en mails gewoon door.
- Inloggen: e-mail + wachtwoord en altijd een code uit een app (TOTP). Aanmelden staat uit in Supabase; alleen adressen in `ADMIN_EMAILS` komen erin.
- De browser praat alleen met `/api/beheer` (`netlify/functions/beheer.mjs`); die gebruikt de geheime sleutel. De sessie zit in HttpOnly-cookies.
- In het portaal kun je alleen de werkstatus en een interne notitie aanpassen; alles komt in het logboek (`boeking_log`).
- Telefoon kwijt: in Supabase → Authentication → Users → de gebruiker → de gekoppelde code-app verwijderen. Bij de volgende keer inloggen komt er een nieuwe QR-code.
- Boekingen van een testversie (niet transferbridge.nl) krijgen het label TEST.

### Bekende beperkingen

- Aanvraagcode `TB-A-...` is willekeurig, nog geen doorlopend boekingsnummer.
- Nog geen factuur in de bevestigingsmail (voorwaarden 5.6): TransferBridge stuurt die voorlopig zelf.
- Boekingsgegevens in Blobs (store `boekingen`) worden nog niet automatisch opgeruimd.

## Bestanden

| Bestand | Wat |
| --- | --- |
| `index.html` | De pagina, met meta-tags, JSON-LD en favicon |
| `css/style.css` | Alle opmaak |
| `js/pricing.js` | Ritten, voertuigen, prijs en controle. Gedeeld door website en server |
| `netlify/functions/` | Server: `betaal.mjs`, `mollie-webhook.mjs`, `status.mjs`, `beheer.mjs` (hulpjes in `netlify/lib/server.mjs`, database in `netlify/lib/db.mjs`, mailteksten in `netlify/lib/mails.mjs`) |
| `beheer.html`, `js/beheer.js`, `css/beheer.css` | Beheerportaal |
| `bedankt.html`, `js/bedankt.js` | Pagina na het betalen |
| `netlify.toml` | Functions, beveiligingsheaders, broncode niet publiek |
| `js/config.js` | Prijzen en regels: `NL_ZONES` (gebieden A–D), `SR_PRICES`, `SR_BAG_VEHICLE`, `CAPACITY`, `MAX_VEHICLES`, `NL_RUSH`, `RUSH_HOURS`, `WA_NUMBER` |
| `js/app.js` | Het boekingsformulier: schermen, stappen en versturen (betalen of aanvraag) |
| `schiphol.html`, `zanderij.html` | Bestemmingspagina's met prijzen en ophaalinformatie |
| `ontwerp/` | Bronontwerp en specificatie van de klant |

## Lokaal bekijken

```bash
python3 -m http.server 5174
```

Open daarna http://localhost:5174. Lokaal werken versturen en betalen niet (de functions draaien alleen op Netlify, of met `netlify dev`).

## Nog aan te leveren

Gele `[...]`-labels op de site markeren wat nog ontbreekt:

- Postcodegrenzen per gebied
- Exacte ophaalplek Schiphol (Vertrekhal 3C controleren) en Zanderij-instructies
- Adres Taxi Vi, activering mailboxen
- Eigen verhaal en foto voor Over ons
- KvK-nummer, voorwaarden en privacyverklaring (juridisch te controleren), domein

## Postcodes → gebied (Nederland)

Het gebied (A–D) en dus de prijs in Nederland volgt uit de postcode in het adres, niet meer uit een keuzelijst.

- Bron: `TransferBridge_Postcodedatabase.xlsx` (CBS, peildatum 01-08-2026), omgezet naar `js/postcodes.js`.
- Nieuwe Excel? Draai `python3 tools/postcodes.py /pad/naar/bestand.xlsx` en commit `js/postcodes.js`.
- Volgorde: eerst uitzonderingen (postcode + huisnummer), dan gebied A–D. Niet gevonden = offerte.
- Site en server gebruiken hetzelfde bestand; de server rekent bij betalen zelf opnieuw.
- Adressuggesties komen van PDOK Locatieserver (gratis, geen sleutel). Valt PDOK uit, dan typt de klant het adres zelf.
