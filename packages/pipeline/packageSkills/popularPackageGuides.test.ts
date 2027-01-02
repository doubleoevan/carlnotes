// finds the guides of widely used packages in stubbed repositories with the layout of the real repositories
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { type SkillEvidence, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as githubRepositoryReader from "../inspections/githubRepositoryReader"
import { collectSkillEvidence } from "./collectSkillEvidence"
import {
	createStubRepositoryReader,
	GUIDE_COMMIT_SHA,
	type GuideRepository,
	toNpmVersions,
} from "./guideRepositoryTestFixtures"
import * as skillPackageReleases from "./skillPackageReleases"

// a package as its registry records it, with its GitHub repository and the pages of its maker
type GuidePackage = {
	packageKey: string
	packageVersions: string[]
	registeredRepository: string | { url: string; directory?: string }
	homepage?: string
	guideRepository: GuideRepository
	// the html of each page by its address
	makerPageHtmlByUrl?: Record<string, string>
}

// the repositories, each with the pages that explain the changes of its packages
const TEMPORAL_REPOSITORY: GuideRepository = {
	githubOwner: "temporalio",
	githubName: "sdk-typescript",
	repositoryReleases: [
		{ tagName: "v1.28.0", body: "### Breaking Changes\n\n- `@temporalio/worker` no longer exports `isFlushable`." },
		{ tagName: "v1.27.0", body: "### Breaking Changes\n\n- `@temporalio/client` no longer exports `oldClient`." },
	],
	fileTextByPath: {
		"CHANGELOG.md": "## [1.28.0]\n\n- `@temporalio/worker` no longer exports `isFlushable`.",
		"packages/worker/package.json": '{ "name": "@temporalio/worker", "version": "1.28.0" }',
	},
}
const REACT_GUIDE_URL = "https://react.dev/blog/2024/04/25/react-19-upgrade-guide"
const REACT_REPOSITORY: GuideRepository = {
	githubOwner: "react",
	githubName: "react",
	repositoryReleases: [
		{ tagName: "v19.3.0", body: "- Removed `unstable_old` from `react`." },
		{ tagName: "eslint-plugin-react-hooks@7.0.0", body: "- Removed the rule `old-rule`." },
		{ tagName: "v19.0.0", body: `Read the [upgrade guide](${REACT_GUIDE_URL}). Removed \`propTypes\`.` },
	],
	fileTextByPath: {
		"packages/react/package.json": '{ "name": "react", "version": "19.3.0" }',
		"packages/react-dom/package.json": '{ "name": "react-dom", "version": "19.3.0" }',
		"packages/eslint-plugin-react-hooks/package.json": '{ "name": "eslint-plugin-react-hooks", "version": "7.0.0" }',
	},
}
const REACT_PAGE_HTML_BY_URL = {
	[REACT_GUIDE_URL]: "<main><h1>React 19 Upgrade Guide</h1><h2>Removed</h2><p>A function has no propTypes.</p></main>",
}

// Next.js has one guide for each major version, and its other packages share its tags
const NEXT_GUIDE_PATH = "docs/01-app/02-guides/upgrading/version-16.mdx"
const NEXT_REPOSITORY: GuideRepository = {
	githubOwner: "vercel",
	githubName: "next.js",
	repositoryReleases: [{ tagName: "v16.5.3", body: "### Core Changes\n\n- Add a faster cache." }],
	fileTextByPath: {
		[NEXT_GUIDE_PATH]: "## Async request APIs\n\n`cookies()` is no longer synchronous.",
		"docs/01-app/02-guides/upgrading/version-15.mdx": "## Caching\n\n`fetch` is no longer cached.",
		"docs/01-app/02-guides/caching.mdx": "## Caching\n\nA cache keeps the pages.",
		"packages/next-mdx/package.json": '{ "name": "@next/mdx", "version": "16.5.3" }',
	},
}
const REACT_NATIVE_REPOSITORY: GuideRepository = {
	githubOwner: "react",
	githubName: "react-native",
	repositoryReleases: [
		{ tagName: "v0.89.0", body: "### Breaking\n\n#### Android specific\n\n- **Views**: `OldView` takes no color." },
	],
	fileTextByPath: { "packages/react-native/package.json": '{ "name": "react-native", "version": "0.89.0" }' },
}

// the page of TypeScript's major release has only the address of an announcement
const TYPESCRIPT_GUIDE_URL = "https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/"
const TYPESCRIPT_REPOSITORY: GuideRepository = {
	githubOwner: "microsoft",
	githubName: "TypeScript",
	repositoryReleases: [
		{ tagName: "v7.1.2", body: "Downloads are on npm." },
		{ tagName: "v7.0.2", body: TYPESCRIPT_GUIDE_URL },
	],
}
const TYPESCRIPT_PAGE_HTML_BY_URL = {
	[TYPESCRIPT_GUIDE_URL]:
		"<main><h1>Announcing TypeScript 7.0</h1><h2>New behaviors</h2><p>The option baseUrl is no longer supported.</p></main>",
}
const GIN_REPOSITORY: GuideRepository = {
	githubOwner: "gin-gonic",
	githubName: "gin",
	fileTextByPath: {
		"CHANGELOG.md": "# Gin ChangeLog\n\n## Gin v1.13.0\n\n### Upgrade notes\n\n- `Any` now takes the method QUERY.",
	},
}

// three Go modules. go-redis has no changelog, and its release notes name the changes after a long list of other lines
const REDIS_REPOSITORY: GuideRepository = {
	githubOwner: "redis",
	githubName: "go-redis",
	repositoryReleases: [
		{
			tagName: "v9.24.0",
			body: [
				"## New Features",
				...Array.from(
					{ length: 400 },
					(_, commandNumber) => `- Added the command number ${commandNumber} of the server`,
				),
				"## Behavior changes",
				"- `ReadTimeout` covers the whole command.",
			].join("\n"),
		},
		{ tagName: "v9.23.0", body: "## New Features\n- Added a faster pool." },
	],
}

// the changelog ends before the newest release
const PROMETHEUS_REPOSITORY: GuideRepository = {
	githubOwner: "prometheus",
	githubName: "client_golang",
	repositoryReleases: [
		{ tagName: "v1.25.0", body: "- [CHANGE] api: Removed `OldStats` from `api/prometheus/v1`." },
		{ tagName: "v1.24.1", body: "- [CHANGE] prometheus: Renamed `OldGauge`." },
	],
	fileTextByPath: { "CHANGELOG.md": "## 1.24.1 / 2026-09-01\n\n- [CHANGE] prometheus: Renamed `OldGauge`." },
}

// the changelog explains every release, and one of its changes stands under the fixes
const KAFKA_REPOSITORY: GuideRepository = {
	githubOwner: "confluentinc",
	githubName: "confluent-kafka-go",
	repositoryReleases: [
		{ tagName: "v2.16.0", body: "- Removed `OldConfig`." },
		{ tagName: "v2.15.0", body: "### Fixes\n\n- `ErrTimedOut` now counts as a timeout." },
	],
	fileTextByPath: {
		"CHANGELOG.md":
			"## v2.16.0\n\n- Removed `OldConfig`.\n\n## v2.15.0\n\n### Fixes\n\n- `ErrTimedOut` now counts as a timeout.",
	},
}

// each package with the sections of its guide: the release, the address of the page and the text below the heading
const GUIDE_PACKAGES: (GuidePackage & { expectedSections: [version: string, url: string, text: string][] })[] = [
	{
		packageKey: "@temporalio/worker",
		packageVersions: ["1.27.0", "1.28.0"],
		registeredRepository: { url: "git+https://github.com/temporalio/sdk-typescript.git", directory: "packages/worker" },
		homepage: "https://github.com/temporalio/sdk-typescript/tree/main/packages/worker",
		guideRepository: TEMPORAL_REPOSITORY,
		// the page of 1.27.0 names only another package
		expectedSections: [
			[
				"1.28.0",
				"https://github.com/temporalio/sdk-typescript/releases/tag/v1.28.0",
				"### Breaking Changes\n- `@temporalio/worker` no longer exports `isFlushable`.",
			],
		],
	},
	{
		packageKey: "react",
		packageVersions: ["18.3.1", "19.0.0", "19.3.0"],
		registeredRepository: { url: "git+https://github.com/react/react.git", directory: "packages/react" },
		homepage: "https://react.dev/",
		guideRepository: REACT_REPOSITORY,
		makerPageHtmlByUrl: REACT_PAGE_HTML_BY_URL,
		expectedSections: [
			["19.0.0", REACT_GUIDE_URL, "## Removed\nA function has no propTypes."],
			["19.3.0", "https://github.com/react/react/releases/tag/v19.3.0", "- Removed `unstable_old` from `react`."],
		],
	},
	{
		packageKey: "next",
		packageVersions: ["15.5.0", "16.0.0", "16.5.3"],
		registeredRepository: { url: "vercel/next.js" },
		homepage: "https://nextjs.org",
		guideRepository: NEXT_REPOSITORY,
		expectedSections: [
			[
				"16.0.0",
				`https://github.com/vercel/next.js/blob/${GUIDE_COMMIT_SHA}/${NEXT_GUIDE_PATH}`,
				"## Async request APIs\n`cookies()` is no longer synchronous.",
			],
		],
	},
	{
		packageKey: "react-native",
		packageVersions: ["0.88.0", "0.89.0"],
		registeredRepository: { url: "git+https://github.com/react/react-native.git", directory: "packages/react-native" },
		homepage: "https://reactnative.dev/",
		guideRepository: REACT_NATIVE_REPOSITORY,
		expectedSections: [
			[
				"0.89.0",
				"https://github.com/react/react-native/releases/tag/v0.89.0",
				"### Breaking\n#### Android specific\n- **Views**: `OldView` takes no color.",
			],
		],
	},
	{
		packageKey: "typescript",
		packageVersions: ["6.0.2", "7.0.2", "7.1.2"],
		registeredRepository: { url: "git+https://github.com/microsoft/TypeScript.git" },
		homepage: "https://www.typescriptlang.org/",
		guideRepository: TYPESCRIPT_REPOSITORY,
		makerPageHtmlByUrl: TYPESCRIPT_PAGE_HTML_BY_URL,
		expectedSections: [
			[
				"7.0.2",
				TYPESCRIPT_GUIDE_URL,
				"# Announcing TypeScript 7.0\n## New behaviors\nThe option baseUrl is no longer supported.",
			],
		],
	},
	{
		packageKey: "go:github.com/gin-gonic/gin",
		packageVersions: ["v1.12.0", "v1.13.0"],
		registeredRepository: "https://github.com/gin-gonic/gin",
		guideRepository: GIN_REPOSITORY,
		expectedSections: [
			[
				"v1.13.0",
				`https://github.com/gin-gonic/gin/blob/${GUIDE_COMMIT_SHA}/CHANGELOG.md`,
				"### Upgrade notes\n- `Any` now takes the method QUERY.",
			],
		],
	},
	{
		packageKey: "go:github.com/redis/go-redis/v9",
		packageVersions: ["v9.23.0", "v9.24.0"],
		registeredRepository: "https://github.com/redis/go-redis",
		guideRepository: REDIS_REPOSITORY,
		expectedSections: [
			[
				"v9.24.0",
				"https://github.com/redis/go-redis/releases/tag/v9.24.0",
				"## Behavior changes\n- `ReadTimeout` covers the whole command.",
			],
		],
	},
	{
		packageKey: "go:github.com/prometheus/client_golang",
		packageVersions: ["v1.24.0", "v1.24.1", "v1.25.0"],
		registeredRepository: "https://github.com/prometheus/client_golang",
		guideRepository: PROMETHEUS_REPOSITORY,
		expectedSections: [
			[
				"v1.24.1",
				`https://github.com/prometheus/client_golang/blob/${GUIDE_COMMIT_SHA}/CHANGELOG.md`,
				"- [CHANGE] prometheus: Renamed `OldGauge`.",
			],
			[
				"v1.25.0",
				"https://github.com/prometheus/client_golang/releases/tag/v1.25.0",
				"- [CHANGE] api: Removed `OldStats` from `api/prometheus/v1`.",
			],
		],
	},
	{
		packageKey: "go:github.com/confluentinc/confluent-kafka-go/v2",
		packageVersions: ["v2.14.0", "v2.15.0", "v2.16.0"],
		registeredRepository: "https://github.com/confluentinc/confluent-kafka-go",
		guideRepository: KAFKA_REPOSITORY,
		expectedSections: [
			[
				"v2.16.0",
				`https://github.com/confluentinc/confluent-kafka-go/blob/${GUIDE_COMMIT_SHA}/CHANGELOG.md`,
				"- Removed `OldConfig`.",
			],
			[
				"v2.15.0",
				`https://github.com/confluentinc/confluent-kafka-go/blob/${GUIDE_COMMIT_SHA}/CHANGELOG.md`,
				"### Fixes\n- `ErrTimedOut` now counts as a timeout.",
			],
		],
	},
]

// other packages in the same repositories. they share the tags or the folder of the guides
const SAME_REPOSITORY_PACKAGES: GuidePackage[] = [
	{
		packageKey: "@temporalio/testing",
		packageVersions: ["1.28.0"],
		registeredRepository: {
			url: "git+https://github.com/temporalio/sdk-typescript.git",
			directory: "packages/testing",
		},
		guideRepository: TEMPORAL_REPOSITORY,
	},
	{
		packageKey: "react-dom",
		packageVersions: ["19.0.0", "19.3.0"],
		registeredRepository: { url: "git+https://github.com/react/react.git", directory: "packages/react-dom" },
		homepage: "https://react.dev/",
		guideRepository: REACT_REPOSITORY,
		makerPageHtmlByUrl: REACT_PAGE_HTML_BY_URL,
	},
	{
		packageKey: "@next/mdx",
		packageVersions: ["16.0.0", "16.5.3"],
		registeredRepository: { url: "vercel/next.js", directory: "packages/next-mdx" },
		guideRepository: NEXT_REPOSITORY,
	},
]

// the discovery reads nothing without a GitHub token
const restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
beforeEach(() => {
	Bun.env.GITHUB_PUBLIC_TOKEN = "test-token"
})
afterEach(() => {
	restoreEnvSettings()
	mock.restore()
})

// collect the guide of a package from its stubbed registry, repository and pages
async function collectGuideSections(guidePackage: GuidePackage): Promise<SkillEvidence[]> {
	const {
		packageKey,
		packageVersions,
		registeredRepository,
		homepage,
		guideRepository,
		makerPageHtmlByUrl = {},
	} = guidePackage
	const { registry, name } = skillPackageFromKey(packageKey)

	// the readers of every other registry have read the release pages of the package already
	const repositoryUrl = `https://github.com/${guideRepository.githubOwner}/${guideRepository.githubName}`
	const releaseNotes = (guideRepository.repositoryReleases ?? []).map(({ tagName, body }) => ({
		version: tagName,
		publishedAt: "2026-12-01T00:00:00Z",
		text: body,
		url: `${repositoryUrl}/releases/tag/${tagName}`,
	}))
	spyOn(skillPackageReleases, "readSkillPackage").mockResolvedValue({
		...(registry === "npm" ? {} : { registry, releaseNotes }),
		name,
		homepage,
		repository: registeredRepository,
		"dist-tags": { latest: packageVersions.at(-1)! },
		versions: toNpmVersions(name, packageVersions),
	})
	spyOn(skillPackageReleases, "downloadedPackageVersions").mockResolvedValue([])

	// every address but the maker's pages is missing
	const repositoryReader = createStubRepositoryReader(guideRepository)
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockReturnValue(repositoryReader)
	spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const pageHtml = makerPageHtmlByUrl[String(url)]
		return new Response(pageHtml ?? "", { status: pageHtml ? 200 : 404, headers: { "content-type": "text/html" } })
	})
	const { guideSections, evidenceGaps } = await collectSkillEvidence({
		kind: "guide",
		packageName: packageKey,
		topicSourceUrls: [],
		isGitHubRequired: true,
	})
	expect(evidenceGaps).toEqual([])
	return guideSections
}

test.each(GUIDE_PACKAGES)("the guide of $packageKey is found", async ({ expectedSections, ...guidePackage }) => {
	const guideSections = await collectGuideSections(guidePackage)
	expect(guideSections.map(({ version, url, text }) => [version, url, text])).toEqual(
		expectedSections.map(([sectionVersion, url, sectionText]) => [
			sectionVersion,
			url,
			`## v${sectionVersion.replace(/^v/, "")}\n${sectionText}`,
		]),
	)
})

test.each(SAME_REPOSITORY_PACKAGES)(
	"$packageKey does not get the guide of another package in its repository",
	async (guidePackage) => {
		expect(await collectGuideSections(guidePackage)).toEqual([])
	},
)
