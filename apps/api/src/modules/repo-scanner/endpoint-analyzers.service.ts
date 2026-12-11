import { Injectable } from "@nestjs/common";
import type { DiscoveredEndpoint, EndpointKind } from "@agentlab/contracts/scanner";
import type { IndexedFile } from "./repo-index.service.js";

interface LineMatch {
  readonly method: string;
  readonly path: string;
}

type LineRule = (line: string) => LineMatch | null;

const CAKE_CONTROLLER = /(?:^|\/)app\/Controller\/(\w+)Controller\.php$/;
const CAKE_ACTION = /^\s*public\s+function\s+([a-zA-Z]\w*)\s*\(/;
const CAKE_HOOKS: readonly string[] = ["beforeFilter", "afterFilter", "beforeRender", "initialize"];
const MOODLE_SERVICE = /^\s*['"]([a-z0-9_]+)['"]\s*=>\s*(?:array\s*\(|\[)/;
const NEST_CONTROLLER = /@Controller\(\s*(?:['"]([^'"]*)['"])?/;
const NEST_ROUTE = /@(Get|Post|Put|Patch|Delete)\(\s*(?:['"]([^'"]*)['"])?/;
const EXPRESS_ROUTE = /\b(?:router|app)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/;
const PYTHON_ROUTE = /^\s*@\w+\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/;

function joinPath(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ""))
    .filter((part) => part.length > 0)
    .join("/");
  return `/${joined}`;
}

function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function collect(file: IndexedFile, kind: EndpointKind, rule: LineRule): DiscoveredEndpoint[] {
  const found: DiscoveredEndpoint[] = [];
  file.content.split("\n").forEach((line, index) => {
    const match = rule(line);
    if (match !== null) found.push({ kind, ...match, file: file.path, line: index + 1 });
  });
  return found;
}

function cakeRule(controller: string): LineRule {
  return (line) => {
    const action = CAKE_ACTION.exec(line)?.[1];
    if (action === undefined || CAKE_HOOKS.includes(action)) return null;
    return { method: "ANY", path: joinPath(snake(controller), action) };
  };
}

const moodleRule: LineRule = (line) => {
  const name = MOODLE_SERVICE.exec(line)?.[1];
  return name === undefined ? null : { method: "WS", path: name };
};

function nestRule(prefix: string): LineRule {
  return (line) => {
    const route = NEST_ROUTE.exec(line);
    if (route?.[1] === undefined) return null;
    return { method: route[1].toUpperCase(), path: joinPath(prefix, route[2] ?? "") };
  };
}

function regexRule(pattern: RegExp): LineRule {
  return (line) => {
    const match = pattern.exec(line);
    if (match?.[1] === undefined || match[2] === undefined) return null;
    const method = match[1] === "route" ? "ANY" : match[1].toUpperCase();
    return { method, path: match[2] };
  };
}

function endpointsIn(file: IndexedFile): DiscoveredEndpoint[] {
  const cake = CAKE_CONTROLLER.exec(file.path)?.[1];
  if (cake !== undefined) return collect(file, "cakephp2", cakeRule(cake));
  if (file.path.endsWith("db/services.php")) return collect(file, "moodle_service", moodleRule);
  if (file.path.endsWith(".py")) return collect(file, "python", regexRule(PYTHON_ROUTE));
  if (!/\.(?:ts|js|mjs)$/.test(file.path)) return [];
  const controller = NEST_CONTROLLER.exec(file.content);
  if (controller !== null) return collect(file, "nestjs", nestRule(controller[1] ?? ""));
  return collect(file, "express", regexRule(EXPRESS_ROUTE));
}

/** Static, line-based endpoint discovery for the stacks MAS maintains. */
@Injectable()
export class EndpointAnalyzer {
  discover(files: readonly IndexedFile[]): DiscoveredEndpoint[] {
    return files.flatMap(endpointsIn);
  }
}
