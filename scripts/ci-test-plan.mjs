/**
 * Elige tests afectados o la suite completa.
 * La base es GITHUB_BASE_REF (origin/<ref>), nunca un nombre fijo.
 * El esqueleto usa Vitest 5.1.0 y Playwright. No hay Jest, Turborepo ni Nx.
 *
 *   node scripts/ci-test-plan.mjs --self-test
 *   node scripts/ci-test-plan.mjs --print
 */
import { appendFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMergeBase } from "./lib/diff-base.mjs";

const VITEST = "5.1.0";
const root = fileURLToPath(new URL("..", import.meta.url));

export function siblingTests(file) {
  return [".spec.ts", ".test.ts", ".e2e.ts", ".spec.tsx", ".test.tsx"].map((suffix) =>
    file.replace(/\.(tsx|ts)$/, suffix),
  );
}

export function testPlan({ event = "", baseRef = "", changed = [], present = new Set() } = {}) {
  const ref = String(baseRef || "").trim();
  const fullEvent = event === "push" || event === "schedule" || event === "workflow_dispatch";
  const trunk = ref === "main" || ref === "master";
  const changedRef = ref ? `origin/${ref}` : "";
  const product = changed.filter(
    (file) =>
      /\.(tsx|ts)$/.test(file) &&
      !/\.(spec|test|e2e)\.(tsx|ts)$/.test(file) &&
      (file.startsWith("apps/") || file.startsWith("packages/")),
  );
  const missing = product.filter((file) => !siblingTests(file).some((name) => present.has(name)));
  const full = fullEvent || trunk || !changedRef || missing.length > 0;
  let reason = "vitest --changed";
  if (fullEvent) reason = "suite completa en push, noche o dispatch";
  else if (trunk) reason = "suite completa hacia main o master";
  else if (missing.length > 0) reason = "sin test afectado; corre la suite completa";
  return { mode: full ? "full" : "affected", changedRef, vitest: VITEST, missing, reason };
}

function selfTest() {
  const present = new Set(["apps/api/src/pay.spec.ts"]);
  const affected = testPlan({
    event: "pull_request",
    baseRef: "testing",
    changed: ["apps/api/src/pay.ts"],
    present,
  });
  if (affected.mode !== "affected" || affected.changedRef !== "origin/testing") {
    console.error("un PR a testing con spec hermano tiene que usar --changed origin/testing");
    process.exit(1);
  }
  const trunk = testPlan({ event: "pull_request", baseRef: "main", changed: ["apps/api/src/pay.ts"], present });
  if (trunk.mode !== "full" || trunk.changedRef !== "origin/main") process.exit(1);
  const master = testPlan({ event: "pull_request", baseRef: "master", changed: ["apps/api/src/pay.ts"], present });
  if (master.mode !== "full") process.exit(1);
  const push = testPlan({ event: "push", baseRef: "", changed: ["apps/api/src/pay.ts"], present });
  if (push.mode !== "full") process.exit(1);
  const night = testPlan({ event: "schedule", baseRef: "testing", changed: ["apps/api/src/pay.ts"], present });
  if (night.mode !== "full") process.exit(1);
  const bare = testPlan({
    event: "pull_request",
    baseRef: "testing",
    changed: ["apps/api/src/new.ts"],
    present,
  });
  if (bare.mode !== "full" || bare.missing[0] !== "apps/api/src/new.ts") {
    console.error("sin test afectado no puede quedar en modo affected");
    process.exit(1);
  }
  console.log("ci-test-plan self-test ok");
}

function printPlan() {
  const baseRef = process.env.GITHUB_BASE_REF || "";
  const event = process.env.GITHUB_EVENT_NAME || "pull_request";
  const diff = resolveMergeBase(root);
  let changed = [];
  if (diff) {
    const listed = spawnSync("git", ["diff", "--name-only", diff, "HEAD"], { cwd: root, encoding: "utf8" });
    if (listed.status === 0) changed = listed.stdout.split("\n").filter(Boolean);
  }
  const present = new Set();
  for (const file of changed) {
    for (const name of siblingTests(file)) {
      if (existsSync(resolve(root, name))) present.add(name);
    }
  }
  const plan = testPlan({ event, baseRef, changed, present });
  console.log(`mode=${plan.mode}`);
  console.log(`changedRef=${plan.changedRef}`);
  console.log(`reason=${plan.reason}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `mode=${plan.mode}\nchangedRef=${plan.changedRef}\n`);
  }
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked && process.argv.includes("--self-test")) selfTest();
else if (invoked && process.argv.includes("--print")) printPlan();
