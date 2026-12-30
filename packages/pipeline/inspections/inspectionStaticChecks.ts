import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionSubject, performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { isReadmePath } from "./inspectionFileRules"
import type { CitedSite } from "./inspectionFindingReports"
import { isGuideCandidate } from "./inspectionKindFiles"

// the Security pre-pass's checks: a sink called with a value that is not constant, or a secret-shaped value
type SecurityCheckName =
	| "shellCommand"
	| "dynamicCode"
	| "rawQuery"
	| "rawHtml"
	| "fileSystemPath"
	| "requestUrl"
	| "secretShapedValue"
	| "routeHandler"

// A static check identifies evidence for the shared finder to verify before it reports an Inspection Finding.
export type InspectionFindingCandidate<Kind extends InspectionKind = InspectionKind> = {
	subject: InspectionSubject
	path: string
	line: number
} & {
	// Tech Stack checks installed packages separately from code structure.
	upgrades: never
	// a Performance check, and the route file that reaches its line or else the line's own file
	performance: {
		checkName: "loopQuery" | "blockingRequest" | "unboundedRead" | "modelCall" | "workerQueue" | "release"
		entry: string
		checkObservation?: string
		// the first query of the method that a call in a loop runs
		queryPath?: string
		queryLine?: number
		querySites?: CitedSite[]
		controlSites?: CitedSite[]
	}
	// a Quality check
	quality: {
		checkName:
			| "fileStructure"
			| "functionStructure"
			| "noStaticCallers"
			| "possibleImportCycle"
			| "declaredDependency"
			| "unusedExport"
			| "moduleBoundary"
			| "matchingTokenSequence"
			| "matchingFunctions"
			| "siblingFailures"
			| "writtenRule"
			| "missingModuleGuide"
		// what the check saw, and a duplicate's matching site
		checkObservation: string
		matchingFilePath?: string
		matchingStartLine?: number
		hasDynamicLoader?: boolean
	}
	// a Security sink's call or a secret-shaped value, whose observation shows a secret only redacted
	security: {
		checkName: SecurityCheckName
		checkObservation: string
		// the value comes straight from a request
		hasRequestData?: boolean
	}
}[Kind]

// a JavaScript or TypeScript file
export const SCRIPT_PATH_PATTERN = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i

// a settings file. the source reader's settingsPath pattern names the same files
export const SETTINGS_PATH_PATTERN = /\.(?:jsonc?|ya?ml|toml|properties|xcconfig|plist|pbxproj|xcproj)$/i

// the most candidates the Quality and Security checks keep for one subject
export const MAX_SUBJECT_CANDIDATES = 1000

// Keep the same subject limit in the child and in the parent validating its reply.
export function qualityCandidateLimit(allLeads: boolean): number {
	return allLeads ? Infinity : MAX_SUBJECT_CANDIDATES
}

// the most candidates that one subject's prompt holds
export const MAX_PROMPT_CANDIDATES = 100

/**
 * Lets the groups of a list of candidates take turns: the first candidate of each group, then the second one of each
 * group, and so on. The candidates of one turn keep their order.
 */
export function takeCandidatesInTurns<Candidate>(
	staticCheckCandidates: readonly Candidate[],
	toGroupName: (staticCheckCandidate: Candidate) => string,
): Candidate[] {
	// number each candidate within its group
	const groupCounts = new Map<string, number>()
	const numberedCandidates = staticCheckCandidates.map((staticCheckCandidate) => {
		const groupName = toGroupName(staticCheckCandidate)
		const groupTurn = groupCounts.get(groupName) ?? 0
		groupCounts.set(groupName, groupTurn + 1)
		return { staticCheckCandidate, groupTurn }
	})

	// sort by turn. equal turns keep their order
	return numberedCandidates
		.sort((firstCandidate, secondCandidate) => firstCandidate.groupTurn - secondCandidate.groupTurn)
		.map(({ staticCheckCandidate }) => staticCheckCandidate)
}

/**
 * Names the group of a candidate's file and check. When these groups take turns, every file shows its first candidate
 * of a check before another file shows its second one.
 */
export function toFileCheckName(staticCheckCandidate: { checkName: string; path: string }): string {
	return `${staticCheckCandidate.checkName}:${staticCheckCandidate.path}`
}

/**
 * Rejects malformed candidates so a subject can use its ordinary scope.
 */
export function validateInspectionFindingCandidates(
	snapshotFiles: Map<string, string>,
	inspectionFindingCandidates: InspectionFindingCandidate<"security" | "quality">[],
	allQualityLeads = false,
): void {
	// Keep the bounded secret scanner separate from linked Quality evidence.
	const candidateCounts = new Map<InspectionSubject, number>()
	for (const inspectionFindingCandidate of inspectionFindingCandidates) {
		// Reject paths outside this selection and oversized observations before rendering the task.
		const candidateCount = (candidateCounts.get(inspectionFindingCandidate.subject) ?? 0) + 1
		candidateCounts.set(inspectionFindingCandidate.subject, candidateCount)
		if (
			candidateCount > qualityCandidateLimit(allQualityLeads) ||
			!snapshotFiles.has(inspectionFindingCandidate.path) ||
			// Validate the source location without reading an arbitrary path.
			!Number.isSafeInteger(inspectionFindingCandidate.line) ||
			inspectionFindingCandidate.line < 1 ||
			typeof inspectionFindingCandidate.checkObservation !== "string" ||
			inspectionFindingCandidate.checkObservation.length > 2048
		) {
			throw new Error("Invalid inspection scanner response")
		}
		// A paired location cannot authorize a read or name a path off the map.
		if (
			"matchingFilePath" in inspectionFindingCandidate &&
			inspectionFindingCandidate.matchingFilePath &&
			!snapshotFiles.has(inspectionFindingCandidate.matchingFilePath)
		) {
			throw new Error("Invalid inspection scanner pair")
		}
		// Accept only the mask and up to four visible trailing characters.
		if (
			inspectionFindingCandidate.checkName === "secretShapedValue" &&
			!/^(?:a secret-shaped value )?••••.{0,4}$/.test(inspectionFindingCandidate.checkObservation)
		) {
			throw new Error("Unmasked inspection scanner response")
		}
	}
}

const providerRoute =
	/(?:\/v\d+(?:beta)?\/(?:chat\/completions|responses|messages|embeddings)|:generateContent\b|["']?(?:litellm_params|model_list|model_endpoint|inference_endpoint)["']?\s*[:=])/i

// detect worker queues and release instructions
const workerQueue =
	/\b(?:new\s+(?:\w+\.)?(?:Worker|Queue|WorkerPool|QueueEvents)|Worker\.(?:create|run)|(?:create|start|register|run|build)(?:Task)?(?:Workers?|Queues?|Consumer)|(?:worker|queue)\.(?:process|register|consume|add|listen)|(?:task[_-]?queue|queueName|queue_name|worker_concurrency)["']?\s*[:=]|(?:sqs|pubsub|celery)\.(?:send_message|subscribe|task))/i
// the Go calls that the source reader's workerQueue rule finds
const goWorkerRegistration =
	/\b(?:asynq|machinery)\.NewServer\(|\bworker\.New\(|\bwork\.NewWorkerPool\(|\briver\.(?:NewClient|NewWorkers|AddWorker)\(|\b(?:kafka|sarama)\.New(?:Reader|Consumer(?:Group)?)\(|\.Queue(?:Declare|Subscribe|SubscribeSync)\(/
// the Java and Kotlin annotations and calls that the same rule finds
const jvmWorkerRegistration =
	/@(?:Scheduled|(?:Kafka|Rabbit|Sqs|Jms)Listener)\b|\.(?:newWorker|registerWorkflowImplementationTypes|registerActivitiesImplementations)\(/
// the PHP attributes, interfaces and calls that the same rule finds
const phpWorkerRegistration =
	/#\[[^\]]*\bAs(?:CronTask|MessageHandler|PeriodicTask)\b|\bimplements\b.*\bShouldQueue|(?:\bSchedule::|\$schedule->)(?:call|command|exec|job)\(|->basic_consume\(|\b(?:as_(?:enqueue_async|schedule_(?:cron|recurring|single))_action|wp_schedule_(?:single_)?event)\(/
// the C# calls and attributes that the same rule finds. a dictionary has an AddOrUpdate too
const csharpWorkerRegistration =
	/\.(?:Add(?:Consumer(?:s(?:FromNamespaceContaining)?)?|HangfireServer|HostedService|HostedTemporalWorker|Quartz(?:HostedService)?)|ReceiveEndpoint|ScheduleJobs?|UseHangfireServer)[<(]|\b(?:_?r|R|IR)ecurringJobs?(?:Manager)?\.AddOrUpdate[<(]|\bnew\s+(?:BackgroundJobServer|TemporalWorker)\(|\[(?:Blob|CosmosDB|EventGrid|EventHub|Kafka|Queue|RabbitMQ|ServiceBus|Sql|Timer)Trigger\b/

// the Ruby classes, modules and calls that the same rule finds
const rubyWorkerRegistration =
	/\bclass\s+[\w:]+\s*<\s*(?:::)?(?:(?:\w+::)*ApplicationJob|ActiveJob::Base|Karafka::BaseConsumer|Que::Job)\b|\binclude[\s(]+(?:::)?(?:Shoryuken::Worker|Sidekiq::(?:IterableJob|Job|Worker)|Sneakers::Worker|SuckerPunch::Job)\b|\bRufus::Scheduler\b.*\.(?:at|cron|every|in|interval|repeat|schedule\w*)[ (]|\bSidekiq::Cron::Job\.(?:create|load_from_\w+)|^\s*every[ (].*(?:\bdo\b|\{)/

/**
 * Checks whether a line registers a worker or a queue outside quoted strings and comments.
 */
export function isWorkerQueueLine(line: string): boolean {
	const codeLine = line.replace(quotedStringsAndComments, " ").replace(/`[^`]*`/g, " ")
	return [
		workerQueue,
		goWorkerRegistration,
		jvmWorkerRegistration,
		phpWorkerRegistration,
		csharpWorkerRegistration,
		rubyWorkerRegistration,
	].some((workerPattern) => workerPattern.test(codeLine))
}

const releaseInstruction =
	/\b(?:deploy(?:ment|Service|ments)?|rollout|release[-_ ]?(?:service|job|worker)|kubectl\s+(?:apply|set)|helm\s+upgrade|flyctl\s+deploy|kubernetes_(?:deployment|job|stateful_set)|aws_(?:ecs_service|sqs_queue)|northflank_service|statefulset|horizontalpodautoscaler|scaledobject|cronjob)\b/i

// recognize files that control deployment
const deploymentFile =
	/(?:^|\/)(?:[\w.-]+\.Dockerfile|(?:Dockerfile|Jenkinsfile|Procfile)(?:\.[\w.-]+)?|(?:docker-)?compose[\w.-]*\.ya?ml|fly\.toml|render\.ya?ml|\.gitlab-ci\.ya?ml|.*\.tf(?:\.json)?|.*(?:deploy|release|northflank|k8s|kubernetes|workflows)\/?.*)$/i
// the folders of a C# file repeat its namespace, so a folder named Workflows says nothing about a deployment. the
// source reader's namespacePath pattern has the same .NET endings
const dotnetCodePath = /\.(?:cs|cshtml|csproj|razor)$/i

// Config and operational helpers can change an invocation even without a source import. A C# file named Provider does
// not count, because in C# any helper that supplies a value has that name, and neither does a job of Sidekiq named
// Worker.
const modelControlPath =
	/(?:budget|retry|gateway|timeout|checkpoint|litellm|proxy|provider(?![^/]*\.cs$)|reservation|cutoff|concurrency|limiter|resilience|models?Client|modelCall|worker(?![^/]*\.rb$))[^/]*\.(?:jsonc?|ya?ml|toml|properties|[cm]?[jt]sx?|vue|svelte|py|rb|go|rs|java|kts?|php|cs|sh)$/i
const workerControlPath =
	/(?:deploy|release|worker|queue|demand|autoscal|gauge|capacity|kubernetes|northflank|k8s|alert|drain|rollout).*\.(?:jsonc?|ya?ml|toml|properties|[cm]?[jt]sx?|vue|svelte|py|rb|go|rs|java|kts?|php|cs|sh)$|(?:^|\/)config\/(?:horizon\.php|(?:initializers\/)?(?:puma|recurring|resque|schedule|sidekiq)[^/]*\.(?:rb|ya?ml))$/i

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
	// A single config may govern both the provider and the worker. .NET writes a setting's name with capital letters.
	const config = SETTINGS_PATH_PATTERN.test(path) ? (text ?? "") : ""

	// match model controls and provider settings
	if (subject === "aiCalls") {
		return (
			modelControlPath.test(path) ||
			providerRoute.test(config) ||
			/\b(?:budget|token_limit|model_timeout|retry_policy|(?-i:MaxRetryAttempts|ModelTimeout|RetryPolicy|TokenLimit))["']?\s*[:=]/i.test(
				config,
			)
		)
	}

	// check worker configuration and deployment files
	return (
		workerControlPath.test(path) ||
		(deploymentFile.test(path) && !dotnetCodePath.test(path)) ||
		releaseInstruction.test(config) ||
		/\b(?:workers?|queues?|replicas|autoscaling|(?-i:(?:[A-Z]\w*)?Worker(?:Count|s)|ConcurrentMessageLimit|MaxConcurren\w+|PrefetchCount))["']?\s*[:=]/i.test(
			config,
		)
	)
}

// Preserve line numbers when skipping block comments and ignore end-of-line comments outside quoted strings. `#[` opens
// an attribute in PHP and in Rust.
const quotedStringsAndComments =
	/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#(?!\[)[^\n]*|<!--[\s\S]*?-->/g

function isPerformanceDocumentation(path: string): boolean {
	return isGuideCandidate(path) || isReadmePath(path) || /(?:^|\/)(?:docs?|documentation)(?:\/|$)/i.test(path)
}
