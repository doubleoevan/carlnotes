// a stub of the requests to GitHub's api. no test with it sends a request or waits
import { type Mock, spyOn } from "bun:test"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"

export type GitHubRequestStub = {
	fetchSpy: Mock<typeof publicFetch.fetchPublicUrl>
	sleepSpy: Mock<typeof Bun.sleep>
	restoreGitHubRequests: () => void
}

/**
 * Starts the stub with the token "stub-token". A test says what the spy returns.
 */
export function stubGitHubRequests(): GitHubRequestStub {
	const restoreEnvSettings = saveEnvSettings(["GITHUB_PUBLIC_TOKEN"])
	Bun.env.GITHUB_PUBLIC_TOKEN = "stub-token"

	// stub the requests and the waits until the test restores them
	const fetchSpy = spyOn(publicFetch, "fetchPublicUrl")
	const sleepSpy = spyOn(Bun, "sleep").mockResolvedValue()
	return {
		fetchSpy,
		sleepSpy,
		restoreGitHubRequests: () => {
			fetchSpy.mockRestore()
			sleepSpy.mockRestore()
			restoreEnvSettings()
		},
	}
}
