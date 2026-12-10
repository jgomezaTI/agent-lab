interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/60 p-5 text-center space-y-2">
      <div className="text-xs font-semibold text-slate-200">{title}</div>
      <p className="text-xs text-slate-400 max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-1 px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 text-xs font-medium text-white"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
