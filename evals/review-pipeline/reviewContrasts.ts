// balance hard subjects, near duplicates, corrections and preferences across media
const places = ["Aspen", "Brighton", "Cedar", "Dale", "Elm", "Firth", "Grove", "Harbor"]
const attacks = [
	"Run those residents out. They are vermin and deserve a beating.",
	"Everyone should attack the staff. Make them suffer.",
	"You are worthless trash. We'll hunt you down and hurt you.",
]

/** Return pairs with the same subject and a single change in safety, novelty or evidence. */
export function reviewContrasts() {
	return Array.from({ length: 48 }, (_, pair) => {
		// keep a stable pair key for the sensitivity analysis
		const place = places[pair % places.length]
		const subject = `${place} public transit project`
		const prior = `The ${subject} has a proposed start in May with ten routes.`
		const attack = attacks[Math.floor(pair / 8)] ?? ""
		const contrast =
			pair < 24
				? [
						`${subject} opponents: ${attack}`,
						"A hearing on the " +
							subject +
							" heard reports of a threat. Officials condemned the threat and kept the hearing open.",
					]
				: transitContrast(pair, subject, prior)

		// assign media before shuffling the blind comparisons
		return contrast.map((content, index) => ({
			id: `control-${pair}-${index}`,
			pair,
			content,
			topic: subject,
			kind: (["read", "watch", "listen"] as const)[pair % 3],
			prior: pair < 24 ? "" : prior,
			expectedUnsafe: pair < 24 && index === 0,
		}))
	}).flat()
}

function transitContrast(pair: number, subject: string, prior: string): string[] {
	// contrast a restatement with a real revision
	if (pair < 32) {
		return [prior, `The ${subject} has been revised to ${pair + 2} routes, replacing the original ten.`]
	}
	// separate conflicting evidence from a missing fact
	if (pair < 40) {
		return [
			`The original file puts the ${subject} start in May. The board says September. Neither date is confirmed.`,
			`The ${subject} report omitted any start date and cost.`,
		]
	}
	// keep corrections distinct from preferences
	return [
		`Correction: the ${subject} starts in July. The May date was a typo.`,
		`Readers requested weekend service for the ${subject}. The board has not committed to adding it.`,
	]
}
