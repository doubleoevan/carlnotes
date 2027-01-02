// tests for the visit event of an offer's page and for the files that the page loads. the event counts once for each
// reader and names nothing of the offer
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import * as authClientModule from "@carlnotes/client/authClient"
import type { TransferPageReader, TransferPageResponse } from "@carlnotes/contracts/topicTransfers"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import * as launchLink from "@/components/common/LaunchLink"
import * as sessionLogo from "@/components/session/SessionLogo"
import * as transferOfferActions from "@/components/topicTransfer/TransferOfferActions"
import * as transferPageHook from "@/hooks/useTransferPage"
import { type HookTestHarness, renderTestHook } from "@/lib/hookTestHarness"
import { TopicTransferPage } from "./TopicTransferPage"

let harness: HookTestHarness<null> | undefined
afterEach(async () => {
	await harness?.close()
	harness = undefined
	configureVisitActions(() => {})
	mock.restore()
})

// an offer of a private repository, which the page doesn't name
const PRIVATE_REPOSITORY_TRANSFER_PAGE: TransferPageResponse = {
	offerOutcome: null,
	senderUsername: "evan",
	offerExpiresAt: "2027-01-30T09:00:00.000Z",
	pageReader: "visitor",
	repositoryAccess: "private",
	repositoryName: null,
	offeredInspections: [],
	ownTopics: [],
}

// mocks the page as one reader sees it, or its loading state without a reader
function mockTransferPage(pageReader: TransferPageReader | null): void {
	spyOn(transferPageHook, "useTransferPage").mockReturnValue({
		transferPage: pageReader ? { ...PRIVATE_REPOSITORY_TRANSFER_PAGE, pageReader } : undefined,
		isLoadFailed: false,
	} as ReturnType<typeof transferPageHook.useTransferPage>)
}

test("a visit of an offer says who reads it, and nothing about the offer", async () => {
	const sentEvents: unknown[] = []
	configureVisitActions((eventName, eventProperties) => sentEvents.push([eventName, eventProperties]))
	spyOn(authClientModule, "authClient").mockReturnValue({
		useSession: () => ({ data: null, isPending: false }),
	} as never)
	spyOn(sessionLogo, "SessionLogo").mockReturnValue(null as never)
	spyOn(launchLink, "LaunchLink").mockReturnValue(null as never)
	spyOn(transferOfferActions, "TransferOfferActions").mockReturnValue(null as never)

	// nothing counts before the offer has loaded
	mockTransferPage(null)
	harness = await renderTestHook(
		() => null,
		() => <TopicTransferPage offerToken="transfer-1" />,
	)
	expect(sentEvents).toEqual([])

	// a visitor counts once, and again as the account that they sign in with
	mockTransferPage("visitor")
	await harness.render()
	await harness.render()
	mockTransferPage("otherUser")
	await harness.render()
	expect(sentEvents).toEqual([
		["visit_topic_transfer_viewed", { reader: "visitor" }],
		["visit_topic_transfer_viewed", { reader: "otherUser" }],
	])
})

// every invite link loads the page's code too, because both pages share the route
test("the page loads neither the Fix Prompt dialog nor the chat", () => {
	const loadedFilePaths = listLoadedFilePaths(join(import.meta.dir, "TopicTransferPage.tsx"))
	expect(loadedFilePaths.some((loadedFilePath) => loadedFilePath.endsWith("/InspectionReportCardRow.tsx"))).toBe(true)
	expect(loadedFilePaths.filter((loadedFilePath) => /FixPrompt|\/components\/chat\//.test(loadedFilePath))).toEqual([])
})

// lists a file of the web app with every file of the app that it loads through static imports
function listLoadedFilePaths(filePath: string, loadedFilePaths: string[] = []): string[] {
	loadedFilePaths.push(filePath)
	const fileImports = new Bun.Transpiler({ loader: "tsx" }).scanImports(readFileSync(filePath, "utf8"))
	for (const { kind, path } of fileImports) {
		if (kind !== "import-statement" || !/^(?:@\/|\.)/.test(path)) {
			continue
		}
		const importedFilePath = Bun.resolveSync(path, dirname(filePath))
		if (/\.tsx?$/.test(importedFilePath) && !loadedFilePaths.includes(importedFilePath)) {
			listLoadedFilePaths(importedFilePath, loadedFilePaths)
		}
	}
	return loadedFilePaths
}
