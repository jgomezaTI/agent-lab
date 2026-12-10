import type { EnrichedChangeItem } from "../types/api";

export interface ChangeLifecycleStage {
  id: "request" | "patch" | "dev_deploy" | "verify_front" | "testing_pr" | "master_4eyes";
  number: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  state: "done" | "current" | "waiting" | "locked";
  hint: string;
}

export function deriveChangeStages(item: EnrichedChangeItem): ChangeLifecycleStage[] {
  const latestRev = item.revisions[item.revisions.length - 1] ?? null;
  const patchDone = Boolean(latestRev && latestRev.status === "ready_for_pr");

  const depStatus = item.latest_deployment?.status ?? null;
  const depDone = depStatus === "deployed";
  const depWaiting = depStatus === "awaiting_manual_pull";

  const verDone = item.latest_verification?.status === "passed";
  const frStatus = item.latest_front_review?.status ?? null;
  const frDone = frStatus === "approved" || frStatus === "skipped_not_applicable";
  const verifyFrontDone = verDone && frDone;

  const testingPr = item.pull_requests.find((p) => p.target_branch === "testing") ?? null;
  const testingMerged = testingPr?.status === "merged";

  const masterPr = item.pull_requests.find((p) => p.target_branch === "master") ?? null;
  const masterMerged = masterPr?.status === "merged";

  return [
    {
      id: "request",
      number: 1,
      label: "Solicitud",
      state: "done",
      hint: "Solicitud registrada con rama feature asignada.",
    },
    {
      id: "patch",
      number: 2,
      label: "Parche & Nivel 1",
      state: patchDone ? "done" : "current",
      hint: patchDone
        ? "Parche generado y validado dentro de allowed_paths."
        : "Siguiente paso: ejecuta '1. Generar Parche'.",
    },
    {
      id: "dev_deploy",
      number: 3,
      label: "Dev /gitPull",
      state: depDone ? "done" : depWaiting ? "waiting" : patchDone ? "current" : "locked",
      hint: depDone
        ? "Rama feature desplegada en desarrollo."
        : depWaiting
          ? "Selecciona la rama en /gitPull y pulsa 'Confirmar /gitPull manual'."
          : patchDone
            ? "Siguiente paso: ejecuta '2. Cargar en Dev (/gitPull)'."
            : "Bloqueado hasta generar el parche.",
    },
    {
      id: "verify_front",
      number: 4,
      label: "Verify & FrontReviewer",
      state: verifyFrontDone ? "done" : depDone ? "current" : "locked",
      hint: verifyFrontDone
        ? "Verificación funcional y revisión visual aprobadas."
        : depDone
          ? "Siguiente paso: ejecuta '3. Verificar Dev' y '4. FrontReviewer'."
          : "Bloqueado hasta completar el despliegue en desarrollo.",
    },
    {
      id: "testing_pr",
      number: 5,
      label: "PR testing",
      state: testingMerged ? "done" : patchDone && (verifyFrontDone || !item.latest_deployment) ? "current" : "locked",
      hint: testingMerged
        ? "PR mergeado en rama testing."
        : testingPr
          ? "PR abierto hacia testing: revísalo y pulsa '6. Mergear testing'."
          : "Abre el PR hacia testing una vez validado en desarrollo.",
    },
    {
      id: "master_4eyes",
      number: 6,
      label: "4-Eyes master",
      state: masterMerged ? "done" : masterPr || testingMerged ? "current" : "locked",
      hint: masterMerged
        ? "Promovido a producción (master) con aprobación 4-eyes."
        : masterPr
          ? "Requiere un aprobador distinto al solicitante con SHA exacto."
          : "Disponible después de mergear el PR en testing.",
    },
  ];
}

interface ChangeStageStepperProps {
  item: EnrichedChangeItem;
}

export function ChangeStageStepper({ item }: ChangeStageStepperProps) {
  const stages = deriveChangeStages(item);
  const currentStage =
    stages.find((s) => s.state === "waiting" || s.state === "current") ?? stages[stages.length - 1];

  return (
    <div
      aria-label="Progreso por etapas del cambio"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {stages.map((st) => {
          const badgeCls =
            st.state === "done"
              ? "border-emerald-700/70 bg-emerald-950/40 text-emerald-300"
              : st.state === "waiting"
                ? "border-amber-600 bg-amber-950/50 text-amber-200"
                : st.state === "current"
                  ? "border-cyan-500 bg-cyan-950/50 text-cyan-200"
                  : "border-slate-800 bg-slate-950/70 text-slate-500";
          return (
            <div key={st.id} className={`rounded-lg border px-2.5 py-2 text-[11px] ${badgeCls}`}>
              <div className="font-mono text-[10px] opacity-80">Etapa {st.number}</div>
              <div className="font-semibold mt-0.5 leading-tight">{st.label}</div>
            </div>
          );
        })}
      </div>
      <div className="text-xs text-cyan-200 bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2">
        <span className="font-semibold text-cyan-400">Guía de estado:</span> {currentStage.hint}
      </div>
    </div>
  );
}
