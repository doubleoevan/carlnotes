import type { ScanReportCase } from "./scanReportCases"

// Add the expected counts from the case independently of the prompt builder.
type Counts = { kept: number; filtered: number; total: number; reasons: ScanReportCase["filteredCounts"] }
export function scanCounts({
	keptFindings,
	filteredCounts,
}: Pick<ScanReportCase, "keptFindings" | "filteredCounts">): Counts {
	const kept = keptFindings.length
	const filtered = Object.values(filteredCounts).reduce((n, count) => n + count, 0)
	return { kept, filtered, total: kept + filtered, reasons: filteredCounts }
}

const words = [
	"zero",
	"one",
	"two",
	"three",
	"four",
	"five",
	"six",
	"seven",
	"eight",
	"nine",
	"ten",
	"eleven",
	"twelve",
	"thirteen",
	"fourteen",
	"fifteen",
	"sixteen",
	"seventeen",
	"eighteen",
	"nineteen",
]
const tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
const compound = `(?:${tens.join("|")})(?:[- ](?:${words.slice(1, 10).join("|")}))?`
const number = `(\\d+|none|nothing|no|${compound}|${words.join("|")})`
const unit = "(?: (?:findings?|results?|pages?|items?|resources?|links?|articles?))?"
// Capture the category count separately from its optional denominator.
const quantity = `${number}${unit}(?: (?:out of|of) ${number}${unit})?`

const roles = {
	kept: "kept|saved|retained|keeps?",
	filtered: "filtered(?: out)?|discarded|dropped|screened out|set aside",
	total: "total(?:ed)?|in total|in all|overall|covered|reviewed|checked|scanned|looked at|went through|read",
}

const reasonLabels = [
	[/^ (?:as |for |due to )?(?:duplicate content|duplicates?)/, "duplicate content"],
	[/^ (?:as |for )?near[ -]duplicate/, "near-duplicate"],
	[/^ (?:for |as )?(?:low relevance|below (?:the )?relevance)/, "below relevance threshold"],
	[/^ (?:for )?unsafe content/, "unsafe content"],
	[/^ (?:for )?no text to score/, "no text to score"],
] as const

// Add each named reason when a single count covers several causes.
function expectedCount(key: keyof typeof roles, counts: Counts, rest: string): number {
	if (key !== "filtered") {
		return counts[key]
	}
	// Stop at another figure, a different sentence or the end of this clause.
	const reasons = new Set<keyof Counts["reasons"]>()
	let tail = rest
	while (tail.length) {
		const found = reasonLabels.find(([pattern]) => pattern.test(tail))
		if (!found) {
			break
		}
		reasons.add(found[1])
		// A second cause can follow a comma or a conjunction.
		tail = tail.replace(found[0], "").replace(/^s?\s*,?\s*(?:(?:and|or)\s+)?/, " ")
	}
	return reasons.size ? [...reasons].reduce((sum, reason) => sum + (counts.reasons[reason] ?? 0), 0) : counts.filtered
}

// Check every explicit claim in either order. Leave dates, prices, links and list numbering alone.
export function findScanCountError(text: string, counts: Counts): string | undefined {
	const body = text
		.toLowerCase()
		.replace(/\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/[*_]/g, "")
		.replace(/(\d),(?=\d{3}\b)/g, "$1")
	// Check a bare ratio on a numbers line, leaving unrelated figures in the prose alone.
	const fraction = new RegExp(`^${number}${unit} (?:out of|of) ${number}${unit}[.!]?$`, "m").exec(body.trim())
	if (fraction && toNumber(fraction[2]) !== counts.total) {
		return "The overall page count differs from kept plus filtered."
	}
	// Match the count beside each category and reject contradictory repetitions.
	for (const key of ["kept", "filtered", "total"] as const) {
		const mistake = checkCategory(body, key, counts)
		if (mistake) {
			return mistake
		}
	}
	return undefined
}

// Compare each mention of one category against the same authoritative totals.
function checkCategory(body: string, key: keyof typeof roles, counts: Counts): string | undefined {
	const label = `(?:${roles[key]})`
	const after = `${label}(?: count)?(?: was| is| of)?[: ]+${quantity}`
	const before = `${quantity} (?:were |was )?${label}(?: (?:out of|of) ${number})?`
	// Compare repeated mentions independently.
	const claims = new RegExp(`\\b(?:${before}|${after})\\b`, "g")
	for (const match of body.matchAll(claims)) {
		// Read the denominator as the total in “kept 2 of 8 scanned”.
		const value = toNumber((key === "total" ? match[2] : undefined) ?? match[1] ?? match[4])
		const denominator = match[2] ?? match[3] ?? match[5]
		if (denominator && toNumber(denominator) !== counts.total) {
			return "The overall page count differs from kept plus filtered."
		}
		// Use the supplied reason only when the claim names it.
		const expected = expectedCount(key, counts, body.slice(match.index + match[0].length))
		if (value !== expected) {
			return `Incorrect ${key} count. Expected ${expected}.`
		}
	}
	return undefined
}

function toNumber(value: string | undefined): number {
	if (!value || value === "none" || value === "no" || value === "nothing") {
		return 0
	}
	// Handle both hyphenated and spaced tens in the same way.
	if (/^\d+$/.test(value)) {
		return Number(value)
	}
	const [first, last] = value.split(/[- ]/)
	const index = tens.indexOf(first ?? "")
	return index === -1 ? words.indexOf(value) : (index + 2) * 10 + (last ? words.indexOf(last) : 0)
}
