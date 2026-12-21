import { useState } from "react";
import { t, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  doi?: string;
  compact?: boolean;
}

export function AgentPromptBar({ lang, doi, compact = false }: Props) {
  const [tab, setTab] = useState<"prompt" | "cli">("prompt");
  const [copied, setCopied] = useState(false);

  const targetPlaceholder = doi || (lang === "zh" ? "<DOI或链接>" : "<DOI_OR_URL>");
  const scanTarget = doi || "10.1038/s43018-023-00671-3";

  const promptText =
    lang === "zh"
      ? `阅读 https://openaudit.tech/skill.md 并严格按照照妖镜（OpenAudit）协议对论文 ${targetPlaceholder} 执行完整源数据取证与可信度核验，然后协助我将结构化报告提交至 https://openaudit.tech。`
      : `Read https://openaudit.tech/skill.md and perform a full OpenAudit forensic integrity audit on ${targetPlaceholder}, then help me submit the structured report to https://openaudit.tech.`;

  const cliText = `curl -sSL https://openaudit.tech/forensic_scan.py | python3 - --doi ${scanTarget}`;
  const activeText = tab === "prompt" ? promptText : cliText;

  const handleCopy = () => {
    navigator.clipboard?.writeText(activeText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className={compact ? undefined : "card"}
      style={
        compact
          ? {
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "12px 14px",
              background: "var(--surface-muted)",
              marginBottom: 14,
            }
          : { padding: "14px 18px", marginBottom: 18, background: "var(--surface)" }
      }
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <strong style={{ fontFamily: "var(--serif)", fontSize: compact ? 14 : 15, fontWeight: 600 }}>
            {t("agentBarTitle", lang)}
          </strong>
          <div className="pills" style={{ gap: 4 }}>
            <button
              type="button"
              className={`pill ${tab === "prompt" ? "active" : ""}`}
              style={{ padding: "2px 9px", fontSize: 11 }}
              onClick={() => setTab("prompt")}
            >
              {lang === "zh" ? "AI 一句话指令" : "AI One-Liner"}
            </button>
            <button
              type="button"
              className={`pill ${tab === "cli" ? "active" : ""}`}
              style={{ padding: "2px 9px", fontSize: 11 }}
              onClick={() => setTab("cli")}
            >
              {lang === "zh" ? "终端零安装扫描" : "Terminal Scan"}
            </button>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12 }}>
          <a href="/skill.md" target="_blank" rel="noreferrer" className="mono">
            skill.md
          </a>
          <a href="/llms.txt" target="_blank" rel="noreferrer" className="mono">
            llms.txt
          </a>
          <a href="/forensic_scan.py" target="_blank" rel="noreferrer" className="mono">
            forensic_scan.py
          </a>
        </div>
      </div>

      <div className="code-box" style={{ alignItems: "flex-start" }}>
        <span style={{ wordBreak: "break-word", whiteSpace: "pre-wrap", flex: 1 }}>{activeText}</span>
        <button type="button" className="btn btn-sm" style={{ flexShrink: 0 }} onClick={handleCopy}>
          {copied ? t("copied", lang) : t("copy", lang)}
        </button>
      </div>

      {!compact ? (
        <div className="paper-meta" style={{ marginTop: 8 }}>
          {t("agentBarNote", lang)}
        </div>
      ) : null}
    </div>
  );
}
