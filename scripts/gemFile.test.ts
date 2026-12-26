// check which files come out of a gem's archive on RubyGems.org
import { afterEach, expect, test } from "bun:test"
import {
	restoreRubyGems,
	type StubGemRelease,
	stubRubyGems,
	toFileChecksum,
} from "@carlnotes/pipeline/inspections/rubyPackageTestFixtures"
import { readGemFiles } from "./gemFile"
import { stubFetch } from "./nugetDownloadTestFixtures"

afterEach(restoreRubyGems)

const KETTLE_URL = "https://rubygems.org/gems/acme-kettle-1.10.0.gem"
const KETTLE_RELEASES: StubGemRelease[] = [
	{ version: "2.0.0.rc1", publishedAt: "2026-06-01T08:00:00Z" },
	{ version: "1.10.0", publishedAt: "2026-05-01T08:00:00Z", neededGems: "acme-lid:= 1.10.0" },
	{ version: "1.9.0", publishedAt: "2026-05-02T08:00:00Z" },
]

test("reads the Ruby files that an app loads from the newest stable release", async () => {
	stubGem({
		[KETTLE_URL]: await toGemBytes({
			"./lib/kettle.rb": "class Kettle; end",
			"app/models/kettle/cup.rb": "class Kettle::Cup; end",
			"ext/kettle/extconf.rb": "create_makefile",
			"lib/kettle/table.csv": "size",
			"lib/kettle/generated.rb": `SIZES = [${"1, ".repeat(200_000)}]`,
		}),
	})
	expect(await readGemFiles("acme-kettle")).toEqual({
		gemName: "acme-kettle",
		gemVersion: "1.10.0",
		neededGems: [{ gemName: "acme-lid", versionRequirements: ["= 1.10.0"] }],
		requireFolders: ["lib/"],
		rubyFiles: new Map([
			["lib/kettle.rb", "class Kettle; end"],
			["app/models/kettle/cup.rb", "class Kettle::Cup; end"],
		]),
	})
})

test("looks in the folders that the gem names", async () => {
	const kettleFiles = { "ruby/kettle.rb": "class Kettle; end", "lib/kettle.rb": "", "ext/kettle/kettle.rb": "" }
	const descriptionText = "name: acme-kettle\nrequire_paths:\n- ./ruby\n- ext/kettle/\nrequired_ruby_version:\n- none\n"
	stubGem({ [KETTLE_URL]: await toGemBytes(kettleFiles, descriptionText) })
	const { requireFolders, rubyFiles } = (await readGemFiles("acme-kettle")) ?? {}
	expect(requireFolders).toEqual(["ruby/", "ext/kettle/"])
	expect([...(rubyFiles?.keys() ?? [])].toSorted()).toEqual(["ext/kettle/kettle.rb", "ruby/kettle.rb"])
})

test("looks in the root of a gem that names it", async () => {
	const descriptionText = 'name: acme-kettle\nrequire_paths:\n- "."\n'
	stubGem({ [KETTLE_URL]: await toGemBytes({ "kettle.rb": "class Kettle; end", "README.md": "" }, descriptionText) })
	const { requireFolders, rubyFiles } = (await readGemFiles("acme-kettle")) ?? {}
	expect(requireFolders).toEqual([""])
	expect([...(rubyFiles?.keys() ?? [])]).toEqual(["kettle.rb"])
})

test("a release that is built for each platform has the platform in the name of its file", async () => {
	stubGem({
		"https://rubygems.org/gems/acme-kettle-3.0.0-java.gem": await toGemBytes({ "lib/kettle.rb": "class Kettle; end" }),
	})
	const releaseList = `---\n3.0.0-java |checksum:${toFileChecksum("acme-kettle", "3.0.0")},ruby:>= 3.0\n`
	stubRubyGems({ toFailureResponse: () => new Response(releaseList) })
	expect((await readGemFiles("acme-kettle"))?.rubyFiles.size).toBe(1)
})

test("tries a failed download again and names a file that is no gem", async () => {
	stubRubyGems({ releasesByGemName: { "acme-kettle": KETTLE_RELEASES } })
	const emptyArchive = await new Bun.Archive({ "README.md": "no gem" }).bytes()
	const gemResponses = [new Response("busy", { status: 503 }), new Response(emptyArchive)]
	stubFetch(() => gemResponses.shift() ?? new Response(null, { status: 404 }))
	await expect(readGemFiles("acme-kettle")).rejects.toThrow("acme-kettle 1.10.0 is no gem")
	expect(gemResponses).toEqual([])
})

test("a gem whose releases were all taken back has no files", async () => {
	stubRubyGems({ releasesByGemName: { "acme-kettle": [] } })
	expect(await readGemFiles("acme-kettle")).toBeUndefined()
})

function stubGem(gemBytesByUrl: Record<string, Uint8Array<ArrayBuffer>>): void {
	stubRubyGems({ releasesByGemName: { "acme-kettle": KETTLE_RELEASES } })
	stubFetch((requestUrl) => new Response(gemBytesByUrl[requestUrl], { status: gemBytesByUrl[requestUrl] ? 200 : 404 }))
}

async function toGemBytes(
	gemFiles: Record<string, string>,
	descriptionText = "name: acme-kettle\nrequire_paths:\n- lib\n",
): Promise<Uint8Array<ArrayBuffer>> {
	const releaseArchive = new Bun.Archive({
		"metadata.gz": Bun.gzipSync(descriptionText),
		"data.tar.gz": await new Bun.Archive(gemFiles, { compress: "gzip" }).bytes(),
	})
	return releaseArchive.bytes()
}
