// the inspections-release job that each release runs before it deploys the main worker. it compares this build's
// inspection worker hash with the one the running inspection replicas serve, skips an equal one whose last deployment
// completed, and otherwise deploys this build to temporal-inspections through the Northflank API and waits for the new
// replicas to serve it. a failed deploy or a wait past ten minutes exits with code 1, which stops the release before
// the worker deploys

import { readInspectionWorkerHash } from "./inspectionWorkerHash"
import { DEFAULT_METRICS_PORT, INSPECTION_WORKER_HASH_PATH, type InspectionWorkerVersion } from "./workerDemand"

// the Northflank project, the inspection service that the job deploys, and the build service and branch it deploys from
const NORTHFLANK_API_URL = "https://api.northflank.com/v1"
const NORTHFLANK_PROJECT_ID = "carlnotes-prd"
const INSPECTION_SERVICE_ID = "temporal-inspections"
const BUILD_SERVICE_ID = "build"
const RELEASE_BRANCH = "main"

// where the running inspection replicas serve their hash inside the project, and how long one read may take
const INSPECTION_WORKER_HASH_URL = `http://${INSPECTION_SERVICE_ID}:${DEFAULT_METRICS_PORT}${INSPECTION_WORKER_HASH_PATH}`
const INSPECTION_WORKER_HASH_READ_MS = 10 * 1000

// how long the job waits for the deploy to complete and serve the new commit, and how often it checks
const DEPLOY_WAIT_MS = 10 * 60 * 1000
const DEPLOY_CHECK_MS = 10 * 1000

// how long one request to the Northflank api may take, so a hung request fails the release instead of waiting forever
const NORTHFLANK_REQUEST_MS = 30 * 1000

// the build's commit and hash, the job's Northflank API token, and the calls the tests replace
export type ReleaseInspectionServiceOptions = {
	commit: string
	buildHash: string
	apiToken: string
	sendRequest?: (url: string, requestInit: RequestInit) => Promise<Response>
	sleep?: (ms: number) => Promise<unknown>
	now?: () => number
}

/**
 * Deploys this build to the inspection service unless its replicas already run the same inspection worker hash from a
 * completed deployment, and returns whether it deployed. A hash that cannot be read deploys. A failed deployment, a
 * refused request, and a wait past ten minutes throw an error.
 */
export async function releaseInspectionService({
	commit,
	buildHash,
	apiToken,
	sendRequest = fetch,
	sleep = Bun.sleep,
	now = Date.now,
}: ReleaseInspectionServiceOptions): Promise<"skipped" | "deployed"> {
	// the replicas already run what this build would deploy, if their last deployment completed. a stalled or failed
	// deployment can leave other replicas on the old build, so it deploys again
	const northflankHeaders = { authorization: `Bearer ${apiToken}`, "content-type": "application/json" }
	const runningVersion = await readRunningInspectionWorkerVersion(sendRequest)
	if (runningVersion?.hash === buildHash) {
		// a completed deployment means every replica runs this hash
		const deploymentStatus = await readDeploymentStatus({ sendRequest, headers: northflankHeaders })
		if (deploymentStatus === "COMPLETED") {
			console.info(`skipped the inspection service: its hash ${buildHash} is unchanged at ${runningVersion.commit}`)
			return "skipped"
		}
		console.info(
			`the inspection service's last deployment is ${deploymentStatus ?? "unread"}, so the job deploys again`,
		)
	}

	// deploy this build's commit
	console.info(
		`deploying ${commit} to the inspection service: hash ${runningVersion?.hash ?? "unread"} to ${buildHash}`,
	)
	const deployResponse = await sendRequest(
		`${NORTHFLANK_API_URL}/projects/${NORTHFLANK_PROJECT_ID}/services/${INSPECTION_SERVICE_ID}/deployment`,
		{
			method: "POST",
			headers: northflankHeaders,
			body: JSON.stringify({ internal: { id: BUILD_SERVICE_ID, branch: RELEASE_BRANCH, buildSHA: commit } }),
			signal: AbortSignal.timeout(NORTHFLANK_REQUEST_MS),
		},
	)
	if (!deployResponse.ok) {
		throw new Error(`Northflank refused the inspection service's deploy with HTTP ${deployResponse.status}`)
	}

	// wait until Northflank reports the deployment complete and a replica serves the new commit
	const deadline = now() + DEPLOY_WAIT_MS
	let isNewDeploymentSeen = false
	while (now() < deadline) {
		// a failed status stops the release once the new deployment has started, because the first reads can still be the
		// last deployment's failure
		const deploymentStatus = await readDeploymentStatus({ sendRequest, headers: northflankHeaders })
		if (deploymentStatus === "FAILED" && isNewDeploymentSeen) {
			throw new Error(`the inspection service's deployment of ${commit} failed`)
		}
		isNewDeploymentSeen ||= deploymentStatus !== null && deploymentStatus !== "FAILED"

		// a completed deployment counts once a replica serves the new commit
		if (
			deploymentStatus === "COMPLETED" &&
			(await readRunningInspectionWorkerVersion(sendRequest))?.commit === commit
		) {
			console.info(`deployed ${commit} to the inspection service`)
			return "deployed"
		}

		// read again after a pause
		await sleep(DEPLOY_CHECK_MS)
	}
	throw new Error(`the inspection service did not serve ${commit} within ten minutes`)
}

// the hash and commit that the running inspection replicas serve, or null if none answers in time
async function readRunningInspectionWorkerVersion(
	sendRequest: NonNullable<ReleaseInspectionServiceOptions["sendRequest"]>,
): Promise<InspectionWorkerVersion | null> {
	// a replica's json, or null for a failed response
	try {
		const response = await sendRequest(INSPECTION_WORKER_HASH_URL, {
			signal: AbortSignal.timeout(INSPECTION_WORKER_HASH_READ_MS),
		})
		return response.ok ? ((await response.json()) as InspectionWorkerVersion) : null
	} catch (error) {
		console.warn("could not read the inspection service's hash, so the job deploys", error)
		return null
	}
}

// the status Northflank reports for the inspection service's deployment: PENDING, IN_PROGRESS, COMPLETED, or FAILED.
// a status that cannot be read is checked again
async function readDeploymentStatus({
	sendRequest,
	headers,
}: {
	sendRequest: NonNullable<ReleaseInspectionServiceOptions["sendRequest"]>
	headers: Record<string, string>
}): Promise<string | null> {
	try {
		// the service, with its deployment's status under data.status.deployment
		const response = await sendRequest(
			`${NORTHFLANK_API_URL}/projects/${NORTHFLANK_PROJECT_ID}/services/${INSPECTION_SERVICE_ID}`,
			{ headers, signal: AbortSignal.timeout(NORTHFLANK_REQUEST_MS) },
		)
		if (!response.ok) {
			console.warn(`could not read the inspection service's deployment status: HTTP ${response.status}`)
			return null
		}

		// the deployment's status, null if the service json has none
		const service = (await response.json()) as { data?: { status?: { deployment?: { status?: string } } } }
		return service.data?.status?.deployment?.status ?? null
	} catch (error) {
		console.warn("could not read the inspection service's deployment status", error)
		return null
	}
}

// run the release as the job: the commit Northflank built, this build's hash, and the token set on the job alone
if (import.meta.main) {
	const commit = Bun.env.NF_DEPLOYMENT_SHA
	const apiToken = Bun.env.NORTHFLANK_API_TOKEN
	if (!commit || !apiToken) {
		console.error("the inspections release needs NF_DEPLOYMENT_SHA and NORTHFLANK_API_TOKEN")
		process.exit(1)
	}

	// a failed release exits with code 1, which the job runner reports
	try {
		await releaseInspectionService({ commit, apiToken, buildHash: readInspectionWorkerHash() })
	} catch (error) {
		console.error("the inspections release failed", error)
		process.exit(1)
	}
}
