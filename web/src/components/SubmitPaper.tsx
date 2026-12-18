import { useState } from "react";
import { api, type AccountState } from "../api";
import { t, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  account: AccountState | null;
  onRequireAuth: () => void;
  onSubmitted: (paperId: number) => void;
}

export function SubmitPaper({ lang, account, onRequireAuth, onSubmitted }: Props) {
  const [doi, setDoi] = useState("");
  const [title, setTitle] = useState("");
  const [organization, setOrganization] = useState("");
  const [author, setAuthor] = useState("");
  const [sourceChannel, setSourceChannel] = useState("bilibili_1732848825");
  const [sourceUrl, setSourceUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.authenticated) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("doi", doi);
      if (title) fd.append("title", title);
      if (organization) fd.append("organization", organization);
      if (author) fd.append("author", author);
      fd.append("source_channel", sourceChannel);
      if (sourceUrl) fd.append("source_url", sourceUrl);
      if (notes) fd.append("notes", notes);
      if (files) {
        for (let i = 0; i < files.length; i++) {
          fd.append("xlsx", files[i]);
        }
      }
      const res = await api.submitPaper(fd);
      setMsg({
        kind: "ok",
        text: lang === "zh" ? `已提交（#${res.paper_id}），正在后台运行取证扫描与双模型独立核验…` : `Submitted (#${res.paper_id}). Running Source Data forensics & dual-model audit…`,
      });
      setTimeout(() => onSubmitted(res.paper_id), 900);
    } catch (err) {
      setMsg({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ maxWidth: 760, margin: "0 auto" }}>
      <h2 className="card-title">{t("submitTitle", lang)}</h2>
      <p style={{ margin: "0 0 16px", color: "var(--ink-muted)", fontSize: 13 }}>
        {t("submitSubtitle", lang)}
      </p>

      {!account?.authenticated ? (
        <div className="notice" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <span>{lang === "zh" ? "提交论文前请先通过 Goldbach.tech 同款方式登录（GitHub 设备码 / Gist / 知乎）。" : "Please sign in with GitHub Device Flow, Gist proof, or Zhihu OAuth before submitting."}</span>
          <button className="btn btn-primary btn-sm" onClick={onRequireAuth}>{t("signIn", lang)}</button>
        </div>
      ) : null}

      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="field">
            <label>DOI / {lang === "zh" ? "期刊直链" : "Journal URL"} *</label>
            <input value={doi} onChange={(e) => setDoi(e.target.value)} placeholder="10.1038/s43018-023-00671-3" required />
          </div>
          <div className="field">
            <label>{lang === "zh" ? "线索来源渠道" : "Source Channel"}</label>
            <select value={sourceChannel} onChange={(e) => setSourceChannel(e.target.value)}>
              <option value="bilibili_1732848825">Bilibili 1732848825 (耿同学讲故事)</option>
              <option value="pubpeer">PubPeer</option>
              <option value="retraction_watch">Retraction Watch</option>
              <option value="zhihu">Zhihu / 知乎</option>
              <option value="direct">{lang === "zh" ? "直接线索提交" : "Direct Submission"}</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label>{lang === "zh" ? "论文标题（留空将自动从 Crossref 抓取）" : "Title (auto-fetched from Crossref if empty)"}</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className="form-grid">
          <div className="field">
            <label>{lang === "zh" ? "机构名称（可选，自动补全）" : "Organization (optional)"}</label>
            <input value={organization} onChange={(e) => setOrganization(e.target.value)} />
          </div>
          <div className="field">
            <label>{lang === "zh" ? "通讯作者（可选，自动补全）" : "Corresponding Author (optional)"}</label>
            <input value={author} onChange={(e) => setAuthor(e.target.value)} />
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>{lang === "zh" ? "线索来源链接（可选）" : "Source URL (optional)"}</label>
            <input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://www.bilibili.com/video/..." />
          </div>
          <div className="field">
            <label>{lang === "zh" ? "上传补充 Source Data (.xlsx，可选)" : "Upload Source Data (.xlsx, optional)"}</label>
            <input type="file" accept=".xlsx" multiple onChange={(e) => setFiles(e.target.files)} />
          </div>
        </div>

        <div className="field">
          <label>{lang === "zh" ? "异常线索与备注" : "Notes & Suspected Issues"}</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={lang === "zh" ? "例如：Extended Data Fig. 9g 第 C40:I45 单元格残留计算公式…" : "e.g., Live formulas in Extended Data Fig. 9g C40:I45…"}
          />
        </div>

        {msg ? <div className={`notice ${msg.kind}`}>{msg.text}</div> : null}

        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? t("auditScanning", lang) : t("submitBtn", lang)}
        </button>
      </form>
    </div>
  );
}
