# TransferBridge

Publieke website van TransferBridge: vervoer van huis naar Schiphol en vanaf Zanderij (PBM) in Suriname, in één boeking.

Boekingen worden voorlopig niet online betaald. Het formulier verstuurt een aanvraag via Netlify Forms (formulier `boeking`); TransferBridge mailt de betaallink zelf. Mollie, facturen, e-mails en het dashboard volgen in de backend (zie het instructiedocument v1.0).

## Bestanden

| Bestand | Wat |
| --- | --- |
| `index.html` | De pagina, met meta-tags, JSON-LD en favicon |
| `css/style.css` | Alle opmaak |
| `js/config.js` | Prijzen en regels: `NL_ZONES` (gebieden A–D), `SR_PRICES`, `SR_BAG_VEHICLE`, `CAPACITY`, `MAX_VEHICLES`, `NL_RUSH`, `RUSH_HOURS`, `WA_NUMBER` |
| `js/app.js` | Boekingslogica: ritten, tijdzones, voertuigplanning (ook meerdere voertuigen), prijs, spoed, controle en versturen via Netlify Forms |
| `schiphol.html`, `zanderij.html` | Bestemmingspagina's met prijzen en ophaalinformatie |
| `ontwerp/` | Bronontwerp en specificatie van de klant |

## Lokaal bekijken

```bash
python3 -m http.server 5174
```

Open daarna http://localhost:5174.

## Nog aan te leveren

Gele `[...]`-labels op de site markeren wat nog ontbreekt:

- Postcodegrenzen per gebied
- Exacte ophaalplek Schiphol (Vertrekhal 3C controleren) en Zanderij-instructies
- Adres Taxi Vi, activering mailboxen
- In Netlify: formulierdetectie aanzetten en e-mailmelding voor formulier `boeking` instellen
- Eigen verhaal en foto voor Over ons
- KvK-nummer, voorwaarden en privacyverklaring (juridisch te controleren), domein
