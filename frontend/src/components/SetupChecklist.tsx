import { CheckCircle2, Circle } from "lucide-react";
import type { NavTab } from "./Layout";

export interface OnboardingChecklistStep {
  step_id: "vault" | "product" | "repo" | "manual" | "workflow";
  step_number: 1 | 2 | 3 | 4 | 5;
  title: string;
  description: string;
  completed: boolean;
  target_tab: NavTab;
  cta_label: string;
}

interface SetupChecklistProps {
  steps: OnboardingChecklistStep[];
  onNavigate?: (tab: NavTab) => void;
}

export function SetupChecklist({ steps, onNavigate }: SetupChecklistProps) {
  const completedCount = steps.filter((s) => s.completed).length;

  return (
    <section
      aria-label="Guía de configuración inicial"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
    >
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-sm font-semibold text-white">Guía de Configuración Inicial (Paso a Paso)</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Sigue este orden para dejar un producto listo sin editar archivos locales ni usar CLI.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-cyan-950/80 border border-cyan-700/60 text-xs font-medium text-cyan-300">
          {completedCount}/{steps.length} completados
        </span>
      </div>

      <ol className="space-y-2.5">
        {steps.map((step) => (
          <li
            key={step.step_id}
            className={`rounded-lg border p-3 flex items-center justify-between gap-4 ${
              step.completed
                ? "border-emerald-800/50 bg-emerald-950/20"
                : "border-slate-800 bg-slate-950/70"
            }`}
          >
            <div className="flex items-start gap-3">
              {step.completed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Paso {step.step_number}: {step.title}{" "}
                  <span
                    className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      step.completed
                        ? "bg-emerald-900/60 text-emerald-300"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {step.completed ? "Completado" : "Pendiente"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">{step.description}</p>
              </div>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(step.target_tab)}
                className={`px-3 py-1.5 rounded text-xs font-medium shrink-0 ${
                  step.completed
                    ? "bg-slate-800 hover:bg-slate-700 text-slate-200"
                    : "bg-cyan-600 hover:bg-cyan-500 text-white"
                }`}
              >
                {step.cta_label}
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
