// the release workflow's steps, in the order the deployment guide states
import { expect, test } from "bun:test"

// one step of the workflow: its name and kind, the build service a build step builds or a deploy step deploys from, the
// service a deploy step releases to, the job a job step runs, and the steps a nested workflow runs and how
type ReleaseStep = {
	ref: string
	kind: string
	spec: {
		id?: string
		origin?: { id: string }
		target?: { id: string }
		jobId?: string
		type?: string
		steps?: ReleaseStep[]
	}
}

// the workflow's definition: its description, its steps and its triggers
type ReleaseWorkflow = { description: string; spec: { spec: { steps: ReleaseStep[] } }; triggers: unknown[] }
function readReleaseWorkflow(): Promise<ReleaseWorkflow> {
	return Bun.file("infra/northflank/release-main.json").json()
}

// the workflow's steps in order, with each nested workflow's steps in its place
async function readReleaseSteps(): Promise<ReleaseStep[]> {
	const releaseWorkflow = await readReleaseWorkflow()
	return releaseWorkflow.spec.spec.steps.flatMap((releaseStep) => releaseStep.spec.steps ?? [releaseStep])
}

test("require isolated migration replay before starting a release", async () => {
	// Confirm the migration job uses the event base and no hosted credentials.
	const workflow = await Bun.file(".github/workflows/ci.yml").text()
	const replay = workflow.match(/^ {2}migration-replay:\n[\s\S]*?(?=^ {2}[\w-]+:)/m)?.[0]
	expect(replay).toContain("bun run db:replay")
	expect(replay).toContain("github.event.pull_request.base.sha || github.event.before")
	expect(replay).not.toMatch(/secrets\.|DOPPLER|DATABASE_URL/)
	// Require a successful check even when the source reader jobs are skipped.
	const release = workflow.match(/^ {2}start-release:\n[\s\S]*?(?=^ {2}[\w-]+:)/m)?.[0]
	expect(release).toMatch(/needs: \[.*migration-replay/)
	expect(release).toContain("needs.migration-replay.result == 'success'")
})

test("keep the read-only dev report off the pull request path", async () => {
	// Restrict the live database comparison to trusted main runs.
	const report = await Bun.file(".github/workflows/dev-drift.yml").text()
	expect(report).not.toContain("pull_request")
	expect(report).toContain("github.ref == 'refs/heads/main'")
	expect(report).toContain("bun run db:drift")
})

test("the release deploys web right after app and before the edge purge, and the films before the worker", async () => {
	const releaseSteps = await readReleaseSteps()
	expect(releaseSteps.map(({ ref }) => ref)).toEqual([
		"build-worker-image",
		"build-web-image",
		"run-migrate",
		"deploy-app",
		"deploy-web",
		"run-edge-purge",
		"run-inspections-release",
		"deploy-film-backfill",
		"deploy-films",
		"deploy-worker",
		"run-docs-sync",
	])

	// check that each deploy step releases a build to its own service
	const deployedServices = releaseSteps.flatMap(({ ref, spec }) => (spec.target ? [[ref, spec.target.id]] : []))
	expect(deployedServices).toEqual([
		["deploy-app", "app"],
		["deploy-web", "web"],
		["deploy-film-backfill", "temporal-film-backfill"],
		["deploy-films", "temporal-films"],
		["deploy-worker", "temporal-worker"],
	])
})

// the web services run the web image and the workers run the worker image, and only CI starts the workflow
test("app and web deploy the web build, the workers deploy the worker build, and no push starts a run", async () => {
	// read the build service of each build step and of each deploy step's origin
	const releaseSteps = await readReleaseSteps()
	const buildServices = releaseSteps.flatMap(({ ref, spec }) => (spec.id ? [[ref, spec.id]] : []))
	const deployOrigins = releaseSteps.flatMap(({ ref, spec }) => (spec.origin ? [[ref, spec.origin.id]] : []))
	expect(buildServices).toEqual([
		["build-worker-image", "build"],
		["build-web-image", "build-web"],
	])
	expect(deployOrigins).toEqual([
		["deploy-app", "build-web"],
		["deploy-web", "build-web"],
		["deploy-film-backfill", "build"],
		["deploy-films", "build"],
		["deploy-worker", "build"],
	])

	// check that no trigger starts a run, because CI's start-release job starts each one
	const releaseWorkflow = await readReleaseWorkflow()
	expect(releaseWorkflow.triggers).toEqual([])
})

// the two builds start in one parallel step, so both read the newest commit of main at the same moment
test("the worker and web builds start together in one parallel step", async () => {
	// read the first step and check that it runs the two builds in parallel
	const releaseWorkflow = await readReleaseWorkflow()
	const [buildStep] = releaseWorkflow.spec.spec.steps
	expect(buildStep?.kind).toBe("Workflow")
	expect(buildStep?.spec.type).toBe("parallel")
	expect(buildStep?.spec.steps?.map(({ ref }) => ref)).toEqual(["build-worker-image", "build-web-image"])
})

// the inspection service deploys through its job before the films and the main worker
test("the inspections release job runs after the migration and the edge purge and before the films and the worker", async () => {
	const releaseSteps = await readReleaseSteps()
	const jobSteps = releaseSteps.flatMap(({ ref, spec }) => (spec.jobId ? [[ref, spec.jobId]] : []))
	expect(jobSteps).toEqual([
		["run-migrate", "migrate"],
		["run-edge-purge", "edge-purge"],
		["run-inspections-release", "inspections-release"],
		["run-docs-sync", "docs-sync"],
	])
})

// Northflank rejects a workflow whose description is longer than 200 characters
test("the workflow's description fits Northflank's 200 character limit", async () => {
	const releaseWorkflow = await readReleaseWorkflow()
	expect(releaseWorkflow.description.length).toBeLessThanOrEqual(200)
})
