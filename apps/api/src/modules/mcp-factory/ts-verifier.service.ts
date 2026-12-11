import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { Injectable, Logger } from "@nestjs/common";
import ts from "typescript";
import type { VerificationStatus } from "./gates.token.js";

/** Packages a generated tool may import whose types the check needs (resolved from the API's own install). */
const TYPED_PACKAGES: readonly string[] = ["zod", "pino"];

function packageDir(name: string): string | null {
  try {
    const entry = createRequire(import.meta.url).resolve(name);
    const marker = `${join("node_modules", name)}/`;
    const index = entry.lastIndexOf(marker);
    return index === -1 ? null : entry.slice(0, index + marker.length - 1);
  } catch (error) {
    Logger.warn({ event: "mcp_factory.verifier_package_missing", name, error: error instanceof Error ? error.name : "unknown" }, "TsVerifier");
    return null;
  }
}

function compilerOptions(paths: Record<string, string[]>): ts.CompilerOptions {
  return {
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
    types: [],
    skipLibCheck: true,
    noUnusedLocals: false,
    paths,
  };
}

/**
 * In-process `tsc --noEmit` of the generated files inside the ephemeral workspace (nothing is executed:
 * no client scripts, no installs, generated tests are never run). Only diagnostics of the generated
 * files count. Fails closed: when the toolchain or the typed packages are unavailable it says so.
 */
@Injectable()
export class TsVerifier {
  verify(dir: string, generated: readonly string[]): VerificationStatus {
    const paths: Record<string, string[]> = {};
    for (const name of TYPED_PACKAGES) {
      const location = packageDir(name);
      if (location === null) return "unavailable";
      paths[name] = [location];
    }
    try {
      const roots = generated.map((path) => resolve(dir, path));
      const program = ts.createProgram(roots, compilerOptions(paths));
      const targets = new Set(roots);
      const errors = ts
        .getPreEmitDiagnostics(program)
        .filter((item) => item.category === ts.DiagnosticCategory.Error && item.file !== undefined && targets.has(resolve(item.file.fileName)));
      return errors.length === 0 ? "passed" : "failed";
    } catch (error) {
      Logger.warn({ event: "mcp_factory.verifier_unavailable", error: error instanceof Error ? error.name : "unknown" }, "TsVerifier");
      return "unavailable";
    }
  }
}
