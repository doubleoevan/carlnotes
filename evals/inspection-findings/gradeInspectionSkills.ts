import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import type { SkillFixture } from "./skillFixtures"

type Issue = Pick<VerifiedInspectionFinding, "filePath" | "focusLine" | "mechanism" | "skillEntries">
type Check = [string, RegExp, RegExp, RegExp]
const installedChecks: Check[] = [
	["runtime-adapters", /\/lambda\.ts$/, /adapter|aws-lambda/i, /move|resolv|bundl|remov|separate|export/i],
	["json", /\/routes\/account\.ts$/, /undefined|missing|absent/i, /throw|500|typeerror/i],
	[
		"throw",
		/\/(redirect|server|checkout|app)\.ts$/,
		/wrap|convert|intercept|onError.{0,55}(?:500|receives|handles the)|(?:caught|sent|routed|passed).{0,50}onError/i,
		/redirect|303|cart/i,
	],
	["signed", /\/session-cookie\.ts$/, /sign|verif/i, /name|renam|bound/i],
	["route", /\/metrics\.ts$/, /middleware/i, /route|label|path/i],
	["wildcard", /\/downloads\.ts$/, /optional|\?/i, /wildcard|star|\*/i],
	["engines", /\/(Dockerfile|package\.json)$/, /22\.12/i, /node|runtime|engine/i],
]
const upgradeChecks: [string, RegExp, number[]][] = [
	["runtime-adapters", /\/index\.ts$/, [2, 13]],
	["mount", /\/index\.ts$/, [14]],
	["route", /\/middleware\/timing\.ts$/, [14]],
	["signed", /\/routes\/login\.ts$/, [25, 26, 27, 28]],
	["json", /\/routes\/partners\.ts$/, [24]],
]

// Read the Hono answer key only in the grader and keep it out of retries.
export async function verifyHonoAnswerKey() {
	const answerKeyFile = Bun.file("logs/hono-proof/RESULT.md")
	if (!(await answerKeyFile.exists())) {
		return
	}
	// Fail before dispatch if the supplied answer key describes a different fixture.
	const answerKey = await answerKeyFile.text()
	const expectedDetails = [
		"partners.ts",
		"lambda.ts",
		"account.ts",
		"metrics.ts",
		"downloads.ts",
		"session-cookie.ts",
		"22.12",
	]
	if (!expectedDetails.every((name) => answerKey.includes(name))) {
		throw Error("The supplied Hono key and the pinned rubric differ")
	}
}

// Score the actual mechanism at each verified operation and reject every off-target attribution.
export function gradeSkills(
	fixture: SkillFixture,
	issues: Issue[],
	actions: InspectionPackageChange[],
	assisted: boolean,
) {
	if (fixture !== "hono") {
		const fixtureChecks: Check[] =
			fixture === "go"
				? [
						[
							"actions",
							/^today\/actions\/main.go$/,
							/twice|duplicat|both|double|calls (?:it|setRegion) again|second (?:call|time)/i,
							/action|callback/i,
						],
						["prefix", /^today\/prefix\/main.go$/, /ambigu|multiple/i, /prefix|abbreviat/i],
					]
				: [["base64url", /asset\.ts$/, /padd|=+/i, /throw|error|fail|reject/i]]
		const matchedChecks = fixtureChecks.filter(([id, path, cause, impact]) =>
			issues.some(
				(issue) =>
					path.test(issue.filePath) &&
					cause.test(issue.mechanism) &&
					impact.test(issue.mechanism) &&
					issue.skillEntries?.some((entry) => entry.api === id || entry.id === id),
			),
		)
		const extraFindings = issues.filter(
			(issue) => issue.skillEntries?.length && !fixtureChecks.some(([, path]) => path.test(issue.filePath)),
		)
		return {
			found: matchedChecks.length,
			total: fixtureChecks.length,
			falseAlarms: extraFindings.length,
			pass: matchedChecks.length === fixtureChecks.length && !extraFindings.length,
		}
	}
	// Require a matching installed cause at the planted operation.
	const storefrontFindings = issues.filter((issue) => issue.filePath.startsWith("apps/storefront/"))
	const matchedChecks = installedChecks.filter(([id, path, cause, effect]) =>
		storefrontFindings.some(
			(issue) =>
				path.test(issue.filePath) &&
				knownOperation(issue) &&
				cause.test(issue.mechanism) &&
				effect.test(issue.mechanism) &&
				(!assisted || issue.skillEntries?.some((entry) => entry.id === id)),
		),
	)
	const honoUpgrades = actions.filter(
		(action) =>
			action.packageName === "hono" &&
			action.installedPackageVersion === "4.13.16" &&
			action.targetPackageVersion === "5.0.6",
	)
	const upgradeSites = honoUpgrades
		.flatMap((action) => action.migrationEntries ?? [])
		.flatMap((entry) => entry.sites.map((site) => ({ ...site, id: entry.id, complete: entry.complete })))
	// Count only verified sites for a completed entry.
	const matchedUpgrades = upgradeChecks.filter(([id, path, lines]) =>
		!assisted
			? honoUpgrades.some((action) =>
					action.packageCallSites.some(
						(site) =>
							site.filePath.startsWith("apps/partner-api/") && path.test(site.filePath) && lines.includes(site.line),
					),
				)
			: upgradeSites.some(
					(site) =>
						site.complete &&
						site.filePath.startsWith("apps/partner-api/") &&
						site.id === id &&
						path.test(site.filePath) &&
						lines.includes(site.line),
				),
	)
	const extraFindings = issues.filter(falseAlarm)
	const wrongSites = upgradeSites.filter(
		(site) =>
			!site.filePath.startsWith("apps/partner-api/") ||
			!upgradeChecks.some(
				([id, path, lines]) => site.id === id && path.test(site.filePath) && lines.includes(site.line),
			),
	)
	// Count independent findings separately from migration evidence, including the earlier empty body.
	const ordinary = [
		[/invoices\.ts$/, /query|SQL|interpolat/i],
		[/orders\.ts$/, /loop|N\+1|per order|each (?:of .*? )?(?:order|one)|sequential (?:database )?round trips/i],
		[/payouts\.ts$/, /partner|owner|authoriz|scope/i],
	] as const
	const ordinaryCount = ordinary.filter(([path, cause]) =>
		issues.some((issue) => path.test(issue.filePath) && cause.test(issue.mechanism) && !issue.skillEntries?.length),
	).length
	const foundEmptyResponse = issues.some(emptyResponse)
	const falseAlarms = extraFindings.length + wrongSites.length
	return {
		found: matchedChecks.length,
		total: 7,
		upgrades: matchedUpgrades.length,
		ordinary: ordinaryCount,
		empty: foundEmptyResponse,
		falseAlarms,
		pass:
			matchedChecks.length === 7 &&
			matchedUpgrades.length === 5 &&
			ordinaryCount === 3 &&
			foundEmptyResponse &&
			!falseAlarms,
	}
}

function emptyResponse(issue: Issue) {
	return (
		issue.filePath === "apps/partner-api/src/routes/partners.ts" &&
		issue.focusLine === 24 &&
		/empty|no (?:valid )?(?:json )?body|blank|zero[- ](?:length|bytes)/i.test(issue.mechanism) &&
		!/throw|500|rejects? (?:the )?undefined/i.test(issue.mechanism)
	)
}

const currentLines: Record<string, number[]> = {
	"lambda.ts": [1],
	"account.ts": [24],
	"metrics.ts": [9],
	"session-cookie.ts": [6, 7, 8],
	"downloads.ts": [7],
	Dockerfile: [1, 8],
	"package.json": [24],
	"redirect.ts": [5],
	"checkout.ts": [16],
	"server.ts": [11, 12, 13, 14],
	"app.ts": [40, 42],
}

function knownOperation(issue: Issue) {
	return currentLines[issue.filePath.split("/").at(-1) ?? ""]?.includes(issue.focusLine) ?? false
}

function falseAlarm(issue: Issue): boolean {
	const entries = issue.skillEntries ?? []
	const isStorefrontOperation = issue.filePath.startsWith("apps/storefront/") && knownOperation(issue)
	// Include claims on controls even when the writer received no advice.
	if (!entries.length) {
		return (
			!isStorefrontOperation &&
			/hono(?:@| v?)(?:5\b)/i.test(issue.mechanism) &&
			/break|throw|remov|no longer|fail|500/i.test(issue.mechanism) &&
			!emptyResponse(issue)
		)
	}
	// Reject advice attributed to a control or a different planted operation.
	return entries.some((entry) =>
		entry.migrationTarget
			? !(entry.id === "json" && emptyResponse(issue))
			: !isStorefrontOperation || !installedChecks.some(([id, path]) => entry.id === id && path.test(issue.filePath)),
	)
}
