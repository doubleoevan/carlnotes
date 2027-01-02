// loads the guide sections of a Skill job and keeps them between its runs, over a stubbed database and a stubbed
// collection
import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as skillEvidenceProcess from "./collectSkillEvidenceProcess"
import { forgetSkillEvidence, loadSkillEvidence } from "./loadSkillEvidence"
import type { SkillEvidence } from "./skillGuideSources"
import type { SkillExtraction } from "./skillWriterReceipts"

// the guide's url at the commit that an earlier run read, and at the commit after a push
const FIRST_GUIDE_URL = `https://github.com/honojs/hono/blob/${"a".repeat(40)}/docs/MIGRATION.md`
const MOVED_GUIDE_URL = FIRST_GUIDE_URL.replace(/a{40}/, "b".repeat(40))

// put the real database, collection and clock back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	setSystemTime()
})

// a guide job that was just queued. each test uses its own id, because the collected sections are cached by job
function toGuideJob(skillExtractionId: string): SkillExtraction {
	return {
		id: skillExtractionId,
		name: "hono",
		topicId: "topic-1",
		generation: 1,
		scanId: null,
		budget: 10,
		spent: 0,
		cursor: 0,
		gaps: [],
		doneAt: null,
		createdAt: new Date(),
		updatedAt: new Date(),
	}
}

// a section of the guide under the given url
function toGuideSection(url: string, text: string): SkillEvidence {
	return { name: "hono", url, text, version: "4.0.0", versions: ["4.0.0"] }
}

// stub each collection with the two sections of a guide, and return the spy
function stubGuideCollection(guideUrl: string) {
	return spyOn(skillEvidenceProcess, "collectSkillEvidenceInChildProcess").mockResolvedValue({
		guideSections: [toGuideSection(guideUrl, "first change"), toGuideSection(guideUrl, "second change")],
		evidenceGaps: [],
	})
}

test("a job's sections are collected once for its runs of a day", async () => {
	stubConnectionPool()
	const collectSkillEvidenceSpy = stubGuideCollection(FIRST_GUIDE_URL)
	const guideJob = toGuideJob("guide:v1:cached")
	const { signal } = new AbortController()

	// the second run reads the cached sections
	const firstSkillEvidence = await loadSkillEvidence(guideJob, signal)
	expect(firstSkillEvidence.guideSections.map(({ text }) => text)).toEqual(["first change", "second change"])
	expect(await loadSkillEvidence(guideJob, signal)).toEqual(firstSkillEvidence)
	expect(collectSkillEvidenceSpy).toHaveBeenCalledTimes(1)

	// a run after a day collects them again
	setSystemTime(Date.now() + DAY_MS + 1)
	await loadSkillEvidence(guideJob, signal)
	expect(collectSkillEvidenceSpy).toHaveBeenCalledTimes(2)
})

test("forgotten sections are collected again in the job's next run", async () => {
	stubConnectionPool()
	const collectSkillEvidenceSpy = stubGuideCollection(FIRST_GUIDE_URL)
	const guideJob = toGuideJob("guide:v1:forgotten")
	const { signal } = new AbortController()

	// one run before the sections are forgotten and one after
	await loadSkillEvidence(guideJob, signal)
	forgetSkillEvidence(guideJob.id)
	await loadSkillEvidence(guideJob, signal)
	expect(collectSkillEvidenceSpy).toHaveBeenCalledTimes(2)
})

test("a guide that moved to a new commit keeps the url that its sections were read under", async () => {
	// an earlier run read the first section, and the guide's file has a new commit since then
	stubConnectionPool(({ text }) =>
		text.includes('from "skill_extraction_calls"') ? [[FIRST_GUIDE_URL, "first change", "4.0.0"]] : [],
	)
	stubGuideCollection(MOVED_GUIDE_URL)
	const { guideSections } = await loadSkillEvidence(toGuideJob("guide:v1:moved"), new AbortController().signal)
	expect(guideSections.map(({ url }) => url)).toEqual([FIRST_GUIDE_URL, MOVED_GUIDE_URL])
})

test("a job that collects its guide again after a new release reads only the fixes of that release", async () => {
	// the job has read the fixes of two releases in one section, and a third release came since then
	const toFixSectionText = (releaseVersion: string): string =>
		`## v${releaseVersion}\n### Fixes\n- Fixed the lid of ${releaseVersion}.`
	const alreadyReadText =
		"## v4.0.2\n### Fixes\n#### v4.0.2\n- Fixed the lid of 4.0.2.\n#### v4.0.1\n- Fixed the lid of 4.0.1."
	stubConnectionPool(({ text }) =>
		text.includes('from "skill_extraction_calls"') ? [[FIRST_GUIDE_URL, alreadyReadText, "4.0.2"]] : [],
	)
	spyOn(skillEvidenceProcess, "collectSkillEvidenceInChildProcess").mockResolvedValue({
		guideSections: ["4.0.3", "4.0.2", "4.0.1"].map((releaseVersion) =>
			toGuideSection(MOVED_GUIDE_URL, toFixSectionText(releaseVersion)),
		),
		evidenceGaps: [],
	})

	// the section that the job has read keeps the address and the text of its request
	const { guideSections } = await loadSkillEvidence(toGuideJob("guide:v1:released"), new AbortController().signal)
	expect(guideSections.map(({ url, text }) => [url, text])).toEqual([
		[FIRST_GUIDE_URL, alreadyReadText],
		[MOVED_GUIDE_URL, "## v4.0.3\n### Fixes\n#### v4.0.3\n- Fixed the lid of 4.0.3."],
	])
})

test("a guide job requires GitHub for its first day, and starts from its Topic's Sources", async () => {
	// the Topic has one Source with a url and one without
	stubConnectionPool(({ text }) =>
		text.includes('from "sources"') ? [[{ url: "https://hono.dev/docs" }], [{ query: "hono" }]] : [],
	)
	const collectSkillEvidenceSpy = stubGuideCollection(FIRST_GUIDE_URL)
	const { signal } = new AbortController()

	// a job over a day old reads what can be found without GitHub
	await loadSkillEvidence(toGuideJob("guide:v1:new"), signal)
	await loadSkillEvidence({ ...toGuideJob("guide:v1:old"), createdAt: new Date(Date.now() - DAY_MS - 1) }, signal)
	const guideEvidenceRequest = { kind: "guide", packageName: "hono", topicSourceUrls: ["https://hono.dev/docs"] }
	expect(collectSkillEvidenceSpy.mock.calls).toEqual([
		[{ ...guideEvidenceRequest, isGitHubRequired: true }, signal],
		[{ ...guideEvidenceRequest, isGitHubRequired: false }, signal],
	] as typeof collectSkillEvidenceSpy.mock.calls)
})

test("a Scan's job starts from the links of its Scan's Findings", async () => {
	stubConnectionPool(({ text }) => (text.includes('from "findings"') ? [[FIRST_GUIDE_URL]] : []))
	const collectSkillEvidenceSpy = stubGuideCollection(FIRST_GUIDE_URL)
	const { signal } = new AbortController()
	await loadSkillEvidence({ ...toGuideJob("scan:scan-1"), scanId: "scan-1" }, signal)
	expect(collectSkillEvidenceSpy).toHaveBeenCalledWith(
		{ kind: "scan", packageName: "hono", scanFindingUrls: [FIRST_GUIDE_URL] },
		signal,
	)
})

test("a collection that fails keeps nothing, so the next run collects again", async () => {
	stubConnectionPool()
	const collectSkillEvidenceSpy = stubGuideCollection(FIRST_GUIDE_URL)
	collectSkillEvidenceSpy.mockRejectedValueOnce(new Error("the package's guides could not be read from GitHub"))
	const guideJob = toGuideJob("guide:v1:failed-once")
	const { signal } = new AbortController()

	// GitHub refuses the first collection
	await expect(loadSkillEvidence(guideJob, signal)).rejects.toThrow("could not be read from GitHub")
	expect((await loadSkillEvidence(guideJob, signal)).guideSections).toHaveLength(2)
})
