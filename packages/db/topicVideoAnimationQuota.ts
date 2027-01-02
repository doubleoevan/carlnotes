// Reserve distinct paid animations across all films belonging to an account.
import { isAdminRole } from "@carlnotes/contracts/enums"
import { PLANS } from "@carlnotes/contracts/plans"
import { and, count, eq } from "drizzle-orm"
import { db } from "./index"
import { startOfUtcMonth } from "./quotas"
import { podcastEpisodes, topicVideoAnimationUses } from "./schema/podcast"
import { topics } from "./schema/topics"
import { users } from "./schema/users"
import { toTopicVideoBilledUserId } from "./topicTransfers"

type AnimationAllowance =
	| { kind: "full" }
	| { kind: "reuse"; episodeId: string }
	| { kind: "reserved"; id: string; platformPays: boolean }

/** Reserves one account slot for the picture or returns the episode that already generated it. */
export async function reserveTopicVideoAnimation(
	billedUserId: string,
	episodeId: string,
	sourceImageHash: string,
): Promise<AnimationAllowance> {
	return db.transaction(async (tx) => {
		// Lock the billed user's row, so that two requests for the same user run one after the other.
		// The query also checks that this user pays for the podcast episode's film.
		const [billedUser] = await tx
			.select({ plan: users.plan, role: users.role })
			.from(users)
			.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, episodeId))
			.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
			.where(and(eq(users.id, billedUserId), eq(toTopicVideoBilledUserId(), users.id)))
			.for("update", { of: users })
		// require the user to pay for the film
		if (!billedUser) {
			throw Error("Missing billed user for animation allowance")
		}

		// Reuse a known picture even when all the month's slots have been taken.
		const month = startOfUtcMonth(new Date())
		const period = and(eq(topicVideoAnimationUses.billedUserId, billedUserId), eq(topicVideoAnimationUses.month, month))
		const [known] = await tx
			.select({ episodeId: topicVideoAnimationUses.episodeId })
			.from(topicVideoAnimationUses)
			.where(and(period, eq(topicVideoAnimationUses.sourceImageHash, sourceImageHash)))
		// reuse the animation only when another episode owns it
		if (known) {
			return known.episodeId && known.episodeId !== episodeId
				? { kind: "reuse", episodeId: known.episodeId }
				: { kind: "full" }
		}

		// Extra admin shots leave the plan slot available if its original reservation is released.
		const [used] = await tx
			.select({ slots: count() })
			.from(topicVideoAnimationUses)
			.where(and(period, eq(topicVideoAnimationUses.usesPlanAllowance, true)))
		const hasPlanSlot = (used?.slots ?? 0) < PLANS[billedUser.plan].monthlyFilmAnimationLimit
		if (!hasPlanSlot && !isAdminRole(billedUser.role)) {
			return { kind: "full" }
		}

		// Record admin reservations too. Only the Free plan's first picture is platform-funded.
		const [row] = await tx
			.insert(topicVideoAnimationUses)
			.values({ month, billedUserId, episodeId, sourceImageHash, usesPlanAllowance: hasPlanSlot })
			.returning({ id: topicVideoAnimationUses.id })
		// require the inserted reservation id
		if (!row) {
			throw Error("The animation allowance could not be reserved")
		}
		return { kind: "reserved", id: row.id, platformPays: billedUser.plan === "free" && hasPlanSlot }
	})
}

/** Releases a reserved slot if generation fails before submission. */
export async function releaseTopicVideoAnimation(id: string): Promise<void> {
	await db.delete(topicVideoAnimationUses).where(eq(topicVideoAnimationUses.id, id))
}
