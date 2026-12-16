import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

/** Inicio > current page. A detail level can be added by 019 through \`detail\` (search param, no new route). */
export function Breadcrumbs({ current, detail }: { readonly current: string | null; readonly detail?: string }): ReactElement {
  const { t } = useTranslation();
  const trail = [current, detail].filter((item): item is string => typeof item === "string" && item !== "");
  return (
    <nav aria-label={t("shell.breadcrumbs")}>
      <ol className="flex flex-wrap items-center gap-1 text-[13px] text-muted-foreground">
        <li>
          {trail.length === 0 ? (
            <span aria-current="page">{t("title")}</span>
          ) : (
            <Link to="/" className="transition-ui hover:text-foreground hover:underline">
              {t("title")}
            </Link>
          )}
        </li>
        {trail.map((label, index) => (
          <li key={label} className="flex items-center gap-1">
            <span aria-hidden="true">/</span>
            {index === trail.length - 1 ? <span aria-current="page">{label}</span> : <span>{label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}
