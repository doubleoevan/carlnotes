import { FULL_PODCAST_EPISODE_MINUTES } from "@carlnotes/contracts/podcastEpisodes"
import { buildChapterPictureVideoPrompt } from "@carlnotes/models/chapterPictureVideo"
import {
	loadPerformanceControlsBlock,
	loadPromptFragment,
	loadSecurityConductBlock,
} from "@carlnotes/models/prompts/fragment"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import { buildContextPrompt } from "@carlnotes/pipeline/attach"
import { buildAgreementPrompt } from "@carlnotes/pipeline/chat/agreement"
import { buildSuggestedReplyPrompt } from "@carlnotes/pipeline/chat/suggestedReply"
import { buildDashboardAiSummaryPrompt, toDashboardAiSummaryLines } from "@carlnotes/pipeline/dashboardAiSummary"
import { buildSearchPrompt } from "@carlnotes/pipeline/ingest/search"
import { buildTopicMemorySearchPrompt } from "@carlnotes/pipeline/ingest/selectTopicMemorySearchQuery"
import { buildInspectionFindingsPrompt } from "@carlnotes/pipeline/inspections/inspectionFindingPrompts"
import {
	buildInspectionChapterPrompt,
	buildInspectionOutlinePrompt,
} from "@carlnotes/pipeline/inspections/inspectionPodcastEpisodePrompts"
import { buildInspectionFindingRecheckPrompt } from "@carlnotes/pipeline/inspections/inspectionRecheckModel"
import { buildInspectionSubjectContinuationPrompt } from "@carlnotes/pipeline/inspections/inspectionSubjectContinuation"
import { buildInspectionFindingRanksPrompt } from "@carlnotes/pipeline/inspections/rankInspectionFindings"
import { buildArchitectureReadPrompt } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import { buildInspectionFieldNotesPrompt } from "@carlnotes/pipeline/inspections/updateInspectionFieldNotes"
import { buildInspectionFindingTitlesPrompt } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { buildPersonalSourcesContextPrompt } from "@carlnotes/pipeline/personalSources/contextPrompt"
import { buildOutlinePrompt, buildSegmentPrompt } from "@carlnotes/pipeline/podcast/generatePodcastEpisodeScript"
import { buildLinkSafetyPrompt, buildScorePrompt } from "@carlnotes/pipeline/review/resourceScoring"
import { buildScanReportPrompt } from "@carlnotes/pipeline/review/summarize"
import { toTopicImagePrompt } from "@carlnotes/pipeline/topicImages/writeTopicImageScene"
import {
	buildTopicMemoryClaimCheckPrompt,
	buildTopicMemorySplitPrompt,
} from "@carlnotes/pipeline/topicMemoryClaimPrompts"
import { buildTopicMemoryDraftPrompt } from "@carlnotes/pipeline/topicMemoryDrafts"
import { buildTopicMemoryReplacementPrompt } from "@carlnotes/pipeline/topicMemoryReplacements"
import { buildTopicPostSummaryPrompt } from "@carlnotes/pipeline/topicPosts/summarizeTopicPost"
import { buildTopicPostDiscussionPrompt } from "@carlnotes/pipeline/topicPosts/topicPostDiscussionScript"
import { TOPIC_VIDEO_IMAGE_FORMAT } from "@carlnotes/pipeline/topicVideo/topicVideoImage"
import { buildUpdatesRecapPrompt } from "@carlnotes/pipeline/updatesRecap"

// write each extracted prompt with sample inputs and report whether the registry served them
export async function writeSamplePrompts(): Promise<[string, boolean][]> {
	// exercise the optional Topic chat search fragment with empty background
	if (!(await loadPromptFragment("chat-search-topic-memories", { topicMemories: "" }))) {
		throw new Error("Empty Topic Memory search prompt")
	}
	// load the prompt that a new Skill starts with
	const skillTopicPrompt = await loadPromptFragment("follow-package-releases", {
		packageDisplayName: "HTTPX",
		languageName: "Python",
		packageName: "httpx",
	})
	if (!skillTopicPrompt) {
		throw new Error("Empty prompt of a new Skill")
	}
	// the single-purpose prompts
	const topicMemoryBackground = await loadPromptFragment("scan-review-topic-memories", { topicMemories: "" })
	const majorReleasePrompt = await loadPromptFragment("scan-review-major-release")
	const resourceScorePrompt = await buildScorePrompt(
		"sample content",
		"sample topic context",
		topicMemoryBackground,
		majorReleasePrompt,
	)
	const linkSafetyPrompt = await buildLinkSafetyPrompt("sample content", "sample topic context")
	const topicMemoryDraftPrompt = await buildTopicMemoryDraftPrompt({
		findings: [
			{ title: "Sample finding", snippet: "Sample evidence", description: "", relevanceScore: 0.9, rating: null },
		],
		neighbors: [],
		scanStartedAt: new Date(),
	})
	const sampleTopicMemory = { text: "The cafe opened and won an award.", factDate: null, person: null }
	const topicMemoryCheckResult = await buildTopicMemoryClaimCheckPrompt([sampleTopicMemory])
	const topicMemorySplitResult = await buildTopicMemorySplitPrompt({
		claim: sampleTopicMemory,
		findings: [{ id: "opening", title: "The cafe opened", snippet: null, description: "The cafe opened." }],
	})
	const topicMemoryReplacementResult = await buildTopicMemoryReplacementPrompt([
		{
			claimType: "runtime",
			earlier: { text: "The festival cut ran 91 minutes.", factDate: "2026-11-01", observedDay: "2026-11-03" },
			newer: {
				text: "The festival cut's corrected runtime is 92 minutes.",
				factDate: "2026-11-01",
				observedDay: "2026-11-04",
			},
		},
	])
	const searchQueryPrompt = await buildSearchPrompt("sample topic context", "sample topic")
	const topicMemorySearchPrompt = await buildTopicMemorySearchPrompt(
		"Coffee",
		["cafe opening"],
		[{ claim: "The cafe opened.", rating: "up", note: "Follow this cafe." }],
	)
	const attachmentContextPrompt = await buildContextPrompt("sample document text")
	const personalSourcesContextResult = await buildPersonalSourcesContextPrompt({
		topic: "Coffee",
		entries: "Synthetic personal sources text",
		hasIncompleteCoverage: false,
	})
	const agreementPrompt = await buildAgreementPrompt("sounds good", "frequency: daily")
	const suggestedReplyResult = await buildSuggestedReplyPrompt({
		chatTurns: [{ question: "I want to follow espresso machines", answer: "How often should I look?" }],
	})
	const updatesRecapResult = await buildUpdatesRecapPrompt({
		topicNames: ["Coffee"],
		subjectTitles: ["Sample"],
	})
	// Exercise the same fenced chart facts as the nightly writer.
	const sampleDashboardSummary = {
		dashboardKind: "topicDashboard",
		topicCount: 1,
		findingCount: 2,
		topicPostCount: 0,
		viewerCount: 3,
	} as const
	const dashboardAiSummaryResult = await buildDashboardAiSummaryPrompt({
		summary: sampleDashboardSummary,
		charts: [toDashboardAiSummaryLines({ summary: sampleDashboardSummary, series: null })],
	})
	const topicPostSummaryResult = await buildTopicPostSummaryPrompt({
		title: "Sample post",
		html: "<p>Sample post text.</p>",
	})
	const topicPostDiscussionResult = await buildTopicPostDiscussionPrompt({
		title: "Sample post",
		html: "<p>Sample post text.</p>",
		authorUsername: "sample-author",
		comments: [{ username: "sample-reader", body: "A sample comment." }],
		hint: "a sample note",
	})

	// a link Topic Post's summary and discussion read a sample article, its site, and the author's note
	const sampleLinkPage = {
		linkUrl: "https://example.com/sample-article",
		pageText: "Sample article text.",
	}
	const linkTopicPostSummaryResult = await buildTopicPostSummaryPrompt({
		kind: "link",
		title: "Sample article",
		html: "<p>A sample note.</p>",
		linkUrl: sampleLinkPage.linkUrl,
		pageText: sampleLinkPage.pageText,
		topicName: "sample topic",
		topicPrompt: "sample topic context",
	})
	const linkTopicPostDiscussionResult = await buildTopicPostDiscussionPrompt({
		title: "Sample article",
		html: "<p>A sample note.</p>",
		authorUsername: "sample-author",
		comments: [],
		linkPage: sampleLinkPage,
	})

	// the report prompt renders over a minimal sample scan
	const sampleTopicFinding = {
		title: "Sample",
		url: "https://a.test",
		relevanceScore: 0.9,
		relevanceExplanation: "note",
		isNew: true,
	}
	const scanReportPrompt = await buildScanReportPrompt({
		topicName: "sample topic",
		topicContext: "sample topic context",
		date: "January 1, 2026",
		// a single kept finding with zeroed drop totals
		reviewOutcome: {
			keptFindings: [sampleTopicFinding],
			filteredCounts: {
				"duplicate content": 0,
				"near-duplicate": 0,
				"below relevance threshold": 0,
				"unsafe content": 0,
				"no text to score": 0,
			},
			deferredCount: 0,
			failedCount: 0,
		},
		// one healthy source and an untouched budget
		scannedSources: [{ sourceKind: "rss", status: "ok" }],
		budget: {
			spentDollars: 0,
			limitExemptDollars: 0,
			reservedDollars: 0,
			limitDollars: 0.5,
			stageCosts: { ingestion: 0, embedding: 0, fetch: 0, scoringCheap: 0, scoringPremium: 0 },
			maxScoredResources: 25,
			fetchCounts: { reusedCount: 0, revalidatedCount: 0, fetchedCount: 0 },
			modelCallWaitDeadlineAt: null,
		},
	})

	// the podcast episode's outline prompt and segment prompt, over one sample finding in a one-segment outline
	const samplePodcastEpisodeFinding = {
		findingId: "finding-1",
		title: "Sample CarlNotes release",
		sourceHost: "a.test",
		snippet: "sample summary",
		relevanceExplanation: "note",
		content: "sample content",
	}
	const podcastEpisodeScriptInput = {
		topicName: "sample topic",
		topicPrompt: "sample topic prompt",
		podcastEpisodeFindings: [samplePodcastEpisodeFinding],
		maxMinutes: FULL_PODCAST_EPISODE_MINUTES,
	}
	const docsBlock = "Sample public guide excerpt."
	const podcastEpisodeOutlinePrompt = await buildOutlinePrompt({ ...podcastEpisodeScriptInput, docsBlock })
	const sampleOutline = {
		docsBlock,
		title: "Sample episode",
		description: "A sample.",
		segments: [{ theme: "sample", chapters: [{ findingId: "finding-1", minutes: 2 }] }],
	}
	const podcastEpisodeSegmentPrompt = await buildSegmentPrompt({
		...podcastEpisodeScriptInput,
		outline: sampleOutline,
		segmentIndex: 0,
	})

	// an Inspection's finding pass, architecture read, and recheck, over one sample file and one sample finding
	const inspectionFindingsResult = await buildInspectionFindingsPrompt(["apps/api"])
	const sampleInspectionFinding = {
		filePath: "apps/api/orders.ts",
		symbolName: "listOrders",
		findingType: "nPlusOneQuery" as const,
		startLine: 1,
		endLine: 3,
		focusLine: 2,
		mechanism: "Reads each order's customer in its own query.",
		fix: "Read the customers in one query.",
		impact: "high" as const,
		severity: "critical" as const,
		isOnHotPath: true,
		subject: "databaseQueries" as const,
		fixEffort: "small" as const,
		fixSketch: null,
		fingerprint: "sample",
	}
	const sampleFieldNote = "Order lists are read in apps/api/orders.ts through one query per page."
	const architectureReadResult = await buildArchitectureReadPrompt({
		inspectionKind: "performance",
		repository: { githubRepositoryId: 1, visibility: "public" },
		treeEntries: [{ path: "apps/api/orders.ts", size: 120 }],
		snapshotFiles: new Map([["apps/api/package.json", '{ "name": "api" }']]),
		findings: [sampleInspectionFinding],
		riskPlaces: [{ path: "apps/api/orders.ts", description: "a sample risk" }],
		fieldNotes: [sampleFieldNote],
	})
	const findingRecheckResult = await buildInspectionFindingRecheckPrompt({
		inspectionKind: "performance",
		finding: sampleInspectionFinding,
		symbolLines: { ranges: [{ startLine: 1, endLine: 1 }], text: "export function listOrders() {}", isCut: false },
	})

	// an inspection podcast episode's outline prompt and its finding chapter's prompt, over the sample finding
	const inspectionScriptInput = {
		inspectionKind: "performance" as const,
		repositoryName: "sample-owner/sample-repository",
		architecture: {
			components: [{ name: "Order API", role: "serves orders", filePaths: ["apps/api/orders.ts"] }],
			edges: [],
			groups: [{ name: "Backend", componentNames: ["Order API"] }],
			riskPlaces: [],
		},
		plan: {
			chapters: [{ chapterKind: "finding" as const, minutes: 5, inspectionFindingId: "inspection-finding-1" }],
			counts: null,
			leftOutModulePaths: [],
			riskPlaces: [],
			dismissedMentionFindingIds: [],
			leftOutFindingCount: 0,
		},
		inspectionFindings: [
			{
				...sampleInspectionFinding,
				inspectionFindingId: "inspection-finding-1",
				status: "open" as const,
				note: null,
				isNew: true,
			},
		],
		fieldNotes: [sampleFieldNote],
	}
	const inspectionOutlineResult = await buildInspectionOutlinePrompt(inspectionScriptInput)
	const inspectionChapterResult = await buildInspectionChapterPrompt({
		...inspectionScriptInput,
		outline: { title: "Sample", description: "A sample.", chapterTitles: ["Orders"] },
		chapterIndex: 0,
	})

	// an Inspection's field notes prompt, over the sample finding, a dismissed one, the sample field note with a rater's
	// thumbs-down note, and a rejected field note
	const inspectionFieldNotesInput = {
		repositoryName: inspectionScriptInput.repositoryName,
		architecture: inspectionScriptInput.architecture,
		findings: [{ ...sampleInspectionFinding, status: "open" as const }],
		dismissedFindings: [
			{
				...sampleInspectionFinding,
				issueDismissalReason: "wontFix" as const,
				note: null,
				dismissedAt: new Date("2026-12-01"),
			},
		],
		fieldNotes: [
			{
				id: "field-note-1",
				text: sampleFieldNote,
				correction: null,
				feedback: [{ rating: "down" as const, note: "Order lists read two pages at once." }],
			},
		],
		rejectedFieldNotes: ["Orders are cached in Redis."],
	}
	const inspectionFieldNotesResult = await buildInspectionFieldNotesPrompt({
		...inspectionFieldNotesInput,
		inspectionKind: "performance",
	})

	// the finding titles prompt over the sample finding
	const inspectionFindingTitlesResult = await buildInspectionFindingTitlesPrompt({
		inspectionKind: "performance",
		inspectionFindings: [{ ...sampleInspectionFinding, id: "finding-1" }],
	})

	// a Security inspection's finding pass, recheck, field notes, and titles over a Security copy of the sample finding,
	// each but the recheck with the Security conduct rule spliced
	const sampleSecurityInspectionFinding = {
		...sampleInspectionFinding,
		findingType: "queryInjection" as const,
		subject: "injection" as const,
	}
	const securityInspectionFindingsResult = await buildInspectionFindingsPrompt(["apps/api"], "security")
	const securityFindingRecheckResult = await buildInspectionFindingRecheckPrompt({
		inspectionKind: "security",
		finding: sampleSecurityInspectionFinding,
		symbolLines: { ranges: [{ startLine: 1, endLine: 1 }], text: "export function searchOrders() {}", isCut: false },
	})
	const securityInspectionFieldNotesResult = await buildInspectionFieldNotesPrompt({
		...inspectionFieldNotesInput,
		inspectionKind: "security",
		findings: [{ ...sampleSecurityInspectionFinding, status: "open" }],
	})
	const securityInspectionFindingTitlesResult = await buildInspectionFindingTitlesPrompt({
		inspectionKind: "security",
		inspectionFindings: [{ ...sampleSecurityInspectionFinding, id: "finding-1" }],
	})
	const [
		securityConductBlock,
		performanceControlsBlock,
		performanceSeverityBlock,
		fixGuidanceBlock,
		serverPlaceholderExplanation,
	] = await Promise.all([
		loadSecurityConductBlock("security"),
		loadPerformanceControlsBlock("performance"),
		loadPromptFragment("inspection-performance-severity"),
		loadPromptFragment("inspection-fix-guidance"),
		loadPromptFragment("inspection-server-placeholders"),
	])

	// the reminder a finding pass session gets when it ends with a sample file unread
	const inspectionSubjectContinuationResult = await buildInspectionSubjectContinuationPrompt({
		subjectName: "Database queries",
		unreadPaths: ["apps/api/orders.ts"],
		scopeFileCount: 2,
	})

	// the finding ranks prompt over the sample finding, titled
	const inspectionFindingRanksResult = await buildInspectionFindingRanksPrompt({
		inspectionKind: "performance",
		findings: [{ ...sampleInspectionFinding, id: "finding-1", title: "Each order runs its own customer query" }],
	})

	// report whether the registry actually served this run's prompts, or the worker ran on the bundled Markdown alone
	const servedFromRegistry = [
		resourceScorePrompt,
		linkSafetyPrompt,
		topicMemoryDraftPrompt,
		topicMemoryCheckResult,
		topicMemorySplitResult,
		topicMemoryReplacementResult,
		searchQueryPrompt,
		topicMemorySearchPrompt,
		attachmentContextPrompt,
		agreementPrompt,
		suggestedReplyResult,
		updatesRecapResult,
		dashboardAiSummaryResult,
		topicPostSummaryResult,
		topicPostDiscussionResult,
		scanReportPrompt,
		podcastEpisodeOutlinePrompt,
		podcastEpisodeSegmentPrompt,
		inspectionFindingsResult,
		architectureReadResult,
		findingRecheckResult,
		inspectionOutlineResult,
		inspectionChapterResult,
		inspectionFieldNotesResult,
		inspectionFindingTitlesResult,
		inspectionFindingRanksResult,
		securityInspectionFindingsResult,
		securityFindingRecheckResult,
		securityInspectionFieldNotesResult,
		securityInspectionFindingTitlesResult,
		inspectionSubjectContinuationResult,
	].some((samplePrompt) => samplePrompt.registryPrompt && !samplePrompt.registryPrompt.isFallback)
	console.log(`registry serving  : ${servedFromRegistry ? "prompts served from Langfuse" : "bundled markdown only"}`)

	// each prompt renders to a non-empty string
	const samplePromptTexts: [string, string][] = [
		["score prompt", resourceScorePrompt.prompt],
		["link safety prompt", linkSafetyPrompt.prompt],
		["topic memory draft prompt", topicMemoryDraftPrompt.prompt],
		["topic memory claim check prompt", topicMemoryCheckResult.prompt],
		["topic memory split prompt", topicMemorySplitResult.prompt],
		["topic memory replacement prompt", topicMemoryReplacementResult.prompt],
		["search prompt", searchQueryPrompt.prompt],
		["topic memory search selection", topicMemorySearchPrompt.prompt],
		["attachment context prompt", attachmentContextPrompt.prompt],
		["Personal sources context prompt", personalSourcesContextResult.prompt],
		["agreement check prompt", agreementPrompt.prompt],
		["suggested reply prompt", suggestedReplyResult.prompt],
		["updates recap prompt", updatesRecapResult.prompt],
		["dashboard AI summary prompt", dashboardAiSummaryResult.prompt],
		["topic post summary prompt", topicPostSummaryResult.prompt],
		["topic post discussion prompt", topicPostDiscussionResult.prompt],
		["link topic post summary prompt", linkTopicPostSummaryResult.prompt],
		["link topic post discussion prompt", linkTopicPostDiscussionResult.prompt],
		["scan report prompt", scanReportPrompt.prompt],
		["episode outline prompt", podcastEpisodeOutlinePrompt.prompt],
		["episode segment prompt", podcastEpisodeSegmentPrompt.prompt],
		["inspection findings prompt", inspectionFindingsResult.prompt],
		["inspection architecture read prompt", architectureReadResult.prompt],
		["inspection finding recheck prompt", findingRecheckResult.prompt],
		["inspection podcast episode outline prompt", inspectionOutlineResult.prompt],
		["inspection podcast episode chapter prompt", inspectionChapterResult.prompt],
		["inspection field notes prompt", inspectionFieldNotesResult.prompt],
		["inspection finding titles prompt", inspectionFindingTitlesResult.prompt],
		["inspection finding ranks prompt", inspectionFindingRanksResult.prompt],
		["Security inspection findings prompt", securityInspectionFindingsResult.prompt],
		["Security inspection finding recheck prompt", securityFindingRecheckResult.prompt],
		["Security inspection field notes prompt", securityInspectionFieldNotesResult.prompt],
		["Security inspection finding titles prompt", securityInspectionFindingTitlesResult.prompt],
		["inspection subject continuation prompt", inspectionSubjectContinuationResult.prompt],
	]
	const builtPromptChecks = samplePromptTexts.flatMap(([samplePromptLabel, samplePromptText]): [string, boolean][] => [
		[`${samplePromptLabel} renders`, samplePromptText.length > 0],
		[`${samplePromptLabel} fences its untrusted inputs`, toUntrustedFences(samplePromptText).length > 0],
		// the fence closes above the final line, so a prompt ending on a closing tag ends on a value
		[`${samplePromptLabel} restates the task last`, !samplePromptText.trimEnd().endsWith(">")],
	])

	// the film image prompt is a scene with the film house style after it, which takes no untrusted input
	const sampleScene = "a sample scene"
	const topicVideoImagePrompt = await toTopicImagePrompt(sampleScene, TOPIC_VIDEO_IMAGE_FORMAT.stylePromptName)
	const animationPrompt = await buildChapterPictureVideoPrompt("foliage", "100, 200, 350, 400")
	return [
		...builtPromptChecks,
		[
			"the Performance finder and recheck share the control checks",
			performanceControlsBlock.length > 0 &&
				[inspectionFindingsResult, findingRecheckResult].every(({ prompt: inspectionPromptText }) =>
					inspectionPromptText.includes(performanceControlsBlock),
				),
		],
		[
			"the Performance finder and recheck share the severity rule",
			performanceSeverityBlock.length > 0 &&
				[inspectionFindingsResult, findingRecheckResult].every(({ prompt: inspectionPromptText }) =>
					inspectionPromptText.includes(performanceSeverityBlock),
				),
		],
		[
			"the fix guidance fragment has no unresolved placeholders",
			fixGuidanceBlock.length > 0 && !fixGuidanceBlock.includes("{{"),
		],
		[
			"the explanation of the server placeholders names both kinds of placeholder",
			["`private-server-`", "`path-`"].every((placeholderStart) =>
				serverPlaceholderExplanation.includes(placeholderStart),
			),
		],
		[
			"episode guide excerpts render",
			podcastEpisodeOutlinePrompt.prompt.includes(docsBlock) && podcastEpisodeSegmentPrompt.prompt.includes(docsBlock),
		],
		[
			"Security inspection prompts splice the Security conduct rule",
			securityConductBlock.length > 0 &&
				[
					securityInspectionFindingsResult,
					securityInspectionFieldNotesResult,
					securityInspectionFindingTitlesResult,
				].every(({ prompt: securityPromptText }) => securityPromptText.includes(securityConductBlock)),
		],
		["film image prompt renders", topicVideoImagePrompt.trim().length > sampleScene.length],
		[
			"film animation prompt renders",
			animationPrompt.includes("foliage") && animationPrompt.includes("100, 200, 350, 400"),
		],
	]
}
