import type { FrontReviewReport } from "../types/api";

interface FrontReviewGalleryProps {
  report: FrontReviewReport;
  tenantId: string;
}

export function FrontReviewGallery({ report, tenantId }: FrontReviewGalleryProps) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h4 className="text-sm font-semibold text-slate-100">FrontReviewer Visual Report</h4>
          <p className="text-xs text-slate-400">
            Modo: {report.vision_mode} · Rutas: {report.routes_checked.join(", ") || "N/A"} · Costo: $
            {report.cost_usd.toFixed(4)}
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded text-xs font-medium ${
            report.status === "approved"
              ? "bg-emerald-900/60 text-emerald-300"
              : report.status === "skipped_not_applicable"
                ? "bg-slate-800 text-slate-300"
                : "bg-rose-900/60 text-rose-300"
          }`}
        >
          {report.status}
        </span>
      </div>

      <p className="text-xs text-slate-300">{report.summary}</p>

      {(report.console_errors.length > 0 ||
        report.failed_network_requests.length > 0 ||
        report.layout_findings.length > 0) && (
        <div className="rounded bg-rose-950/40 border border-rose-800/50 p-3 text-xs space-y-1 text-rose-200">
          {report.console_errors.map((err, i) => (
            <div key={`ce-${i}`}>Console error: {err}</div>
          ))}
          {report.failed_network_requests.map((err, i) => (
            <div key={`net-${i}`}>HTTP error: {err}</div>
          ))}
          {report.layout_findings.map((f, i) => (
            <div key={`lay-${i}`}>Visual finding: {f}</div>
          ))}
        </div>
      )}

      {report.screenshot_artifacts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {report.screenshot_artifacts.map((art, idx) => (
            <figure
              key={`${art.route}-${art.viewport}-${idx}`}
              className="rounded border border-slate-800 bg-slate-950 p-2 space-y-1.5"
            >
              <figcaption className="text-xs text-slate-400">
                {art.route} ({art.viewport})
              </figcaption>
              <img
                src={`/api/v1/front-reviews/${encodeURIComponent(report.front_review_id)}/screenshots/${idx}?tenant_id=${encodeURIComponent(tenantId)}`}
                alt={`Screenshot ${art.route} ${art.viewport}`}
                className="w-full h-36 object-contain bg-slate-900 rounded"
              />
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
