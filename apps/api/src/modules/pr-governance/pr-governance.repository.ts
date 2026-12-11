import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/index.js";

export interface DecisionWrite {
  id: string;
  proposalId: string;
  customerId: string;
  decision: "approved" | "rejected";
  decidedById: string;
  reason: string;
}

/** Approval decisions are append-only (database trigger rejects UPDATE and DELETE). */
@Injectable()
export class PrGovernanceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(decision: DecisionWrite): Promise<void> {
    await this.prisma.approvalDecision.create({ data: decision });
  }
}
