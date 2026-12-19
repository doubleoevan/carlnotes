// a stub of the Go module proxy and GitHub that returns the modules that a test names and refuses every other request
import { spyOn } from "bun:test"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"

// a release that a test describes. the release's go.mod has the module line and Go 1.22 unless the test writes a go.mod
type StubRelease = { publishedAt: string; goModText?: string }

export type StubGoModule = {
	releases: Record<string, StubRelease>
	repositoryUrl?: string
	// the folder before the version in the module's tags
	tagFolder?: string
}

type StubRepository = { isPublic?: boolean; releases?: { tagName: string; publishedAt: string; body: string }[] }

type StubGoModuleProxy = {
	modules?: Record<string, StubGoModule>
	repositories?: Record<string, StubRepository>
	// the status of a request that fails, by the request's url and how many times that url was requested
	toFailureStatus?: (url: string, requestCount: number) => number | undefined
}

/**
 * Starts the stub. Returns the urls that the code requested and a function that restores the real fetch.
 */
export function stubGoModuleProxy({ modules = {}, repositories = {}, toFailureStatus }: StubGoModuleProxy): {
	requestedUrls: string[]
	restoreFetch: () => void
} {
	// the GitHub reader sends nothing without a token
	const restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
	Bun.env.GITHUB_PUBLIC_TOKEN = "stub-token"

	// record every request before its response
	const requestedUrls: string[] = []
	const fetchSpy = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const requestUrl = new URL(url)
		requestedUrls.push(requestUrl.href)

		// fail the request if the test asks for a failure
		const requestCount = requestedUrls.filter((requestedUrl) => requestedUrl === requestUrl.href).length
		const failureStatus = toFailureStatus?.(requestUrl.href, requestCount)
		if (failureStatus) {
			return new Response("unavailable", { status: failureStatus })
		}

		// each host returns what the test described
		return requestUrl.host === "proxy.golang.org"
			? toProxyResponse(modules, requestUrl.pathname.slice(1))
			: toGitHubResponse(repositories, requestUrl.pathname.slice(1))
	})
	return {
		requestedUrls,
		restoreFetch: () => {
			fetchSpy.mockRestore()
			restoreEnvSettings()
		},
	}
}

/**
 * Runs a read whose retries wait no time between attempts.
 */
export function runWithoutBackoff<Result>(run: () => Promise<Result>): Promise<Result> {
	return inspectionAttempt.run(
		{
			deadline: Date.now() + 60_000,
			rates: {} as never,
			metrics: {},
			random: () => 0,
		},
		run,
	)
}

function toProxyResponse(stubModules: Record<string, StubGoModule>, requestPath: string): Response {
	// the proxy writes a capital letter as an exclamation mark and the small letter
	const unescapedPath = requestPath.replace(/!([a-z])/g, (_, letter: string) => letter.toUpperCase())
	const [, modulePath = "", proxyResource = ""] = unescapedPath.match(/^(.+)\/(@latest|@v\/.+)$/) ?? []
	const stubModule = stubModules[modulePath]
	if (!stubModule) {
		return new Response("not found", { status: 404 })
	}

	// a commit without a tag is in no list
	const releaseVersions = Object.keys(stubModule.releases)
	if (proxyResource === "@v/list") {
		return new Response(releaseVersions.filter((version) => !/\d{14}-[0-9a-f]{12}/.test(version)).join("\n"))
	}

	// the latest version is the last version that a test describes
	const [, requestedVersion = releaseVersions.at(-1) ?? "", fileExtension = "info"] =
		proxyResource.match(/^@v\/(.+)\.(info|mod)$/) ?? []
	const stubRelease = stubModule.releases[requestedVersion]
	if (!stubRelease) {
		return new Response("not found", { status: 404 })
	}
	// return the go.mod file for a mod request
	if (fileExtension === "mod") {
		return new Response(stubRelease.goModText ?? `module ${modulePath}\n\ngo 1.22\n`)
	}

	// the proxy names the origin of every release stored after the proxy began to record origins
	const { repositoryUrl, tagFolder } = stubModule
	const tagName = `${tagFolder ? `${tagFolder}/` : ""}${requestedVersion}`
	const originFields = repositoryUrl ? { Origin: { VCS: "git", URL: repositoryUrl, Ref: `refs/tags/${tagName}` } } : {}
	return Response.json({ Version: requestedVersion, Time: stubRelease.publishedAt, ...originFields })
}

function toGitHubResponse(stubRepositories: Record<string, StubRepository>, requestPath: string): Response {
	const [, repositoryOwner = "", repositoryName = "", repositoryResource = ""] =
		requestPath.match(/^repos\/([^/]+)\/([^/]+)\/?(.*)$/) ?? []
	const stubRepository = stubRepositories[`${repositoryOwner}/${repositoryName}`]
	// the reader's token cannot see a private repository. GitHub reports a private repository as not found
	if (!stubRepository || stubRepository.isPublic === false) {
		return Response.json({ message: "Not Found" }, { status: 404 })
	}
	if (repositoryResource === "") {
		return Response.json({
			id: 1,
			owner: { login: repositoryOwner },
			name: repositoryName,
			default_branch: "main",
			visibility: "public",
			private: false,
			archived: false,
		})
	}

	// a release page and nothing else of the repository
	if (repositoryResource === "releases") {
		const stubReleases = stubRepository.releases ?? []
		return Response.json(
			stubReleases.map(({ tagName, publishedAt, body }) => ({
				tag_name: tagName,
				name: null,
				published_at: publishedAt,
				body,
			})),
		)
	}
	return Response.json({ message: "Not Found" }, { status: 404 })
}

// the hash that a test's go.sum lists for every module version
export const GO_SUM_HASH = "h1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

/**
 * Writes the go.sum lines that confirm each module version, each named as "module version".
 */
export function toGoSum(...confirmedModules: string[]): string {
	return confirmedModules
		.flatMap((confirmedModule) => [`${confirmedModule} ${GO_SUM_HASH}`, `${confirmedModule}/go.mod ${GO_SUM_HASH}`])
		.join("\n")
}
