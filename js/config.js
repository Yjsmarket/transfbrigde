/* TransferBridge: prijzen en regels op één plek (instructiedocument v1.0, 3 december 2026).
   Dit bestand wordt gebruikt door de website (js/app.js) én door de server (netlify/functions),
   zodat beide precies hetzelfde rekenen. Later komen deze waarden uit de database. */
export const TB_CONFIG = {
  /* Nederland: Schiphol, beide richtingen. Prijs per voertuig per enkele rit, geen retourkorting.
     Welke postcode bij welk gebied hoort staat in js/postcodes.js (gemaakt met tools/postcodes.py). */
  NL_ZONES: {
    A: { auto: 50, bus: 60, areas: ["Amsterdam Zuid", "Amsterdam West", "Amsterdam Nieuw-West", "Amstelveen", "Badhoevedorp", "Hoofddorp", "Westpoort"] },
    B: { auto: 55, bus: 65, areas: ["Amsterdam Oost", "Amsterdam Zuidoost", "Diemen", "Duivendrecht", "Zeeburgereiland", "Driemond"] },
    C: { auto: 60, bus: 70, areas: ["Amsterdam Noord", "Amsterdam Centrum", "IJburg", "Weesp"] },
    D: { auto: 70, bus: 80, areas: ["Zaandam"] }
  },
  NL_RUSH: 0.10,                     // spoedtoeslag op alleen het Nederlandse ritdeel
  RUSH_HOURS: 2,                     // binnen of exact zoveel uur vóór pickup = spoedaanvraag (alleen NL)

  /* Suriname: Zanderij ↔ Paramaribo. Prijs per voertuig op basis van het aantal passagiers in dat voertuig. */
  SR_PRICES: { 1: 60, 2: 60, 3: 80, 4: 100, 5: 130, 6: 150, 7: 170 },
  SR_BAG_VEHICLE: 60,                // extra voertuig uitsluitend wegens bagage

  /* Voertuigcapaciteit */
  CAPACITY: {
    auto: { pax: 4, bags: 2, trolleys: 2 },
    bus:  { pax: 7, bags: 6, trolleys: 4 }
  },
  MAX_VEHICLES: 4,                   // meer nodig = groepsvervoer op maat (offerte)

  TZ: { NL: "Europe/Amsterdam", SR: "America/Paramaribo" },

  /* Contact. WhatsApp alleen voor vragen en offertes, niet meer om te boeken. */
  WA_NUMBER: "31686005731",          // +31 6 86005731
  MAIL_BOOKINGS: "boekingen@transferbridge.nl",

  /* Google Places (adressuggesties in Suriname). Dit is een browsersleutel: hij staat bewust in de
     openbare code. Hij is bij Google beperkt tot transferbridge.nl en alleen de Places API (New).
     Leeg laten = geen suggesties in Suriname, de klant typt het adres zelf. */
  GOOGLE_PLACES_KEY: "AIzaSyCjoZ2TWJ6UrBZ5hl-R2zF9QSwSrsnR6yQ"
};

Object.freeze(TB_CONFIG);
