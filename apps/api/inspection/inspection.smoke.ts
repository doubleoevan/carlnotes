// a live smoke test of a whole Performance inspection, through the running worker: an inspection Topic over the public
// GitHub copy of the orders-api eval fixture, its findings against the fixture's labels, chapter markers in the podcast
// episode's MP3 and the film's MP4, and one Fix Prompt in both formats. bun run smoke:inspection runs it with the
// copy's url in INSPECTION_SMOKE_REPOSITORY_URL
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings, inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { subscriptions } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { attachmentStream } from "@carlnotes/db/store"
import { deleteUserLiteLLMKey } from "@carlnotes/models/litellm"
import { and, eq } from "drizzle-orm"
import { TEST_ANALYTICS_PROPERTIES } from "../analyticsTestFixtures"
import { toAcceptedTermsFields } from "../testSession"
import { startAccountClose } from "../users"
import { createInspectionTopic } from "./createInspectionTopic"
import { readFixPrompt } from "./fixPromptRead"

// the run's owner, the fixture's labels, and how long each wait lasts
const runId = `smoke-inspection-${Date.now()}`
const ownerId = `${runId}-owner`
const LABELS_PATH = "evals/inspection-findings/repositories/orders-api/labels.json"
const POLL_INTERVAL_MS = 15_000
const INSPECTION_TIMEOUT_MS = 3 * 60 * 60 * 1000

// the planted findings a pass has to report, by fingerprint
type FixtureLabels = { plantedFindings: { fingerprint: string; symbolName: string }[] }

// each check prints its own line, and one failure fails the run
let failureCount = 0
function check(label: string, isTestPassing: boolean, detail?: unknown): void {
	// print one line for a pass, and the detail for a failure
	if (isTestPassing) {
		console.log(`  ok  ${label}`)
		return
	}
	failureCount += 1
	console.error(`FAIL  ${label}`, detail ?? "")
}

// polls a read until it returns a value, or returns null once the time is up
async function waitFor<Value>(readValue: () => Promise<Value | null>, timeoutMs: number): Promise<Value | null> {
	const deadline = Date.now() + timeoutMs
	while (Date.now() < deadline) {
		// a value ends the wait, and none waits one interval more
		const value = await readValue()
		if (value !== null) {
			return value
		}
		await Bun.sleep(POLL_INTERVAL_MS)
	}
	return null
}

// the chapter titles ffprobe reads from a stored file
async function readChapterTitles(objectKey: string): Promise<string[]> {
	// copy the stored file to a temporary path, because ffprobe reads a file
	const filePath = `${Bun.env.TMPDIR ?? "/tmp"}/${runId}-${objectKey.split("/").at(-1)}`
	await Bun.write(filePath, new Response(attachmentStream(objectKey)))

	// read its chapters as JSON, then remove the copy
	const probe = Bun.spawn(["ffprobe", "-v", "error", "-show_chapters", "-of", "json", filePath], { stdout: "pipe" })
	const probeOutput = (await new Response(probe.stdout).json()) as { chapters?: { tags?: { title?: string } }[] }
	await Bun.file(filePath).delete()
	return (probeOutput.chapters ?? []).map((chapter) => chapter.tags?.title ?? "")
}

// the Inspection: its result, then its findings against the planted ones
async function checkInspection(topicId: string, inspectionId: string): Promise<string | null> {
	// the Inspection ends
	const inspection = await waitFor(async () => {
		const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
		return inspectionRow && inspectionRow.status !== "running" ? inspectionRow : null
	}, INSPECTION_TIMEOUT_MS)
	// Failed runs cannot publish a film. Stop here without logging any repository evidence.
	if (inspection?.status !== "succeeded") {
		throw new Error(
			`Inspection failed or timed out at ${inspection?.stage ?? "unknown"} (${inspection?.failureReason ?? "unknown"})`,
		)
	}
	check(
		"a first full read uses the platform payer",
		inspection.readMode === "full" && inspection.inspectionPayer === "platform",
	)
	const [repository] = await db
		.select({ baseline: inspectionRepositories.readBaseline })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	check("publication retained the successful read baseline", !!repository?.baseline)

	// every planted finding is reported, by fingerprint
	const labels = (await Bun.file(LABELS_PATH).json()) as FixtureLabels
	const findingRows = await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))
	check(
		"every new issue has stored guidance and evidence",
		findingRows.length > 0 && findingRows.every((row) => row.fixGuidance?.trim() && row.evidenceDigest),
	)
	const fingerprints = new Set(findingRows.map((findingRow) => findingRow.fingerprint))
	const missedSymbols = labels.plantedFindings.filter((planted) => !fingerprints.has(planted.fingerprint))
	check("the findings match the fixture's labels", missedSymbols.length === 0, missedSymbols)

	// the first planted finding the pass reported, for the Fix Prompt
	const plantedFingerprints = new Set(labels.plantedFindings.map((planted) => planted.fingerprint))
	return findingRows.find((findingRow) => plantedFingerprints.has(findingRow.fingerprint))?.id ?? null
}

// the podcast episode publishes with chapter markers in its MP3, and its film renders with markers in its MP4
async function checkPodcastEpisodeAndFilm(topicId: string): Promise<void> {
	// the podcast episode, with a chapter marker in its MP3
	const podcastEpisode = await waitFor(async () => {
		const [podcastEpisodeRow] = await db
			.select()
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.topicId, topicId), eq(podcastEpisodes.status, "published")))
		return podcastEpisodeRow ?? null
	}, INSPECTION_TIMEOUT_MS)

	// its MP3's chapter markers
	const audioChapterTitles = podcastEpisode?.audioKey ? await readChapterTitles(podcastEpisode.audioKey) : []
	check("the podcast episode's MP3 holds chapter markers", audioChapterTitles.length > 0, podcastEpisode)

	// the film, with a chapter marker in its MP4
	const topicVideo = await waitFor(async () => {
		if (!podcastEpisode) {
			return null
		}

		// the film's row, once it is no longer rendering
		const [topicVideoRow] = await db
			.select()
			.from(topicVideos)
			.where(eq(topicVideos.podcastEpisodeId, podcastEpisode.id))
		return topicVideoRow && topicVideoRow.status !== "rendering" ? topicVideoRow : null
	}, INSPECTION_TIMEOUT_MS)

	// its MP4's chapter markers
	const filmChapterTitles = topicVideo?.filmKey ? await readChapterTitles(topicVideo.filmKey) : []
	check("the film's MP4 holds chapter markers", filmChapterTitles.length > 0, topicVideo)
}

// the Fix Prompt comes back at once in both formats
async function checkFixPrompt(topicId: string, inspectionFindingId: string, inspectionId: string): Promise<void> {
	// the Inspection's model call rows, read before and after the export
	const attempts = (): Promise<{ id: string }[]> =>
		db
			.select({ id: inspectionModelCalls.id })
			.from(inspectionModelCalls)
			.where(eq(inspectionModelCalls.inspectionId, inspectionId))
	// read the Fix Prompt between two counts of the Inspection's model calls
	const before = await attempts()
	const readResult = await readFixPrompt({ userId: ownerId, topicId, inspectionFindingId })
	const formats = readResult.outcome === "returned" ? readResult.fixPrompt.formats.map(({ format }) => format) : []
	check("the Fix Prompt comes back in both formats", formats.join() === "agentPrompt,githubIssue", readResult.outcome)
	check("export adds no model call", before.length > 0 && (await attempts()).length === before.length)
}

// the copy's url, and the GitHub token the worker reads it with, before anything is written
const repositoryUrl = Bun.env.INSPECTION_SMOKE_REPOSITORY_URL
if (!(repositoryUrl && Bun.env.GITHUB_PUBLIC_TOKEN)) {
	console.error("inspection smoke: set INSPECTION_SMOKE_REPOSITORY_URL and GITHUB_PUBLIC_TOKEN first")
	process.exit(1)
}

// an Enterprise owner, the Topic, and its first Inspection, removed with the account after
await db.insert(users).values({
	id: ownerId,
	name: ownerId,
	email: `${ownerId}@example.com`,
	username: ownerId,
	usernameNormalized: ownerId,
	plan: "enterprise",
	...toAcceptedTermsFields(),
})
try {
	// the Inspection, the podcast episode and the film, then the Fix Prompt
	const created = await createInspectionTopic({ userId: ownerId, repositoryUrl, inspectionKind: "performance" })
	check("the inspection Topic is created", created.status === "created", created)
	if (created.status === "created") {
		// Opt the disposable owner out before publication. The test checks artifacts without sending email.
		await db
			.update(subscriptions)
			.set({ isEmailEnabled: false })
			.where(and(eq(subscriptions.topicId, created.topicId), eq(subscriptions.subscriberUserId, ownerId)))

		// each part waits for the one before it
		const inspectionFindingId = await checkInspection(created.topicId, created.inspectionId)
		await checkPodcastEpisodeAndFilm(created.topicId)
		check("a planted finding is there for the Fix Prompt", inspectionFindingId !== null)
		if (inspectionFindingId) {
			// the Fix Prompt of the first planted finding reported
			await checkFixPrompt(created.topicId, inspectionFindingId, created.inspectionId)
		}
	}
} finally {
	// the account and everything it owns, its stored files included, which the worker's account close deletes, then its
	// LiteLLM key
	await startAccountClose(ownerId, ownerId, TEST_ANALYTICS_PROPERTIES)
	await deleteUserLiteLLMKey(ownerId)
}

// the run fails if any check failed
console.log(failureCount === 0 ? "inspection smoke passed" : `${failureCount} check(s) failed`)
process.exit(failureCount === 0 ? 0 : 1)
