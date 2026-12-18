import { useEffect, useState } from "react";
import { api, type OrgRankingItem, type PaperSummary, type AuthorRankingItem } from "../api";
import { statusLabel, t, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  initialSlug?: string | null;
  onSelectPaper: (id: number) => void;
  onSelectAuthor: (slug: string) => void;
}

export function OrgRankings({ lang, initialSlug, onSelectPaper, onSelectAuthor }: Props) {
  const [items, setItems] = useState<OrgRankingItem[]>([]);
  const [sort, setSort] = useState("weighted_score");
  const [detailSlug, setDetailSlug] = useState<string | null>(initialSlug ?? null);
  const [detail, setDetail] = useState<{ organization: Record<string, string>; ranking: OrgRankingItem; papers: PaperSummary[]; authors: AuthorRankingItem[] } | null>(null);

  useEffect(() => {
    api.orgRankings(sort).then((r) => setItems(r.items)).catch(console.error);
  }, [sort]);

  useEffect(() => {
    if (initialSlug) setDetailSlug(initialSlug);
  }, [initialSlug]);

  useEffect(() => {
    if (!detailSlug) {
      setDetail(null);
      return;
    }
    api.orgDetail(detailSlug).then(setDetail).catch(console.error);
  }, [detailSlug]);

  const maxScore = Math.max(1, ...items.map((i) => i.weighted_score));

  if (detail) {
    return (
      <div>
        <button className="btn btn-sm" style={{ marginBottom: 14 }} onClick={() => setDetailSlug(null)}>
          ← {lang === "zh" ? "返回机构榜单" : "Back to Organization Leaderboard"}
        </button>
        <div className="card">
          <h2 className="card-title">
            {lang === "zh" ? detail.organization.name_zh : detail.organization.name_en}
            <span className="badge badge-danger mono">Score {detail.ranking?.weighted_score ?? 0}</span>
          </h2>
          <div className="paper-meta" style={{ marginBottom: 14 }}>
            {detail.organization.name_en} · {detail.organization.name_zh} · {detail.organization.country}
          </div>
          <h3 style={{ fontSize: 14, margin: "12px 0 8px" }}>{lang === "zh" ? "关联论文" : "Linked Papers"} ({detail.papers.length})</h3>
          <div className="table-wrap" style={{ marginBottom: 16 }}>
            <table>
              <tbody>
                {detail.papers.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => onSelectPaper(p.id)}>
                    <td>
                      <div className="paper-title">{p.title}</div>
                      <div className="paper-meta mono">{p.journal} · {p.doi}</div>
                    </td>
                    <td><span className={`badge ${p.journal_status === "retracted" ? "badge-danger" : "badge-warn"}`}>{statusLabel(p.journal_status, lang)}</span></td>
                    <td className="mono">{p.consensus_severity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 style={{ fontSize: 14, margin: "12px 0 8px" }}>{lang === "zh" ? "关联作者" : "Linked Authors"} ({detail.authors.length})</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {detail.authors.map((a) => (
              <button key={a.id} className="btn btn-sm" onClick={() => onSelectAuthor(a.slug)}>
                {lang === "zh" ? a.name_zh : a.name_en} ({a.total_papers})
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-title">
        <span>{t("orgRankingTitle", lang)}</span>
        <div className="pills">
          {[
            { id: "weighted_score", zh: "综合权重", en: "Weighted" },
            { id: "retracted_count", zh: "撤稿数", en: "Retracted" },
            { id: "dual_confirmed_count", zh: "双模型确认", en: "Dual-Confirmed" },
            { id: "avg_severity", zh: "平均严重度", en: "Avg Severity" },
          ].map((s) => (
            <button key={s.id} className={`pill ${sort === s.id ? "active" : ""}`} onClick={() => setSort(s.id)}>
              {lang === "zh" ? s.zh : s.en}
            </button>
          ))}
        </div>
      </div>
      <div className="notice">{t("rankFormulaNote", lang)}</div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{lang === "zh" ? "机构" : "Organization"}</th>
              <th>{lang === "zh" ? "论文数" : "Papers"}</th>
              <th>{t("statsRetracted", lang)}</th>
              <th>{t("statsEdNote", lang)}</th>
              <th>{t("statsDual", lang)}</th>
              <th>{lang === "zh" ? "平均严重度" : "Avg Sev"}</th>
              <th>{lang === "zh" ? "综合权重分" : "Weighted Score"}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row, idx) => (
              <tr key={row.id} className="clickable" onClick={() => setDetailSlug(row.slug)}>
                <td className="mono" style={{ fontWeight: 700 }}>{idx + 1}</td>
                <td>
                  <div style={{ fontWeight: 600 }}>{lang === "zh" ? row.name_zh : row.name_en}</div>
                  <div className="paper-meta">{lang === "zh" ? row.name_en : row.name_zh} · {row.country}</div>
                </td>
                <td className="mono">{row.total_papers}</td>
                <td className="mono" style={{ color: row.retracted_count ? "var(--danger)" : undefined, fontWeight: row.retracted_count ? 700 : 400 }}>{row.retracted_count}</td>
                <td className="mono">{row.editors_note_count}</td>
                <td className="mono">{row.dual_confirmed_count}</td>
                <td className="mono">{row.avg_severity.toFixed(1)}</td>
                <td>
                  <div className="score-bar-wrap">
                    <span className="mono" style={{ fontWeight: 700, minWidth: 42 }}>{row.weighted_score.toFixed(1)}</span>
                    <div className="score-bar" style={{ width: 90 }}>
                      <div className="score-fill" style={{ width: `${(row.weighted_score / maxScore) * 100}%` }} />
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
