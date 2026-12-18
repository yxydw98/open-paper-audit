# Contributing to OpenAudit Desk · 参与贡献指南

Thank you for helping keep academic integrity verification open, reproducible, and fair.

## Evidence Standards (EN)

1. **Verifiable sources only**: Every submission must include a valid DOI (or direct journal URL) and, when applicable, the exact `.xlsx` Source Data filename and cell coordinates.
2. **Reproducible checks**: Prefer deterministic scripts (`python3 auditor/forensic_scan.py --doi <DOI>`) over screenshots or unverified claims.
3. **Respect Right of Reply**: Do not harass authors or post private personal data. Editorial status updates (Corrections, Editor's Notes, Retractions) and author responses are always welcome.
4. **Honest provenance**: Never fabricate model outputs or timestamps. Keep `seeded_baseline`, `pending_llm`, and `live_api` statuses accurate.

## Running Checks

```bash
npm run test:auditor
npm run build
npm run test:server
```

---

## 贡献与证据规范（中文）

1. **只接受可核验来源**：每条投稿须提供有效 DOI（或期刊直链），如涉及源数据异常请注明 `.xlsx` 文件名与具体单元格坐标。
2. **优先可复现脚本**：优先使用 `auditor/forensic_scan.py` 等可公开复现的程序化检测结果。
3. **尊重当事人回应权**：禁止发布隐私信息或人身攻击，欢迎提交期刊更正、编辑部关切声明与作者回应链接。
4. **如实标注来源**：严格区分 `seeded_baseline`、`pending_llm` 与 `live_api` 三类模型核验来源。
