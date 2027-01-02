// the fake Inspection Repositories and Inspections, the fake reader, the stubbed plan, start, pause, and notice, and
// the stage run that the scheduled Inspection tests share
import { spyOn } from "bun:test"
import type { ScheduledSlotChangeKind } from "@carlnotes/contracts/enums"
import { DAY_MS } from "@carlnotes/contracts/time"
import { type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import * as inspectionRepositoryPause from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import * as startInspectionModule from "@carlnotes/pipeline/inspections/startInspection"
import * as monitoring from "@carlnotes/server/monitoring"
import { startScheduledInspections } from "./scheduledInspections"

// an Inspection Repository as the fake table holds it
type FakeInspectionRepository = {
	inspectionKind?: "performance" | "upgrades"
	scheduledFrequency?: "weekly" | "monthly"
	topicId: string
	ownerId: string

	// the last read's commit and module paths, when the commit was last checked, and when the budget notice went out
	inspectedCommitSha: string | null
	modulePaths: string[] | null
	commitCheckedAt: Date | null
	budgetNoticeSentAt: Date | null

	// the first and latest pending pushes, and the last push Inspection's start, of a Security Topic saved On push on
	// Enterprise Scale
	push?: { first: Date; latest: Date; lastStart: Date | null }

	// when the sweep next checks the repository, unset for one it has not checked yet
	nextInspectionCheckAt?: Date

	// whether the repository holds a last read, which a scheduled Inspection is estimated against before it starts
	hasReadBaseline?: boolean

	// the Topic's schedule, the first Monday at 9:00 UTC unless a test sets it
	schedule?: {
		scheduledTime: string
		scheduledDayOfWeek: string
		scheduledWeekOfMonth: string
		scheduledTimeZone: string
	}
}

// a move or a skip of one of a Topic's Scheduled Slots as the fake table holds it
type FakeScheduleChange = {
	topicId: string
	kind: ScheduledSlotChangeKind
	scheduledSlotDate: string
	movedTo: Date | null
}

// one of a Topic's Inspections as the fake table holds it
export type FakeInspection = {
	topicId: string
	trigger: "scheduled" | "manual" | "creation"
	status: "running" | "succeeded" | "failed"
	startedAt: Date
	readReasons?: string[]
	modulePaths: string[] | null
}

// the sweep's moment, after April's first Monday, the 6th, at 9:00 UTC, which each fake Topic is scheduled for, and
// the commit a quiet repository's default branch is still at
export const NOW = new Date("2026-04-10T12:00:00Z")
const INSPECTED_SHA = "a".repeat(40)

// the fake tables
let fakeInspectionRepositories: FakeInspectionRepository[]
export let fakeInspections: FakeInspection[]
export let fakeScheduleChanges: FakeScheduleChange[]

// the repositories each read named, the starts, the notices, and the queries sent
export let readRepositoryIds: number[]
export let quietRepositoryIds: Set<number>
export let startedTopicIds: string[]
export let startResult: startInspectionModule.InspectionStartResult
export let noticeDeliveryIds: string[]
export let sentQueries: SentQuery[]

// set what the stubbed start returns
export function setInspectionStartResult(inspectionStartResult: startInspectionModule.InspectionStartResult): void {
	startResult = inspectionStartResult
}

// an Inspection Repository due for its scheduled Inspection: its last scheduled one succeeded 31 days ago at the
// inspected commit, with the module paths it still has
export function addDueInspectionRepository(topicId: string, fields: Partial<FakeInspectionRepository> = {}): void {
	fakeInspectionRepositories.push({
		topicId,
		ownerId: "owner-1",
		inspectedCommitSha: INSPECTED_SHA,
		modulePaths: null,
		commitCheckedAt: null,
		budgetNoticeSentAt: null,
		...fields,
	})
	fakeInspections.push({
		topicId,
		trigger: "scheduled",
		status: "succeeded",
		startedAt: new Date(NOW.getTime() - 31 * DAY_MS),
		modulePaths: null,
	})
}

// the repository id a Topic's fake reads under, from the number in its id
function toRepositoryId(topicId: string): number {
	return Number(topicId.replace(/\D/g, ""))
}

// a reader whose repositories are public, each at a new commit unless it is quiet, recording each metadata read
export function toFakeRepositoryReader(): RepositoryReader {
	const fakeReader = {
		readRepositoryById: async (githubRepositoryId: number) => {
			readRepositoryIds.push(githubRepositoryId)
			return {
				githubRepositoryId,
				githubOwner: "acme",
				githubName: `shop-${githubRepositoryId}`,
				defaultBranch: "main",
				visibility: "public",
				isArchived: false,
				homepage: null,
			}
		},
		readDefaultBranchCommit: async ({ githubName }: { githubName: string }) =>
			quietRepositoryIds.has(toRepositoryId(githubName)) ? INSPECTED_SHA : "b".repeat(40),
	}
	return fakeReader as unknown as RepositoryReader
}

// a fake reader whose metadata read of one repository throws an error
export function toReaderFailingFor(failingRepositoryId: number, error: Error): RepositoryReader {
	const fakeReader = toFakeRepositoryReader()
	const readRepositoryById = fakeReader.readRepositoryById.bind(fakeReader)

	// the one repository throws, and every other reads as before
	fakeReader.readRepositoryById = async (githubRepositoryId) => {
		if (githubRepositoryId === failingRepositoryId) {
			throw error
		}
		return readRepositoryById(githubRepositoryId)
	}
	return fakeReader
}

// bring forward the next check of a Topic's Inspection Repository, as a push, a failed Inspection, or a new schedule
// does
export function requestInspectionCheck(topicId: string): void {
	const inspectionRepository = fakeInspectionRepositories.find((fakeRepository) => fakeRepository.topicId === topicId)
	if (inspectionRepository) {
		inspectionRepository.nextInspectionCheckAt = undefined
	}
}

// the Inspection Repositories whose next check has come, less the ones the query names, the longest waiting first
function toRepositoryPage(values: unknown[]): FakeInspectionRepository[] {
	const [nowText, ...readTopicIds] = values.slice(0, -1)
	const toCheckMs = ({ nextInspectionCheckAt }: FakeInspectionRepository): number =>
		nextInspectionCheckAt?.getTime() ?? 0

	// one page of the repositories to check now
	return fakeInspectionRepositories
		.filter((fakeRepository) => toCheckMs(fakeRepository) <= new Date(String(nowText)).getTime())
		.filter(({ topicId }) => !readTopicIds.includes(topicId))
		.toSorted((left, right) => toCheckMs(left) - toCheckMs(right) || left.topicId.localeCompare(right.topicId))
		.slice(0, Number(values.at(-1)))
}

// store the next checks an update names after its own time: each Topic, the check its row stored, and the new check. a
// row that stores another check keeps it
function writeFakeNextChecks(values: unknown[]): void {
	for (let i = 1; i < values.length; i += 3) {
		const [topicId, storedNextInspectionCheckAt, nextInspectionCheckAt] = values.slice(i, i + 3)
		const inspectionRepository = fakeInspectionRepositories.find((fakeRepository) => fakeRepository.topicId === topicId)

		// a changed row is left alone
		if (inspectionRepository && toStoredNextInspectionCheckAt(inspectionRepository) === storedNextInspectionCheckAt) {
			inspectionRepository.nextInspectionCheckAt = new Date(String(nextInspectionCheckAt))
		}
	}
}

// a repository's stored next check as the page read returns it
function toStoredNextInspectionCheckAt({ nextInspectionCheckAt }: FakeInspectionRepository): string | null {
	return nextInspectionCheckAt?.toISOString() ?? null
}

// the queries of the stage, answered from the fake tables
function answerQuery({ text, values }: SentQuery): unknown[][] {
	// the Inspection Repositories that are not paused
	if (text.startsWith('select "topic_repositories"."topic_id", "topic_repositories"."owner_id"')) {
		return toRepositoryPage(values).map((inspectionRepository) => [
			...[
				inspectionRepository.topicId,
				inspectionRepository.ownerId,
				inspectionRepository.push ? "security" : (inspectionRepository.inspectionKind ?? "performance"),
				toRepositoryId(inspectionRepository.topicId),
			],
			...[
				inspectionRepository.modulePaths,
				inspectionRepository.inspectedCommitSha,
				inspectionRepository.commitCheckedAt?.toISOString(),
			],
			...Object.values(
				inspectionRepository.schedule ?? {
					scheduledTime: "09:00:00",
					scheduledDayOfWeek: "monday",
					scheduledWeekOfMonth: "first",
					scheduledTimeZone: "UTC",
				},
			),
			...(inspectionRepository.push
				? [
						"enterpriseScale",
						"user",
						"grant-1",
						inspectionRepository.push.first.toISOString(),
						inspectionRepository.push.latest.toISOString(),
						inspectionRepository.push.lastStart?.toISOString() ?? null,
						"push",
					]
				: ["enterprise", "user", null, null, null, null, inspectionRepository.scheduledFrequency ?? null]),
			inspectionRepository.hasReadBaseline ?? false,
			toStoredNextInspectionCheckAt(inspectionRepository),
		])
	}

	// the write of when a repository's commit was checked
	if (text.startsWith('update "topic_repositories" set "commit_checked_at"')) {
		const checkedRepository = fakeInspectionRepositories.find(({ topicId }) => values.includes(topicId))
		if (checkedRepository) {
			checkedRepository.commitCheckedAt = new Date(String(values[0]))
		}
		return []
	}

	// the write of each Topic's next check
	if (text.startsWith('update "topic_repositories" set "next_inspection_check_at"')) {
		writeFakeNextChecks(values)
		return []
	}

	// the moves and skips of the Topics' Scheduled Slots
	if (text.startsWith('select "topic_id", "kind", "scheduled_slot_date", "moved_to" from "schedule_changes"')) {
		return fakeScheduleChanges.map(({ topicId, kind, scheduledSlotDate, movedTo }) => [
			...[topicId, kind, scheduledSlotDate, movedTo?.toISOString() ?? null],
		])
	}

	// each Topic's Inspections, newest first
	if (text.startsWith('select "newest_inspections"."topic_id"')) {
		return fakeInspections
			.filter(({ topicId }) => (values[0] as string[]).includes(topicId))
			.toSorted((left, right) => right.startedAt.getTime() - left.startedAt.getTime())
			.map(({ topicId, trigger, status, startedAt, readReasons, modulePaths }) => [
				...[topicId, trigger, status, startedAt.toISOString(), readReasons ?? null, modulePaths],
			])
	}

	// the month's notice time, written only if none was written this month, which returns the repository
	if (text.startsWith('update "topic_repositories" set "budget_notice_sent_at"')) {
		const [sentAt, , topicId, monthStart] = values as [string, string, string, string]
		const inspectionRepository = fakeInspectionRepositories.find(
			(fakeInspectionRepository) => fakeInspectionRepository.topicId === topicId,
		)
		const lastSentAt = inspectionRepository?.budgetNoticeSentAt
		if (!inspectionRepository || (lastSentAt && lastSentAt >= new Date(monthStart))) {
			return []
		}

		// the notice time is written and the repository returned
		inspectionRepository.budgetNoticeSentAt = new Date(sentAt)
		return [["acme", "shop"]]
	}
	return []
}

// empty fake tables, an owner on the plan unless off-plan, a start that starts, and no admin's pause
export function stubScheduledInspectionStage(): void {
	fakeInspectionRepositories = []
	fakeInspections = []
	fakeScheduleChanges = []
	readRepositoryIds = []
	quietRepositoryIds = new Set()
	startedTopicIds = []

	// a start that starts, and the queries answered from the fake tables
	startResult = { status: "started", inspectionId: "inspection-new" }
	noticeDeliveryIds = []
	sentQueries = stubConnectionPool(answerQuery)

	// the plan, the admin's pause, and the start, each stubbed
	spyOn(inspectionPlan, "loadEligibleInspectionTopicIds").mockImplementation(
		async (repositories) => new Set(repositories.filter((row) => row.ownerId !== "off-plan").map((row) => row.topicId)),
	)
	spyOn(inspectionPlan, "hasInspectionPlan").mockImplementation(async (userId) => userId !== "off-plan")
	spyOn(startInspectionModule, "startInspection").mockImplementation(async ({ topicId }) => {
		startedTopicIds.push(topicId)
		return startResult
	})

	// the pause and the notice, recorded
	spyOn(inspectionRepositoryPause, "pauseInspectionRepository").mockResolvedValue(true)
	spyOn(inspectionRepositoryPause, "sendInspectionRepositoryNotice").mockImplementation(async ({ deliveryId }) => {
		noticeDeliveryIds.push(deliveryId)
	})
	spyOn(monitoring, "reportError").mockImplementation(() => {})
}

// run the stage at a moment, with a signal that stays live unless a test gives one
export function runScheduledInspectionsStage(
	now = NOW,
	signal = new AbortController().signal,
): ReturnType<typeof startScheduledInspections> {
	return startScheduledInspections({ now, signal, reader: toFakeRepositoryReader() })
}

// the writes of the commit check time
export function toCommitCheckWrites(): SentQuery[] {
	return sentQueries.filter(({ text }) => text.startsWith('update "topic_repositories" set "commit_checked_at"'))
}
