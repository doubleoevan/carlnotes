// create_inspection's call: the preview the web's new inspection dialog shows, with a signed confirmation, and the
// create a confirmed call runs, both through the functions the dialog's routes call. every refusal names its reason and
// writes nothing, and the repository's owner, name, and module paths are fenced

import type { InspectionKind } from "@carlnotes/contracts/enums"
import { SECURITY_MODEL_UNAVAILABLE_LINE } from "@carlnotes/contracts/inspectionProviders"
import {
	INSPECTION_RESERVATION_REFUSAL,
	INSPECTION_SIZE_LIMIT_BYTES,
	type InspectionPreviewResponse,
	type RepositoryModule,
	toInspectionSizeText,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import { toModerationRejectionMessage } from "@carlnotes/contracts/moderation"
import { PLANS, PLANS_PATH, type Plan } from "@carlnotes/contracts/plans"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { SITE_URL } from "@carlnotes/contracts/site"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import { parseGitHubRepositoryUrl } from "@carlnotes/pipeline/inspections/githubRepositoryUrl"
import { toStoredModulePaths } from "@carlnotes/pipeline/inspections/measureRepository"
import type { CallToolResult } from "@modelcontextprotocol/server"
import { and, eq, sql } from "drizzle-orm"
import {
	createInspectionTopic,
	type InspectionCreateRefusalKind,
	type InspectionCreateRefused,
	type InspectionCreateResult,
	previewInspectionTopic,
} from "../inspection/createInspectionTopic"
import { REPOSITORY_TEXT_NOTICE, TERMS_REJECTION_TEXT, toDollarText } from "./results"
import { isSignedConfirmation, toSignedConfirmation } from "./signedConfirmations"
import { toStatusResult } from "./toolShapes"

// the purpose a create's confirmation is signed under
const CREATE_INSPECTION_PURPOSE = "mcp inspection creation"

// a create_inspection call
type CreateInspectionCall = {
	// the connected user, their plan, and their client
	userId: string
	plan: string
	clientId: string | null
	// the repository, the inspection kind, the picked module paths, and the confirmation of a preview
	repositoryUrl: string
	inspectionKind: InspectionKind
	modulePaths: string[] | undefined
	confirmation: string | undefined
}

// what a preview and a create read: the request and the fence of the call's repository text
type CreateInspectionRequest = Omit<CreateInspectionCall, "clientId" | "confirmation"> & {
	toFencedText: (text: string) => string
}

// the line every result that writes nothing starts with
const NOTHING_CREATED_LINE = "Nothing was created or charged."

// what each refusal says that needs no more than its kind. a short budget, a duplicate, the repository limit, and
// the module paths have results of their own
const CREATE_REFUSAL_TEXTS: Record<
	Exclude<
		InspectionCreateRefusalKind,
		"short" | "duplicate" | "overRepositoryLimit" | "overSizeLimit" | "unknownModulePath"
	>,
	string
> = {
	unsupportedStack:
		"Select JavaScript or TypeScript with a package.json, Go with a go.mod, Python with a pyproject.toml, Pipfile or requirements file, Rust with a Cargo.toml, Java or Kotlin with a pom.xml, build.gradle or build.gradle.kts, PHP with a composer.json, C# with a .csproj file, Ruby with a Gemfile, gems.rb or .gemspec file, or Swift with Package.swift, project.pbxproj, project.xcproj or Podfile.",
	planWithoutInspections: `Inspections require an Enterprise plan or admin access. The plans are at ${SITE_URL}${PLANS_PATH}.`,
	notGitHubRepositoryUrl: "That url is not a GitHub repository. Use one like https://github.com/owner/name.",
	notFound: "GitHub shows no public repository at that URL.",
	notPublic: "GitHub shows no public repository at that URL.",
	archived: "That repository is archived on GitHub, and an archived repository cannot be inspected.",
	overTopicLimit: "The account is at its topic limit. Delete a topic to make room, then try again.",
	overTreeLimit: "Carl couldn’t read that repository. Try again or choose workspaces.",
	budgetSpent: "The account's monthly budget is spent. Inspections come back on the 1st.",
	paused: "Carl couldn’t start this inspection. Check the topic and try again.",
	switchedOff: "Inspections are paused for now. Try again later.",
	securityModelUnavailable: SECURITY_MODEL_UNAVAILABLE_LINE,
}

/**
 * Quote the files that fit and create the Topic when the caller confirms this exact selection.
 */
export async function callCreateInspection({
	plan,
	clientId,
	confirmation,
	...inspectionTopicRequest
}: CreateInspectionCall): Promise<CallToolResult> {
	// the confirmation is signed for the user, the client, the repository, the kind, and the module paths as stored
	const { userId, repositoryUrl, inspectionKind, modulePaths } = inspectionTopicRequest
	const subject = { userId, clientId, repositoryUrl, inspectionKind, modulePaths: toStoredModulePaths(modulePaths) }
	const request = { ...inspectionTopicRequest, plan, toFencedText: toUntrustedFence() }

	// Sign the current estimate too. A changed estimate needs a fresh confirmation before any write.
	const previewResult = await previewInspectionTopic(inspectionTopicRequest)
	if (previewResult.status === "previewed") {
		const confirmedPreview = {
			estimateCents: previewResult.inspectionPreview.estimateCents,
			inspectableBytes: previewResult.inspectionPreview.inspectableBytes,
			omittedFileCount: previewResult.inspectionPreview.omittedFileCount ?? 0,
			commitSha: previewResult.inspectionPreview.commitSha,
			githubRepositoryId: previewResult.githubRepositoryId,
		}
		const expectedInspectionPayer = previewResult.inspectionPreview.isUsingCustomerModel ? "customer" : "platform"
		const signedPreview = {
			purpose: CREATE_INSPECTION_PURPOSE,
			subject: { ...subject, ...confirmedPreview, expectedInspectionPayer },
		}

		// a confirmation signed for this preview creates the Topic, and otherwise the preview asks for one
		if (isSignedConfirmation({ ...signedPreview, confirmation })) {
			const created = await createInspectionTopic({
				...inspectionTopicRequest,
				confirmedPreview,
				expectedInspectionPayer,
			})
			return toCreateResult(request, created)
		}
		const previewConfirmation = toSignedConfirmation(signedPreview)
		return toPreviewedResult(request, previewResult.inspectionPreview, previewConfirmation)
	}

	// an unavailable repository read says so, and any other preview result is a refusal
	return previewResult.status === "unavailable" ? toUnavailableResult() : toRefusedResult(request, previewResult)
}

// a preview with its estimate and confirmation, which says to show it and wait for the user
function toPreviewedResult(
	{ toFencedText }: CreateInspectionRequest,
	{
		githubOwner,
		githubName,
		modules,
		inspectableBytes,
		omittedFileCount,
		estimateCents,
		isUsingCustomerModel,
		overBudgetCents,
		commitSha,
	}: InspectionPreviewResponse,
	confirmation: string,
): CallToolResult {
	// Show the payer covered by this confirmation.
	const billing = isUsingCustomerModel ? "on your connected provider" : "from the account's monthly Budget"
	const text = [
		`${NOTHING_CREATED_LINE} Carl estimates about ${toDollarText(estimateCents)} ${billing} for ${toFencedText(`${githubOwner}/${githubName}`)}.`,
		...(overBudgetCents ? [`This goes ${toDollarText(overBudgetCents)} over your remaining Budget.`] : []),
		`The selection covers ${toInspectionSizeText(inspectableBytes)}. Available workspaces`,
		toFencedModuleList(modules, toFencedText),
		omittedFileCount
			? `Carl will read what fits and list ${omittedFileCount} skipped ${omittedFileCount === 1 ? "file" : "files"} in the report. Choosing workspaces is optional.`
			: "Workspaces are optional. Carl lists any skipped files in the report.",
		"Show the estimate to the user and wait for them to confirm. Then call create_inspection with the same repository_url, inspection_kind, and module_paths, and this confirmation.",
		REPOSITORY_TEXT_NOTICE,
	].join("\n")

	// the same fields, fenced alike
	return toStatusResult(text, {
		status: "createConfirmRequired",
		readMode: "full",
		commitSha,
		githubOwner: toFencedText(githubOwner),
		githubName: toFencedText(githubName),
		modules: toFencedModules(modules, toFencedText),
		inspectableBytes,
		...(omittedFileCount ? { omittedFileCount } : {}),
		sizeLimitBytes: INSPECTION_SIZE_LIMIT_BYTES,
		isUsingCustomerModel,
		overBudgetCents,
		estimateCents,
		confirmation,
		notice: REPOSITORY_TEXT_NOTICE,
	})
}

// a create's result: the new Topic, a refusal, or a save check that stopped it
async function toCreateResult(
	request: CreateInspectionRequest,
	createResult: InspectionCreateResult,
): Promise<CallToolResult> {
	switch (createResult.status) {
		case "created": {
			// the new Topic's name and page
			const [createdTopic] = await db
				.select({ id: topics.id, name: topics.name })
				.from(topics)
				.where(eq(topics.id, createResult.topicId))
			const topicName = createdTopic?.name ?? ""
			const url = `${SITE_URL}${toTopicPath({ id: createResult.topicId, name: topicName })}`

			// the result fences the Topic's name and says whether its first inspection started
			const fencedName = request.toFencedText(topicName)
			const startMessage = createResult.isStarted
				? "and started its first inspection"
				: "but could not start its first inspection"
			return toStatusResult(
				`Carl created the invite-only inspection topic ${fencedName} ${startMessage}. Its id is ${createResult.topicId}, and its page is ${url}.\n${REPOSITORY_TEXT_NOTICE}`,
				{ status: "created", topicId: createResult.topicId, name: fencedName, url, notice: REPOSITORY_TEXT_NOTICE },
			)
		}
		// a save check that stopped the Topic's name or prompt
		case "objectionable":
			return toRefusalResult(toModerationRejectionMessage(createResult.category), { refusal: "objectionable" })
		case "termsOutdated":
			return toRefusalResult(TERMS_REJECTION_TEXT, { refusal: "termsOutdated" })
		// a GitHub read that failed, and a refusal
		case "unavailable":
			return toUnavailableResult()
		case "refused":
			return toRefusedResult(request, createResult)
	}
}

// a refusal with its reason, and for the module paths the modules to pick from
async function toRefusedResult(
	request: CreateInspectionRequest,
	refused: InspectionCreateRefused,
): Promise<CallToolResult> {
	switch (refused.refusal) {
		// the module paths and the repository limit name more than the kind
		case "unsupportedStack": {
			const excluded = refused.unsupportedWorkspaces?.map(request.toFencedText) ?? []
			const text = [CREATE_REFUSAL_TEXTS.unsupportedStack, ...excluded, REPOSITORY_TEXT_NOTICE].join("\n")
			return toRefusalResult(
				excluded.length
					? "Exclude these unsupported workspaces and preview again. ".concat(text)
					: CREATE_REFUSAL_TEXTS.unsupportedStack,
				{ refusal: refused.refusal, unsupportedWorkspaces: excluded },
			)
		}
		case "overSizeLimit":
		case "unknownModulePath":
			return toModulePathsResult(request, refused)
		case "overRepositoryLimit":
			return toRefusalResult(toRepositoryLimitText(request.plan), { refusal: refused.refusal })
		// Link an existing Topic when this Inspection already exists.
		case "duplicate":
			return toDuplicateResult(request)
		// Distinguish a provider refusal from a measured Budget shortfall.
		case "short": {
			const shortCents = refused.shortCents
			if (!shortCents) {
				return toRefusalResult(INSPECTION_RESERVATION_REFUSAL, { refusal: refused.refusal })
			}
			const text = `The account's monthly budget is ${shortCents} cents short of this inspection.`
			return toRefusalResult(text, { refusal: refused.refusal, shortCents })
		}
		// every other refusal names its kind alone
		default:
			return toRefusalResult(CREATE_REFUSAL_TEXTS[refused.refusal], { refusal: refused.refusal })
	}
}

// a refusal of the size limit or of a path that is no module, with every module to pick from. the create returns the
// modules for a whole repository over the limit alone, so for picked paths a preview of the whole repository reads
// them, and what is picked measures the picked modules' sum, as the web's dialog shows it
async function toModulePathsResult(
	request: CreateInspectionRequest,
	refused: InspectionCreateRefused,
): Promise<CallToolResult> {
	// every module, from the refusal or from a preview of the whole repository
	const modules = refused.modules ?? (await loadRepositoryModules(request))
	const pickedBytes = refused.inspectableBytes ?? toPickedBytes(modules, request.modulePaths)

	// the line that names what is wrong, then the modules
	const refusalLine =
		refused.refusal === "unknownModulePath"
			? "A picked module path is not one of the repository's modules."
			: `What is picked measures ${pickedBytes === null ? "over the limit" : toInspectionSizeText(pickedBytes)}, over the inspection size limit.`
	const text = [
		`${NOTHING_CREATED_LINE} ${refusalLine} Use valid module_paths or leave them out to read what fits.`,
		...(modules ? ["The repository's modules:", toFencedModuleList(modules, request.toFencedText)] : []),
		REPOSITORY_TEXT_NOTICE,
	].join("\n")
	return toRefusalResult(text, {
		refusal: refused.refusal,
		modules: modules ? toFencedModules(modules, request.toFencedText) : null,
		inspectableBytes: pickedBytes,
		sizeLimitBytes: INSPECTION_SIZE_LIMIT_BYTES,
		notice: REPOSITORY_TEXT_NOTICE,
	})
}

// the modules of the whole repository, which its preview or its refusal for the size limit returns, or null
// Read the repository tree again to offer module choices after a refused selection.
async function loadRepositoryModules(request: CreateInspectionRequest): Promise<RepositoryModule[] | null> {
	const { userId, repositoryUrl, inspectionKind } = request
	const previewResult = await previewInspectionTopic({ userId, repositoryUrl, inspectionKind })
	if (previewResult.status === "previewed") {
		return previewResult.inspectionPreview.modules
	}
	return previewResult.status === "refused" ? (previewResult.modules ?? null) : null
}

// the picked modules' sum of inspectable bytes, or null with no module to sum
function toPickedBytes(modules: RepositoryModule[] | null, modulePaths: string[] | undefined): number | null {
	if (!modules || !modulePaths) {
		return null
	}
	const pickedPaths = new Set(modulePaths)
	return modules.reduce((sum, module) => sum + (pickedPaths.has(module.path) ? module.inspectableBytes : 0), 0)
}

// the plan's repository limit, reached. the plan is the users table's enum, so it is always a plan this release knows
function toRepositoryLimitText(plan: string): string {
	const repositoryLimit = PLANS[plan as Plan].repositoryLimit
	return `This plan's limit of ${repositoryLimit} ${repositoryLimit === 1 ? "repository" : "repositories"} is reached.`
}

// a duplicate, which names the inspection Topic of the repository and kind the user already owns
async function toDuplicateResult({
	userId,
	repositoryUrl,
	inspectionKind,
	toFencedText,
}: CreateInspectionRequest): Promise<CallToolResult> {
	// the user's inspection Topic of the repository and kind. GitHub compares owners and names in any case
	const { githubOwner, githubName } = parseGitHubRepositoryUrl(repositoryUrl)
	const [duplicateTopic] = await db
		.select({ id: topics.id, name: topics.name })
		.from(inspectionRepositories)
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(
			and(
				eq(inspectionRepositories.ownerId, userId),
				eq(inspectionRepositories.inspectionKind, inspectionKind),
				sql`lower(${inspectionRepositories.githubOwner}) = lower(${githubOwner})`,
				sql`lower(${inspectionRepositories.githubName}) = lower(${githubName})`,
			),
		)
		.limit(1)

	// the Topic by its name, id, and page, or the refusal alone if it is gone since the check
	if (!duplicateTopic) {
		return toRefusalResult("The account already inspects that repository.", { refusal: "duplicate" })
	}
	const url = `${SITE_URL}${toTopicPath(duplicateTopic)}`
	const fencedName = toFencedText(duplicateTopic.name)
	return toRefusalResult(
		`The account already inspects that repository in the topic ${fencedName}, whose id is ${duplicateTopic.id} and whose page is ${url}.\n${REPOSITORY_TEXT_NOTICE}`,
		{ refusal: "duplicate", topicId: duplicateTopic.id, name: fencedName, url, notice: REPOSITORY_TEXT_NOTICE },
	)
}

// a GitHub read that failed for a reason other than the repository
function toUnavailableResult(): CallToolResult {
	return toRefusalResult("GitHub could not be read just now. Try again in a minute.", { refusal: "unavailable" })
}

// a refusal's text, with its reason as structured content
function toRefusalResult(text: string, refusalFields: Record<string, unknown>): CallToolResult {
	return { ...toStatusResult(text, { status: "refused", ...refusalFields }), isError: true }
}

// each module's path fenced, with its inspectable bytes
function toFencedModules(modules: RepositoryModule[], toFencedText: (text: string) => string): RepositoryModule[] {
	return modules.map((module) => ({ path: toFencedText(module.path), inspectableBytes: module.inspectableBytes }))
}

// the modules as one fenced list, a line for each path with its size
function toFencedModuleList(modules: RepositoryModule[], toFencedText: (text: string) => string): string {
	return toFencedText(modules.map((module) => `${module.path}: ${toMegabyteText(module.inspectableBytes)}`).join("\n"))
}
