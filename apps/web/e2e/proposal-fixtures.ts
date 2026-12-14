import { CUSTOMER_ID, STAMP } from "./api-mock.ts";

/** One blocked proposal and its detail, shared by the Fábrica MCP specs and the 019 visual baselines. */
export const PROPOSAL_ID = "44444444-4444-4444-8444-444444444444";
const compliance = {
  usesGoldenWrapper: true,
  zodSchema: true,
  timeoutWithinLimit: true,
  maxRecordsWithinLimit: false,
  piiMaskedAudit: true,
  dryRunForWrites: true,
  dependencyAllowlist: true,
  sastClean: true,
  secretScanClean: true,
};
export const PROPOSAL = {
  id: PROPOSAL_ID,
  customerId: CUSTOMER_ID,
  productId: "p1",
  repositoryId: "r1",
  mode: "mcp_custom_tool",
  toolName: "moodle_usuarios_listar",
  riskTier: "read_only",
  status: "gate_failed",
  baseBranch: "master",
  targetBranch: "testing",
  baseCommitSha: "a".repeat(40),
  featureBranch: null,
  errorCode: null,
  prNumber: null,
  prUrl: null,
  requestedById: "u-author",
  approvedById: null,
  createdAt: STAMP,
};
export const PROPOSAL_DETAIL = {
  ...PROPOSAL,
  prompt: "Listar usuarios del LMS paginados",
  diffText: "+++ b/tools/custom/moodle_usuarios_listar.ts\n+export default tool;\n",
  report: { isPassed: false, findings: [{ rule: "MCP-004", category: "contract", path: "tools/custom/moodle_usuarios_listar.ts" }], compliance },
  artifacts: [],
};
export const COMPLIANCE = compliance;
