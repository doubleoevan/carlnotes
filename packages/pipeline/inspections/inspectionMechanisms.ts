// compare verified explanations without treating a shared symptom as a common cause
function mechanismWords(mechanism: string): string[] {
	return (
		mechanism
			.toLowerCase()
			// preserve negation before removing punctuation and citation coordinates
			.replace(/n['’]t\b/g, " not")
			.replace(/[\w./-]+\.\w+:\d+(?:-\d+)?/g, "")
			.match(/[\p{L}\p{N}_]+(?:\.\d+)?|[<>!=]=?|[-+*/%]/gu) ?? []
	)
}

// keep a worked conversion directional even if one writer puts the example before the rule
function readNumericEvidence(text: string): {
	constraints: string
	examples: string[]
	statements: Set<string>
	context: string[]
} {
	const examples: string[] = []
	const rule = text.replace(
		/\b(\d+(?:\.\d+)?(?:\s*[a-zA-Z%]+)?)\s*(?:->|→|\bto become\b|\bbecomes?\b|\bto\b)\s*(\d+(?:\.\d+)?(?:\s*[a-zA-Z%]+)?)/g,
		(_, from: string, to: string) => {
			examples.push(`${from.trim()} → ${to.trim()}`)
			return " "
		},
	)
	// require agreement on operators, limits and negation even outside the shared statement
	const constraints = mechanismWords(rule)
		.filter((word) => /^(?:no$|not$|never$|without$|cannot$|\d|[<>!=+*/%-])/.test(word))
		.join(" ")
	const statements = new Set<string>()
	const context: string[] = []
	for (const sentence of rule.split(/[.!?](?:\s+|$)/)) {
		// omit module qualifiers and grammatical differences around an example
		const words = mechanismWords(sentence.replace(/\b[a-z_]\w*\.(?=[A-Z]\w*)/g, ""))
			.filter((word) => !/^(?:a|an|the|its|also|that)$/.test(word))
			.filter((word) => !examples.length || !/^(?:and|tests?|expects?|examples?)$/.test(word))
			.map((word) => word.replace(/^([a-z]{4,})s$/, "$1"))
		// compare complete quantified statements, never just the shared beginning of a sentence
		const hasExample = examples.length > 0 && namedSymbols(sentence).size > 0
		const hasConstraint = words.some((word) => /^(?:\d|[<>!=+*/%-])/.test(word))
		if ((words.length >= 8 || hasExample) && hasConstraint) {
			statements.add(words.join(" "))
		} else if (words.length) {
			context.push(words.join(" "))
		}
	}
	// keep the rule and the ordered conversions available for independent checks
	return { constraints, examples, statements, context }
}

// extract explicit compound identifiers independently of package qualification
function namedSymbols(text: string): Set<string> {
	return new Set(text.match(/\b(?:[A-Za-z]*[a-z][a-z0-9]*[A-Z][a-zA-Z0-9]*|[a-zA-Z]\w*_\w+)\b/g))
}

/** Returns the condition that prevented two overlapping explanations from matching. */
export function mechanismDifference(left: string, right: string, sharedSiteCount: number): string | undefined {
	// allow an exact explanation at a single verified location
	const first = mechanismWords(left)
	const second = mechanismWords(right)
	if (first.length && first.join(" ") === second.join(" ")) {
		return
	}
	// require independent corroboration for different wording at one shared site
	const firstRule = readNumericEvidence(left)
	const secondRule = readNumericEvidence(right)
	if (firstRule.constraints !== secondRule.constraints) {
		return "The explanations disagree on quantities, operators or negation."
	}
	// preserve the direction of an example separately from its placement
	if (firstRule.examples.join("|") !== secondRule.examples.join("|")) {
		return "The reported input and output examples differ."
	}
	if (!firstRule.constraints || firstRule.statements.isDisjointFrom(secondRule.statements)) {
		return "Different mechanisms. No complete quantified statement matches."
	}
	// A shared limit alone cannot explain different causes at the same sites.
	const hasExampleAndSharedSymbol =
		firstRule.examples.length > 0 && !namedSymbols(left).isDisjointFrom(namedSymbols(right))
	const hasMatchingContext = firstRule.context.join("|") === secondRule.context.join("|")
	if (!hasMatchingContext && !hasExampleAndSharedSymbol) {
		return "The matching quantity is shared context for different causes."
	}
	// Do not discard a second, independent quantified claim on either side.
	if (
		firstRule.statements.size !== secondRule.statements.size ||
		!firstRule.statements.isSubsetOf(secondRule.statements)
	) {
		return "The explanations make additional, different quantitative claims."
	}
	// Require the same named symbol and conversion when only one location matches.
	if (sharedSiteCount < 2 && !hasExampleAndSharedSymbol) {
		return "Only one citation overlaps and the reports lack a shared symbol and worked example."
	}
}
