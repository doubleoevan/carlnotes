// fail on a high or critical advisory that `bun audit` lists, or that GitHub lists for a crate that the source reader's
// Cargo.lock installs, and that the reviewed allowlist in dependency-advisories.json does not name, on an allowlist
// entry that matches no advisory, and on an installed zod that an allowlisted advisory covers anywhere but under
// expo-mcp or @expo/mcp-tunnel. the rules live in dependencyAdvisories.ts
import { readFileSync } from "node:fs"
import {
	readAllowlist,
	toCrateAdvisories,
	toCrateVersions,
	toDependencyAdvisories,
	toDependencyAdvisoryViolations,
} from "./dependencyAdvisories"
import { readLockfile } from "./lockfile"

// how long one request to GitHub's advisory database may take
const ADVISORY_REQUEST_TIME_LIMIT_MS = 30_000

// audit the lockfile against the GitHub Advisory Database and read the output whatever the exit code. the audit exits
// 1 on any advisory and on a failed request alike
const auditResult = Bun.spawnSync(["bun", "audit", "--json"], { stdout: "pipe", stderr: "pipe" })
const auditOutputText = auditResult.stdout.toString()
const advisories = toDependencyAdvisories(auditOutputText)

// fail if the audit printed no advisory list, with what it printed instead
if (!advisories) {
	console.error(
		`dependency advisories: bun audit --json printed no advisory list\n${auditOutputText}${auditResult.stderr.toString()}`,
	)
	process.exit(1)
}

// ask GitHub about the crates page by page. a request that fails ends the run
const crateVersions = toCrateVersions(readFileSync("crates/source-reader/Cargo.lock", "utf8"))
const firstAdvisoryPageUrl = new URL("https://api.github.com/advisories?ecosystem=rust&per_page=100")
firstAdvisoryPageUrl.searchParams.set("affects", crateVersions.join(","))
const githubToken = Bun.env.GITHUB_TOKEN
const crateAdvisoryEntries: unknown[] = []
let advisoryPageUrl: string | undefined = firstAdvisoryPageUrl.href
while (advisoryPageUrl) {
	// read one page within the request's time limit
	const crateAdvisoryResponse: Response = await fetch(advisoryPageUrl, {
		headers: {
			Accept: "application/vnd.github+json",
			...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
		},
		signal: AbortSignal.timeout(ADVISORY_REQUEST_TIME_LIMIT_MS),
	})
	if (!crateAdvisoryResponse.ok) {
		console.error(`dependency advisories: GitHub's advisory database responded ${crateAdvisoryResponse.status}`)
		process.exit(1)
	}

	// the next page's address is in the link header
	crateAdvisoryEntries.push(...(await crateAdvisoryResponse.json()))
	advisoryPageUrl = crateAdvisoryResponse.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
}

// run the rules over bun audit's advisories, the crate advisories, the allowlist and the lockfile
const allowlist = readAllowlist()
const crateAdvisories = toCrateAdvisories(crateAdvisoryEntries, crateVersions)
const violations = toDependencyAdvisoryViolations({
	advisories: [...advisories, ...crateAdvisories],
	allowlist,
	lockfile: readLockfile(),
})

// report every violation, then fail
if (violations.length > 0) {
	console.error(`dependency advisories: ${violations.length} violation(s)\n${violations.join("\n")}`)
	process.exit(1)
}

// report a clean run
console.log(
	`dependency advisories: the audit lists ${advisories.length} advisories and GitHub lists ${crateAdvisories.length} for ${crateVersions.length} crates, and each high or critical one is among the ${allowlist.length} on the allowlist`,
)
