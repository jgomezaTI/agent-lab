import { Injectable } from "@nestjs/common";
import { JIRA_ISSUE_KEY_PATTERN, JIRA_SITE_PATTERN } from "@agentlab/contracts/integrations";
import { JiraClientError, type JiraClient, type JiraCommentRequest } from "./jira-client.token.js";

/** Each Jira call is bounded; redirects are refused (SSRF: the credential never follows a Location). */
export const JIRA_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 65_536;

/** `https://<site>.atlassian.net/rest/api/3/issue/<KEY>/comment`, or null when any part is off-policy. */
export function commentUrl(siteUrl: string, issueKey: string): URL | null {
  if (!JIRA_SITE_PATTERN.test(siteUrl) || !JIRA_ISSUE_KEY_PATTERN.test(issueKey)) return null;
  const url = new URL(`/rest/api/3/issue/${issueKey}/comment`, siteUrl);
  return url.origin === siteUrl && url.protocol === "https:" ? url : null;
}

function basicAuth(credential: string): string {
  return `Basic ${Buffer.from(credential, "utf8").toString("base64")}`;
}

function failureCode(error: unknown): JiraClientError {
  if (error instanceof JiraClientError) return error;
  const name = error instanceof Error ? error.name : "";
  return new JiraClientError(name === "TimeoutError" || name === "AbortError" ? "jira_timeout" : "jira_unreachable");
}

async function commentId(response: Response): Promise<string> {
  const raw = await response.text();
  if (raw.length > MAX_RESPONSE_BYTES) throw new JiraClientError("jira_bad_response");
  const parsed: unknown = JSON.parse(raw);
  const id = typeof parsed === "object" && parsed !== null ? (parsed as { id?: unknown }).id : undefined;
  if (typeof id !== "string" || id.length === 0) throw new JiraClientError("jira_bad_response");
  return id;
}

/** Jira Cloud REST v3 over the global `fetch` (no extra dependency). */
@Injectable()
export class JiraRestClient implements JiraClient {
  async addComment(request: JiraCommentRequest): Promise<string> {
    const url = commentUrl(request.siteUrl, request.issueKey);
    if (url === null) throw new JiraClientError("jira_invalid_target");
    try {
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(JIRA_TIMEOUT_MS),
        headers: { authorization: basicAuth(request.credential), "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ body: request.body }),
      });
      if (!response.ok) throw new JiraClientError("jira_rejected");
      return await commentId(response);
    } catch (error) {
      throw failureCode(error instanceof SyntaxError ? new JiraClientError("jira_bad_response") : error);
    }
  }
}
