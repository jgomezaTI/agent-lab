import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { encodeQrMatrix, qrSvgPath } from "../lib/qr-encoder";

const QR_SIZE_PX = 176;
const QUIET_ZONE_MODULES = 4;

export interface TotpQrCodeProps {
  readonly uri: string;
}

/**
 * Renders an otpauth:// URI as a strict-CSP-safe inline SVG QR code (spec 026 FR-001, FR-002, FR-007).
 * Uses semantic CSS variables (--qr-bg / --qr-fg) so contrast stays dark-on-white in both light and dark themes
 * without literal colors or inline style attributes.
 */
export function TotpQrCode({ uri }: TotpQrCodeProps): ReactElement | null {
  const { t } = useTranslation();
  const svg = useMemo(() => {
    const matrix = encodeQrMatrix(uri);
    return matrix === null ? null : qrSvgPath(matrix, QUIET_ZONE_MODULES);
  }, [uri]);

  if (svg === null) return null;

  return (
    <div className="mx-auto w-fit max-w-full rounded-lg border border-border bg-qr-bg p-2">
      <svg
        role="img"
        aria-label={t("auth.mfa.qrAlt")}
        width={QR_SIZE_PX}
        height={QR_SIZE_PX}
        viewBox={`0 0 ${String(svg.viewBoxSize)} ${String(svg.viewBoxSize)}`}
        shapeRendering="crispEdges"
        className="block h-auto max-w-full"
      >
        <rect width="100%" height="100%" fill="var(--qr-bg)" />
        <path d={svg.path} fill="var(--qr-fg)" />
      </svg>
    </div>
  );
}
