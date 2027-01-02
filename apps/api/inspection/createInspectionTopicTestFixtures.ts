// the inspection Topic create tests' fixtures: a fake repository reader, the stubbed connection pool, the gate, limit,
// and start spies, and a signed-in user's preview or create with the writes it sent
import { mock, spyOn } from "bun:test"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import * as dispatchInspection from "@carlnotes/pipeline/inspections/dispatchInspection"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import * as inspectionStartChecks from "@carlnotes/pipeline/inspections/inspectionStartChecks"
import {
	type RepositoryMetadata,
	RepositoryReadError,
	type RepositoryReader,
} from "@carlnotes/pipeline/inspections/repositoryReader"
import { SHOP_REPOSITORY, toFolderFiles } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import * as topicImageRenders from "@carlnotes/pipeline/topicImages/topicImageRenders"
import * as moderation from "../moderation"
import * as termsAcceptance from "../termsAcceptance"
import { toSignedInApp } from "../testSession"
import { inspectionsRoute } from "./inspectionsRoute"

// the repository every request names
export const REPOSITORY_URL = "https://github.com/acme/shop"

// a repository of 14,800,000 inspectable bytes in two workspace members
export const SHOP_TREE = [...toFolderFiles("apps/api", 3_000_000), ...toFolderFiles("apps/web", 11_800_000)]

// what one test's requests run against. a user of its own for each test, so no test or rerun inside a minute is over
// the tool callers' rate limit
type StubbedInspectionTopicCreate = {
	userId: string
	// what the reader returns and each read it was asked, and the queries the stubbed pool was sent
	repository: RepositoryMetadata | RepositoryReadError
	tree: { path: string; size: number }[]
	readerCalls: string[]
	sentQueries: SentQuery[]
	duplicateRows: unknown[][]
	failingInsertTable: string | null
	ownerPlan: string | null
	// the spies each test may change
	gateSpy: ReturnType<typeof spyOn<typeof authorization, "isAllowed">>
	topicsRemainingSpy: ReturnType<typeof spyOn<typeof authorization, "topicsRemaining">>
	repositoryLimitSpy: ReturnType<typeof spyOn<typeof inspectionPlan, "isOverRepositoryLimit">>
	startCheckSpy: ReturnType<typeof spyOn<typeof inspectionStartChecks, "checkInspectionStart">>
	reserveSpy: ReturnType<typeof spyOn<typeof dispatchInspection, "reserveAndStartInspection">>
}

// the test's stubs, which stubCreateInspectionTopic fills before each test
export const stubbedInspectionTopicCreate = {} as StubbedInspectionTopicCreate

/**
 * Returns a reader that serves the test's repository and tree, and records each read.
 */
export function toFakeReader(): RepositoryReader {
	// the reads the create asks
	const fakeReader = {
		readRepository: async () => {
			stubbedInspectionTopicCreate.readerCalls.push("readRepository")
			if (stubbedInspectionTopicCreate.repository instanceof RepositoryReadError) {
				throw stubbedInspectionTopicCreate.repository
			}
			return stubbedInspectionTopicCreate.repository
		},
		readDefaultBranchCommit: async () => {
			stubbedInspectionTopicCreate.readerCalls.push("readDefaultBranchCommit")
			return "abc1234"
		},
		listTree: async () => {
			stubbedInspectionTopicCreate.readerCalls.push("listTree")
			return stubbedInspectionTopicCreate.tree
		},
		readFiles: async () => {
			stubbedInspectionTopicCreate.readerCalls.push("readFiles")
			return new Map([["package.json", JSON.stringify({ workspaces: ["apps/*"] })]])
		},
	}
	return fakeReader as unknown as RepositoryReader
}

/**
 * Stubs a user on the plan with Topics and repositories left, a public repository, and a start that passes.
 */
export function stubCreateInspectionTopic(): void {
	// a new user, the shop repository and tree, and no reads, duplicates, failing insert, or named plan
	stubbedInspectionTopicCreate.userId = `inspector-${crypto.randomUUID()}`
	stubbedInspectionTopicCreate.repository = SHOP_REPOSITORY
	stubbedInspectionTopicCreate.tree = SHOP_TREE
	stubbedInspectionTopicCreate.readerCalls = []
	stubbedInspectionTopicCreate.duplicateRows = []
	stubbedInspectionTopicCreate.failingInsertTable = null
	stubbedInspectionTopicCreate.ownerPlan = null

	// the reader serves the test's repository and tree, and records each read
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockImplementation(toFakeReader)

	// the pool: the duplicate check, the inspections row's id, and an insert that fails for a test that asks
	stubbedInspectionTopicCreate.sentQueries = stubConnectionPool(({ text }) => {
		const { failingInsertTable, duplicateRows, ownerPlan } = stubbedInspectionTopicCreate
		if (failingInsertTable && text.startsWith(`insert into "${failingInsertTable}"`)) {
			throw Object.assign(new Error("duplicate key value"), { code: "23505" })
		}

		// the duplicate check's rows, the owner's access row for a test that names a plan, and the inspections row's id
		if (text.startsWith('select "topic_id" from "topic_repositories"')) {
			return duplicateRows
		}
		if (ownerPlan && text.includes('from "users"')) {
			return [["user", ownerPlan, null, null, null]]
		}
		return text.startsWith('insert into "inspections"') ? [["inspection-1"]] : []
	})

	// the gate, the limits, and the start's refusals pass, and the start starts
	spyOn(termsAcceptance, "hasAcceptedCurrentTerms").mockResolvedValue(true)
	spyOn(moderation, "toObjectionableCategory").mockResolvedValue(null)
	stubbedInspectionTopicCreate.gateSpy = spyOn(authorization, "isAllowed").mockResolvedValue(true)
	stubbedInspectionTopicCreate.topicsRemainingSpy = spyOn(authorization, "topicsRemaining").mockResolvedValue(3)
	stubbedInspectionTopicCreate.repositoryLimitSpy = spyOn(inspectionPlan, "isOverRepositoryLimit").mockResolvedValue(
		false,
	)
	stubbedInspectionTopicCreate.startCheckSpy = spyOn(inspectionStartChecks, "checkInspectionStart").mockResolvedValue(
		null,
	)
	stubbedInspectionTopicCreate.reserveSpy = spyOn(dispatchInspection, "reserveAndStartInspection").mockResolvedValue({
		status: "started",
		inspectionId: "inspection-1",
	})
	spyOn(topicImageRenders, "startTopicImageRender").mockResolvedValue(undefined as never)
}

/**
 * Puts the connection pool and the spies back.
 */
export function restoreCreateInspectionTopic(): void {
	restoreConnectionPool()
	mock.restore()
}

/**
 * Sends a preview or a create by the test's user, and returns its status and body.
 */
export async function postInspectionTopic(
	path: "/inspection-topics" | "/inspection-topics/preview",
	payload: Record<string, unknown>,
): Promise<[number, unknown]> {
	const response = await toSignedInApp(inspectionsRoute, stubbedInspectionTopicCreate.userId).request(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ repositoryUrl: REPOSITORY_URL, inspectionKind: "performance", ...payload }),
	})
	return [response.status, await response.json()]
}

/**
 * Returns whether a query wrote a Topic, an Inspection Repository, or an Inspection.
 */
export function hasWrittenInspectionTopic(): boolean {
	const writtenTables = ['insert into "topics"', 'insert into "topic_repositories"', 'insert into "inspections"']
	return stubbedInspectionTopicCreate.sentQueries.some((sentQuery) =>
		writtenTables.some((writtenTable) => sentQuery.text.startsWith(writtenTable)),
	)
}
