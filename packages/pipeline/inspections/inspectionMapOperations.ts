import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import { isInspectableSource } from "./inspectionFileRules"
import type { CitedSite } from "./inspectionFindingReports"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { SETTINGS_PATH_PATTERN } from "./inspectionStaticChecks"
import { repeatedRemoteCalls } from "./mappedCalls"

/**
 * Checks whether a source location shows an operation worth reviewing.
 */
export function isMapOperation(sourceCandidate: SourceReaderCandidate, lines: string[]): boolean {
	const { path, line, checkName, subject } = sourceCandidate
	const text = lines[line - 1] ?? ""
	if (checkName === "workerQueue") {
		return !!sourceCandidate.checkObservation || registersWorker(path, text, lines)
	}

	// keep model configuration as control evidence for real invocations
	if (checkName === "modelCall") {
		return isInspectableSource(path) && !/^\s*(?:#|\/\/|\/\*|\*)/.test(text)
	}
	if (checkName === "unboundedRead") {
		return subject !== "databaseQueries" || !isPointRead(lines, line)
	}
	return true
}

// distinguish a consumer from queue metadata, producer calls and pool configuration
function registersWorker(path: string, text: string, lines: string[]): boolean {
	if (
		!isInspectableSource(path) ||
		/^\s*(?:import\b|export\s+type\b|#\s|\/\/|--|\/\*|\*|(?:async\s+)?function\b|func\s)/.test(text)
	) {
		return false
	}
	// restrict Go checks to mapped consumers rather than task parameters
	if (path.endsWith(".go")) {
		if (/(?:^|\/)doc\.go$/.test(path)) {
			return false
		}
		return /\b(?:asynq\.NewServer|machinery\.NewServer|worker\.New|work\.NewWorkerPool|river\.(?:NewWorkers|AddWorker)|(?:kafka|sarama)\.New(?:Reader|Consumer(?:Group)?))\s*\(|\.QueueSubscribe(?:Sync)?\(/.test(
			text,
		)
	}
	// identify actual registration querySitesByLoop, never queue names on their own
	if (
		/\b(?:new\s+(?:\w+\.)?(?:Worker(?:Pool)?|Consumer)|Worker\.(?:create|run)|(?:create|start|register|run|build)(?:Task)?(?:Workers?|Consumer)|(?:worker|queue)\.(?:process|register|consume|listen)|(?:pubsub|celery)\.(?:subscribe|task))\s*(?:<[^>]*>)?\s*\(/.test(
			text,
		)
	) {
		return !isThread(text, lines)
	}
	// require explicit registrations for script files where queue words also name imports and types
	if (/\.(?:[cm]?[jt]sx?|vue|svelte|exs?|sql)$/i.test(path)) {
		return false
	}
	// leave the source reader's typed registration checks intact for other languages
	return !/\b(?:task[_-]?queue|queueName|queue_name|worker_concurrency)["']?\s*[:=]|\b(?:queue\.add|new\s+\w*Queue\w*|createQueue|sqs\.send_message)\b/i.test(
		text,
	)
}

// keep browser and runtime threads out of the queue monitoring check
function isThread(text: string, lines: string[]): boolean {
	return (
		/\bnew\s+Worker\s*\(/.test(text) &&
		(/\(\s*new\s+URL\b/.test(text) ||
			lines.some((line) => /\bWorker\b.*(?:from\s+|require\()["'](?:node:)?worker_threads["']/.test(line)))
	)
}

// exclude parallel calls and simple single-table lookups by id
function isPointRead(lines: string[], line: number): boolean {
	const firstLine = lines[line - 1] ?? ""
	if (/\bPromise\.all\s*\(/.test(firstLine) && !/\.(?:select|findMany|findAll)\(/.test(firstLine)) {
		return true
	}
	if (!/\.select\s*\(/.test(firstLine)) {
		return false
	}

	// stop at the first chain boundary and never infer a bound from a later statement
	const selectChain =
		lines
			.slice(line - 1, line + 24)
			.join("\n")
			.split(/;|\n\s*(?:const|let|return|if|await|throw)\b/)[0] ?? ""
	const operation = selectChain.split(/\.select\s*\(/)[1] ?? ""
	// check the predicate on this table alone
	const match = operation.match(/\.from\(\s*(\w+)\s*\)\s*\.where\(\s*(?:and\(\s*)?eq\(\s*(\w+)\.id\s*,\s*[\w.]+\s*\)/)
	return !!match && match[1] === match[2] && !/\b(?:or|union\w*|\w*Join\w*)\s*\(/i.test(operation)
}

/**
 * Collects Performance operations before route and subject ranking.
 */
export function performanceOperations(
	read: InspectionSourceRead,
	snapshot: Map<string, string>,
	querySitesByLoop?: Map<string, CitedSite[]>,
): SourceReaderCandidate[] {
	const files = new Map(read.map.files.map((file) => [file.path, file]))
	const sourceLinesByPath = new Map<string, string[]>()
	const operations = read.candidates.filter((sourceCandidate) => {
		if (!["modelCall", "unboundedRead", "workerQueue"].includes(sourceCandidate.checkName)) {
			return true
		}
		// split only the files these three checks inspect
		const source = sourceLinesByPath.getOrInsertComputed(
			sourceCandidate.path,
			(path) => snapshot.get(path)?.split("\n") ?? [],
		)
		return isMapOperation(sourceCandidate, source)
	})
	// add the remote operation of a client call only once per loop site
	const loopSiteKeys = new Set(
		operations
			.filter(({ checkName }) => checkName === "loopQuery")
			.map(({ path, line }) => JSON.stringify([path, line])),
	)
	repeatedRemoteCalls(files, snapshot, (site, peers) => {
		const requestSite = peers.at(-1)
		const key = JSON.stringify([site.path, site.line])
		querySitesByLoop?.getOrInsertComputed(key, () => []).push(...peers)
		if (!requestSite || loopSiteKeys.has(key)) {
			return
		}
		// keep the loop as the anchor and the transport as its supporting site
		loopSiteKeys.add(key)
		operations.push({
			...site,
			subject: "databaseQueries",
			checkName: "loopQuery",
			queryPath: requestSite.path,
			queryLine: requestSite.line,
		})
	})
	return operations
}

/**
 * Lists the queue controls that fit the scoped prompt and marks a partial list.
 */
export function visibleQueueControls(
	sites: CitedSite[],
	allowedPaths: ReadonlySet<string>,
): { controlSites: CitedSite[]; hasMoreControlSites?: boolean } {
	const controlSites: CitedSite[] = []
	let bytes = 2
	for (const site of sites) {
		if (!allowedPaths.has(site.path)) {
			continue
		}
		// count the brackets, separators and escaped path in the serialized list
		bytes += Buffer.byteLength(JSON.stringify(site)) + (controlSites.length ? 1 : 0)
		if (controlSites.length === 20 || bytes > 4096) {
			return { controlSites, hasMoreControlSites: true }
		}
		controlSites.push(site)
	}
	return { controlSites }
}

/**
 * Locates queue metrics and scaling controls in the selected files.
 */
export function queueControls(read: InspectionSourceRead, snapshot: Map<string, string>): CitedSite[] {
	const sites: CitedSite[] = []
	for (const file of read.map.files) {
		const { path, watchedQueues } = file
		if (watchedQueues === undefined && !SETTINGS_PATH_PATTERN.test(path)) {
			continue
		}
		// search selected settings and mapped queue monitors alone
		const text = snapshot.get(path)
		if (!text) {
			continue
		}
		// name the measurement, never infer coverage from a queue name in a list
		const measurementLineIndex = text
			.split("\n")
			.findIndex((row) => /\b(?:queue\.(?:waiting|active)|getWaitingCount|getActiveCount)\b/i.test(row))
		// convert the match to a one-based source location
		if (measurementLineIndex >= 0) {
			sites.push({ path, line: measurementLineIndex + 1 })
		}
	}
	return sites
}
