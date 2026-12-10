"""Zet de postcodedatabase (Excel van TransferBridge) om naar js/postcodes.js.

Gebruik:  python3 tools/postcodes.py /pad/naar/TransferBridge_Postcodedatabase.xlsx
Daarna js/postcodes.js committen. Geen extra pakketten nodig.

Verwachte tabbladen: "Gebied A" t/m "Gebied D" (PC6, wijk, gebied) en "Uitzonderingen" (PC6, huisnummer, gebied).
Gebied E in de uitzonderingen betekent offerte.
"""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import defaultdict

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
PC6 = re.compile(r"^\d{4}[A-Z]{2}$")


def sheets(path):
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            shared.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    out = {}
    for s in ET.fromstring(z.read("xl/workbook.xml")).find("m:sheets", NS):
        target = rels[s.get(R)].lstrip("/")
        target = target if target.startswith("xl/") else "xl/" + target
        rows = []
        for row in ET.fromstring(z.read(target)).find("m:sheetData", NS):
            vals = []
            for c in row:
                v, t = c.find("m:v", NS), c.get("t")
                if t == "s" and v is not None:
                    vals.append(shared[int(v.text)])
                elif t == "inlineStr":
                    vals.append("".join(x.text or "" for x in c.iter("{%s}t" % NS["m"])))
                else:
                    vals.append(v.text if v is not None else "")
            rows.append([x.strip() for x in vals])
        out[s.get("name")] = rows
    return out


def norm_pc(s):
    return re.sub(r"\s+", "", s).upper()


def main(path):
    data = sheets(path)
    zone_of = {}
    for zone in "ABCD":
        rows = data["Gebied " + zone][1:]
        for r in rows:
            if not r or not r[0]:
                continue
            pc, z = norm_pc(r[0]), r[2].upper()
            if not PC6.match(pc) or z != zone:
                sys.exit(f"Onverwachte regel in Gebied {zone}: {r}")
            if pc in zone_of and zone_of[pc] != zone:
                sys.exit(f"{pc} staat in twee gebieden")
            zone_of[pc] = zone

    ex = defaultdict(lambda: defaultdict(list))
    for r in data["Uitzonderingen"][1:]:
        if not r or not r[0]:
            continue
        pc, nr, z = norm_pc(r[0]), r[1], r[2].upper()
        if not PC6.match(pc) or not nr.isdigit() or z not in "ABCDE":
            sys.exit(f"Onverwachte uitzondering: {r}")
        if pc in zone_of:
            sys.exit(f"{pc} staat zowel in een gebied als bij de uitzonderingen")
        ex[pc][z].append(int(nr))

    # Compact: per PC4 een tekst "A:AC,AJ;C:BX"
    by4 = defaultdict(lambda: defaultdict(list))
    for pc, z in sorted(zone_of.items()):
        by4[pc[:4]][z].append(pc[4:])
    pc_js = ",\n".join(
        f'"{p4}":"' + ";".join(f"{z}:" + ",".join(v) for z, v in sorted(zs.items())) + '"'
        for p4, zs in sorted(by4.items())
    )
    ex_js = ",\n".join(
        f'"{pc}":"' + ";".join(f"{z}:" + ",".join(map(str, sorted(n))) for z, n in sorted(zs.items())) + '"'
        for pc, zs in sorted(ex.items())
    )
    with open("js/postcodes.js", "w") as f:
        f.write(
            "/* TransferBridge: postcode → gebied (A–D). GEGENEREERD door tools/postcodes.py uit\n"
            "   TransferBridge_Postcodedatabase.xlsx (bron CBS, peildatum 01-08-2026). Niet met de hand aanpassen.\n"
            f"   {len(zone_of)} postcodes, {len(ex)} postcodes met uitzonderingen per huisnummer. */\n"
            f"export const PC_ZONES = {{\n{pc_js}\n}};\n"
            "/* Postcodes die over twee gebieden lopen: gebied per huisnummer. E = offerte. Niet genoemd huisnummer = offerte. */\n"
            f"export const PC_EXCEPTIONS = {{\n{ex_js}\n}};\n"
        )
    print(f"js/postcodes.js: {len(zone_of)} postcodes, {len(ex)} uitzonderingen")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
