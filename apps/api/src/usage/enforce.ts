import { getDb } from "../db";
import { usagePeriods } from "../db/schema";
import { eq } from "drizzle-orm";
import { lockCurrentUsagePeriod } from "./period";

export type IncrementResult =
  | {
      ok: true;
      remainingRequests: number;
      limit: number;
      used: number;
      periodEnd: Date;
    }
  | {
      ok: false;
      reason: "quota_exceeded";
      limit: number;
      used: number;
      periodEnd: Date;
    };

export async function incrementRequestUsageOrFail(
  userId: string,
): Promise<IncrementResult> {
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    const row = await lockCurrentUsagePeriod(tx, userId);

    const limit = row.requestLimit;
    const used = row.requestsUsed;
    const periodEndDate = row.periodEnd;

    if (used >= limit) {
      return {
        ok: false as const,
        reason: "quota_exceeded" as const,
        limit,
        used,
        periodEnd: periodEndDate,
      };
    }

    const [updated] = await tx
      .update(usagePeriods)
      .set({
        requestsUsed: used + 1,
        updatedAt: new Date(),
      })
      .where(eq(usagePeriods.id, row.id))
      .returning({ requestsUsed: usagePeriods.requestsUsed });

    if (!updated) throw new Error("Failed to increment usage");
    const newUsed = updated.requestsUsed;
    return {
      ok: true as const,
      remainingRequests: limit - newUsed,
      limit,
      used: newUsed,
      periodEnd: periodEndDate,
    };
  });

  return result;
}

export type TokenRecordResult =
  | {
      ok: true;
      remainingTokens: number;
      limit: number;
      used: number;
      periodEnd: Date;
    }
  | {
      ok: false;
      reason: "quota_exceeded";
      resource: "tokens";
      limit: number;
      used: number;
      periodEnd: Date;
    };

export async function recordTokenUsageOrFail(
  userId: string,
  { inputTokens, outputTokens }: { inputTokens: number; outputTokens: number },
): Promise<TokenRecordResult> {
  const total = inputTokens + outputTokens;
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    const row = await lockCurrentUsagePeriod(tx, userId);

    const limit = row.tokenLimit;
    const used = row.tokensUsed;
    const periodEndDate = row.periodEnd;

    if (used + total > limit) {
      return {
        ok: false as const,
        reason: "quota_exceeded" as const,
        resource: "tokens" as const,
        limit,
        used,
        periodEnd: periodEndDate,
      };
    }

    const [updated] = await tx
      .update(usagePeriods)
      .set({
        tokensUsed: used + total,
        updatedAt: new Date(),
      })
      .where(eq(usagePeriods.id, row.id))
      .returning({ tokensUsed: usagePeriods.tokensUsed });

    if (!updated) throw new Error("Failed to record token usage");
    const newUsed = updated.tokensUsed;
    return {
      ok: true as const,
      remainingTokens: limit - newUsed,
      limit,
      used: newUsed,
      periodEnd: periodEndDate,
    };
  });

  return result;
}
