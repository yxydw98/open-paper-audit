import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { metric, waitUntil } from "@vercel/functions";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import {
  checkAdminToken,
  clearSessionCookie,
  createGistChallenge,
  createSession,
  getAuthFromRequest,
  isCenterReviewer,
  isValidGithubHandle,
  pollGithubDeviceFlow,
  revokeRequestSession,
  sameOriginCheck,
  setSessionCookie,
  startGithubDeviceFlow,
  upsertUser,
  verifyGistChallenge,
} from "./auth.js";
import { computeConsensus, executeAuditPipeline, persistModelAudit } from "./auditors/pipeline.js";
import type { AuditMode, ModelAuditResult, ModelVerdict } from "./auditors/types.js";
import { loadConfig, type AppConfig } from "./config.js";
import { initSchema, openDatabase, slugify, type DbClient } from "./db.js";
import { getAuthorRankings, getOrgRankings } from "./rankings.js";
import { seedDatabase } from "./seed.js";

const DOI_RE = /10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i;

function normalizeDoi(input: string): string | null {
  const trimmed = input.trim();
  const m = trimmed.match(DOI_RE);
  return m ? m[0].replace(/[.,;)\]]+$/, "") : null;
}

export function createApp(cfg: AppConfig, db: DbClient) {
  const app = express();

  // Memory-only storage: zero local disk writes (Vercel serverless safe, <=4 MB limit)
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 4 * 1024 * 1024, files: 4 },
    fileFilter: (_req, file, cb) => {
      if (file.originalname.toLowerCase().endsWith(".xlsx")) cb(null, true);
      else cb(new Error("Only .xlsx files are supported"));
    },
  });

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "2mb" }));

  const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = await getAuthFromRequest(req, db);
      if (!auth.user) {
        res.status(401).json({ error: "authentication_required" });
        return;
      }
      if (auth.via === "cookie" && req.method !== "GET" && req.method !== "HEAD" && !sameOriginCheck(req, cfg)) {
        res.status(403).json({ error: "cross_origin_forbidden" });
        return;
      }
      (req as Request & { user?: typeof auth.user }).user = auth.user;
      next();
    } catch (err) {
      next(err);
    }
  };

  // --- Health ---
  app.get("/api/health", async (_req, res) => {
    const row = await db.queryOne<{ c: number | string }>("SELECT COUNT(*) AS c FROM papers");
    res.json({
      ok: true,
      service: "open-paper-audit",
      db_driver: db.driver,
      papers_count: Number(row?.c ?? 0),
      models: {
        gpt_astra: { id: cfg.gptAstraModel, reasoning_effort: cfg.gptAstraReasoningEffort, configured: Boolean(cfg.openaiApiKey) },
        gemini_neon: { id: cfg.geminiNeonModel, thinking_level: cfg.geminiNeonThinkingLevel, configured: Boolean(cfg.geminiApiKey) },
      },
      auth: {
        github_device: Boolean(cfg.githubClientId),
        github_gist: true,
        zhihu_oauth: Boolean(cfg.zhihuClientId && cfg.zhihuClientSecret),
        dev_login: cfg.allowDevLogin,
      },
      agent_skill_url: `${cfg.appOrigin}/skill.md`,
      center_review_enabled: true,
    });
  });

  // --- Goldbach.tech-parity Account Endpoint ---
  app.get("/api/frontend/account", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Vary", "Cookie");
    const lang = req.query.lang === "en" ? "en" : "zh";
    const { user } = await getAuthFromRequest(req, db);
    res.json({
      authenticated: Boolean(user),
      label: user ? user.display_name : lang === "zh" ? "登录核验台" : "Sign in",
      user: user
        ? {
            id: user.id,
            handle: user.handle,
            name: user.display_name,
            avatar_url: user.avatar_url,
            provider: user.provider,
            github_handle: user.github_handle,
            zhihu_name: user.zhihu_name,
            role: user.role,
            is_center_reviewer: isCenterReviewer(user, cfg),
          }
        : null,
      methods: {
        github_device: Boolean(cfg.githubClientId),
        github_gist: true,
        zhihu_oauth: Boolean(cfg.zhihuClientId && cfg.zhihuClientSecret),
        dev_login: cfg.allowDevLogin,
      },
    });
  });

  // --- Auth: GitHub Device Flow (Goldbach.tech parity) ---
  app.post("/api/auth/github/device/start", async (req, res) => {
    const handle = String(req.body?.handle ?? "").trim();
    if (!isValidGithubHandle(handle)) {
      res.status(400).json({ error: "invalid_github_handle" });
      return;
    }
    const result = await startGithubDeviceFlow(db, cfg, handle);
    if (!result.ok) {
      metric("auth.login", 1, { provider: "github_device", outcome: "error" });
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post("/api/auth/github/device/poll", async (req, res) => {
    const ticket = String(req.body?.ticket ?? "").trim();
    if (!ticket) {
      res.status(400).json({ error: "missing_ticket" });
      return;
    }
    const result = await pollGithubDeviceFlow(db, cfg, ticket);
    if (result.state === "error") {
      metric("auth.login", 1, { provider: "github_device", outcome: "error" });
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (result.state === "pending") {
      res.json({ state: "pending", interval: result.interval });
      return;
    }
    metric("auth.login", 1, { provider: "github_device", outcome: "success" });
    setSessionCookie(res, result.contributor_pass, result.expires_at, isSecureRequest(req, cfg));
    res.json(result);
  });

  // --- Auth: GitHub Gist Challenge-Response ---
  app.post("/api/auth/github/gist/challenge", async (req, res) => {
    const handle = String(req.body?.handle ?? "").trim();
    if (!isValidGithubHandle(handle)) {
      res.status(400).json({ error: "invalid_github_handle" });
      return;
    }
    const purpose = req.body?.purpose === "zhihu_link" ? "zhihu_link" : "contributor_auth";
    const { user } = await getAuthFromRequest(req, db);
    const out = await createGistChallenge(db, handle, purpose, purpose === "zhihu_link" && user ? user.id : null);
    res.json(out);
  });

  app.post("/api/auth/github/gist/verify", async (req, res) => {
    const challengeId = String(req.body?.challenge_id ?? "").trim();
    const gistUrl = String(req.body?.gist_url ?? "").trim();
    if (!challengeId || !gistUrl) {
      res.status(400).json({ error: "missing_fields" });
      return;
    }
    const verified = await verifyGistChallenge(db, challengeId, gistUrl);
    if (!verified.ok) {
      metric("auth.login", 1, { provider: "github_gist", outcome: "error" });
      res.status(verified.status).json({ error: verified.error });
      return;
    }
    let user;
    if (verified.purpose === "zhihu_link" && verified.linkUserId) {
      await db.run("UPDATE users SET github_uid = ?, github_handle = ? WHERE id = ?", [
        verified.githubUid, verified.handle, verified.linkUserId,
      ]);
      user = await db.queryOne(
        "SELECT id, handle, display_name, avatar_url, provider, github_handle, zhihu_name, role FROM users WHERE id = ?",
        [verified.linkUserId]
      );
    } else {
      user = await upsertUser(db, {
        handle: verified.handle,
        displayName: verified.handle,
        avatarUrl: verified.avatarUrl,
        provider: "github_gist",
        githubUid: verified.githubUid,
        githubHandle: verified.handle,
      });
    }
    const userId = Number((user as { id: number }).id);
    const { token, expiresAt } = await createSession(db, userId, "contributor_pass");
    metric("auth.login", 1, { provider: "github_gist", outcome: "success" });
    setSessionCookie(res, token, expiresAt, isSecureRequest(req, cfg));
    res.json({ user, contributor_pass: token, expires_at: expiresAt });
  });

  // --- Auth: Zhihu OAuth 2.0 (+ GitHub Linking) ---
  app.get("/api/auth/zhihu/login", async (_req, res) => {
    if (!cfg.zhihuClientId || !cfg.zhihuClientSecret) {
      res.status(503).json({ error: "zhihu_oauth_not_configured" });
      return;
    }
    const state = crypto.randomBytes(16).toString("hex");
    const now = Math.floor(Date.now() / 1000);
    await db.run(
      "INSERT INTO auth_challenges (id, kind, challenge, expires_at, consumed) VALUES (?, 'zhihu_oauth', ?, ?, 0)",
      [state, state, now + 600]
    );
    const params = new URLSearchParams({
      response_type: "code",
      client_id: cfg.zhihuClientId,
      redirect_uri: cfg.zhihuRedirectUri,
      state,
    });
    res.setHeader("Referrer-Policy", "no-referrer");
    res.redirect(`https://openapi.zhihu.com/oauth2/authorize?${params.toString()}`);
  });

  app.get("/api/auth/zhihu/callback", async (req, res) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    const code = String(req.query.code ?? "");
    const state = String(req.query.state ?? "");
    if (!code || !state || !cfg.zhihuClientId || !cfg.zhihuClientSecret) {
      res.redirect("/?auth_error=zhihu_invalid_callback");
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const row = await db.queryOne(
      "SELECT id FROM auth_challenges WHERE id = ? AND kind = 'zhihu_oauth' AND consumed = 0 AND expires_at > ?",
      [state, now]
    );
    if (!row) {
      res.redirect("/?auth_error=zhihu_state_invalid");
      return;
    }
    await db.run("UPDATE auth_challenges SET consumed = 1 WHERE id = ?", [state]);
    try {
      const tokenResp = await fetch("https://openapi.zhihu.com/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: cfg.zhihuClientId,
          client_secret: cfg.zhihuClientSecret,
          redirect_uri: cfg.zhihuRedirectUri,
        }).toString(),
      });
      const tok = (await tokenResp.json()) as { access_token?: string };
      if (!tok.access_token) throw new Error("missing access token");
      const profResp = await fetch("https://openapi.zhihu.com/people/self", {
        headers: { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json" },
      });
      const prof = (await profResp.json()) as { id?: string; name?: string; avatar_url?: string };
      const uid = String(prof.id ?? state.slice(0, 8));
      const user = await upsertUser(db, {
        handle: `zhihu-${uid}`,
        displayName: prof.name || `Zhihu #${uid}`,
        avatarUrl: prof.avatar_url ?? null,
        provider: "zhihu",
        zhihuUid: uid,
        zhihuName: prof.name || `Zhihu #${uid}`,
      });
      const { token, expiresAt } = await createSession(db, user.id, "cookie");
      metric("auth.login", 1, { provider: "zhihu", outcome: "success" });
      setSessionCookie(res, token, expiresAt, isSecureRequest(req, cfg));
      res.redirect("/?auth=ok");
    } catch {
      metric("auth.login", 1, { provider: "zhihu", outcome: "error" });
      res.redirect("/?auth_error=zhihu_exchange_failed");
    }
  });

  app.post("/api/auth/zhihu/link-github", requireAuth, async (req, res) => {
    const authUser = (req as Request & { user: { id: number } }).user;
    const challengeId = String(req.body?.challenge_id ?? "").trim();
    const gistUrl = String(req.body?.gist_url ?? "").trim();
    const verified = await verifyGistChallenge(db, challengeId, gistUrl);
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }
    await db.run("UPDATE users SET github_uid = ?, github_handle = ? WHERE id = ?", [
      verified.githubUid, verified.handle, authUser.id,
    ]);
    const updated = await db.queryOne(
      "SELECT id, handle, display_name, avatar_url, provider, github_handle, zhihu_name, role FROM users WHERE id = ?",
      [authUser.id]
    );
    res.json({ user: updated });
  });

  // --- Auth: Local Dev Demo Sign-in (STRICTLY gated by ALLOW_DEV_LOGIN=1) ---
  app.post("/api/auth/dev/login", async (req, res) => {
    if (!cfg.allowDevLogin) {
      res.status(404).json({ error: "dev_login_disabled" });
      return;
    }
    const rawHandle = String(req.body?.handle ?? "demo-auditor").trim();
    const handle = slugify(rawHandle) || "demo-auditor";
    const displayName = String(req.body?.display_name ?? rawHandle).trim() || "Demo Auditor";
    const user = await upsertUser(db, {
      handle,
      displayName,
      provider: "dev",
      githubHandle: handle,
    });
    const { token, expiresAt } = await createSession(db, user.id, "contributor_pass");
    metric("auth.login", 1, { provider: "dev", outcome: "success" });
    setSessionCookie(res, token, expiresAt, isSecureRequest(req, cfg));
    res.json({ user, contributor_pass: token, expires_at: expiresAt });
  });

  app.post("/api/auth/logout", async (req, res) => {
    await revokeRequestSession(req, db);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // --- Stats Ledger ---
  app.get("/api/stats", async (_req, res) => {
    const totals = (await db.queryOne<Record<string, number | string>>(`
      SELECT
        COUNT(*) AS total_papers,
        COUNT(CASE WHEN audit_status = 'dual_confirmed' THEN 1 END) AS dual_confirmed,
        COUNT(CASE WHEN journal_status = 'retracted' THEN 1 END) AS retracted,
        COUNT(CASE WHEN journal_status IN ('editors_note', 'expression_of_concern') THEN 1 END) AS editors_note,
        COUNT(CASE WHEN journal_status = 'corrected' THEN 1 END) AS corrected,
        COUNT(CASE WHEN audit_status = 'pending_llm' THEN 1 END) AS pending_llm,
        COUNT(CASE WHEN audit_status = 'disputed' THEN 1 END) AS disputed,
        COALESCE(ROUND(AVG(forensic_score), 1), 0) AS avg_forensic_score
      FROM papers
    `)) ?? {};
    const orgCount = await db.queryOne<{ c: number | string }>("SELECT COUNT(DISTINCT organization_id) AS c FROM paper_organizations");
    const authorCount = await db.queryOne<{ c: number | string }>("SELECT COUNT(DISTINCT author_id) AS c FROM paper_authors");
    const findingCount = await db.queryOne<{ c: number | string }>("SELECT COUNT(*) AS c FROM forensic_findings");
    const reportCounts = (await db.queryOne<{ total: number | string; pending: number | string }>(
      `SELECT
        COUNT(*) AS total,
        COUNT(CASE WHEN review_status = 'pending_review' THEN 1 END) AS pending
       FROM community_audit_reports`
    )) ?? { total: 0, pending: 0 };
    res.json({
      total_papers: Number(totals.total_papers ?? 0),
      dual_confirmed: Number(totals.dual_confirmed ?? 0),
      retracted: Number(totals.retracted ?? 0),
      editors_note: Number(totals.editors_note ?? 0),
      corrected: Number(totals.corrected ?? 0),
      pending_llm: Number(totals.pending_llm ?? 0),
      disputed: Number(totals.disputed ?? 0),
      avg_forensic_score: Number(totals.avg_forensic_score ?? 0),
      flagged_organizations: Number(orgCount?.c ?? 0),
      flagged_authors: Number(authorCount?.c ?? 0),
      total_findings: Number(findingCount?.c ?? 0),
      community_reports: Number(reportCounts.total ?? 0),
      pending_reviews: Number(reportCounts.pending ?? 0),
    });
  });

  // --- Papers List & Detail ---
  app.get("/api/papers", async (req, res) => {
    const q = String(req.query.q ?? "").trim().toLowerCase();
    const status = String(req.query.status ?? "").trim();
    const journalStatus = String(req.query.journal_status ?? "").trim();
    const source = String(req.query.source ?? "").trim();
    const org = String(req.query.org ?? "").trim();
    const author = String(req.query.author ?? "").trim();
    const sort = String(req.query.sort ?? "severity");

    const where: string[] = [];
    const params: unknown[] = [];

    if (q) {
      where.push(`(LOWER(p.title) LIKE ? OR LOWER(p.doi) LIKE ? OR LOWER(p.journal) LIKE ? OR EXISTS (
        SELECT 1 FROM paper_authors pa JOIN authors a ON a.id = pa.author_id
        WHERE pa.paper_id = p.id AND (LOWER(a.name_en) LIKE ? OR LOWER(a.name_zh) LIKE ?)
      ) OR EXISTS (
        SELECT 1 FROM paper_organizations po JOIN organizations o ON o.id = po.organization_id
        WHERE po.paper_id = p.id AND (LOWER(o.name_en) LIKE ? OR LOWER(o.name_zh) LIKE ?)
      ))`);
      const like = `%${q}%`;
      params.push(like, like, like, like, like, like, like);
    }
    if (status) {
      where.push("p.audit_status = ?");
      params.push(status);
    }
    if (journalStatus) {
      where.push("p.journal_status = ?");
      params.push(journalStatus);
    }
    if (source === "other") {
      where.push("p.source_channel != 'bilibili_1732848825'");
    } else if (source) {
      where.push("p.source_channel = ?");
      params.push(source);
    }
    if (org) {
      where.push("EXISTS (SELECT 1 FROM paper_organizations po JOIN organizations o ON o.id = po.organization_id WHERE po.paper_id = p.id AND o.slug = ?)");
      params.push(org);
    }
    if (author) {
      where.push("EXISTS (SELECT 1 FROM paper_authors pa JOIN authors a ON a.id = pa.author_id WHERE pa.paper_id = p.id AND a.slug = ?)");
      params.push(author);
    }

    const orderBy =
      sort === "date"
        ? "p.published_date DESC, p.id DESC"
        : sort === "recent"
          ? "p.updated_at DESC, p.id DESC"
          : "p.forensic_score DESC, p.consensus_severity DESC, p.id DESC";

    const sql = `SELECT p.* FROM papers p ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${orderBy}`;
    const papers = await db.query<Record<string, unknown>>(sql, params);
    const enriched = await Promise.all(papers.map((p) => hydratePaperSummary(db, p)));
    res.json({ items: enriched, total: enriched.length });
  });

  app.get("/api/papers/:id", async (req, res) => {
    const idParam = String(req.params.id);
    const isNumeric = /^\d+$/.test(idParam);
    const paper = isNumeric
      ? await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [Number(idParam)])
      : await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE LOWER(doi) = LOWER(?)", [decodeURIComponent(idParam)]);
    if (!paper) {
      res.status(404).json({ error: "paper_not_found" });
      return;
    }
    const paperId = Number(paper.id);
    const [summary, findingsRaw, modelAuditsRaw, replies, communityReportsRaw] = await Promise.all([
      hydratePaperSummary(db, paper),
      db.query<Record<string, unknown>>(
        "SELECT * FROM forensic_findings WHERE paper_id = ? ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, id ASC",
        [paperId]
      ),
      db.query<Record<string, unknown>>(
        "SELECT * FROM model_audits WHERE paper_id = ? ORDER BY model_slot ASC",
        [paperId]
      ),
      db.query(
        "SELECT id, submitter_handle, affiliation, statement, evidence_url, status, created_at FROM right_of_reply WHERE paper_id = ? ORDER BY created_at DESC",
        [paperId]
      ),
      db.query<Record<string, unknown>>(
        `SELECT * FROM community_audit_reports
         WHERE paper_id = ?
         ORDER BY CASE review_status WHEN 'verified' THEN 0 WHEN 'pending_review' THEN 1 ELSE 2 END, created_at DESC`,
        [paperId]
      ),
    ]);
    const findings = findingsRaw.map((f) => ({ ...f, evidence: safeJson(f.evidence_json, {}) }));
    const modelAudits = modelAuditsRaw.map((m) => ({
      ...m,
      confidence: Number(m.confidence ?? 0),
      severity_score: Number(m.severity_score ?? 0),
      key_findings: safeJson(m.key_findings_json, []),
      raw_response: safeJson(m.raw_response_json, {}),
    }));
    const communityReports = communityReportsRaw.map(formatCommunityReport);
    res.json({ ...summary, findings, model_audits: modelAudits, replies, community_reports: communityReports });
  });

  // --- Submit Paper (Authenticated, triggers 3-stage audit pipeline) ---
  app.post("/api/papers/submit", requireAuth, upload.array("xlsx", 4), async (req, res) => {
    const user = (req as Request & { user: { id: number; handle: string } }).user;
    const rawDoiOrUrl = String(req.body?.doi ?? req.body?.url ?? "").trim();
    const doi = normalizeDoi(rawDoiOrUrl);
    if (!doi) {
      res.status(400).json({ error: "invalid_doi", message: "Please provide a valid DOI (e.g. 10.1038/s43018-023-00671-3)." });
      return;
    }
    const existing = await db.queryOne<{ id: number }>("SELECT id FROM papers WHERE LOWER(doi) = LOWER(?)", [doi]);
    if (existing) {
      res.status(409).json({ error: "paper_already_exists", paper_id: Number(existing.id) });
      return;
    }

    const title = String(req.body?.title ?? "").trim() || doi;
    const journal = String(req.body?.journal ?? "").trim() || "Unknown Journal";
    const sourceChannel = String(req.body?.source_channel ?? "direct").trim() || "direct";
    const sourceUrl = String(req.body?.source_url ?? "").trim() || null;
    const sourceCredit = String(req.body?.source_credit ?? user.handle).trim();
    const submitterNotes = String(req.body?.notes ?? "").trim();
    const orgName = String(req.body?.organization ?? "").trim();
    const authorName = String(req.body?.author ?? "").trim();
    const skipNetwork = req.body?.skip_network === "true" || req.body?.skip_network === true;
    const runSync = req.body?.sync === "true" || req.body?.sync === true;

    const now = Math.floor(Date.now() / 1000);
    const paperId = await db.insertReturningId(
      `INSERT INTO papers (
        doi, title, journal, article_url, journal_status, audit_status,
        source_channel, source_url, source_credit, submitted_by_user_id,
        summary_en, summary_zh, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'published', 'scanning', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        doi, title, journal, `https://doi.org/${doi}`,
        sourceChannel, sourceUrl, sourceCredit, user.id,
        submitterNotes || "Submitted for automated Source Data forensics and dual-model audit.",
        submitterNotes || "已提交等待自动源数据取证与双模型独立核验。",
        now, now,
      ]
    );

    if (orgName) {
      const oSlug = slugify(orgName);
      await db.run(
        "INSERT INTO organizations (slug, name_en, name_zh, country) VALUES (?, ?, ?, 'INTL') ON CONFLICT(slug) DO NOTHING",
        [oSlug, orgName, orgName]
      );
      const oRow = await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [oSlug]);
      if (oRow) {
        await db.run(
          "INSERT INTO paper_organizations (paper_id, organization_id, is_primary) VALUES (?, ?, 1) ON CONFLICT(paper_id, organization_id) DO NOTHING",
          [paperId, Number(oRow.id)]
        );
      }
    }
    if (authorName) {
      const aSlug = slugify(authorName);
      const oRow = orgName ? await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [slugify(orgName)]) : null;
      await db.run(
        "INSERT INTO authors (slug, name_en, name_zh, primary_org_id) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING",
        [aSlug, authorName, authorName, oRow ? Number(oRow.id) : null]
      );
      const aRow = await db.queryOne<{ id: number }>("SELECT id FROM authors WHERE slug = ?", [aSlug]);
      if (aRow) {
        await db.run(
          "INSERT INTO paper_authors (paper_id, author_id, author_role, author_order) VALUES (?, ?, 'corresponding', 1) ON CONFLICT(paper_id, author_id) DO NOTHING",
          [paperId, Number(aRow.id)]
        );
      }
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const uploadedFiles = files.map((f) => ({
      fileName: f.originalname,
      bytes: new Uint8Array(f.buffer),
    }));

    metric("audit.submitted", 1, { source_channel: sourceChannel });

    if (runSync) {
      await executeAuditPipeline(db, cfg, paperId, { uploadedFiles, skipNetwork, submitterNotes });
      const updated = (await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [paperId]))!;
      res.status(201).json({ paper_id: paperId, paper: await hydratePaperSummary(db, updated) });
      return;
    }

    const job = executeAuditPipeline(db, cfg, paperId, { uploadedFiles, skipNetwork, submitterNotes }).catch((err) => {
      console.error(`Audit pipeline error for paper ${paperId}:`, err);
    });
    try {
      waitUntil(job);
    } catch {
      // Running outside Vercel Fluid Compute; promise still runs in Node event loop.
    }
    res.status(202).json({ paper_id: paperId, audit_status: "scanning" });
  });

  // --- Re-audit Paper ---
  app.post("/api/papers/:id/reaudit", requireAuth, async (req, res) => {
    const paperId = Number(req.params.id);
    const exists = await db.queryOne("SELECT id FROM papers WHERE id = ?", [paperId]);
    if (!exists) {
      res.status(404).json({ error: "paper_not_found" });
      return;
    }
    const skipNetwork = req.body?.skip_network === true;
    await executeAuditPipeline(db, cfg, paperId, { skipNetwork });
    const paper = (await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [paperId]))!;
    res.json({ ok: true, paper: await hydratePaperSummary(db, paper) });
  });

  // --- Right of Reply ---
  app.post("/api/papers/:id/reply", requireAuth, async (req, res) => {
    const user = (req as Request & { user: { id: number; handle: string } }).user;
    const paperId = Number(req.params.id);
    const exists = await db.queryOne("SELECT id FROM papers WHERE id = ?", [paperId]);
    if (!exists) {
      res.status(404).json({ error: "paper_not_found" });
      return;
    }
    const statement = String(req.body?.statement ?? "").trim();
    if (statement.length < 10 || statement.length > 4000) {
      res.status(400).json({ error: "invalid_statement" });
      return;
    }
    const affiliation = String(req.body?.affiliation ?? "").trim() || null;
    const evidenceUrl = String(req.body?.evidence_url ?? "").trim() || null;
    const now = Math.floor(Date.now() / 1000);
    const id = await db.insertReturningId(
      `INSERT INTO right_of_reply (paper_id, submitter_user_id, submitter_handle, affiliation, statement, evidence_url, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'published', ?)`,
      [paperId, user.id, user.handle, affiliation, statement, evidenceUrl, now]
    );
    res.status(201).json({
      id,
      paper_id: paperId,
      submitter_handle: user.handle,
      affiliation,
      statement,
      evidence_url: evidenceUrl,
      created_at: now,
    });
  });

  // --- Rankings & Profiles ---
  app.get("/api/rankings/organizations", async (req, res) => {
    const sort = String(req.query.sort ?? "weighted_score");
    res.json({ items: await getOrgRankings(db, sort) });
  });

  app.get("/api/organizations/:slug", async (req, res) => {
    const org = await db.queryOne<Record<string, unknown>>("SELECT * FROM organizations WHERE slug = ?", [String(req.params.slug)]);
    if (!org) {
      res.status(404).json({ error: "organization_not_found" });
      return;
    }
    const papersRaw = await db.query<Record<string, unknown>>(
      `SELECT p.* FROM papers p
       JOIN paper_organizations po ON po.paper_id = p.id
       WHERE po.organization_id = ?
       ORDER BY p.forensic_score DESC, p.consensus_severity DESC, p.id DESC`,
      [Number(org.id)]
    );
    const [papers, allAuthors, allOrgs] = await Promise.all([
      Promise.all(papersRaw.map((p) => hydratePaperSummary(db, p))),
      getAuthorRankings(db),
      getOrgRankings(db),
    ]);
    const authors = allAuthors.filter((a) => a.primary_org_slug === String(org.slug));
    const ranking = allOrgs.find((o) => o.slug === String(org.slug)) ?? null;
    res.json({ organization: org, ranking, papers, authors });
  });

  app.get("/api/rankings/authors", async (req, res) => {
    const sort = String(req.query.sort ?? "weighted_score");
    const correspondingOnly = req.query.corresponding_only === "1" || req.query.corresponding_only === "true";
    res.json({ items: await getAuthorRankings(db, { sortBy: sort, correspondingOnly }) });
  });

  app.get("/api/authors/:slug", async (req, res) => {
    const author = await db.queryOne<Record<string, unknown>>(
      `SELECT a.*, o.slug AS primary_org_slug, o.name_en AS primary_org_en, o.name_zh AS primary_org_zh
       FROM authors a LEFT JOIN organizations o ON o.id = a.primary_org_id
       WHERE a.slug = ?`,
      [String(req.params.slug)]
    );
    if (!author) {
      res.status(404).json({ error: "author_not_found" });
      return;
    }
    const papersRaw = await db.query<Record<string, unknown>>(
      `SELECT p.*, pa.author_role FROM papers p
       JOIN paper_authors pa ON pa.paper_id = p.id
       WHERE pa.author_id = ?
       ORDER BY p.forensic_score DESC, p.consensus_severity DESC, p.id DESC`,
      [Number(author.id)]
    );
    const [papers, allAuthors] = await Promise.all([
      Promise.all(
        papersRaw.map(async (p) => ({
          ...(await hydratePaperSummary(db, p)),
          author_role: p.author_role,
        }))
      ),
      getAuthorRankings(db),
    ]);
    const ranking = allAuthors.find((a) => a.slug === String(author.slug)) ?? null;
    res.json({ author, ranking, papers });
  });

  // --- Community AI Audit Reports & Center Group Verification ---
  app.post("/api/papers/:id/audit-reports", requireAuth, async (req, res) => {
    const user = (req as Request & { user: { id: number; handle: string } }).user;
    const idParam = String(req.params.id);
    const isNumeric = /^\d+$/.test(idParam);
    const paper = isNumeric
      ? await db.queryOne<{ id: number }>("SELECT id FROM papers WHERE id = ?", [Number(idParam)])
      : await db.queryOne<{ id: number }>("SELECT id FROM papers WHERE LOWER(doi) = LOWER(?)", [decodeURIComponent(idParam)]);
    if (!paper) {
      res.status(404).json({ error: "paper_not_found" });
      return;
    }
    const parsed = validateCommunityReportBody((req.body ?? {}) as Record<string, unknown>);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, message: parsed.message });
      return;
    }
    const report = await insertCommunityReport(db, Number(paper.id), user, parsed.data);
    metric("audit.community_report", 1, {
      verdict: parsed.data.verdict,
      tool: parsed.data.tool_name.slice(0, 32),
    });
    res.status(201).json({ report });
  });

  app.post("/api/agent/report", requireAuth, async (req, res) => {
    const user = (req as Request & { user: { id: number; handle: string } }).user;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawDoiOrUrl = String(body.doi ?? body.url ?? "").trim();
    const doi = normalizeDoi(rawDoiOrUrl);
    if (!doi) {
      res.status(400).json({ error: "invalid_doi", message: "Please provide a valid DOI (e.g. 10.1038/s43018-023-00671-3)." });
      return;
    }
    const parsed = validateCommunityReportBody(body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, message: parsed.message });
      return;
    }

    let paperCreated = false;
    let paperRow = await db.queryOne<{ id: number }>("SELECT id FROM papers WHERE LOWER(doi) = LOWER(?)", [doi]);
    let paperId: number;

    if (paperRow) {
      paperId = Number(paperRow.id);
    } else {
      paperCreated = true;
      const title = String(body.title ?? "").trim() || doi;
      const journal = String(body.journal ?? "").trim() || "Unknown Journal";
      const sourceChannel = String(body.source_channel ?? "community_ai").trim() || "community_ai";
      const sourceUrl = String(body.source_url ?? "").trim() || null;
      const sourceCredit = String(body.source_credit ?? user.handle).trim();
      const submitterNotes = String(body.notes ?? "").trim();
      const orgName = String(body.organization ?? "").trim();
      const authorName = String(body.author ?? "").trim();
      const skipNetwork = body.skip_network === "true" || body.skip_network === true;
      const runSync = body.sync === "true" || body.sync === true;
      const now = Math.floor(Date.now() / 1000);

      paperId = await db.insertReturningId(
        `INSERT INTO papers (
          doi, title, journal, article_url, journal_status, audit_status,
          source_channel, source_url, source_credit, submitted_by_user_id,
          summary_en, summary_zh, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'published', 'scanning', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          doi, title, journal, `https://doi.org/${doi}`,
          sourceChannel, sourceUrl, sourceCredit, user.id,
          submitterNotes || "Submitted via external AI tool protocol for Source Data forensics and Center Group review.",
          submitterNotes || "已通过外部 AI 工具协议提交，等待源数据取证与核心组复核。",
          now, now,
        ]
      );

      if (orgName) {
        const oSlug = slugify(orgName);
        await db.run(
          "INSERT INTO organizations (slug, name_en, name_zh, country) VALUES (?, ?, ?, 'INTL') ON CONFLICT(slug) DO NOTHING",
          [oSlug, orgName, orgName]
        );
        const oRow = await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [oSlug]);
        if (oRow) {
          await db.run(
            "INSERT INTO paper_organizations (paper_id, organization_id, is_primary) VALUES (?, ?, 1) ON CONFLICT(paper_id, organization_id) DO NOTHING",
            [paperId, Number(oRow.id)]
          );
        }
      }
      if (authorName) {
        const aSlug = slugify(authorName);
        const oRow = orgName ? await db.queryOne<{ id: number }>("SELECT id FROM organizations WHERE slug = ?", [slugify(orgName)]) : null;
        await db.run(
          "INSERT INTO authors (slug, name_en, name_zh, primary_org_id) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING",
          [aSlug, authorName, authorName, oRow ? Number(oRow.id) : null]
        );
        const aRow = await db.queryOne<{ id: number }>("SELECT id FROM authors WHERE slug = ?", [aSlug]);
        if (aRow) {
          await db.run(
            "INSERT INTO paper_authors (paper_id, author_id, author_role, author_order) VALUES (?, ?, 'corresponding', 1) ON CONFLICT(paper_id, author_id) DO NOTHING",
            [paperId, Number(aRow.id)]
          );
        }
      }

      metric("audit.submitted", 1, { source_channel: sourceChannel });
      if (runSync) {
        await executeAuditPipeline(db, cfg, paperId, { skipNetwork, submitterNotes });
      } else {
        const job = executeAuditPipeline(db, cfg, paperId, { skipNetwork, submitterNotes }).catch((err) => {
          console.error(`Audit pipeline error for paper ${paperId}:`, err);
        });
        try {
          waitUntil(job);
        } catch {
          // Running outside Vercel Fluid Compute
        }
      }
    }

    const report = await insertCommunityReport(db, paperId, user, parsed.data);
    metric("audit.community_report", 1, {
      verdict: parsed.data.verdict,
      tool: parsed.data.tool_name.slice(0, 32),
    });
    res.status(201).json({
      paper_id: paperId,
      paper_created: paperCreated,
      paper_url: `${cfg.appOrigin}/?paper=${paperId}`,
      report,
    });
  });

  app.get("/api/audit-reports", async (req, res) => {
    const reviewStatus = String(req.query.review_status ?? "").trim();
    const paperIdParam = String(req.query.paper_id ?? "").trim();
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.round(rawLimit))) : 50;

    const where: string[] = [];
    const params: unknown[] = [];
    if (reviewStatus && ["pending_review", "verified", "rejected"].includes(reviewStatus)) {
      where.push("r.review_status = ?");
      params.push(reviewStatus);
    }
    if (/^\d+$/.test(paperIdParam)) {
      where.push("r.paper_id = ?");
      params.push(Number(paperIdParam));
    }
    params.push(limit);

    const rows = await db.query<Record<string, unknown>>(
      `SELECT r.*, p.doi AS paper_doi, p.title AS paper_title
       FROM community_audit_reports r
       JOIN papers p ON p.id = r.paper_id
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY r.created_at DESC
       LIMIT ?`,
      params
    );
    const items = rows.map((row) => ({
      ...formatCommunityReport(row),
      paper_doi: String(row.paper_doi ?? ""),
      paper_title: String(row.paper_title ?? ""),
    }));
    res.json({ items, total: items.length });
  });

  app.patch("/api/audit-reports/:reportId/review", async (req, res) => {
    const isAdmin = checkAdminToken(req, cfg);
    let reviewerUserId: number | null = null;
    let reviewerHandle = "admin-token";

    if (!isAdmin) {
      const auth = await getAuthFromRequest(req, db);
      if (!auth.user) {
        res.status(401).json({ error: "authentication_required" });
        return;
      }
      if (auth.via === "cookie" && !sameOriginCheck(req, cfg)) {
        res.status(403).json({ error: "cross_origin_forbidden" });
        return;
      }
      if (!isCenterReviewer(auth.user, cfg)) {
        res.status(403).json({ error: "center_reviewer_required" });
        return;
      }
      reviewerUserId = auth.user.id;
      reviewerHandle = auth.user.github_handle || auth.user.handle;
    }

    const reportId = Number(req.params.reportId);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      res.status(400).json({ error: "invalid_report_id" });
      return;
    }
    const existing = await db.queryOne<Record<string, unknown>>("SELECT * FROM community_audit_reports WHERE id = ?", [reportId]);
    if (!existing) {
      res.status(404).json({ error: "report_not_found" });
      return;
    }

    const reviewStatus = String(req.body?.review_status ?? "").trim();
    if (!["verified", "rejected", "pending_review"].includes(reviewStatus)) {
      res.status(400).json({ error: "invalid_review_status" });
      return;
    }
    const reviewNote = req.body?.review_note !== undefined ? String(req.body.review_note).trim().slice(0, 2000) : null;
    const rawPromote = String(req.body?.promote_slot ?? "").trim();
    let promoteSlot: "gpt_astra_high" | "gemini_neon_high" | null = null;
    if (rawPromote === "gpt_astra_high" || rawPromote === "gemini_neon_high") {
      promoteSlot = rawPromote;
    } else if (rawPromote !== "") {
      res.status(400).json({ error: "invalid_promote_slot" });
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    await db.run(
      `UPDATE community_audit_reports SET
        review_status = ?,
        reviewed_by_user_id = ?,
        reviewed_by_handle = ?,
        review_note = ?,
        promoted_slot = ?,
        reviewed_at = ?
       WHERE id = ?`,
      [
        reviewStatus,
        reviewerUserId,
        reviewerHandle,
        reviewNote,
        reviewStatus === "verified" ? promoteSlot : null,
        now,
        reportId,
      ]
    );

    const paperId = Number(existing.paper_id);
    if (reviewStatus === "verified" && promoteSlot) {
      const rawVerdict = String(existing.verdict);
      const modelVerdict: ModelVerdict =
        rawVerdict === "confirmed_issues" || rawVerdict === "no_issues_found" ? rawVerdict : "needs_review";
      const parsedFindings = safeJson<string[]>(existing.key_findings_json, []);
      await persistModelAudit(db, paperId, {
        model_slot: promoteSlot,
        model_id: String(existing.model_name),
        reasoning_effort: "center_verified",
        audit_mode: "center_verified",
        verdict: modelVerdict,
        confidence: Number(existing.confidence ?? 0.7),
        severity_score: Number(existing.severity_score ?? 50),
        reasoning_en: String(existing.summary_en),
        reasoning_zh: String(existing.summary_zh),
        key_findings: parsedFindings,
        raw_response: {
          community_report_id: reportId,
          tool_name: String(existing.tool_name),
          submitter_handle: String(existing.submitter_handle),
          reviewed_by: reviewerHandle,
          review_note: reviewNote ?? "",
        },
      });

      const slots = await db.query<Record<string, unknown>>("SELECT * FROM model_audits WHERE paper_id = ?", [paperId]);
      const toModelResult = (slot: "gpt_astra_high" | "gemini_neon_high"): ModelAuditResult => {
        const row = slots.find((s) => String(s.model_slot) === slot);
        if (!row) {
          return {
            model_slot: slot,
            model_id: slot === "gpt_astra_high" ? cfg.gptAstraModel : cfg.geminiNeonModel,
            reasoning_effort: slot === "gpt_astra_high" ? cfg.gptAstraReasoningEffort : cfg.geminiNeonThinkingLevel,
            audit_mode: "unconfigured",
            verdict: "needs_review",
            confidence: 0,
            severity_score: 0,
            reasoning_en: "",
            reasoning_zh: "",
            key_findings: [],
            raw_response: {},
          };
        }
        return {
          model_slot: slot,
          model_id: String(row.model_id),
          reasoning_effort: String(row.reasoning_effort),
          audit_mode: String(row.audit_mode) as AuditMode,
          verdict: String(row.verdict) as ModelVerdict,
          confidence: Number(row.confidence ?? 0),
          severity_score: Number(row.severity_score ?? 0),
          reasoning_en: String(row.reasoning_en ?? ""),
          reasoning_zh: String(row.reasoning_zh ?? ""),
          key_findings: safeJson<string[]>(row.key_findings_json, []),
          raw_response: safeJson<Record<string, unknown>>(row.raw_response_json, {}),
        };
      };

      const paperRow = (await db.queryOne<Record<string, unknown>>("SELECT forensic_score FROM papers WHERE id = ?", [paperId]))!;
      const { audit_status, consensus_severity } = computeConsensus(
        toModelResult("gpt_astra_high"),
        toModelResult("gemini_neon_high"),
        Number(paperRow.forensic_score ?? 0)
      );
      await db.run(
        "UPDATE papers SET audit_status = ?, consensus_severity = ?, updated_at = ? WHERE id = ?",
        [audit_status, consensus_severity, now, paperId]
      );
    }

    metric("audit.community_review", 1, {
      outcome: reviewStatus,
      promoted: reviewStatus === "verified" && promoteSlot ? promoteSlot : "none",
    });

    const updatedReport = (await db.queryOne<Record<string, unknown>>(
      "SELECT * FROM community_audit_reports WHERE id = ?",
      [reportId]
    ))!;
    const updatedPaper = (await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [paperId]))!;
    res.json({
      report: formatCommunityReport(updatedReport),
      paper: await hydratePaperSummary(db, updatedPaper),
    });
  });

  // --- Admin Control-Plane Override ---
  app.patch("/api/admin/users/:handle/role", async (req, res) => {
    if (!checkAdminToken(req, cfg)) {
      res.status(403).json({ error: "admin_token_required" });
      return;
    }
    const role = String(req.body?.role ?? "").trim();
    if (!["contributor", "center_reviewer", "admin"].includes(role)) {
      res.status(400).json({ error: "invalid_role" });
      return;
    }
    const targetHandle = String(req.params.handle).trim();
    const existing = await db.queryOne<{ id: number }>("SELECT id FROM users WHERE LOWER(handle) = LOWER(?)", [targetHandle]);
    if (!existing) {
      res.status(404).json({ error: "user_not_found" });
      return;
    }
    await db.run("UPDATE users SET role = ? WHERE id = ?", [role, Number(existing.id)]);
    const user = await db.queryOne(
      "SELECT id, handle, display_name, avatar_url, provider, github_handle, zhihu_name, role FROM users WHERE id = ?",
      [Number(existing.id)]
    );
    res.json({ user });
  });

  app.patch("/api/admin/papers/:id/status", async (req, res) => {
    if (!checkAdminToken(req, cfg)) {
      res.status(403).json({ error: "admin_token_required" });
      return;
    }
    const paperId = Number(req.params.id);
    const journalStatus = req.body?.journal_status ? String(req.body.journal_status) : null;
    const statusNote = req.body?.status_note !== undefined ? String(req.body.status_note) : null;
    const retractionDoi = req.body?.retraction_doi !== undefined ? String(req.body.retraction_doi) : null;
    const now = Math.floor(Date.now() / 1000);
    await db.run(
      `UPDATE papers SET
        journal_status = COALESCE(?, journal_status),
        status_note = COALESCE(?, status_note),
        retraction_doi = COALESCE(?, retraction_doi),
        updated_at = ?
       WHERE id = ?`,
      [journalStatus, statusNote, retractionDoi, now, paperId]
    );
    const updated = await db.queryOne<Record<string, unknown>>("SELECT * FROM papers WHERE id = ?", [paperId]);
    if (!updated) {
      res.status(404).json({ error: "paper_not_found" });
      return;
    }
    res.json({ paper: await hydratePaperSummary(db, updated) });
  });

  // Global error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled API error:", err);
    res.status(500).json({ error: "internal_server_error", message: err.message });
  });

  // Serve static frontend ONLY when running standalone locally (Vercel serves web/dist automatically)
  if (!process.env.VERCEL && fs.existsSync(cfg.webDistPath)) {
    app.use(express.static(cfg.webDistPath));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(cfg.webDistPath, "index.html"));
    });
  }

  return app;
}

function isSecureRequest(req: Request, cfg: AppConfig): boolean {
  const proto = String(req.headers["x-forwarded-proto"] ?? "");
  if (proto === "https") return true;
  return cfg.appOrigin.startsWith("https://");
}

async function hydratePaperSummary(db: DbClient, p: Record<string, unknown>) {
  const id = Number(p.id);
  const [orgs, authors, modelSummariesRaw, findingsCountRow, reportCountsRow] = await Promise.all([
    db.query(
      `SELECT o.id, o.slug, o.name_en, o.name_zh, o.country, po.is_primary
       FROM organizations o JOIN paper_organizations po ON po.organization_id = o.id
       WHERE po.paper_id = ?
       ORDER BY po.is_primary DESC, o.id ASC`,
      [id]
    ),
    db.query(
      `SELECT a.id, a.slug, a.name_en, a.name_zh, pa.author_role, pa.author_order
       FROM authors a JOIN paper_authors pa ON pa.author_id = a.id
       WHERE pa.paper_id = ?
       ORDER BY pa.author_order ASC, a.id ASC`,
      [id]
    ),
    db.query<Record<string, unknown>>(
      `SELECT model_slot, model_id, reasoning_effort, audit_mode, verdict, confidence, severity_score
       FROM model_audits WHERE paper_id = ? ORDER BY model_slot ASC`,
      [id]
    ),
    db.queryOne<{ c: number | string }>("SELECT COUNT(*) AS c FROM forensic_findings WHERE paper_id = ?", [id]),
    db.queryOne<{ total: number | string; pending: number | string }>(
      `SELECT
        COUNT(*) AS total,
        COUNT(CASE WHEN review_status = 'pending_review' THEN 1 END) AS pending
       FROM community_audit_reports WHERE paper_id = ?`,
      [id]
    ),
  ]);

  const modelSummaries = modelSummariesRaw.map((m) => ({
    ...m,
    confidence: Number(m.confidence ?? 0),
    severity_score: Number(m.severity_score ?? 0),
  }));

  return {
    ...p,
    id,
    forensic_score: Number(p.forensic_score ?? 0),
    consensus_severity: Number(p.consensus_severity ?? 0),
    source_files_count: Number(p.source_files_count ?? 0),
    organizations: orgs,
    authors,
    model_summaries: modelSummaries,
    findings_count: Number(findingsCountRow?.c ?? 0),
    community_reports_count: Number(reportCountsRow?.total ?? 0),
    pending_reports_count: Number(reportCountsRow?.pending ?? 0),
  };
}

interface CommunityReportInput {
  tool_name: string;
  model_name: string;
  verdict: "confirmed_issues" | "needs_human_review" | "no_issues_found";
  confidence: number;
  severity_score: number;
  summary_en: string;
  summary_zh: string;
  key_findings: string[];
  evidence: Record<string, unknown>;
}

function validateCommunityReportBody(
  body: Record<string, unknown>
): { ok: true; data: CommunityReportInput } | { ok: false; error: string; message: string } {
  const toolName = String(body.tool_name ?? "").trim().slice(0, 80);
  const modelName = String(body.model_name ?? "").trim().slice(0, 100);
  if (!toolName) {
    return { ok: false, error: "missing_tool_name", message: "tool_name is required (e.g. Claude Code, Antigravity, Codex, Cursor)." };
  }
  if (!modelName) {
    return { ok: false, error: "missing_model_name", message: "model_name is required." };
  }
  const rawVerdict = String(body.verdict ?? "").trim();
  if (rawVerdict !== "confirmed_issues" && rawVerdict !== "needs_human_review" && rawVerdict !== "no_issues_found") {
    return {
      ok: false,
      error: "invalid_verdict",
      message: "verdict must be confirmed_issues, needs_human_review, or no_issues_found.",
    };
  }
  const rawConf = body.confidence !== undefined ? Number(body.confidence) : 0.7;
  const confidence = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0.7;
  const rawSev = body.severity_score !== undefined ? Number(body.severity_score) : 50;
  const severityScore = Number.isFinite(rawSev) ? Math.max(0, Math.min(100, Math.round(rawSev))) : 50;

  let summaryEn = String(body.summary_en ?? "").trim().slice(0, 5000);
  let summaryZh = String(body.summary_zh ?? "").trim().slice(0, 5000);
  if (summaryEn.length < 15 && summaryZh.length < 15) {
    return {
      ok: false,
      error: "invalid_summary",
      message: "Provide summary_en and/or summary_zh with at least 15 characters.",
    };
  }
  if (!summaryEn) summaryEn = summaryZh;
  if (!summaryZh) summaryZh = summaryEn;

  const keyFindings = Array.isArray(body.key_findings)
    ? body.key_findings
        .map((item) => String(item).trim().slice(0, 400))
        .filter(Boolean)
        .slice(0, 20)
    : [];

  const evidence =
    body.evidence && typeof body.evidence === "object" && !Array.isArray(body.evidence)
      ? (body.evidence as Record<string, unknown>)
      : {};

  return {
    ok: true,
    data: {
      tool_name: toolName,
      model_name: modelName,
      verdict: rawVerdict,
      confidence,
      severity_score: severityScore,
      summary_en: summaryEn,
      summary_zh: summaryZh,
      key_findings: keyFindings,
      evidence,
    },
  };
}

function formatCommunityReport(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    paper_id: Number(row.paper_id),
    submitter_handle: String(row.submitter_handle ?? ""),
    tool_name: String(row.tool_name ?? ""),
    model_name: String(row.model_name ?? ""),
    verdict: String(row.verdict ?? "needs_human_review"),
    confidence: Number(row.confidence ?? 0),
    severity_score: Number(row.severity_score ?? 0),
    summary_en: String(row.summary_en ?? ""),
    summary_zh: String(row.summary_zh ?? ""),
    key_findings: safeJson<string[]>(row.key_findings_json, []),
    evidence: safeJson<Record<string, unknown>>(row.evidence_json, {}),
    review_status: String(row.review_status ?? "pending_review"),
    reviewed_by_handle: row.reviewed_by_handle ? String(row.reviewed_by_handle) : null,
    review_note: row.review_note ? String(row.review_note) : null,
    promoted_slot: row.promoted_slot ? String(row.promoted_slot) : null,
    reviewed_at: row.reviewed_at ? Number(row.reviewed_at) : null,
    created_at: Number(row.created_at ?? 0),
  };
}

async function insertCommunityReport(
  db: DbClient,
  paperId: number,
  user: { id: number; handle: string },
  data: CommunityReportInput
) {
  const now = Math.floor(Date.now() / 1000);
  const id = await db.insertReturningId(
    `INSERT INTO community_audit_reports (
      paper_id, submitter_user_id, submitter_handle, tool_name, model_name,
      verdict, confidence, severity_score, summary_en, summary_zh,
      key_findings_json, evidence_json, review_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)`,
    [
      paperId,
      user.id,
      user.handle,
      data.tool_name,
      data.model_name,
      data.verdict,
      data.confidence,
      data.severity_score,
      data.summary_en,
      data.summary_zh,
      JSON.stringify(data.key_findings),
      JSON.stringify(data.evidence),
      now,
    ]
  );
  const row = (await db.queryOne<Record<string, unknown>>("SELECT * FROM community_audit_reports WHERE id = ?", [id]))!;
  return formatCommunityReport(row);
}

function safeJson<T>(val: unknown, fallback: T): T {
  if (typeof val !== "string") return fallback;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

// Standalone local startup
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const cfg = loadConfig();
  const db = await openDatabase({ databaseUrl: cfg.databaseUrl, dbPath: cfg.dbPath });
  await initSchema(db);
  const seeded = await seedDatabase(db, cfg.seedPath);
  const app = createApp(cfg, db);
  app.listen(cfg.port, () => {
    console.log(
      `OpenAudit Desk listening on http://localhost:${cfg.port} (db=${db.driver}; seeded=${seeded.papersSeeded}; migrated=${seeded.migratedCards}; devLogin=${cfg.allowDevLogin})`
    );
  });
}
