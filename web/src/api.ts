export interface AccountUser {
  id: number;
  handle: string;
  name: string;
  avatar_url: string | null;
  provider: string;
  github_handle: string | null;
  zhihu_name: string | null;
  role: string;
  is_center_reviewer?: boolean;
}

export interface AccountState {
  authenticated: boolean;
  label: string;
  user: AccountUser | null;
  methods: {
    github_device: boolean;
    github_gist: boolean;
    zhihu_oauth: boolean;
    dev_login: boolean;
  };
}

export interface PaperOrg {
  id: number;
  slug: string;
  name_en: string;
  name_zh: string;
  country: string;
  is_primary: number;
}

export interface PaperAuthor {
  id: number;
  slug: string;
  name_en: string;
  name_zh: string;
  author_role: string;
  author_order: number;
}

export interface ModelSummary {
  model_slot: "gpt_astra_high" | "gemini_neon_high";
  model_id: string;
  reasoning_effort: string;
  audit_mode: string;
  verdict: string;
  confidence: number;
  severity_score: number;
}

export interface PaperSummary {
  id: number;
  doi: string;
  title: string;
  journal: string;
  published_date: string | null;
  article_url: string | null;
  retraction_doi: string | null;
  journal_status: string;
  status_note: string | null;
  audit_status: string;
  forensic_score: number;
  consensus_severity: number;
  source_channel: string;
  source_url: string | null;
  source_credit: string | null;
  source_files_count: number;
  summary_en: string | null;
  summary_zh: string | null;
  organizations: PaperOrg[];
  authors: PaperAuthor[];
  model_summaries: ModelSummary[];
  findings_count: number;
  community_reports_count?: number;
  pending_reports_count?: number;
}

export interface ForensicFinding {
  id: number;
  severity: string;
  category: string;
  file_name: string;
  location: string;
  summary_en: string;
  summary_zh: string;
  evidence: Record<string, unknown>;
}

export interface ModelAuditDetail extends ModelSummary {
  reasoning_en: string;
  reasoning_zh: string;
  key_findings: string[];
  created_at: number;
}

export interface ReplyItem {
  id: number;
  submitter_handle: string;
  affiliation: string | null;
  statement: string;
  evidence_url: string | null;
  created_at: number;
}

export interface CommunityAuditReport {
  id: number;
  paper_id: number;
  paper_doi?: string;
  paper_title?: string;
  submitter_handle: string;
  tool_name: string;
  model_name: string;
  verdict: "confirmed_issues" | "needs_human_review" | "no_issues_found";
  confidence: number;
  severity_score: number;
  summary_en: string;
  summary_zh: string;
  key_findings: string[];
  evidence: Record<string, unknown>;
  review_status: "pending_review" | "verified" | "rejected";
  reviewed_by_handle: string | null;
  review_note: string | null;
  promoted_slot: "gpt_astra_high" | "gemini_neon_high" | null;
  reviewed_at: number | null;
  created_at: number;
}

export interface PaperDetailData extends PaperSummary {
  findings: ForensicFinding[];
  model_audits: ModelAuditDetail[];
  replies: ReplyItem[];
  community_reports: CommunityAuditReport[];
}

export interface StatsData {
  total_papers: number;
  dual_confirmed: number;
  retracted: number;
  editors_note: number;
  pending_llm: number;
  disputed: number;
  avg_forensic_score: number;
  flagged_organizations: number;
  flagged_authors: number;
  total_findings: number;
  community_reports?: number;
  pending_reviews?: number;
}

export interface OrgRankingItem {
  id: number;
  slug: string;
  name_en: string;
  name_zh: string;
  country: string;
  org_type: string;
  total_papers: number;
  dual_confirmed_count: number;
  retracted_count: number;
  editors_note_count: number;
  avg_severity: number;
  weighted_score: number;
  author_count: number;
}

export interface AuthorRankingItem {
  id: number;
  slug: string;
  name_en: string;
  name_zh: string;
  primary_org_slug: string | null;
  primary_org_en: string | null;
  primary_org_zh: string | null;
  total_papers: number;
  corresponding_papers: number;
  dual_confirmed_count: number;
  retracted_count: number;
  editors_note_count: number;
  avg_severity: number;
  weighted_score: number;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string; error?: string }).message || (data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  account: (lang: string) => reqJson<AccountState>(`/api/frontend/account?lang=${lang}`),
  stats: () => reqJson<StatsData>("/api/stats"),
  papers: (params: Record<string, string>) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
    return reqJson<{ items: PaperSummary[]; total: number }>(`/api/papers?${qs.toString()}`);
  },
  paperDetail: (id: number) => reqJson<PaperDetailData>(`/api/papers/${id}`),
  orgRankings: (sort = "weighted_score") => reqJson<{ items: OrgRankingItem[] }>(`/api/rankings/organizations?sort=${sort}`),
  orgDetail: (slug: string) => reqJson<{ organization: Record<string, string>; ranking: OrgRankingItem; papers: PaperSummary[]; authors: AuthorRankingItem[] }>(`/api/organizations/${slug}`),
  authorRankings: (sort = "weighted_score", correspondingOnly = false) =>
    reqJson<{ items: AuthorRankingItem[] }>(`/api/rankings/authors?sort=${sort}&corresponding_only=${correspondingOnly ? "1" : "0"}`),
  authorDetail: (slug: string) => reqJson<{ author: Record<string, string>; ranking: AuthorRankingItem; papers: Array<PaperSummary & { author_role: string }> }>(`/api/authors/${slug}`),
  submitPaper: (formData: FormData) => reqJson<{ paper_id: number; audit_status?: string; paper?: PaperSummary }>("/api/papers/submit", { method: "POST", body: formData }),
  reaudit: (id: number) => reqJson<{ ok: boolean }>(`/api/papers/${id}/reaudit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  postReply: (id: number, payload: { affiliation?: string; statement: string; evidence_url?: string }) =>
    reqJson<ReplyItem>(`/api/papers/${id}/reply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
  auditReports: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
    return reqJson<{ items: CommunityAuditReport[]; total: number }>(`/api/audit-reports${qs.toString() ? `?${qs.toString()}` : ""}`);
  },
  submitCommunityReport: (
    paperId: number,
    payload: {
      tool_name: string;
      model_name: string;
      verdict: "confirmed_issues" | "needs_human_review" | "no_issues_found";
      confidence?: number;
      severity_score?: number;
      summary_en?: string;
      summary_zh?: string;
      key_findings?: string[];
      evidence?: Record<string, unknown>;
    }
  ) =>
    reqJson<{ report: CommunityAuditReport }>(`/api/papers/${paperId}/audit-reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  reviewAuditReport: (
    reportId: number,
    payload: {
      review_status: "verified" | "rejected" | "pending_review";
      review_note?: string;
      promote_slot?: "gpt_astra_high" | "gemini_neon_high" | null;
    }
  ) =>
    reqJson<{ report: CommunityAuditReport; paper: PaperSummary }>(`/api/audit-reports/${reportId}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  gistChallenge: (handle: string, purpose: "contributor_auth" | "zhihu_link" = "contributor_auth") =>
    reqJson<{ challenge_id: string; filename: string; proof_text: string; expires_in: number }>("/api/auth/github/gist/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, purpose }),
    }),
  gistVerify: (challenge_id: string, gist_url: string) =>
    reqJson<{ user: AccountUser; contributor_pass: string }>("/api/auth/github/gist/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challenge_id, gist_url }),
    }),
  deviceStart: (handle: string) =>
    reqJson<{ ticket: string; user_code: string; verification_uri: string; expires_in: number; interval: number }>("/api/auth/github/device/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle }),
    }),
  devicePoll: (ticket: string) =>
    reqJson<{ state: "pending" | "authorized"; interval?: number; user?: AccountUser; contributor_pass?: string }>("/api/auth/github/device/poll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket }),
    }),
  devLogin: (handle: string, display_name: string) =>
    reqJson<{ user: AccountUser; contributor_pass: string }>("/api/auth/dev/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, display_name }),
    }),
  logout: () => reqJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
};
