#!/usr/bin/env python3
"""Zero-dependency deterministic Source Data forensic scanner for OpenAudit Desk.

Supports Python 3.9+ using only the standard library.
Accepts --doi <DOI> (fetches Crossref metadata, Nature live status, and ESM XLSX files)
and/or --xlsx <path> (scans one or more local .xlsx files).
Outputs structured JSON to stdout.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from typing import Any, Dict, List, Optional, Tuple

USER_AGENT = "OpenAuditDesk/0.1 (https://github.com/open-paper-audit; mailto:audit@example.org)"
NS_MAIN = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
SEVERITY_WEIGHTS = {"critical": 28, "high": 16, "medium": 8, "info": 2}
STAT_FORMULA_RE = re.compile(
    r"^\s*(TTEST|T\.TEST|AVERAGE|MEAN|STDEV|STDEV\.S|STDEV\.P|VAR|MEDIAN|MIN|MAX|SUM|COUNT|COUNTA|SUMSQ|CORREL|CHITEST|FTEST|SLOPE|INTERCEPT|RSQ|LOG|LOG10|LN|SQRT)\s*\(",
    re.IGNORECASE,
)
SUSPICIOUS_FUNC_RE = re.compile(r"\b(RAND|RANDBETWEEN|RANDARRAY|NORMINV|NORM\.INV)\s*\(", re.IGNORECASE)
IEEE_TAIL_RE = re.compile(r"(00000000\d*|99999999\d*)$")


def col_to_idx(ref: str) -> Tuple[int, int]:
    m = re.match(r"([A-Z]+)(\d+)", ref)
    if not m:
        return (0, 0)
    col_str, row_num = m.group(1), int(m.group(2))
    idx = 0
    for ch in col_str:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return (idx, row_num)


def idx_to_col(idx: int) -> str:
    chars: List[str] = []
    n = idx
    while n > 0:
        n, rem = divmod(n - 1, 26)
        chars.append(chr(ord("A") + rem))
    return "".join(reversed(chars))


def fetch_bytes(url: str, timeout: int = 20) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_crossref(doi: str, timeout: int = 15) -> Dict[str, Any]:
    encoded = urllib.parse.quote(doi, safe="")
    url = f"https://api.crossref.org/works/{encoded}"
    data = json.loads(fetch_bytes(url, timeout=timeout).decode("utf-8", errors="ignore"))
    msg = data.get("message", {})
    title_raw = (msg.get("title") or [""])[0]
    title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", title_raw)).strip()
    journal = (msg.get("container-title") or [""])[0].strip()
    date_parts = (msg.get("published") or msg.get("published-print") or msg.get("published-online") or {}).get("date-parts", [[None]])[0]
    pub_date = "-".join(str(p).zfill(2) if i > 0 else str(p) for i, p in enumerate(date_parts) if p is not None)
    authors = []
    for i, a in enumerate(msg.get("author") or []):
        given = (a.get("given") or "").strip()
        family = (a.get("family") or "").strip()
        full = f"{given} {family}".strip() or a.get("name", "")
        affs = [af.get("name", "").strip() for af in (a.get("affiliation") or []) if af.get("name")]
        authors.append({"name": full, "order": i + 1, "sequence": a.get("sequence", "additional"), "affiliations": affs})
    return {
        "doi": doi,
        "title": title,
        "journal": journal,
        "published_date": pub_date,
        "article_url": msg.get("URL") or f"https://doi.org/{doi}",
        "authors": authors,
        "affiliations": sorted({af for a in authors for af in a["affiliations"]}),
    }


def fetch_nature_page_info(doi: str, timeout: int = 20) -> Dict[str, Any]:
    info: Dict[str, Any] = {
        "journal_status": "published",
        "status_note": "",
        "retraction_doi": None,
        "affiliations": [],
        "xlsx_links": [],
    }
    if not doi.lower().startswith("10.1038/"):
        return info
    suffix = doi.split("/", 1)[1]
    url = f"https://www.nature.com/articles/{suffix}"
    html = fetch_bytes(url, timeout=timeout).decode("utf-8", errors="ignore")

    if re.search(r"Retraction Note|This article was retracted|RETRACTED ARTICLE", html, re.IGNORECASE):
        info["journal_status"] = "retracted"
        m = re.search(r"(This article (?:was|has been) retracted[^<]{0,300})", html, re.IGNORECASE)
        if m:
            info["status_note"] = re.sub(r"\s+", " ", m.group(1)).strip()
        rm = re.search(r"10\.1038/s\d{5}-\d{3}-\d{5}-[\da-z]", html, re.IGNORECASE)
        if rm and rm.group(0).lower() != doi.lower():
            # Only keep if close to retraction text
            for cand in re.finditer(r"10\.1038/s\d{5}-\d{3}-\d{5}-[\da-z]", html, re.IGNORECASE):
                window = html[max(0, cand.start() - 180): cand.end() + 180]
                if "retract" in window.lower() and cand.group(0).lower() != doi.lower():
                    info["retraction_doi"] = cand.group(0)
                    break
    elif re.search(r"Expression of Concern", html, re.IGNORECASE):
        info["journal_status"] = "expression_of_concern"
    elif re.search(r"Editor['’]s Note", html, re.IGNORECASE):
        info["journal_status"] = "editors_note"
        em = re.search(r"(Editor['’]s Note:.*?</(?:p|div|section)>)", html, re.IGNORECASE | re.DOTALL)
        if em:
            info["status_note"] = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", em.group(1))).strip()[:400]
    elif re.search(r"Author Correction", html, re.IGNORECASE):
        info["journal_status"] = "corrected"

    # Extract affiliations from meta tags
    affs = []
    for m in re.finditer(r'<meta\s+name="citation_author_institution"\s+content="([^"]+)"', html, re.IGNORECASE):
        val = re.sub(r"\s+", " ", m.group(1)).strip()
        if val and val not in affs:
            affs.append(val)
    info["affiliations"] = affs

    # Extract ESM XLSX links with figure label
    seen = set()
    for m in re.finditer(r'<a[^>]+href="(https://static-content\.springer\.com/esm/[^"]+\.xlsx)"[^>]*>(.*?)</a>', html, re.DOTALL | re.IGNORECASE):
        href = m.group(1)
        if href in seen:
            continue
        seen.add(href)
        fm = re.search(r"(MOESM\d+_ESM\.xlsx)", href)
        fname = fm.group(1) if fm else href.rsplit("/", 1)[-1]
        label = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", m.group(2))).replace("(download XLSX )", "").strip()
        info["xlsx_links"].append({"file": fname, "label": label or fname, "url": href})

    return info


def parse_xlsx_sheets(raw_bytes: bytes) -> List[Dict[str, Any]]:
    """Parse sheets of an XLSX archive into cell dicts with value, raw_text, formula, shared_attr."""
    zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
    sst: List[str] = []
    if "xl/sharedStrings.xml" in zf.namelist():
        sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
        for si in sroot.findall("x:si", NS_MAIN):
            sst.append("".join(t.text or "" for t in si.iter() if t.tag.endswith("}t")))

    wb_xml = ET.fromstring(zf.read("xl/workbook.xml"))
    rels_xml = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
    rel_map = {rel.attrib["Id"]: rel.attrib["Target"] for rel in rels_xml}

    sheets: List[Dict[str, Any]] = []
    for sh in wb_xml.findall(".//x:sheet", NS_MAIN):
        name = sh.attrib.get("name", "Sheet")
        rid = sh.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id", "")
        target = rel_map.get(rid, "")
        if not target:
            continue
        if not target.startswith("xl/"):
            target = "xl/" + target.lstrip("/")
        if target not in zf.namelist():
            continue
        sxml = ET.fromstring(zf.read(target))
        grid: Dict[Tuple[int, int], Dict[str, Any]] = {}
        max_r = 0
        max_c = 0
        for c in sxml.findall(".//x:c", NS_MAIN):
            ref = c.attrib.get("r", "")
            ci, ri = col_to_idx(ref)
            if ci == 0 or ri == 0:
                continue
            max_r = max(max_r, ri)
            max_c = max(max_c, ci)
            ctype = c.attrib.get("t", "")
            f_el = c.find("x:f", NS_MAIN)
            v_el = c.find("x:v", NS_MAIN)
            raw_v = v_el.text if v_el is not None and v_el.text is not None else None
            val: Any = None
            is_num = False
            if raw_v is not None:
                if ctype == "s":
                    try:
                        val = sst[int(raw_v)]
                    except (ValueError, IndexError):
                        val = raw_v
                else:
                    try:
                        val = float(raw_v)
                        is_num = True
                    except ValueError:
                        val = raw_v
            formula: Optional[str] = None
            shared_attr: Optional[Dict[str, str]] = None
            if f_el is not None:
                formula = f_el.text or ""
                if f_el.attrib.get("t") == "shared":
                    shared_attr = dict(f_el.attrib)
            grid[(ri, ci)] = {
                "ref": ref,
                "val": val,
                "raw": raw_v,
                "is_num": is_num,
                "formula": formula,
                "has_formula": f_el is not None,
                "shared": shared_attr,
            }
        sheets.append({"name": name, "grid": grid, "max_r": max_r, "max_c": max_c})
    return sheets


def _is_trivial_series(vals: List[float]) -> bool:
    if len(set(round(v, 8) for v in vals)) <= 2:
        return True
    # Pure sequential index / day column like [0, 2, 4, 6, 8] or [1, 2, 3, 4]
    diffs = [round(vals[i + 1] - vals[i], 6) for i in range(len(vals) - 1)]
    if len(set(diffs)) == 1:
        return True
    # All exact zeros or ones or identical
    if all(v in (0.0, 1.0, 100.0) for v in vals):
        return True
    return False


def _extract_blocks(sheet: Dict[str, Any], file_name: str, label: str, min_len: int = 3) -> List[Dict[str, Any]]:
    grid = sheet["grid"]
    max_r = sheet["max_r"]
    max_c = sheet["max_c"]
    blocks: List[Dict[str, Any]] = []
    for ci in range(1, max_c + 1):
        ri = 1
        while ri <= max_r:
            cell = grid.get((ri, ci))
            if cell and cell["is_num"]:
                start = ri
                vals: List[float] = []
                raws: List[str] = []
                while ri <= max_r and grid.get((ri, ci)) and grid[(ri, ci)]["is_num"]:
                    vals.append(float(grid[(ri, ci)]["val"]))
                    raws.append(str(grid[(ri, ci)]["raw"]))
                    ri += 1
                if len(vals) >= min_len and not _is_trivial_series(vals):
                    # Header context above column
                    hdr_parts = []
                    for hr in range(max(1, start - 3), start):
                        hc = grid.get((hr, ci))
                        if hc and isinstance(hc["val"], str) and hc["val"].strip():
                            hdr_parts.append(hc["val"].strip())
                    panel_lbl = ""
                    for lr in range(max(1, start - 3), start + 1):
                        for lc in (1, 2):
                            lcell = grid.get((lr, lc))
                            if lcell and isinstance(lcell["val"], str) and lcell["val"].strip():
                                if re.match(r"^\d+[a-z]$", lcell["val"].strip(), re.IGNORECASE):
                                    panel_lbl = lcell["val"].strip()
                    blocks.append({
                        "file": file_name,
                        "label": label,
                        "sheet": sheet["name"],
                        "col": ci,
                        "start": start,
                        "end": start + len(vals) - 1,
                        "range": f"{idx_to_col(ci)}{start}:{idx_to_col(ci)}{start + len(vals) - 1}",
                        "header": " ".join(hdr_parts),
                        "panel": panel_lbl,
                        "vals": vals,
                        "raws": raws,
                    })
            else:
                ri += 1
    return blocks


def _frac_part(raw_str: str) -> Optional[str]:
    try:
        v = float(raw_str)
    except ValueError:
        return None
    if v == int(v):
        return None
    s = f"{v:.6f}".rstrip("0")
    if "." not in s:
        return None
    frac = s.split(".", 1)[1]
    if len(frac) >= 2:
        return "." + frac
    return None


def analyze_xlsx_bundle(bundles: List[Tuple[str, str, bytes]]) -> List[Dict[str, Any]]:
    """Run all 6 deterministic forensic rules across a bundle of (file_name, label, raw_bytes)."""
    findings: List[Dict[str, Any]] = []
    all_blocks: List[Dict[str, Any]] = []

    for file_name, label, raw_bytes in bundles:
        try:
            sheets = parse_xlsx_sheets(raw_bytes)
        except Exception as exc:
            findings.append({
                "severity": "info",
                "category": "parse_error",
                "file": file_name,
                "location": label,
                "summary_en": f"Could not parse XLSX archive: {exc}",
                "summary_zh": f"无法解析 XLSX 文件：{exc}",
                "evidence": {},
            })
            continue

        for sheet in sheets:
            grid = sheet["grid"]
            sname = sheet["name"]

            # Rule 1: Live calculation / data-generation formulas
            data_formulas: List[Dict[str, Any]] = []
            stat_formulas: List[Dict[str, Any]] = []
            for (_, _), cell in sorted(grid.items()):
                if not cell["has_formula"]:
                    continue
                ftxt = cell["formula"] or ""
                is_shared = cell["shared"] is not None
                entry = {
                    "cell": cell["ref"],
                    "formula": f"={ftxt}" if ftxt else f"[shared si={cell['shared'].get('si', '?')}]",
                    "value": cell["raw"],
                }
                if SUSPICIOUS_FUNC_RE.search(ftxt):
                    data_formulas.append(entry)
                elif ftxt and STAT_FORMULA_RE.match(ftxt) and not is_shared:
                    stat_formulas.append(entry)
                else:
                    # Arithmetic / cell-ref / shared dragged formulas
                    data_formulas.append(entry)

            if data_formulas:
                refs = [e["cell"] for e in data_formulas]
                samples = [f"{e['cell']}: {e['formula']} (val={e['value']})" for e in data_formulas[:8]]
                findings.append({
                    "severity": "critical",
                    "category": "live_formula",
                    "file": file_name,
                    "location": f"{sname}!{refs[0]}..{refs[-1]}" if len(refs) > 1 else f"{sname}!{refs[0]}",
                    "summary_en": f"Found {len(data_formulas)} live arithmetic/dragged formula cell(s) in {file_name} ({label}) instead of raw measurements.",
                    "summary_zh": f"在 {file_name}（{label}）中发现 {len(data_formulas)} 个残留算术/拖拽生成公式单元格，而非原始测量值。",
                    "evidence": {"count": len(data_formulas), "samples": samples},
                })
            if stat_formulas:
                samples = [f"{e['cell']}: {e['formula']} (val={e['value']})" for e in stat_formulas[:5]]
                findings.append({
                    "severity": "info",
                    "category": "statistical_formula",
                    "file": file_name,
                    "location": f"{sname}!{stat_formulas[0]['cell']}",
                    "summary_en": f"Found {len(stat_formulas)} leftover statistical formula cell(s) (e.g. TTEST) revealing exact test ranges used.",
                    "summary_zh": f"发现 {len(stat_formulas)} 个残留统计检验公式（如 TTEST），揭示了作者实际使用的检验区间。",
                    "evidence": {"count": len(stat_formulas), "samples": samples},
                })

            # Rule 5: IEEE 754 pasted-formula floating-point tails
            ieee_hits: List[str] = []
            for (_, _), cell in sorted(grid.items()):
                if not cell["is_num"] or not cell["raw"]:
                    continue
                if "." in cell["raw"] and IEEE_TAIL_RE.search(cell["raw"]) and len(cell["raw"].split(".", 1)[1]) >= 12:
                    # Ignore values with many genuine significant digits by checking short rounded representation
                    try:
                        val = float(cell["raw"])
                    except ValueError:
                        continue
                    rounded = round(val, 4)
                    if abs(val - rounded) < 1e-11 and abs(val - round(val, 0)) > 1e-6:
                        ieee_hits.append(f"{cell['ref']}={cell['raw']}")
            if len(ieee_hits) >= 4:
                findings.append({
                    "severity": "medium",
                    "category": "ieee754_pasted_formula_tail",
                    "file": file_name,
                    "location": f"{sname} ({len(ieee_hits)} cells)",
                    "summary_en": f"Detected {len(ieee_hits)} raw-value cells carrying IEEE 754 float tails typical of copy-pasted arithmetic formulas.",
                    "summary_zh": f"检测到 {len(ieee_hits)} 个包含 IEEE 754 浮点尾数的数值单元格，具有复制粘贴算术公式结果的典型特征。",
                    "evidence": {"count": len(ieee_hits), "samples": ieee_hits[:10]},
                })

            # Collect blocks for Rules 2, 3, 4, 6
            sheet_blocks = _extract_blocks(sheet, file_name, label, min_len=3)
            all_blocks.extend(sheet_blocks)

            # Rule 4: Shared fractional fingerprints (>= 3 distinct blocks sharing >= 2 identical >=2-digit fractional endings)
            frac_map: Dict[Tuple[str, ...], List[Dict[str, Any]]] = {}
            for b in sheet_blocks:
                if len(b["raws"]) == 3:
                    fps = tuple(_frac_part(r) or "" for r in b["raws"])
                    if sum(1 for fp in fps if len(fp) >= 3) >= 2:
                        frac_map.setdefault(fps, []).append(b)
            for fps, b_list in frac_map.items():
                if len(b_list) >= 3:
                    findings.append({
                        "severity": "critical",
                        "category": "shared_fractional_fingerprint",
                        "file": file_name,
                        "location": ", ".join(b["range"] for b in b_list[:6]),
                        "summary_en": f"{len(b_list)} independent numeric triplets share the exact same multi-digit fractional endings {list(fps)}.",
                        "summary_zh": f"{len(b_list)} 组独立实验的三重复数据共享完全相同的多位小数尾数 {list(fps)}。",
                        "evidence": {
                            "fractional_pattern": list(fps),
                            "groups": [{"range": b["range"], "header": b["header"], "values": b["vals"]} for b in b_list[:8]],
                        },
                    })

    # Pairwise cross-block rules (Rules 2, 3, 6)
    seen_dup_pairs = set()
    seen_offset_pairs = set()
    seen_corr_pairs = set()

    for i in range(len(all_blocks)):
        b1 = all_blocks[i]
        v1 = b1["vals"]
        if len(v1) < 3:
            continue
        for j in range(i + 1, len(all_blocks)):
            b2 = all_blocks[j]
            # Skip same file & exact same range
            if b1["file"] == b2["file"] and b1["sheet"] == b2["sheet"] and b1["range"] == b2["range"]:
                continue
            v2 = b2["vals"]
            # Check exact length equality or prefix match
            n = min(len(v1), len(v2))
            if n < 3:
                continue
            x = v1[:n]
            y = v2[:n]
            # Skip pairs that are simply shifted overlapping slices of same column
            if b1["file"] == b2["file"] and b1["sheet"] == b2["sheet"] and b1["col"] == b2["col"]:
                continue
            # Skip integer-only single-digit or index columns
            if _is_trivial_series(x) or _is_trivial_series(y):
                continue

            # Rule 2: Exact duplicate block (length >= 4, non-trivial floats or large numbers)
            if n >= 4 and all(abs(a - b) < 1e-9 for a, b in zip(x, y)):
                key = (b1["file"], b1["range"], b2["file"], b2["range"])
                if key not in seen_dup_pairs:
                    seen_dup_pairs.add(key)
                    findings.append({
                        "severity": "critical",
                        "category": "exact_duplicate_block",
                        "file": b1["file"] if b1["file"] == b2["file"] else f"{b1['file']} ↔ {b2['file']}",
                        "location": f"{b1['range']} vs {b2['range']}",
                        "summary_en": f"Exact duplicate numeric series (n={n}) found across {b1['file']}:{b1['range']} and {b2['file']}:{b2['range']}.",
                        "summary_zh": f"在 {b1['file']}:{b1['range']} 与 {b2['file']}:{b2['range']} 之间发现完全相同的数值序列（n={n}）。",
                        "evidence": {
                            "n": n,
                            "series_a": {"file": b1["file"], "range": b1["range"], "header": b1["header"], "values": x[:8]},
                            "series_b": {"file": b2["file"], "range": b2["range"], "header": b2["header"], "values": y[:8]},
                        },
                    })
                    continue

            # Rule 3: Constant offset shift (y[k] - x[k] == c != 0)
            diffs = [round(b - a, 4) for a, b in zip(x, y)]
            unique_diffs = set(diffs)
            if n >= 3 and len(unique_diffs) == 1 and diffs[0] != 0:
                # Avoid tiny coincidental integer triplets unless spread is varied
                has_variety = (max(x) - min(x)) >= 1.5 and (len(set(x)) >= 3)
                if has_variety and (n >= 4 or any(abs(a - round(a)) > 1e-6 for a in x) or b1["file"] != b2["file"]):
                    key = (b1["file"], b1["range"], b2["file"], b2["range"])
                    if key not in seen_offset_pairs and len(seen_offset_pairs) < 25:
                        seen_offset_pairs.add(key)
                        c = diffs[0]
                        findings.append({
                            "severity": "high" if n >= 4 else "medium",
                            "category": "constant_offset_shift",
                            "file": b1["file"] if b1["file"] == b2["file"] else f"{b1['file']} ↔ {b2['file']}",
                            "location": f"{b1['range']} vs {b2['range']}",
                            "summary_en": f"Series {b2['file']}:{b2['range']} equals {b1['file']}:{b1['range']} shifted by an exact constant offset ({c:+g}) across all {n} points.",
                            "summary_zh": f"序列 {b2['file']}:{b2['range']} 在全部 {n} 个数据点上均等于 {b1['file']}:{b1['range']} 加上固定常数偏移量（{c:+g}）。",
                            "evidence": {
                                "n": n,
                                "offset": c,
                                "series_a": {"file": b1["file"], "range": b1["range"], "header": b1["header"], "values": x[:8]},
                                "series_b": {"file": b2["file"], "range": b2["range"], "header": b2["header"], "values": y[:8]},
                            },
                        })
                        continue

            # Rule 6: Suspicious high correlation + near-constant offset (n >= 5, same row alignment, non-monotonic)
            if (
                n >= 5
                and b1["file"] == b2["file"]
                and b1["sheet"] == b2["sheet"]
                and abs(b1["start"] - b2["start"]) <= 1
                and not (all(x[k + 1] >= x[k] for k in range(n - 1)) and all(y[k + 1] >= y[k] for k in range(n - 1)))
                and len(unique_diffs) <= 2
            ):
                mx = sum(x) / n
                my = sum(y) / n
                sx = math.sqrt(sum((a - mx) ** 2 for a in x))
                sy = math.sqrt(sum((b - my) ** 2 for b in y))
                if sx > 0 and sy > 0:
                    r = sum((a - mx) * (b - my) for a, b in zip(x, y)) / (sx * sy)
                    if r > 0.96:
                        key = (b1["file"], b1["range"], b2["file"], b2["range"])
                        if key not in seen_corr_pairs and len(seen_corr_pairs) < 20:
                            seen_corr_pairs.add(key)
                            findings.append({
                                "severity": "high",
                                "category": "suspicious_high_correlation",
                                "file": b1["file"],
                                "location": f"{b1['range']} vs {b2['range']}",
                                "summary_en": f"Unrelated non-monotonic series show Pearson r={r:.4f} with only {len(unique_diffs)} distinct difference values {sorted(unique_diffs)}.",
                                "summary_zh": f"两组非单调独立序列的皮尔逊相关系数高达 r={r:.4f}，且差值仅出现 {len(unique_diffs)} 种取值 {sorted(unique_diffs)}。",
                                "evidence": {"n": n, "pearson_r": round(r, 4), "diffs": diffs[:8], "x": x[:8], "y": y[:8]},
                            })

    return findings


def compute_forensic_score(findings: List[Dict[str, Any]]) -> int:
    total = 0
    for f in findings:
        total += SEVERITY_WEIGHTS.get(f.get("severity", "info"), 0)
    return min(100, total)


def run_scan(
    doi: Optional[str] = None,
    xlsx_paths: Optional[List[str]] = None,
    max_files: int = 16,
    skip_network: bool = False,
    timeout: int = 15,
) -> Dict[str, Any]:
    metadata: Dict[str, Any] = {}
    journal_status = "unknown"
    status_note = ""
    retraction_doi: Optional[str] = None
    bundles: List[Tuple[str, str, bytes]] = []
    source_files_scanned: List[Dict[str, str]] = []

    if doi and not skip_network:
        try:
            metadata = fetch_crossref(doi, timeout=timeout)
        except Exception as exc:
            metadata = {"doi": doi, "error": str(exc)}
        try:
            ninfo = fetch_nature_page_info(doi, timeout=timeout)
            journal_status = ninfo["journal_status"]
            status_note = ninfo["status_note"]
            retraction_doi = ninfo["retraction_doi"]
            if ninfo["affiliations"] and not metadata.get("affiliations"):
                metadata["affiliations"] = ninfo["affiliations"]
            links = ninfo["xlsx_links"][:max_files]
            for link in links:
                try:
                    raw = fetch_bytes(link["url"], timeout=timeout)
                    bundles.append((link["file"], link["label"], raw))
                    source_files_scanned.append({"file": link["file"], "label": link["label"], "url": link["url"]})
                except Exception as exc:
                    source_files_scanned.append({"file": link["file"], "label": link["label"], "error": str(exc)})
        except Exception as exc:
            status_note = f"Nature page fetch failed: {exc}"

    if xlsx_paths:
        for p in xlsx_paths:
            with open(p, "rb") as fh:
                raw = fh.read()
            fname = p.rsplit("/", 1)[-1]
            bundles.append((fname, fname, raw))
            source_files_scanned.append({"file": fname, "label": fname, "path": p})

    findings = analyze_xlsx_bundle(bundles)
    score = compute_forensic_score(findings)
    return {
        "doi": doi,
        "metadata": metadata,
        "journal_status": journal_status,
        "status_note": status_note,
        "retraction_doi": retraction_doi,
        "source_files_scanned": source_files_scanned,
        "findings": findings,
        "forensic_score": score,
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="OpenAudit Desk deterministic XLSX forensic scanner")
    parser.add_argument("--doi", help="DOI to fetch and scan (Crossref + Nature Source Data)")
    parser.add_argument("--xlsx", action="append", default=[], help="Local .xlsx file path (repeatable)")
    parser.add_argument("--max-files", type=int, default=16, help="Max remote XLSX files to download")
    parser.add_argument("--timeout", type=int, default=15, help="Per-request HTTP timeout in seconds")
    parser.add_argument("--skip-network", action="store_true", help="Do not make outbound network calls")
    args = parser.parse_args(argv)

    if not args.doi and not args.xlsx:
        parser.error("Provide --doi and/or --xlsx")

    result = run_scan(
        doi=args.doi,
        xlsx_paths=args.xlsx,
        max_files=args.max_files,
        skip_network=args.skip_network,
        timeout=args.timeout,
    )
    json.dump(result, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
