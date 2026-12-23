// Derive scope exclusively from pinned repository data.
import { posix } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type InspectionSubject, isPerformanceControlSubject } from "@carlnotes/contracts/inspections"
import { SOURCE_READER_RULES_VERSION } from "@carlnotes/contracts/sourceReader"
import { INSPECTABLE_FILE_RULES_VERSION, isInspectionSupportPath } from "./inspectableFiles"
import { agentReadinessPaths } from "./inspectionAgentReadiness"
import { isInspectableSource } from "./inspectionFileRules"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { isRulebookPath } from "./inspectionRulebook"
import {
	type InspectionFindingCandidate,
	isPerformanceControlPath,
	MAX_SUBJECT_CANDIDATES,
} from "./inspectionStaticChecks"
import { isRustPath } from "./packageManifestPaths"

export const INSPECTION_SCOPE_VERSION = 1
export const INSPECTION_SCANNER_VERSIONS = { cleanup: 9, structure: 7, duplication: 3, secrets: 8 } as const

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
	/(?:^|\/)(?:client|web|mobile|frontend|components?|views?|pages?|ui|browser|public|assets|styles?)\/|(?:vite|rollup|esbuild|metro|webpack|next|rspack|parcel|bundler)\.config\.|\.(?:[jt]sx|css|scss|sass|less|vue|svelte|html?|astro)$/i
const serverPathPattern =
	/(?:^|\/)(?:server|api|routes?|handlers?|workers?|jobs?|middleware|auth|controllers?|services?|webhooks?)\/|(?:^|[./_-])(?:server|route|action|handler|worker|middleware|controller)[./_-]/i
// Recognize source, guidance and worker entry points.
const serverEntryPattern =
	/['"]use server['"]|\b(?:getServerSideProps|createServerFn|defineEventHandler)\b|\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const)\s+(?:GET|PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\b/
const webModulePattern = /\.[cm]?[jt]sx?$/i
const serverRouterPattern = /['"](?:express|koa|@koa\/router|hono|fastify|node:http|@nestjs\/common)['"]/
const clientDirectivePattern = /^\s*['"]use client['"]/m
const browserAssetPattern = /\.(?:css|scss|sass|less|html?|vue|svelte|astro)$/i
const workerPathPattern =
	/(?:^|[./_-])(?:workers?|cron|jobs?|schedules?|queues?|consumers?|release|deploy(?:ments?)?)(?:[./_-]|$)/i
// Detect subject operations in inert file text.
const operationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries:
		/\b(?:db|database|prisma|sequelize|knex|drizzle|mongoose|redis|typeorm|sql|query|execute|findMany|selectFrom|connection|pool|cursor|session|entityManager|repository|jdbc|objects)\s*(?:[.(`]|->)/i,
	aiCalls:
		/\b(?:generateText|streamText|generateObject|streamObject|embed(?:Many)?|generateContent|invokeModel|invokeAgent|callModel|completeChat|chatCompletion|createMessage|askModel|runModel|generateImage|doGenerate|doStream|completion|acompletion|modelCall|bedrock\.send)\s*(?:<[^>]*>)?\s*\(|\b(?:messages|completions|embeddings|responses|images)\.(?:create|stream|parse|generate)\s*\(|\/v\d+\/(?:chat\/completions|messages|responses|embeddings)|\b(?:llm|model|anthropic|openai|genai)\.(?:invoke|generate|chat|stream|call|complete)\s*\(/i,
	capacityAndDeploys:
		/\b(?:Worker|WorkerPool|BullMQ|Queue|FlowProducer|CronJob|taskQueue|concurrency|setInterval|gracefulShutdown|SIGTERM|autoscaling|replicas|scaleToZero|drain|shutdown|preStop|rollout|enqueue|processJob|cron|cronSchedule|scheduleJob|subscribeToQueue|runWorker)\b/i,
	concurrencyAndJobs:
		/\b(?:Worker|Queue|enqueue|schedule|fanout|thread|parallel|asyncio|gather|fork|spawn|goroutine|setInterval|forEach|flatMap|concurrent|TaskGroup|Task\.WhenAll|Promise\.(?:all|allSettled|any|race))\b|\bmap\s*\(\s*async\b|\bgo\s+[\w.]+\(/i,
	frontendRenderingAndBundle:
		/\b(?:React|ReactDOM|document|window|useEffect|createRoot|renderToString|useState|createElement|hydrateRoot|createApp|use client|defineComponent|lazy|import\s*\()\b/i,
	injection:
		/\b(?:sql|query|execute|raw|exec\w*|spawn\w*|subprocess|shell|popen|system|eval|Function|vm|innerHTML|outerHTML|dangerouslySetInnerHTML|insertAdjacentHTML|setHTML|writeFile\w*|readFile\w*|sendFile|open|join|resolve|render_template_string|html|unsafe|mark_safe|Runtime|ProcessBuilder|child_process|Bun\.file)\b|(?:query|execute)Raw|v-html|\{@html/is,
	cryptography:
		/\b(?:crypto\w*|hash\w*|digest|md[45]|sha\w*|sign|jwt|jose|bcrypt\w*|passw\w*|random\w*|rand|secrets|token\w*|argon2\w*|scrypt|pbkdf2|cipher\w*|ssl|tls|encrypt\w*|decrypt\w*|keypair|uuid\w*|hmac|openssl|Math\.random)\b/i,
	configuration:
		/\b(?:environment|env|environ|getenv|dotenv|configuration|config|settings|csrf|cors|cookie\w*|setCookie|sameSite|httpOnly|debug|allowOrigins|rejectUnauthorized|tls|https|helmet|trustProxy|verify|listen|securityHeaders)\b|access-control-|content-security-policy/i,
	secrets:
		/\b(?:log|debug|trace|error|warn|captureException|captureMessage|console|print|logger|send|json|headers?|tokens?|password|authorization|secret|credentials?|apiKey|env|process\.env)\b/i,
}
// Detect operations by the names that only Rust gives them. Queries that the source reader lists need no name here.
const rustOperationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries: /\b(?:redis|surrealdb|duckdb|libsql|tiberius)::|\b\w*Pool(?:Options|Builder)?::/,
	aiCalls:
		/\b(?:async_openai|anthropic\w*|clust|misanthropic|genai|ollama_rs|openai_api_rs|rig|aws_sdk_bedrockruntime)::/,
	capacityAndDeploys:
		/\b(?:with_graceful_shutdown|graceful_shutdown|shutdown_\w+|ctrl_c|SignalKind|CancellationToken|worker_threads|max_connections)\b/,
	concurrencyAndJobs:
		/\b(?:spawn_\w+|join_all|try_join_all|JoinSet|Futures(?:Unordered|Ordered)|buffered|buffer_unordered|(?:try_)?for_each_concurrent|Semaphore|Mutex|RwLock|mpsc|oneshot|broadcast|(?:into_)?par_\w+|interval(?:_at)?)\b|\b(?:join|try_join|select)!/,
	injection:
		/\b(?:Command::new|fs::\w+|File::\w+|OpenOptions|PreEscaped|RawHtml|libloading|rhai|mlua|pyo3|rquickjs|deno_core)\b/,
	cryptography:
		/\b(?:ring|aes\w*|chacha20\w*|ed25519\w*|x25519\w*|rsa|p256|p384|k256|rustls|native_tls|blake[23]\w*|hkdf)::|\b(?:Aes\w*|ChaCha20\w*|OsRng|thread_rng|danger_accept_\w+)\b/,
	configuration: /\b(?:CorsLayer|AllowOrigin|SetResponseHeaderLayer|danger_accept_\w+)\b/,
	secrets: /\b(?:e?print(?:ln)?|dbg|info|event|span)!|\b(?:tracing|log)::/,
}
// Name the crates that draw a page or a screen or call the browser, and the macros that hold their markup, in any line
// but a comment. In Rust a folder named web or client usually holds server code. A template counts by its own ending, so
// a template engine is not listed.
const rustScreenLibraryPattern =
	/^(?![ \t]*(?:\/\/|\/?\*)).*\b(?:(?:adw|dioxus|eframe|egui|floem|fltk|freya|gloo|gpui|gtk4?|hypertext|iced|imgui|leptos|makepad_widgets|maud|relm4|slint|sycamore|vizia|wasm_bindgen|web_sys|xilem|yew)(?:_\w+)?::|(?:html|rsx|slint|view)!(?!=))/m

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
			return settingsPathPattern.test(filePath) || /config|settings|\.jsonc?$/i.test(filePath)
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
	if (clientDirectivePattern.test(fileText)) {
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
		(!webModulePattern.test(filePath) && !browserAssetPattern.test(filePath)) ||
		serverEntryPattern.test(fileText) ||
		(!!mapFile?.routes.length && serverRouterPattern.test(fileText))
	)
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
	// Decide by its libraries whether a Rust file draws a page or a screen.
	if (inspectionSubject === "frontendRenderingAndBundle" && isRustPath(filePath)) {
		return rustScreenLibraryPattern.test(fileText)
	}
	// Accept a matching path, and then look for operations in source alone.
	if (matchesSubjectPath(inspectionSubject, mapFile, fileText)) {
		return true
	}
	if (!isInspectableSource(filePath) && inspectionSubject !== "secrets" && inspectionSubject !== "configuration") {
		return false
	}
	// Exclude comment-only lines and dependency prose from operation evidence.
	const sourceCode = fileText.replace(/^\s*(?:\/\/|#|\/\*|\*).*$/gm, "")
	return (
		!!operationPatternsBySubject[inspectionSubject]?.test(sourceCode) ||
		(isRustPath(filePath) && !!rustOperationPatternsBySubject[inspectionSubject]?.test(sourceCode)) ||
		((inspectionSubject === "databaseQueries" || inspectionSubject === "injection") && hasSqlOperation(sourceCode))
	)
}

// Accept source that can draw a page or a screen, and find a bundler's configuration by the file's own name. A query or
// a shell script draws nothing.
function isFrontendCodePath(filePath: string): boolean {
	return (
		(isInspectableSource(filePath) && !/\.(?:sql|(?:ba|z)?sh)$/i.test(filePath)) ||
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

/**
 * Selects the files with a subject's evidence, their direct imports and their direct callers.
 */
export function inspectionSubjectPaths({
	subject: inspectionSubject,
	files: snapshotFiles,
	map: repositoryMap,
	candidates: inspectionFindingCandidates,
}: InspectionScopeOptions): Set<string> {
	const eligiblePaths = new Set(
		[...snapshotFiles.keys()].filter(
			(filePath) =>
				qualitySubjects.has(inspectionSubject) || inspectionSubject === "secrets" || !isInspectionSupportPath(filePath),
		),
	)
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
	if (inspectionSubject === "frontendRenderingAndBundle" && !applicablePaths.some(isFrontendCodePath)) {
		return new Set()
	}
	return expandScope(
		{ subject: inspectionSubject, files: snapshotFiles, map: repositoryMap, candidates: inspectionFindingCandidates },
		filesByPath,
		eligiblePaths,
		applicablePaths,
	)
}
