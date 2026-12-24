// the repositories that the package files of a test belong to, and a snapshot as a model reads it
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { PackageRepository } from "./dependencyAddresses"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { createServerPlaceholders } from "./serverPlaceholders"

// one repository as a private and as a public one. its placeholders depend on the id
export const PRIVATE_REPOSITORY: PackageRepository = { githubRepositoryId: 1, visibility: "private" }
export const PUBLIC_REPOSITORY: PackageRepository = { githubRepositoryId: 1, visibility: "public" }

// the placeholders of the private repository, as a test expects them
const { toServerPlaceholder } = createServerPlaceholders(PRIVATE_REPOSITORY.githubRepositoryId)
export const toHostPlaceholder = (serverHost: string): string => toServerPlaceholder("private-server", serverHost)
export const toPathPlaceholder = (addressPath: string): string => toServerPlaceholder("path", addressPath)
export const NEXUS_PLACEHOLDER = toHostPlaceholder("nexus.acme.example")

/**
 * Returns every file of a snapshot as a model may read it.
 */
export function readTestModelFiles(
	inspectionKind: InspectionKind,
	snapshotFiles: Map<string, string>,
	packageRepository = PRIVATE_REPOSITORY,
): Map<string, string> {
	return redactInspectionModelFiles({
		inspectionKind,
		selectionFiles: snapshotFiles,
		snapshotFiles,
		repository: packageRepository,
	})
}
