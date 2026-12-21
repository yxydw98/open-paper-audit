import { useCallback, useEffect, useState } from "react";
import { api, type AccountState, type PaperDetailData, type PaperSummary, type StatsData } from "./api";
import { AgentPromptBar } from "./components/AgentPromptBar";
import { AuthModal } from "./components/AuthModal";
import { AuthorRankings } from "./components/AuthorRankings";
import { Header, type ViewName } from "./components/Header";
import { Methodology } from "./components/Methodology";
import { OrgRankings } from "./components/OrgRankings";
import { PaperDetail } from "./components/PaperDetail";
import { PaperList } from "./components/PaperList";
import { StatsStrip } from "./components/StatsStrip";
import { SubmitPaper } from "./components/SubmitPaper";
import { t, type Lang } from "./i18n";

function initialLang(): Lang {
  const qp = new URLSearchParams(window.location.search).get("lang");
  if (qp === "en" || qp === "zh") return qp;
  const saved = window.localStorage.getItem("openaudit_lang");
  if (saved === "en" || saved === "zh") return saved;
  return "zh";
}

export default function App() {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [view, setView] = useState<ViewName>("papers");
  const [account, setAccount] = useState<AccountState | null>(null);
  const [stats, setStats] = useState<StatsData | null>(null);
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [loadingPapers, setLoadingPapers] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [selectedPaperId, setSelectedPaperId] = useState<number | null>(() => {
    const qp = new URLSearchParams(window.location.search).get("paper");
    return qp && /^\d+$/.test(qp) ? Number(qp) : null;
  });
  const [selectedPaper, setSelectedPaper] = useState<PaperDetailData | null>(null);
  const [selectedOrgSlug, setSelectedOrgSlug] = useState<string | null>(null);
  const [selectedAuthorSlug, setSelectedAuthorSlug] = useState<string | null>(null);
  const [showAuth, setShowAuth] = useState(false);

  const setLang = (next: Lang) => {
    setLangState(next);
    window.localStorage.setItem("openaudit_lang", next);
    const url = new URL(window.location.href);
    url.searchParams.set("lang", next);
    window.history.replaceState({}, "", url.toString());
  };

  const refreshAccount = useCallback(() => {
    api.account(lang).then(setAccount).catch(console.error);
  }, [lang]);

  const refreshStats = useCallback(() => {
    api.stats().then(setStats).catch(console.error);
  }, []);

  const refreshPapers = useCallback(() => {
    setLoadingPapers(true);
    const params: Record<string, string> = {};
    if (query.trim()) params.q = query.trim();
    if (filter === "dual_confirmed" || filter === "disputed" || filter === "pending_llm") params.status = filter;
    else if (filter === "retracted" || filter === "editors_note" || filter === "corrected") params.journal_status = filter;
    else if (filter === "bilibili_1732848825" || filter === "other") params.source = filter;
    api.papers(params)
      .then((res) => setPapers(res.items))
      .catch(console.error)
      .finally(() => setLoadingPapers(false));
  }, [query, filter]);

  const refreshDetail = useCallback((id: number) => {
    api.paperDetail(id).then(setSelectedPaper).catch(console.error);
  }, []);

  useEffect(() => {
    refreshAccount();
    refreshStats();
  }, [refreshAccount, refreshStats]);

  useEffect(() => {
    const timer = setTimeout(refreshPapers, 120);
    return () => clearTimeout(timer);
  }, [refreshPapers]);

  useEffect(() => {
    if (selectedPaperId === null) {
      setSelectedPaper(null);
      return;
    }
    refreshDetail(selectedPaperId);
  }, [selectedPaperId, refreshDetail]);

  const navigate = (next: ViewName) => {
    setView(next);
    setSelectedPaperId(null);
    if (next !== "orgs") setSelectedOrgSlug(null);
    if (next !== "authors") setSelectedAuthorSlug(null);
  };

  const openOrg = (slug: string) => {
    setSelectedPaperId(null);
    setSelectedOrgSlug(slug);
    setView("orgs");
  };

  const openAuthor = (slug: string) => {
    setSelectedPaperId(null);
    setSelectedAuthorSlug(slug);
    setView("authors");
  };

  const handleLogout = async () => {
    await api.logout();
    refreshAccount();
  };

  return (
    <div>
      <Header
        lang={lang}
        setLang={setLang}
        view={view}
        onNavigate={navigate}
        account={account}
        onOpenAuth={() => setShowAuth(true)}
        onLogout={handleLogout}
      />

      <main className="container">
        {selectedPaperId !== null && selectedPaper ? (
          <PaperDetail
            lang={lang}
            paper={selectedPaper}
            account={account}
            onBack={() => setSelectedPaperId(null)}
            onRefresh={() => {
              refreshDetail(selectedPaperId);
              refreshPapers();
              refreshStats();
            }}
            onRequireAuth={() => setShowAuth(true)}
            onSelectOrg={openOrg}
            onSelectAuthor={openAuthor}
          />
        ) : view === "papers" ? (
          <>
            <div className="hero">
              <h1>{t("brand", lang)}</h1>
              <p>
                {t("tagline", lang)}{" "}
                <a href="https://space.bilibili.com/1732848825" target="_blank" rel="noreferrer">
                  {lang === "zh" ? "初始线索：B站 1732848825（耿同学讲故事）" : "Seed source: Bilibili 1732848825"}
                </a>
                .
              </p>
            </div>
            <AgentPromptBar lang={lang} />
            <StatsStrip stats={stats} lang={lang} />
            <PaperList
              lang={lang}
              papers={papers}
              loading={loadingPapers}
              query={query}
              setQuery={setQuery}
              filter={filter}
              setFilter={setFilter}
              onSelectPaper={(id) => setSelectedPaperId(id)}
              onSelectOrg={openOrg}
              onSelectAuthor={openAuthor}
            />
          </>
        ) : view === "orgs" ? (
          <OrgRankings
            lang={lang}
            initialSlug={selectedOrgSlug}
            onSelectPaper={(id) => setSelectedPaperId(id)}
            onSelectAuthor={openAuthor}
          />
        ) : view === "authors" ? (
          <AuthorRankings
            lang={lang}
            initialSlug={selectedAuthorSlug}
            onSelectPaper={(id) => setSelectedPaperId(id)}
            onSelectOrg={openOrg}
          />
        ) : view === "submit" ? (
          <SubmitPaper
            lang={lang}
            account={account}
            onRequireAuth={() => setShowAuth(true)}
            onSubmitted={(id) => {
              refreshPapers();
              refreshStats();
              setSelectedPaperId(id);
            }}
          />
        ) : (
          <Methodology lang={lang} />
        )}
      </main>

      <footer className="container footer">
        <span>{lang === "zh" ? "照妖镜 · OpenAudit Desk" : "OpenAudit Desk · 照妖镜"} · {t("openSource", lang)} · GPT-6.3 Astra (High) & Gemini Neon (High)</span>
        <span>
          {lang === "zh" ? "认证架构对齐 " : "Auth architecture aligned with "}
          <a href="https://www.goldbach.tech" target="_blank" rel="noreferrer">Goldbach.tech</a>
        </span>
      </footer>

      {showAuth ? (
        <AuthModal
          lang={lang}
          account={account}
          onClose={() => setShowAuth(false)}
          onAuthenticated={() => refreshAccount()}
        />
      ) : null}
    </div>
  );
}
