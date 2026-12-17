import { createHash } from "node:crypto"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"

// one cited claim and the tag it is filed under
type Takeaway = {
	tag: "performance" | "product" | "quality" | "upgrades" | "security"
	text: string
	path: string
	line: number
	symbol: string
	digest: string
}

// the symbol kinds that declare a function or a class
const functionKinds = ["function", "class", "def", "func", "fn"]

// the exported function names that a Security read cites, for an authentication check or a credential loader
const AUTHENTICATION_NAME_PATTERN = /auth|session|login|signin|permission/i
const CREDENTIAL_LOADER_NAME_PATTERN = /^(?:load|read|get|fetch)\w*?(?:secret|credential|api_?key|password)/i

export function repositoryPool(ownerId: string, teamId: string | null, repositoryId: number): string {
	return createHash("sha256")
		.update(JSON.stringify([ownerId, teamId, repositoryId]))
		.digest("hex")
}
// A code edit alone never changes the identity of a rejected statement.
export function takeawayIdentity(fact: Takeaway): string {
	// hash the tag, path, symbol and wording without case or spacing
	const claim = [fact.tag, fact.path, fact.symbol, fact.text]
		.join("\n")
		.normalize("NFKC")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase()
	return createHash("sha256").update(claim).digest("hex")
}

// Derive only verifiable single-sentence claims from local references. Never ingest Binder prose.
export function toRepositoryTakeaways(
	mapFiles: InspectionRepositoryMapFile[],
	inspectionKind: "performance" | "quality" | "security" = "performance",
): Takeaway[] {
	const claims: Takeaway[] = []
	for (const file of mapFiles) {
		// skip a path that a claim cannot cite as it is
		if (!/^[\w./@+-]+$/.test(file.path) || file.path.length > 210) {
			continue
		}
		// a Security read cites only security facts, never a shared route fact
		if (inspectionKind === "security") {
			collectSecurityFunctions(file, claims)
			continue
		}
		// cite exported domain terms without copying arbitrary rule text
		if (inspectionKind === "quality") {
			const symbol = file.symbols.find(
				(candidateSymbol) =>
					candidateSymbol.exported && ["class", "type", "interface", "enum"].includes(candidateSymbol.kind),
			)
			if (symbol) {
				claims.push({
					tag: "quality",
					text: `${file.path} defines the public ${symbol.kind} ${symbol.name}.`,
					path: file.path,
					line: symbol.line,
					symbol: symbol.name,
					digest: file.hash,
				})
			}
		} else {
			collectQueries(file, claims)
		}
		// cite a route file as a product fact
		const routeLine = file.routes[0]
		if (routeLine && /(^|\/)routes?\//.test(file.path)) {
			claims.push({
				tag: "product",
				text: `${file.path} defines a route.`,
				path: file.path,
				line: routeLine,
				symbol: "route",
				digest: file.hash,
			})
		}
	}
	return claims.slice(0, 100)
}
function collectQueries(mapFile: InspectionRepositoryMapFile, claims: Takeaway[]): void {
	for (const symbol of mapFile.symbols) {
		// cite an exported function only if a query line falls inside it
		if (!symbol.exported || !functionKinds.includes(symbol.kind)) {
			continue
		}
		const line = mapFile.queries.find((line) => line >= symbol.line && line <= symbol.endLine)
		if (!line) {
			continue
		}
		// keep a claim short enough to store
		const text = `${mapFile.path} contains a database query in ${symbol.name}.`
		if (text.length <= 400) {
			claims.push({ tag: "performance", text, path: mapFile.path, line, symbol: symbol.name, digest: mapFile.hash })
		}
	}
}

// Cite exported functions named for a credential loader or an authentication check. The claim says only what the name
// shows, and it names only the file and the function, so it never includes a credential value.
// ponytail: matches names only, read the Security candidate pass's evidence if name matches prove too loose
function collectSecurityFunctions(repositoryFile: InspectionRepositoryMapFile, collectedClaims: Takeaway[]): void {
	for (const fileSymbol of repositoryFile.symbols) {
		// skip anything but an exported function
		if (!fileSymbol.exported || !functionKinds.includes(fileSymbol.kind)) {
			continue
		}
		// name the loader or the check that the function's name shows
		const claimText = CREDENTIAL_LOADER_NAME_PATTERN.test(fileSymbol.name)
			? `${repositoryFile.path} exports ${fileSymbol.name}, named for a credential loader.`
			: AUTHENTICATION_NAME_PATTERN.test(fileSymbol.name)
				? `${repositoryFile.path} exports ${fileSymbol.name}, named for an authentication check.`
				: null
		// keep a claim short enough to store
		if (claimText && claimText.length <= 400) {
			collectedClaims.push({
				tag: "security",
				text: claimText,
				path: repositoryFile.path,
				line: fileSymbol.line,
				symbol: fileSymbol.name,
				digest: repositoryFile.hash,
			})
		}
	}
}
