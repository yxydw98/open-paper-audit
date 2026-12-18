import type { DatabaseSync } from "node:sqlite";

export interface OrgRankingRow {
  id: number;
  slug: string;
  name_en: string;
  name_zh: string;
  country: string;
  org_type: string;
  total_papers: number;
  dual_confirmed_count: number;
  retracted_count: number;
  editors_note_count: number;
  avg_severity: number;
  weighted_score: number;
  author_count: number;
}

export interface AuthorRankingRow {
  id: number;
  slug: string;
  name_en: string;
  name_zh: string;
  primary_org_slug: string | null;
  primary_org_en: string | null;
  primary_org_zh: string | null;
  total_papers: number;
  corresponding_papers: number;
  dual_confirmed_count: number;
  retracted_count: number;
  editors_note_count: number;
  avg_severity: number;
  weighted_score: number;
}

export function computeWeightedScore(
  retractedCount: number,
  editorsNoteCount: number,
  dualConfirmedCount: number,
  avgSeverity: number
): number {
  return Math.round(
    (retractedCount * 30 + editorsNoteCount * 20 + dualConfirmedCount * 15 + avgSeverity * 0.5) * 10
  ) / 10;
}

export function getOrgRankings(db: DatabaseSync, sortBy = "weighted_score"): OrgRankingRow[] {
  const rows = db.prepare(`
    SELECT
      o.id, o.slug, o.name_en, o.name_zh, o.country, o.org_type,
      COUNT(DISTINCT p.id) AS total_papers,
      COUNT(DISTINCT CASE WHEN p.audit_status = 'dual_confirmed' THEN p.id END) AS dual_confirmed_count,
      COUNT(DISTINCT CASE WHEN p.journal_status = 'retracted' THEN p.id END) AS retracted_count,
      COUNT(DISTINCT CASE WHEN p.journal_status IN ('editors_note', 'expression_of_concern') THEN p.id END) AS editors_note_count,
      COALESCE(AVG(p.consensus_severity), 0) AS avg_severity,
      COUNT(DISTINCT pa.author_id) AS author_count
    FROM organizations o
    LEFT JOIN paper_organizations po ON po.organization_id = o.id
    LEFT JOIN papers p ON p.id = po.paper_id
    LEFT JOIN paper_authors pa ON pa.paper_id = p.id AND pa.author_id IN (SELECT id FROM authors WHERE primary_org_id = o.id)
    GROUP BY o.id
    HAVING total_papers > 0
  `).all() as unknown as Array<Omit<OrgRankingRow, "weighted_score">>;

  const scored: OrgRankingRow[] = rows.map((r) => {
    const avgSev = Math.round(Number(r.avg_severity) * 10) / 10;
    return {
      ...r,
      total_papers: Number(r.total_papers),
      dual_confirmed_count: Number(r.dual_confirmed_count),
      retracted_count: Number(r.retracted_count),
      editors_note_count: Number(r.editors_note_count),
      author_count: Number(r.author_count),
      avg_severity: avgSev,
      weighted_score: computeWeightedScore(
        Number(r.retracted_count),
        Number(r.editors_note_count),
        Number(r.dual_confirmed_count),
        avgSev
      ),
    };
  });

  const validSorts = new Set(["weighted_score", "dual_confirmed_count", "retracted_count", "avg_severity", "total_papers"]);
  const key = (validSorts.has(sortBy) ? sortBy : "weighted_score") as keyof OrgRankingRow;
  scored.sort((a, b) => Number(b[key]) - Number(a[key]) || b.total_papers - a.total_papers);
  return scored;
}

export function getAuthorRankings(
  db: DatabaseSync,
  options: { sortBy?: string; correspondingOnly?: boolean } = {}
): AuthorRankingRow[] {
  const roleClause = options.correspondingOnly
    ? "AND pa.author_role IN ('corresponding', 'co_corresponding')"
    : "";
  const rows = db.prepare(`
    SELECT
      a.id, a.slug, a.name_en, a.name_zh,
      o.slug AS primary_org_slug,
      o.name_en AS primary_org_en,
      o.name_zh AS primary_org_zh,
      COUNT(DISTINCT p.id) AS total_papers,
      COUNT(DISTINCT CASE WHEN pa.author_role IN ('corresponding', 'co_corresponding') THEN p.id END) AS corresponding_papers,
      COUNT(DISTINCT CASE WHEN p.audit_status = 'dual_confirmed' THEN p.id END) AS dual_confirmed_count,
      COUNT(DISTINCT CASE WHEN p.journal_status = 'retracted' THEN p.id END) AS retracted_count,
      COUNT(DISTINCT CASE WHEN p.journal_status IN ('editors_note', 'expression_of_concern') THEN p.id END) AS editors_note_count,
      COALESCE(AVG(p.consensus_severity), 0) AS avg_severity
    FROM authors a
    LEFT JOIN organizations o ON o.id = a.primary_org_id
    JOIN paper_authors pa ON pa.author_id = a.id ${roleClause}
    JOIN papers p ON p.id = pa.paper_id
    GROUP BY a.id
    HAVING total_papers > 0
  `).all() as unknown as Array<Omit<AuthorRankingRow, "weighted_score">>;

  const scored: AuthorRankingRow[] = rows.map((r) => {
    const avgSev = Math.round(Number(r.avg_severity) * 10) / 10;
    return {
      ...r,
      total_papers: Number(r.total_papers),
      corresponding_papers: Number(r.corresponding_papers),
      dual_confirmed_count: Number(r.dual_confirmed_count),
      retracted_count: Number(r.retracted_count),
      editors_note_count: Number(r.editors_note_count),
      avg_severity: avgSev,
      weighted_score: computeWeightedScore(
        Number(r.retracted_count),
        Number(r.editors_note_count),
        Number(r.dual_confirmed_count),
        avgSev
      ),
    };
  });

  const sortBy = options.sortBy ?? "weighted_score";
  const validSorts = new Set(["weighted_score", "dual_confirmed_count", "retracted_count", "avg_severity", "total_papers", "corresponding_papers"]);
  const key = (validSorts.has(sortBy) ? sortBy : "weighted_score") as keyof AuthorRankingRow;
  scored.sort((a, b) => Number(b[key]) - Number(a[key]) || b.total_papers - a.total_papers);
  return scored;
}
