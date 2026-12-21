export type Severity = "critical" | "high" | "medium" | "info";
export type ModelVerdict = "confirmed_issues" | "needs_review" | "no_issues_found" | "error";
export type AuditMode = "live_api" | "seeded_baseline" | "unconfigured" | "center_verified";

export interface ForensicFinding {
  severity: Severity;
  category: string;
  file: string;
  location: string;
  summary_en: string;
  summary_zh: string;
  evidence: Record<string, unknown>;
}

export interface ForensicScanResult {
  doi: string | null;
  metadata: {
    doi?: string;
    title?: string;
    journal?: string;
    published_date?: string;
    article_url?: string;
    authors?: Array<{ name: string; order: number; sequence: string; affiliations: string[] }>;
    affiliations?: string[];
    error?: string;
  };
  journal_status: "retracted" | "editors_note" | "expression_of_concern" | "corrected" | "published" | "unknown";
  status_note: string;
  retraction_doi: string | null;
  source_files_scanned: Array<{ file: string; label: string; url?: string; path?: string; error?: string }>;
  findings: ForensicFinding[];
  forensic_score: number;
}

export interface ModelAuditResult {
  model_slot: "gpt_astra_high" | "gemini_neon_high";
  model_id: string;
  reasoning_effort: string;
  audit_mode: AuditMode;
  verdict: ModelVerdict;
  confidence: number;
  severity_score: number;
  reasoning_en: string;
  reasoning_zh: string;
  key_findings: string[];
  raw_response: Record<string, unknown>;
}

export interface AuditPromptPacket {
  doi: string;
  title: string;
  journal: string;
  journal_status: string;
  status_note: string;
  forensic_score: number;
  source_files_count: number;
  findings: ForensicFinding[];
  submitter_notes?: string;
}

export const SYSTEM_AUDIT_PROMPT = `You are an independent scientific data-integrity auditor participating in a dual-model verification desk.
Examine the deterministic Source Data forensic evidence packet objectively.
Distinguish accidental rounding/formatting artifacts from strong signatures of fabrication or manipulation (live arithmetic formulas in raw measurements, exact duplicate blocks across unrelated experiments, constant-offset shifted series, shared multi-digit fractional fingerprints).
You MUST respond with valid JSON matching this exact schema:
{
  "verdict": "confirmed_issues" | "needs_review" | "no_issues_found",
  "confidence": 0.0 to 1.0,
  "severity_score": 0 to 100,
  "reasoning_en": "Concise independent technical assessment in English (2-4 sentences).",
  "reasoning_zh": "简洁的独立技术评估中文说明（2-4句）。",
  "key_findings": ["Short bullet 1", "Short bullet 2", "Short bullet 3"]
}`;

export function buildUserPrompt(packet: AuditPromptPacket): string {
  const trimmedFindings = packet.findings.slice(0, 30);
  return JSON.stringify(
    {
      task: "Independently audit this paper's Source Data forensic packet and journal status.",
      paper: {
        doi: packet.doi,
        title: packet.title,
        journal: packet.journal,
        journal_status: packet.journal_status,
        status_note: packet.status_note,
        source_files_scanned: packet.source_files_count,
        deterministic_forensic_score: packet.forensic_score,
        submitter_notes: packet.submitter_notes ?? "",
      },
      findings_count: packet.findings.length,
      findings: trimmedFindings,
    },
    null,
    2
  );
}

export function safeParseAuditJson(text: string): {
  verdict: ModelVerdict;
  confidence: number;
  severity_score: number;
  reasoning_en: string;
  reasoning_zh: string;
  key_findings: string[];
} {
  const cleaned = text.trim().replace(/^```json\s*/i, "").replace(/```$/, "").trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  const rawVerdict = String(parsed.verdict ?? "needs_review");
  const verdict: ModelVerdict =
    rawVerdict === "confirmed_issues" || rawVerdict === "needs_review" || rawVerdict === "no_issues_found"
      ? rawVerdict
      : "needs_review";
  return {
    verdict,
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.5))),
    severity_score: Math.max(0, Math.min(100, Math.round(Number(parsed.severity_score ?? 50)))),
    reasoning_en: String(parsed.reasoning_en ?? "No English summary returned."),
    reasoning_zh: String(parsed.reasoning_zh ?? "未返回中文摘要。"),
    key_findings: Array.isArray(parsed.key_findings) ? parsed.key_findings.map(String).slice(0, 6) : [],
  };
}
