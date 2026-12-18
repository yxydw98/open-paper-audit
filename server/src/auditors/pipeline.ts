import { metric } from "@vercel/functions";
import type { AppConfig } from "../config.js";
import { slugify, type DbClient } from "../db.js";
import { runForensicScanTs } from "./forensicScanner.js";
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

export async function persistModelAudit(db: DbClient, paperId: number, audit: ModelAuditResult): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db.run(
    `INSERT INTO model_audits (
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
      created_at = excluded.created_at`,
    [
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
      now,
    ]
  );
}

export async function executeAuditPipeline(
  db: DbClient,
  cfg: AppConfig,
  paperId: number,
  options: { uploadedFiles?: Array<{ fileName: string; bytes: Uint8Array }>; skipNetwork?: boolean; submitterNotes?: string } = {}
): Promise<void> {
  const startedAt = performance.now();
  const paper = await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [paperId]);
  if (!paper) return;

  const now = Math.floor(Date.now() / 1000);
  await db.run("UPDATE papers SET audit_status = 'scanning', updated_at = ? WHERE id = ?", [now, paperId]);

  let scan: ForensicScanResult;
  try {
    scan = await runForensicScanTs({
      doi: String(paper.doi),
      uploadedFiles: options.uploadedFiles,
      maxFiles: 12,
      timeoutMs: 12000,
      skipNetwork: options.skipNetwork,
    });
  } catch (err) {
    console.error(`Forensic scan error for paper ${paperId}:`, err);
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

  if (scan.metadata.title && (!paper.title || String(paper.title) === String(paper.doi))) {
    await db.run("UPDATE papers SET title = ?, journal = ?, published_date = ?, article_url = ? WHERE id = ?", [
      scan.metadata.title,
      scan.metadata.journal || String(paper.journal),
      scan.metadata.published_date ?? (paper.published_date ? String(paper.published_date) : null),
      scan.metadata.article_url ?? (paper.article_url ? String(paper.article_url) : null),
      paperId,
    ]);
  }
  if (scan.journal_status && scan.journal_status !== "unknown") {
    await db.run(
      "UPDATE papers SET journal_status = ?, status_note = ?, retraction_doi = COALESCE(?, retraction_doi) WHERE id = ?",
      [scan.journal_status, scan.status_note || null, scan.retraction_doi, paperId]
    );
  }

  const authorCntRow = await db.queryOne<{ c: number | string }>("SELECT COUNT(*) AS c FROM paper_authors WHERE paper_id = ?", [paperId]);
  if (Number(authorCntRow?.c ?? 0) === 0 && Array.isArray(scan.metadata.authors) && scan.metadata.authors.length > 0) {
    const authors = scan.metadata.authors;
    const pick = [authors[0], ...(authors.length > 1 ? [authors[authors.length - 1]] : [])];
    for (let idx = 0; idx < pick.length; idx++) {
      const a = pick[idx];
      const slug = slugify(a.name);
      await db.run(
        "INSERT INTO authors (slug, name_en, name_zh) VALUES (?, ?, ?) ON CONFLICT(slug) DO NOTHING",
        [slug, a.name, a.name]
      );
      const aRow = await db.queryOne<{ id: number }>("SELECT id FROM authors WHERE slug = ?", [slug]);
      if (aRow) {
        const role = idx === 0 ? "first" : "corresponding";
        await db.run(
          "INSERT INTO paper_authors (paper_id, author_id, author_role, author_order) VALUES (?, ?, ?, ?) ON CONFLICT(paper_id, author_id) DO NOTHING",
          [paperId, Number(aRow.id), role, a.order]
        );
      }
    }
  }

  const orgCntRow = await db.queryOne<{ c: number | string }>("SELECT COUNT(*) AS c FROM paper_organizations WHERE paper_id = ?", [paperId]);
  if (Number(orgCntRow?.c ?? 0) === 0 && Array.isArray(scan.metadata.affiliations) && scan.metadata.affiliations.length > 0) {
    const topOrg = scan.metadata.affiliations[0];
    const slug = slugify(topOrg);
    await db.run(
      "INSERT INTO organizations (slug, name_en, name_zh, country) VALUES (?, ?, ?, 'INTL') ON CONFLICT(slug) DO NOTHING",
      [slug, topOrg, topOrg]
    );
    const oRow = await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [slug]);
    if (oRow) {
      await db.run(
        "INSERT INTO paper_organizations (paper_id, organization_id, is_primary) VALUES (?, ?, 1) ON CONFLICT(paper_id, organization_id) DO NOTHING",
        [paperId, Number(oRow.id)]
      );
    }
  }

  // Only replace findings if the live scan returned findings or if paper had none yet
  const existingFindings = await db.queryOne<{ c: number | string }>("SELECT COUNT(*) AS c FROM forensic_findings WHERE paper_id = ?", [paperId]);
  if (scan.findings.length > 0 || Number(existingFindings?.c ?? 0) === 0) {
    await db.run("DELETE FROM forensic_findings WHERE paper_id = ?", [paperId]);
    for (const f of scan.findings) {
      await db.run(
        `INSERT INTO forensic_findings (paper_id, severity, category, file_name, location, summary_en, summary_zh, evidence_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [paperId, f.severity, f.category, f.file, f.location ?? "", f.summary_en, f.summary_zh, JSON.stringify(f.evidence ?? {}), now]
      );
    }
  }

  const latestPaper = (await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [paperId]))!;
  const packet: AuditPromptPacket = {
    doi: String(latestPaper.doi),
    title: String(latestPaper.title),
    journal: String(latestPaper.journal),
    journal_status: String(latestPaper.journal_status),
    status_note: String(latestPaper.status_note ?? ""),
    forensic_score: Math.max(scan.forensic_score, Number(latestPaper.forensic_score ?? 0)),
    source_files_count: scan.source_files_scanned.length || Number(latestPaper.source_files_count ?? 0),
    findings: scan.findings,
    submitter_notes: options.submitterNotes,
  };

  const gptStart = performance.now();
  const gemStart = performance.now();
  const [gptRes, geminiRes] = await Promise.allSettled([
    runGptAstraAudit(cfg, packet).finally(() => metric("audit.model_duration_ms", performance.now() - gptStart, { model: "gpt_astra_high" })),
    runGeminiNeonAudit(cfg, packet).finally(() => metric("audit.model_duration_ms", performance.now() - gemStart, { model: "gemini_neon_high" })),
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
          severity_score: packet.forensic_score,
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
          severity_score: packet.forensic_score,
          reasoning_en: String(geminiRes.reason),
          reasoning_zh: String(geminiRes.reason),
          key_findings: [],
          raw_response: { error: String(geminiRes.reason) },
        };

  metric("audit.model_call", 1, { model: "gpt_astra_high", outcome: gptAudit.verdict });
  metric("audit.model_call", 1, { model: "gemini_neon_high", outcome: geminiAudit.verdict });

  await persistModelAudit(db, paperId, gptAudit);
  await persistModelAudit(db, paperId, geminiAudit);

  const effectiveScore = Math.max(scan.forensic_score, Number(latestPaper.forensic_score ?? 0));
  const { audit_status, consensus_severity } = computeConsensus(gptAudit, geminiAudit, effectiveScore);
  await db.run(
    `UPDATE papers SET
      audit_status = ?,
      forensic_score = ?,
      consensus_severity = ?,
      source_files_count = ?,
      updated_at = ?
    WHERE id = ?`,
    [
      audit_status,
      effectiveScore,
      consensus_severity,
      scan.source_files_scanned.length || Number(latestPaper.source_files_count ?? 0),
      Math.floor(Date.now() / 1000),
      paperId,
    ]
  );

  metric("audit.completed", 1, { outcome: audit_status });
  metric("audit.duration_ms", performance.now() - startedAt, { outcome: audit_status });
}
