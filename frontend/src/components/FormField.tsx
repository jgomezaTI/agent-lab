import type { ReactNode } from "react";

interface FormFieldProps {
  id: string;
  label: string;
  required?: boolean;
  helper?: string;
  example?: string;
  error?: string | null;
  children: ReactNode;
}

/**
 * Accessible form field wrapper providing consistent Spanish label, helper context,
 * concrete example, and inline preventive validation feedback.
 */
export function FormField({
  id,
  label,
  required = false,
  helper,
  example,
  error,
  children,
}: FormFieldProps) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-slate-200">
        {label}
        {required && <span className="text-rose-400 ml-1" aria-hidden="true">*</span>}
      </label>
      {children}
      {error && (
        <p role="alert" className="text-[11px] text-rose-300">
          {error}
        </p>
      )}
      {(helper || example) && (
        <p className="text-[11px] text-slate-400 leading-relaxed">
          {helper}
          {helper && example ? " · " : ""}
          {example && (
            <span className="text-slate-300">
              Ej: <code className="font-mono text-cyan-300/90">{example}</code>
            </span>
          )}
        </p>
      )}
    </div>
  );
}
