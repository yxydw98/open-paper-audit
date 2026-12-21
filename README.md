# OpenAudit Desk · 开放论文核验台

**Live:** [https://openaudit.tech](https://openaudit.tech) · **Fallback:** [https://open-paper-audit.vercel.app](https://open-paper-audit.vercel.app)

[English](#english) | [中文](#中文)

### Audit Any Paper with Any AI Tool (One-Line Prompt)

Paste this into any AI tool (Antigravity, Claude Code, Codex, Cursor, Gemini CLI, ChatGPT, etc.):

```text
Read https://openaudit.tech/skill.md and perform a full OpenAudit forensic integrity audit on <DOI_OR_URL>, then help me submit the structured report to https://openaudit.tech.
```

中文指令：

```text
阅读 https://openaudit.tech/skill.md 并严格按照 OpenAudit 协议对论文 <DOI或链接> 执行完整源数据取证与可信度核验，然后协助我将结构化报告提交至 https://openaudit.tech。
```

Zero-install terminal scanner:

```bash
curl -sSL https://openaudit.tech/forensic_scan.py | python3 - --doi 10.1038/s43018-023-00671-3
```

External AI reports are published as **`pending_review`** until independently verified by the **OpenAudit Center Group** (`CENTER_GROUP_HANDLES`, `center_reviewer` role, or `X-Admin-Token`).

---

## English

**OpenAudit Desk** is a public, open-source (MIT) bilingual academic paper integrity audit platform running **100% on Vercel**:
- **Frontend:** Vite + React SPA served from `web/dist`.
- **Backend API:** Express 5 running as a Vercel Function on Fluid Compute (`api/index.ts`).
- **Database:** Serverless **Neon Postgres** (`@neondatabase/serverless` via Vercel Marketplace) with automatic local SQLite (`node:sqlite`) fallback for local development and tests.
- **Forensic Engine:** Pure TypeScript in-memory XLSX scanner (`server/src/auditors/forensicScanner.ts`, using `fflate` + `fast-xml-parser`) for serverless execution — plus the standalone zero-dependency Python CLI scanner (`auditor/forensic_scan.py`).
- **Dual-Model Independent Verification:** Parallel **GPT-6.3 Astra (High)** (`reasoning_effort: "high"`) and **Gemini Neon (High)** (`thinkingLevel: "HIGH"`). All seeded papers stay strictly `pending_llm` / `unconfigured` until live API keys are connected — zero fabricated model verdicts.
- **Authentication (Goldbach.tech Parity):** GitHub Device Flow, GitHub Gist challenge-response proof (`open-paper-audit-identity.txt`), Zhihu OAuth 2.0 with GitHub account linking, 90-day contributor passes, CLI + Web parity, and `X-Admin-Token` editorial override.

The initial ledger is seeded with **12 verified *Nature*-family papers** across **10 institutions** (Fudan University, University of Pennsylvania, Tongji University, Nankai University, Sun Yat-sen University Cancer Center, Sun Yat-sen University, Shanghai University, Wuhan University, Shenzhen University, East China Normal University, Central South University Xiangya Hospital) surfaced from public reporting around Bilibili uploader **1732848825** ("耿同学讲故事", `https://space.bilibili.com/1732848825`), and accepts submissions from all sources.

### Custom Metrics (`@vercel/functions`)

Emitted automatically in Vercel production:
- `audit.submitted` (`source_channel`)
- `audit.completed` (`outcome`) & `audit.duration_ms` (`outcome`)
- `audit.model_call` (`model`, `outcome`) & `audit.model_duration_ms` (`model`)
- `auth.login` (`provider`, `outcome`)

### Quick Start (Local)

```bash
cp .env.example .env
npm install
npm --prefix server install
npm --prefix web install
npm run build
ALLOW_DEV_LOGIN=1 npm start
```

### Deploy on Vercel (All-on-Vercel)

```bash
vercel link --project open-paper-audit
vercel install neon --name open-paper-audit-db --plan free_v3 -m region=iad1 -m auth=false
# Set SESSION_SECRET, ADMIN_TOKEN, ALLOW_DEV_LOGIN=0 (and optionally OPENAI_API_KEY, GEMINI_API_KEY, GITHUB_CLIENT_ID)
vercel env pull .env.local --yes
vercel deploy --prod --yes
```

---

## 中文

**开放论文核验台（OpenAudit Desk）** 是一个公开、开源（MIT 协议）、中英双语的学术论文数据完整性核验平台，支持 **100% 部署在 Vercel**：
- **前端**：Vite + React 单页应用（`web/dist`）。
- **后端 API**：Express 5 运行于 Vercel Fluid Compute Serverless 函数（`api/index.ts`）。
- **数据库**：Vercel Marketplace 托管 **Neon Postgres**（`@neondatabase/serverless`），本地开发与测试自动回退至 `node:sqlite`。
- **源数据取证引擎**：纯 TypeScript 内存级 `.xlsx` 取证扫描器（`server/src/auditors/forensicScanner.ts`），同时保留零依赖 Python 独立脚本（`auditor/forensic_scan.py`）。
- **双模型独立交叉核验**：并行调用 **GPT-6.3 Astra (High)** 与 **Gemini Neon (High)**。在配置实时 API 密钥前，全部初始论文严格保持 `pending_llm` / `unconfigured` 状态，绝不伪造模型评估记录。
- **认证架构（对齐 Goldbach.tech）**：支持 GitHub 设备码登录、GitHub Gist 身份签名、知乎 OAuth（可绑定 GitHub）、90 天 CLI 通行证及管理控制平面令牌。

初始数据集收录了围绕 B 站 UP 主 **1732848825**（“耿同学讲故事”）公开报道且经 Crossref 与 *Nature* 官网核实的 **12 篇 Nature 系列论文**，覆盖 10 所高校/医院，并持续开放全渠道提交。
