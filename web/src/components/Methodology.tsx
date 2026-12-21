import { t, type Lang } from "../i18n";
import { AgentPromptBar } from "./AgentPromptBar";

export function Methodology({ lang }: { lang: Lang }) {
  return (
    <div style={{ maxWidth: 860, margin: "0 auto" }}>
      <div className="card">
        <h2 className="card-title">{lang === "zh" ? "三阶段独立核验协议" : "Three-Stage Independent Verification Protocol"}</h2>
        <ol style={{ paddingLeft: 20, margin: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          <li>
            <strong>{lang === "zh" ? "确定性源数据取证（auditor/forensic_scan.py）" : "Deterministic Source Data Forensics (auditor/forensic_scan.py)"}</strong>
            <div className="paper-meta">
              {lang === "zh"
                ? "零依赖 Python 脚本自动拉取 Crossref 元数据、Nature 实时编辑状态（Retracted / Editor's Note / Corrected），并解析全部 .xlsx 源数据以检测残留计算公式、跨组完全重复数组、常数平移序列、异常小数指纹、IEEE 754 粘贴公式浮点尾数与异常高相关性。"
                : "Zero-dependency Python scanner fetches Crossref metadata, live Nature editorial status (Retracted / Editor's Note / Corrected), and inspects every .xlsx Source Data workbook for live formulas, exact duplicate blocks, constant offsets, shared fractional fingerprints, IEEE 754 float tails, and suspicious high correlations."}
            </div>
          </li>
          <li>
            <strong>{lang === "zh" ? "双模型并行交叉核验" : "Parallel Dual-Model Independent Audit"}</strong>
            <div className="paper-meta">
              {lang === "zh"
                ? "并行调用 GPT-6.3 Astra（reasoning_effort=high）与 Gemini Neon（thinkingLevel=HIGH），两模型互不可见，独立评估同一份取证证据包并输出中英双语判定。明确标注 live_api（实时调用）、seeded_baseline（初始已核实基线）与 pending_llm（待配置密钥）。"
                : "Invokes GPT-6.3 Astra (reasoning_effort=high) and Gemini Neon (thinkingLevel=HIGH) in parallel without cross-visibility on the identical evidence packet. Every audit card transparently displays provenance: live_api, seeded_baseline, or pending_llm."}
            </div>
          </li>
          <li>
            <strong>{lang === "zh" ? "共识判定与公开留痕" : "Consensus Ledger & Provenance"}</strong>
            <div className="paper-meta">
              {lang === "zh"
                ? "双模型均判定 confirmed_issues → dual_confirmed；结论冲突 → disputed（提示人工复核）；双方均判定无问题 → no_issues_found。"
                : "Both models return confirmed_issues → dual_confirmed; disagreement → disputed (flagged for human review); both return no_issues_found → no_issues_found."}
            </div>
          </li>
        </ol>
      </div>

      <div className="card">
        <h2 className="card-title">
          {lang === "zh" ? "通用 AI 工具一句话核验协议与核心组复核" : "Universal AI-Tool One-Line Protocol & Center Group Review"}
        </h2>
        <p className="paper-meta" style={{ margin: "0 0 10px" }}>
          {lang === "zh"
            ? "任何人都可将下方一句话指令复制到任意 AI 工具（Antigravity、Claude Code、Codex、Cursor、Gemini CLI、ChatGPT 等）中执行完整核验。所有外部 AI 报告默认进入 pending_review（待核心组复核），经核心组成员独立复核确认后方可采信或晋升至官方双模型席位。"
            : "Anyone can copy the one-line prompt below into any AI tool (Antigravity, Claude Code, Codex, Cursor, Gemini CLI, ChatGPT, etc.) to reproduce our full audit. External AI reports enter pending_review until independently verified by the OpenAudit Center Group."}
        </p>
        <AgentPromptBar lang={lang} compact />
        <div className="paper-meta" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <a href="/skill.md" target="_blank" rel="noreferrer" className="mono">/skill.md</a>
          <a href="/llms.txt" target="_blank" rel="noreferrer" className="mono">/llms.txt</a>
          <a href="/forensic_scan.py" target="_blank" rel="noreferrer" className="mono">/forensic_scan.py</a>
          <a href="/audit_cli.py" target="_blank" rel="noreferrer" className="mono">/audit_cli.py</a>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">{lang === "zh" ? "榜单权重公式" : "Leaderboard Weighting Formula"}</h2>
        <div className="code-box" style={{ marginBottom: 10 }}>
          <span>{t("rankFormulaNote", lang)}</span>
        </div>
        <p className="paper-meta" style={{ margin: 0 }}>
          {lang === "zh"
            ? "榜单支持按机构或作者筛选（默认提供“仅看通讯作者”与“全部作者”切换），所有统计均直接聚合自公开论文记录，不作主观加减分。"
            : "Leaderboards support filtering by organization or author (toggle between corresponding authors only and all listed authors). Scores are aggregated strictly from recorded public papers."}
        </p>
      </div>

      <div className="card">
        <h2 className="card-title">{lang === "zh" ? "Goldbach.tech 同构认证与当事人回应权" : "Goldbach.tech-Parity Auth & Right of Reply"}</h2>
        <p className="paper-meta" style={{ margin: "0 0 8px" }}>
          {lang === "zh"
            ? "为防止恶意灌水并保护线索贡献者身份透明度，投稿与公开回应采用与 Goldbach.tech 一致的登录机制：GitHub 设备码登录、GitHub Gist 一次性签名挑战、知乎 OAuth 2.0（可绑定 GitHub）以及 90 天 CLI 通行证。"
            : "To deter spam and maintain transparent attribution, submissions and replies mirror Goldbach.tech auth: GitHub Device Flow, GitHub Gist challenge proof, Zhihu OAuth 2.0 (+ GitHub linking), and 90-day CLI contributor passes."}
        </p>
        <p className="paper-meta" style={{ margin: 0 }}>
          {lang === "zh"
            ? "免责声明：本平台以 MIT 协议开源，仅汇总公开数据与可复现检测结果，不构成法律或机构处分结论。任何相关作者、机构或读者均可随时登录提交回应或更正链接。"
            : "Disclaimer: Released under the MIT License. OpenAudit Desk aggregates public records and reproducible scripts and does not replace formal institutional or publisher investigations. Authors, institutions, and readers may post documented responses at any time."}
        </p>
      </div>
    </div>
  );
}
