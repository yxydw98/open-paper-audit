import crypto from "node:crypto";
import type { Request, Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "./config.js";

export const SESSION_COOKIE_NAME = "audit_session";
export const CONTRIBUTOR_PASS_TTL_SEC = 90 * 24 * 60 * 60; // 90 days, matches Goldbach.tech
export const PROOF_FILENAME = "open-paper-audit-identity.txt";
const GITHUB_HANDLE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const GIST_RE = /(?:https:\/\/gist\.github\.com\/(?:[a-z0-9-]+?\/)?)?([a-f0-9]{32})\/?/i;

export const PROOF_TEMPLATES: Record<string, string> = {
  contributor_auth: "OpenAudit Desk: authorize contributor @{handle}. Challenge: {challenge}",
  zhihu_link: "OpenAudit Desk: link GitHub @{handle} to my Zhihu profile. Challenge: {challenge}",
};

export interface AuthUser {
  id: number;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  provider: string;
  github_handle: string | null;
  zhihu_name: string | null;
  role: string;
}

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function buildProofText(handle: string, challenge: string, purpose: "contributor_auth" | "zhihu_link"): string {
  const tpl = PROOF_TEMPLATES[purpose];
  return tpl.replace("{handle}", handle.toLowerCase()).replace("{challenge}", challenge);
}

export function extractGistId(input: string): string | null {
  const m = input.trim().match(GIST_RE);
  return m ? m[1].toLowerCase() : null;
}

export function isValidGithubHandle(handle: unknown): handle is string {
  return typeof handle === "string" && handle.length >= 1 && handle.length <= 39 && GITHUB_HANDLE_RE.test(handle);
}

export function createSession(db: DatabaseSync, userId: number, kind: "cookie" | "contributor_pass"): { token: string; expiresAt: number } {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + CONTRIBUTOR_PASS_TTL_SEC;
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(sha256(token), userId, kind, expiresAt, now);
  return { token, expiresAt };
}

export function setSessionCookie(res: Response, token: string, expiresAt: number, secure: boolean): void {
  const maxAge = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
  const flags = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAge}`,
  ];
  if (secure) flags.push("Secure");
  res.setHeader("Set-Cookie", flags.join("; "));
}

export function clearSessionCookie(res: Response): void {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

export function upsertUser(
  db: DatabaseSync,
  params: {
    handle: string;
    displayName: string;
    avatarUrl?: string | null;
    provider: "github_device" | "github_gist" | "zhihu" | "dev";
    githubUid?: string | null;
    githubHandle?: string | null;
    zhihuUid?: string | null;
    zhihuName?: string | null;
  }
): AuthUser {
  const normHandle = params.handle.toLowerCase();
  const existing = db.prepare("SELECT * FROM users WHERE handle = ?").get(normHandle) as Record<string, unknown> | undefined;
  const now = Math.floor(Date.now() / 1000);
  if (existing) {
    db.prepare(
      `UPDATE users SET
        display_name = COALESCE(?, display_name),
        avatar_url = COALESCE(?, avatar_url),
        github_uid = COALESCE(?, github_uid),
        github_handle = COALESCE(?, github_handle),
        zhihu_uid = COALESCE(?, zhihu_uid),
        zhihu_name = COALESCE(?, zhihu_name)
       WHERE id = ?`
    ).run(
      params.displayName,
      params.avatarUrl ?? null,
      params.githubUid ?? null,
      params.githubHandle ?? null,
      params.zhihuUid ?? null,
      params.zhihuName ?? null,
      Number(existing.id)
    );
    const updated = db.prepare("SELECT id, handle, display_name, avatar_url, provider, github_handle, zhihu_name, role FROM users WHERE id = ?").get(Number(existing.id));
    return updated as unknown as AuthUser;
  }
  const info = db.prepare(
    `INSERT INTO users (handle, display_name, avatar_url, provider, github_uid, github_handle, zhihu_uid, zhihu_name, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'contributor', ?)`
  ).run(
    normHandle,
    params.displayName,
    params.avatarUrl ?? null,
    params.provider,
    params.githubUid ?? null,
    params.githubHandle ?? null,
    params.zhihuUid ?? null,
    params.zhihuName ?? null,
    now
  );
  const row = db.prepare("SELECT id, handle, display_name, avatar_url, provider, github_handle, zhihu_name, role FROM users WHERE id = ?").get(Number(info.lastInsertRowid));
  return row as unknown as AuthUser;
}

export function getAuthFromRequest(req: Request, db: DatabaseSync): { user: AuthUser | null; via: "bearer" | "cookie" | null } {
  const now = Math.floor(Date.now() / 1000);
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const row = db.prepare(
        `SELECT u.id, u.handle, u.display_name, u.avatar_url, u.provider, u.github_handle, u.zhihu_name, u.role
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      ).get(sha256(token), now);
      if (row) return { user: row as unknown as AuthUser, via: "bearer" };
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const ctoken = cookies[SESSION_COOKIE_NAME];
  if (ctoken) {
    const row = db.prepare(
      `SELECT u.id, u.handle, u.display_name, u.avatar_url, u.provider, u.github_handle, u.zhihu_name, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    ).get(sha256(ctoken), now);
    if (row) return { user: row as unknown as AuthUser, via: "cookie" };
  }
  return { user: null, via: null };
}

export function sameOriginCheck(req: Request, cfg: AppConfig): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients or same-origin navigation without Origin
  try {
    const reqOrigin = new URL(origin).origin;
    const expected = new URL(cfg.appOrigin).origin;
    if (reqOrigin === expected) return true;
    // Allow localhost / 127.0.0.1 dev pairings
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(reqOrigin) && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(expected)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function checkAdminToken(req: Request, cfg: AppConfig): boolean {
  if (!cfg.adminToken) return false;
  const provided = String(req.headers["x-admin-token"] ?? "").trim();
  if (!provided || provided.length !== cfg.adminToken.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(cfg.adminToken));
}

export function revokeRequestSession(req: Request, db: DatabaseSync): void {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(authHeader.slice(7).trim()));
  }
  const cookies = parseCookies(req.headers.cookie);
  const ctoken = cookies[SESSION_COOKIE_NAME];
  if (ctoken) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(ctoken));
  }
}

export function createGistChallenge(
  db: DatabaseSync,
  handle: string,
  purpose: "contributor_auth" | "zhihu_link",
  linkUserId: number | null = null
): { challenge_id: string; filename: string; proof_text: string; expires_in: number } {
  const id = crypto.randomBytes(16).toString("hex");
  const challenge = crypto.randomBytes(32).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const expiresIn = 900; // 15 min
  db.prepare(
    `INSERT INTO auth_challenges (id, kind, handle, challenge, purpose, link_user_id, expires_at, consumed)
     VALUES (?, 'github_gist', ?, ?, ?, ?, ?, 0)`
  ).run(id, handle.toLowerCase(), challenge, purpose, linkUserId, now + expiresIn);
  return {
    challenge_id: id,
    filename: PROOF_FILENAME,
    proof_text: buildProofText(handle, challenge, purpose),
    expires_in: expiresIn,
  };
}

export async function verifyGistChallenge(
  db: DatabaseSync,
  challengeId: string,
  gistUrlOrId: string
): Promise<{ ok: true; handle: string; githubUid: string; avatarUrl: string | null; purpose: string; linkUserId: number | null } | { ok: false; status: number; error: string }> {
  const gistId = extractGistId(gistUrlOrId);
  if (!gistId) return { ok: false, status: 400, error: "invalid_gist_url" };

  const now = Math.floor(Date.now() / 1000);
  const row = db.prepare("SELECT * FROM auth_challenges WHERE id = ? AND kind = 'github_gist'").get(challengeId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, status: 404, error: "challenge_not_found" };
  if (Number(row.consumed) === 1) return { ok: false, status: 409, error: "challenge_used" };
  if (Number(row.expires_at) < now) return { ok: false, status: 410, error: "challenge_expired" };

  const handle = String(row.handle);
  const purpose = String(row.purpose ?? "contributor_auth") as "contributor_auth" | "zhihu_link";
  const expectedText = buildProofText(handle, String(row.challenge), purpose);

  const resp = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "OpenAudit-Desk-Identity",
    },
    redirect: "manual",
  });
  if (resp.status === 404) return { ok: false, status: 404, error: "gist_not_found" };
  if (!resp.ok) return { ok: false, status: 502, error: "github_api_error" };

  const data = (await resp.json()) as {
    owner?: { login?: string; id?: number; avatar_url?: string };
    files?: Record<string, { content?: string; truncated?: boolean }>;
  };
  const ownerLogin = (data.owner?.login ?? "").toLowerCase();
  if (ownerLogin !== handle.toLowerCase()) {
    return { ok: false, status: 403, error: "gist_owner_mismatch" };
  }
  const files = data.files ?? {};
  const proofFile = files[PROOF_FILENAME];
  const matched =
    (proofFile && typeof proofFile.content === "string" && proofFile.content.includes(expectedText)) ||
    Object.values(files).some((f) => typeof f.content === "string" && f.content.includes(expectedText));
  if (!matched) {
    return { ok: false, status: 400, error: "proof_text_mismatch" };
  }

  db.prepare("UPDATE auth_challenges SET consumed = 1 WHERE id = ?").run(challengeId);
  return {
    ok: true,
    handle: data.owner?.login ?? handle,
    githubUid: String(data.owner?.id ?? handle),
    avatarUrl: data.owner?.avatar_url ?? null,
    purpose,
    linkUserId: row.link_user_id ? Number(row.link_user_id) : null,
  };
}

export async function startGithubDeviceFlow(
  db: DatabaseSync,
  cfg: AppConfig,
  handle: string
): Promise<{ ok: true; ticket: string; user_code: string; verification_uri: string; expires_in: number; interval: number } | { ok: false; status: number; error: string }> {
  if (!cfg.githubClientId) {
    return { ok: false, status: 503, error: "github_device_not_configured" };
  }
  const body = new URLSearchParams({ client_id: cfg.githubClientId, scope: "read:user" });
  const resp = await fetch("https://github.com/login/device/code", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "OpenAudit-Desk-Identity" },
    body: body.toString(),
    redirect: "manual",
  });
  if (!resp.ok) return { ok: false, status: 502, error: "github_device_start_failed" };
  const payload = (await resp.json()) as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
  };
  if (!payload.device_code || !payload.user_code) {
    return { ok: false, status: 502, error: "github_device_invalid_payload" };
  }
  const ticket = crypto.randomBytes(24).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const expiresIn = Number(payload.expires_in ?? 900);
  db.prepare(
    `INSERT INTO auth_challenges (id, kind, handle, device_code, user_code, verification_uri, purpose, expires_at, consumed)
     VALUES (?, 'github_device', ?, ?, ?, ?, 'contributor_auth', ?, 0)`
  ).run(
    ticket,
    handle.toLowerCase(),
    payload.device_code,
    payload.user_code,
    payload.verification_uri ?? "https://github.com/login/device",
    now + expiresIn
  );
  return {
    ok: true,
    ticket,
    user_code: payload.user_code,
    verification_uri: payload.verification_uri ?? "https://github.com/login/device",
    expires_in: expiresIn,
    interval: Number(payload.interval ?? 5),
  };
}

export async function pollGithubDeviceFlow(
  db: DatabaseSync,
  cfg: AppConfig,
  ticket: string
): Promise<
  | { state: "pending"; interval?: number }
  | { state: "authorized"; user: AuthUser; contributor_pass: string; expires_at: number }
  | { state: "error"; status: number; error: string }
> {
  if (!cfg.githubClientId) return { state: "error", status: 503, error: "github_device_not_configured" };
  const now = Math.floor(Date.now() / 1000);
  const row = db.prepare("SELECT * FROM auth_challenges WHERE id = ? AND kind = 'github_device'").get(ticket) as Record<string, unknown> | undefined;
  if (!row) return { state: "error", status: 404, error: "ticket_not_found" };
  if (Number(row.consumed) === 1) return { state: "error", status: 409, error: "ticket_consumed" };
  if (Number(row.expires_at) < now) return { state: "error", status: 410, error: "ticket_expired" };

  const body = new URLSearchParams({
    client_id: cfg.githubClientId,
    device_code: String(row.device_code),
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
  const tokenResp = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "OpenAudit-Desk-Identity" },
    body: body.toString(),
    redirect: "manual",
  });
  const tokenPayload = (await tokenResp.json()) as { access_token?: string; error?: string; interval?: number };
  if (tokenPayload.error === "authorization_pending" || tokenPayload.error === "slow_down") {
    return { state: "pending", interval: tokenPayload.interval };
  }
  if (!tokenPayload.access_token) {
    return { state: "error", status: 400, error: tokenPayload.error ?? "device_authorization_failed" };
  }

  const userResp = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${tokenPayload.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "OpenAudit-Desk-Identity" },
    redirect: "manual",
  });
  if (!userResp.ok) return { state: "error", status: 502, error: "github_user_fetch_failed" };
  const ghUser = (await userResp.json()) as { id: number; login: string; name?: string; avatar_url?: string };

  db.prepare("UPDATE auth_challenges SET consumed = 1 WHERE id = ?").run(ticket);
  const user = upsertUser(db, {
    handle: ghUser.login,
    displayName: ghUser.name || ghUser.login,
    avatarUrl: ghUser.avatar_url ?? null,
    provider: "github_device",
    githubUid: String(ghUser.id),
    githubHandle: ghUser.login,
  });
  const { token, expiresAt } = createSession(db, user.id, "contributor_pass");
  return { state: "authorized", user, contributor_pass: token, expires_at: expiresAt };
}
