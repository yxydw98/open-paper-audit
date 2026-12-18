import fs from "node:fs";
import { loadConfig } from "./config.js";
import { initSchema, openDatabase, type DbClient } from "./db.js";

export interface SeedFile {
  source_credit: string;
  source_url: string;
  organizations: Array<{
    slug: string;
    name_en: string;
    name_zh: string;
    country: string;
    org_type: string;
  }>;
  authors: Array<{
    slug: string;
    name_en: string;
    name_zh: string;
    primary_org_slug: string;
    orcid?: string;
  }>;
  papers: Array<{
    doi: string;
    title: string;
    journal: string;
    published_date: string;
    article_url: string;
    retraction_doi?: string | null;
    journal_status: string;
    status_note?: string;
    audit_status: string;
    forensic_score: number;
    consensus_severity: number;
    source_channel: string;
    source_url: string;
    source_credit: string;
    source_files_count: number;
    summary_en: string;
    summary_zh: string;
    org_slugs: Array<{ slug: string; is_primary: boolean }>;
    author_links: Array<{ slug: string; role: string; order: number }>;
    findings: Array<{
      severity: string;
      category: string;
      file_name: string;
      location: string;
      summary_en: string;
      summary_zh: string;
      evidence: Record<string, unknown>;
    }>;
    model_audits: Array<{
      model_slot: "gpt_astra_high" | "gemini_neon_high";
      model_id: string;
      reasoning_effort: string;
      audit_mode: "seeded_baseline" | "live_api" | "unconfigured";
      verdict: string;
      confidence: number;
      severity_score: number;
      reasoning_en: string;
      reasoning_zh: string;
      key_findings: string[];
    }>;
  }>;
}

export async function seedDatabase(db: DbClient, seedPath: string): Promise<{ papersSeeded: number; migratedCards: number }> {
  if (!fs.existsSync(seedPath)) {
    return { papersSeeded: 0, migratedCards: 0 };
  }
  const raw = JSON.parse(fs.readFileSync(seedPath, "utf-8")) as SeedFile;
  const now = Math.floor(Date.now() / 1000);

  for (const o of raw.organizations) {
    await db.run(
      `INSERT INTO organizations (slug, name_en, name_zh, country, org_type)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         name_en = excluded.name_en,
         name_zh = excluded.name_zh,
         country = excluded.country,
         org_type = excluded.org_type`,
      [o.slug, o.name_en, o.name_zh, o.country, o.org_type]
    );
  }

  for (const a of raw.authors) {
    const orgRow = await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [a.primary_org_slug]);
    await db.run(
      `INSERT INTO authors (slug, name_en, name_zh, primary_org_id, orcid)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         name_en = excluded.name_en,
         name_zh = excluded.name_zh,
         primary_org_id = COALESCE(excluded.primary_org_id, authors.primary_org_id)`,
      [a.slug, a.name_en, a.name_zh, orgRow ? Number(orgRow.id) : null, a.orcid ?? null]
    );
  }

  let papersSeeded = 0;
  let migratedCards = 0;

  for (const p of raw.papers) {
    const existing = await db.queryOne<{ id: number; audit_status: string }>(
      "SELECT id, audit_status FROM papers WHERE doi = ?",
      [p.doi]
    );
    let paperId: number;
    if (existing) {
      paperId = Number(existing.id);
      await db.run(
        `UPDATE papers SET
          title = ?, journal = ?, published_date = ?, article_url = ?,
          retraction_doi = ?, journal_status = ?, status_note = ?,
          source_channel = ?, source_url = ?, source_credit = ?,
          summary_en = ?, summary_zh = ?, updated_at = ?
         WHERE id = ?`,
        [
          p.title, p.journal, p.published_date, p.article_url,
          p.retraction_doi ?? null, p.journal_status, p.status_note ?? null,
          p.source_channel, p.source_url, p.source_credit,
          p.summary_en, p.summary_zh, now, paperId,
        ]
      );

      // Strictly migrate any legacy `seeded_baseline` model cards to `unconfigured` (`pending_llm`).
      // Never overwrite `live_api` records.
      const legacyCnt = await db.queryOne<{ c: number | string }>(
        "SELECT COUNT(*) AS c FROM model_audits WHERE paper_id = ? AND audit_mode = 'seeded_baseline'",
        [paperId]
      );
      if (Number(legacyCnt?.c ?? 0) > 0) {
        for (const m of p.model_audits) {
          await db.run(
            `UPDATE model_audits SET
              model_id = ?, reasoning_effort = ?, audit_mode = ?, verdict = ?,
              confidence = ?, severity_score = ?, reasoning_en = ?, reasoning_zh = ?,
              key_findings_json = ?, raw_response_json = ?, created_at = ?
             WHERE paper_id = ? AND model_slot = ? AND audit_mode = 'seeded_baseline'`,
            [
              m.model_id, m.reasoning_effort, m.audit_mode, m.verdict,
              m.confidence, m.severity_score, m.reasoning_en, m.reasoning_zh,
              JSON.stringify(m.key_findings), JSON.stringify({ provenance: m.audit_mode }), now,
              paperId, m.model_slot,
            ]
          );
          migratedCards++;
        }
        await db.run(
          "UPDATE papers SET audit_status = 'pending_llm', consensus_severity = forensic_score, updated_at = ? WHERE id = ?",
          [now, paperId]
        );
      }
    } else {
      paperId = await db.insertReturningId(
        `INSERT INTO papers (
          doi, title, journal, published_date, article_url, retraction_doi,
          journal_status, status_note, audit_status, forensic_score, consensus_severity,
          source_channel, source_url, source_credit, source_files_count,
          summary_en, summary_zh, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.doi, p.title, p.journal, p.published_date, p.article_url, p.retraction_doi ?? null,
          p.journal_status, p.status_note ?? null, p.audit_status, p.forensic_score, p.consensus_severity,
          p.source_channel, p.source_url, p.source_credit, p.source_files_count,
          p.summary_en, p.summary_zh, now, now,
        ]
      );
      papersSeeded++;

      for (const f of p.findings) {
        await db.run(
          `INSERT INTO forensic_findings (paper_id, severity, category, file_name, location, summary_en, summary_zh, evidence_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [paperId, f.severity, f.category, f.file_name, f.location, f.summary_en, f.summary_zh, JSON.stringify(f.evidence ?? {}), now]
        );
      }

      for (const m of p.model_audits) {
        await db.run(
          `INSERT INTO model_audits (
            paper_id, model_slot, model_id, reasoning_effort, audit_mode,
            verdict, confidence, severity_score, reasoning_en, reasoning_zh,
            key_findings_json, raw_response_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(paper_id, model_slot) DO NOTHING`,
          [
            paperId, m.model_slot, m.model_id, m.reasoning_effort, m.audit_mode,
            m.verdict, m.confidence, m.severity_score, m.reasoning_en, m.reasoning_zh,
            JSON.stringify(m.key_findings), JSON.stringify({ provenance: m.audit_mode }), now,
          ]
        );
      }
    }

    for (const ol of p.org_slugs) {
      const oRow = await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [ol.slug]);
      if (oRow) {
        await db.run(
          "INSERT INTO paper_organizations (paper_id, organization_id, is_primary) VALUES (?, ?, ?) ON CONFLICT(paper_id, organization_id) DO NOTHING",
          [paperId, Number(oRow.id), ol.is_primary ? 1 : 0]
        );
      }
    }
    for (const al of p.author_links) {
      const aRow = await db.queryOne<{ id: number }>("SELECT id FROM authors WHERE slug = ?", [al.slug]);
      if (aRow) {
        await db.run(
          "INSERT INTO paper_authors (paper_id, author_id, author_role, author_order) VALUES (?, ?, ?, ?) ON CONFLICT(paper_id, author_id) DO NOTHING",
          [paperId, Number(aRow.id), al.role, al.order]
        );
      }
    }
  }
  return { papersSeeded, migratedCards };
}

// Direct invocation: `npm --prefix server exec -- node --import tsx src/seed.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = loadConfig();
  const db = await openDatabase({ databaseUrl: cfg.databaseUrl, dbPath: cfg.dbPath });
  await initSchema(db);
  const res = await seedDatabase(db, cfg.seedPath);
  console.log(`Seeded ${res.papersSeeded} new paper(s), migrated ${res.migratedCards} legacy card(s) (driver=${db.driver})`);
  await db.close();
}
