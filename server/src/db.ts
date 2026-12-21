import fs from "node:fs";
import path from "node:path";
import { Pool } from "@neondatabase/serverless";
import { attachDatabasePool } from "@vercel/functions";

export type DbDriver = "postgres" | "sqlite";

export interface DbClient {
  driver: DbDriver;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  insertReturningId(sql: string, params?: unknown[]): Promise<number>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  let out = "";
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== "\\") {
      inSingle = !inSingle;
      out += ch;
    } else if (ch === "?" && !inSingle) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

let cachedPool: Pool | null = null;

function getPgPool(connectionString: string): Pool {
  if (!cachedPool) {
    cachedPool = new Pool({ connectionString });
    attachDatabasePool(cachedPool);
  }
  return cachedPool;
}

export function openPostgresDb(connectionString: string): DbClient {
  const pool = getPgPool(connectionString);
  return {
    driver: "postgres",
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await pool.query(toPgPlaceholders(sql), params);
      return res.rows as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const res = await pool.query(toPgPlaceholders(sql), params);
      return (res.rows[0] as T | undefined) ?? null;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const res = await pool.query(toPgPlaceholders(sql), params);
      return { changes: Number(res.rowCount ?? 0) };
    },
    async insertReturningId(sql: string, params: unknown[] = []): Promise<number> {
      const trimmed = sql.trim().replace(/;$/, "");
      const hasReturning = /\bRETURNING\b/i.test(trimmed);
      const finalSql = hasReturning ? trimmed : `${trimmed} RETURNING id`;
      const res = await pool.query(toPgPlaceholders(finalSql), params);
      return Number(res.rows[0]?.id ?? 0);
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async close(): Promise<void> {
      // Do not close the shared module-level pool inside serverless warm handlers;
      // only close when explicitly invoked by CLI scripts.
      if (cachedPool) {
        await cachedPool.end();
        cachedPool = null;
      }
    },
  };
}

export async function openSqliteDb(dbPath: string): Promise<DbClient> {
  const { DatabaseSync } = await import("node:sqlite");
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");

  const toSqlParams = (params: unknown[]) =>
    params.map((p) => (p === undefined ? null : (p as string | number | bigint | Uint8Array | null)));

  return {
    driver: "sqlite",
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      return db.prepare(sql).all(...toSqlParams(params)) as unknown as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const row = db.prepare(sql).get(...toSqlParams(params));
      return (row as T | undefined) ?? null;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const info = db.prepare(sql).run(...toSqlParams(params));
      return { changes: Number(info.changes ?? 0) };
    },
    async insertReturningId(sql: string, params: unknown[] = []): Promise<number> {
      const info = db.prepare(sql).run(...toSqlParams(params));
      return Number(info.lastInsertRowid);
    },
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },
    async close(): Promise<void> {
      db.close();
    },
  };
}

export async function openDatabase(options: { databaseUrl?: string; dbPath: string }): Promise<DbClient> {
  if (options.databaseUrl) {
    return openPostgresDb(options.databaseUrl);
  }
  return openSqliteDb(options.dbPath);
}

export async function initSchema(db: DbClient): Promise<void> {
  if (db.driver === "postgres") {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        handle TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        avatar_url TEXT,
        provider TEXT NOT NULL,
        github_uid TEXT,
        github_handle TEXT,
        zhihu_uid TEXT,
        zhihu_name TEXT,
        role TEXT NOT NULL DEFAULT 'contributor',
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        expires_at BIGINT NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_challenges (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        handle TEXT,
        challenge TEXT,
        device_code TEXT,
        user_code TEXT,
        verification_uri TEXT,
        purpose TEXT,
        link_user_id INTEGER,
        expires_at BIGINT NOT NULL,
        consumed INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS organizations (
        id SERIAL PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name_en TEXT NOT NULL,
        name_zh TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT 'CN',
        org_type TEXT NOT NULL DEFAULT 'university'
      );

      CREATE TABLE IF NOT EXISTS authors (
        id SERIAL PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name_en TEXT NOT NULL,
        name_zh TEXT NOT NULL,
        primary_org_id INTEGER REFERENCES organizations(id),
        orcid TEXT
      );

      CREATE TABLE IF NOT EXISTS papers (
        id SERIAL PRIMARY KEY,
        doi TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        journal TEXT NOT NULL,
        published_date TEXT,
        article_url TEXT,
        retraction_doi TEXT,
        journal_status TEXT NOT NULL DEFAULT 'published',
        status_note TEXT,
        audit_status TEXT NOT NULL DEFAULT 'pending_llm',
        forensic_score INTEGER NOT NULL DEFAULT 0,
        consensus_severity INTEGER NOT NULL DEFAULT 0,
        source_channel TEXT NOT NULL DEFAULT 'direct',
        source_url TEXT,
        source_credit TEXT,
        submitted_by_user_id INTEGER REFERENCES users(id),
        source_files_count INTEGER NOT NULL DEFAULT 0,
        summary_en TEXT,
        summary_zh TEXT,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS paper_authors (
        paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
        author_role TEXT NOT NULL DEFAULT 'co_author',
        author_order INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (paper_id, author_id)
      );

      CREATE TABLE IF NOT EXISTS paper_organizations (
        paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        is_primary INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (paper_id, organization_id)
      );

      CREATE TABLE IF NOT EXISTS forensic_findings (
        id SERIAL PRIMARY KEY,
        paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        file_name TEXT NOT NULL,
        location TEXT,
        summary_en TEXT NOT NULL,
        summary_zh TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '{}',
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS model_audits (
        id SERIAL PRIMARY KEY,
        paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        model_slot TEXT NOT NULL,
        model_id TEXT NOT NULL,
        reasoning_effort TEXT NOT NULL,
        audit_mode TEXT NOT NULL,
        verdict TEXT NOT NULL,
        confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
        severity_score INTEGER NOT NULL DEFAULT 0,
        reasoning_en TEXT NOT NULL,
        reasoning_zh TEXT NOT NULL,
        key_findings_json TEXT NOT NULL DEFAULT '[]',
        raw_response_json TEXT NOT NULL DEFAULT '{}',
        created_at BIGINT NOT NULL,
        UNIQUE (paper_id, model_slot)
      );

      CREATE TABLE IF NOT EXISTS right_of_reply (
        id SERIAL PRIMARY KEY,
        paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        submitter_user_id INTEGER REFERENCES users(id),
        submitter_handle TEXT NOT NULL,
        affiliation TEXT,
        statement TEXT NOT NULL,
        evidence_url TEXT,
        status TEXT NOT NULL DEFAULT 'published',
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS community_audit_reports (
        id SERIAL PRIMARY KEY,
        paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        submitter_user_id INTEGER REFERENCES users(id),
        submitter_handle TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        model_name TEXT NOT NULL,
        verdict TEXT NOT NULL,
        confidence DOUBLE PRECISION NOT NULL DEFAULT 0.7,
        severity_score INTEGER NOT NULL DEFAULT 50,
        summary_en TEXT NOT NULL,
        summary_zh TEXT NOT NULL,
        key_findings_json TEXT NOT NULL DEFAULT '[]',
        evidence_json TEXT NOT NULL DEFAULT '{}',
        review_status TEXT NOT NULL DEFAULT 'pending_review',
        reviewed_by_user_id INTEGER REFERENCES users(id),
        reviewed_by_handle TEXT,
        review_note TEXT,
        promoted_slot TEXT,
        reviewed_at BIGINT,
        created_at BIGINT NOT NULL
      );
    `);
    return;
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      handle TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      avatar_url TEXT,
      provider TEXT NOT NULL,
      github_uid TEXT,
      github_handle TEXT,
      zhihu_uid TEXT,
      zhihu_name TEXT,
      role TEXT NOT NULL DEFAULT 'contributor',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auth_challenges (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      handle TEXT,
      challenge TEXT,
      device_code TEXT,
      user_code TEXT,
      verification_uri TEXT,
      purpose TEXT,
      link_user_id INTEGER,
      expires_at INTEGER NOT NULL,
      consumed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS organizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name_en TEXT NOT NULL,
      name_zh TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'CN',
      org_type TEXT NOT NULL DEFAULT 'university'
    );

    CREATE TABLE IF NOT EXISTS authors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name_en TEXT NOT NULL,
      name_zh TEXT NOT NULL,
      primary_org_id INTEGER,
      orcid TEXT,
      FOREIGN KEY (primary_org_id) REFERENCES organizations(id)
    );

    CREATE TABLE IF NOT EXISTS papers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doi TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      journal TEXT NOT NULL,
      published_date TEXT,
      article_url TEXT,
      retraction_doi TEXT,
      journal_status TEXT NOT NULL DEFAULT 'published',
      status_note TEXT,
      audit_status TEXT NOT NULL DEFAULT 'pending_llm',
      forensic_score INTEGER NOT NULL DEFAULT 0,
      consensus_severity INTEGER NOT NULL DEFAULT 0,
      source_channel TEXT NOT NULL DEFAULT 'direct',
      source_url TEXT,
      source_credit TEXT,
      submitted_by_user_id INTEGER,
      source_files_count INTEGER NOT NULL DEFAULT 0,
      summary_en TEXT,
      summary_zh TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (submitted_by_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS paper_authors (
      paper_id INTEGER NOT NULL,
      author_id INTEGER NOT NULL,
      author_role TEXT NOT NULL DEFAULT 'co_author',
      author_order INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (paper_id, author_id),
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE,
      FOREIGN KEY (author_id) REFERENCES authors(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS paper_organizations (
      paper_id INTEGER NOT NULL,
      organization_id INTEGER NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (paper_id, organization_id),
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE,
      FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS forensic_findings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      paper_id INTEGER NOT NULL,
      severity TEXT NOT NULL,
      category TEXT NOT NULL,
      file_name TEXT NOT NULL,
      location TEXT,
      summary_en TEXT NOT NULL,
      summary_zh TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS model_audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      paper_id INTEGER NOT NULL,
      model_slot TEXT NOT NULL,
      model_id TEXT NOT NULL,
      reasoning_effort TEXT NOT NULL,
      audit_mode TEXT NOT NULL,
      verdict TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0,
      severity_score INTEGER NOT NULL DEFAULT 0,
      reasoning_en TEXT NOT NULL,
      reasoning_zh TEXT NOT NULL,
      key_findings_json TEXT NOT NULL DEFAULT '[]',
      raw_response_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      UNIQUE (paper_id, model_slot),
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS right_of_reply (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      paper_id INTEGER NOT NULL,
      submitter_user_id INTEGER,
      submitter_handle TEXT NOT NULL,
      affiliation TEXT,
      statement TEXT NOT NULL,
      evidence_url TEXT,
      status TEXT NOT NULL DEFAULT 'published',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE,
      FOREIGN KEY (submitter_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS community_audit_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      paper_id INTEGER NOT NULL,
      submitter_user_id INTEGER,
      submitter_handle TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      model_name TEXT NOT NULL,
      verdict TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.7,
      severity_score INTEGER NOT NULL DEFAULT 50,
      summary_en TEXT NOT NULL,
      summary_zh TEXT NOT NULL,
      key_findings_json TEXT NOT NULL DEFAULT '[]',
      evidence_json TEXT NOT NULL DEFAULT '{}',
      review_status TEXT NOT NULL DEFAULT 'pending_review',
      reviewed_by_user_id INTEGER,
      reviewed_by_handle TEXT,
      review_note TEXT,
      promoted_slot TEXT,
      reviewed_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE,
      FOREIGN KEY (submitter_user_id) REFERENCES users(id),
      FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id)
    );
  `);
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "item"
  );
}
