import type { AccountState } from "../api";
import { t, type Lang } from "../i18n";
import { BrandMark } from "./BrandMark";

export type ViewName = "papers" | "orgs" | "authors" | "submit" | "method";

interface Props {
  lang: Lang;
  setLang: (l: Lang) => void;
  view: ViewName;
  onNavigate: (v: ViewName) => void;
  account: AccountState | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({ lang, setLang, view, onNavigate, account, onOpenAuth, onLogout }: Props) {
  const navItems: Array<{ id: ViewName; label: string }> = [
    { id: "papers", label: t("navPapers", lang) },
    { id: "orgs", label: t("navOrgs", lang) },
    { id: "authors", label: t("navAuthors", lang) },
    { id: "submit", label: t("navSubmit", lang) },
    { id: "method", label: t("navMethod", lang) },
  ];

  return (
    <header className="header">
      <div className="container header-inner">
        <div className="brand" onClick={() => onNavigate("papers")}>
          <div className="brand-mark">
            <BrandMark size={36} />
          </div>
          <div className="brand-text">
            <span className="brand-title">{t("brand", lang)}</span>
            <span className="brand-sub">
              {lang === "zh" ? `OpenAudit Desk · ${t("openSource", lang)}` : `照妖镜 · ${t("openSource", lang)}`}
            </span>
          </div>
        </div>

        <nav className="nav">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-btn ${view === item.id ? "active" : ""}`}
              onClick={() => onNavigate(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="header-actions">
          <button
            className="btn btn-sm"
            onClick={() => setLang(lang === "zh" ? "en" : "zh")}
            aria-label="Toggle language"
          >
            {lang === "zh" ? "EN" : "中文"}
          </button>

          {account?.authenticated && account.user ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="badge badge-info">
                @{account.user.github_handle || account.user.handle}
              </span>
              <button className="btn btn-sm" onClick={onLogout}>
                {t("signOut", lang)}
              </button>
            </div>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={onOpenAuth}>
              {t("signIn", lang)}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
