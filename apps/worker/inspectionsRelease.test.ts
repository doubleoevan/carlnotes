// the inspections-release job: an equal hash skips, a changed or unread hash deploys and waits for the new commit,
// and a failed deployment or a wait past ten minutes throws
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { type ReleaseInspectionServiceOptions, releaseInspectionService } from "./inspectionsRelease"

// put the console spies back after each test
afterEach(() => {
	mock.restore()
})

// what the running replicas serve, the status Northflank reports, and each request the job sends
type NorthflankStub = {
	runningVersions: (object | Error)[]
	deploymentStatuses: string[]
	deployStatus?: number
}

// a stubbed fetch that serves the replicas' hash and Northflank's answers in order, and records each request, with
// a clock that each sleep moves forward
function toReleaseOptions({ runningVersions, deploymentStatuses, deployStatus = 200 }: NorthflankStub): {
	releaseOptions: ReleaseInspectionServiceOptions
	sentRequests: { url: string; method: string; body?: unknown }[]
} {
	spyOn(console, "info").mockImplementation(() => {})
	spyOn(console, "warn").mockImplementation(() => {})
	const sentRequests: { url: string; method: string; body?: unknown }[] = []
	let clockMs = 0

	// the answer for each request by its url, after recording the request
	const sendRequest = async (url: string, requestInit: RequestInit): Promise<Response> => {
		const method = requestInit.method ?? "GET"
		sentRequests.push({ url, method, ...(requestInit.body && { body: JSON.parse(String(requestInit.body)) }) })

		// the replicas' hash, the last one repeated once the list runs out
		if (url.endsWith("/inspection-worker-hash")) {
			const runningVersion = runningVersions.length > 1 ? runningVersions.shift() : runningVersions[0]
			if (runningVersion instanceof Error) {
				throw runningVersion
			}
			return Response.json(runningVersion)
		}

		// the deploy, then the deployment's status, the last one repeated
		if (method === "POST") {
			return new Response("{}", { status: deployStatus })
		}
		const deploymentStatus = deploymentStatuses.length > 1 ? deploymentStatuses.shift() : deploymentStatuses[0]
		return Response.json({ data: { status: { deployment: { status: deploymentStatus } } } })
	}

	// the options, with a sleep that moves the clock
	return {
		releaseOptions: {
			commit: "new-commit",
			buildHash: "new-hash",
			apiToken: "test-token",
			sendRequest,
			sleep: async (ms) => {
				clockMs += ms
			},
			now: () => clockMs,
		},
		sentRequests,
	}
}

test("an unchanged hash skips the deploy", async () => {
	const { releaseOptions, sentRequests } = toReleaseOptions({
		runningVersions: [{ hash: "new-hash", commit: "old-commit" }],
		deploymentStatuses: ["COMPLETED"],
	})
	expect(await releaseInspectionService(releaseOptions)).toBe("skipped")
	expect(sentRequests.map(({ method }) => method)).toEqual(["GET", "GET"])
})

test("an unchanged hash from a deployment that did not complete deploys again", async () => {
	// one replica serves the new hash after a failed deployment, then every replica serves the new commit
	const { releaseOptions, sentRequests } = toReleaseOptions({
		runningVersions: [
			{ hash: "new-hash", commit: "old-commit" },
			{ hash: "new-hash", commit: "new-commit" },
		],
		deploymentStatuses: ["FAILED", "COMPLETED"],
	})
	expect(await releaseInspectionService(releaseOptions)).toBe("deployed")
	expect(sentRequests.filter(({ method }) => method === "POST")).toHaveLength(1)
})

test("the last deployment's failure read right after the deploy request does not stop the release", async () => {
	// Northflank still reports the old failure, then the new deployment, which completes and serves the new commit
	const { releaseOptions } = toReleaseOptions({
		runningVersions: [
			{ hash: "old-hash", commit: "old-commit" },
			{ hash: "new-hash", commit: "new-commit" },
		],
		deploymentStatuses: ["FAILED", "IN_PROGRESS", "COMPLETED"],
	})
	expect(await releaseInspectionService(releaseOptions)).toBe("deployed")
})

test("a changed hash deploys the build's commit and waits until a replica serves it", async () => {
	// the old commit serves while the deployment runs, then the new one once it completes
	const { releaseOptions, sentRequests } = toReleaseOptions({
		runningVersions: [
			{ hash: "old-hash", commit: "old-commit" },
			{ hash: "old-hash", commit: "old-commit" },
			{ hash: "new-hash", commit: "new-commit" },
		],
		deploymentStatuses: ["IN_PROGRESS", "COMPLETED"],
	})
	expect(await releaseInspectionService(releaseOptions)).toBe("deployed")

	// one deploy of the build service's commit on main to the inspection service
	const deployRequests = sentRequests.filter(({ method }) => method === "POST")
	expect(deployRequests).toEqual([
		{
			url: "https://api.northflank.com/v1/projects/carlnotes-prd/services/temporal-inspections/deployment",
			method: "POST",
			body: { internal: { id: "build", branch: "main", buildSHA: "new-commit" } },
		},
	])
})

// the first release finds a service that restarts in a loop and serves nothing
test("a hash that cannot be read deploys", async () => {
	const { releaseOptions, sentRequests } = toReleaseOptions({
		runningVersions: [new Error("connection refused"), { hash: "new-hash", commit: "new-commit" }],
		deploymentStatuses: ["COMPLETED"],
	})
	expect(await releaseInspectionService(releaseOptions)).toBe("deployed")
	expect(sentRequests.filter(({ method }) => method === "POST")).toHaveLength(1)
})

test("a failed deployment, a refused deploy, and a wait past ten minutes throw an error", async () => {
	// Northflank reports the deployment failed
	const oldVersion = { hash: "old-hash", commit: "old-commit" }
	const failedRelease = toReleaseOptions({
		runningVersions: [oldVersion],
		deploymentStatuses: ["IN_PROGRESS", "FAILED"],
	})
	await expect(releaseInspectionService(failedRelease.releaseOptions)).rejects.toThrow("failed")

	// Northflank refuses the deploy request
	const refusedRelease = toReleaseOptions({ runningVersions: [oldVersion], deploymentStatuses: [], deployStatus: 403 })
	await expect(releaseInspectionService(refusedRelease.releaseOptions)).rejects.toThrow("HTTP 403")

	// the old commit still serves after ten minutes
	const stalledRelease = toReleaseOptions({ runningVersions: [oldVersion], deploymentStatuses: ["COMPLETED"] })
	await expect(releaseInspectionService(stalledRelease.releaseOptions)).rejects.toThrow("within ten minutes")
})
