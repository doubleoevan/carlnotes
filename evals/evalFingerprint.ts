import { existsSync, readFileSync } from "node:fs"
import { calibration, manualSuites, promptCoverage, promptfooSuites } from "./promptCoverage"

const pipeline = "packages/pipeline/"
const chatInputs = [
	"chat/chatPrompts.ts",
	"chat/chatMessages.ts",
	"chat/index.ts",
	"chat/chatReplyParts.ts",
	"chat/search.ts",
]
const topicMemoryInputs = [
	"selectTopicMemories.ts",
	"topicMemoryEvidence.ts",
	"packages/db/topicMemorySelection.ts",
	"packages/db/topicMemories.ts",
	"packages/db/topicMemoryGroups.ts",
	"packages/db/contentFilters.ts",
	"packages/db/topicPermissions.ts",
	"packages/db/personalSourcesAuthority.ts",
	"packages/contracts/topicMemoryWork.ts",
]
const topicMemoryChatInputs = [
	...topicMemoryInputs,
	"chat/retrieve.ts",
	"chat/retrieveFindings.ts",
	"chat/retrieveDocs.ts",
	"chat/topicMemoryContext.ts",
	"chat/topicMemoryAccess.ts",
	"chat/topicMemoryHistory.ts",
	"chat/topicMemoryDates.ts",
	"chat/topicMemoryAnswers.ts",
	"chat/searchTopicMemories.ts",
	"chat/chatTurnCost.ts",
	"chat/chatRetrievalLimits.ts",
	"apps/api/chat/chatTurnAnswer.ts",
	"apps/api/chat/chatTurnStream.ts",
	"apps/api/chat/chatTurnSave.ts",
	"apps/api/chat/chatSpendRows.ts",
	"apps/api/chat/privateChat.ts",
	"apps/api/chat/chatTurns.ts",
]
const scanReviewTopicMemoryInputs = [
	...topicMemoryInputs,
	"topicMemoryPrompt.ts",
	"review/resourceTopicMemories.ts",
	"review/topicContext.ts",
	"review/maxTopicFindings.ts",
	"review/scorePolicy.ts",
	"packages/models/scanBudget.ts",
	"review/index.ts",
	"review/score.ts",
	"review/resourceScoring.ts",
]
const chatActionInputs = [
	...chatInputs,
	"chat/agreement.ts",
	"apps/api/tool/chatTools.ts",
	"apps/api/chat/chatProposals.ts",
]
const writerInputsBySuite: Record<string, string[]> = {
	"inspection-findings": [
		"inspections/inspectionSkillInputs.ts",
		"inspections/inspectionSkillPlan.ts",
		"inspections/inspectionSkillPrompts.ts",
		"inspections/inspectionSkillAnswers.ts",
		"inspections/reviewInspectionSkills.ts",
		"inspections/inspectionSkillTurn.ts",
		"inspections/inspectionSkillMetadata.ts",
		"inspections/inspectionSkillHistory.ts",
		"packages/db/packageSkills.ts",
		"packages/contracts/inspectionSkills.ts",
	],
	"package-skills": [
		"packages/contracts/packageSkills.ts",
		"packages/models/skillEntryWriter.ts",
		"packageSkills/proposeSkillEntries.ts",
		"packageSkills/skillMigrationAdvice.ts",
		"packageSkills/skillGuideSources.ts",
		"packageSkills/skillGuideReads.ts",
		"packageSkills/skillGuideSections.ts",
		"packageSkills/skillWriterResponse.ts",
		"packageSkills/renderSkillFiles.ts",
		"packageSkills/skillAdviceChecks.ts",
		"packageSkills/skillPackageReleases.ts",
		"packageSkills/languageSkillChecks.ts",
		"packageSkills/skillEvidenceRules.ts",
		"inspections/packageVersions.ts",
		"crates/source-reader/src/main.rs",
	],
	"suggested-replies": [
		"chat/chatPrompts.ts",
		"packages/contracts/topicPayloads.ts",
		"chat/suggestedReply.ts",
		"packages/contracts/suggestedReplies.ts",
	],
	"new-topic-chat": [
		"chat/topicEditReply.ts",
		"chat/draftEditReply.ts",
		"packages/contracts/chatMentions.ts",
		"packages/contracts/chatTurns.ts",
		"packages/contracts/scheduleLabels.ts",
		"packages/contracts/topics.ts",
		"apps/api/team/defaultTeam.ts",
		"apps/api/tool/topicTools.ts",
		"apps/api/tool/topicDraftTools.ts",
		...chatActionInputs,
		"apps/api/tool/newTopicChatTools.ts",
		"packages/contracts/topicPayloads.ts",
		"packages/server/podcastEpisodeSettings.ts",
	],
	"topic-chat-tools": [
		"chat/topicEditReply.ts",
		"packages/contracts/chatTurns.ts",
		...topicMemoryChatInputs,
		"apps/api/chat/roomQuestion.ts",
		"apps/api/tool/topicEditSaves.ts",
		"apps/api/tool/topicTools.ts",
		"packages/contracts/chatMentions.ts",
		"packages/contracts/topicPayloads.ts",
		...chatActionInputs,
		"apps/api/chat/roomTurns.ts",
	],
	"team-chat": ["apps/api/tool/chatTools.ts", ...chatInputs, "chat/retrieveTeam.ts"],
	"topic-chat": [...chatInputs, ...topicMemoryChatInputs],
	"review-pipeline": scanReviewTopicMemoryInputs,
	"podcast-chat": [
		"chat/podcastReply.ts",
		...chatInputs,
		"chat/podcastEpisodeQuestionPrompt.ts",
		"podcast/podcastEpisodeHosts.ts",
	],
	"topic-post-chat": [...chatInputs, "chat/topicPostQuestionPrompt.ts"],
	"personal-sources-scoring": [
		...scanReviewTopicMemoryInputs,
		"personalSources/scoreResource.ts",
		"packages/db/personalSourcesContext.ts",
	],
	"personal-sources-context": ["personalSources/contextWriter.ts"],
	"text-moderation": ["packages/models/moderation.ts", "packages/contracts/moderation.ts"],
	"topic-memory-search": [
		"packages/contracts/topicMemories.ts",
		"topicMemoryEvidence.ts",
		"topicMemorySubjects.ts",
		"ingest/selectTopicMemorySearchQuery.ts",
		"topicMemorySearch.ts",
	],
	"search-queries": ["ingest/search.ts"],
	"source-suggestions": ["suggest.ts", "suggestedSourceChecks.ts", "packages/contracts/sources.ts"],
	"updates-recap": ["updatesRecap.ts"],
	"scan-report": ["review/summarize.ts", "review/track.ts"],
	"topic-post-summary": [
		"topicPosts/summarizeTopicPost.ts",
		"topicPosts/topicPostSummaries.ts",
		"topicPosts/pageTextRuns.ts",
		"packages/contracts/topicPosts.ts",
	],
	"topic-post-discussion": ["topicPosts/topicPostDiscussionScript.ts", "packages/contracts/topicPosts.ts"],
	"podcast-episode-script": ["podcast/*Script*.ts", "podcast/podcastEpisode*.ts", "packages/contracts/podcast*.ts"],
	"dashboard-ai-summary": [
		"*ashboard*Summary*.ts",
		"packages/models/inspectionModelAliases.ts",
		"packages/contracts/*ashboard*.ts",
		"packages/models/modelCallRetry.ts",
	],
	"attachment-summaries": [
		"attach*.ts",
		"chunk.ts",
		"packages/contracts/topics.ts",
		"apps/worker/workflows/processAttachmentActivities.ts",
		"packages/contracts/attachment*.ts",
		"assets/fonts/Karla-*.ttf",
	],
	"inspection-field-notes": [
		"packages/contracts/inspectionProviders.ts",
		"packages/models/inspectionModelCalls.ts",
		"inspections/updateInspectionFieldNotes.ts",
		"packages/models/inspectionModelAliases.ts",
		"packages/models/inspectionModelRouting.ts",
	],
	"topic-matching": ["personalSources/topicRelevance.ts"],
}
const shared = [
	"evals/evalHarness.ts",
	"evals/evalSpend.ts",
	"evals/evalMeter.ts",
	"evals/evalPrivate.ts",
	"evals/evalLabels.ts",
	"evals/evalResults.ts",
]
const modelFiles = [
	"packages/models/models.ts",
	"packages/models/privateModelOptions.ts",
	"packages/models/prompts/write.ts",
	"packages/models/prompts/fragment.ts",
	"packages/models/prompts/currentDayContext.ts",
	"packages/models/prompts/topicMemoryBackground.ts",
	"packages/contracts/enums.ts",
]
export const suiteDirectory = (name: string): string =>
	name === "personal-sources-scoring" ? "personal-sources-context" : name

function expand(patterns: string[]): string[] {
	// preserve paths for missing inputs so deletion changes identity
	return patterns.flatMap((pattern) =>
		pattern.includes("*")
			? [...new Bun.Glob(pattern).scanSync(".")].filter((path) => !path.includes(".test."))
			: [pattern],
	)
}

// Resolve manual writers with the same package and crate paths used for fingerprints.
function declaredWriterFiles(suiteName: string): string[] {
	return expand(
		(writerInputsBySuite[suiteName] ?? []).map((writerInputPath) =>
			/^(packages|apps|crates)\//.test(writerInputPath) ? writerInputPath : pipeline + writerInputPath,
		),
	)
}

export function manualWriterFiles(suiteName: string): string[] {
	return manualSuites.includes(suiteName) ? declaredWriterFiles(suiteName) : []
}

export function suiteInputs(suiteName: string): { writer: string[]; checks: string[]; shared: string[] } {
	// split writer code from cases and grading logic
	const promptTemplatePaths = Object.entries(promptCoverage)
		.filter(([, promptSuiteNames]) => Array.isArray(promptSuiteNames) && promptSuiteNames.includes(suiteName))
		.map(([promptFileName]) => `packages/models/prompts/${promptFileName}.md`)
	const suiteDirectoryPath = `evals/${suiteDirectory(suiteName)}`
	const suiteFilePaths = expand([`${suiteDirectoryPath}/*.ts`])
	// Count production providers as writer inputs even when they live beside a grader.
	const writerInputPaths = declaredWriterFiles(suiteName)
	const providerPaths = suiteFilePaths.filter((suiteFilePath) => suiteFilePath.endsWith("Providers.ts"))
	const suiteCheckPaths = suiteFilePaths.filter((suiteFilePath) => !providerPaths.includes(suiteFilePath))
	if (suiteName === "package-skills") {
		suiteCheckPaths.push(...expand(["evals/package-skills/fixtures/*.txt"]))
	}
	// include the actual shared rubric modules in calibration
	if (suiteName === calibration) {
		suiteCheckPaths.push(...expand(["evals/*/*Rubrics.ts"]))
	}
	// track the shared deployment name as a grading input
	if (suiteName === "dashboard-ai-summary" || suiteName === calibration) {
		suiteCheckPaths.push("packages/models/models.ts")
	}
	if (suiteName.startsWith("topic-post-")) {
		suiteCheckPaths.push("evals/linkTopicPostArticles.ts")
	}
	// follow the chat material reused by tool and post cases
	if (suiteName === "topic-post-chat" || suiteName === "topic-chat-tools") {
		suiteCheckPaths.push("evals/topic-chat/topicChatCases.ts")
	}
	if (suiteName === "topic-chat-tools") {
		suiteCheckPaths.push("evals/review-pipeline/images/topic-instruction.png")
	}
	return {
		writer: [
			...promptTemplatePaths,
			...writerInputPaths,
			...providerPaths,
			...(suiteName === calibration ? [] : modelFiles),
		],
		checks: [...suiteCheckPaths, "evals/evalChecks.ts", "evals/evalReplies.ts"],
		shared,
	}
}

function hash(value: unknown): string {
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex")
}
function digest(paths: string[]): string {
	return hash(
		[...new Set(paths)]
			.sort()
			.map((path) => [
				path,
				existsSync(path) ? new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex") : null,
			]),
	)
}

export type Fingerprints = { writerFingerprint: string; graderFingerprint: string; suiteFingerprint: string }
export function compareInputs(
	saved: Partial<Fingerprints>,
	current: Fingerprints,
): "unverified" | "writer changed" | "grading changed" | "current" | "earlier test runner" {
	if (!saved.writerFingerprint || !saved.graderFingerprint || !saved.suiteFingerprint) {
		return "unverified"
	}
	// separate writer changes from changed judgments
	if (saved.writerFingerprint !== current.writerFingerprint) {
		return "writer changed"
	}
	if (saved.suiteFingerprint !== current.suiteFingerprint) {
		return "grading changed"
	}
	return saved.graderFingerprint === current.graderFingerprint ? "current" : "earlier test runner"
}

type ModelRoute = Record<string, unknown> & { model: string }
export function modelRoutes(): Map<string, ModelRoute> {
	// retain only public route settings, never credentials or proxy environment values
	const config = Bun.YAML.parse(readFileSync("litellm-config.yaml", "utf8")) as {
		model_list: { model_name: string; litellm_params: ModelRoute }[]
	}
	return new Map(
		config.model_list.map((row) => {
			const { model, reasoning_effort, max_tokens, temperature, top_p, extra_body } = row.litellm_params
			return [row.model_name, { model, reasoning_effort, max_tokens, temperature, top_p, extra_body }] as const
		}),
	)
}

// keep model and schema dependency upgrades separate from unrelated lockfile churn
export function modelLibraries(packages: Record<string, [string, ...unknown[]]>): string[] {
	return Object.entries(packages)
		.filter(([key]) =>
			/^(?:(?:packages\/(?:models|pipeline|contracts)|ai|@ai-sdk\/[^/]+)\/)*(?:ai|@ai-sdk\/[^/]+|zod)$/.test(key),
		)
		.map(([key, [version]]) => `${key}=${version}`)
		.sort()
}

export function fingerprints(name: string, writers: string[], grader: string): Fingerprints {
	// hash stable bundled inputs before interpolation and sort alias lists
	const paths = suiteInputs(name)
	const routes = modelRoutes()
	const settings = (aliases: string[]): [string, ModelRoute | undefined][] =>
		aliases.toSorted().map((alias) => [alias, routes.get(alias)])
	const manifest = JSON.parse(readFileSync("package.json", "utf8"))
	const { packages } = Bun.JSONC.parse(readFileSync("bun.lock", "utf8")) as {
		packages: Record<string, [string, ...unknown[]]> & { promptfoo: [string] }
	}
	const promptfoo = packages.promptfoo[0]
	// record behavior-changing settings without any secrets
	const features =
		name === "new-topic-chat"
			? { recording: (Bun.env.PODCAST_SPEECH_MODEL ?? "default").trim() !== "" }
			: name === "attachment-summaries"
				? { chunkChars: Bun.env.CHUNK_CHARS ?? "8000", maxChunks: Bun.env.MAX_CHUNKS ?? "8" }
				: undefined
	// combine the writer inputs independently of rubric versions
	const code = hash(
		features ? [1, digest(paths.writer), settings(writers), features] : [1, digest(paths.writer), settings(writers)],
	)
	const writerFingerprint = hash([code, modelLibraries(packages)])
	const suiteFingerprint = hash([
		1,
		digest(paths.checks),
		settings(grader.split(", ")),
		manifest.scripts[`eval:${name}`],
	])
	// mark a shared harness revision without charging for unaffected suites
	const graderFingerprint = hash([suiteFingerprint, digest(paths.shared), promptfoo])
	return { writerFingerprint, graderFingerprint, suiteFingerprint }
}

function measurementPaths(path: string): boolean {
	// Compare the resolved template lists instead of treating a registry edit as a new model.
	if (
		[
			"evals/evalFingerprint.ts",
			"evals/promptCoverage.ts",
			"packages/models/prompts/fetch.ts",
			"packages/models/AGENTS.md",
		].includes(path)
	) {
		return false
	}
	// exclude evidence, documentation, owner review and independent release gates
	if (
		/^evals\/(results\/|labels\/|inspection-findings\/|topic-memories\/|package-skills\/|review-pipeline\/(?!images)|topic-matching\/|README.md|evalStatus.ts|checkCoverage.ts)/.test(
			path,
		) ||
		path.endsWith(".test.ts")
	) {
		return false
	}
	// route manual and excluded prompts outside promptfoo
	const stem = path.match(/^packages\/models\/prompts\/(.+)\.md$/)?.[1]
	if (!stem) {
		return true
	}
	const entry = promptCoverage[stem]
	return !entry || (Array.isArray(entry) && entry.some((name) => promptfooSuites.includes(name)))
}

// Read the base registry as data. Never load code from another revision.
export function previousCoverage(source: string): typeof promptCoverage {
	const object = source.match(/export const promptCoverage[^=]*= (\{[\s\S]*?\n\})/)?.[1]
	if (!object) {
		throw Error("Could not identify the original prompt registry")
	}
	return Bun.JSONC.parse(object.replace(/^(\s*)reason:/gm, '$1"reason":')) as typeof promptCoverage
}

function transferredOwners(previousCoverageByPrompt: typeof promptCoverage): Set<string> {
	const affectedSuites = new Set<string>()
	// Include both sides of a fragment transfer without selecting unrelated owners.
	for (const promptName of new Set([...Object.keys(previousCoverageByPrompt), ...Object.keys(promptCoverage)])) {
		const previousPromptOwners = previousCoverageByPrompt[promptName]
		const currentPromptOwners = promptCoverage[promptName]
		// Leave manual suites to their own gates.
		for (const suiteName of promptfooSuites) {
			const wasPromptOwner = Array.isArray(previousPromptOwners) && previousPromptOwners.includes(suiteName)
			const isPromptOwner = Array.isArray(currentPromptOwners) && currentPromptOwners.includes(suiteName)
			// Recheck a suite whether it gained or lost the prompt.
			if (wasPromptOwner !== isPromptOwner) {
				affectedSuites.add(suiteName)
			}
		}
	}
	return affectedSuites
}

function isUnknownWriter(changedPath: string, manualWriterPaths: Set<string>): boolean {
	return (
		!manualWriterPaths.has(changedPath) &&
		/^(evals\/|packages\/models\/|apps\/api\/tool\/|litellm-config.yaml|infra\/litellm\/|packages\/pipeline\/(chat\/|topicPosts\/|podcast\/|review\/|ingest\/search|suggest|attach|updatesRecap|.*[Dd]ashboard))/.test(
			changedPath,
		)
	)
}

export function selectSuites(changedPaths: string[], previousCoverageByPrompt = promptCoverage): string[] {
	// Resolve the files for automatic and manual checks separately.
	const suiteInputPaths = promptfooSuites.map((suiteName) => ({ suiteName, ...suiteInputs(suiteName) }))
	const affectedSuites = transferredOwners(previousCoverageByPrompt)
	const manualWriterPaths = new Set(manualSuites.flatMap(manualWriterFiles))
	// map each touched input to the suites it exercises
	for (const changedPath of changedPaths.filter(measurementPaths)) {
		// compare every writer before reusing evidence after dependency edits
		if (
			changedPath === "bun.lock" ||
			/^(?:packages\/(?:models|pipeline|contracts)\/)?package\.json$/.test(changedPath)
		) {
			return promptfooSuites
		}
		// Recalibrate after a shared runner change without rerunning unrelated writers.
		if (shared.includes(changedPath)) {
			affectedSuites.add(calibration)
			continue
		}
		// include both old and new names of renamed files
		const matchingSuites = suiteInputPaths.filter(
			(suiteInput) => suiteInput.writer.includes(changedPath) || suiteInput.checks.includes(changedPath),
		)
		if (matchingSuites.length) {
			for (const matchingSuite of matchingSuites) {
				affectedSuites.add(matchingSuite.suiteName)
			}
			continue
		}
		// Surface unknown builders after routing known manual writers and shared inputs.
		if (isUnknownWriter(changedPath, manualWriterPaths)) {
			return promptfooSuites
		}
	}
	// always verify calibration before a selected suite
	if (affectedSuites.size) {
		affectedSuites.add(calibration)
	}
	return promptfooSuites.filter((suiteName) => affectedSuites.has(suiteName))
}

export function eligibleResult(
	file: string,
	result: { name: string; passedRunCount: number; runCount: number; complete?: boolean },
): boolean {
	// keep a canonical manual result even when its release uses a different schema
	return (
		file === `${result.name}.json` &&
		[...promptfooSuites, "inspection-findings", "topic-matching"].includes(result.name) &&
		(result.name === "inspection-findings" ? result.complete !== false : result.complete === true) &&
		// exclude malformed partial counts
		Number.isSafeInteger(result.runCount) &&
		result.runCount > 0 &&
		Number.isSafeInteger(result.passedRunCount) &&
		result.passedRunCount >= 0 &&
		result.passedRunCount <= result.runCount
	)
}
