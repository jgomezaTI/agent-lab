/** 015 web fixtures: one change proposal in each shape the pages read. */
export const PROPOSAL_ID = "44444444-4444-4444-8444-444444444444";

const compliance = {
  usesGoldenWrapper: true,
  zodSchema: true,
  timeoutWithinLimit: true,
  maxRecordsWithinLimit: true,
  piiMaskedAudit: true,
  dryRunForWrites: true,
  dependencyAllowlist: true,
  sastClean: true,
  secretScanClean: true,
};

export const proposalView = {
  id: PROPOSAL_ID,
  customerId: "c1",
  productId: "p1",
  repositoryId: "r1",
  mode: "mcp_custom_tool",
  toolName: "moodle_usuarios_listar",
  riskTier: "read_only",
  status: "pending_approval",
  baseBranch: "master",
  targetBranch: "testing",
  baseCommitSha: "a".repeat(40),
  featureBranch: null,
  errorCode: null,
  prNumber: null,
  prUrl: null,
  requestedById: "u-author",
  approvedById: null,
  createdAt: "2026-12-11T12:00:00.000Z",
} as const;

export const proposalDetail = {
  ...proposalView,
  prompt: "Listar usuarios del LMS paginados",
  diffText: "+++ b/tools/custom/moodle_usuarios_listar.ts\n+export default tool;\n",
  report: { isPassed: true, findings: [], compliance },
  artifacts: [{ filePath: "tools/custom/moodle_usuarios_listar.ts", changeType: "added", linesAdded: 2, linesRemoved: 0, sha256: "b".repeat(64) }],
} as const;

export const blockedDetail = {
  ...proposalDetail,
  status: "gate_failed",
  report: { isPassed: false, findings: [{ rule: "MCP-004", category: "contract", path: "tools/custom/moodle_usuarios_listar.ts" }], compliance: { ...compliance, maxRecordsWithinLimit: false } },
} as const;
