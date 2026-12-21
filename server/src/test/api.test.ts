import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { strToU8, zipSync } from "fflate";
import { analyzeXlsxBundle, computeForensicScore } from "../auditors/forensicScanner.js";
import { loadConfig } from "../config.js";
import { initSchema, openDatabase, type DbClient } from "../db.js";
import { createApp } from "../index.js";
import { seedDatabase } from "../seed.js";

function makeSyntheticXlsx(cellsXml: string): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        "</Types>"
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        "</Relationships>"
    ),
    "xl/workbook.xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        "</Relationships>"
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        `<sheetData>${cellsXml}</sheetData></worksheet>`
    ),
  });
}

describe("Pure-TS XLSX Forensic Scanner", () => {
  it("detects live formulas, duplicates, constant offsets, and fractional fingerprints", () => {
    const xml =
      '<row r="1">' +
      '<c r="B1"><v>24.2</v></c>' +
      '<c r="C1"><f>B1+0.1</f><v>24.3</v></c>' +
      '<c r="D1"><f t="shared" si="0"/><v>24.4</v></c>' +
      '<c r="E1"><f>TTEST(A1:A5,B1:B5,2,2)</f><v>0.012</v></c>' +
      '<c r="G1"><v>35</v></c><c r="I1"><v>35</v></c><c r="K1"><v>45</v></c>' +
      "</row>" +
      '<row r="2"><c r="G2"><v>20</v></c><c r="I2"><v>20</v></c><c r="K2"><v>30</v></c></row>' +
      '<row r="3"><c r="G3"><v>56</v></c><c r="I3"><v>56</v></c><c r="K3"><v>66</v></c></row>' +
      '<row r="4"><c r="G4"><v>52</v></c><c r="I4"><v>52</v></c><c r="K4"><v>62</v></c></row>';
    const bytes = makeSyntheticXlsx(xml);
    const findings = analyzeXlsxBundle([{ fileName: "test.xlsx", label: "ED Fig. 9g", bytes }]);
    const cats = findings.map((f) => f.category);
    assert.ok(cats.includes("live_formula"));
    assert.ok(cats.includes("statistical_formula"));
    assert.ok(cats.includes("exact_duplicate_block"));
    assert.ok(cats.includes("constant_offset_shift"));
    assert.ok(computeForensicScore(findings) >= 60);
  });
});

describe("OpenAudit Desk API (async DbClient)", () => {
  let baseUrl = "";
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let contributorPass = "";
  let db: DbClient;
  const cfg = loadConfig({
    databaseUrl: "",
    dbPath: ":memory:",
    allowDevLogin: true,
    adminToken: "test-admin-secret-123",
  });

  before(async () => {
    db = await openDatabase({ databaseUrl: "", dbPath: ":memory:" });
    await initSchema(db);
    await seedDatabase(db, cfg.seedPath);
    const app = createApp(cfg, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    server.close();
    await db.close();
  });

  it("GET /api/health returns service status, db_driver, and 12 seeded papers", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { ok: boolean; db_driver: string; papers_count: number };
    assert.equal(data.ok, true);
    assert.equal(data.db_driver, "sqlite");
    assert.equal(data.papers_count, 12);
  });

  it("all seeded papers have strict pending_llm / unconfigured model cards", async () => {
    const res = await fetch(`${baseUrl}/api/papers`);
    const data = (await res.json()) as {
      items: Array<{ audit_status: string; model_summaries: Array<{ audit_mode: string }> }>;
    };
    assert.equal(data.items.length, 12);
    for (const p of data.items) {
      assert.equal(p.audit_status, "pending_llm");
      for (const m of p.model_summaries) {
        assert.equal(m.audit_mode, "unconfigured");
      }
    }
  });

  it("GET /api/frontend/account returns Goldbach-parity cache headers", async () => {
    const res = await fetch(`${baseUrl}/api/frontend/account?lang=zh`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("vary"), "Cookie");
    const data = (await res.json()) as { authenticated: boolean; methods: Record<string, boolean> };
    assert.equal(data.authenticated, false);
    assert.equal(data.methods.github_gist, true);
    assert.equal(data.methods.dev_login, true);
  });

  it("POST /api/auth/github/gist/challenge generates valid challenge text", async () => {
    const res = await fetch(`${baseUrl}/api/auth/github/gist/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle: "alice-research" }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { challenge_id: string; filename: string; proof_text: string };
    assert.ok(data.challenge_id.length > 10);
    assert.equal(data.filename, "open-paper-audit-identity.txt");
    assert.ok(data.proof_text.includes("@alice-research"));
  });

  it("POST /api/auth/dev/login issues 90-day contributor pass and authenticates account endpoint", async () => {
    const res = await fetch(`${baseUrl}/api/auth/dev/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle: "tester-gh", display_name: "Tester" }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { contributor_pass: string; user: { handle: string } };
    assert.ok(data.contributor_pass.length > 20);
    assert.equal(data.user.handle, "tester-gh");
    contributorPass = data.contributor_pass;

    const acc = await fetch(`${baseUrl}/api/frontend/account?lang=en`, {
      headers: { Authorization: `Bearer ${contributorPass}` },
    });
    const accData = (await acc.json()) as { authenticated: boolean; user: { handle: string } };
    assert.equal(accData.authenticated, true);
    assert.equal(accData.user.handle, "tester-gh");
  });

  it("rejects unauthenticated paper submissions", async () => {
    const res = await fetch(`${baseUrl}/api/papers/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ doi: "10.1038/s99999-999-99999-9" }),
    });
    assert.equal(res.status, 401);
  });

  it("accepts authenticated paper submission (skip_network), reply, rankings, and admin override", async () => {
    const sub = await fetch(`${baseUrl}/api/papers/submit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${contributorPass}`,
      },
      body: JSON.stringify({
        doi: "10.1038/s99999-026-00001-x",
        title: "Test Submission Paper",
        journal: "Nature Test",
        organization: "Example University",
        author: "Dr. Example",
        source_channel: "pubpeer",
        notes: "Test notes for integration test",
        skip_network: true,
        sync: true,
      }),
    });
    assert.equal(sub.status, 201);
    const subData = (await sub.json()) as { paper_id: number; paper: { audit_status: string } };
    assert.equal(subData.paper.audit_status, "pending_llm");

    const det = await fetch(`${baseUrl}/api/papers/${subData.paper_id}`);
    assert.equal(det.status, 200);
    const detData = (await det.json()) as { doi: string; model_audits: Array<{ model_slot: string }> };
    assert.equal(detData.doi, "10.1038/s99999-026-00001-x");
    assert.equal(detData.model_audits.length, 2);

    const rep = await fetch(`${baseUrl}/api/papers/${subData.paper_id}/reply`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${contributorPass}`,
      },
      body: JSON.stringify({
        affiliation: "Example University",
        statement: "Raw data verification is currently underway by the ethics office.",
      }),
    });
    assert.equal(rep.status, 201);

    const orgs = await fetch(`${baseUrl}/api/rankings/organizations`);
    assert.equal(orgs.status, 200);
    const orgsData = (await orgs.json()) as { items: Array<{ name_en: string }> };
    assert.ok(orgsData.items.length >= 10);

    const auths = await fetch(`${baseUrl}/api/rankings/authors`);
    assert.equal(auths.status, 200);
    const authsData = (await auths.json()) as { items: Array<{ name_en: string }> };
    assert.ok(authsData.items.length >= 10);

    const badAdmin = await fetch(`${baseUrl}/api/admin/papers/${subData.paper_id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": "wrong" },
      body: JSON.stringify({ journal_status: "editors_note" }),
    });
    assert.equal(badAdmin.status, 403);

    const okAdmin = await fetch(`${baseUrl}/api/admin/papers/${subData.paper_id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": "test-admin-secret-123" },
      body: JSON.stringify({ journal_status: "editors_note" }),
    });
    assert.equal(okAdmin.status, 200);
  });

  it("supports community AI agent reporting, Center Group review/promotion, and role delegation", async () => {
    // 1. Existing paper: submit via POST /api/agent/report -> pending_review, does NOT change audit_status
    const existingList = (await (await fetch(`${baseUrl}/api/papers`)).json()) as {
      items: Array<{ id: number; doi: string; audit_status: string }>;
    };
    const targetPaper = existingList.items[0];
    assert.equal(targetPaper.audit_status, "pending_llm");

    const rep1Res = await fetch(`${baseUrl}/api/agent/report`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${contributorPass}`,
      },
      body: JSON.stringify({
        doi: targetPaper.doi,
        tool_name: "Claude Code",
        model_name: "claude-sonnet-4",
        verdict: "confirmed_issues",
        confidence: 0.91,
        severity_score: 88,
        summary_en: "Reproduced live arithmetic formulas and duplicated blocks in Source Data sheets.",
        summary_zh: "在源数据表格中复现了残留计算公式与重复数值区块。",
        key_findings: ["Sheet1 C1:D5 contains live formulas"],
        evidence: { forensic_score: 88 },
      }),
    });
    assert.equal(rep1Res.status, 201);
    const rep1Data = (await rep1Res.json()) as {
      paper_id: number;
      paper_created: boolean;
      paper_url: string;
      report: { id: number; review_status: string };
    };
    assert.equal(rep1Data.paper_id, targetPaper.id);
    assert.equal(rep1Data.paper_created, false);
    assert.ok(rep1Data.paper_url.includes(`?paper=${targetPaper.id}`));
    assert.equal(rep1Data.report.review_status, "pending_review");

    // Verify official paper audit_status is STILL pending_llm
    const afterSubPaper = (await (await fetch(`${baseUrl}/api/papers/${targetPaper.id}`)).json()) as {
      audit_status: string;
      community_reports: Array<{ id: number; review_status: string }>;
    };
    assert.equal(afterSubPaper.audit_status, "pending_llm");
    assert.equal(afterSubPaper.community_reports.length, 1);

    // 2. New paper via POST /api/agent/report (skip_network + sync)
    const rep2Res = await fetch(`${baseUrl}/api/agent/report`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${contributorPass}`,
      },
      body: JSON.stringify({
        doi: "10.1038/s99999-026-00099-z",
        title: "New Community Reported Paper",
        tool_name: "Antigravity",
        model_name: "gemini-neon-high",
        verdict: "confirmed_issues",
        confidence: 0.87,
        severity_score: 82,
        summary_en: "Detected duplicated data series across two separate experimental panels.",
        summary_zh: "在两个独立实验面板间检测到完全重复的数据序列。",
        skip_network: true,
        sync: true,
      }),
    });
    assert.equal(rep2Res.status, 201);
    const rep2Data = (await rep2Res.json()) as { paper_id: number; paper_created: boolean; report: { id: number } };
    assert.equal(rep2Data.paper_created, true);

    // 3. GET /api/audit-reports?review_status=pending_review lists both
    const pendingRes = (await (await fetch(`${baseUrl}/api/audit-reports?review_status=pending_review`)).json()) as {
      items: Array<{ id: number; review_status: string }>;
    };
    assert.ok(pendingRes.items.some((r) => r.id === rep1Data.report.id));
    assert.ok(pendingRes.items.some((r) => r.id === rep2Data.report.id));

    // 4. Normal contributor CANNOT review reports (403)
    const forbiddenRev = await fetch(`${baseUrl}/api/audit-reports/${rep1Data.report.id}/review`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${contributorPass}`,
      },
      body: JSON.stringify({ review_status: "verified" }),
    });
    assert.equal(forbiddenRev.status, 403);

    // 5. Center Group reviewer (default handle yxydw98) verifies & promotes report 1 -> gpt_astra_high
    const centerLogin = (await (
      await fetch(`${baseUrl}/api/auth/dev/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle: "yxydw98", display_name: "Center Lead" }),
      })
    ).json()) as { contributor_pass: string; user: { is_center_reviewer?: boolean } };
    const centerAcc = (await (
      await fetch(`${baseUrl}/api/frontend/account?lang=en`, {
        headers: { Authorization: `Bearer ${centerLogin.contributor_pass}` },
      })
    ).json()) as { user: { is_center_reviewer: boolean } };
    assert.equal(centerAcc.user.is_center_reviewer, true);

    const promote1 = await fetch(`${baseUrl}/api/audit-reports/${rep1Data.report.id}/review`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${centerLogin.contributor_pass}`,
      },
      body: JSON.stringify({
        review_status: "verified",
        review_note: "Independently reproduced on Source Data XLSX.",
        promote_slot: "gpt_astra_high",
      }),
    });
    assert.equal(promote1.status, 200);
    const promote1Data = (await promote1.json()) as { report: { review_status: string; promoted_slot: string } };
    assert.equal(promote1Data.report.review_status, "verified");
    assert.equal(promote1Data.report.promoted_slot, "gpt_astra_high");

    // 6. Delegate role to tester-gh via admin endpoint, then tester-gh attaches & promotes second slot -> dual_confirmed
    const roleRes = await fetch(`${baseUrl}/api/admin/users/tester-gh/role`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": "test-admin-secret-123" },
      body: JSON.stringify({ role: "center_reviewer" }),
    });
    assert.equal(roleRes.status, 200);

    const rep1b = (await (
      await fetch(`${baseUrl}/api/papers/${targetPaper.id}/audit-reports`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${contributorPass}`,
        },
        body: JSON.stringify({
          tool_name: "Codex",
          model_name: "gemini-neon-high",
          verdict: "confirmed_issues",
          confidence: 0.89,
          severity_score: 84,
          summary_en: "Second independent audit confirming the same Source Data issues.",
          summary_zh: "第二份独立核验报告确认了相同的源数据问题。",
        }),
      })
    ).json()) as { report: { id: number } };

    const promote2 = await fetch(`${baseUrl}/api/audit-reports/${rep1b.report.id}/review`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${contributorPass}`,
      },
      body: JSON.stringify({
        review_status: "verified",
        review_note: "Confirmed second slot.",
        promote_slot: "gemini_neon_high",
      }),
    });
    assert.equal(promote2.status, 200);

    const finalPaper = (await (await fetch(`${baseUrl}/api/papers/${targetPaper.id}`)).json()) as {
      audit_status: string;
      consensus_severity: number;
      model_audits: Array<{ model_slot: string; audit_mode: string }>;
    };
    assert.equal(finalPaper.audit_status, "dual_confirmed");
    assert.equal(finalPaper.consensus_severity, 86);
    assert.ok(finalPaper.model_audits.every((m) => m.audit_mode === "center_verified"));
  });
});
