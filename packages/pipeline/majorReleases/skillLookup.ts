// tell which packages have a CarlNotes Skill
import { isSamePackage, skillPackageFromKey, skillPackageKey, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { packageSkills } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { FetchStatusError, readBoundedBytes } from "@carlnotes/server/publicFetch"
import { eq } from "drizzle-orm"
import { toGoModulePath } from "../inspections/goModules"
import { readPublicUrl } from "./readPublicUrl"

// the archive of the public repository of the Skills, which has a folder for each Skill
// the request sends no token, because the carlnotes organization can refuse the token that reads public data
export const SKILLS_ARCHIVE_URL = "https://codeload.github.com/carlnotes/skills/tar.gz/HEAD"
const ARCHIVE_TIMEOUT_MS = 60_000

// five Skills have about 400 KB
const MAX_ARCHIVE_BYTES = 100_000_000

/**
 * Returns a function that checks whether a package has a public Skill Topic. A package that never had a Skill Topic has
 * a Skill if the public repository has its folder. Throws an error if GitHub doesn't return the repository.
 */
export async function createSkillLookup(signal?: AbortSignal): Promise<(packageKey: string) => boolean> {
	const [skillRows, skillFolderNames] = await Promise.all([
		db
			.select({ packageKey: packageSkills.name, visibility: topics.visibility })
			.from(packageSkills)
			.leftJoin(topics, eq(packageSkills.topicId, topics.id)),
		readSkillFolderNames(signal),
	])

	// a deleted Skill can still have its folder, so a folder counts only for a package without a row
	return (packageKey) => {
		const skillRowsOfPackage = skillRows.filter((skillRow) => isSamePackage(skillRow.packageKey, packageKey))
		return skillRowsOfPackage.length > 0
			? skillRowsOfPackage.some(({ visibility }) => visibility === "public")
			: listSkillFolderNames(packageKey).some((folderName) => skillFolderNames.has(folderName))
	}
}

// the names of the folders with a Skill
async function readSkillFolderNames(signal?: AbortSignal): Promise<Set<string>> {
	const archiveBytes = await readPublicUrl({
		url: SKILLS_ARCHIVE_URL,
		timeLimitMs: ARCHIVE_TIMEOUT_MS,
		readResponse: readArchiveBytes,
		signal,
	})

	// the repository always has Skills, so an archive without a Skill is an error
	const skillFiles = await new Bun.Archive(archiveBytes).files("*/skills/*/SKILL.md")
	if (skillFiles.size === 0) {
		throw new Error("The archive of carlnotes/skills has no Skill")
	}
	return new Set([...skillFiles.keys()].map((skillPath) => skillPath.split("/").at(-2) ?? ""))
}

async function readArchiveBytes(archiveResponse: Response): Promise<Uint8Array<ArrayBuffer>> {
	if (!archiveResponse.ok) {
		await archiveResponse.body?.cancel()
		throw new FetchStatusError(SKILLS_ARCHIVE_URL, archiveResponse.status)
	}
	return readBoundedBytes({ response: archiveResponse, label: SKILLS_ARCHIVE_URL, maxBytes: MAX_ARCHIVE_BYTES })
}

// the names of the folders that a package's Skill can have. each major version of a Go module has its own folder name
function listSkillFolderNames(packageKey: string): string[] {
	const { registry: packageRegistry, name: packageName } = skillPackageFromKey(packageKey)
	const [, majorNumber] = (packageRegistry === "go" && packageName.match(/[/.]v(\d+)$/)) || []
	if (!majorNumber) {
		return [toSkillSlug(packageKey)]
	}

	// a Skill can follow an earlier major version of the module
	const majorNumbers = Array.from({ length: Number(majorNumber) }, (_, i) => i + 1)
	return majorNumbers.map((earlierMajorNumber) =>
		toSkillSlug(skillPackageKey({ registry: "go", name: toGoModulePath(packageName, `v${earlierMajorNumber}.0.0`) })),
	)
}
