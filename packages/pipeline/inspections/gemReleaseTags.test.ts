// check which release tags of a repository count for one gem
import { expect, test } from "bun:test"
import { readGemReleaseTags } from "./gemReleaseTags"
import type { RepositoryReader } from "./repositoryReader"

type ReadTagsOptions = {
	gemName?: string
	repositoryName?: string
	tagNames: string[]
	linkedTagName?: string
	// the files at the root of the repository, or an error of GitHub
	rootFiles?: string[]
	readError?: Error
}

// read what each tag of acme's repository names, and list the files that were asked for
async function readTags({
	gemName = "acme-kettle",
	repositoryName = "samovar",
	tagNames,
	linkedTagName,
	rootFiles = [],
	readError,
}: ReadTagsOptions): Promise<{
	versionByTag: Record<string, string>
	requestedFiles: string[]
	hasPlainTags: boolean
	hasFailedRead: boolean
}> {
	// read the files of the repository's root from memory
	const requestedFiles: string[] = []
	const readFileAtTag = async (_: unknown, tagName: string, filePath: string): Promise<string | undefined> => {
		requestedFiles.push(`${tagName}:${filePath}`)
		if (readError) {
			throw readError
		}
		return rootFiles.includes(filePath) ? "Gem::Specification.new" : undefined
	}

	// find the version of each tag
	const { toTagVersion, hasPlainTags, hasFailedRead } = await readGemReleaseTags({
		reader: { readFileAtTag } as Partial<RepositoryReader> as RepositoryReader,
		repository: { githubOwner: "acme", githubName: repositoryName },
		gemName,
		listedVersions: ["1.0.0", "1.1", "2.0.0", "3.0.0.beta1"],
		linkedTagName,
	})
	const taggedVersions = tagNames.flatMap((tagName): [string, string][] => {
		const tagVersion = toTagVersion(tagName)
		return tagVersion ? [[tagName, tagVersion]] : []
	})
	return { versionByTag: Object.fromEntries(taggedVersions), requestedFiles, hasPlainTags, hasFailedRead }
}

test("a tag with the gem's own name counts, and one of another gem does not", async () => {
	const { versionByTag, hasPlainTags } = await readTags({
		tagNames: [
			"acme-kettle/v1.0.0",
			"acme-kettle-v2.0.0",
			"acme-kettle@3.0.0.beta1",
			"acme-kettle-lid-v1.0.0",
			"kettle-v1.0.0",
			"v2.0.0",
		],
	})
	expect(versionByTag).toEqual({
		"acme-kettle/v1.0.0": "1.0.0",
		"acme-kettle-v2.0.0": "2.0.0",
		"acme-kettle@3.0.0.beta1": "3.0.0.beta1",
	})
	expect(hasPlainTags).toBe(false)
})

test("a tag that names a version alone counts if the repository's name, a linked tag or a gemspec at the root is the gem's", async () => {
	// the version of a tag can have other zeros at its end than the listed one. RubyGems.org lists no 4.0.0
	const tagNames = ["v1.0", "1.1.0", "v2.0.0", "v4.0.0", "nightly"]
	const plainVersions = { "v1.0": "1.0.0", "1.1.0": "1.1", "v2.0.0": "2.0.0" }
	const sameNameRead = await readTags({ repositoryName: "acme_kettle", tagNames })
	expect(sameNameRead).toMatchObject({ versionByTag: plainVersions, requestedFiles: [], hasPlainTags: true })
	const ownerNameRead = await readTags({ repositoryName: "Kettle", tagNames })
	expect(ownerNameRead).toMatchObject({ versionByTag: plainVersions, requestedFiles: [] })

	// the latest release links its own tag, or the gem's gemspec stands at the root
	const linkedTagRead = await readTags({ linkedTagName: "v2.0.0", tagNames })
	expect(linkedTagRead).toMatchObject({ versionByTag: plainVersions, requestedFiles: [] })
	const rootGemspecRead = await readTags({ rootFiles: ["acme-kettle.gemspec"], tagNames })
	expect(rootGemspecRead).toMatchObject({ versionByTag: plainVersions, requestedFiles: ["HEAD:acme-kettle.gemspec"] })
})

test("a plain tag counts for nothing with no proof, and a failed read of the root leaves a gap", async () => {
	const tagNames = ["v2.0.0"]
	const otherGemRead = await readTags({ rootFiles: ["samovar.gemspec"], linkedTagName: "acme-lid-v2.0.0", tagNames })
	expect(otherGemRead).toMatchObject({ versionByTag: {}, hasPlainTags: false, hasFailedRead: false })
	const failedRead = await readTags({ readError: new Error("GitHub returned 503"), tagNames })
	expect(failedRead).toMatchObject({ versionByTag: {}, hasPlainTags: false, hasFailedRead: true })
})
