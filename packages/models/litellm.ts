// load the LiteLLM key that is billed for a user's model calls, and create the key if the user has none.
// replace a user's key at a budget change, delete it with the user, and run the monthly reset

import { isAdminRole } from "@carlnotes/contracts/enums"
import { toCentsFromDollars, userBudgetCents } from "@carlnotes/contracts/plans"
import { db } from "@carlnotes/db"
import { startOfUtcMonth } from "@carlnotes/db/quotas"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, gt, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm"
import {
	deleteLiteLLMKey,
	type LiteLLMKeyBudget,
	provisionLiteLLMKey,
	readLiteLLMKeyBudget,
	readLiteLLMKeyBudgets,
} from "./litellmProxy"

// how many key replacements the reset runs against the proxy at once
const MONTHLY_BUDGET_RESET_CONCURRENCY = 4
const MONTHLY_RESET_PAGE_SIZE = 500

// a user's stored key, the email and budget that a new key for the user is created with,
// and the role, plan, and budget override that the budget is computed from
type LiteLLMKeyOwner = Pick<
	typeof users.$inferSelect,
	"email" | "litellmVirtualKey" | "role" | "plan" | "budgetOverrideCents" | "closingAt"
> & { budgetCents: number }

/**
 * Loads a user's own key, created first if the user has none, or the public key for a visitor, which is undefined if
 * it is unset.
 */
export async function loadUserOrPublicLiteLLMKey(userId: string | null): Promise<string | undefined> {
	return userId ? loadOrProvisionUserLiteLLMKey(userId) : Bun.env.LITELLM_PUBLIC_KEY
}

/**
 * Loads the key billed for a user's model calls. Creates and stores a key at the user's budget if the user has none.
 * Throws an error if the user is gone, if the user's account is closing, or if the key cannot be created or stored.
 */
export async function loadOrProvisionUserLiteLLMKey(userId: string): Promise<string> {
	// throw an error if the user is gone or closing
	const litellmKeyOwner = await loadLiteLLMKeyOwner(userId)
	if (!litellmKeyOwner) {
		throw new Error(`user ${userId} not found`)
	}
	if (litellmKeyOwner.closingAt) {
		throw new Error(`user ${userId} is closing their account`)
	}

	// return the stored key if the user has a key
	if (litellmKeyOwner.litellmVirtualKey) {
		return litellmKeyOwner.litellmVirtualKey
	}

	// create a key at the user's budget
	const provisionedLiteLLMKey = await provisionLiteLLMKey(litellmKeyOwner.email, litellmKeyOwner.budgetCents)

	// store the key only if the user still has no key, is not closing, and still has the budget that the key was
	// created at. the creation time keeps the key out of this month's reset
	const updatedUserIds = await db
		.update(users)
		.set({ litellmVirtualKey: provisionedLiteLLMKey, litellmKeyCreatedAt: new Date() })
		.where(
			and(
				eq(users.id, userId),
				isNull(users.litellmVirtualKey),
				isNull(users.closingAt),
				eq(users.role, litellmKeyOwner.role),
				eq(users.plan, litellmKeyOwner.plan),
				sql`${users.budgetOverrideCents} is not distinct from ${litellmKeyOwner.budgetOverrideCents}`,
			),
		)
		.returning({ id: users.id })
		.catch((storeError: unknown) => checkFailedLiteLLMKeyStore({ userId, key: provisionedLiteLLMKey, storeError }))
	if (updatedUserIds.length > 0) {
		return provisionedLiteLLMKey
	}

	// another call stored a key first, the user's budget changed, or the account started closing. delete this call's
	// key and load the key again
	await deleteUnstoredLiteLLMKey(userId, provisionedLiteLLMKey)
	return loadOrProvisionUserLiteLLMKey(userId)
}

/**
 * Loads the key billed for model calls about a topic, which is its owner's key, created first if the owner has none.
 * Throws an error if the topic is gone.
 */
export async function loadOrProvisionTopicOwnerLiteLLMKey(topicId: string): Promise<string> {
	// read the topic's owner, throw an error if the topic is gone, and load the owner's key
	const [topic] = await db.select({ ownerId: topics.ownerId }).from(topics).where(eq(topics.id, topicId))
	if (!topic) {
		throw new Error(`topic ${topicId} not found`)
	}
	return loadOrProvisionUserLiteLLMKey(topic.ownerId)
}

// the user, the created key, and the error that the store of that key threw
type CheckFailedLiteLLMKeyStoreOptions = { userId: string; key: string; storeError: unknown }

// check a store that threw an error. the key counts as stored if the user's row has the key.
// otherwise the key is deleted from the proxy and the store's error is thrown
async function checkFailedLiteLLMKeyStore({
	userId,
	key,
	storeError,
}: CheckFailedLiteLLMKeyStoreOptions): Promise<{ id: string }[]> {
	// an update can store the key and still throw an error, so read the user's row again
	const litellmKeyOwner = await loadLiteLLMKeyOwner(userId)
	if (litellmKeyOwner?.litellmVirtualKey === key) {
		return [{ id: userId }]
	}

	// the key was not stored, so delete the key from the proxy and throw the store's error
	await deleteUnstoredLiteLLMKey(userId, key)
	throw storeError
}

// delete a created key that was not stored. a failed delete is reported instead of throwing an error
async function deleteUnstoredLiteLLMKey(userId: string, key: string): Promise<void> {
	await deleteLiteLLMKey(key).catch((error: unknown) => {
		console.error(`litellm could not delete the unstored key for user ${userId}`, error)
		reportError(error, "billing", { userId })
	})
}

/**
 * Whether the user's stored key has spent its whole budget. False if the user has no key or the budget read fails.
 * The proxy rejects a model call on a key whose budget is spent.
 */
export async function isUserLiteLLMKeyBudgetExhausted(userId: string): Promise<boolean> {
	// compare the stored key's recorded spend with its maximum budget.
	// no stored key, a failed read, and a budget with no maximum are never spent
	return isLiteLLMKeyBudgetExhausted((await loadUserLiteLLMKeyBudget(userId))?.litellmKeyBudget)
}

/**
 * Returns the ids of the users whose stored key has spent its whole budget, read in one query and one proxy call. A
 * user with no key is left out, and so is every user if the proxy read fails.
 */
export async function loadBudgetExhaustedUserIds(userIds: string[]): Promise<Set<string>> {
	// the users who have a stored key
	const litellmKeyRows = await db
		.select({ userId: users.id, litellmVirtualKey: users.litellmVirtualKey })
		.from(users)
		.where(and(inArray(users.id, userIds), isNotNull(users.litellmVirtualKey)))
	const litellmKeyByUserId = new Map(
		litellmKeyRows.map((keyRow) => [keyRow.userId, keyRow.litellmVirtualKey as string]),
	)
	if (litellmKeyByUserId.size === 0) {
		return new Set()
	}

	// every key's budget together, then the users whose budget is spent
	const litellmKeyBudgets = await readLiteLLMKeyBudgets([...new Set(litellmKeyByUserId.values())])
	return new Set(
		[...litellmKeyByUserId]
			.filter(([, key]) => isLiteLLMKeyBudgetExhausted(litellmKeyBudgets?.get(key)))
			.map(([userId]) => userId),
	)
}

// whether a key's recorded spend has reached its maximum budget. an unread budget and a budget with no maximum are
// never exhausted
function isLiteLLMKeyBudgetExhausted(litellmKeyBudget: LiteLLMKeyBudget | null | undefined): boolean {
	return (
		litellmKeyBudget?.maxBudgetDollars != null && litellmKeyBudget.spendDollars >= litellmKeyBudget.maxBudgetDollars
	)
}

/**
 * Whether the user's stored key has a maximum budget other than the user's budget. True if the budget read fails.
 * False if the user has no key.
 */
export async function isUserLiteLLMKeyBudgetStale(userId: string): Promise<boolean> {
	// return false if the user has no stored key
	const userLiteLLMKeyBudget = await loadUserLiteLLMKeyBudget(userId)
	if (!userLiteLLMKeyBudget) {
		return false
	}

	// compare the key's maximum budget with the user's budget in cents. a failed read or a key with no maximum is stale
	const { litellmKeyOwner, litellmKeyBudget } = userLiteLLMKeyBudget
	if (litellmKeyBudget?.maxBudgetDollars == null) {
		return true
	}
	return toCentsFromDollars(litellmKeyBudget.maxBudgetDollars) !== litellmKeyOwner.budgetCents
}

// a user's stored key with its owner, and the key's budget as the proxy reports it, which is null if the read fails
type UserLiteLLMKeyBudget = { litellmKeyOwner: LiteLLMKeyOwner; litellmKeyBudget: LiteLLMKeyBudget | null }

// load the user's stored key and read its budget from the proxy. return null if the user is gone or has no stored key
async function loadUserLiteLLMKeyBudget(userId: string): Promise<UserLiteLLMKeyBudget | null> {
	// return null if the user has no stored key
	const litellmKeyOwner = await loadLiteLLMKeyOwner(userId)
	if (!litellmKeyOwner?.litellmVirtualKey) {
		return null
	}

	// read the stored key's budget
	const litellmKeyBudget = await readLiteLLMKeyBudget(litellmKeyOwner.litellmVirtualKey)
	return { litellmKeyOwner, litellmKeyBudget }
}

/**
 * Deletes a user's stored LiteLLM key from the proxy.
 */
export async function deleteUserLiteLLMKey(userId: string): Promise<void> {
	// delete the user's stored key from the proxy if the user has a key
	const litellmKeyOwner = await loadLiteLLMKeyOwner(userId)
	if (litellmKeyOwner?.litellmVirtualKey) {
		await deleteLiteLLMKey(litellmKeyOwner.litellmVirtualKey)
	}
}

/**
 * Replaces the user's key with a new key at the user's current budget. Returns false if the replacement failed.
 * Returns true for a user with no key, who has nothing to replace.
 */
export async function replaceUserLiteLLMKey(userId: string): Promise<boolean> {
	return replaceOwnerKey(userId, await loadLiteLLMKeyOwner(userId))
}

// Retry a stale page snapshot once using a fresh owner read.
async function replaceOwnerKey(
	userId: string,
	litellmKeyOwner: LiteLLMKeyOwner | undefined,
	reset?: { signal?: AbortSignal; monthStart: Date; hasRetried?: boolean },
): Promise<boolean> {
	// A user without a stored key has nothing to replace.
	if (!litellmKeyOwner?.litellmVirtualKey) {
		return true
	}
	const { litellmVirtualKey, budgetCents, role, plan, budgetOverrideCents } = litellmKeyOwner

	// the new key is stored before the old one is retired, so a store that fails leaves the user on the old key.
	// the store matches the row only while it still has the key, the role, the plan, and the override that sized the
	// new key, so two replacements at once store one key and a budget that changed since the read stores none
	try {
		const replacementKey = await provisionLiteLLMKey(litellmKeyOwner.email, budgetCents)
		const updatedUserIds = await db
			.update(users)
			.set({ litellmVirtualKey: replacementKey, litellmKeyCreatedAt: new Date() })
			.where(
				and(
					eq(users.id, userId),
					eq(users.litellmVirtualKey, litellmVirtualKey),
					eq(users.email, litellmKeyOwner.email),
					// Reject a change to any budget input.
					eq(users.role, role),
					eq(users.plan, plan),
					sql`${users.budgetOverrideCents} is not distinct from ${budgetOverrideCents}`,
				),
			)
			.returning({ id: users.id })
			.catch((storeError: unknown) => checkFailedLiteLLMKeyStore({ userId, key: replacementKey, storeError }))

		// the user's row is gone, another replacement stored its key first, or the budget changed since the read, so the
		// new key that no row has is deleted, and the stored key counts as replaced only if its budget is current
		if (updatedUserIds.length === 0) {
			await deleteUnstoredLiteLLMKey(userId, replacementKey)
			if (reset) {
				reset.signal?.throwIfAborted()
				// Keep any key another reset already issued this month.
				const dueOwner = await loadLiteLLMKeyOwner(userId, reset.monthStart)
				reset.signal?.throwIfAborted()
				// A second lost update succeeds only if the key is no longer due.
				if (reset.hasRetried || !dueOwner) {
					return !dueOwner
				}
				return replaceOwnerKey(userId, dueOwner, { ...reset, hasRetried: true })
			}
			return !(await isUserLiteLLMKeyBudgetStale(userId))
		}

		// the new key is stored, so an old one the proxy would not retire is reported, not a failure
		await deleteLiteLLMKey(litellmVirtualKey).catch((error: unknown) => {
			console.error(`litellm could not retire the old key for user ${userId}`, error)
			reportError(error, "chat", { userId })
		})
		return true
	} catch (error) {
		reset?.signal?.throwIfAborted()
		// report a failed replacement and return false instead of throwing an error.
		// the old key stays, sized to the old budget
		console.error(`litellm key replace failed for user ${userId}`, error)
		reportError(error, "chat", { userId, budgetCents: String(budgetCents) })
		return false
	}
}

// how many keys the monthly reset replaced, and how many it could not
export type BudgetResetSummary = { replacedCount: number; failedCount: number }

// the signal that stops the reset, and the function that replaces one user's key
export type ResetMonthlyBudgetsOptions = {
	signal?: AbortSignal
	replaceLiteLLMKey?: (userId: string) => Promise<boolean>
}

/**
 * Replaces every key created before the current month began, so each user's spend starts the month at zero.
 * Retry one stale page snapshot with fresh inputs. A failure is reported, and the next reset tries that user's key again.
 * A reset whose signal aborts stops before its next replacement and rejects with the signal's reason.
 */
export async function resetMonthlyBudgets({
	signal,
	replaceLiteLLMKey,
}: ResetMonthlyBudgetsOptions = {}): Promise<BudgetResetSummary> {
	// Fix one month boundary for the whole run and advance past failures too.
	const monthStart = startOfUtcMonth(new Date())
	const budgetResetSummary = { replacedCount: 0, failedCount: 0 }
	let afterUserId: string | undefined
	while (true) {
		// Keep the injected ID-only path free of key material.
		signal?.throwIfAborted()
		const dueUsers = await db
			.select({ id: users.id, owner: replaceLiteLLMKey ? sql<null>`null` : keyOwnerColumns })
			.from(users)
			.where(
				and(
					isNotNull(users.litellmVirtualKey),
					// Compare every page against the same month.
					lt(users.litellmKeyCreatedAt, monthStart),
					afterUserId === undefined ? undefined : gt(users.id, afterUserId),
				),
			)
			.orderBy(users.id)
			.limit(MONTHLY_RESET_PAGE_SIZE)

		// Stop on a lost lease while counting a proxy failure against just its owner.
		await runWithConcurrency(dueUsers, MONTHLY_BUDGET_RESET_CONCURRENCY, async ({ id, owner }) => {
			signal?.throwIfAborted()
			try {
				const isKeyReplaced = replaceLiteLLMKey
					? await replaceLiteLLMKey(id)
					: await replaceOwnerKey(id, owner ? toKeyOwner(owner) : undefined, { signal, monthStart })
				// Count only completed attempts.
				if (isKeyReplaced) {
					budgetResetSummary.replacedCount++
				} else {
					budgetResetSummary.failedCount++
				}
			} catch (error) {
				// Preserve the abort reason even if a retry was about to begin.
				signal?.throwIfAborted()
				console.error(`monthly budget reset could not replace the key for user ${id}`, error)
				reportError(error, "billing", { userId: id })
				budgetResetSummary.failedCount++
			}
		})
		// Stop after the last partial page.
		signal?.throwIfAborted()
		if (dueUsers.length < MONTHLY_RESET_PAGE_SIZE) {
			return budgetResetSummary
		}
		afterUserId = dueUsers.at(-1)?.id
	}
}

// Read the same key and budget inputs for individual replacements and reset pages.
const keyOwnerColumns = {
	email: users.email,
	litellmVirtualKey: users.litellmVirtualKey,
	role: users.role,
	plan: users.plan,
	budgetOverrideCents: users.budgetOverrideCents,
	closingAt: users.closingAt,
}

// Load an owner's current key and budget, or nothing if the owner is gone.
async function loadLiteLLMKeyOwner(userId: string, createdBefore?: Date): Promise<LiteLLMKeyOwner | undefined> {
	// A concurrent reset already paid for a new key this month.
	const due = createdBefore ? lt(users.litellmKeyCreatedAt, createdBefore) : undefined
	const [user] = await db
		.select(keyOwnerColumns)
		.from(users)
		.where(and(eq(users.id, userId), due))
	return user ? toKeyOwner(user) : undefined
}

// Size the key from the same owner snapshot the store checks.
function toKeyOwner(user: Omit<LiteLLMKeyOwner, "budgetCents">): LiteLLMKeyOwner {
	const budgetCents = userBudgetCents({
		isAdmin: isAdminRole(user.role),
		plan: user.plan,
		budgetOverrideCents: user.budgetOverrideCents,
	})
	return { ...user, budgetCents }
}
