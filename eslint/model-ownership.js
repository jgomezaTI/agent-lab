/** Prisma delegate names each Nest module is allowed to touch from its repository. */
export const modelOwnership = {
  auth: ["user", "permission", "userPermission", "refreshToken"],
  audit: ["auditLog"],
  throttle: ["rateLimitBucket"],
  authz: ["userCustomerScope"],
  clients: ["customer", "product", "repository"],
  vault: ["secretReference", "secretVersion"],
  "repo-scanner": ["repoScanSnapshot"],
  "mcp-catalog": ["mcpToolRecord"],
  "mcp-factory": ["changeProposal", "generatedFileArtifact"],
  "pr-governance": ["approvalDecision"],
  "jira-intake": ["jiraConnection", "jiraRoutingRule", "jiraWebhookDelivery"],
  "knowledge-mcp": ["knowledgeMcpServer"],
  "mcp-provisioning": ["mcpRepoProvisioningJob"],
};
