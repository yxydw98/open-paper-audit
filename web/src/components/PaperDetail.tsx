import { useState } from "react";
import { api, type AccountState, type PaperDetailData } from "../api";
import { auditStatusLabel, modeLabel, statusLabel, t, verdictLabel, type Lang } from "../i18n";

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

  const cmd = `python3 auditor/forensic_scan.py --doi ${paper.doi}`;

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
