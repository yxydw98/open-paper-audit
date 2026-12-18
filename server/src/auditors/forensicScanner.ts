import { XMLParser } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate";
import type { ForensicFinding, ForensicScanResult } from "./types.js";

const USER_AGENT = "OpenAuditDesk/0.2 (https://github.com/yxydw98/open-paper-audit)";
const SEVERITY_WEIGHTS: Record<string, number> = { critical: 28, high: 16, medium: 8, info: 2 };
const STAT_FORMULA_RE =
  /^\s*(TTEST|T\.TEST|AVERAGE|MEAN|STDEV|STDEV\.S|STDEV\.P|VAR|MEDIAN|MIN|MAX|SUM|COUNT|COUNTA|SUMSQ|CORREL|CHITEST|FTEST|SLOPE|INTERCEPT|RSQ|LOG|LOG10|LN|SQRT)\s*\(/i;
const SUSPICIOUS_FUNC_RE = /\b(RAND|RANDBETWEEN|RANDARRAY|NORMINV|NORM\.INV)\s*\(/i;
const IEEE_TAIL_RE = /(00000000\d*|99999999\d*)$/;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  trimValues: false,
  isArray: (tagName) =>
    ["sheet", "Relationship", "si", "t", "row", "c"].includes(tagName),
});

interface CellInfo {
  ref: string;
  val: string | number | null;
  raw: string | null;
  isNum: boolean;
  formula: string | null;
  hasFormula: boolean;
  shared: Record<string, string> | null;
}

interface SheetInfo {
  name: string;
  grid: Map<string, CellInfo>;
  maxR: number;
  maxC: number;
}

interface BlockInfo {
  file: string;
  label: string;
  sheet: string;
  col: number;
  start: number;
  end: number;
  range: string;
  header: string;
  vals: number[];
  raws: string[];
}

function colToIdx(ref: string): [number, number] {
  const m = ref.match(/^([A-Z]+)(\d+)$/);
  if (!m) return [0, 0];
  let idx = 0;
  for (const ch of m[1]) {
    idx = idx * 26 + (ch.charCodeAt(0) - 64);
  }
  return [idx, Number(m[2])];
}

function idxToCol(idx: number): string {
  const chars: string[] = [];
  let n = idx;
  while (n > 0) {
    const rem = (n - 1) % 26;
    n = Math.floor((n - 1) / 26);
    chars.push(String.fromCharCode(65 + rem));
  }
  return chars.reverse().join("");
}

function extractText(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>;
    let out = "";
    if ("#text" in obj) out += String(obj["#text"] ?? "");
    if ("t" in obj) out += extractText(obj.t);
    if ("r" in obj) out += extractText(obj.r);
    return out;
  }
  return "";
}

function asArray<T>(val: T | T[] | undefined): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

export function parseXlsxSheets(rawBytes: Uint8Array): SheetInfo[] {
  const files = unzipSync(rawBytes);
  const sst: string[] = [];

  if (files["xl/sharedStrings.xml"]) {
    const sstDoc = xmlParser.parse(strFromU8(files["xl/sharedStrings.xml"])) as {
      sst?: { si?: unknown[] };
    };
    for (const si of asArray(sstDoc.sst?.si)) {
      sst.push(extractText(si));
    }
  }

  const wbBuf = files["xl/workbook.xml"];
  const relsBuf = files["xl/_rels/workbook.xml.rels"];
  if (!wbBuf || !relsBuf) return [];

  const wbDoc = xmlParser.parse(strFromU8(wbBuf)) as {
    workbook?: { sheets?: { sheet?: Array<Record<string, string>> } };
  };
  const relsDoc = xmlParser.parse(strFromU8(relsBuf)) as {
    Relationships?: { Relationship?: Array<Record<string, string>> };
  };

  const relMap = new Map<string, string>();
  for (const rel of asArray(relsDoc.Relationships?.Relationship)) {
    const id = rel["@_Id"];
    const target = rel["@_Target"];
    if (id && target) relMap.set(id, target);
  }

  const sheets: SheetInfo[] = [];
  for (const sh of asArray(wbDoc.workbook?.sheets?.sheet)) {
    const name = sh["@_name"] ?? "Sheet";
    const rid = sh["@_r:id"] ?? "";
    let target = relMap.get(rid) ?? "";
    if (!target) continue;
    target = target.replace(/^\/+/, "");
    if (!target.startsWith("xl/")) target = `xl/${target}`;
    const sheetBuf = files[target];
    if (!sheetBuf) continue;

    const sDoc = xmlParser.parse(strFromU8(sheetBuf)) as {
      worksheet?: { sheetData?: { row?: Array<{ c?: Array<Record<string, unknown>> }> } };
    };
    const grid = new Map<string, CellInfo>();
    let maxR = 0;
    let maxC = 0;

    for (const row of asArray(sDoc.worksheet?.sheetData?.row)) {
      for (const c of asArray(row?.c)) {
        const ref = String(c["@_r"] ?? "");
        const [ci, ri] = colToIdx(ref);
        if (ci === 0 || ri === 0) continue;
        if (ri > maxR) maxR = ri;
        if (ci > maxC) maxC = ci;
        const ctype = String(c["@_t"] ?? "");
        const rawV = c.v !== undefined && c.v !== null ? String(c.v) : null;
        let val: string | number | null = null;
        let isNum = false;
        if (rawV !== null) {
          if (ctype === "s") {
            const idx = Number(rawV);
            val = Number.isInteger(idx) && sst[idx] !== undefined ? sst[idx] : rawV;
          } else {
            const parsedNum = Number(rawV);
            if (rawV.trim() !== "" && Number.isFinite(parsedNum)) {
              val = parsedNum;
              isNum = true;
            } else {
              val = rawV;
            }
          }
        }
        const fNode = c.f;
        const hasFormula = fNode !== undefined && fNode !== null;
        let formula: string | null = null;
        let shared: Record<string, string> | null = null;
        if (hasFormula) {
          if (typeof fNode === "object") {
            const fo = fNode as Record<string, unknown>;
            formula = String(fo["#text"] ?? "");
            if (fo["@_t"] === "shared") {
              shared = { t: "shared", si: String(fo["@_si"] ?? "?") };
            }
          } else {
            formula = String(fNode);
          }
        }
        grid.set(`${ri}:${ci}`, { ref, val, raw: rawV, isNum, formula, hasFormula, shared });
      }
    }
    sheets.push({ name, grid, maxR, maxC });
  }
  return sheets;
}

function isTrivialSeries(vals: number[]): boolean {
  const uniq = new Set(vals.map((v) => Math.round(v * 1e8)));
  if (uniq.size <= 2) return true;
  const diffs = new Set<number>();
  for (let i = 0; i < vals.length - 1; i++) {
    diffs.add(Math.round((vals[i + 1] - vals[i]) * 1e6));
  }
  if (diffs.size === 1) return true;
  if (vals.every((v) => v === 0 || v === 1 || v === 100)) return true;
  return false;
}

function fracPart(rawStr: string): string | null {
  const v = Number(rawStr);
  if (!Number.isFinite(v) || v === Math.trunc(v)) return null;
  const s = v.toFixed(6).replace(/0+$/, "");
  const dot = s.indexOf(".");
  if (dot === -1) return null;
  const frac = s.slice(dot + 1);
  return frac.length >= 2 ? `.${frac}` : null;
}

function extractBlocks(sheet: SheetInfo, fileName: string, label: string, minLen = 3): BlockInfo[] {
  const blocks: BlockInfo[] = [];
  for (let ci = 1; ci <= sheet.maxC; ci++) {
    let ri = 1;
    while (ri <= sheet.maxR) {
      const cell = sheet.grid.get(`${ri}:${ci}`);
      if (cell?.isNum) {
        const start = ri;
        const vals: number[] = [];
        const raws: string[] = [];
        while (ri <= sheet.maxR) {
          const cur = sheet.grid.get(`${ri}:${ci}`);
          if (!cur?.isNum || typeof cur.val !== "number") break;
          vals.push(cur.val);
          raws.push(String(cur.raw ?? cur.val));
          ri += 1;
        }
        if (vals.length >= minLen && !isTrivialSeries(vals)) {
          const hdrParts: string[] = [];
          for (let hr = Math.max(1, start - 3); hr < start; hr++) {
            const hc = sheet.grid.get(`${hr}:${ci}`);
            if (hc && typeof hc.val === "string" && hc.val.trim()) {
              hdrParts.push(hc.val.trim());
            }
          }
          blocks.push({
            file: fileName,
            label,
            sheet: sheet.name,
            col: ci,
            start,
            end: start + vals.length - 1,
            range: `${idxToCol(ci)}${start}:${idxToCol(ci)}${start + vals.length - 1}`,
            header: hdrParts.join(" "),
            vals,
            raws,
          });
        }
      } else {
        ri += 1;
      }
    }
  }
  return blocks;
}

export function analyzeXlsxBundle(
  bundles: Array<{ fileName: string; label: string; bytes: Uint8Array }>
): ForensicFinding[] {
  const findings: ForensicFinding[] = [];
  const allBlocks: BlockInfo[] = [];

  for (const { fileName, label, bytes } of bundles) {
    let sheets: SheetInfo[];
    try {
      sheets = parseXlsxSheets(bytes);
    } catch (err) {
      findings.push({
        severity: "info",
        category: "parse_error",
        file: fileName,
        location: label,
        summary_en: `Could not parse XLSX archive: ${String(err)}`,
        summary_zh: `无法解析 XLSX 文件：${String(err)}`,
        evidence: {},
      });
      continue;
    }

    for (const sheet of sheets) {
      const dataFormulas: Array<{ cell: string; formula: string; value: string | null }> = [];
      const statFormulas: Array<{ cell: string; formula: string; value: string | null }> = [];
      const ieeeHits: string[] = [];

      const entries = Array.from(sheet.grid.values()).sort((a, b) => a.ref.localeCompare(b.ref));
      for (const cell of entries) {
        if (cell.hasFormula) {
          const ftxt = cell.formula ?? "";
          const isShared = cell.shared !== null;
          const entry = {
            cell: cell.ref,
            formula: ftxt ? `=${ftxt}` : `[shared si=${cell.shared?.si ?? "?"}]`,
            value: cell.raw,
          };
          if (SUSPICIOUS_FUNC_RE.test(ftxt)) {
            dataFormulas.push(entry);
          } else if (ftxt && STAT_FORMULA_RE.test(ftxt) && !isShared) {
            statFormulas.push(entry);
          } else {
            dataFormulas.push(entry);
          }
        }

        if (cell.isNum && cell.raw && cell.raw.includes(".") && IEEE_TAIL_RE.test(cell.raw)) {
          const fracLen = cell.raw.split(".")[1]?.length ?? 0;
          const val = Number(cell.raw);
          if (fracLen >= 12 && Number.isFinite(val)) {
            const rounded = Math.round(val * 1e4) / 1e4;
            if (Math.abs(val - rounded) < 1e-11 && Math.abs(val - Math.round(val)) > 1e-6) {
              ieeeHits.push(`${cell.ref}=${cell.raw}`);
            }
          }
        }
      }

      if (dataFormulas.length > 0) {
        const refs = dataFormulas.map((e) => e.cell);
        findings.push({
          severity: "critical",
          category: "live_formula",
          file: fileName,
          location: refs.length > 1 ? `${sheet.name}!${refs[0]}..${refs[refs.length - 1]}` : `${sheet.name}!${refs[0]}`,
          summary_en: `Found ${dataFormulas.length} live arithmetic/dragged formula cell(s) in ${fileName} (${label}) instead of raw measurements.`,
          summary_zh: `在 ${fileName}（${label}）中发现 ${dataFormulas.length} 个残留算术/拖拽生成公式单元格，而非原始测量值。`,
          evidence: {
            count: dataFormulas.length,
            samples: dataFormulas.slice(0, 8).map((e) => `${e.cell}: ${e.formula} (val=${e.value})`),
          },
        });
      }

      if (statFormulas.length > 0) {
        findings.push({
          severity: "info",
          category: "statistical_formula",
          file: fileName,
          location: `${sheet.name}!${statFormulas[0].cell}`,
          summary_en: `Found ${statFormulas.length} leftover statistical formula cell(s) (e.g. TTEST) revealing exact test ranges used.`,
          summary_zh: `发现 ${statFormulas.length} 个残留统计检验公式（如 TTEST），揭示了作者实际使用的检验区间。`,
          evidence: {
            count: statFormulas.length,
            samples: statFormulas.slice(0, 5).map((e) => `${e.cell}: ${e.formula} (val=${e.value})`),
          },
        });
      }

      if (ieeeHits.length >= 4) {
        findings.push({
          severity: "medium",
          category: "ieee754_pasted_formula_tail",
          file: fileName,
          location: `${sheet.name} (${ieeeHits.length} cells)`,
          summary_en: `Detected ${ieeeHits.length} raw-value cells carrying IEEE 754 float tails typical of copy-pasted arithmetic formulas.`,
          summary_zh: `检测到 ${ieeeHits.length} 个包含 IEEE 754 浮点尾数的数值单元格，具有复制粘贴算术公式结果的典型特征。`,
          evidence: { count: ieeeHits.length, samples: ieeeHits.slice(0, 10) },
        });
      }

      const sheetBlocks = extractBlocks(sheet, fileName, label, 3);
      allBlocks.push(...sheetBlocks);

      // Rule 4: Shared fractional fingerprints
      const fracMap = new Map<string, { fps: string[]; blocks: BlockInfo[] }>();
      for (const b of sheetBlocks) {
        if (b.raws.length === 3) {
          const fps = b.raws.map((r) => fracPart(r) ?? "");
          if (fps.filter((fp) => fp.length >= 3).length >= 2) {
            const key = fps.join("|");
            const cur = fracMap.get(key) ?? { fps, blocks: [] };
            cur.blocks.push(b);
            fracMap.set(key, cur);
          }
        }
      }
      for (const { fps, blocks } of fracMap.values()) {
        if (blocks.length >= 3) {
          findings.push({
            severity: "critical",
            category: "shared_fractional_fingerprint",
            file: fileName,
            location: blocks.slice(0, 6).map((b) => b.range).join(", "),
            summary_en: `${blocks.length} independent numeric triplets share the exact same multi-digit fractional endings ${JSON.stringify(fps)}.`,
            summary_zh: `${blocks.length} 组独立实验的三重复数据共享完全相同的多位小数尾数 ${JSON.stringify(fps)}。`,
            evidence: {
              fractional_pattern: fps,
              groups: blocks.slice(0, 8).map((b) => ({ range: b.range, header: b.header, values: b.vals })),
            },
          });
        }
      }
    }
  }

  // Pairwise rules (2, 3, 6)
  const seenDup = new Set<string>();
  const seenOffset = new Set<string>();
  const seenCorr = new Set<string>();

  for (let i = 0; i < allBlocks.length; i++) {
    const b1 = allBlocks[i];
    if (b1.vals.length < 3) continue;
    for (let j = i + 1; j < allBlocks.length; j++) {
      const b2 = allBlocks[j];
      if (b1.file === b2.file && b1.sheet === b2.sheet && b1.range === b2.range) continue;
      if (b1.file === b2.file && b1.sheet === b2.sheet && b1.col === b2.col) continue;
      const n = Math.min(b1.vals.length, b2.vals.length);
      if (n < 3) continue;
      const x = b1.vals.slice(0, n);
      const y = b2.vals.slice(0, n);
      if (isTrivialSeries(x) || isTrivialSeries(y)) continue;

      if (n >= 4 && x.every((v, idx) => Math.abs(v - y[idx]) < 1e-9)) {
        const key = `${b1.file}:${b1.range}|${b2.file}:${b2.range}`;
        if (!seenDup.has(key) && seenDup.size < 25) {
          seenDup.add(key);
          findings.push({
            severity: "critical",
            category: "exact_duplicate_block",
            file: b1.file === b2.file ? b1.file : `${b1.file} ↔ ${b2.file}`,
            location: `${b1.range} vs ${b2.range}`,
            summary_en: `Exact duplicate numeric series (n=${n}) found across ${b1.file}:${b1.range} and ${b2.file}:${b2.range}.`,
            summary_zh: `在 ${b1.file}:${b1.range} 与 ${b2.file}:${b2.range} 之间发现完全相同的数值序列（n=${n}）。`,
            evidence: {
              n,
              series_a: { file: b1.file, range: b1.range, header: b1.header, values: x.slice(0, 8) },
              series_b: { file: b2.file, range: b2.range, header: b2.header, values: y.slice(0, 8) },
            },
          });
        }
        continue;
      }

      const diffs = x.map((v, idx) => Math.round((y[idx] - v) * 1e4) / 1e4);
      const uniqDiffs = new Set(diffs);
      if (n >= 3 && uniqDiffs.size === 1 && diffs[0] !== 0) {
        const spread = Math.max(...x) - Math.min(...x);
        const hasFloat = x.some((v) => Math.abs(v - Math.round(v)) > 1e-6);
        if (spread >= 1.5 && new Set(x).size >= 3 && (n >= 4 || hasFloat || b1.file !== b2.file)) {
          const key = `${b1.file}:${b1.range}|${b2.file}:${b2.range}`;
          if (!seenOffset.has(key) && seenOffset.size < 25) {
            seenOffset.add(key);
            const c = diffs[0];
            findings.push({
              severity: n >= 4 ? "high" : "medium",
              category: "constant_offset_shift",
              file: b1.file === b2.file ? b1.file : `${b1.file} ↔ ${b2.file}`,
              location: `${b1.range} vs ${b2.range}`,
              summary_en: `Series ${b2.file}:${b2.range} equals ${b1.file}:${b1.range} shifted by an exact constant offset (${c > 0 ? `+${c}` : c}) across all ${n} points.`,
              summary_zh: `序列 ${b2.file}:${b2.range} 在全部 ${n} 个数据点上均等于 ${b1.file}:${b1.range} 加上固定常数偏移量（${c > 0 ? `+${c}` : c}）。`,
              evidence: {
                n,
                offset: c,
                series_a: { file: b1.file, range: b1.range, header: b1.header, values: x.slice(0, 8) },
                series_b: { file: b2.file, range: b2.range, header: b2.header, values: y.slice(0, 8) },
              },
            });
          }
          continue;
        }
      }

      if (
        n >= 5 &&
        b1.file === b2.file &&
        b1.sheet === b2.sheet &&
        Math.abs(b1.start - b2.start) <= 1 &&
        !(x.every((v, idx) => idx === 0 || v >= x[idx - 1]) && y.every((v, idx) => idx === 0 || v >= y[idx - 1])) &&
        uniqDiffs.size <= 2
      ) {
        const mx = x.reduce((a, b) => a + b, 0) / n;
        const my = y.reduce((a, b) => a + b, 0) / n;
        const sx = Math.sqrt(x.reduce((a, b) => a + (b - mx) ** 2, 0));
        const sy = Math.sqrt(y.reduce((a, b) => a + (b - my) ** 2, 0));
        if (sx > 0 && sy > 0) {
          const r = x.reduce((acc, v, idx) => acc + (v - mx) * (y[idx] - my), 0) / (sx * sy);
          if (r > 0.96) {
            const key = `${b1.file}:${b1.range}|${b2.file}:${b2.range}`;
            if (!seenCorr.has(key) && seenCorr.size < 20) {
              seenCorr.add(key);
              findings.push({
                severity: "high",
                category: "suspicious_high_correlation",
                file: b1.file,
                location: `${b1.range} vs ${b2.range}`,
                summary_en: `Unrelated non-monotonic series show Pearson r=${r.toFixed(4)} with only ${uniqDiffs.size} distinct difference values ${JSON.stringify(Array.from(uniqDiffs).sort((a, b) => a - b))}.`,
                summary_zh: `两组非单调独立序列的皮尔逊相关系数高达 r=${r.toFixed(4)}，且差值仅出现 ${uniqDiffs.size} 种取值 ${JSON.stringify(Array.from(uniqDiffs).sort((a, b) => a - b))}。`,
                evidence: { n, pearson_r: Number(r.toFixed(4)), diffs: diffs.slice(0, 8), x: x.slice(0, 8), y: y.slice(0, 8) },
              });
            }
          }
        }
      }
    }
  }

  return findings;
}

export function computeForensicScore(findings: ForensicFinding[]): number {
  let total = 0;
  for (const f of findings) {
    total += SEVERITY_WEIGHTS[f.severity] ?? 0;
  }
  return Math.min(100, total);
}

async function fetchWithTimeout(url: string, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function runForensicScanTs(options: {
  doi?: string;
  uploadedFiles?: Array<{ fileName: string; bytes: Uint8Array }>;
  maxFiles?: number;
  skipNetwork?: boolean;
  timeoutMs?: number;
}): Promise<ForensicScanResult> {
  const maxFiles = options.maxFiles ?? 12;
  const timeoutMs = options.timeoutMs ?? 12000;
  let metadata: ForensicScanResult["metadata"] = {};
  let journalStatus: ForensicScanResult["journal_status"] = "unknown";
  let statusNote = "";
  let retractionDoi: string | null = null;
  const bundles: Array<{ fileName: string; label: string; bytes: Uint8Array }> = [];
  const sourceFilesScanned: ForensicScanResult["source_files_scanned"] = [];

  if (options.doi && !options.skipNetwork) {
    try {
      const crResp = await fetchWithTimeout(
        `https://api.crossref.org/works/${encodeURIComponent(options.doi)}`,
        timeoutMs
      );
      if (crResp.ok) {
        const data = (await crResp.json()) as { message?: Record<string, unknown> };
        const msg = data.message ?? {};
        const titleArr = (msg.title as string[] | undefined) ?? [""];
        const title = titleArr[0].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
        const journal = ((msg["container-title"] as string[] | undefined) ?? [""])[0].trim();
        const pubObj = (msg.published ?? msg["published-print"] ?? msg["published-online"]) as
          | { "date-parts"?: number[][] }
          | undefined;
        const dp = pubObj?.["date-parts"]?.[0] ?? [];
        const pubDate = dp.map((p, i) => (i > 0 ? String(p).padStart(2, "0") : String(p))).join("-");
        const rawAuthors = (msg.author as Array<Record<string, unknown>> | undefined) ?? [];
        const authors = rawAuthors.map((a, idx) => {
          const full = `${String(a.given ?? "")} ${String(a.family ?? "")}`.trim() || String(a.name ?? "");
          const affs = ((a.affiliation as Array<{ name?: string }> | undefined) ?? [])
            .map((af) => String(af.name ?? "").trim())
            .filter(Boolean);
          return { name: full, order: idx + 1, sequence: String(a.sequence ?? "additional"), affiliations: affs };
        });
        metadata = {
          doi: options.doi,
          title,
          journal,
          published_date: pubDate,
          article_url: String(msg.URL ?? `https://doi.org/${options.doi}`),
          authors,
          affiliations: Array.from(new Set(authors.flatMap((a) => a.affiliations))),
        };
      }
    } catch (err) {
      metadata = { doi: options.doi, error: String(err) };
    }

    if (options.doi.toLowerCase().startsWith("10.1038/")) {
      try {
        const suffix = options.doi.split("/", 2)[1];
        const nResp = await fetchWithTimeout(`https://www.nature.com/articles/${suffix}`, timeoutMs);
        if (nResp.ok) {
          const html = await nResp.text();
          if (/Retraction Note|This article (?:was|has been) retracted|RETRACTED ARTICLE/i.test(html)) {
            journalStatus = "retracted";
            const m = html.match(/This article (?:was|has been) retracted[^<]{0,280}/i);
            if (m) statusNote = m[0].replace(/\s+/g, " ").trim();
            const cands = html.matchAll(/10\.1038\/s\d{5}-\d{3}-\d{5}-[\da-z]/gi);
            for (const c of cands) {
              if (c[0].toLowerCase() === options.doi.toLowerCase()) continue;
              const idx = c.index ?? 0;
              const win = html.slice(Math.max(0, idx - 180), idx + 180);
              if (/retract/i.test(win)) {
                retractionDoi = c[0];
                break;
              }
            }
          } else if (/Expression of Concern/i.test(html)) {
            journalStatus = "expression_of_concern";
          } else if (/Editor['’]s Note/i.test(html)) {
            journalStatus = "editors_note";
            const em = html.match(/Editor['’]s Note:[\s\S]*?<\/(?:p|div|section)>/i);
            if (em) statusNote = em[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
          } else if (/Author Correction|Corrigendum/i.test(html)) {
            journalStatus = "corrected";
          } else {
            journalStatus = "published";
          }

          if (!metadata.affiliations || metadata.affiliations.length === 0) {
            const affs: string[] = [];
            for (const m of html.matchAll(/<meta\s+name="citation_author_institution"\s+content="([^"]+)"/gi)) {
              const val = m[1].replace(/\s+/g, " ").trim();
              if (val && !affs.includes(val)) affs.push(val);
            }
            metadata.affiliations = affs;
          }

          const seen = new Set<string>();
          const links: Array<{ file: string; label: string; url: string }> = [];
          for (const m of html.matchAll(/<a[^>]+href="(https:\/\/static-content\.springer\.com\/esm\/[^"]+\.xlsx)"[^>]*>([\s\S]*?)<\/a>/gi)) {
            const url = m[1];
            if (seen.has(url)) continue;
            seen.add(url);
            const fm = url.match(/(MOESM\d+_ESM\.xlsx)/i);
            const file = fm ? fm[1] : url.split("/").pop() ?? "source.xlsx";
            const label = m[2].replace(/<[^>]+>/g, " ").replace(/\(download XLSX\s*\)/i, "").replace(/\s+/g, " ").trim() || file;
            links.push({ file, label, url });
          }

          for (const link of links.slice(0, maxFiles)) {
            try {
              const xResp = await fetchWithTimeout(link.url, timeoutMs);
              if (!xResp.ok) throw new Error(`HTTP ${xResp.status}`);
              const buf = new Uint8Array(await xResp.arrayBuffer());
              bundles.push({ fileName: link.file, label: link.label, bytes: buf });
              sourceFilesScanned.push({ file: link.file, label: link.label, url: link.url });
            } catch (err) {
              sourceFilesScanned.push({ file: link.file, label: link.label, error: String(err) });
            }
          }
        }
      } catch (err) {
        statusNote = `Nature page fetch failed: ${String(err)}`;
      }
    }
  }

  if (options.uploadedFiles) {
    for (const f of options.uploadedFiles) {
      bundles.push({ fileName: f.fileName, label: f.fileName, bytes: f.bytes });
      sourceFilesScanned.push({ file: f.fileName, label: f.fileName });
    }
  }

  const findings = analyzeXlsxBundle(bundles);
  return {
    doi: options.doi ?? null,
    metadata,
    journal_status: journalStatus,
    status_note: statusNote,
    retraction_doi: retractionDoi,
    source_files_scanned: sourceFilesScanned,
    findings,
    forensic_score: computeForensicScore(findings),
  };
}
