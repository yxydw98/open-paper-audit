export type Lang = "zh" | "en";

export const dict = {
  brand: { zh: "照妖镜", en: "OpenAudit Desk" },
  tagline: {
    zh: "公开、开源、双语的论文源数据取证与双模型交叉核验账本 — 照见数据原形",
    en: "Public, open-source, bilingual Source Data forensics & dual-model verification ledger",
  },
  navPapers: { zh: "核验目录", en: "Papers" },
  navOrgs: { zh: "机构榜单", en: "Organizations" },
  navAuthors: { zh: "作者榜单", en: "Authors" },
  navSubmit: { zh: "提交核验", en: "Submit" },
  navMethod: { zh: "核验方法", en: "Methodology" },
  signIn: { zh: "登录照妖镜", en: "Sign in" },
  signOut: { zh: "退出登录", en: "Sign out" },
  openSource: { zh: "MIT 开源", en: "MIT Open Source" },
  statsPapers: { zh: "已收录论文", en: "Audited Papers" },
  statsDual: { zh: "双模型确认", en: "Dual-Confirmed" },
  statsRetracted: { zh: "官方已撤稿", en: "Retracted" },
  statsEdNote: { zh: "编辑部关切", en: "Editor's Note" },
  statsOrgs: { zh: "涉及机构", en: "Organizations" },
  statsAuthors: { zh: "涉及作者", en: "Authors" },
  searchPlaceholder: {
    zh: "搜索标题、DOI、期刊、机构或作者…",
    en: "Search title, DOI, journal, organization, or author…",
  },
  filterAll: { zh: "全部", en: "All" },
  filterDual: { zh: "双模型确认", en: "Dual-Confirmed" },
  filterDisputed: { zh: "存在分歧", en: "Disputed" },
  filterPending: { zh: "待模型核验", en: "Pending LLM" },
  filterRetracted: { zh: "已撤稿", en: "Retracted" },
  filterEdNote: { zh: "编辑部关切", en: "Editor's Note" },
  filterBili: { zh: "B站 1732848825", en: "Bilibili 1732848825" },
  filterOther: { zh: "其他来源", en: "Other Sources" },
  colPaper: { zh: "论文与期刊", en: "Paper & Journal" },
  colOrgAuthor: { zh: "机构 / 作者", en: "Organization / Authors" },
  colJournalStatus: { zh: "期刊状态", en: "Journal Status" },
  colForensic: { zh: "取证分", en: "Forensic" },
  colDualModel: { zh: "双模型独立核验", en: "Dual-Model Audit" },
  colConsensus: { zh: "共识状态", en: "Consensus" },
  statusRetracted: { zh: "已撤稿", en: "Retracted" },
  statusEditorsNote: { zh: "编辑部关切", en: "Editor's Note" },
  statusEoc: { zh: "关注声明", en: "Expression of Concern" },
  statusCorrected: { zh: "已更正", en: "Corrected" },
  statusPublished: { zh: "已发表", en: "Published" },
  auditDualConfirmed: { zh: "双模型确认", en: "Dual-Confirmed" },
  auditDisputed: { zh: "存在分歧", en: "Disputed" },
  auditPendingLlm: { zh: "待模型核验", en: "Pending LLM" },
  auditScanning: { zh: "核验中…", en: "Scanning…" },
  auditNoIssues: { zh: "未发现异常", en: "No Issues" },
  verdictConfirmed: { zh: "确认问题", en: "Confirmed Issues" },
  verdictNeedsReview: { zh: "需人工复核", en: "Needs Review" },
  verdictNoIssues: { zh: "未见异常", en: "No Issues Found" },
  verdictError: { zh: "调用异常", en: "API Error" },
  modeSeeded: { zh: "初始基线记录", en: "Seeded Baseline" },
  modeLive: { zh: "实时 API 核验", en: "Live API" },
  modeCenterVerified: { zh: "核心组复核确认", en: "Center-Verified" },
  modeUnconfigured: { zh: "未配置密钥", en: "Awaiting Key" },
  communityReportsTitle: { zh: "社区 AI 核验报告（待核心组复核）", en: "Community AI Audit Reports" },
  reviewPending: { zh: "待核心组复核", en: "Pending Center Review" },
  reviewVerified: { zh: "核心组已核实", en: "Verified" },
  reviewRejected: { zh: "未采信 / 已驳回", en: "Rejected" },
  agentBarTitle: { zh: "用任意 AI 工具一键核验论文", en: "Audit Any Paper with Any AI Tool" },
  agentBarNote: {
    zh: "外部 AI 工具提交的报告默认标记为“待核心组复核”，经核心组成员复核后方可采信或晋升至官方双模型席位。",
    en: "Reports submitted by external AI tools enter Pending Center Review until independently verified by the OpenAudit Center Group.",
  },
  backToList: { zh: "← 返回核验目录", en: "← Back to ledger" },
  dualPanelTitle: { zh: "双模型独立核验（互不可见）", en: "Independent Dual-Model Verification" },
  forensicPanelTitle: { zh: "可复现源数据取证证据", en: "Reproducible Source Data Forensics" },
  reproduceCmd: { zh: "本地复现命令", en: "Reproduce locally" },
  reauditBtn: { zh: "重新运行双模型核验", en: "Re-run Dual-Model Audit" },
  replyTitle: { zh: "当事人回应与更正记录（Right of Reply）", en: "Right of Reply & Editorial Updates" },
  replySubmit: { zh: "提交公开回应", en: "Post Public Response" },
  replyPlaceholder: { zh: "请陈述基于公开证据的说明、原始数据核查进展或更正链接…", en: "Provide an evidence-based statement, raw-data review status, or correction link…" },
  orgRankingTitle: { zh: "机构风险与核验榜单", en: "Organization Leaderboard" },
  authorRankingTitle: { zh: "作者风险与核验榜单", en: "Author Leaderboard" },
  correspondingOnly: { zh: "仅看通讯作者", en: "Corresponding authors only" },
  allAuthors: { zh: "全部收录作者", en: "All listed authors" },
  rankFormulaNote: {
    zh: "综合权重分 = 撤稿数 × 30 + 编辑部关切数 × 20 + 双模型确认数 × 15 + 平均严重度 × 0.5",
    en: "Weighted Score = Retracted × 30 + Editor's Note × 20 + Dual-Confirmed × 15 + Avg Severity × 0.5",
  },
  submitTitle: { zh: "提交可疑论文进行自动核验", en: "Submit a Paper for Automated Audit" },
  submitSubtitle: {
    zh: "支持 DOI 或期刊直链，系统将自动执行确定性 XLSX 取证扫描，并并行调用 GPT-6.3 Astra (High) 与 Gemini Neon (High) 独立复核。",
    en: "Provide a DOI or journal URL. The server runs deterministic XLSX forensics, then evaluates the packet in parallel with GPT-6.3 Astra (High) and Gemini Neon (High).",
  },
  submitBtn: { zh: "提交并启动三阶段核验", en: "Submit & Run 3-Stage Audit" },
  authTitle: { zh: "登录照妖镜", en: "Sign in to OpenAudit Desk" },
  authSubtitle: {
    zh: "对齐 Goldbach.tech 登录架构：支持 GitHub 设备码、GitHub Gist 身份签名、知乎 OAuth（支持绑定 GitHub）及 CLI 通行证。",
    en: "Parity with Goldbach.tech auth: GitHub Device Flow, GitHub Gist proof, Zhihu OAuth (+ GitHub linking), and 90-day CLI contributor pass.",
  },
  noFindings: { zh: "暂无已记录的表格异常。", en: "No tabular anomalies recorded." },
  loading: { zh: "加载中…", en: "Loading…" },
  copy: { zh: "复制", en: "Copy" },
  copied: { zh: "已复制", en: "Copied" },
} as const;

export function t(key: keyof typeof dict, lang: Lang): string {
  return dict[key][lang];
}

export function statusLabel(status: string, lang: Lang): string {
  switch (status) {
    case "retracted": return t("statusRetracted", lang);
    case "editors_note": return t("statusEditorsNote", lang);
    case "expression_of_concern": return t("statusEoc", lang);
    case "corrected": return t("statusCorrected", lang);
    default: return t("statusPublished", lang);
  }
}

export function auditStatusLabel(status: string, lang: Lang): string {
  switch (status) {
    case "dual_confirmed": return t("auditDualConfirmed", lang);
    case "disputed": return t("auditDisputed", lang);
    case "scanning": return t("auditScanning", lang);
    case "no_issues_found": return t("auditNoIssues", lang);
    default: return t("auditPendingLlm", lang);
  }
}

export function verdictLabel(verdict: string, lang: Lang): string {
  switch (verdict) {
    case "confirmed_issues": return t("verdictConfirmed", lang);
    case "no_issues_found": return t("verdictNoIssues", lang);
    case "error": return t("verdictError", lang);
    default: return t("verdictNeedsReview", lang);
  }
}

export function modeLabel(mode: string, lang: Lang): string {
  switch (mode) {
    case "live_api": return t("modeLive", lang);
    case "center_verified": return t("modeCenterVerified", lang);
    case "seeded_baseline": return t("modeSeeded", lang);
    default: return t("modeUnconfigured", lang);
  }
}

export function reviewStatusLabel(status: string, lang: Lang): string {
  switch (status) {
    case "verified": return t("reviewVerified", lang);
    case "rejected": return t("reviewRejected", lang);
    default: return t("reviewPending", lang);
  }
}
