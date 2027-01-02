// the request for an earlier check of an owner's Inspection Repositories

import { eq } from "drizzle-orm"
import type { DbHandle } from "./index"
import { inspectionRepositories } from "./schema/inspectionRepositories"

/**
 * Makes the next sweep check every Inspection Repository of an owner, after a change to the owner's plan or role that
 * can make a scheduled Inspection due earlier.
 */
export async function requestInspectionChecks(ownerId: string, handle: DbHandle): Promise<void> {
	await handle
		.update(inspectionRepositories)
		.set({ nextInspectionCheckAt: new Date() })
		.where(eq(inspectionRepositories.ownerId, ownerId))
}
