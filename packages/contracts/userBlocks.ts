// the user block contracts: the users a user has blocked
import { z } from "zod"
import { profileIdentity } from "./profiles"

// one blocked user, with what a profile link shows
const userBlock = profileIdentity.omit({ userId: true }).extend({ id: z.string(), blockedAt: z.string() })

export type UserBlock = z.infer<typeof userBlock>

// Preserve the unpaged response for released app versions without a page control.
export const userBlocksQuery = z.object({
	limit: z.literal("50").optional(),
	cursor: z.string().min(1).max(1024).optional(),
})

// the user's user block list
export const userBlocksResponse = z.object({
	blockedUsers: z.array(userBlock),
	nextCursor: z.string().nullable().optional(),
})
export type UserBlocksPage = z.infer<typeof userBlocksResponse>
