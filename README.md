# TransferBridge

Publieke website van TransferBridge: vervoer van huis naar Schiphol en vanaf Zanderij (PBM) in Suriname, in één boeking.

Boekingen met een vaste prijs worden online betaald via Mollie (zodra `MOLLIE_API_KEY` in Netlify staat). Spoed en offertes gaan als aanvraag via Netlify Forms (formulier `boeking`); TransferBridge mailt dan zelf een betaallink. Database, facturen, automatische e-mails en het dashboard volgen later (zie het instructiedocument v1.0).

## Online betalen (Mollie), fase 1

1. De website stuurt de boeking naar `/api/betaal` (`netlify/functions/betaal.mjs`).
2. De server controleert alles en rekent de prijs zelf opnieuw uit met `js/pricing.js`. Spoed, offerte of een andere prijs dan de browser toonde: geweigerd.
3. De server maakt een Mollie-betaling, bewaart de aanvraag in formulier `boeking` (veld `betaling` met het Mollie-id) en stuurt de klant naar de betaalpagina van Mollie.
4. Mollie meldt de uitkomst aan `/api/mollie-webhook`. De server vraagt de status zelf na bij Mollie en bewaart hem in formulier `betaling` (BETAALD, mislukt, verlopen, terugbetaald).
5. De klant komt terug op `bedankt.html`, die de status opvraagt via `/api/status`.

Zonder sleutel staat online betalen uit en werkt de site zoals voorheen. Een `live_`-sleutel werkt alleen op transferbridge.nl, zodat testversies nooit echt geld afschrijven.

### Instellen in Netlify

| Wat | Waar |
| --- | --- |
| `MOLLIE_API_KEY` (secret, scope Functions). Production: `live_...` pas na het testen. Deploy previews en branch deploys: `test_...` | Project configuration → Environment variables |
| E-mailmelding voor formulier `boeking` én formulier `betaling` | Project configuration → Notifications → Emails and webhooks |
| Spammap van Forms af en toe nakijken (server-inzendingen kunnen als spam gemarkeerd worden) | Forms |

### Bekende beperkingen van fase 1 (opgelost met Supabase in fase 2)

- Geen database: aanvragen en betalingen staan in Netlify Forms (100 inzendingen per maand gratis).
- Aanvraagcode `TB-A-...` is willekeurig, nog geen doorlopend boekingsnummer.
- De klant krijgt nog geen automatische bevestigingsmail; TransferBridge krijgt de meldingen.
- Wordt de webhook opnieuw aangeroepen voor dezelfde betaling, dan kan er een dubbele melding komen.
- Vaste teksten op de site (FAQ, tijdlijn, voorwaarden) noemen nog "wij mailen een betaallink". Aanpassen zodra de live-sleutel erin staat.

## Bestanden

| Bestand | Wat |
| --- | --- |
| `index.html` | De pagina, met meta-tags, JSON-LD en favicon |
| `css/style.css` | Alle opmaak |
| `js/pricing.js` | Ritten, voertuigen, prijs en controle. Gedeeld door website en server |
| `netlify/functions/` | Server: `betaal.mjs`, `mollie-webhook.mjs`, `status.mjs` (hulpjes in `netlify/lib/server.mjs`) |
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

Open daarna http://localhost:5174. Lokaal staat online betalen uit (de functions draaien alleen op Netlify, of met `netlify dev`).

## Nog aan te leveren

Gele `[...]`-labels op de site markeren wat nog ontbreekt:

- Postcodegrenzen per gebied
- Exacte ophaalplek Schiphol (Vertrekhal 3C controleren) en Zanderij-instructies
- Adres Taxi Vi, activering mailboxen
- In Netlify: formulierdetectie aanzetten en e-mailmelding voor formulier `boeking` instellen
- Eigen verhaal en foto voor Over ons
- KvK-nummer, voorwaarden en privacyverklaring (juridisch te controleren), domein

## Postcodes → gebied (Nederland)

Het gebied (A–D) en dus de prijs in Nederland volgt uit de postcode in het adres, niet meer uit een keuzelijst.

- Bron: `TransferBridge_Postcodedatabase.xlsx` (CBS, peildatum 01-08-2026), omgezet naar `js/postcodes.js`.
- Nieuwe Excel? Draai `python3 tools/postcodes.py /pad/naar/bestand.xlsx` en commit `js/postcodes.js`.
- Volgorde: eerst uitzonderingen (postcode + huisnummer), dan gebied A–D. Niet gevonden = offerte.
- Site en server gebruiken hetzelfde bestand; de server rekent bij betalen zelf opnieuw.
- Adressuggesties komen van PDOK Locatieserver (gratis, geen sleutel). Valt PDOK uit, dan typt de klant het adres zelf.
