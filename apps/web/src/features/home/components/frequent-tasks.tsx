import { Link } from "@tanstack/react-router";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { MongoAbility } from "@casl/ability";
import { useAbility } from "@casl/react";

/** Quick links only navigate: opening a form by URL would need new search params (spec 018 Q18-14). */
const TASKS = [
  { labelKey: "actions.newClient", ability: "clients:crear", to: "/clients" },
  { labelKey: "actions.newSecret", ability: "secretos:crear", to: "/vault" },
  { labelKey: "dashboard.reviewApprovals", ability: "mcp_factory:aprobar", to: "/approvals" },
  { labelKey: "actions.newJiraConnection", ability: "integraciones:configurar", to: "/integrations" },
] as const;

export function FrequentTasks(): ReactElement | null {
  const { t } = useTranslation();
  const headingId = useId();
  const ability = useAbility<MongoAbility<[string, "all"]>>();
  const tasks = TASKS.filter((task) => ability.can(task.ability, "all"));
  if (tasks.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h2 id={headingId} className="text-base font-semibold">
        {t("dashboard.frequentTasks")}
      </h2>
      <ul className="flex flex-col gap-1">
        {tasks.map((task) => (
          <li key={task.to + task.labelKey}>
            <Link to={task.to} className="flex min-h-9 items-center rounded-md px-2 text-sm text-primary hover:bg-accent">
              {t(task.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
