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

function tooLarge(): JiraClientError {
  return new JiraClientError("jira_bad_response");
}

/** Reads at most MAX_RESPONSE_BYTES bytes: a larger Content-Length is refused up front, a longer stream is cancelled. */
async function cappedText(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length") ?? "0") > MAX_RESPONSE_BYTES) throw tooLarge();
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    total += next.value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function commentId(response: Response): Promise<string> {
  const raw = await cappedText(response);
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
