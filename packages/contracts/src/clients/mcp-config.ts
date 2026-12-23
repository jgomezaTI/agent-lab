import { z } from "zod";

const MAX_GITHUB_OWNER = 39;
const MAX_TEMPLATE_REPO = 140;
const TEMPLATE_REPO_SEGMENTS = 2;

export const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const GITHUB_REPO_SEGMENT_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export function isValidTemplateRepo(value: string): boolean {
  const parts = value.split("/");
  if (parts.length !== TEMPLATE_REPO_SEGMENTS) return false;
  const [owner, repo] = parts;
  if (owner === undefined || repo === undefined) return false;
  if (!GITHUB_OWNER_PATTERN.test(owner) || !GITHUB_REPO_SEGMENT_PATTERN.test(repo)) return false;
  return repo !== "." && repo !== "..";
}

export const MCP_CONFIG_MESSAGES = {
  invalidGithubOwner: { i18nKey: "clients.mcpConfig.validation.invalidGithubOwner" },
  invalidTemplateRepo: { i18nKey: "clients.mcpConfig.validation.invalidTemplateRepo" },
  invalidBranch: { i18nKey: "clients.mcpConfig.validation.invalidBranch" },
  mcpSameBranch: { i18nKey: "clients.mcpConfig.validation.sameBranch" },
  incompatibleSecret: { i18nKey: "clients.mcpConfig.validation.incompatibleSecret" },
} as const;

export const mcpGithubOwnerSchema = z
  .string()
  .trim()
  .min(1, MCP_CONFIG_MESSAGES.invalidGithubOwner.i18nKey)
  .max(MAX_GITHUB_OWNER, MCP_CONFIG_MESSAGES.invalidGithubOwner.i18nKey)
  .regex(GITHUB_OWNER_PATTERN, MCP_CONFIG_MESSAGES.invalidGithubOwner.i18nKey);

export const mcpTemplateRepoSchema = z
  .string()
  .trim()
  .min(1, MCP_CONFIG_MESSAGES.invalidTemplateRepo.i18nKey)
  .max(MAX_TEMPLATE_REPO, MCP_CONFIG_MESSAGES.invalidTemplateRepo.i18nKey)
  .refine(isValidTemplateRepo, MCP_CONFIG_MESSAGES.invalidTemplateRepo.i18nKey);
