# OpenAudit Desk · 开放论文核验台

[English](#english) | [中文](#中文)

---

## English

**OpenAudit Desk** is a public, open-source (MIT) bilingual academic paper integrity audit platform. It pairs **reproducible, zero-dependency Source Data forensic scripts** with **independent dual-model verification** (**GPT-6.3 Astra High** + **Gemini Neon High**), tracks **organizations and authors** with transparent leaderboards, and implements the **authentication architecture of [Goldbach.tech](https://www.goldbach.tech)** (GitHub Device Flow, GitHub Gist challenge-response proof, Zhihu OAuth with GitHub linking, 90-day contributor passes, CLI + Web parity, and an admin control-plane token).

The initial ledger is seeded with 7 verified *Nature*-family papers discussed by Bilibili uploader **1732848825** ("耿同学讲故事", `https://space.bilibili.com/1732848825`), and accepts submissions from all sources (Bilibili, PubPeer, Retraction Watch, Zhihu, direct tips, and CLI).

### Architecture

1. **Stage 1 — Deterministic Source Data Forensics (`auditor/forensic_scan.py`)**: Zero-dependency Python 3 scanner checking Crossref metadata, live Nature editorial status (`Retracted`, `Editor's Note`, `Expression of Concern`, `Corrected`), and all `.xlsx` Source Data files for:
   - Live arithmetic / dragged Excel formulas (`=B40+0.1`, `=RAND()`, shared formulas)
   - Exact duplicate numeric blocks across unrelated panels/experiments
   - Constant-offset shifted series (`y - x = c`)
   - Shared multi-digit fractional fingerprints (e.g. `.075, .08, .98`)
   - IEEE 754 floating-point paste artifacts
   - Suspicious high Pearson correlation (`r > 0.96`) with near-constant offsets across unrelated cohorts
2. **Stage 2 — Independent Dual-Model Verification (`server/src/auditors/`)**:
   - **GPT-6.3 Astra (High)** (`reasoning_effort: "high"`)
   - **Gemini Neon (High)** (`thinkingLevel: "HIGH"`)
   - Both models evaluate the forensic evidence packet in parallel without seeing each other's output.
3. **Stage 3 — Transparent Consensus & Provenance**:
   - `dual_confirmed`: Both models confirm substantive integrity issues.
   - `disputed`: Models disagree on verdict — flagged for human editorial review.
   - `pending_llm`: Deterministic forensic scan complete; awaiting API keys for live dual-model evaluation.
   - Seeded baseline records explicitly carry `audit_mode: "seeded_baseline"` so they are never confused with live API runs (`live_api`).

### Authentication (Goldbach.tech Parity)

- **GitHub Device Flow** (`POST /api/auth/github/device/start` & `/poll`) — issues both an `HttpOnly` cookie and a 90-day contributor pass for CLI use.
- **GitHub Gist Challenge-Response** (`POST /api/auth/github/gist/challenge` & `/verify`) — no OAuth client secret required; user publishes a one-time challenge gist named `open-paper-audit-identity.txt`.
- **Zhihu OAuth 2.0 + GitHub Account Linking** (`GET /api/auth/zhihu/login`, `/callback`, `POST /api/auth/zhihu/link-github`).
- **Admin Control-Plane Token** (`X-Admin-Token` header for `PATCH /api/admin/papers/:id/status`).
- **Local Dev Demo Login** (`POST /api/auth/dev/login`) — strictly gated behind `ALLOW_DEV_LOGIN=1`.

### Quick Start

```bash
cp .env.example .env
# Install server and web dependencies
npm --prefix server install
npm --prefix web install

# Build backend + frontend
npm run build

# Seed the 7 verified Bilibili-1732848825 papers and start the server
ALLOW_DEV_LOGIN=1 npm start
```

Open `http://localhost:8787` (add `?lang=zh` or `?lang=en` to switch language).

### Zero-Dependency CLI (`cli/audit_cli.py`)

```bash
python3 cli/audit_cli.py --site http://localhost:8787 list
python3 cli/audit_cli.py --site http://localhost:8787 rankings --kind orgs
python3 cli/audit_cli.py scan --doi 10.1038/s43018-023-00671-3
python3 cli/audit_cli.py auth --method gist --handle <your-github-handle>
python3 cli/audit_cli.py submit --doi 10.1038/xxxxx --source pubpeer --source-url https://pubpeer.com/...
```

### Tests

```bash
npm run test:auditor   # Python forensic scanner unit tests
npm run test:server    # Backend auth, submission, rankings & API tests
npm run build:web      # TypeScript + Vite production build
```

---

## 中文

**开放论文核验台（OpenAudit Desk）** 是一个公开、开源（MIT 协议）、中英双语的学术论文数据完整性核验平台。项目参考并对齐 [Goldbach.tech](https://www.goldbach.tech) 的登录认证架构（GitHub 设备码登录、GitHub Gist 挑战签名认证、知乎 OAuth 与 GitHub 账号绑定、90 天贡献者通行证、Web 与 CLI 同构及管理控制平面令牌），结合**可复现的零依赖原始数据取证脚本**与**双模型独立核验**（**GPT-6.3 Astra High** + **Gemini Neon High**），提供透明的**机构榜单与作者榜单**。

初始数据收录了 B 站 UP 主 **1732848825**（“耿同学讲故事”，`https://space.bilibili.com/1732848825`）公开讨论且经 Crossref/Nature 页面核实的 7 篇 Nature 系列论文，并支持来自任意渠道（B 站、PubPeer、Retraction Watch、知乎、直接投稿、CLI）的新线索提交。

### 三阶段核验流程

1. **第一阶段：确定性原始数据取证（`auditor/forensic_scan.py`）**：自动拉取 Crossref 元数据、Nature 实时编辑状态与全部 `.xlsx` Source Data，检测残留计算公式、跨组完全重复数据块、等差平移复制、异常小数指纹、IEEE 754 粘贴公式浮点尾数以及无关联队列的异常高相关性。
2. **第二阶段：双模型独立交叉核验**：并行调用 **GPT-6.3 Astra (High)** 与 **Gemini Neon (High)**，互不可见地审查同一份取证证据包并输出中英双语结论。
3. **第三阶段：共识判定与公开留痕**：严格区分 `live_api`（实时 API 核验）、`seeded_baseline`（基于已核实取证记录的初始基线）与 `pending_llm`（待配置模型密钥）。所有论文支持作者与读者实名登录提交**回应与更正记录（Right of Reply）**。

### 快速启动

```bash
cp .env.example .env
npm --prefix server install
npm --prefix web install
npm run build
ALLOW_DEV_LOGIN=1 npm start
```

访问 `http://localhost:8787` 即可使用（支持右上角中英切换或 `?lang=zh` / `?lang=en`）。

### 免责声明与开源许可

本平台仅展示基于公开论文、公开 Source Data、期刊官方声明及可复现计算脚本形成的客观核验记录，不替代机构或期刊的正式调查结论。涉及当事人享有平等的公开回应权（Right of Reply）。本项目以 **MIT License** 开源。
