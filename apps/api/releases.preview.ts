// store a release-notes/<tag>.local.md body in the releases table with its screenshots inlined, so /releases reads
// as it will before the release exists on GitHub. a later publish of the tag replaces the row

import { readFile } from "node:fs/promises"
import { GITHUB_REPOSITORY, GITHUB_REPOSITORY_URL } from "@carlnotes/contracts/site"
import { connectionPool } from "@carlnotes/db"
import { saveRelease } from "./releases"

// older release bodies still name the repository's previous owner
const RAW_IMAGE_PREFIXES = [
	`https://raw.githubusercontent.com/${GITHUB_REPOSITORY}/main/`,
	"https://raw.githubusercontent.com/doubleoevan/carlnotes/main/",
]
const RAW_IMAGE_PATTERN = new RegExp(`(?:${RAW_IMAGE_PREFIXES.map(RegExp.escape).join("|")})([^\\s)]+\\.png)`, "g")

/**
 * Inlines repository images in a release preview before the files reach GitHub.
 */
export async function toPreviewBody(releaseBody: string): Promise<string> {
	// read each image once, even when both addresses name it
	const imageUrls = new Map<string, string>()
	for (const [, imagePath] of releaseBody.matchAll(RAW_IMAGE_PATTERN)) {
		if (!imagePath || imageUrls.has(imagePath)) {
			continue
		}
		const imageBytes = await readFile(imagePath)
		imageUrls.set(imagePath, `data:image/png;base64,${imageBytes.toString("base64")}`)
	}

	// replace only the matched image urls in the local preview
	return releaseBody.replace(RAW_IMAGE_PATTERN, (url, imagePath: string) => imageUrls.get(imagePath) ?? url)
}

// store the preview row under the tag and say where to read it
if (import.meta.main) {
	// the tag and the title come from the command line, the same two the gh release command takes
	const [tag, name] = Bun.argv.slice(2)
	if (!tag || !name) {
		console.error('usage: bun run releases:preview <tag> "<title>"')
		process.exit(1)
	}
	try {
		// read the local release notes and save the preview release
		const releaseBody = await readFile(`release-notes/${tag}.local.md`, "utf8")
		await saveRelease({
			tag,
			name,
			body: await toPreviewBody(releaseBody),
			releasedAt: new Date(),
			htmlUrl: `${GITHUB_REPOSITORY_URL}/releases/tag/${tag}`,
			isPrerelease: false,
		})
		console.log(
			`preview stored. read it at http://localhost:3000/releases/${tag} and on http://localhost:3000/releases`,
		)
	} finally {
		await connectionPool.end()
	}
}
