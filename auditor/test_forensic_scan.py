import io
import unittest
import zipfile

from auditor.forensic_scan import analyze_xlsx_bundle, compute_forensic_score


def make_xlsx(cells_xml: str, shared_strings=None) -> bytes:
    """Create a minimal valid XLSX zip archive in memory."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            "</Types>",
        )
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>",
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            "</Relationships>",
        )
        if shared_strings:
            si_xml = "".join(f"<si><t>{s}</t></si>" for s in shared_strings)
            zf.writestr(
                "xl/sharedStrings.xml",
                f'<?xml version="1.0" encoding="UTF-8"?>'
                f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">{si_xml}</sst>',
            )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f"<sheetData>{cells_xml}</sheetData></worksheet>",
        )
    return buf.getvalue()


class TestForensicScan(unittest.TestCase):
    def test_detects_live_formulas_and_distinguishes_ttest(self):
        xml = (
            '<row r="1">'
            '<c r="B1"><v>24.2</v></c>'
            '<c r="C1"><f>B1+0.1</f><v>24.3</v></c>'
            '<c r="D1"><f t="shared" si="0"/><v>24.4</v></c>'
            '<c r="E1"><f>TTEST(A1:A5,B1:B5,2,2)</f><v>0.012</v></c>'
            "</row>"
        )
        data = make_xlsx(xml)
        findings = analyze_xlsx_bundle([("test.xlsx", "ED Fig. 9g", data)])
        cats = [f["category"] for f in findings]
        self.assertIn("live_formula", cats)
        self.assertIn("statistical_formula", cats)
        live = next(f for f in findings if f["category"] == "live_formula")
        self.assertEqual(live["severity"], "critical")
        self.assertEqual(live["evidence"]["count"], 2)
        self.assertGreaterEqual(compute_forensic_score(findings), 28)

    def test_detects_exact_duplicate_block(self):
        vals = [35, 20, 56, 52, 46, 45]
        rows = "".join(
            f'<row r="{i+1}"><c r="A{i+1}"><v>{v}</v></c><c r="C{i+1}"><v>{v}</v></c></row>'
            for i, v in enumerate(vals)
        )
        data = make_xlsx(rows)
        findings = analyze_xlsx_bundle([("dup.xlsx", "Fig. 2a", data)])
        self.assertTrue(any(f["category"] == "exact_duplicate_block" for f in findings))

    def test_detects_constant_offset_shift(self):
        a = [11, 14, 12, 9, 16, 19, 7]
        b = [v + 10 for v in a]
        rows = "".join(
            f'<row r="{i+1}"><c r="A{i+1}"><v>{x}</v></c><c r="C{i+1}"><v>{y}</v></c></row>'
            for i, (x, y) in enumerate(zip(a, b))
        )
        data = make_xlsx(rows)
        findings = analyze_xlsx_bundle([("shift.xlsx", "ED Fig. 2a", data)])
        hit = next((f for f in findings if f["category"] == "constant_offset_shift"), None)
        self.assertIsNotNone(hit)
        self.assertEqual(hit["evidence"]["offset"], 10.0)

    def test_detects_shared_fractional_fingerprint(self):
        groups = [
            [6.075, 6.08, 6.98],
            [5.075, 6.08, 4.98],
            [3.075, 4.08, 2.98],
        ]
        rows = ""
        for r in range(3):
            cells = "".join(
                f'<c r="{chr(ord("A") + g)}{r+1}"><v>{groups[g][r]}</v></c>'
                for g in range(3)
            )
            rows += f'<row r="{r+1}">{cells}</row>'
        data = make_xlsx(rows)
        findings = analyze_xlsx_bundle([("frac.xlsx", "Fig. 1", data)])
        self.assertTrue(any(f["category"] == "shared_fractional_fingerprint" for f in findings))

    def test_detects_ieee754_pasted_tails(self):
        tails = [
            "6.0750000000000002",
            "4.9800000000000004",
            "8.0749999999999993",
            "9.1999999999999993",
        ]
        rows = "".join(f'<row r="{i+1}"><c r="A{i+1}"><v>{t}</v></c></row>' for i, t in enumerate(tails))
        data = make_xlsx(rows)
        findings = analyze_xlsx_bundle([("ieee.xlsx", "Fig. 1", data)])
        self.assertTrue(any(f["category"] == "ieee754_pasted_formula_tail" for f in findings))

    def test_detects_suspicious_high_correlation(self):
        x = [20, 18, 15, 22, 8, 10]
        y = [40, 38, 37, 44, 30, 32]  # diffs are +20, +20, +22, +22, +22, +22
        rows = "".join(
            f'<row r="{i+1}"><c r="A{i+1}"><v>{a}</v></c><c r="C{i+1}"><v>{b}</v></c></row>'
            for i, (a, b) in enumerate(zip(x, y))
        )
        data = make_xlsx(rows)
        findings = analyze_xlsx_bundle([("corr.xlsx", "Fig. 6f", data)])
        self.assertTrue(any(f["category"] == "suspicious_high_correlation" for f in findings))


if __name__ == "__main__":
    unittest.main()
