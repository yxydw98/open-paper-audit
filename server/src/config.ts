import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "../..");

export interface AppConfig {
  port: number;
  appOrigin: string;
  databaseUrl: string;
  dbPath: string;
  seedPath: string;
  webDistPath: string;
  sessionSecret: string;
  allowDevLogin: boolean;
  githubClientId: string;
  zhihuClientId: string;
  zhihuClientSecret: string;
  zhihuRedirectUri: string;
  adminToken: string;
  centerGroupHandles: string[];
  openaiApiKey: string;
  openaiBaseUrl: string;
  gptAstraModel: string;
  gptAstraReasoningEffort: string;
  geminiApiKey: string;
  geminiBaseUrl: string;
  geminiNeonModel: string;
  geminiNeonThinkingLevel: string;
}

function resolveSeedPath(): string {
  const candidates = [
    path.join(process.cwd(), "data", "seed_papers.json"),
    path.join(ROOT_DIR, "data", "seed_papers.json"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const port = Number(process.env.PORT ?? 8787);
  const vercelOrigin = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "";
  const appOrigin = (process.env.APP_ORIGIN || vercelOrigin || `http://localhost:${port}`).replace(/\/+$/, "");
  const databaseUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();

  return {
    port,
    appOrigin,
    databaseUrl,
    dbPath: process.env.DB_PATH
      ? path.resolve(ROOT_DIR, process.env.DB_PATH)
      : path.join(ROOT_DIR, "data", "audit.sqlite3"),
    seedPath: resolveSeedPath(),
    webDistPath: path.join(ROOT_DIR, "web", "dist"),
    sessionSecret: process.env.SESSION_SECRET ?? "open-paper-audit-dev-secret-change-me",
    allowDevLogin: process.env.ALLOW_DEV_LOGIN === "1",
    githubClientId: (process.env.GITHUB_CLIENT_ID ?? "").trim(),
    zhihuClientId: (process.env.ZHIHU_CLIENT_ID ?? "").trim(),
    zhihuClientSecret: (process.env.ZHIHU_CLIENT_SECRET ?? "").trim(),
    zhihuRedirectUri: (process.env.ZHIHU_REDIRECT_URI ?? `${appOrigin}/api/auth/zhihu/callback`).trim(),
    adminToken: (process.env.ADMIN_TOKEN ?? "").trim(),
    centerGroupHandles: (process.env.CENTER_GROUP_HANDLES ?? "yxydw98")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    openaiApiKey: (process.env.OPENAI_API_KEY ?? "").trim(),
    openaiBaseUrl: (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    gptAstraModel: (process.env.GPT_ASTRA_MODEL ?? "gpt-6.3-astra").trim(),
    gptAstraReasoningEffort: (process.env.GPT_ASTRA_REASONING_EFFORT ?? "high").trim(),
    geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
    geminiBaseUrl: (process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, ""),
    geminiNeonModel: (process.env.GEMINI_NEON_MODEL ?? "gemini-neon").trim(),
    geminiNeonThinkingLevel: (process.env.GEMINI_NEON_THINKING_LEVEL ?? "HIGH").trim(),
    ...overrides,
  };
}
