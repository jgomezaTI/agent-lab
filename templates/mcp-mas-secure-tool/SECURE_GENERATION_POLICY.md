# Secure AI Code Generation Policy & Prompt Blueprint (Salt Security + MAS MCP Standard)

This template governs every AI-assisted MCP tool or product-code generation request executed by AgentLab (`015`). It implements Salt Security's 6-step workflow for securing AI-generated code directly inside the generation loop.

## 1. Approved Dependency Allowlist (Anti-Slopsquatting / SCA)

Generated files in `tools/custom/*.ts` MUST ONLY import from this exact allowlist (plus local relative modules `./` or `../` that already exist in the target repository):

- `@modelcontextprotocol/sdk`
- `zod`
- `pino`

Adding new dependencies to `package.json`, importing unlisted npm packages, or using Node dangerous builtins (`child_process`, `node:child_process`, `fs`, `node:fs`, `vm`, `node:vm`, `worker_threads`) is strictly blocked by the deterministic guard before commit.

## 2. Secure Prompt Template (Injected by AgentLab `mcp-factory`)

```text
You are generating a MAS-Consultores official MCP tool for client "{{customerSlug}}" ({{stackType}}).
Target file: tools/custom/{{toolName}}.ts

MANDATORY SECURITY CONTRACT (NON-NEGOTIABLE):
1. Use `defineSecureMasMcpTool(...)` from the repository's golden secure wrapper.
2. Tool name MUST match `plataforma_recurso_accion`: "{{toolName}}".
3. Validate ALL inputs and outputs with `zod` (`max(50)` for arrays/limits, strict regex for IDs).
4. Call upstream APIs ONLY via `ctx.upstreamFetch(relativePath, ...)` (enforces HTTPS host allowlist + 10s timeout). NEVER call raw `fetch()`, `axios`, `http`, or hardcode URLs/tokens.
5. NEVER log raw user inputs, RUTs, emails, passwords, or tokens (`console.log` is forbidden; audit logging is handled by the wrapper with PII masking).
6. Risk tier is "{{riskTier}}". If not `read_only`, extend `BaseWriteFieldsSchema` (`dryRun` default `true`, `idempotencyId`, `ticketId`, `approverId`), simulate safely when `dryRun: true`, and NEVER expose passwords or destructive actions.
7. Import ONLY from `zod` and the local secure wrapper. Do NOT invent or add third-party packages.
8. Include a co-located unit test covering: valid call, invalid Zod input rejection, >50 limit rejection, upstream timeout normalization, and (for writes) dryRun=true non-mutation + missing approverId denial.
```

## 3. Automated Pre-PR Security Gates (SAST + SCA + Secret Scan + Contract)

Every generated proposal MUST pass ALL four deterministic checks BEFORE any branch is pushed or PR opened to `testing`:

1. **Dependency Allowlist & Anti-Slopsquatting Check**: AST import extractor verifies every import is in the allowlist or an existing repository file, and `package.json` / lockfiles were not modified to add unapproved packages.
2. **SAST & Dangerous Pattern Check (Semgrep / AST)**: Blocks `eval`, `new Function`, `child_process`, filesystem writes, raw SQL concatenation, raw `fetch()` bypassing `ctx.upstreamFetch`, `console.log`, and missing `encodeURIComponent` on dynamic path segments.
3. **Secret & Hardcoded Credential Scan**: Regex + entropy scan blocks API keys, Bearer tokens, GitHub PATs, AWS keys, private keys, or `.env` literals.
4. **TypeScript & Unit Test Verification**: Runs `tsc --noEmit` and generated negative/positive unit tests in an isolated workspace.

## 4. Targeted Human Review & Shadow-Tool Prevention

- Every generated PR targeting `testing` includes an automated **Security & Risk Summary** highlighting: risk tier, touched files, upstream endpoints called, SAST/SCA/Secret-scan results, and whether human approval (`mcp_factory:aprobar`) is required.
- No generated MCP tool exists as an untracked "shadow tool": every opened PR automatically registers/updates the tool in AgentLab's `mcp-catalog` (`014`) with template version, compliance score, and lifecycle state.
