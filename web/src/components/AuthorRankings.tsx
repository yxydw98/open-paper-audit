import { useEffect, useState } from "react";
import { api, type AuthorRankingItem, type PaperSummary } from "../api";
import { statusLabel, t, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  initialSlug?: string | null;
  onSelectPaper: (id: number) => void;
  onSelectOrg: (slug: string) => void;
}

export function AuthorRankings({ lang, initialSlug, onSelectPaper, onSelectOrg }: Props) {
  const [items, setItems] = useState<AuthorRankingItem[]>([]);
  const [sort, setSort] = useState("weighted_score");
  const [correspondingOnly, setCorrespondingOnly] = useState(true);
  const [detailSlug, setDetailSlug] = useState<string | null>(initialSlug ?? null);
  const [detail, setDetail] = useState<{ author: Record<string, string>; ranking: AuthorRankingItem; papers: Array<PaperSummary & { author_role: string }> } | null>(null);

  useEffect(() => {
    api.authorRankings(sort, correspondingOnly).then((r) => setItems(r.items)).catch(console.error);
  }, [sort, correspondingOnly]);

  useEffect(() => {
    if (initialSlug) setDetailSlug(initialSlug);
  }, [initialSlug]);

  useEffect(() => {
    if (!detailSlug) {
      setDetail(null);
      return;
    }
    api.authorDetail(detailSlug).then(setDetail).catch(console.error);
  }, [detailSlug]);

  const maxScore = Math.max(1, ...items.map((i) => i.weighted_score));

  if (detail) {
    return (
      <div>
        <button className="btn btn-sm" style={{ marginBottom: 14 }} onClick={() => setDetailSlug(null)}>
          ← {lang === "zh" ? "返回作者榜单" : "Back to Author Leaderboard"}
        </button>
        <div className="card">
          <h2 className="card-title">
            {lang === "zh" ? detail.author.name_zh : detail.author.name_en}
            <span className="badge badge-danger mono">Score {detail.ranking?.weighted_score ?? 0}</span>
          </h2>
          <div className="paper-meta" style={{ marginBottom: 14 }}>
            {detail.author.name_en} · {detail.author.primary_org_slug ? (
              <button className="chip-link" style={{ display: "inline" }} onClick={() => onSelectOrg(detail.author.primary_org_slug)}>
                {lang === "zh" ? detail.author.primary_org_zh : detail.author.primary_org_en}
              </button>
            ) : null}
          </div>
          <div className="table-wrap">
            <table>
              <tbody>
                {detail.papers.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => onSelectPaper(p.id)}>
                    <td>
                      <div className="paper-title">{p.title}</div>
                      <div className="paper-meta mono">{p.journal} · {p.doi}</div>
                    </td>
                    <td><span className="badge badge-neutral">{p.author_role}</span></td>
                    <td><span className={`badge ${p.journal_status === "retracted" ? "badge-danger" : "badge-warn"}`}>{statusLabel(p.journal_status, lang)}</span></td>
                    <td className="mono">{p.consensus_severity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-title">
        <span>{t("authorRankingTitle", lang)}</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className={`pill ${correspondingOnly ? "active" : ""}`}
            onClick={() => setCorrespondingOnly(!correspondingOnly)}
          >
            {correspondingOnly ? t("correspondingOnly", lang) : t("allAuthors", lang)}
          </button>
          <div className="pills">
            {[
              { id: "weighted_score", zh: "综合权重", en: "Weighted" },
              { id: "retracted_count", zh: "撤稿数", en: "Retracted" },
              { id: "dual_confirmed_count", zh: "双模型确认", en: "Dual-Confirmed" },
            ].map((s) => (
              <button key={s.id} className={`pill ${sort === s.id ? "active" : ""}`} onClick={() => setSort(s.id)}>
                {lang === "zh" ? s.zh : s.en}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="notice">{t("rankFormulaNote", lang)}</div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{lang === "zh" ? "作者" : "Author"}</th>
              <th>{lang === "zh" ? "主要机构" : "Primary Org"}</th>
              <th>{lang === "zh" ? "论文 / 通讯" : "Papers / Corr"}</th>
              <th>{t("statsRetracted", lang)}</th>
              <th>{t("statsEdNote", lang)}</th>
              <th>{lang === "zh" ? "综合权重分" : "Weighted Score"}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row, idx) => (
              <tr key={row.id} className="clickable" onClick={() => setDetailSlug(row.slug)}>
                <td className="mono" style={{ fontWeight: 700 }}>{idx + 1}</td>
                <td>
                  <div style={{ fontWeight: 600 }}>{lang === "zh" ? row.name_zh : row.name_en}</div>
                  <div className="paper-meta">{lang === "zh" ? row.name_en : row.name_zh}</div>
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  {row.primary_org_slug ? (
                    <button className="chip-link" onClick={() => onSelectOrg(row.primary_org_slug!)}>
                      {lang === "zh" ? row.primary_org_zh : row.primary_org_en}
                    </button>
                  ) : "—"}
                </td>
                <td className="mono">{row.total_papers} / {row.corresponding_papers}</td>
                <td className="mono" style={{ color: row.retracted_count ? "var(--danger)" : undefined, fontWeight: row.retracted_count ? 700 : 400 }}>{row.retracted_count}</td>
                <td className="mono">{row.editors_note_count}</td>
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
