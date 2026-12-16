import { Link } from "@tanstack/react-router";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth/index";

/** Quick links only navigate: opening a form by URL would need new search params (spec 018 Q18-14). */
const NEW_CLIENT = { labelKey: "actions.newClient", ability: "clients:crear", to: "/clients" } as const;
const NEW_SECRET = { labelKey: "actions.newSecret", ability: "secretos:crear", to: "/vault" } as const;
const REVIEW_APPROVALS = { labelKey: "dashboard.reviewApprovals", ability: "mcp_factory:aprobar", to: "/approvals" } as const;
const NEW_JIRA_CONNECTION = { labelKey: "actions.newJiraConnection", ability: "integraciones:configurar", to: "/integrations" } as const;
const TASKS = [NEW_CLIENT, NEW_SECRET, REVIEW_APPROVALS, NEW_JIRA_CONNECTION] as const;

export function FrequentTasks(): ReactElement | null {
  const { t } = useTranslation();
  const headingId = useId();
  const allowed = [
    usePermission(NEW_CLIENT.ability),
    usePermission(NEW_SECRET.ability),
    usePermission(REVIEW_APPROVALS.ability),
    usePermission(NEW_JIRA_CONNECTION.ability),
  ];
  const tasks = TASKS.filter((_, index) => allowed[index] === true);
  if (tasks.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg bg-card shadow-card p-4">
      <h2 id={headingId} className="text-base font-semibold leading-6 tracking-title">
        {t("dashboard.frequentTasks")}
      </h2>
      <ul className="flex flex-col gap-1">
        {tasks.map((task) => (
          <li key={task.to + task.labelKey}>
            <Link to={task.to} className="flex min-h-9 items-center rounded-md px-2 text-sm text-foreground hover:bg-accent">
              {t(task.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
