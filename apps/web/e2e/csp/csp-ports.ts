import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "../ports.ts";

export interface CspPorts {
  readonly enforce: number;
  readonly reportOnly: number;
}

const PORTS_FILE = join(tmpdir(), "agentlab-e2e-csp-ports.json");
const PROBE_TIMEOUT_MS = 500;

async function healthOk(port: number): Promise<boolean> {
  const res = await fetch(`http://127.0.0.1:${String(port)}/healthz`, {
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  }).then(
    (answer) => answer,
    () => null,
  );
  return res !== null && res.ok;
}

export async function chooseCspPorts(): Promise<CspPorts> {
  if (existsSync(PORTS_FILE)) {
    const saved = JSON.parse(readFileSync(PORTS_FILE, "utf8")) as CspPorts;
    const [isEnforceUp, isReportUp] = await Promise.all([healthOk(saved.enforce), healthOk(saved.reportOnly)]);
    if (isEnforceUp && isReportUp) return saved;
  }
  const enforce = await freePort();
  const reportOnly = await freePort();
  const ports: CspPorts = { enforce, reportOnly };
  writeFileSync(PORTS_FILE, JSON.stringify(ports), "utf8");
  return ports;
}
