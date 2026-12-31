import { toResourceContentKey } from "@carlnotes/db/storedObjectKeys"

type PageAccess = {
	ownerId: string
	visibility: string
	hasAttachments: boolean
	hasPrivateSources: boolean
	resourceId: string
	contentKey: string | null
}

/** Check the authorized public reference again before requesting its stored body. */
export function canReadPage(page: PageAccess, approvedOwners: readonly string[]): boolean {
	if (!approvedOwners.includes(page.ownerId)) {
		return false
	}
	// Require an authorized public page and its canonical object key.
	return (
		page.visibility === "public" &&
		!page.hasAttachments &&
		!page.hasPrivateSources &&
		/^[a-z0-9-]+$/i.test(page.resourceId) &&
		page.contentKey === toResourceContentKey(page.resourceId)
	)
}
