import type { StatsData } from "../api";
import { t, type Lang } from "../i18n";

export function StatsStrip({ stats, lang }: { stats: StatsData | null; lang: Lang }) {
  const items = [
    { val: stats?.total_papers ?? "—", lbl: t("statsPapers", lang), cls: "" },
    { val: stats?.dual_confirmed ?? "—", lbl: t("statsDual", lang), cls: "danger" },
    { val: stats?.retracted ?? "—", lbl: t("statsRetracted", lang), cls: "danger" },
    { val: stats?.editors_note ?? "—", lbl: t("statsEdNote", lang), cls: "warn" },
    { val: stats?.flagged_organizations ?? "—", lbl: t("statsOrgs", lang), cls: "" },
    { val: stats?.flagged_authors ?? "—", lbl: t("statsAuthors", lang), cls: "" },
  ];
  return (
    <div className="stats-grid">
      {items.map((it) => (
        <div className="stat-card" key={it.lbl}>
          <div className={`stat-val ${it.cls}`}>{it.val}</div>
          <div className="stat-lbl">{it.lbl}</div>
        </div>
      ))}
    </div>
  );
}
