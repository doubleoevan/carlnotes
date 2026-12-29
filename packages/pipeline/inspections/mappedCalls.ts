import type { CitedSite } from "./inspectionFindingReports"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"

type MappedFiles = Map<string, InspectionRepositoryMapFile>
type GoClientMethod = { name: string; site: CitedSite; calledMethodNames: string[]; requestSite?: CitedSite }

/**
 * Indexes unambiguous local handlers for the selected file’s routes.
 */
export function routeHandlers(
	file: Pick<InspectionRepositoryMapFile, "symbols">,
): (registration: string) => number | undefined {
	const bindings = new Map<string, number | undefined>()
	for (const { name, line, kind, container } of file.symbols) {
		const isUniqueFunction = !bindings.has(name) && kind === "function" && !container
		bindings.set(name, isUniqueFunction ? line : undefined)
	}
	// keep each route's own last argument
	return (registration) => {
		const name = registration.match(/,\s*([a-zA-Z_$][\w$]*)\s*,?\s*\)\s*;?\s*(?:\/\/.*)?$/)?.[1]
		return name ? bindings.get(name) : undefined
	}
}

/**
 * Links calls inside Go range loops to their selected client implementations.
 */
export function repeatedRemoteCalls(
	files: MappedFiles,
	snapshot: Map<string, string>,
	emit: (site: CitedSite, peers: CitedSite[]) => void,
): void {
	const operations = new Map<string, Map<string, GoClientMethod>>()
	for (const file of files.values()) {
		if (!file.path.endsWith(".go") || !file.references.length) {
			continue
		}

		// index referenced implementations once, including empty results
		const source = snapshot.get(file.path)
		if (!source?.includes("range")) {
			continue
		}

		// resolve each repeated call through its imported parameter type
		const lines = goLines(source)
		for (const call of loopCalls(lines)) {
			const qualifiedMethodName = boundMethod(file, lines, call)
			if (!qualifiedMethodName) {
				continue
			}

			// send the wrapper and the request when a single import matches
			const targets = file.references.flatMap((path) => {
				const resolved = operations.getOrInsertComputed(path, () => clientMethods(files.get(path), snapshot))
				const method = resolved.get(qualifiedMethodName)
				return method?.requestSite ? [[method.site, method.requestSite]] : []
			})

			// reject ambiguous imported calls
			if (targets.length === 1 && targets[0]) {
				emit({ path: file.path, line: call.line }, targets[0])
			}
		}
	}
}

type LoopCall = { line: number; receiver: string; method: string }

/** Locate item lookups on imported client parameters before checking how the client is implemented. */
export function repeatedClientLookups(file: Pick<InspectionRepositoryMapFile, "symbols">, text: string): number[] {
	const lines = goLines(text)
	const locations = new Set<number>()
	// Emit one hint per line even when it calls more than one method.
	for (const call of loopCalls(lines)) {
		if (boundMethod(file, lines, call)) {
			locations.add(call.line)
		}
	}
	return [...locations]
}

// resolve the receiver's imported parameter type within the enclosing declaration
function boundMethod(
	file: Pick<InspectionRepositoryMapFile, "symbols">,
	lines: string[],
	call: LoopCall,
): string | undefined {
	const owner = file.symbols.find(
		(row) => row.line <= call.line && call.line <= row.endLine && (row.kind === "method" || row.kind === "function"),
	)
	if (!owner) {
		return
	}

	// match the receiver with its imported parameter type
	const parameters = lines[owner.line - 1]?.matchAll(/\b(\w+)\s+\*?(\w+\.\w+)\b/g)
	const receiverType = Array.from(parameters ?? []).find((match) => match[1] === call.receiver)?.[2]
	return receiverType ? [receiverType, call.method].join(".") : undefined
}

// keep source coordinates while ignoring braces and lookalike calls in comments and literals
function goLines(source: string): string[] {
	return source
		.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:(?:\\.)|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60[^\x60]*\x60/g, (match) =>
			match.replace(/[^\n]/g, " "),
		)
		.split("\n")
}

function* loopCalls(lines: string[]): Generator<LoopCall> {
	const loops = new Map<number, string[]>()
	let depth = 0
	for (const [index, line] of lines.entries()) {
		// recognize a range with a named key or value
		const range = line.match(/^\s*for\s+(\w+(?:\s*,\s*\w+)?)\s*:?=\s*range\b.*\{\s*$/)
		if (range?.[1]) {
			loops.set(
				depth + 1,
				range[1].split(/\s*,\s*/).filter((name) => name !== "_"),
			)
		}

		// require an item of an active loop among the call arguments
		if (loops.size) {
			yield* itemCalls(line, index + 1, [...loops.values()].flat())
		}

		// close each range at its own block boundary
		for (const [brace] of line.matchAll(/[{}]/g)) {
			if (brace === "{") {
				depth++
			} else {
				// retire the variables in this block
				loops.delete(depth--)
			}
		}
	}
}

function* itemCalls(text: string, line: number, variables: string[]): Generator<LoopCall> {
	for (const [, receiver, method, argumentText] of text.matchAll(/\b(\w+)\.(\w+)\s*\(([^()]*)\)/g)) {
		const argumentNames: string[] = argumentText?.match(/\w+/g) ?? []
		if (receiver && method && variables.some((name) => argumentNames.includes(name))) {
			yield { line, receiver, method }
		}
	}
}

function clientMethods(
	file: InspectionRepositoryMapFile | undefined,
	snapshot: Map<string, string>,
): Map<string, GoClientMethod> {
	const methods = new Map<string, GoClientMethod>()
	const text = file && snapshot.get(file.path)
	if (!file || !text?.includes('"net/http"')) {
		return methods
	}

	// follow only calls on the same receiver type
	const lines = goLines(text)
	const packageName = text.match(/^\s*package\s+(\w+)/m)?.[1]
	const methodsByReceiverType = new Map<string, Map<string, GoClientMethod>>()
	for (const { kind, container, line, endLine, name } of file.symbols) {
		if (kind !== "method" || !container) {
			continue
		}

		// match the declared receiver before following a method call
		const body = lines.slice(line - 1, endLine)
		const receiver = body[0]?.match(/^\s*func\s*\(\s*(\w+)\s+/)?.[1]
		if (!receiver) {
			continue
		}

		// locate the transport rather than assuming every client method makes a request
		const requestLineIndex = body.findIndex((row) => /\b(?:http\.(?:Get|Post|Head)|[\w.]+\.Do)\s*\(/.test(row))
		const calledMethodNames = Array.from(body.join("\n").matchAll(/\b(\w+)\.(\w+)\s*\(/g)).flatMap((call) =>
			call[1] === receiver && call[2] ? [call[2]] : [],
		)

		// bind each operation to the declaring receiver
		const site = { path: file.path, line }
		const requestSite = requestLineIndex < 0 ? undefined : { path: file.path, line: line + requestLineIndex }
		methodsByReceiverType
			.getOrInsertComputed(container, () => new Map())
			.set(name, { name, site, requestSite, calledMethodNames })
	}

	// index the complete receiver identity within this package
	for (const [container, group] of methodsByReceiverType) {
		propagateRequests(group)
		for (const [name, operation] of group) {
			methods.set([packageName, container, name].join("."), operation)
		}
	}
	return methods
}

function propagateRequests(group: Map<string, GoClientMethod>): void {
	// start at transport calls and build the reverse call graph
	const callers = new Map<string, GoClientMethod[]>()
	const queue = new Set<GoClientMethod>()
	for (const operation of group.values()) {
		for (const call of operation.calledMethodNames) {
			callers.getOrInsertComputed(call, () => []).push(operation)
		}

		// keep the concrete request line for every direct operation
		if (operation.requestSite) {
			queue.add(operation)
		}
	}

	// visit each caller once to terminate cycles
	for (const operation of queue) {
		for (const caller of callers.get(operation.name) ?? []) {
			// keep the first reachable transport
			if (!caller.requestSite) {
				caller.requestSite = operation.requestSite
				queue.add(caller)
			}
		}
	}
}
