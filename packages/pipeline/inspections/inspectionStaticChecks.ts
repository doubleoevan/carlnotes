import { parse } from "@babel/parser"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject, performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { isGuideCandidate, isReadmePath } from "./inspectableFiles"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { countCandidates } from "./staticCheckCounts"

// the Security pre-pass's checks: a sink called with a value that is not constant, or a secret-shaped value
type SecurityCheckName =
	| "shellCommand"
	| "dynamicCode"
	| "rawQuery"
	| "rawHtml"
	| "fileSystemPath"
	| "requestUrl"
	| "secretShapedValue"

// A static check identifies evidence for the shared finder to verify before it reports an Inspection Finding.
export type InspectionFindingCandidate<Kind extends InspectionKind = InspectionKind> = {
	subject: InspectionSubject
	path: string
	line: number
} & {
	// Tech Stack checks installed packages separately from code structure.
	upgrades: never
	// a Performance check, and the request or job entry that reaches its line
	performance: {
		checkName: "loopQuery" | "blockingRequest" | "unboundedRead" | "modelCall" | "workerQueue" | "release"
		entry: string
	}
	// a Quality check
	quality: {
		checkName:
			| "fileStructure"
			| "functionStructure"
			| "noStaticCallers"
			| "possibleImportCycle"
			| "declaredDependency"
			| "matchingTokenSequence"
		// what the check saw, and a duplicate's matching site
		checkObservation: string
		matchingFilePath?: string
		matchingStartLine?: number
	}
	// a Security sink's call or a secret-shaped value, whose observation shows a secret only redacted
	security: { checkName: SecurityCheckName; checkObservation: string }
}[Kind]

// a JavaScript or TypeScript file, which the Quality and Security checks parse
export const SCRIPT_PATH_PATTERN = /\.[cm]?[jt]sx?$/i

// the most candidates the Quality and Security checks keep for one subject
export const MAX_SUBJECT_CANDIDATES = 1000

/**
 * Parses a JavaScript or TypeScript file's text directly, with no file resolver, config discovery or repository
 * plugins, keeping its token list if asked, and throws an error on syntax the parser cannot read.
 */
export function parseSourceFile({
	path: filePath,
	text: fileText,
	isTokenListKept = false,
}: {
	path: string
	text: string
	isTokenListKept?: boolean
}): ReturnType<typeof parse> {
	return parse(fileText, {
		sourceType: "unambiguous",
		tokens: isTokenListKept,
		plugins: [
			...(/\.[cm]?tsx?$/i.test(filePath) ? ["typescript" as const] : []),
			...(/jsx?$|tsx$/i.test(filePath) ? ["jsx" as const] : []),
		],
	})
}

// the line patterns of the Performance checks
const blocking =
	/\b(?:readFileSync|writeFileSync|execSync|spawnSync|statSync|readdirSync|openSync|requests\.(?:get|post))\s*\(/
const query = /\.(?:query|execute|select|findMany|findUnique|findAll|fetchall|all)\s*\(/
const collection = /\.(?:select|findMany|findAll|fetchall|all)\s*\(/
const bound = /\b(?:limit|take|cursor|count|sum|aggregate|first|paginate|findUnique|findFirst)\s*[:(]|LIMIT\s+\d/i
const loop = /(?:\bfor\s*(?:\(|\w+\s+in\s)|\.(?:map|forEach|flatMap)\s*\()/
const database = /\b(?:db|prisma|session|pool|repository|connection|transaction|client)\b/i

// Hints only. The finder resolves aliases, effective controls, queues and release targets.
const modelCall =
	/\b(?:(?:completions|responses|messages|embeddings|predictions)\.(?:create|stream|parse)|(?:generate|stream)(?:Text|Object|Content|ContentStream)|(?:invoke|call|run|ask)(?:Model|Llm|Claude|OpenAI)|(?:model|llm|chatModel)\.(?:invoke|ainvoke|generate|chat|complete)|a?completion|converse|embedMany|streamChatReply|runModelCall)\s*\(/i
const providerRoute =
	/(?:\/v\d+(?:beta)?\/(?:chat\/completions|responses|messages|embeddings)|:generateContent\b|["']?(?:litellm_params|model_list|model_endpoint|inference_endpoint)["']?\s*[:=])/i

// detect worker queues and release instructions
const workerQueue =
	/\b(?:new\s+(?:\w+\.)?(?:Worker|Queue|WorkerPool|QueueEvents)|Worker\.(?:create|run)|(?:create|start|register|run|build)(?:Task)?(?:Workers?|Queues?|Consumer)|(?:worker|queue)\.(?:process|register|consume|add|listen)|(?:task[_-]?queue|queueName|queue_name|worker_concurrency)["']?\s*[:=]|(?:sqs|pubsub|celery)\.(?:send_message|subscribe|task))/i
/** Identify an actual worker registration before transferring a rollout's history. */
export function isWorkerQueueLine(line: string): boolean {
	return workerQueue.test(line.replace(quotedStringsAndComments, " ").replace(/`[^`]*`/g, " "))
}

/** Match executable rollout instructions without promoting a quoted example or a logged command. */
export function isRolloutInstruction(line: string): boolean {
	// Unwrap workflow steps while keeping quoted shell arguments intact.
	if (!/\b(?:kubectl|helm|flyctl|aws|docker)\b/i.test(line)) {
		return false
	}
	const instruction = line.trim().replace(/^-\s+/, "")
	const step = /^(?:run|command|script)\s*:\s*(.*)$/i.exec(instruction)?.[1]
	const shell = step?.replace(/^(["'])(.*)\1$/, "$2") ?? instruction
	const tokens = shell.match(/(?:[^\s"';&|]|"(?:\\.|[^"\\])*"|'[^']*')+|[;&|]+|["']/g) ?? []
	// Split only at unquoted command boundaries and ignore trailing shell comments.
	let command: string[] = []
	for (const token of tokens) {
		if (token.startsWith("#")) {
			break
		}
		// keep arguments together until the next command separator.
		if (!/^[;&|]/.test(token)) {
			command.push(token)
			continue
		}
		// Check each complete command before starting the next one.
		if (isRolloutCommand(command)) {
			return true
		}
		command = []
	}
	return isRolloutCommand(command)
}

function isRolloutCommand(command: string[]): boolean {
	// A local or server dry run cannot replace the running worker.
	if (command.some((token) => /^--dry-run(?:$|=(?!false$|none$))/.test(token))) {
		return false
	}
	// Inspect the command position, never a phrase embedded in an argument.
	const [executable, ...commandArguments] = command[0] === "sudo" ? command.slice(1) : command
	const [verb, action] = commandArguments
	switch (executable) {
		case "kubectl":
			return isKubectlRelease(commandArguments)
		// recognize service updates and forced Compose replacements.
		case "docker":
			return (
				(verb === "service" && action === "update") ||
				(verb === "compose" && isComposeRollout(commandArguments.slice(1)))
			)
		// Require explicit deployment commands from each supported tool.
		case "docker-compose":
			return isComposeRollout(commandArguments)
		case "helm":
			return verb === "upgrade"
		case "flyctl":
			return verb === "deploy"
		// require the ECS service update verb for the AWS CLI.
		case "aws":
			return verb === "ecs" && action === "update-service"
		default:
			return false
	}
}

function isComposeRollout(commandArguments: string[]): boolean {
	// Skip Compose global switches before checking for an explicit service recreation.
	let index = 0
	for (let option = commandArguments[index]; option?.startsWith("-"); option = commandArguments[index]) {
		index += option.includes("=") || /^(?:--compatibility|--all-resources|-[fp].+)$/.test(option) ? 1 : 2
	}
	return commandArguments[index] === "up" && commandArguments.includes("--force-recreate", index + 1)
}

function isKubectlRelease(commandArguments: string[]): boolean {
	// Skip kubectl options before matching the first verb.
	let index = 0
	for (let flag = commandArguments[index]; flag?.startsWith("-"); flag = commandArguments[index]) {
		index +=
			flag.includes("=") ||
			/^(?:--(?:warnings-as-errors|insecure-skip-tls-verify|disable-compression|match-server-version)?|-n.+)$/.test(
				flag,
			)
				? 1
				: 2
	}
	// accept only commands that can replace the running workload.
	return (
		commandArguments[index] === "apply" ||
		commandArguments[index] === "replace" ||
		(commandArguments[index] === "rollout" && ["restart", "undo"].includes(commandArguments[index + 1] ?? "")) ||
		(commandArguments[index] === "set" && commandArguments[index + 1] === "image")
	)
}

const releaseInstruction =
	/\b(?:deploy(?:ment|Service|ments)?|rollout|release[-_ ]?(?:service|job|worker)|kubectl\s+(?:apply|set)|helm\s+upgrade|flyctl\s+deploy|kubernetes_(?:deployment|job|stateful_set)|aws_(?:ecs_service|sqs_queue)|northflank_service|statefulset|horizontalpodautoscaler|scaledobject|cronjob)\b/i

// recognize files that control deployment
const deploymentFile =
	/(?:^|\/)(?:[\w.-]+\.Dockerfile|(?:Dockerfile|Jenkinsfile|Procfile)(?:\.[\w.-]+)?|(?:docker-)?compose[\w.-]*\.ya?ml|fly\.toml|render\.ya?ml|\.gitlab-ci\.ya?ml|.*\.tf(?:\.json)?|.*(?:deploy|release|northflank|k8s|kubernetes|workflows)\/?.*)$/i

// Config and operational helpers can change an invocation even without a source import.
const modelControlPath =
	/(?:budget|retry|gateway|timeout|checkpoint|litellm|proxy|provider|reservation|cutoff|concurrency|limiter|models?Client|modelCall|worker)[^/]*\.(?:jsonc?|ya?ml|toml|[cm]?[jt]sx?|py|rb|go|sh)$/i
const workerControlPath =
	/(?:deploy|release|worker|queue|demand|autoscal|gauge|capacity|kubernetes|northflank|k8s|alert|drain|rollout).*\.(?:jsonc?|ya?ml|toml|[cm]?[jt]sx?|py|rb|go|sh)$/i

/**
 * Checks for external settings that can affect a model call or worker without a source import.
 */
export function isPerformanceControlPath(
	path: string,
	subject: (typeof performanceControlSubjects)[number],
	text?: string,
): boolean {
	if (isPerformanceDocumentation(path)) {
		return false
	}
	// A single config may govern both the provider and the worker.
	const config = /\.(?:jsonc?|ya?ml|toml)$/i.test(path) ? (text ?? "") : ""

	// match model controls and provider settings
	if (subject === "aiCalls") {
		return (
			modelControlPath.test(path) ||
			providerRoute.test(config) ||
			/\b(?:budget|token_limit|model_timeout|retry_policy)["']?\s*[:=]/i.test(config)
		)
	}

	// check worker configuration and deployment files
	return (
		workerControlPath.test(path) ||
		deploymentFile.test(path) ||
		releaseInstruction.test(config) ||
		/\b(?:workers?|queues?|replicas|autoscaling)["']?\s*[:=]/i.test(config)
	)
}

// Preserve line numbers when skipping block comments and ignore end-of-line comments outside quoted strings.
const quotedStringsAndComments =
	/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|<!--[\s\S]*?-->/g

// Only paths in the filtered map participate. Trace request reachability through the map, without loading project code.
function requestRoots(map: InspectionRepositoryMap): Map<string, string> {
	// each file with a route is its own root
	const roots = new Map<string, string>()
	const entries = new Map(map.files.map((file) => [file.path, file]))
	for (const file of map.files) {
		if (file.routes.length) {
			roots.set(file.path, file.path)
		}
	}

	// a file a reached file references is reached from the same root
	for (const [path, root] of roots) {
		for (const ref of entries.get(path)?.references ?? []) {
			if (!roots.has(ref)) {
				roots.set(ref, root)
			}
		}
	}

	// each reached file with its root
	return roots
}

// Static checks identify code to verify. The finder decides whether to report it and assigns severity.
function findInspectionFindingCandidatesForLine(
	lines: string[],
	index: number,
	path: string,
	entry?: string,
	modelCallAliases: Set<string> = new Set(),
): InspectionFindingCandidate<"performance">[] {
	// a comment line is skipped, and a blocking call on a request path is a candidate
	const statement = lines[index] ?? ""
	const location = { path, line: index + 1, entry: entry ?? path }
	if (/^\s*(?:\/\/|#|\*)/.test(statement)) {
		return []
	}
	const inspectionFindingCandidates = findInspectionFindingCandidatesForPerformanceControls(
		statement,
		location,
		modelCallAliases,
	)
	if (entry && blocking.test(statement)) {
		return [...inspectionFindingCandidates, { ...location, checkName: "blockingRequest", subject: "hotPathIo" }]
	}

	// a database query inside a loop is a candidate
	if (!query.test(statement)) {
		return inspectionFindingCandidates
	}

	// the five lines before it name a database, and a loop around it makes it a candidate
	const before = [...lines.slice(Math.max(0, index - 5), index), statement.split(";")[0] ?? ""].join("\n")
	if (!database.test(before)) {
		return inspectionFindingCandidates
	}
	if (loop.test(before.split(";").at(-1) ?? "")) {
		return [...inspectionFindingCandidates, { ...location, checkName: "loopQuery", subject: "databaseQueries" }]
	}

	// a collection read with no bound in its chain is a candidate
	const chain =
		lines
			.slice(index, index + 6)
			.join("\n")
			.split(";")[0] ?? ""
	if (collection.test(statement) && !bound.test(chain)) {
		return [...inspectionFindingCandidates, { ...location, checkName: "unboundedRead", subject: "databaseQueries" }]
	}

	// keep independent model and worker hints on the same line
	return inspectionFindingCandidates
}

/** Bound the possible findings for each Performance subject. The prompt must confirm each against the snapshot. */
export function runPerformanceStaticChecks(
	files: Map<string, string>,
	map?: InspectionRepositoryMap,
	inspectionFindingCandidatePathsBySubject?: ReadonlyMap<InspectionSubject, Set<string>>,
): Map<InspectionSubject, InspectionFindingCandidate<"performance">[]> {
	const staticChecksStartedAtMs = performance.now()
	// each line of each mapped file, with the root that reaches the file
	const roots = map ? requestRoots(map) : new Map<string, string>()
	const bySubject = new Map<InspectionSubject, InspectionFindingCandidate<"performance">[]>()
	const paths = map?.files.map((file) => file.path) ?? [...files.keys()].sort()
	for (const path of paths.filter((path) => !isPerformanceDocumentation(path))) {
		// Keep SDK aliases local to the file. Comments cannot establish coverage.
		const source = (files.get(path) ?? "").replace(quotedStringsAndComments, (match) =>
			/^["']/.test(match) ? match : match.replace(/[^\n]/g, " "),
		)
		const modelCallAliases = new Set(
			[
				...source.matchAll(
					/\b(?:generateText|generateObject|streamText|generateContent|invokeModel|completion)\s+as\s+(\w+)|\b(\w+)\s*=\s*[\w.]*\b(?:messages\.create|responses\.create|generateText|streamText)\b/g,
				),
			].map((match) => match[1] ?? match[2] ?? ""),
		)
		const lines = source.split("\n")
		for (let index = 0; index < lines.length; index++) {
			for (const inspectionFindingCandidate of findInspectionFindingCandidatesForLine(
				lines,
				index,
				path,
				roots.get(path),
				modelCallAliases,
			)) {
				// Incremental planning needs every distinct file even beyond the prompt's 100 hints.
				inspectionFindingCandidatePathsBySubject?.get(inspectionFindingCandidate.subject)?.add(path)

				// keep up to a hundred candidates per subject
				const inspectionFindingCandidates = bySubject.get(inspectionFindingCandidate.subject) ?? []
				if (inspectionFindingCandidates.length < 100) {
					inspectionFindingCandidates.push(inspectionFindingCandidate)
				}
				bySubject.set(inspectionFindingCandidate.subject, inspectionFindingCandidates)
			}
		}
	}

	// the candidates by subject
	countCandidates(
		[...bySubject.values()].reduce((candidateCount, subjectCandidates) => candidateCount + subjectCandidates.length, 0),
		staticChecksStartedAtMs,
	)
	return bySubject
}

function isPerformanceDocumentation(path: string): boolean {
	return isGuideCandidate(path) || isReadmePath(path) || /(?:^|\/)(?:docs?|documentation)(?:\/|$)/i.test(path)
}

// Pattern matches are starting points. Validation stays with the finder and independent confirmation.
function findInspectionFindingCandidatesForPerformanceControls(
	statement: string,
	location: { path: string; line: number; entry: string },
	modelCallAliases: Set<string>,
): InspectionFindingCandidate<"performance">[] {
	// Only code or invocation configuration qualifies. A workflow that only lints supplies no release evidence.
	const inspectionFindingCandidates: InspectionFindingCandidate<"performance">[] = []

	// strip function declarations and quoted text before matching calls
	const code = statement
		.replace(/\b(?:function|def|func|fn)\s+\w+\s*\(/g, "(")
		.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "")

	// recognize direct and aliased model calls
	if (
		modelCall.test(code) ||
		providerRoute.test(statement) ||
		(modelCallAliases.size && [...code.matchAll(/\b(\w+)\s*\(/g)].some((match) => modelCallAliases.has(match[1] ?? "")))
	) {
		inspectionFindingCandidates.push({ ...location, checkName: "modelCall", subject: "aiCalls" })
	}

	// classify worker queues before checking deployment instructions
	if (isWorkerQueueLine(code) || /["'](?:taskQueue|queueName|queue_name)["']\s*:/.test(statement)) {
		inspectionFindingCandidates.push({ ...location, checkName: "workerQueue", subject: "capacityAndDeploys" })
	} else if (
		isRolloutInstruction(statement) ||
		(deploymentFile.test(location.path) &&
			(releaseInstruction.test(statement) ||
				/^\s*(?:CMD|ENTRYPOINT|(?:web|worker|release|services|processes)\s*:|\[processes\]|app\s*=)/i.test(
					statement,
				))) ||
		/^\s*(?:kind\s*:\s*(?:Deployment|Job|StatefulSet|CronJob|HorizontalPodAutoscaler|ScaledObject)|(?:run:\s*)?(?:kubectl|flyctl|helm|northflank)\s+(?:apply|deploy|upgrade|rollout))/i.test(
			statement,
		)
	) {
		inspectionFindingCandidates.push({ ...location, checkName: "release", subject: "capacityAndDeploys" })
	}

	return inspectionFindingCandidates
}
