# Research: Automated GitHub MCP Server Repository Provisioning

**Feature**: `025-mcp-repo-provisioning`
**Date**: 2026-12-23

## Technical Decisions

### 1. Pure GitHub REST API vs Local `git push` Subprocess
- **Decision**: Implement provisioning strictly via an injectable `GitHubProvisioningPort` (`HttpGitHubProvisioningAdapter`) using native `fetch` against `ConfigService` `GITHUB_API_BASE_URL` with `redirect: "error"`, `AbortSignal.timeout(15_000)`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, and `Authorization: Bearer <token>` strictly in memory.
- **Rationale**: Eliminates all `git` subprocess credential-helper/filesystem risks, prevents tokens from ever touching disk or argv, matches `GitHubHosting` (`apps/api/src/modules/pr-governance/github-hosting.service.ts`), and enables deterministic local HTTP test doubles in unit and API E2E tests.
- **Alternatives rejected**: Local bare clone + `git push` (introduces ephemeral credentials, OS git dependency, and harder failure isolation).

### 2. Built-In Starter Git Data API Fast-Forward Sequence (Zero `force: true`)
- **Decision**: Create private repo (`auto_init: true`) via `POST /orgs/{owner}/repos` (falling back to `POST /user/repos` only when org lookup returns `404` and `GET /user` verifies `login.toLowerCase() === githubOwner.toLowerCase()`). Immediately persist `remoteRepoUrl`, read `bootstrapSha` from `GET /git/ref/heads/{created.default_branch}`, create blobs (`POST /git/blobs`), build a clean root tree (`POST /git/trees` without `base_tree`), create `initialSha` (`POST /git/commits` with `parents: [bootstrapSha]`), advance existing `created.default_branch` via `PATCH /git/refs/heads/{branch}` (`force: false`) when it matches a target branch, create missing target branches via `POST /git/refs`, and set `default_branch = productionBranch` via `PATCH /repos/{owner}/{repo}` (`private: true`).
- **Rationale**: Creating `initialSha` with `parents: [bootstrapSha]` guarantees strict fast-forward (`force: false`) while completely replacing the bootstrap README with the clean starter tree.

### 3. External GitHub Template (`/generate`) Pre-Flight & Post-Create Verification
- **Decision**: Pre-flight fetch `GET /repos/{templateOwner}/{templateRepo}/contents/tools/secure-tool-wrapper.ts` and validate `wrapperDigest(decoded) === GOLDEN_WRAPPER_SHA256` BEFORE calling `POST /repos/{templateOwner}/{templateRepo}/generate` (`private: true`, `include_all_branches: false`). After `201`, persist `remoteRepoUrl`, poll `GET /git/ref/heads/{generated.default_branch}` (up to 5 bounded attempts via injectable delay helper within the 45s budget), run defense-in-depth wrapper verification at `?ref={commitSha}`, create any missing `productionBranch`/`integrationBranch` via `POST /git/refs` (zero `force: true`), and set `default_branch = productionBranch`.
- **Rationale**: Prevents creating orphaned non-compliant remote GitHub repositories while also catching race modifications between pre-flight and generate without ever deleting remote repositories.

### 4. Starter Blueprint Single Source of Truth (`templates/mcp-mas-starter/`)
- **Decision**: Maintain static starter files (`package.json`, `tsconfig.json`, `src/server.ts`, `Dockerfile`, `.env.example`, `.gitignore`, `README.md`, `tools/custom/.gitkeep`) under `templates/mcp-mas-starter/` and load `tools/secure-tool-wrapper.ts` directly from `templates/mcp-mas-secure-tool/secure-tool-wrapper.ts` (asserting `wrapperDigest === GOLDEN_WRAPPER_SHA256` and `secretFindings === 0` in tests). Zero `.ts` files inside `tools/core/` or `tools/custom/` so `ToolContractAnalyzer` never flags starter files as non-compliant tools.
- **Rationale**: Guarantees 100% compatibility with Spec 015 `RepoScanner`, `McpContractGuard`, `ToolContractAnalyzer`, `TsVerifier`, and `DiffScopeGuard` on the first run.

### 5. RFC 9457 `Problem` Extension & Modal-to-Modal Handoff
- **Decision**: Add optional `meta: z.record(z.string(), z.string()).optional()` to `problemResponseSchema` and `ProblemFilter`, add `502`/`504` to `PROBLEM_TITLES` and OpenAPI `PROBLEM_STATUSES`, and add `RemoteProblem` (`502`/`504`) in `apps/api/src/http/problem.ts`. In the SPA, conflict/partial-failure handoff validates `meta.existingGitUrl` / `meta.remoteRepoUrl` via `isSafeGitUrl`, arms `provisionDialog.afterClose` to open `RepositoryForm` pre-filled with `gitUrl`, and calls `provisionDialog.close()`.
- **Rationale**: Prevents `apiRequest()` from stripping safe recovery metadata and avoids Radix `onCloseAutoFocus` focus races or dirty-discard confirmation flashes.
