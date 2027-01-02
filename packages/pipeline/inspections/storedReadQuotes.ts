// the read quotes stored for the start that confirms them. a quote is found again only for the same person, commit,
// selection, baseline, payer and model, so a start never reuses a quote of another read

import type { InspectionPayer } from "@carlnotes/contracts/plans"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { inspectionCatalogVersion } from "@carlnotes/db/packageSkills"
import { readRedisJson, saveRedisJson } from "@carlnotes/db/redis"
import { readInspectionAliasIdentity } from "@carlnotes/models/inspectionModelAliases"
import { customerModelIdentity } from "./inspectionReadEvidence"
import type { InspectionQuotes } from "./inspectionReadPreview"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { PreviewRepository } from "./previewRepository"

// how long a quote is stored, the lifetime of the signed confirmation that names it
const STORED_READ_QUOTES_TTL_MS = 15 * MINUTE_MS

// the payer of a read and the identity of the model the read runs on
type ReadBillingIdentity = { inspectionPayer: InspectionPayer; inspectionModelAlias: string }

/**
 * Loads who pays for a repository's next read and which model the read runs on.
 */
export async function loadReadBillingIdentity({
	billingOwnerId,
	inspectionKind,
	inspectionModel,
}: Pick<PreviewRepository, "billingOwnerId" | "inspectionKind" | "inspectionModel">): Promise<ReadBillingIdentity> {
	const inspectionPayer = await loadInspectionPayer(billingOwnerId)
	const inspectionModelAlias =
		inspectionPayer === "customer"
			? await customerModelIdentity(billingOwnerId, inspectionKind)
			: await readInspectionAliasIdentity(inspectionKind, inspectionModel)
	return { inspectionPayer, inspectionModelAlias }
}

/**
 * Returns the key of a person's stored quotes for a repository as the repository stands now.
 */
export async function toReadQuotesKey(
	previewRepository: PreviewRepository,
	userId: string,
	ownerFull: boolean,
): Promise<string> {
	const { topicId, commitSha, baseline, modulePaths, inspectionKind } = previewRepository
	const { inspectionPayer, inspectionModelAlias } = await loadReadBillingIdentity(previewRepository)
	const modulePathsHash = toModulePathsHash(modulePaths, inspectionKind)

	// what a person's quotes depend on, hashed into the key
	const readIdentity = [userId, ownerFull, commitSha, baseline, modulePathsHash, inspectionPolicyKey(inspectionKind)]
	const readIdentityHash = new Bun.CryptoHasher("sha256")
		.update(
			JSON.stringify([
				...readIdentity,
				await inspectionCatalogVersion(),
				previewRepository.inspectionModel,
				previewRepository.repositoryRevision,
				!!previewRepository.isDraft,
				inspectionPayer,
				inspectionModelAlias,
				// keep a next owner's quotes apart from the quotes of the Topic's owner
				...(previewRepository.nextOwner ? [previewRepository.nextOwner] : []),
			]),
		)
		.digest("hex")
	return `inspection-read-quotes:${topicId}:${readIdentityHash}`
}

/**
 * Stores a person's quotes for as long as the signed confirmation of a quote is valid.
 */
export async function saveReadQuotes(quotesKey: string, inspectionQuotes: InspectionQuotes): Promise<void> {
	await saveRedisJson({ key: quotesKey, value: inspectionQuotes, ttlMs: STORED_READ_QUOTES_TTL_MS })
}

/**
 * Reads a person's stored quotes, or null if none is stored or the store cannot be read.
 */
export function loadReadQuotes(quotesKey: string): Promise<InspectionQuotes | null> {
	return readRedisJson<InspectionQuotes>(quotesKey)
}
