import { useState } from "react";
import { api, type AccountState, type CommunityAuditReport, type PaperDetailData } from "../api";
import { auditStatusLabel, modeLabel, reviewStatusLabel, statusLabel, t, verdictLabel, type Lang } from "../i18n";
import { AgentPromptBar } from "./AgentPromptBar";

interface Props {
  lang: Lang;
  paper: PaperDetailData;
  account: AccountState | null;
  onBack: () => void;
  onRefresh: () => void;
  onRequireAuth: () => void;
  onSelectOrg: (slug: string) => void;
  onSelectAuthor: (slug: string) => void;
}

export function PaperDetail({ lang, paper, account, onBack, onRefresh, onRequireAuth, onSelectOrg, onSelectAuthor }: Props) {
  const [reauditing, setReauditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [affiliation, setAffiliation] = useState("");
  const [statement, setStatement] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [replyMsg, setReplyMsg] = useState<string | null>(null);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [promoteSlots, setPromoteSlots] = useState<Record<number, string>>({});
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<Record<number, string>>({});

  const cmd = `curl -sSL https://openaudit.tech/forensic_scan.py | python3 - --doi ${paper.doi}`;

  const handleCopy = () => {
    navigator.clipboard?.writeText(cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleReaudit = async () => {
    if (!account?.authenticated) {
      onRequireAuth();
      return;
    }
    setReauditing(true);
    try {
      await api.reaudit(paper.id);
      onRefresh();
    } catch (err) {
      alert(String(err));
    } finally {
      setReauditing(false);
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.authenticated) {
      onRequireAuth();
      return;
    }
    setSubmittingReply(true);
    setReplyMsg(null);
    try {
      await api.postReply(paper.id, { affiliation, statement, evidence_url: evidenceUrl });
      setStatement("");
      setEvidenceUrl("");
      setReplyMsg(lang === "zh" ? "回应已公开记录。" : "Public response published.");
      onRefresh();
    } catch (err) {
      setReplyMsg(String(err));
    } finally {
      setSubmittingReply(false);
    }
  };

  const sevBadge = (s: string) =>
    s === "critical" ? "badge-danger" : s === "high" ? "badge-warn" : s === "medium" ? "badge-info" : "badge-neutral";

  const handleReview = async (report: CommunityAuditReport, status: "verified" | "rejected") => {
    setReviewingId(report.id);
    setReviewFeedback((prev) => ({ ...prev, [report.id]: "" }));
    try {
      const slotRaw = promoteSlots[report.id] ?? "";
      const promoteSlot =
        status === "verified" && (slotRaw === "gpt_astra_high" || slotRaw === "gemini_neon_high")
          ? slotRaw
          : null;
      await api.reviewAuditReport(report.id, {
        review_status: status,
        review_note: reviewNotes[report.id] ?? "",
        promote_slot: promoteSlot,
      });
      setReviewFeedback((prev) => ({
        ...prev,
        [report.id]:
          lang === "zh"
            ? `已标记为${status === "verified" ? "核心组已核实" : "未采信"}。`
            : `Marked as ${status}.`,
      }));
      onRefresh();
    } catch (err) {
      setReviewFeedback((prev) => ({ ...prev, [report.id]: String(err) }));
    } finally {
      setReviewingId(null);
    }
  };

  return (
    <div>
      <button className="btn btn-sm" style={{ marginBottom: 14 }} onClick={onBack}>
        {t("backToList", lang)}
      </button>

      <div className="card">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <span className={`badge ${paper.journal_status === "retracted" ? "badge-danger" : "badge-warn"}`}>
            {statusLabel(paper.journal_status, lang)}
          </span>
          <span className={`badge ${paper.audit_status === "dual_confirmed" ? "badge-danger" : paper.audit_status === "disputed" ? "badge-warn" : "badge-info"}`}>
            {auditStatusLabel(paper.audit_status, lang)}
          </span>
          <span className="badge badge-neutral mono">
            {t("colForensic", lang)}: {paper.forensic_score}/100
          </span>
          <span className="badge badge-neutral mono">
            {lang === "zh" ? `严重度 ${paper.consensus_severity}` : `Severity ${paper.consensus_severity}`}
          </span>
        </div>

        <h1 style={{ fontFamily: "var(--serif)", fontSize: 22, fontWeight: 600, lineHeight: 1.3, letterSpacing: "-0.01em", fontOpticalSizing: "auto", margin: "4px 0 8px" }}>{paper.title}</h1>
        <div className="paper-meta" style={{ marginBottom: 10 }}>
          <strong>{paper.journal}</strong>
          {paper.published_date ? ` · ${paper.published_date}` : ""}
          {" · "}
          <a className="mono" href={paper.article_url || `https://doi.org/${paper.doi}`} target="_blank" rel="noreferrer">
            {paper.doi}
          </a>
          {paper.retraction_doi ? (
            <>
              {" · "}
              <a className="mono" href={`https://doi.org/${paper.retraction_doi}`} target="_blank" rel="noreferrer" style={{ color: "var(--danger)" }}>
                Retraction: {paper.retraction_doi}
              </a>
            </>
          ) : null}
        </div>

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 12, fontSize: 13 }}>
          <div>
            <strong>{lang === "zh" ? "机构：" : "Organizations: "}</strong>
            {paper.organizations.map((o, i) => (
              <span key={o.id}>
                {i > 0 ? ", " : ""}
                <button className="chip-link" style={{ display: "inline", fontSize: 13 }} onClick={() => onSelectOrg(o.slug)}>
                  {lang === "zh" ? o.name_zh : o.name_en}
                </button>
              </span>
            ))}
          </div>
          <div>
            <strong>{lang === "zh" ? "作者：" : "Authors: "}</strong>
            {paper.authors.map((a, i) => (
              <span key={a.id}>
                {i > 0 ? ", " : ""}
                <button className="chip-link" style={{ display: "inline", fontSize: 13 }} onClick={() => onSelectAuthor(a.slug)}>
                  {lang === "zh" ? a.name_zh : a.name_en}
                </button>
                <span className="paper-meta"> ({a.author_role})</span>
              </span>
            ))}
          </div>
        </div>

        <p style={{ margin: "0 0 12px", color: "var(--ink-muted)" }}>
          {lang === "zh" ? paper.summary_zh : paper.summary_en}
        </p>

        {paper.source_credit ? (
          <div className="paper-meta" style={{ marginBottom: 12 }}>
            <strong>{lang === "zh" ? "线索来源：" : "Source: "}</strong>
            {paper.source_url ? (
              <a href={paper.source_url} target="_blank" rel="noreferrer">{paper.source_credit}</a>
            ) : (
              paper.source_credit
            )}
            {paper.source_files_count ? ` · ${paper.source_files_count} XLSX ${lang === "zh" ? "份源数据已扫描" : "Source Data files scanned"}` : ""}
          </div>
        ) : null}

        {paper.status_note ? (
          <div className="notice">{paper.status_note}</div>
        ) : null}

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn btn-primary btn-sm" onClick={handleReaudit} disabled={reauditing}>
            {reauditing ? t("auditScanning", lang) : t("reauditBtn", lang)}
          </button>
        </div>
      </div>

      {/* Dual-Model Independent Verification */}
      <div className="card">
        <h2 className="card-title">{t("dualPanelTitle", lang)}</h2>
        <div className="dual-grid">
          {paper.model_audits.map((m) => (
            <div className="model-card" key={m.model_slot}>
              <div className="model-header">
                <div>
                  <div className="model-name">
                    {m.model_slot === "gpt_astra_high" ? "GPT-6.3 Astra (High)" : "Gemini Neon (High)"}
                  </div>
                  <div className="model-sub mono">
                    {m.model_id} · effort={m.reasoning_effort}
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                  <span className={`badge ${m.verdict === "confirmed_issues" ? "badge-danger" : m.verdict === "no_issues_found" ? "badge-ok" : "badge-warn"}`}>
                    {verdictLabel(m.verdict, lang)}
                  </span>
                  <span className="badge badge-neutral">{modeLabel(m.audit_mode, lang)}</span>
                </div>
              </div>
              <div className="paper-meta mono" style={{ marginBottom: 8 }}>
                {lang === "zh" ? `置信度 ${(m.confidence * 100).toFixed(0)}% · 严重度 ${m.severity_score}/100` : `Confidence ${(m.confidence * 100).toFixed(0)}% · Severity ${m.severity_score}/100`}
              </div>
              <p style={{ margin: "0 0 8px", fontSize: 13 }}>
                {lang === "zh" ? m.reasoning_zh : m.reasoning_en}
              </p>
              {m.key_findings.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--ink-muted)" }}>
                  {m.key_findings.map((kf, idx) => (
                    <li key={idx}>{kf}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Community AI Audit Reports & Center Group Verification */}
      <div className="card">
        <div className="card-title">
          <span>
            {t("communityReportsTitle", lang)} ({paper.community_reports?.length ?? 0})
          </span>
        </div>
        <AgentPromptBar lang={lang} doi={paper.doi} compact />

        {!paper.community_reports || paper.community_reports.length === 0 ? (
          <div className="notice" style={{ marginBottom: 0 }}>
            {lang === "zh"
              ? "暂无外部 AI 工具提交的核验报告。复制上方一句话指令即可在任意 AI 工具中运行核验并提交。"
              : "No community AI reports yet. Copy the one-liner above into any AI tool to audit this paper and submit a report."}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {paper.community_reports.map((r) => {
              const revBadge =
                r.review_status === "verified"
                  ? "badge-ok"
                  : r.review_status === "rejected"
                    ? "badge-neutral"
                    : "badge-warn";
              const vBadge =
                r.verdict === "confirmed_issues"
                  ? "badge-danger"
                  : r.verdict === "no_issues_found"
                    ? "badge-ok"
                    : "badge-warn";
              return (
                <div
                  key={r.id}
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    padding: "14px 16px",
                    background: "var(--surface-muted)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
                    <div>
                      <strong style={{ fontFamily: "var(--serif)", fontSize: 15 }}>
                        {r.tool_name}
                      </strong>
                      <span className="paper-meta mono" style={{ marginLeft: 8 }}>
                        {r.model_name}
                      </span>
                      <div className="paper-meta" style={{ marginTop: 2 }}>
                        {lang === "zh" ? "提交人" : "Submitted by"} <strong>@{r.submitter_handle}</strong> ·{" "}
                        {new Date(r.created_at * 1000).toISOString().slice(0, 10)} ·{" "}
                        <span className="mono">
                          {lang === "zh"
                            ? `置信度 ${(r.confidence * 100).toFixed(0)}% · 严重度 ${r.severity_score}/100`
                            : `Confidence ${(r.confidence * 100).toFixed(0)}% · Severity ${r.severity_score}/100`}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <span className={`badge ${vBadge}`}>{verdictLabel(r.verdict, lang)}</span>
                      <span className={`badge ${revBadge}`}>
                        {reviewStatusLabel(r.review_status, lang)}
                        {r.reviewed_by_handle ? ` · @${r.reviewed_by_handle}` : ""}
                      </span>
                      {r.promoted_slot ? (
                        <span className="badge badge-info mono">
                          → {r.promoted_slot === "gpt_astra_high" ? "Astra Slot" : "Neon Slot"}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <p style={{ margin: "6px 0 8px", fontSize: 13 }}>
                    {lang === "zh" ? r.summary_zh : r.summary_en}
                  </p>
                  {r.key_findings.length > 0 ? (
                    <ul style={{ margin: "0 0 8px", paddingLeft: 18, fontSize: 12, color: "var(--ink-muted)" }}>
                      {r.key_findings.map((kf, idx) => (
                        <li key={idx}>{kf}</li>
                      ))}
                    </ul>
                  ) : null}
                  {r.review_note ? (
                    <div className="notice" style={{ marginBottom: 8, background: "var(--surface)" }}>
                      <strong>{lang === "zh" ? "核心组复核备注：" : "Center Group Note: "}</strong>
                      {r.review_note}
                    </div>
                  ) : null}

                  {account?.user?.is_center_reviewer ? (
                    <div
                      style={{
                        borderTop: "1px dashed var(--border-strong)",
                        paddingTop: 10,
                        marginTop: 8,
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <input
                          style={{
                            flex: "1 1 220px",
                            padding: "6px 10px",
                            border: "1px solid var(--border-strong)",
                            borderRadius: 6,
                            fontSize: 12,
                            background: "var(--surface)",
                          }}
                          value={reviewNotes[r.id] ?? r.review_note ?? ""}
                          onChange={(e) => setReviewNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                          placeholder={lang === "zh" ? "核心组复核备注（可选）…" : "Center Group review note (optional)…"}
                        />
                        <select
                          style={{
                            padding: "6px 8px",
                            border: "1px solid var(--border-strong)",
                            borderRadius: 6,
                            fontSize: 12,
                            background: "var(--surface)",
                          }}
                          value={promoteSlots[r.id] ?? ""}
                          onChange={(e) => setPromoteSlots((prev) => ({ ...prev, [r.id]: e.target.value }))}
                        >
                          <option value="">{lang === "zh" ? "不晋升至官方席位" : "No slot promotion"}</option>
                          <option value="gpt_astra_high">
                            {lang === "zh" ? "采信并晋升 → GPT-6.3 Astra (High)" : "Promote → GPT-6.3 Astra (High)"}
                          </option>
                          <option value="gemini_neon_high">
                            {lang === "zh" ? "采信并晋升 → Gemini Neon (High)" : "Promote → Gemini Neon (High)"}
                          </option>
                        </select>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={reviewingId === r.id}
                          onClick={() => handleReview(r, "verified")}
                        >
                          {lang === "zh" ? "核实采信" : "Verify"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={reviewingId === r.id}
                          onClick={() => handleReview(r, "rejected")}
                        >
                          {lang === "zh" ? "驳回" : "Reject"}
                        </button>
                      </div>
                      {reviewFeedback[r.id] ? <div className="paper-meta">{reviewFeedback[r.id]}</div> : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Deterministic Source Data Forensics */}
      <div className="card">
        <div className="card-title">
          <span>{t("forensicPanelTitle", lang)} ({paper.findings.length})</span>
        </div>
        <div style={{ marginBottom: 12 }}>
          <div className="paper-meta" style={{ marginBottom: 4 }}>{t("reproduceCmd", lang)}:</div>
          <div className="code-box">
            <span>{cmd}</span>
            <button className="btn btn-sm" onClick={handleCopy}>
              {copied ? t("copied", lang) : t("copy", lang)}
            </button>
          </div>
        </div>

        {paper.findings.length === 0 ? (
          <div className="notice">{t("noFindings", lang)}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{lang === "zh" ? "等级" : "Severity"}</th>
                  <th>{lang === "zh" ? "类型" : "Category"}</th>
                  <th>{lang === "zh" ? "文件与位置" : "File & Location"}</th>
                  <th>{lang === "zh" ? "核查说明" : "Description"}</th>
                </tr>
              </thead>
              <tbody>
                {paper.findings.map((f) => (
                  <tr key={f.id}>
                    <td><span className={`badge ${sevBadge(f.severity)}`}>{f.severity.toUpperCase()}</span></td>
                    <td className="mono" style={{ fontSize: 11 }}>{f.category}</td>
                    <td className="mono" style={{ fontSize: 11, maxWidth: 230 }}>
                      <div>{f.file_name}</div>
                      <div className="paper-meta">{f.location}</div>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <div>{lang === "zh" ? f.summary_zh : f.summary_en}</div>
                      {Array.isArray(f.evidence?.samples) && f.evidence.samples.length > 0 ? (
                        <div className="mono paper-meta" style={{ marginTop: 4, wordBreak: "break-all" }}>
                          {(f.evidence.samples as string[]).slice(0, 4).join(" | ")}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right of Reply */}
      <div className="card">
        <h2 className="card-title">{t("replyTitle", lang)}</h2>
        {paper.replies.length > 0 ? (
          <div style={{ marginBottom: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            {paper.replies.map((r) => (
              <div key={r.id} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12, background: "var(--surface-muted)" }}>
                <div className="paper-meta" style={{ marginBottom: 4 }}>
                  <strong>@{r.submitter_handle}</strong>
                  {r.affiliation ? ` · ${r.affiliation}` : ""}
                  {" · "}
                  {new Date(r.created_at * 1000).toISOString().slice(0, 10)}
                </div>
                <p style={{ margin: 0, fontSize: 13 }}>{r.statement}</p>
                {r.evidence_url ? (
                  <a href={r.evidence_url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
                    {r.evidence_url}
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="notice">{lang === "zh" ? "暂无公开回应记录。作者、机构代表或读者均可登录后提交。" : "No public responses yet. Authors, institutions, or readers may sign in to post one."}</div>
        )}

        <form onSubmit={handleReply}>
          <div className="form-grid">
            <div className="field">
              <label>{lang === "zh" ? "单位 / 身份（可选）" : "Affiliation / Role (optional)"}</label>
              <input value={affiliation} onChange={(e) => setAffiliation(e.target.value)} />
            </div>
            <div className="field">
              <label>{lang === "zh" ? "佐证链接（可选）" : "Evidence URL (optional)"}</label>
              <input value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} placeholder="https://..." />
            </div>
          </div>
          <div className="field">
            <label>{lang === "zh" ? "声明内容" : "Statement"}</label>
            <textarea value={statement} onChange={(e) => setStatement(e.target.value)} placeholder={t("replyPlaceholder", lang)} required minLength={10} />
          </div>
          {replyMsg ? <div className="notice">{replyMsg}</div> : null}
          <button className="btn btn-primary btn-sm" type="submit" disabled={submittingReply}>
            {t("replySubmit", lang)}
          </button>
        </form>
      </div>
    </div>
  );
}
