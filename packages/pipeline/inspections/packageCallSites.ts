import { posix } from "node:path"
import { parse } from "@babel/parser"
import traverse, { type NodePath } from "@babel/traverse"
import type { PackageDependency } from "./packageDependencies"

type Binding = { name: string; api: string; replacedMembers?: Set<string> }
type Call = { name: string; site: PackageDependency["packageCallSites"][number] }

function readCalls(
	path: string,
	text: string,
): { calls: Call[]; lineCounts: Map<number, number>; dynamicPackages: Set<string> } {
	// resolve each reference through its lexical binding, including destructured parameters and local shadows
	const tree = parse(text, {
		sourceType: "unambiguous",
		plugins: [
			"decorators-legacy",
			...(/\.[cm]?tsx?$/.test(path) ? ["typescript" as const] : []),
			...(/(?:x|js)$/.test(path) ? ["jsx" as const] : []),
		],
	})
	const imports = new Map<object, Binding>()
	const aliases = new Map<object, object>()
	const writes: { identifier: object; member: string }[] = []
	const calls: Call[] = []
	const lineCounts = new Map<number, number>()
	const dynamicPackages = new Set<string>()
	let unverifiedFetch = false

	// Re-exported fetch calls have no local binding whose options we can verify.
	traverse(tree, {
		AssignmentExpression({ node, scope }) {
			// require a member assignment
			const target = node.left
			if (target.type !== "MemberExpression" || target.object.type !== "Identifier") {
				return
			}
			// record the write against its binding
			const binding = scope.getBinding(target.object.name)
			if (binding) {
				const member = !target.computed && target.property.type === "Identifier" ? target.property.name : "*"
				writes.push({ identifier: binding.identifier, member })
			}
		},
		TSImportEqualsDeclaration({ node }) {
			// check the external module reference
			const reference = node.moduleReference
			if (
				node.importKind !== "type" &&
				reference.type === "TSExternalModuleReference" &&
				reference.expression.value === "node-fetch"
			) {
				// flag the unverified fetch import
				unverifiedFetch = true
			}
		},
		ExportNamedDeclaration({ node }) {
			unverifiedFetch ||= node.exportKind !== "type" && node.source?.value === "node-fetch"
		},
		ExportAllDeclaration({ node }) {
			unverifiedFetch ||= node.exportKind !== "type" && node.source.value === "node-fetch"
		},
		ImportDeclaration({ node }) {
			// skip type-only imports
			if (node.importKind === "type") {
				return
			}
			// visit the runtime specifiers
			for (const specifier of node.specifiers) {
				if (specifier.type === "ImportSpecifier" && specifier.importKind === "type") {
					continue
				}
				// identify the imported api
				const api =
					specifier.type === "ImportSpecifier"
						? specifier.imported.type === "Identifier"
							? specifier.imported.name
							: specifier.imported.value
						: "default"
				// associate the local name with its import
				imports.set(specifier.local, { name: node.source.value, api })
			}
		},
		// Collect aliases now and resolve them after all hoisted imports are known.
		VariableDeclarator({ node, scope, parentPath }) {
			if (!parentPath.isVariableDeclaration({ kind: "const" })) {
				return
			}
			// immutable aliases preserve the export name when the local variable changes
			const initializer = node.init
			if (initializer?.type === "Identifier" && node.id.type === "Identifier") {
				// remember constant identifier aliases
				const binding = scope.getBinding(initializer.name)
				if (binding?.constant) {
					aliases.set(node.id, binding.identifier)
				}
				return
			}
			// require a direct unshadowed require call
			if (
				initializer?.type !== "CallExpression" ||
				initializer.callee.type !== "Identifier" ||
				initializer.callee.name !== "require" ||
				scope.getBinding("require") ||
				initializer.arguments.length !== 1 ||
				initializer.arguments[0]?.type !== "StringLiteral"
			) {
				// skip unsupported initializers
				return
			}
			bindRequire(imports, node, initializer.arguments[0].value)
		},
	})

	resolveBindings(imports, aliases, writes)

	// check the binding again at the call, where a different lexical scope may hide it
	traverse(tree, {
		ImportExpression({ node }) {
			if (isFetchSpecifier(node.source)) {
				unverifiedFetch = true
			}
		},
		ReferencedIdentifier(reference) {
			// A callback, export or other escaping reference may consume library-only options.
			if (reference.isIdentifier()) {
				// resolve the identifier binding
				const binding = reference.scope.getBinding(reference.node.name)
				if (
					binding &&
					imports.get(binding.identifier)?.name === "node-fetch" &&
					!trackedFetchReference(reference, imports)
				) {
					// flag a fetch reference outside the tracked calls
					unverifiedFetch = true
				}
			}
		},
		"CallExpression|OptionalCallExpression|NewExpression"(call) {
			unverifiedFetch = unverifiedFetch || untrackedFetchLoad(call)
			// A benchmark with a line number cannot distinguish neighboring calls.
			const target = callTarget(call)
			const line = target?.symbol.loc?.start.line ?? call.node.loc?.start.line
			countCall(lineCounts, line)
			if (!target) {
				return
			}
			const { symbol, memberName, callArguments, computed } = target
			// never guess a dynamic member or a reassigned binding
			const binding = call.scope.getBinding(symbol.name)
			const imported = binding?.constant ? imports.get(binding.identifier) : undefined
			if (!imported) {
				return
			}
			// distinguish named exports from default imports and direct calls from method calls
			const { packageName, subpath } = packageImport(imported.name)
			if (computed || isReplacedMember(imported, memberName)) {
				dynamicPackages.add(packageName)
				return
			}
			const api = memberName ?? exportName(imported, subpath?.split("/").at(-1) ?? symbol.name)
			const simpleFetch = isSimpleFetch(imported, callArguments, memberName, call)
			calls.push({
				name: packageName,
				site: {
					subpath,
					filePath: path,
					symbolName: symbol.name,
					line: symbol.loc?.start.line ?? 1,
					api,
					simpleFetch: simpleFetch || undefined,
				},
			})
		},
	})
	if (unverifiedFetch) {
		dynamicPackages.add("node-fetch")
	}
	return { calls, lineCounts, dynamicPackages }
}

function resolveBindings(
	imports: Map<object, Binding>,
	aliases: Map<object, object>,
	writes: { identifier: object; member: string }[],
): void {
	// A function can refer to a constant declared later. Resolve each alias after collecting all declarations.
	for (const alias of aliases.keys()) {
		// trace the alias chain
		const path: object[] = []
		let target: object = alias
		while (aliases.has(target)) {
			path.push(target)
			const next = aliases.get(target)
			// remove visited links to break cycles
			aliases.delete(target)
			if (!next) {
				break
			}
			target = next
		}
		// propagate the import to its aliases
		const original = imports.get(target)
		if (original) {
			for (const identifier of path) {
				imports.set(identifier, original)
			}
		}
	}

	// Aliases share a binding, so a write through either name invalidates the same member.
	for (const { identifier, member } of writes) {
		const imported = imports.get(identifier)
		if (imported) {
			imported.replacedMembers ??= new Set()
			imported.replacedMembers.add(member)
		}
	}
}

function isReplacedMember(binding: Binding, member?: string): boolean {
	return !!member && !!(binding.replacedMembers?.has(member) || binding.replacedMembers?.has("*"))
}

function countCall(counts: Map<number, number>, line: number | undefined): void {
	if (line !== undefined) {
		counts.set(line, (counts.get(line) ?? 0) + 1)
	}
}

function trackedFetchReference(reference: NodePath, imports: Map<object, Binding>): boolean {
	const parent = reference.parentPath
	if (parent?.isVariableDeclarator() && parent.node.init === reference.node) {
		return imports.has(parent.node.id)
	}
	return !!((parent?.isCallExpression() || parent?.isOptionalCallExpression()) && parent.node.callee === reference.node)
}

function isFetchSpecifier(
	node: { type: string; value?: unknown; quasis?: { value: { cooked?: string | null } }[] } | undefined,
): boolean {
	return (
		(node?.type === "StringLiteral" && node.value === "node-fetch") ||
		(node?.type === "TemplateLiteral" && node.quasis?.length === 1 && node.quasis[0]?.value.cooked === "node-fetch")
	)
}

// Direct require calls and dynamic imports lack the constant binding used to verify options.
function untrackedFetchLoad(call: NodePath): boolean {
	if (!call.isCallExpression()) {
		return false
	}
	// require a fetch module specifier
	const first = call.node.arguments[0]
	if (!isFetchSpecifier(first)) {
		return false
	}
	// identify dynamic loads
	const callee = call.node.callee
	if (
		callee.type === "Import" ||
		(callee.type === "Identifier" && callee.name === "require" && first?.type === "TemplateLiteral")
	) {
		return true
	}
	// check the remaining identifier calls
	if (callee.type !== "Identifier" || callee.name !== "require" || call.scope.getBinding("require")) {
		return false
	}
	// inspect the declaration receiving the result
	const parent = call.parentPath
	return (
		!parent.isVariableDeclarator() ||
		parent.node.id.type !== "Identifier" ||
		!parent.parentPath.isVariableDeclaration({ kind: "const" })
	)
}

// only a statically named method or a direct identifier identifies a call
function callTarget(call: NodePath):
	| {
			symbol: { name: string; loc?: { start: { line: number } } | null }
			// describe the optional member access
			memberName?: string
			computed?: boolean
			callArguments: { type: string }[]
	  }
	| undefined {
	// accept regular calls, optional calls and constructor calls
	if (!call.isCallExpression() && !call.isOptionalCallExpression() && !call.isNewExpression()) {
		return
	}
	// extract the receiver and arguments
	const { callee, arguments: callArguments } = call.node
	const member = callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression" ? callee : undefined
	const symbol = member?.object ?? callee
	// keep only named receivers
	if (symbol.type !== "Identifier" || (member && !member.computed && member.property.type !== "Identifier")) {
		return
	}
	return {
		symbol,
		computed: member?.computed,
		memberName: member?.property.type === "Identifier" ? member.property.name : undefined,
		callArguments,
	}
}

type Statement = ReturnType<typeof parse>["program"]["body"][number]
type Declarator = Extract<Statement, { type: "VariableDeclaration" }>["declarations"][number]
function bindRequire(imports: Map<object, Binding>, node: Declarator, name: string): void {
	// bind both a namespace and a renamed destructured export
	if (node.id.type === "Identifier") {
		imports.set(node.id, { name, api: "default" })
	} else if (node.id.type === "ObjectPattern") {
		// examine destructured properties
		for (const property of node.id.properties) {
			if (
				property.type === "ObjectProperty" &&
				!property.computed &&
				property.key.type === "Identifier" &&
				property.value.type === "Identifier"
			) {
				// map each binding to its imported member
				imports.set(property.value, { name, api: property.key.name })
			}
		}
	}
}

// A scoped package owns the first two segments. The remaining path identifies the export.
function packageImport(specifier: string): { packageName: string; subpath?: string } {
	const parts = specifier.split("/")
	const end = specifier.startsWith("@") ? 2 : 1
	const subpath = parts.slice(end).join("/")
	return { packageName: parts.slice(0, end).join("/"), subpath: subpath || undefined }
}

function exportName(imported: Binding, local: string): string {
	return imported.api === "default" ? local : imported.api
}

function isSimpleFetch(
	imported: Binding,
	callArguments: { type: string }[],
	memberName: string | undefined,
	call: NodePath,
): boolean {
	return (
		// require a direct default fetch call
		!call.isNewExpression() &&
		imported.name === "node-fetch" &&
		imported.api === "default" &&
		// check the arguments and response usage
		callArguments.length === 1 &&
		["StringLiteral", "TemplateLiteral", "Identifier"].includes(callArguments[0]?.type ?? "") &&
		!memberName &&
		!call.findParent((parent) => parent.isTryStatement()) &&
		usesStandardResponse(call)
	)
}

// Only recommend the built-in when the response stays local and uses standard methods.
function usesStandardResponse(call: NodePath): boolean {
	const result = call.parentPath?.isAwaitExpression() ? call.parentPath : call
	const parent = result.parentPath
	// allow a discarded result
	if (parent?.isExpressionStatement()) {
		return true
	}
	// require an awaited response
	if (!result.isAwaitExpression()) {
		return false
	}
	if (!parent?.isVariableDeclarator() || parent.node.id.type !== "Identifier") {
		return readsStandardMethod(result)
	}
	// check uses of the result binding
	const binding = parent.scope.getBinding(parent.node.id.name)
	return !!binding?.constant && binding.referencePaths.every(readsStandardMethod)
}

function readsStandardMethod(reference: NodePath): boolean {
	// identify the accessed response member
	const member = reference.parentPath
	return !!(
		member?.isMemberExpression() &&
		member.node.object === reference.node &&
		!member.node.computed &&
		member.node.property.type === "Identifier" &&
		// require a direct call to a supported method
		["json", "text", "arrayBuffer", "blob", "formData"].includes(member.node.property.name) &&
		member.parentPath.isCallExpression() &&
		member.parentPath.node.callee === member.node
	)
}

/**
 * Finds the nearest declaring package for both Tech Stack call sites and Quality dependency checks.
 */
export function workspaceForFile(files: Map<string, string>, path: string): string {
	let workspaceDirectory = posix.dirname(path)
	while (workspaceDirectory !== "." && !files.has(posix.join(workspaceDirectory, "package.json"))) {
		workspaceDirectory = posix.dirname(workspaceDirectory)
	}
	return workspaceDirectory
}

/** Maps calls to dependencies and returns the workspaces with unreadable source files. */
export function bindPackageCallSites(
	files: Map<string, string>,
	dependencies: Map<string, PackageDependency>,
	onUnreadableFile?: (path: string) => void,
): Set<string> {
	// Even an invalid manifest is a boundary. Its imports cannot belong to an ancestor.
	const workspacesWithUnreadableFiles = new Set<string>()
	for (const [path, text] of files) {
		if (!canContainPackageCalls(path)) {
			continue
		}
		// read calls for this workspace
		const workspaceDirectory = workspaceForFile(files, path)
		try {
			const { calls, lineCounts, dynamicPackages } = readCalls(path, text)
			// mark dynamically loaded packages incomplete
			for (const name of dynamicPackages) {
				markPackageIncomplete(dependencies, workspaceDirectory, name)
			}
			for (const { name, site } of calls) {
				// attach the site to its dependency
				const dependency = dependencies.get(`${workspaceDirectory}:${name}`)
				if (dependency) {
					addCall(dependency, site, lineCounts)
				} else if (name === "node-fetch") {
					// flag an unresolved fetch dependency
					markPackageIncomplete(dependencies, workspaceDirectory, "node-fetch")
				}
			}
		} catch {
			// The unread file may use a fetch installation hoisted from a parent.
			markPackageIncomplete(dependencies, workspaceDirectory, "node-fetch")
			workspacesWithUnreadableFiles.add(workspaceDirectory)
			onUnreadableFile?.(path)
		}
	}
	return workspacesWithUnreadableFiles
}

function canContainPackageCalls(path: string): boolean {
	return /\.[cm]?[jt]sx?$/.test(path) && !/\.d\.[cm]?ts$/.test(path)
}

// An undeclared import might resolve to a hoisted package. Keep the call out of the parent's evidence.
function markPackageIncomplete(dependencies: Map<string, PackageDependency>, workspace: string, name: string): void {
	for (let directory = workspace; ; directory = posix.dirname(directory)) {
		// look for the dependency in each parent
		const dependency = dependencies.get(directory.concat(":", name))
		if (dependency) {
			// mark its call sites incomplete
			dependency.isPackageCallCoverageIncomplete = true
			return
		}
		// stop at the workspace root
		if (directory === ".") {
			return
		}
	}
}

function addCall(dependency: PackageDependency, site: Call["site"], counts: Map<number, number>): void {
	// Keep independently verified sites even when a comparison on this line is ambiguous.
	dependency.packageCallSites.push(site)
	const sample = dependency.review?.packageReplacementBenchmark
	// compare the sample and line count
	if (
		sample?.benchmarkCallSiteFilePath === site.filePath &&
		sample.benchmarkCallSiteLineNumber === site.line &&
		counts.get(site.line) !== 1
	) {
		// flag the benchmark site
		dependency.isBenchmarkCallSiteAmbiguous = true
	}
}
