import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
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
  `);

  return db;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";
}
