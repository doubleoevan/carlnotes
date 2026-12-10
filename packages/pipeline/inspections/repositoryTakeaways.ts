import { createHash } from "node:crypto"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"

type RepositoryFile = InspectionRepositoryMap["files"][number]
type Takeaway = {
	tag: "performance" | "product" | "quality" | "upgrades"
	text: string
	path: string
	line: number
	symbol: string
	digest: string
}
export function repositoryPool(ownerId: string, teamId: string | null, repositoryId: number): string {
	return createHash("sha256")
		.update(JSON.stringify([ownerId, teamId, repositoryId]))
		.digest("hex")
}
// A code edit alone never changes the identity of a rejected statement.
export function takeawayIdentity(fact: Takeaway): string {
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
	files: RepositoryFile[],
	inspectionKind: "performance" | "quality" = "performance",
): Takeaway[] {
	const claims: Takeaway[] = []
	for (const file of files) {
		if (!/^[\w./@+-]+$/.test(file.path) || file.path.length > 210) {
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
function collectQueries(file: RepositoryFile, claims: Takeaway[]): void {
	for (const symbol of file.symbols) {
		if (!symbol.exported || !["function", "class", "def", "func", "fn"].includes(symbol.kind)) {
			continue
		}
		const line = file.queries.find((line) => line >= symbol.line && line <= symbol.endLine)
		if (!line) {
			continue
		}
		const text = `${file.path} contains a database query in ${symbol.name}.`
		if (text.length <= 400) {
			claims.push({ tag: "performance", text, path: file.path, line, symbol: symbol.name, digest: file.hash })
		}
	}
}
