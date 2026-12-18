import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";
import { createApp } from "../index.js";
import { seedDatabase } from "../seed.js";

describe("OpenAudit Desk API", () => {
  let baseUrl = "";
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let contributorPass = "";
  const db = openDatabase(":memory:");
  const cfg = loadConfig({
    dbPath: ":memory:",
    allowDevLogin: true,
    adminToken: "test-admin-secret-123",
  });

  before(() => {
    seedDatabase(db, cfg.seedPath);
    const app = createApp(cfg, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(() => {
    server.close();
    db.close();
  });

  it("GET /api/health returns service status and model slots", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as Record<string, unknown>;
    assert.equal(data.ok, true);
    assert.equal(data.service, "open-paper-audit");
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

  it("accepts authenticated paper submission (skip_network) and supports right-of-reply & rankings", async () => {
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

    // Check detail endpoint
    const det = await fetch(`${baseUrl}/api/papers/${subData.paper_id}`);
    assert.equal(det.status, 200);
    const detData = (await det.json()) as { doi: string; model_audits: Array<{ model_slot: string }> };
    assert.equal(detData.doi, "10.1038/s99999-026-00001-x");
    assert.equal(detData.model_audits.length, 2);

    // Submit right-of-reply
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

    // Check rankings
    const orgs = await fetch(`${baseUrl}/api/rankings/organizations`);
    assert.equal(orgs.status, 200);
    const orgsData = (await orgs.json()) as { items: Array<{ name_en: string }> };
    assert.ok(orgsData.items.length >= 1);

    const auths = await fetch(`${baseUrl}/api/rankings/authors`);
    assert.equal(auths.status, 200);
    const authsData = (await auths.json()) as { items: Array<{ name_en: string }> };
    assert.ok(authsData.items.length >= 1);

    // Admin status override requires valid X-Admin-Token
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
});
