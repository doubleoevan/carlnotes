// decide the condition of a .NET build file. a condition that needs the SDK or the machine stays undecided
import { expandMsbuildText, findClosingParenthesis, type PropertyReader } from "./msbuildExpressions"

// a word, a quoted text or an operator of a condition
type ConditionPart = { kind: "text" | "operator"; text: string }

const CONDITION_OPERATORS = ["==", "!=", "<=", ">=", "<", ">", "!", "(", ")"]
const COMPARING_OPERATORS = new Set(["==", "!=", "<=", ">=", "<", ">"])

// a condition with the position of the next part to read
type ConditionCursor = { conditionParts: ConditionPart[]; position: number; readProperty: PropertyReader }

/**
 * Decides a condition. Returns undefined if the condition depends on an unknown value or can't be read.
 */
export function evaluateMsbuildCondition(conditionText: string, readProperty: PropertyReader): boolean | undefined {
	const conditionCursor: ConditionCursor = {
		conditionParts: listConditionParts(conditionText),
		position: 0,
		readProperty,
	}
	const isConditionMet = readAlternatives(conditionCursor)
	return conditionCursor.position === conditionCursor.conditionParts.length ? isConditionMet : undefined
}

function listConditionParts(conditionText: string): ConditionPart[] {
	const conditionParts: ConditionPart[] = []
	let readPosition = 0
	while (readPosition < conditionText.length) {
		// pass over a blank
		if (/\s/.test(conditionText.charAt(readPosition))) {
			readPosition++
			continue
		}

		// take an operator
		const conditionOperator = CONDITION_OPERATORS.find((operatorText) =>
			conditionText.startsWith(operatorText, readPosition),
		)
		if (conditionOperator) {
			conditionParts.push({ kind: "operator", text: conditionOperator })
			readPosition += conditionOperator.length
			continue
		}

		// take a quoted text without its quotes, or a word
		const isQuoted = conditionText[readPosition] === "'"
		const textStart = isQuoted ? readPosition + 1 : readPosition
		const textEnd = findTextEnd(conditionText, textStart, isQuoted ? /'/ : /[\s()!=<>']/)
		conditionParts.push(toTextPart(conditionText.slice(textStart, textEnd), isQuoted))
		readPosition = isQuoted ? textEnd + 1 : textEnd
	}
	return conditionParts
}

// the words that join two conditions are operators
function toTextPart(partText: string, isQuoted: boolean): ConditionPart {
	const isLogicalOperator = !isQuoted && /^(?:and|or)$/i.test(partText)
	return isLogicalOperator ? { kind: "operator", text: partText.toLowerCase() } : { kind: "text", text: partText }
}

// find the end of a text. an expression inside it can hold quotes and blanks of its own
function findTextEnd(conditionText: string, textStart: number, endPattern: RegExp): number {
	let characterPosition = textStart
	while (characterPosition < conditionText.length) {
		// pass over an expression as a whole
		if (conditionText.startsWith("$(", characterPosition)) {
			characterPosition = findClosingParenthesis(conditionText, characterPosition + 1) + 1
			continue
		}

		// stop at the end of the text
		if (endPattern.test(conditionText.charAt(characterPosition))) {
			return characterPosition
		}
		characterPosition++
	}
	return conditionText.length
}

// one of the joined conditions has to hold
function readAlternatives(conditionCursor: ConditionCursor): boolean | undefined {
	const requirementResults = [readRequirements(conditionCursor)]
	while (consumeOperator(conditionCursor, "or")) {
		requirementResults.push(readRequirements(conditionCursor))
	}

	// one met condition is enough, no matter what the undecided ones say
	if (requirementResults.includes(true)) {
		return true
	}
	return requirementResults.includes(undefined) ? undefined : false
}

// each of the joined conditions has to hold
function readRequirements(conditionCursor: ConditionCursor): boolean | undefined {
	const requirementResults = [readRequirement(conditionCursor)]
	while (consumeOperator(conditionCursor, "and")) {
		requirementResults.push(readRequirement(conditionCursor))
	}

	// one unmet condition is enough, no matter what the undecided ones say
	if (requirementResults.includes(false)) {
		return false
	}
	return requirementResults.includes(undefined) ? undefined : true
}

function readRequirement(conditionCursor: ConditionCursor): boolean | undefined {
	if (consumeOperator(conditionCursor, "!")) {
		const isConditionMet = readRequirement(conditionCursor)
		return isConditionMet === undefined ? undefined : !isConditionMet
	}

	// read a condition in parentheses. this part stays undecided if its last parenthesis is missing
	if (consumeOperator(conditionCursor, "(")) {
		const isConditionMet = readAlternatives(conditionCursor)
		return consumeOperator(conditionCursor, ")") ? isConditionMet : undefined
	}
	return readComparison(conditionCursor)
}

function readComparison(conditionCursor: ConditionCursor): boolean | undefined {
	const firstText = consumeText(conditionCursor)
	if (firstText === undefined) {
		return undefined
	}

	// a function such as Exists('file.props') needs the machine
	const comparisonPart = conditionCursor.conditionParts[conditionCursor.position]
	if (comparisonPart?.kind === "operator" && comparisonPart.text === "(") {
		skipFunctionArguments(conditionCursor)
		return undefined
	}

	// a text alone has to be true or false
	const firstValue = expandMsbuildText(firstText, conditionCursor.readProperty)?.toLowerCase()
	if (comparisonPart?.kind !== "operator" || !COMPARING_OPERATORS.has(comparisonPart.text)) {
		return firstValue === "true" || (firstValue === "false" ? false : undefined)
	}

	// compare two texts in any letter case. the order of two numbers is not decided
	conditionCursor.position++
	const secondText = consumeText(conditionCursor)
	if (firstValue === undefined || secondText === undefined || !["==", "!="].includes(comparisonPart.text)) {
		return undefined
	}
	const secondValue = expandMsbuildText(secondText, conditionCursor.readProperty)?.toLowerCase()
	return secondValue === undefined ? undefined : (firstValue === secondValue) === (comparisonPart.text === "==")
}

// pass over the arguments of a function and its last parenthesis
function skipFunctionArguments(conditionCursor: ConditionCursor): void {
	let openParenthesisCount = 0
	do {
		const conditionPart = conditionCursor.conditionParts[conditionCursor.position++]

		// count the parentheses that are still open
		if (conditionPart?.kind === "operator" && conditionPart.text === "(") {
			openParenthesisCount++
		} else if (!conditionPart || (conditionPart.kind === "operator" && conditionPart.text === ")")) {
			openParenthesisCount--
		}
	} while (openParenthesisCount > 0 && conditionCursor.position < conditionCursor.conditionParts.length)
}

function consumeOperator(conditionCursor: ConditionCursor, operatorText: string): boolean {
	const conditionPart = conditionCursor.conditionParts[conditionCursor.position]
	const isExpectedOperator = conditionPart?.kind === "operator" && conditionPart.text === operatorText
	conditionCursor.position += isExpectedOperator ? 1 : 0
	return isExpectedOperator
}

function consumeText(conditionCursor: ConditionCursor): string | undefined {
	const conditionPart = conditionCursor.conditionParts[conditionCursor.position]
	if (conditionPart?.kind !== "text") {
		return undefined
	}
	conditionCursor.position++
	return conditionPart.text
}
