// a package's folder in the public repository: its files at a commit, and their difference from the generated ones
import { github, type SkillAccess } from "@carlnotes/server/skillGithub"
import { z } from "zod"

const tree = z.object({
	truncated: z.literal(false),
	tree: z.array(
		z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: z.string().regex(/^[a-f0-9]{40}$/) }),
	),
})
export type SkillFolderFiles = Record<string, string>
export type GitTree = Record<string, string>

/** Compare exact Git blob identifiers without interpreting repository content. */
export function diffSkillFolder(current: GitTree, files: SkillFolderFiles, slug: string) {
	const paths = new Set([...Object.keys(current), ...Object.keys(files)])
	return [...paths].sort().flatMap((path) => {
		const relative = path.slice(`skills/${slug}/`.length)
		// Restrict additions and deletions to canonical package paths.
		if (
			!path.startsWith(`skills/${slug}/`) ||
			!/^(?:SKILL\.md|coverage\.json|references\/changes-[1-7]\.md|(?:checks|entries)\/[a-z0-9-]{1,64}\.json)$/.test(
				relative,
			)
		) {
			throw Error("Foreign path")
		}
		// Skip byte-identical blobs.
		const content = files[path]
		if (
			content !== undefined &&
			current[path] ===
				new Bun.CryptoHasher("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex")
		) {
			return []
		}
		// Represent a removal with a null blob SHA.
		return [{ path, mode: "100644", type: "blob", ...(content === undefined ? { sha: null } : { content }) }]
	})
}

/**
 * Reads the Git identifier of each file in a package's folder at a commit. Throws an error if the folder holds anything
 * but regular files at its known paths.
 */
export async function skillFolderAt(access: SkillAccess, head: string, slug: string): Promise<GitTree> {
	const listing = tree.parse(await github(access, `/git/trees/${head}?recursive=1`))
	const result: GitTree = {}
	for (const item of listing.tree) {
		// Reject symlinks in each ancestor of the package folder.
		if (item.path === "skills" || item.path === `skills/${slug}`) {
			if (!isDirectory(item)) {
				throw Error("Bad parent")
			}
			continue
		}
		// Leave every unrelated package alone.
		if (!item.path.startsWith(`skills/${slug}/`)) {
			continue
		}
		if (
			item.type === "tree" &&
			item.mode === "040000" &&
			["entries", "checks", "references"].includes(item.path.slice(`skills/${slug}/`.length))
		) {
			// Skip the allowed subdirectories.
			continue
		}
		if (item.type !== "blob" || item.mode !== "100644" || item.path in result) {
			throw Error("Unexpected folder")
		}
		// Remember only regular files.
		result[item.path] = item.sha
	}
	return result
}

function isDirectory(item: { mode: string; type: string }): boolean {
	return item.type === "tree" && item.mode === "040000"
}
