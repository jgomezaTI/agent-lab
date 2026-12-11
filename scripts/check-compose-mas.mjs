/**
 * Static gate for the MAS EC2 deployment (spec 016, FR-009).
 *   node scripts/check-compose-mas.mjs              checks deploy/docker-compose.mas.yml, the Dockerfiles and .dockerignore
 *   node scripts/check-compose-mas.mjs --self-test  every broken variant of the real files must fail
 *
 * No YAML dependency: the compose file keeps to block maps, block lists and scalars, which
 * the small parser below reads (flow lists stay as one scalar string).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  compose: "deploy/docker-compose.mas.yml",
  api: "deploy/Dockerfile.api",
  web: "deploy/Dockerfile.web",
  ignore: ".dockerignore",
};
const SERVICES = ["api", "web"];
const NODE_IMAGE = /^node:26-alpine(?:@sha256:[0-9a-f]{64})?$/;
const SECRET_NAME = /SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|PRIVATE|DATABASE_URL|MASTER_KEY|CREDENTIAL/i;
const AWS_BACKENDS = new Set(["aws_ssm", "aws_secrets_manager"]);
const DATABASE_IMAGE = /postgres|mysql|mariadb|redis|mongo/i;
const REQUIRED_IGNORES = [".env", ".env.*", "deploy/staging.env", ".agentlab/"];

function scalar(text) {
  const value = text.trim();
  if (/^".*"$/.test(value) || /^'.*'$/.test(value)) return value.slice(1, -1);
  return value;
}

function stripComment(line) {
  return /^\s*#/.test(line) ? "" : line.replace(/\s+#.*$/, "");
}

/** Block-style YAML subset: maps, lists of scalars, scalars. Empty values read as "". */
export function parseYaml(text) {
  const lines = text
    .split("\n")
    .map(stripComment)
    .filter((line) => line.trim() !== "")
    .map((line) => ({ indent: line.length - line.trimStart().length, body: line.trim() }));
  let index = 0;
  function block(indent) {
    const isList = lines[index]?.body.startsWith("- ");
    const out = isList ? [] : {};
    while (index < lines.length && lines[index].indent === indent) {
      const { body } = lines[index];
      index += 1;
      if (isList) {
        out.push(scalar(body.slice(2)));
        continue;
      }
      const colon = body.search(/:(?:\s|$)/);
      const key = scalar(body.slice(0, colon));
      const rest = body.slice(colon + 1).trim();
      const isNested = rest === "" && index < lines.length && lines[index].indent > indent;
      out[key] = isNested ? block(lines[index].indent) : scalar(rest);
    }
    return out;
  }
  return lines.length === 0 ? {} : block(lines[0].indent);
}

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

function checkService(name, service, errors) {
  const where = `services.${name}`;
  const user = String(service.user ?? "");
  if (user === "" || /^(?:0|root)(?::|$)/.test(user)) errors.push(`${where}: runs as root (set a numeric non-root user)`);
  if (service.read_only !== "true") errors.push(`${where}: read_only must be true`);
  if (!listOf(service.cap_drop).includes("ALL")) errors.push(`${where}: cap_drop must include ALL`);
  if (!listOf(service.security_opt).includes("no-new-privileges:true")) errors.push(`${where}: security_opt must include no-new-privileges:true`);
  if (service.privileged === "true") errors.push(`${where}: privileged is forbidden`);
  if (service.network_mode !== undefined) errors.push(`${where}: network_mode is forbidden (use the compose networks)`);
  if (service.env_file !== undefined) errors.push(`${where}: env_file is forbidden (pass secrets through from the deploy environment)`);
  if (DATABASE_IMAGE.test(String(service.image ?? ""))) errors.push(`${where}: databases run on RDS, not in compose`);
  const environment = service.environment;
  if (Array.isArray(environment)) errors.push(`${where}: environment must be a map`);
  for (const [key, value] of Object.entries(environment ?? {})) {
    if (SECRET_NAME.test(key) && value !== "") errors.push(`${where}: ${key} must be passed through, never written in the file`);
  }
  if (Object.hasOwn(environment ?? {}, "VAULT_MASTER_KEY")) errors.push(`${where}: VAULT_MASTER_KEY belongs to the local backend only`);
  if (environment?.NODE_ENV !== "production") errors.push(`${where}: NODE_ENV must be production`);
}

function checkPorts(services, errors) {
  for (const [name, service] of Object.entries(services)) {
    const ports = listOf(service.ports);
    if (name !== "web" && (ports.length > 0 || service.ports !== undefined)) errors.push(`services.${name}: only web publishes a port`);
    for (const entry of ports) {
      if (!/^(?:\d{1,3}(?:\.\d{1,3}){3}:)?\d+:8080$/.test(entry)) errors.push(`services.${name}: published port ${entry} is not the web port 8080`);
    }
  }
}

export function checkCompose(text) {
  const errors = [];
  const doc = parseYaml(text);
  const services = doc.services ?? {};
  const names = Object.keys(services);
  if (names.join(",") !== SERVICES.join(",")) errors.push(`services must be exactly ${SERVICES.join(", ")} (found ${names.join(", ") || "none"})`);
  for (const [name, service] of Object.entries(services)) checkService(name, service, errors);
  checkPorts(services, errors);
  const api = services.api ?? {};
  if (!AWS_BACKENDS.has(api.environment?.VAULT_BACKEND ?? "")) errors.push("services.api: VAULT_BACKEND must be aws_ssm or aws_secrets_manager");
  if (!String(api.healthcheck?.test ?? "").includes("/readyz")) errors.push("services.api: healthcheck must probe /readyz");
  if (!String(services.web?.healthcheck?.test ?? "").includes("/healthz")) errors.push("services.web: healthcheck must probe /healthz");
  if (!listOf(api.volumes).every((volume) => volume.endsWith(":ro"))) errors.push("services.api: volumes must be read-only");
  if (!listOf(api.networks).every((network) => network === "internal")) errors.push("services.api: joins the internal network only");
  return errors;
}

export function checkDockerfile(label, text) {
  const errors = [];
  const lines = text.split("\n").map((line) => line.trim());
  const froms = lines.filter((line) => /^FROM\s/i.test(line)).map((line) => line.split(/\s+/)[1] ?? "");
  if (froms.length === 0 || !froms.every((image) => NODE_IMAGE.test(image))) errors.push(`${label}: every stage must be FROM node:26-alpine`);
  const lastFrom = lines.findLastIndex((line) => /^FROM\s/i.test(line));
  const user = lines.slice(lastFrom).findLast((line) => /^USER\s/i.test(line));
  if (user === undefined || /^USER\s+(?:0|root)(?::|\s|$)/i.test(user)) errors.push(`${label}: the final stage must switch to a non-root USER`);
  for (const line of lines) {
    if (/^(?:ARG|ENV)\s/i.test(line) && SECRET_NAME.test(line.split(/\s+/)[1] ?? "")) errors.push(`${label}: secrets are never build args or image env (${line.split(/[\s=]/)[1]})`);
    if (/^(?:COPY|ADD)\s.*\.env(?:\s|\.|$)/i.test(line)) errors.push(`${label}: never copy env files into an image`);
  }
  return errors;
}

export function checkIgnore(text) {
  const entries = new Set(text.split("\n").map((line) => line.trim()));
  return REQUIRED_IGNORES.filter((entry) => !entries.has(entry)).map((entry) => `.dockerignore: must exclude ${entry}`);
}

export function checkAll(files) {
  return [...checkCompose(files.compose), ...checkDockerfile(FILES.api, files.api), ...checkDockerfile(FILES.web, files.web), ...checkIgnore(files.ignore)];
}

function readFiles() {
  return Object.fromEntries(Object.entries(FILES).map(([key, path]) => [key, readFileSync(join(ROOT, path), "utf8")]));
}

const BROKEN = [
  ["api publishes a port", (f) => ({ ...f, compose: f.compose.replace("    networks:\n      - internal\n    healthcheck:", '    ports:\n      - "3000:3000"\n    networks:\n      - internal\n    healthcheck:') })],
  ["literal secret", (f) => ({ ...f, compose: f.compose.replace("      JWT_ACCESS_SECRET:\n", "      JWT_ACCESS_SECRET: hunter2-hunter2\n") })],
  ["database service", (f) => ({ ...f, compose: f.compose.replace("\nnetworks:\n", "\n  db:\n    image: postgres:18-alpine\n\nnetworks:\n") })],
  ["writable root fs", (f) => ({ ...f, compose: f.compose.replace("    read_only: true\n", "") })],
  ["root user", (f) => ({ ...f, compose: f.compose.replace('    user: "10001:10001"\n', '    user: "0:0"\n') })],
  ["env_file", (f) => ({ ...f, compose: f.compose.replace("    restart: unless-stopped\n", "    restart: unless-stopped\n    env_file: ../.env\n") })],
  ["local vault backend", (f) => ({ ...f, compose: f.compose.replace("VAULT_BACKEND: aws_ssm", "VAULT_BACKEND: local_dev_encrypted") })],
  ["readiness probe missing", (f) => ({ ...f, compose: f.compose.replace("/readyz", "/healthz") })],
  ["database port", (f) => ({ ...f, compose: f.compose.replace('      - "8080:8080"\n', '      - "8080:8080"\n      - "5432:5432"\n') })],
  ["wrong base image", (f) => ({ ...f, api: f.api.replace("FROM node:26-alpine AS build", "FROM node:22 AS build") })],
  ["root final stage", (f) => ({ ...f, web: f.web.replace("USER 10001:10001", "USER root") })],
  ["secret build arg", (f) => ({ ...f, api: f.api.replace("WORKDIR /repo", "ARG JWT_ACCESS_SECRET\nWORKDIR /repo") })],
  ["env file copied", (f) => ({ ...f, api: f.api.replace("COPY . .", "COPY .env.local .\nCOPY . .") })],
  ["dockerignore keeps .env.local", (f) => ({ ...f, ignore: f.ignore.replace(".env.*\n", "") })],
];

function selfTest() {
  const files = readFiles();
  const baseline = checkAll(files);
  if (baseline.length > 0) return [`baseline fails: ${baseline.join("; ")}`];
  const problems = [];
  for (const [label, mutate] of BROKEN) {
    const broken = mutate(files);
    if (JSON.stringify(broken) === JSON.stringify(files)) problems.push(`mutation "${label}" did not change the files`);
    else if (checkAll(broken).length === 0) problems.push(`mutation "${label}" was not caught`);
  }
  return problems;
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const errors = process.argv.includes("--self-test") ? selfTest() : checkAll(readFiles());
  if (errors.length > 0) {
    for (const error of errors) console.error(`compose-mas: ${error}`);
    process.exit(1);
  }
  console.log(process.argv.includes("--self-test") ? `compose-mas self-test ok (${BROKEN.length} broken variants caught)` : "compose-mas ok");
}
