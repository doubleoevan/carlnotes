// check which repository, changelog and tag a release of a gem links to
import { expect, test } from "bun:test"
import { findGemRepository } from "./gemReleaseLinks"

test.each([
	[
		"a repository and the page of the release",
		"2.17.0",
		{
			sourceUrl: "https://github.com/lostisland/faraday",
			homepageUrl: "https://lostisland.github.io/faraday",
			changelogUrl: "https://github.com/lostisland/faraday/releases/tag/v2.17.0",
		},
		{ repositoryUrl: "https://github.com/lostisland/faraday", linkedTagName: "v2.17.0" },
	],
	[
		"the folder and the changelog of one gem at a tag",
		"8.1.4.1",
		{
			sourceUrl: "https://github.com/rails/rails/tree/v8.1.4.1/activerecord",
			homepageUrl: "https://rubyonrails.org",
			changelogUrl: "https://github.com/rails/rails/blob/v8.1.4.1/activerecord/CHANGELOG.md",
		},
		{
			repositoryUrl: "https://github.com/rails/rails/tree/v8.1.4.1/activerecord",
			changelog: { path: "activerecord/CHANGELOG.md", commitOrTag: "v8.1.4.1" },
			linkedTagName: "v8.1.4.1",
		},
	],
	[
		"a folder and no changelog",
		"4.1.0",
		{ sourceUrl: "https://github.com/acme/kettle/tree/main/gems/acme-lid" },
		{
			repositoryUrl: "https://github.com/acme/kettle/tree/main/gems/acme-lid",
			changelog: { path: "gems/acme-lid/CHANGELOG.md", commitOrTag: "main" },
		},
	],
	[
		"a tag with a slash in it",
		"1.12.0",
		{
			sourceUrl: "https://github.com/acme/kettle/tree/acme-lid/v1.12.0/lid",
			changelogUrl: "https://github.com/acme/kettle/blob/acme-lid/v1.12.0/lid/HISTORY.md",
		},
		{
			repositoryUrl: "https://github.com/acme/kettle/tree/acme-lid/v1.12.0/lid",
			changelog: { path: "lid/HISTORY.md", commitOrTag: "acme-lid/v1.12.0" },
			linkedTagName: "acme-lid/v1.12.0",
		},
	],
	[
		"a homepage alone, with no encryption and a git ending",
		"1.0.0",
		{ homepageUrl: "http://github.com/acme/kettle.git" },
		{ repositoryUrl: "https://github.com/acme/kettle" },
	],
	[
		"a changelog alone",
		"1.0.0",
		{
			sourceUrl: undefined,
			homepageUrl: "https://kettle.acme.example",
			changelogUrl: "https://github.com/acme/kettle/blob/main/CHANGELOG.md",
		},
		{
			repositoryUrl: "https://github.com/acme/kettle/blob/main/CHANGELOG.md",
			changelog: { path: "CHANGELOG.md", commitOrTag: "main" },
		},
	],
	// a page of another repository can describe another gem
	[
		"the changelog of another repository",
		"1.0.0",
		{
			sourceUrl: "https://github.com/acme/kettle",
			changelogUrl: "https://github.com/acme/teapot/blob/v1.0.0/CHANGELOG.md",
		},
		{ repositoryUrl: "https://github.com/acme/kettle" },
	],
	[
		"the tag of another version",
		"1.1.0",
		{ sourceUrl: "https://github.com/acme/kettle/tree/v1.0.0" },
		{ repositoryUrl: "https://github.com/acme/kettle/tree/v1.0.0" },
	],
	// Tech Stack reads releases on GitHub alone
	[
		"another host",
		"1.0.0",
		{ sourceUrl: "https://gitlab.com/acme/kettle", homepageUrl: "https://kettle.acme.example" },
		{ repositoryUrl: "https://gitlab.com/acme/kettle" },
	],
])("a release that links %s", (_, gemVersion, releaseLinks, gemSource) => {
	expect(findGemRepository(releaseLinks, gemVersion)).toEqual({
		changelog: undefined,
		linkedTagName: undefined,
		...gemSource,
	})
})

test("a release that links no repository has no source", () => {
	expect(findGemRepository({}, "1.0.0")).toBeUndefined()
	expect(findGemRepository({ homepageUrl: "https://kettle.acme.example" }, "1.0.0")).toBeUndefined()
})
