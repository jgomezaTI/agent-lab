interface DiffViewerProps {
  unifiedDiff: string;
}

/**
 * XSS-safe unified diff viewer.
 * Renders every repository line exclusively as escaped React text nodes (never raw HTML).
 */
export function DiffViewer({ unifiedDiff }: DiffViewerProps) {
  const lines = unifiedDiff ? unifiedDiff.split("\n") : ["(Sin diff disponible aún)"];

  return (
    <div
      data-testid="xss-safe-diff-viewer"
      className="rounded-lg border border-slate-800 bg-slate-950 font-mono text-xs overflow-x-auto"
    >
      <div className="px-3 py-1.5 border-b border-slate-800 text-slate-400 flex justify-between">
        <span>Unified Diff (texto escapado · CSP estricto)</span>
        <span>{lines.length} líneas</span>
      </div>
      <pre className="p-3 leading-5">
        {lines.map((line, index) => {
          let rowClass = "text-slate-300";
          if (line.startsWith("+") && !line.startsWith("+++")) {
            rowClass = "bg-emerald-950/50 text-emerald-300";
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            rowClass = "bg-rose-950/50 text-rose-300";
          } else if (line.startsWith("@@")) {
            rowClass = "bg-cyan-950/40 text-cyan-300";
          }
          return (
            <div key={index} className={`px-2 ${rowClass}`}>
              <span className="inline-block w-8 select-none text-slate-600 mr-2">{index + 1}</span>
              <span>{line}</span>
            </div>
          );
        })}
      </pre>
    </div>
  );
}
