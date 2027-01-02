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
      resource: "requests" | "tokens";
      limit: number;
      used: number;
      periodEnd: Date;
    };

/** With needsTokens, it also fails if the user has no tokens left. */
export async function incrementRequestUsageOrFail(
  userId: string,
  { needsTokens = false } = {},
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
        resource: "requests" as const,
        limit,
        used,
        periodEnd: periodEndDate,
      };
    }
    if (needsTokens && row.tokensUsed >= row.tokenLimit) {
      return {
        ok: false as const,
        reason: "quota_exceeded" as const,
        resource: "tokens" as const,
        limit: row.tokenLimit,
        used: row.tokensUsed,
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

export interface TokenUsage {
  remainingTokens: number;
  limit: number;
  used: number;
  periodEnd: Date;
}

/**
 * Adds tokens that have been used. They are always counted, also past the limit,
 * since they are paid for and their number is not known until afterwards.
 * incrementRequestUsageOrFail is what stops the next question.
 */
export async function recordTokenUsage(
  userId: string,
  { inputTokens, outputTokens }: { inputTokens: number; outputTokens: number },
): Promise<TokenUsage> {
  return getDb().transaction(async (tx) => {
    const row = await lockCurrentUsagePeriod(tx, userId);
    const used = row.tokensUsed + inputTokens + outputTokens;
    await tx
      .update(usagePeriods)
      .set({ tokensUsed: used, updatedAt: new Date() })
      .where(eq(usagePeriods.id, row.id));
    return {
      remainingTokens: Math.max(0, row.tokenLimit - used),
      limit: row.tokenLimit,
      used,
      periodEnd: row.periodEnd,
    };
  });
}
