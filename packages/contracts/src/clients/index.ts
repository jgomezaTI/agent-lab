import { z } from "zod";
import { pageSearch, paginationQuery, queryFlag } from "../pagination/index.js";
import {
  GITHUB_OWNER_PATTERN,
  isValidTemplateRepo,
  MCP_CONFIG_MESSAGES,
  mcpGithubOwnerSchema,
  mcpTemplateRepoSchema,
} from "./mcp-config.js";

export { GITHUB_OWNER_PATTERN, isValidTemplateRepo, mcpGithubOwnerSchema, mcpTemplateRepoSchema };

const MAX_NAME = 120;
const MAX_SLUG = 64;
const MAX_URL = 300;
const MAX_PATHS = 50;
const MAX_PATH = 200;
const MAX_BRANCH = 100;

export const SLUG_PATTERN = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;
export const BRANCH_PATTERN = /^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]+$/;
export const REPO_PATH_PATTERN = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/;

export const STACK_TYPES = [
  "mcp-node26",
  "cakephp2-mysql",
  "moodle3",
  "moodle5-plugin",
  "moodle5-portal",
  "laravel-inertia-react",
  "nestjs-react",
] as const;
export const REPO_ROLES = ["mcp_server", "product_app"] as const;
export const CUSTOMER_STATUSES = ["active", "inactive"] as const;

export type StackType = (typeof STACK_TYPES)[number];
export type RepoRole = (typeof REPO_ROLES)[number];
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/** Message keys shared by API errors and the SPA forms. */
export const CLIENT_MESSAGES = {
  sameBranch: { i18nKey: "repos.validation.sameBranch" },
  forbiddenPathsRequired: { i18nKey: "repos.validation.forbiddenPathsRequired" },
  httpsOnly: { i18nKey: "repos.validation.httpsOnly" },
  duplicateRole: { i18nKey: "repos.validation.duplicateRole" },
  duplicateGitUrl: { i18nKey: "repos.validation.duplicateGitUrl" },
  ...MCP_CONFIG_MESSAGES,
} as const;

const MIN_SLUG = 2;
const slug = z.string().min(MIN_SLUG).max(MAX_SLUG).regex(SLUG_PATTERN);
const displayName = z.string().trim().min(1).max(MAX_NAME);
const branch = z.string().min(1).max(MAX_BRANCH).regex(BRANCH_PATTERN, CLIENT_MESSAGES.invalidBranch.i18nKey);
const repoPath = z.string().min(1).max(MAX_PATH).regex(REPO_PATH_PATTERN);

const PRIVATE_HOST_NAME = /^(?:localhost|.+\.localhost|.+\.local|.+\.internal|.+\.home\.arpa)$/;
const NUMERIC_HOST_LABEL = /^(?:\d+|0x[0-9a-f]+)$/i;

function isPrivateHost(host: string): boolean {
  const trimmed = host.trim().toLowerCase();
  if (trimmed.startsWith("[") || (trimmed.match(/:/g) ?? []).length > 1) return true;
  const name = trimmed.replace(/:\d+$/, "").replace(/\.+$/, "");
  if (name === "" || PRIVATE_HOST_NAME.test(name)) return true;
  return name.split(".").every((label) => label !== "" && NUMERIC_HOST_LABEL.test(label));
}

const LAST_CONTROL_CODE = 0x1f;
const DELETE_CODE = 0x7f;

/** Backslash, whitespace and control characters: parsers disagree on them (WHATWG vs git/curl). */
function hasParserDifferential(value: string): boolean {
  if (/[\\\s]/.test(value)) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= LAST_CONTROL_CODE || code === DELETE_CODE) return true;
  }
  return false;
}

/**
 * A git URL git and the WHATWG parser read the same way (credentials belong in a vault secret): https, no `@` anywhere (no userinfo,
 * even one only git would see), no backslash, whitespace, control characters or fragment.
 */
export function isSafeGitUrl(value: string): boolean {
  if (hasParserDifferential(value) || value.includes("@") || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && url.username === "" && url.password === "" && url.hash === "" && !isPrivateHost(url.hostname);
}

/** The exact string handed to git: the normalized WHATWG `href` of a safe URL, otherwise null. */
export function normalizedGitUrl(value: string): string | null {
  return isSafeGitUrl(value) ? new URL(value).href : null;
}

/** Checked on the raw input: `z.url()` normalizes (drops tabs/newlines) before later refinements run. */
/** URL search state of the Clientes y repos page (TanStack Router validateSearch). Invalid values are dropped. */
export const clientsSearchQuery = z.object({ page: pageSearch });

export type ClientsSearch = z.infer<typeof clientsSearchQuery>;

export const gitUrlSchema = z
  .string()
  .max(MAX_URL)
  .refine(isSafeGitUrl, CLIENT_MESSAGES.httpsOnly.i18nKey)
  .pipe(z.url({ protocol: /^https$/, message: CLIENT_MESSAGES.httpsOnly.i18nKey }))
  .meta({ format: "uri" });

export const customerCreateSchema = z
  .object({
    slug,
    displayName,
    mcpGithubOwner: mcpGithubOwnerSchema.nullable().optional(),
    mcpTemplateRepo: mcpTemplateRepoSchema.nullable().optional(),
    mcpProductionBranch: branch.default("master"),
    mcpIntegrationBranch: branch.default("testing"),
  })
  .strict()
  .refine((value) => branchesDiffer(value.mcpProductionBranch, value.mcpIntegrationBranch), {
    message: CLIENT_MESSAGES.mcpSameBranch.i18nKey,
    path: ["mcpIntegrationBranch"],
  });
export const customerUpdateSchema = z
  .object({ displayName: displayName.optional(), status: z.enum(CUSTOMER_STATUSES).optional() })
  .strict();
export const customerMcpConfigUpdateSchema = z
  .object({
    mcpGithubOwner: mcpGithubOwnerSchema.nullable().optional(),
    mcpTemplateRepo: mcpTemplateRepoSchema.nullable().optional(),
    mcpProductionBranch: branch.optional(),
    mcpIntegrationBranch: branch.optional(),
    mcpSecretRefId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.mcpProductionBranch === undefined ||
      value.mcpIntegrationBranch === undefined ||
      branchesDiffer(value.mcpProductionBranch, value.mcpIntegrationBranch),
    { message: CLIENT_MESSAGES.mcpSameBranch.i18nKey, path: ["mcpIntegrationBranch"] },
  );

export const productCreateSchema = z
  .object({ customerId: z.uuid(), slug, displayName, stackType: z.enum(STACK_TYPES) })
  .strict();

export const productUpdateSchema = z
  .object({ displayName: displayName.optional(), stackType: z.enum(STACK_TYPES).optional() })
  .strict();

export function branchesDiffer(production: string, integration: string): boolean {
  return production !== integration;
}

const repositoryFields = {
  repoRole: z.enum(REPO_ROLES),
  gitUrl: gitUrlSchema,
  productionBranch: branch.default("master"),
  integrationBranch: branch.default("testing"),
  allowedPaths: z.array(repoPath).max(MAX_PATHS).default([]),
  forbiddenPaths: z.array(repoPath).min(1, CLIENT_MESSAGES.forbiddenPathsRequired.i18nKey).max(MAX_PATHS),
  secretRefId: z.uuid().nullable().default(null),
};

export const repositoryCreateSchema = z
  .object({ customerId: z.uuid(), productId: z.uuid(), ...repositoryFields })
  .strict()
  .refine((value) => branchesDiffer(value.productionBranch, value.integrationBranch), {
    message: CLIENT_MESSAGES.sameBranch.i18nKey,
    path: ["integrationBranch"],
  });

export const repositoryUpdateSchema = z
  .object({
    gitUrl: gitUrlSchema.optional(),
    productionBranch: branch.optional(),
    integrationBranch: branch.optional(),
    allowedPaths: z.array(repoPath).max(MAX_PATHS).optional(),
    forbiddenPaths: repositoryFields.forbiddenPaths.optional(),
    secretRefId: z.uuid().nullable().optional(),
  })
  .strict();

export const customerListQuery = paginationQuery(["displayName", "slug", "createdAt"]).extend({
  q: z.string().max(MAX_NAME).optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  includeDeleted: queryFlag.optional(),
});
export const productListQuery = paginationQuery(["displayName", "slug", "createdAt"]).extend({
  customerId: z.uuid().optional(),
  includeDeleted: queryFlag.optional(),
});
export const repositoryListQuery = paginationQuery(["createdAt", "gitUrl", "repoRole"]).extend({
  customerId: z.uuid().optional(),
  productId: z.uuid().optional(),
  repoRole: z.enum(REPO_ROLES).optional(),
  includeDeleted: queryFlag.optional(),
});

export const idParamSchema = z.object({ id: z.uuid() }).strict();

export type CustomerCreate = z.infer<typeof customerCreateSchema>;
export type CustomerCreateInput = z.input<typeof customerCreateSchema>;
export type CustomerUpdate = z.infer<typeof customerUpdateSchema>;
export type CustomerMcpConfigUpdate = z.infer<typeof customerMcpConfigUpdateSchema>;
export type ProductCreate = z.infer<typeof productCreateSchema>;
export type ProductUpdate = z.infer<typeof productUpdateSchema>;
export type RepositoryCreate = z.infer<typeof repositoryCreateSchema>;
export type RepositoryCreateInput = z.input<typeof repositoryCreateSchema>;
export type RepositoryUpdate = z.infer<typeof repositoryUpdateSchema>;
export type CustomerListQuery = z.infer<typeof customerListQuery>;
export type ProductListQuery = z.infer<typeof productListQuery>;
export type RepositoryListQuery = z.infer<typeof repositoryListQuery>;

export interface CustomerView {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly status: CustomerStatus;
  readonly mcpGithubOwner: string | null;
  readonly mcpTemplateRepo: string | null;
  readonly mcpProductionBranch: string;
  readonly mcpIntegrationBranch: string;
  readonly mcpSecretRefId: string | null;
  readonly hasMcpSecretRef: boolean;
  readonly createdAt: string;
  readonly deletedAt: string | null;
}

export interface ProductRepoSummaryView {
  readonly id: string;
  readonly gitUrl: string;
  readonly productionBranch: string;
  readonly integrationBranch: string;
}

export interface ProductRepoSlotView {
  readonly isConnected: boolean;
  readonly repository: ProductRepoSummaryView | null;
}

export interface ProductView {
  readonly id: string;
  readonly customerId: string;
  readonly customerSlug: string;
  readonly customerDisplayName: string;
  readonly slug: string;
  readonly displayName: string;
  readonly stackType: StackType;
  readonly productRepo: ProductRepoSlotView;
  readonly mcpRepo: ProductRepoSlotView;
  readonly createdAt: string;
  readonly deletedAt: string | null;
}

export interface RepositoryView {
  readonly id: string;
  readonly customerId: string;
  readonly productId: string;
  readonly repoRole: RepoRole;
  readonly gitUrl: string;
  readonly productionBranch: string;
  readonly integrationBranch: string;
  readonly allowedPaths: readonly string[];
  readonly forbiddenPaths: readonly string[];
  readonly secretRefId: string | null;
  readonly lastScannedCommitSha: string | null;
  readonly lastScannedFileCount: number | null;
  readonly createdAt: string;
  readonly deletedAt: string | null;
}

const isoOrNull = z.string().nullable();

export const customerResponseSchema: z.ZodType<CustomerView> = z.object({
  id: z.string(),
  slug: z.string(),
  displayName: z.string(),
  status: z.enum(CUSTOMER_STATUSES),
  mcpGithubOwner: isoOrNull,
  mcpTemplateRepo: isoOrNull,
  mcpProductionBranch: z.string(),
  mcpIntegrationBranch: z.string(),
  mcpSecretRefId: isoOrNull,
  hasMcpSecretRef: z.boolean(),
  createdAt: z.string(),
  deletedAt: isoOrNull,
});

export const productRepoSummaryResponseSchema: z.ZodType<ProductRepoSummaryView> = z.object({
  id: z.string(),
  gitUrl: z.string(),
  productionBranch: z.string(),
  integrationBranch: z.string(),
});

export const productRepoSlotResponseSchema: z.ZodType<ProductRepoSlotView> = z.object({
  isConnected: z.boolean(),
  repository: productRepoSummaryResponseSchema.nullable(),
});

export const productResponseSchema: z.ZodType<ProductView> = z.object({
  id: z.string(),
  customerId: z.string(),
  customerSlug: z.string(),
  customerDisplayName: z.string(),
  slug: z.string(),
  displayName: z.string(),
  stackType: z.enum(STACK_TYPES),
  productRepo: productRepoSlotResponseSchema,
  mcpRepo: productRepoSlotResponseSchema,
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
});

export const repositoryResponseSchema: z.ZodType<RepositoryView> = z.object({
  id: z.string(),
  customerId: z.string(),
  productId: z.string(),
  repoRole: z.enum(REPO_ROLES),
  gitUrl: z.string(),
  productionBranch: z.string(),
  integrationBranch: z.string(),
  allowedPaths: z.array(z.string()),
  forbiddenPaths: z.array(z.string()),
  secretRefId: isoOrNull,
  lastScannedCommitSha: isoOrNull,
  lastScannedFileCount: z.number().int().nullable(),
  createdAt: z.string(),
  deletedAt: isoOrNull,
});
