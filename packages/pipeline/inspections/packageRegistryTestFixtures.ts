// a stub of one package registry and GitHub that returns what a test describes and lists every request
import { spyOn } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"

export type StubRepository = {
	isPublic?: boolean
	releases?: { tagName: string; publishedAt: string; body: string }[]
	// the text of each file at a tag, by the tag and then by the file's path
	filesByTag?: Record<string, Record<string, string>>
	// the commit of each release tag. a release can name a tag that the repository no longer has
	commitByReleaseTag?: Record<string, string>
}

type StubPackageRegistry = {
	// the registry's host, or each host of a registry that has several
	registryHost: string | string[]
	// what the registry returns for a path below its host
	toRegistryResponse: (requestPath: string) => Response
	repositories?: Record<string, StubRepository>
	// the response of a request that fails, by the request's url and how many times that url was requested
	toFailureResponse?: (url: string, requestCount: number) => Response | undefined
}

export type PackageRegistryStub = {
	// each request's url, and the headers that the code set on it
	requestedUrls: string[]
	requestHeaders: Headers[]
	restoreFetch: () => void
}

/**
 * Starts the stub. Returns the requests that the code sent and a function that restores the real fetch.
 */
export function stubPackageRegistry({
	registryHost,
	toRegistryResponse,
	repositories = {},
	toFailureResponse,
}: StubPackageRegistry): PackageRegistryStub {
	// the GitHub reader sends nothing without a token
	const restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
	Bun.env.GITHUB_PUBLIC_TOKEN = "stub-token"

	// record every request before its response
	const requestedUrls: string[] = []
	const requestHeaders: Headers[] = []
	const fetchSpy = spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url, requestInit) => {
		const requestUrl = new URL(url)
		requestedUrls.push(requestUrl.href)
		requestHeaders.push(new Headers(requestInit?.headers as Record<string, string> | undefined))

		// fail the request if the test asks for a failure
		const requestCount = requestedUrls.filter((requestedUrl) => requestedUrl === requestUrl.href).length
		const failureResponse = toFailureResponse?.(requestUrl.href, requestCount)
		if (failureResponse) {
			return failureResponse
		}

		// each host returns what the test described
		return [registryHost].flat().includes(requestUrl.host)
			? toRegistryResponse(requestUrl.pathname.slice(1))
			: toGitHubResponse(repositories, requestUrl)
	})
	return {
		requestedUrls,
		requestHeaders,
		restoreFetch: () => {
			fetchSpy.mockRestore()
			restoreEnvSettings()
		},
	}
}

function toGitHubResponse(stubRepositories: Record<string, StubRepository>, requestUrl: URL): Response {
	const [, repositoryOwner = "", repositoryName = "", repositoryResource = ""] =
		requestUrl.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/?(.*)$/) ?? []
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

	// a release page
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
	return toRepositoryFileResponse(stubRepository, repositoryResource, requestUrl.searchParams.get("ref"))
}

// the commit of a tag, or a file at a tag or at the tag's commit
function toRepositoryFileResponse(
	{ filesByTag = {}, commitByReleaseTag = {} }: StubRepository,
	repositoryResource: string,
	requestedRef: string | null,
): Response {
	const [resourceKind = "", ...resourceNames] = repositoryResource.split("/").map(decodeURIComponent)
	const resourceName = resourceNames.join("/")
	const [, releaseTag] = resourceName.match(/^refs\/tags\/(.+)$/) ?? []
	if (releaseTag) {
		const releaseCommit = commitByReleaseTag[releaseTag]
		return new Response(releaseCommit ?? "No commit found for SHA", { status: releaseCommit ? 200 : 422 })
	}

	// the commit of a tag that has files
	if (resourceKind === "commits" && filesByTag[resourceName]) {
		return Response.json({ sha: toTagCommitSha(resourceName), commit: { committer: { date: "2026-12-01T00:00:00Z" } } })
	}

	// find the file by either name of the commit
	const tagName = Object.keys(filesByTag).find(
		(listedTagName) => listedTagName === requestedRef || toTagCommitSha(listedTagName) === requestedRef,
	)
	const fileText = resourceKind === "contents" && tagName ? filesByTag[tagName]?.[resourceName] : undefined
	return fileText === undefined ? Response.json({ message: "Not Found" }, { status: 404 }) : new Response(fileText)
}

function toTagCommitSha(tagName: string): string {
	return new Bun.CryptoHasher("sha1").update(tagName).digest("hex")
}
