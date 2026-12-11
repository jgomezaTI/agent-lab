import type { AdfDocument } from "./jira-comment.token.js";

/** Outbound Jira port; the e2e harness and unit tests replace it with an in-memory double. */
export const JIRA_CLIENT = Symbol("JIRA_CLIENT");

export interface JiraCommentRequest {
  /** `https://<site>.atlassian.net`, re-validated before every call. */
  readonly siteUrl: string;
  /** Vault value `<bot-email>:<api-token>`; never logged. */
  readonly credential: string;
  readonly issueKey: string;
  readonly body: AdfDocument;
}

export interface JiraClient {
  /** Posts one comment; resolves the Jira comment id. Rejects with `JiraClientError`. */
  addComment(request: JiraCommentRequest): Promise<string>;
}

export const JIRA_ERROR_CODES = ["jira_invalid_target", "jira_timeout", "jira_unreachable", "jira_rejected", "jira_bad_response"] as const;
export type JiraErrorCode = (typeof JIRA_ERROR_CODES)[number];

/** Stable code only: no URL, header, credential or response body in the message. */
export class JiraClientError extends Error {
  constructor(readonly code: JiraErrorCode) {
    super(code);
    this.name = "JiraClientError";
  }
}
