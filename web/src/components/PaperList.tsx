import type { PaperSummary } from "../api";
import { auditStatusLabel, statusLabel, t, verdictLabel, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  papers: PaperSummary[];
  loading: boolean;
  query: string;
  setQuery: (q: string) => void;
  filter: string;
  setFilter: (f: string) => void;
  onSelectPaper: (id: number) => void;
  onSelectOrg: (slug: string) => void;
  onSelectAuthor: (slug: string) => void;
}

export function PaperList({
  lang,
  papers,
  loading,
  query,
  setQuery,
  filter,
  setFilter,
  onSelectPaper,
  onSelectOrg,
  onSelectAuthor,
}: Props) {
  const filters = [
    { id: "all", label: t("filterAll", lang) },
    { id: "pending_llm", label: t("filterPending", lang) },
    { id: "dual_confirmed", label: t("filterDual", lang) },
    { id: "disputed", label: t("filterDisputed", lang) },
    { id: "retracted", label: t("filterRetracted", lang) },
    { id: "editors_note", label: t("filterEdNote", lang) },
    { id: "corrected", label: lang === "zh" ? "已更正" : "Corrected" },
    { id: "bilibili_1732848825", label: t("filterBili", lang) },
    { id: "other", label: t("filterOther", lang) },
  ];

  const journalBadgeClass = (s: string) =>
    s === "retracted" ? "badge-danger" : s === "editors_note" || s === "expression_of_concern" ? "badge-warn" : s === "corrected" ? "badge-info" : "badge-neutral";

  const auditBadgeClass = (s: string) =>
    s === "dual_confirmed" ? "badge-danger" : s === "disputed" ? "badge-warn" : s === "no_issues_found" ? "badge-ok" : "badge-info";

  const verdictDot = (v?: string) =>
    v === "confirmed_issues" ? "badge-danger" : v === "no_issues_found" ? "badge-ok" : v === "error" ? "badge-neutral" : "badge-warn";

  return (
    <div>
      <div className="toolbar">
        <input
          className="search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchPlaceholder", lang)}
        />
        <div className="pills">
          {filters.map((f) => (
            <button
              key={f.id}
              className={`pill ${filter === f.id ? "active" : ""}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t("colPaper", lang)}</th>
              <th>{t("colOrgAuthor", lang)}</th>
              <th>{t("colJournalStatus", lang)}</th>
              <th>{t("colForensic", lang)}</th>
              <th>{t("colDualModel", lang)}</th>
              <th>{t("colConsensus", lang)}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--ink-subtle)" }}>
                  {t("loading", lang)}
                </td>
              </tr>
            ) : papers.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--ink-subtle)" }}>
                  {lang === "zh" ? "未找到匹配的论文。" : "No matching papers found."}
                </td>
              </tr>
            ) : (
              papers.map((p) => {
                const gpt = p.model_summaries.find((m) => m.model_slot === "gpt_astra_high");
                const gem = p.model_summaries.find((m) => m.model_slot === "gemini_neon_high");
                return (
                  <tr key={p.id} className="clickable" onClick={() => onSelectPaper(p.id)}>
                    <td style={{ maxWidth: 360 }}>
                      <div className="paper-title">{p.title}</div>
                      <div className="paper-meta">
                        <span>{p.journal}</span>
                        {p.published_date ? <span> · {p.published_date}</span> : null}
                      </div>
                      <div className="paper-meta mono">{p.doi}</div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()} style={{ maxWidth: 220 }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        {p.organizations.map((o) => (
                          <button key={o.id} className="chip-link" onClick={() => onSelectOrg(o.slug)}>
                            {lang === "zh" ? o.name_zh : o.name_en}
                          </button>
                        ))}
                        <div className="paper-meta" style={{ marginTop: 2 }}>
                          {p.authors.slice(0, 3).map((a, idx) => (
                            <span key={a.id}>
                              {idx > 0 ? ", " : ""}
                              <button className="chip-link" style={{ display: "inline", color: "var(--ink-muted)" }} onClick={() => onSelectAuthor(a.slug)}>
                                {lang === "zh" ? a.name_zh : a.name_en}
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${journalBadgeClass(p.journal_status)}`}>
                        {statusLabel(p.journal_status, lang)}
                      </span>
                      <div className="paper-meta" style={{ marginTop: 4 }}>
                        {p.source_channel === "bilibili_1732848825" ? "Bilibili 1732848825" : p.source_channel}
                      </div>
                    </td>
                    <td>
                      <div className="score-bar-wrap">
                        <span className="mono" style={{ fontWeight: 700, minWidth: 26 }}>{p.forensic_score}</span>
                        <div className="score-bar">
                          <div className={`score-fill ${p.forensic_score < 60 ? "warn" : ""}`} style={{ width: `${p.forensic_score}%` }} />
                        </div>
                      </div>
                      <div className="paper-meta">{p.findings_count} {lang === "zh" ? "项记录" : "findings"}</div>
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <span className={`badge ${verdictDot(gpt?.verdict)}`}>
                          Astra: {gpt ? verdictLabel(gpt.verdict, lang) : "—"}
                        </span>
                        <span className={`badge ${verdictDot(gem?.verdict)}`}>
                          Neon: {gem ? verdictLabel(gem.verdict, lang) : "—"}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${auditBadgeClass(p.audit_status)}`}>
                        {auditStatusLabel(p.audit_status, lang)}
                      </span>
                      {(p.community_reports_count ?? 0) > 0 ? (
                        <div className="paper-meta" style={{ marginTop: 4 }}>
                          {lang === "zh"
                            ? `${p.community_reports_count} 份 AI 报告${(p.pending_reports_count ?? 0) > 0 ? ` · ${p.pending_reports_count} 待复核` : ""}`
                            : `${p.community_reports_count} AI report${p.community_reports_count === 1 ? "" : "s"}${(p.pending_reports_count ?? 0) > 0 ? ` · ${p.pending_reports_count} pending` : ""}`}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
