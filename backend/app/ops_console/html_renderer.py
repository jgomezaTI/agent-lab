from __future__ import annotations

import html
import json
from typing import Any, Mapping

SECURITY_HEADERS: dict[str, str] = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


def _e(value: Any) -> str:
    """Strictly HTML-escape any untrusted value (including quotes) to guarantee 0 XSS (FR-009, SC-005)."""
    return html.escape("" if value is None else str(value), quote=True)


def render_ops_dashboard_html(
    *,
    actor_id: str,
    role: str,
    tenant_scope: str,
    queues: Mapping[str, list[dict[str, Any]]],
) -> str:
    """Render minimal, zero-JS, strictly escaped Governance Operations Console HTML view."""
    sections: list[str] = []
    for queue_name, items in queues.items():
        rows: list[str] = []
        for item in items:
            findings_text = ", ".join(str(f) for f in (item.get("findings") or [])) or "None"
            actions_text = ", ".join(str(a) for a in (item.get("available_actions") or [])) or "-"
            rows.append(
                "<tr>"
                f"<td><code>{_e(item.get('item_id'))}</code></td>"
                f"<td>{_e(item.get('tenant_id'))}</td>"
                f"<td>{_e(item.get('product_id'))}</td>"
                f"<td>{_e(item.get('title'))}</td>"
                f"<td><span class='badge'>{_e(item.get('status'))}</span></td>"
                f"<td><pre>{_e(findings_text)}</pre></td>"
                f"<td><code>{_e(item.get('version_token'))}</code></td>"
                f"<td>{_e(actions_text)}</td>"
                "</tr>"
            )
        body_html = "".join(rows) if rows else "<tr><td colspan='8'>No items in queue.</td></tr>"
        sections.append(
            f"<section><h2>{_e(queue_name)} ({len(items)})</h2>"
            "<table><thead><tr>"
            "<th>Item ID</th><th>Tenant</th><th>Product</th><th>Title</th>"
            "<th>Status</th><th>Findings / Notes</th><th>Version Token</th><th>Actions</th>"
            "</tr></thead>"
            f"<tbody>{body_html}</tbody></table></section>"
        )

    return (
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'>"
        "<title>AgentLab Governance Operations Console</title>"
        "<style>"
        "body{font-family:system-ui,sans-serif;margin:24px;color:#111;background:#fafafa;}"
        "header{border-bottom:1px solid #ddd;padding-bottom:12px;margin-bottom:20px;}"
        "table{width:100%;border-collapse:collapse;margin-bottom:24px;background:#fff;}"
        "th,td{border:1px solid #ddd;padding:8px;text-align:left;vertical-align:top;font-size:13px;}"
        "th{background:#f0f2f5;}"
        "pre{margin:0;white-space:pre-wrap;word-break:break-word;font-size:12px;}"
        ".badge{display:inline-block;padding:2px 6px;border-radius:4px;background:#e5e7eb;}"
        "</style></head><body>"
        "<header><h1>AgentLab Governance Operations Console</h1>"
        f"<p>Actor: <strong>{_e(actor_id)}</strong> | Role: <strong>{_e(role)}</strong> | Scope: <code>{_e(tenant_scope)}</code></p>"
        "</header>"
        + "".join(sections)
        + "</body></html>"
    )


def render_trace_timeline_html(timeline: Mapping[str, Any]) -> str:
    """Render minimal, strictly escaped Forensic Trace Timeline HTML view (FR-009, FR-010)."""
    rows: list[str] = []
    for ev in timeline.get("events") or []:
        meta_json = json.dumps(ev.get("metadata") or {}, sort_keys=True, ensure_ascii=True)
        rows.append(
            "<tr>"
            f"<td><code>{_e(ev.get('occurred_at'))}</code></td>"
            f"<td>{_e(ev.get('plane'))}</td>"
            f"<td>{_e(ev.get('action'))}</td>"
            f"<td>{_e(ev.get('outcome'))}</td>"
            f"<td>{_e(ev.get('actor_id'))} ({_e(ev.get('role'))})</td>"
            f"<td>{_e(ev.get('latency_ms'))}</td>"
            f"<td>{_e(ev.get('security_anomaly') or '-')}</td>"
            f"<td><pre>{_e(meta_json)}</pre></td>"
            "</tr>"
        )
    anomalies = ", ".join(str(a) for a in (timeline.get("security_anomalies") or [])) or "None"
    return (
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'>"
        f"<title>Forensic Trace {_e(timeline.get('trace_id'))}</title>"
        "<style>"
        "body{font-family:system-ui,sans-serif;margin:24px;color:#111;background:#fafafa;}"
        "table{width:100%;border-collapse:collapse;background:#fff;}"
        "th,td{border:1px solid #ddd;padding:8px;text-align:left;vertical-align:top;font-size:13px;}"
        "th{background:#f0f2f5;}pre{margin:0;white-space:pre-wrap;word-break:break-word;font-size:12px;}"
        "</style></head><body>"
        f"<h1>Forensic Trace: <code>{_e(timeline.get('trace_id'))}</code></h1>"
        f"<p>Tenant: <code>{_e(timeline.get('tenant_id'))}</code> | "
        f"Product: <code>{_e(timeline.get('product_id'))}</code> | "
        f"Total Latency (ms): <strong>{_e(timeline.get('total_latency_ms'))}</strong> | "
        f"Estimated Cost (USD): <strong>{_e(timeline.get('total_estimated_cost_usd'))}</strong></p>"
        f"<p>Security Anomalies: <pre>{_e(anomalies)}</pre></p>"
        "<table><thead><tr>"
        "<th>Occurred At</th><th>Plane</th><th>Action</th><th>Outcome</th>"
        "<th>Actor (Role)</th><th>Latency (ms)</th><th>Anomaly</th><th>Redacted Metadata</th>"
        "</tr></thead><tbody>"
        + ("".join(rows) if rows else "<tr><td colspan='8'>No events.</td></tr>")
        + "</tbody></table></body></html>"
    )
