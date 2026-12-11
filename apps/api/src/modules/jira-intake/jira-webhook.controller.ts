import { Controller, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { WEBHOOK_SECRET_HEADER, type WebhookAck } from "@agentlab/contracts/integrations";
import type { Request, Response } from "express";
import { NoAudit } from "../audit/index.js";
import { Public } from "../auth/index.js";
import { ackHttpStatus, JiraIntakeService } from "./jira-intake.service.js";

type WebhookHttpRequest = Request<{ connectionId?: string }> & { id?: unknown };

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? undefined : value;
}

@Controller("integrations/jira")
export class JiraWebhookController {
  constructor(private readonly intake: JiraIntakeService) {}

  /**
   * Public by design: Jira Automation has no AgentLab session. Authentication is the per-connection shared
   * secret in `X-AgentLab-Webhook-Secret` (constant-time), checked before the body is even validated.
   */
  @Public()
  @NoAudit("The service audits webhook_accepted / webhook_rejected itself: the decorator would read customerId from the untrusted body.")
  @HttpCode(HttpStatus.ACCEPTED)
  @Post("webhook/:connectionId")
  async receive(@Req() request: WebhookHttpRequest, @Res({ passthrough: true }) response: Response): Promise<WebhookAck> {
    const ack = await this.intake.receive({
      connectionId: request.params.connectionId ?? "",
      body: request.body as unknown,
      secret: headerValue(request.headers[WEBHOOK_SECRET_HEADER]),
      ip: request.ip,
      correlationId: typeof request.id === "string" ? request.id : null,
    });
    response.status(ackHttpStatus(ack));
    return ack;
  }
}
