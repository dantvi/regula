import { getDb } from "../db";
import { usagePeriods, users } from "../db/schema";
import { and, eq, gte, lte } from "drizzle-orm";
import { loadConfig } from "@regula/config";

type Transaction = Parameters<
  Parameters<ReturnType<typeof getDb>["transaction"]>[0]
>[0];

/**
 * Returns the user's current usage period, creating it if there is none.
 * The user stays locked until the transaction ends, so parallel requests
 * cannot create two periods or count from the same value.
 */
export async function lockCurrentUsagePeriod(
  tx: Transaction,
  userId: string,
): Promise<typeof usagePeriods.$inferSelect> {
  // The period row cannot be the lock, since it may not exist yet
  await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .for("no key update");

  // Read the time after the wait, or a period created meanwhile is missed
  const now = new Date();
  const [existing] = await tx
    .select()
    .from(usagePeriods)
    .where(
      and(
        eq(usagePeriods.userId, userId),
        lte(usagePeriods.periodStart, now),
        gte(usagePeriods.periodEnd, now),
      ),
    )
    .limit(1);
  if (existing) return existing;

  const config = loadConfig();
  const periodEnd = new Date(now);
  periodEnd.setDate(periodEnd.getDate() + config.quotaPeriodDays);

  const [inserted] = await tx
    .insert(usagePeriods)
    .values({
      userId,
      periodStart: now,
      periodEnd,
      tokenLimit: config.demoTokenLimit,
      tokensUsed: 0,
      requestLimit: config.demoRequestLimit,
      requestsUsed: 0,
    })
    .returning();
  if (!inserted) throw new Error("Failed to create usage period");
  return inserted;
}

export async function ensureCurrentUsagePeriod(userId: string): Promise<void> {
  await getDb().transaction((tx) => lockCurrentUsagePeriod(tx, userId));
}
