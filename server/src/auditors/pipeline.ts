import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "../config.js";
import { slugify } from "../db.js";
import { runForensicScanner } from "./forensicRunner.js";
import { runGeminiNeonAudit } from "./geminiNeon.js";
import { runGptAstraAudit } from "./gptAstra.js";
import type { AuditPromptPacket, ForensicScanResult, ModelAuditResult } from "./types.js";

export function computeConsensus(
  gpt: ModelAuditResult,
  gemini: ModelAuditResult,
  forensicScore: number
): { audit_status: string; consensus_severity: number } {
  if (gpt.audit_mode === "unconfigured" && gemini.audit_mode === "unconfigured") {
    return { audit_status: "pending_llm", consensus_severity: forensicScore };
  }
  if (gpt.verdict === "error" || gemini.verdict === "error") {
    return { audit_status: "pending_llm", consensus_severity: forensicScore };
  }
  if (gpt.verdict === "confirmed_issues" && gemini.verdict === "confirmed_issues") {
    return {
      audit_status: "dual_confirmed",
      consensus_severity: Math.round((gpt.severity_score + gemini.severity_score) / 2),
    };
  }
  if (gpt.verdict === "no_issues_found" && gemini.verdict === "no_issues_found") {
    return {
      audit_status: "no_issues_found",
      consensus_severity: Math.round((gpt.severity_score + gemini.severity_score) / 2),
    };
  }
  if (gpt.audit_mode === "unconfigured" || gemini.audit_mode === "unconfigured") {
    return {
      audit_status: "pending_llm",
      consensus_severity: Math.round(((gpt.severity_score || forensicScore) + (gemini.severity_score || forensicScore)) / 2),
    };
  }
  return {
    audit_status: "disputed",
    consensus_severity: Math.round((gpt.severity_score + gemini.severity_score) / 2),
  };
}

export function persistModelAudit(db: DatabaseSync, paperId: number, audit: ModelAuditResult): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    INSERT INTO model_audits (
      paper_id, model_slot, model_id, reasoning_effort, audit_mode,
      verdict, confidence, severity_score, reasoning_en, reasoning_zh,
      key_findings_json, raw_response_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(paper_id, model_slot) DO UPDATE SET
      model_id = excluded.model_id,
      reasoning_effort = excluded.reasoning_effort,
      audit_mode = excluded.audit_mode,
      verdict = excluded.verdict,
      confidence = excluded.confidence,
      severity_score = excluded.severity_score,
      reasoning_en = excluded.reasoning_en,
      reasoning_zh = excluded.reasoning_zh,
      key_findings_json = excluded.key_findings_json,
      raw_response_json = excluded.raw_response_json,
      created_at = excluded.created_at
  `).run(
    paperId,
    audit.model_slot,
    audit.model_id,
    audit.reasoning_effort,
    audit.audit_mode,
    audit.verdict,
    audit.confidence,
    audit.severity_score,
    audit.reasoning_en,
    audit.reasoning_zh,
    JSON.stringify(audit.key_findings),
    JSON.stringify(audit.raw_response),
    now
  );
}

export async function executeAuditPipeline(
  db: DatabaseSync,
  cfg: AppConfig,
  paperId: number,
  options: { xlsxPaths?: string[]; skipNetwork?: boolean; submitterNotes?: string } = {}
): Promise<void> {
  const paper = db.prepare("SELECT * FROM papers WHERE id = ?").get(paperId) as Record<string, unknown> | undefined;
  if (!paper) return;
  const now = Math.floor(Date.now() / 1000);
  db.prepare("UPDATE papers SET audit_status = 'scanning', updated_at = ? WHERE id = ?").run(now, paperId);

  let scan: ForensicScanResult;
  try {
    scan = await runForensicScanner(cfg.auditorScriptPath, {
      doi: String(paper.doi),
      xlsxPaths: options.xlsxPaths,
      maxFiles: 14,
      timeoutSec: 15,
      skipNetwork: options.skipNetwork,
    });
  } catch (err) {
    scan = {
      doi: String(paper.doi),
      metadata: { title: String(paper.title), journal: String(paper.journal), error: String(err) },
      journal_status: (String(paper.journal_status) as ForensicScanResult["journal_status"]) || "unknown",
      status_note: String(err),
      retraction_doi: null,
      source_files_scanned: [],
      findings: [],
      forensic_score: 0,
    };
  }

  // Update metadata if enriched
  if (scan.metadata.title && (!paper.title || String(paper.title) === String(paper.doi))) {
    db.prepare("UPDATE papers SET title = ?, journal = ?, published_date = ?, article_url = ? WHERE id = ?").run(
      scan.metadata.title,
      scan.metadata.journal || String(paper.journal),
      scan.metadata.published_date ?? (paper.published_date ? String(paper.published_date) : null),
      scan.metadata.article_url ?? (paper.article_url ? String(paper.article_url) : null),
      paperId
    );
  }
  if (scan.journal_status && scan.journal_status !== "unknown") {
    db.prepare("UPDATE papers SET journal_status = ?, status_note = ?, retraction_doi = COALESCE(?, retraction_doi) WHERE id = ?").run(
      scan.journal_status,
      scan.status_note || null,
      scan.retraction_doi,
      paperId
    );
  }

  // Enrich authors/orgs if paper has none linked yet
  const existingAuthorCnt = (db.prepare("SELECT COUNT(*) AS c FROM paper_authors WHERE paper_id = ?").get(paperId) as { c: number }).c;
  if (existingAuthorCnt === 0 && Array.isArray(scan.metadata.authors) && scan.metadata.authors.length > 0) {
    const authors = scan.metadata.authors;
    const pick = [authors[0], ...(authors.length > 1 ? [authors[authors.length - 1]] : [])];
    pick.forEach((a, idx) => {
      const slug = slugify(a.name);
      db.prepare("INSERT OR IGNORE INTO authors (slug, name_en, name_zh) VALUES (?, ?, ?)").run(slug, a.name, a.name);
      const aRow = db.prepare("SELECT id FROM authors WHERE slug = ?").get(slug) as { id: number };
      const role = idx === 0 ? "first" : "corresponding";
      db.prepare("INSERT OR IGNORE INTO paper_authors (paper_id, author_id, author_role, author_order) VALUES (?, ?, ?, ?)").run(
        paperId, aRow.id, role, a.order
      );
    });
  }
  const existingOrgCnt = (db.prepare("SELECT COUNT(*) AS c FROM paper_organizations WHERE paper_id = ?").get(paperId) as { c: number }).c;
  if (existingOrgCnt === 0 && Array.isArray(scan.metadata.affiliations) && scan.metadata.affiliations.length > 0) {
    const topOrg = scan.metadata.affiliations[0];
    const slug = slugify(topOrg);
    db.prepare("INSERT OR IGNORE INTO organizations (slug, name_en, name_zh, country) VALUES (?, ?, ?, 'INTL')").run(slug, topOrg, topOrg);
    const oRow = db.prepare("SELECT id FROM organizations WHERE slug = ?").get(slug) as { id: number };
    db.prepare("INSERT OR IGNORE INTO paper_organizations (paper_id, organization_id, is_primary) VALUES (?, ?, 1)").run(paperId, oRow.id);
  }

  // Persist deterministic forensic findings
  db.prepare("DELETE FROM forensic_findings WHERE paper_id = ?").run(paperId);
  const insertFinding = db.prepare(`
    INSERT INTO forensic_findings (paper_id, severity, category, file_name, location, summary_en, summary_zh, evidence_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const f of scan.findings) {
    insertFinding.run(
      paperId,
      f.severity,
      f.category,
      f.file,
      f.location ?? "",
      f.summary_en,
      f.summary_zh,
      JSON.stringify(f.evidence ?? {}),
      now
    );
  }

  const latestPaper = db.prepare("SELECT * FROM papers WHERE id = ?").get(paperId) as Record<string, unknown>;
  const packet: AuditPromptPacket = {
    doi: String(latestPaper.doi),
    title: String(latestPaper.title),
    journal: String(latestPaper.journal),
    journal_status: String(latestPaper.journal_status),
    status_note: String(latestPaper.status_note ?? ""),
    forensic_score: scan.forensic_score,
    source_files_count: scan.source_files_scanned.length,
    findings: scan.findings,
    submitter_notes: options.submitterNotes,
  };

  // Stage 2: Parallel independent dual-model verification
  const [gptRes, geminiRes] = await Promise.allSettled([
    runGptAstraAudit(cfg, packet),
    runGeminiNeonAudit(cfg, packet),
  ]);

  const gptAudit: ModelAuditResult =
    gptRes.status === "fulfilled"
      ? gptRes.value
      : {
          model_slot: "gpt_astra_high",
          model_id: cfg.gptAstraModel,
          reasoning_effort: cfg.gptAstraReasoningEffort,
          audit_mode: "live_api",
          verdict: "error",
          confidence: 0,
          severity_score: scan.forensic_score,
          reasoning_en: String(gptRes.reason),
          reasoning_zh: String(gptRes.reason),
          key_findings: [],
          raw_response: { error: String(gptRes.reason) },
        };

  const geminiAudit: ModelAuditResult =
    geminiRes.status === "fulfilled"
      ? geminiRes.value
      : {
          model_slot: "gemini_neon_high",
          model_id: cfg.geminiNeonModel,
          reasoning_effort: cfg.geminiNeonThinkingLevel,
          audit_mode: "live_api",
          verdict: "error",
          confidence: 0,
          severity_score: scan.forensic_score,
          reasoning_en: String(geminiRes.reason),
          reasoning_zh: String(geminiRes.reason),
          key_findings: [],
          raw_response: { error: String(geminiRes.reason) },
        };

  persistModelAudit(db, paperId, gptAudit);
  persistModelAudit(db, paperId, geminiAudit);

  const { audit_status, consensus_severity } = computeConsensus(gptAudit, geminiAudit, scan.forensic_score);
  db.prepare(`
    UPDATE papers SET
      audit_status = ?,
      forensic_score = ?,
      consensus_severity = ?,
      source_files_count = ?,
      updated_at = ?
    WHERE id = ?
  `).run(audit_status, scan.forensic_score, consensus_severity, scan.source_files_scanned.length, Math.floor(Date.now() / 1000), paperId);
}
