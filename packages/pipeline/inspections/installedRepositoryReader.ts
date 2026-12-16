import { db } from "@carlnotes/db"
import { queueRevokedRepositories } from "@carlnotes/db/inspectionMetadata"
import { githubRepositoryGrants as grants, inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { GitHubAccessRemovedError, mintRepositoryToken } from "@carlnotes/server/githubApp"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"
import { and, eq, isNull } from "drizzle-orm"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { type RepositoryMetadata, RepositoryReadError, type RepositoryReader } from "./repositoryReader"

// Only the active grant for the owner and stable GitHub ID may authorize a read.
async function readGrant(
	ownerId: string,
	grantId: string,
): Promise<{ installationId: number; repositoryId: number; githubUserId: number; generation: number }> {
	const [grant] = await db
		.select({
			installationId: grants.installationId,
			repositoryId: grants.githubRepositoryId,
			githubUserId: grants.githubUserId,
			generation: grants.generation,
		})
		.from(grants)
		.where(and(eq(grants.id, grantId), eq(grants.ownerId, ownerId), isNull(grants.revokedAt)))
	if (!grant?.githubUserId) {
		throw new RepositoryReadError("notFound", "Repository access unavailable")
	}
	return { ...grant, githubUserId: grant.githubUserId }
}

/** Create a reader for one installation. Credentials stay inside the trusted fetch closure. */
export async function createInstalledReader(ownerId: string, grantId: string): Promise<RepositoryReader> {
	const { repositoryId, installationId, githubUserId, generation } = await readGrant(ownerId, grantId)
	let credential: Awaited<ReturnType<typeof mintRepositoryToken>> | undefined
	const reader = createGitHubRepositoryReader({
		isInstalled: true,
		fetchUrl: async (url, init) => {
			// compare the live grant with the reader’s grant
			const current = await readGrant(ownerId, grantId)
			if (
				current.repositoryId !== repositoryId ||
				current.installationId !== installationId ||
				current.generation !== generation
			) {
				// reject a changed grant
				throw new RepositoryReadError("notFound", "Repository access changed")
			}
			// remove any supplied authorization
			const headers = new Headers(init.headers)
			headers.delete("Authorization")
			if (new URL(url).origin === "https://api.github.com") {
				// refresh the repository credential when needed
				if (!credential || credential.expiresAt < Date.now() + 60000) {
					credential = await mintRepositoryToken(installationId, repositoryId, githubUserId).catch(
						async (error: unknown) => {
							if (!(error instanceof GitHubAccessRemovedError)) {
								throw error
							}
							// A failed token refresh cannot revoke a newer OAuth connection.
							await db.transaction(async (tx) => {
								const revoked = await tx
									.update(grants)
									.set({ revokedAt: new Date() })
									.where(
										and(
											eq(grants.id, grantId),
											eq(grants.ownerId, ownerId),
											eq(grants.generation, generation),
											isNull(grants.revokedAt),
										),
									)
									.returning({ id: grants.id })
								await queueRevokedRepositories(
									tx,
									revoked.map((row) => row.id),
								)
							})
							throw new RepositoryReadError("notFound", "Repository access unavailable")
						},
					)
				}
				headers.set("Authorization", `Bearer ${credential.token}`)
			}
			return fetchPublicUrl(url, { ...init, headers, redirect: "manual" })
		},
	})
	return { ...reader, installedRepositoryId: repositoryId }
}

/** An installation alone cannot authorize a public Topic to start reading private code. */
export function checkedRepositoryVisibility(origin: string, current: RepositoryMetadata): RepositoryMetadata {
	if (origin === "public" && current.visibility !== "public") {
		throw new RepositoryReadError("notFound", "Reconnect the private repository")
	}
	return origin === "public" ? current : { ...current, visibility: origin }
}

/** Resolve private reads from the stored grant. Loss of access never falls back to the public token. */
export async function inspectionRepositoryReader(topicId: string): Promise<RepositoryReader> {
	const [row] = await db
		.select({
			ownerId: inspectionRepositories.ownerId,
			grantId: inspectionRepositories.githubGrantId,
			visibility: inspectionRepositories.repositoryVisibility,
			repositoryId: inspectionRepositories.githubRepositoryId,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (row?.grantId) {
		const reader = await createInstalledReader(row.ownerId, row.grantId)
		if (reader.installedRepositoryId !== row.repositoryId) {
			throw new RepositoryReadError("notFound", "Repository grant changed")
		}
		// Keep a private origin on the private path even if the repository is later made public.
		return {
			...reader,
			readRepositoryById: async (id) => {
				if (id !== row.repositoryId) {
					throw new RepositoryReadError("notFound", "Repository grant changed")
				}
				return checkedRepositoryVisibility(row.visibility, await reader.readRepositoryById(id))
			},
		}
	}
	if (row?.visibility !== "public") {
		throw new RepositoryReadError("notFound", "Repository is unavailable")
	}
	return createGitHubRepositoryReader()
}
