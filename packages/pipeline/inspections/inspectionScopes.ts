// Derive scope exclusively from pinned repository data.
import { posix } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type InspectionSubject, isPerformanceControlSubject } from "@carlnotes/contracts/inspections"
import { SOURCE_READER_RULES_VERSION } from "@carlnotes/contracts/sourceReader"
import { findDotnetTestFiles } from "./dotnetTestProjects"
import { INSPECTABLE_FILE_RULES_VERSION } from "./inspectableFiles"
import { agentReadinessPaths } from "./inspectionAgentReadiness"
import { isInspectionSupportPath } from "./inspectionFilePriority"
import { isCsharpPath, isInspectableSource, isPhpPath } from "./inspectionFileRules"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { isRulebookPath } from "./inspectionRulebook"
import {
	type InspectionFindingCandidate,
	isPerformanceControlPath,
	MAX_SUBJECT_CANDIDATES,
	SCRIPT_PATH_PATTERN,
} from "./inspectionStaticChecks"
import { findScreenLibraryPattern, hasSubjectOperation } from "./inspectionSubjectPatterns"

export const INSPECTION_SCOPE_VERSION = 1
export const INSPECTION_SCANNER_VERSIONS = { cleanup: 11, structure: 12, duplication: 8, secrets: 13 } as const

// Invalidate only confirmations for a kind whose eligibility or scanner evidence changed.
export function inspectionPolicyKey(inspectionKind: InspectionKind): string {
	const { cleanup, structure, duplication, secrets } = INSPECTION_SCANNER_VERSIONS
	const scannerVersions =
		inspectionKind === "quality" ? [cleanup, structure, duplication] : inspectionKind === "security" ? [secrets] : []
	return [
		INSPECTION_SCOPE_VERSION,
		INSPECTABLE_FILE_RULES_VERSION[inspectionKind],
		SOURCE_READER_RULES_VERSION,
		...scannerVersions,
	].join(".")
}

/**
 * Checks whether the source reader of this release parsed the files of a read. The third part of a policy key is the
 * version of the source reader's rules.
 */
export function hasCurrentSourceReader(policyKey: string): boolean {
	return policyKey.split(".")[2] === String(SOURCE_READER_RULES_VERSION)
}

/**
 * Checks whether a read that started under this policy key can go on in this release. The scanners may have changed,
 * because a continued read runs them again.
 */
export function hasCurrentFileRules(policyKey: string, inspectionKind: InspectionKind): boolean {
	return toFileRulesKey(policyKey) === toFileRulesKey(inspectionPolicyKey(inspectionKind))
}

// the versions of the scopes, the file rules and the source reader, which stand before the scanners' versions
function toFileRulesKey(policyKey: string): string {
	return policyKey.split(".", 3).join(".")
}

const qualitySubjects = new Set<InspectionSubject>([
	"cleanup",
	"structure",
	"duplication",
	"consistency",
	"conventions",
	"namingAndComments",
	"agentReadiness",
])
const wholeSelectionSubjects = new Set<InspectionSubject>([
	"cleanup",
	"structure",
	"duplication",
	"consistency",
	"conventions",
	"namingAndComments",
	"hotPathIo",
	"memoryAndAllocation",
	"stackHealth",
])
const settingsPathPattern =
	/(^|\/)(?:\.github\/|\.circleci\/|infra\/|deploy(?:ments?)?\/|(?:dockerfile|procfile|jenkinsfile|compose|docker-compose|fly|northflank|vercel|serverless|wrangler|\.env)\b)|\.(?:tf|dockerfile|toml|ini|conf|properties|ya?ml)$/i
const frontendPathPattern =
	/(?:^|\/)(?:client|web|mobile|frontend|components?|views?|pages?|ui|browser|public|assets|styles?|app\/javascript|res\/layout[^/]*)\/|(?:vite|rollup|esbuild|metro|webpack|next|rspack|parcel|bundler)\.config\.|\.(?:[jt]sx|css|scss|sass|less|vue|svelte|html?|astro|blade\.php|phtml|twig|cshtml|razor|a?xaml|aspx|ascx|master|haml|slim|html\.arb|(?:html|js|turbo_stream)(?:\+\w+)?\.erb)$/i
const serverPathPattern =
	/(?:^|\/)(?:server|api|routes?|handlers?|workers?|jobs?|middleware|auth|controllers?|services?|webhooks?)\/|(?:^|[./_-])(?:server|route|action|handler|worker|middleware|controller)[./_-]/i
// Recognize source, guidance and worker entry points.
const serverEntryPattern =
	/['"]use server['"]|\b(?:getServerSideProps|createServerFn|defineEventHandler)\b|\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const)\s+(?:GET|PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\b/
// recognize a server by its framework, browser code by its directive or its file type, and a worker by its path
const serverRouterPattern = /['"](?:express|koa|@koa\/router|hono|fastify|node:http|@nestjs\/common)['"]/
const clientDirectivePattern = /^[ \t]*['"]use client['"]/m
const railsBrowserPathPattern = /(?:^|\/)app\/javascript\//
const browserAssetPattern = /\.(?:css|scss|sass|less|html?|vue|svelte|astro|a?xaml)$/i
// Mail templates, error pages and the frontend files of a new Laravel or Rails project are in projects with no screen of
// their own, and so are the files that only name the imports and the layout of the Razor pages beside them.
const mailOrErrorTemplatePattern =
	/(?:^|\/)(?:(?:e?mails?|errors?|(?:[^/]*_)?mailers?)(?:[-_]?templates?)?\/.+|error(?:[-_]?page|\d+)?(?:\.html)?|layouts\/(?:[^/]*_)?mailer(?:\.[^/]+)?|public\/[45]\d\d[^/]*)\.(?:blade\.php|html?|php|phtml|twig|erb|haml|slim|(?:cshtml|razor)(?:\.cs)?)$/i
const newLaravelFilePattern = /(?:^|\/)resources\/(?:css\/app\.css|js\/bootstrap\.js)$/
// the files that a new Rails project starts with, such as its layout and stylesheet, the scripts that start Stimulus
// and Action Cable, and the files of an installed app
const newRailsFilePattern =
	/(?:^|\/)app\/(?:assets\/(?:config\/manifest\.js|\w+\/application(?:\.\w+)?\.(?:css|sass|scss))|javascript\/(?:channels|controllers)\/(?:application|consumer|hello_controller|index)\.js|views\/(?:layouts\/application\.html\.(?:erb|haml|slim)|pwa\/[^/]+))$/
// a template of Ruby whose name says that it writes a text, a feed or a settings file
const textTemplatePattern = /\.(?!(?:css|html|js|s[ac]ss|svg|turbo_stream)\b)\w+\.(?:erb|haml|slim)$/i
const razorDirectivesPattern = /(?:^|\/)_(?:Imports\.razor|View(?:Imports|Start)\.cshtml)$/i
const workerPathPattern =
	/(?:^|[./_-])(?:workers?|cron|jobs?|schedules?|queues?|consumers?|release|deploy(?:ments?)?)(?:[./_-]|$)/i
type InspectionScopeOptions = {
	subject: InspectionSubject
	files: Map<string, string>
	map?: InspectionRepositoryMap
	candidates?: readonly InspectionFindingCandidate[] | null
}

function matchesSubjectPath(
	inspectionSubject: InspectionSubject,
	mapFile: InspectionRepositoryMapFile,
	fileText: string,
): boolean {
	const { path: filePath } = mapFile
	const isWorkerFile = workerPathPattern.test(filePath) || mapFile.jobs.length > 0
	switch (inspectionSubject) {
		case "databaseQueries":
			return mapFile.queries.length > 0
		case "configuration":
			return settingsPathPattern.test(filePath) || /config|settings|AndroidManifest\.xml$|\.jsonc?$/i.test(filePath)
		// Use frontend and background work signals independently.
		case "frontendRenderingAndBundle":
			return frontendPathPattern.test(filePath)
		case "concurrencyAndJobs":
			return isWorkerFile
		// Include deployment manifests that name worker processes.
		case "capacityAndDeploys":
			return (
				isWorkerFile ||
				settingsPathPattern.test(filePath) ||
				(/(^|\/)package\.json$/i.test(filePath) && /"(?:worker|deploy|release|queue|cron)[^"]*"\s*:/.test(fileText))
			)
		// Defer other subjects to operation evidence.
		default:
			return false
	}
}

function isServerSource(filePath: string, fileText: string, mapFile?: InspectionRepositoryMapFile): boolean {
	if (clientDirectivePattern.test(fileText) || railsBrowserPathPattern.test(filePath)) {
		return false
	}
	// Keep server files and unknown source languages even under a presentation folder.
	if (serverPathPattern.test(filePath)) {
		return true
	}
	if (!isInspectableSource(filePath)) {
		return false
	}
	// Retain server handlers in shared browser and server languages.
	return (
		!frontendPathPattern.test(filePath) ||
		(!SCRIPT_PATH_PATTERN.test(filePath) && !browserAssetPattern.test(filePath)) ||
		serverEntryPattern.test(fileText) ||
		(!!mapFile?.routes.length && serverRouterPattern.test(fileText))
	)
}

// Find a whole page that a server file holds as text. An email has the same markup, so ask for a script or a folder.
// PHP prints the markup between its blocks of code, so a tag after a block is enough.
function hasInlinePage(filePath: string, fileText: string): boolean {
	const isWholePage = /<!doctype html|<html\b/i.test(fileText)
	return (
		(isWholePage && (/<script\b/i.test(fileText) || frontendPathPattern.test(filePath))) ||
		(isPhpPath(filePath) && /(?:^|\?>)\s*<[a-z!]/i.test(fileText))
	)
}

// Find the C# file behind a page or a window by its name, such as Orders.cshtml.cs.
function isCodeBehind(filePath: string): boolean {
	return isCsharpPath(filePath) && frontendPathPattern.test(posix.basename(filePath, ".cs"))
}

function isSubjectEvidence(
	inspectionSubject: InspectionSubject,
	filePath: string,
	fileText: string,
	mapFile?: InspectionRepositoryMapFile,
): boolean {
	if (inspectionSubject === "accessControl" || inspectionSubject === "inputHandling") {
		return isServerSource(filePath, fileText, mapFile)
	}
	// Keep uncertain files when mapping fails.
	if (!mapFile) {
		return true
	}
	// Decide by its libraries and its text whether a file of a server language draws a page or a screen.
	const screenLibraryPattern = findScreenLibraryPattern(filePath)
	if (inspectionSubject === "frontendRenderingAndBundle" && screenLibraryPattern) {
		// Include possible sequential page requests in Swift data sources used by a screen.
		const readsInLoop =
			filePath.endsWith(".swift") && /\b(?:for|while|repeat)\b/.test(fileText) && /\bawait\b/.test(fileText)
		return (
			readsInLoop || screenLibraryPattern.test(fileText) || hasInlinePage(filePath, fileText) || isCodeBehind(filePath)
		)
	}
	// Accept a matching path, and then look for operations in source alone.
	if (matchesSubjectPath(inspectionSubject, mapFile, fileText)) {
		return true
	}
	if (!isInspectableSource(filePath) && inspectionSubject !== "secrets" && inspectionSubject !== "configuration") {
		return false
	}
	// Exclude comment-only lines and dependency prose from operation evidence. In PHP a line can start with an attribute.
	const commentLinePattern = isPhpPath(filePath)
		? /^[ \t]*(?:\/\/|#(?!\[)|\/\*|\*).*$/gm
		: /^[ \t]*(?:\/\/|#|\/\*|\*).*$/gm
	const sourceCode = fileText.replace(commentLinePattern, "")

	// count an SQL query for the database subject and for the injection subject
	return (
		hasSubjectOperation(inspectionSubject, filePath, sourceCode) ||
		((inspectionSubject === "databaseQueries" || inspectionSubject === "injection") && hasSqlOperation(sourceCode))
	)
}

// Say whether a project can have this file and no screen of its own. An unchanged entry script of Laravel or Rails
// draws nothing. The welcome page of Laravel links to a site with lessons, and Laravel's Vite configuration names a
// plugin.
function isProjectFileWithoutScreen(filePath: string, fileText: string): boolean {
	// Accept a file whose path alone says so.
	const nonScreenPathPatterns = [
		mailOrErrorTemplatePattern,
		textTemplatePattern,
		razorDirectivesPattern,
		newLaravelFilePattern,
		newRailsFilePattern,
	]
	if (nonScreenPathPatterns.some((nonScreenPathPattern) => nonScreenPathPattern.test(filePath))) {
		return true
	}

	// count an entry script that draws something as a screen
	const isEntryScript =
		/(?:^|\/)(?:resources\/js\/app|app\/(?:assets\/javascripts|javascript(?:\/packs)?)\/application)\.js$/.test(
			filePath,
		)
	return (
		(isEntryScript && !hasSubjectOperation("frontendRenderingAndBundle", filePath, fileText)) ||
		(/(?:^|\/)welcome\.blade\.php$/.test(filePath) && fileText.includes("laracasts.com")) ||
		(/(?:^|\/)vite\.config\.\w+$/.test(filePath) && fileText.includes("laravel-vite-plugin"))
	)
}

// Accept source that can draw a page or a screen, an Android layout, which draws one by itself, and a bundler's
// configuration by the file's own name. A query or a shell script draws nothing.
function isFrontendCode(filePath: string, fileText: string): boolean {
	if (isProjectFileWithoutScreen(filePath, fileText)) {
		return false
	}
	// Check what the path can hold.
	return (
		(isInspectableSource(filePath) && !/\.(?:sql|(?:ba|z)?sh)$/i.test(filePath)) ||
		/(?:^|\/)res\/layout[^/]*\/[^/]+\.xml$/i.test(filePath) ||
		frontendPathPattern.test(posix.basename(filePath))
	)
}

// Scan each verb once even on files with many incomplete statements.
function hasSqlOperation(sourceCode: string): boolean {
	let hasSelect = false
	let hasUpdate = false
	for (const [token] of sourceCode.matchAll(/\b(?:SELECT|FROM|UPDATE|SET|INSERT\s+INTO|DELETE\s+FROM)\b/gi)) {
		switch (token.toUpperCase()) {
			case "SELECT":
				hasSelect = true
				break
			// Track updates independently of unfinished selects.
			case "UPDATE":
				hasUpdate = true
				break
			// Recognize reads spanning several lines.
			case "FROM":
				if (hasSelect) {
					return true
				}
				break
			// Require a matching update before SET.
			case "SET":
				if (hasUpdate) {
					return true
				}
				break
			// Accept complete INSERT and DELETE phrases.
			default:
				return true
		}
	}
	return false
}

function expandScope(
	{ subject: inspectionSubject, files: snapshotFiles }: InspectionScopeOptions,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
	eligiblePaths: Set<string>,
	applicablePaths: string[],
): Set<string> {
	const scopePaths = new Set(applicablePaths)
	// Include shared limits and deployment settings for control checks.
	if (isPerformanceControlSubject(inspectionSubject) && applicablePaths.length) {
		for (const filePath of eligiblePaths) {
			if (isPerformanceControlPath(filePath, inspectionSubject, snapshotFiles.get(filePath))) {
				scopePaths.add(filePath)
			}
		}
	}
	// Restrict dependencies to eligible paths.
	for (const filePath of applicablePaths) {
		const mapFile = filesByPath.get(filePath)
		if (!mapFile) {
			continue
		}
		// Intersect callers and dependencies with eligible paths.
		for (const relatedPath of [...mapFile.references, ...mapFile.callers]) {
			if (eligiblePaths.has(relatedPath)) {
				scopePaths.add(relatedPath)
			}
		}
	}
	return scopePaths
}

/**
 * Returns the snapshot files that the scope paths select, for planning, estimating and reading the pinned commit.
 */
export function selectInspectionSnapshotFiles(
	snapshotFiles: Map<string, string>,
	scopePaths: string[] | undefined,
	inspectionKind: InspectionKind,
	excerpts?: ReadonlyMap<string, string>,
): Map<string, string> {
	if (!scopePaths || inspectionKind === "upgrades") {
		return snapshotFiles
	}
	const permittedPaths = new Set(scopePaths)
	const selectedFiles = new Map<string, string>()
	// Expose the quoted portion of an unchanged cross-file declaration at its original coordinates.
	for (const [filePath, fileText] of snapshotFiles) {
		if (permittedPaths.has(filePath) || (inspectionKind === "quality" && isRulebookPath(filePath))) {
			selectedFiles.set(filePath, excerpts?.get(filePath) ?? fileText)
		}
	}
	return selectedFiles
}

function serverScope(
	snapshotFiles: Map<string, string>,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
	eligiblePaths: Set<string>,
	applicablePaths: string[],
): Set<string> {
	// Keep shared helpers reached from server entry points, including those below a web directory.
	const scopePaths = new Set(applicablePaths)
	for (const filePath of applicablePaths) {
		for (const dependencyPath of filesByPath.get(filePath)?.references ?? []) {
			// Skip browser-only modules and any path outside the pinned selection.
			if (
				eligiblePaths.has(dependencyPath) &&
				isInspectableSource(dependencyPath) &&
				!browserAssetPattern.test(dependencyPath) &&
				!clientDirectivePattern.test(snapshotFiles.get(dependencyPath) ?? "")
			) {
				// Add the shared module without admitting its unrelated neighbors.
				scopePaths.add(dependencyPath)
			}
		}
	}
	return scopePaths
}

// list the files that a subject can read. only the Quality subjects and the secrets subject read tests
function listEligiblePaths(inspectionSubject: InspectionSubject, snapshotFiles: Map<string, string>): Set<string> {
	const filePaths = [...snapshotFiles.keys()]
	if (qualitySubjects.has(inspectionSubject) || inspectionSubject === "secrets") {
		return new Set(filePaths)
	}
	const dotnetTestFiles = findDotnetTestFiles(snapshotFiles)
	return new Set(filePaths.filter((filePath) => !dotnetTestFiles.has(filePath) && !isInspectionSupportPath(filePath)))
}

/**
 * Selects the files with a subject's evidence, their direct imports and their direct callers.
 */
export function inspectionSubjectPaths({
	subject: inspectionSubject,
	files: snapshotFiles,
	map: repositoryMap,
	candidates: inspectionFindingCandidates,
}: InspectionScopeOptions): Set<string> {
	const eligiblePaths = listEligiblePaths(inspectionSubject, snapshotFiles)
	// A failed collector cannot establish that a subject has no applicable files.
	if (
		wholeSelectionSubjects.has(inspectionSubject) ||
		// Retain independent folder and server boundaries on scanner failure.
		(inspectionFindingCandidates === null &&
			inspectionSubject !== "agentReadiness" &&
			inspectionSubject !== "accessControl" &&
			inspectionSubject !== "inputHandling")
	) {
		return eligiblePaths
	}
	// Limit agent readiness to guides and entry points.
	const filesByPath = new Map(repositoryMap?.files.map((mapFile) => [mapFile.path, mapFile]))
	if (inspectionSubject === "agentReadiness") {
		return agentReadinessPaths(snapshotFiles, filesByPath)
	}
	const candidatePaths = new Set(
		inspectionFindingCandidates?.map((inspectionFindingCandidate) => inspectionFindingCandidate.path),
	)
	const isServerSubject = inspectionSubject === "accessControl" || inspectionSubject === "inputHandling"
	// Fall back to all eligible evidence when indexing or credential detection cannot narrow safely.
	if (
		inspectionSubject === "secrets" &&
		(!candidatePaths.size ||
			(inspectionFindingCandidates?.length ?? 0) >= MAX_SUBJECT_CANDIDATES ||
			[...candidatePaths].some((filePath) => !eligiblePaths.has(filePath)))
	) {
		return eligiblePaths
	}
	// Fall back when graph evidence is unavailable.
	if (!repositoryMap && !isServerSubject) {
		return eligiblePaths
	}
	const applicablePaths = [...eligiblePaths].filter(
		(filePath) =>
			(!isServerSubject && candidatePaths.has(filePath)) ||
			isSubjectEvidence(inspectionSubject, filePath, snapshotFiles.get(filePath) ?? "", filesByPath.get(filePath)),
	)
	if (isServerSubject) {
		return serverScope(snapshotFiles, filesByPath, eligiblePaths, applicablePaths)
	}
	// Settings, schemas and scripts in a folder named web or client are no frontend code of their own.
	if (
		inspectionSubject === "frontendRenderingAndBundle" &&
		!applicablePaths.some((filePath) => isFrontendCode(filePath, snapshotFiles.get(filePath) ?? ""))
	) {
		return new Set()
	}
	return expandScope(
		{ subject: inspectionSubject, files: snapshotFiles, map: repositoryMap, candidates: inspectionFindingCandidates },
		filesByPath,
		eligiblePaths,
		applicablePaths,
	)
}
