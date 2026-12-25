// put the values of properties into a text of a .NET build file. an expression that needs the SDK or the machine has no
// known value
import { canUseDotnetFramework, toDotnetFramework } from "./dotnetFrameworks"

/** Returns the value of a property, an empty text for one that nothing sets, or undefined for an unknown value. */
export type PropertyReader = (propertyName: string) => string | undefined

// the longest text that an expression can turn into. a property can repeat its own value
const MAX_EXPRESSION_LENGTH = 1_024

const PROPERTY_NAME_PATTERN = /^[a-z_][\w-]*$/i
const PROPERTY_PATTERN = /\$\(([a-z_][\w-]*)\)/gi
// a call on the text of a property, such as TargetFramework.StartsWith('net4')
const TEXT_CALL_PATTERN = /^([a-z_][\w-]*)\.(contains|startswith|endswith)\((.*)\)$/is
// a call of MSBuild itself, such as [MSBuild]::IsTargetFrameworkCompatible('$(TargetFramework)', 'net8.0')
const MSBUILD_CALL_PATTERN = /^\[msbuild\]::(\w+)\((.*)\)$/is

/**
 * Puts the values of the properties into a text. Returns undefined if one of the values is unknown.
 */
export function expandMsbuildText(writtenText: string, readProperty: PropertyReader): string | undefined {
	let expandedText = ""
	let readPosition = 0
	while (readPosition < writtenText.length) {
		// copy the plain text before the next expression
		const expressionStart = writtenText.indexOf("$(", readPosition)
		if (expressionStart < 0) {
			expandedText += writtenText.slice(readPosition)
			break
		}

		// put its value in the place of the expression. an expression with no end has no value
		const expressionEnd = findClosingParenthesis(writtenText, expressionStart + 1)
		const expressionValue =
			expressionEnd < writtenText.length
				? readExpression(writtenText.slice(expressionStart + 2, expressionEnd), readProperty)
				: undefined
		if (expressionValue === undefined) {
			return undefined
		}

		// go on after the expression
		expandedText += writtenText.slice(readPosition, expressionStart) + expressionValue
		readPosition = expressionEnd + 1

		// stop before the values of a crafted file add up
		if (expandedText.length > MAX_EXPRESSION_LENGTH) {
			return undefined
		}
	}

	// a list of items and the metadata of an item are not known
	return /[@%]\(/.test(expandedText) ? undefined : expandedText
}

/**
 * Finds the parenthesis that closes an open one. Returns the end of the text if none does.
 */
export function findClosingParenthesis(msbuildText: string, openPosition: number): number {
	let openParenthesisCount = 0
	for (let characterPosition = openPosition; characterPosition < msbuildText.length; characterPosition++) {
		// count the parentheses that are still open
		if (msbuildText[characterPosition] === "(") {
			openParenthesisCount++
		} else if (msbuildText[characterPosition] === ")" && --openParenthesisCount === 0) {
			return characterPosition
		}
	}
	return msbuildText.length
}

function readExpression(expressionText: string, readProperty: PropertyReader): string | undefined {
	if (PROPERTY_NAME_PATTERN.test(expressionText)) {
		return readProperty(expressionText)
	}

	// read a call on a property's text. .NET compares the letter case here, and a path can have either slash
	const [, propertyName, textCallName, textArgument = ""] = expressionText.match(TEXT_CALL_PATTERN) ?? []
	if (propertyName && textCallName) {
		const [propertyValue, searchedText] = [readProperty(propertyName), readArguments(textArgument, readProperty)?.[0]]
		return propertyValue === undefined || searchedText === undefined
			? undefined
			: toTextResult(textCallName.toLowerCase(), toForwardSlashes(propertyValue), toForwardSlashes(searchedText))
	}

	// read a call of MSBuild
	const [, callName = "", argumentText = ""] = expressionText.match(MSBUILD_CALL_PATTERN) ?? []
	const callArguments = readArguments(argumentText, readProperty)
	return callArguments && readMsbuildCall(callName.toLowerCase(), callArguments)
}

function toForwardSlashes(pathText: string): string {
	return pathText.replaceAll("\\", "/")
}

function toTextResult(textCallName: string, propertyValue: string, searchedText: string): string {
	const isTextFound = {
		contains: propertyValue.includes(searchedText),
		startswith: propertyValue.startsWith(searchedText),
		endswith: propertyValue.endsWith(searchedText),
	}[textCallName]
	return isTextFound ? "True" : "False"
}

// read a call that names the family of a framework or compares two frameworks. an unknown framework leaves the call
// undecided
function readMsbuildCall(
	callName: string,
	[firstFrameworkName = "", secondFrameworkName = ""]: string[],
): string | undefined {
	const [firstFramework, secondFramework] = [
		toDotnetFramework(firstFrameworkName),
		toDotnetFramework(secondFrameworkName),
	]
	if (callName === "gettargetframeworkidentifier") {
		return firstFramework?.family
	}

	// the first framework has to be able to use what the second one builds
	if (callName === "istargetframeworkcompatible" && firstFramework && secondFramework) {
		return canUseDotnetFramework(firstFramework, secondFramework) ? "True" : "False"
	}
	return undefined
}

// read the arguments of a call. a call inside an argument is not read, so the work stays in step with the text
function readArguments(argumentText: string, readProperty: PropertyReader): string[] | undefined {
	let hasUnknownValue = false
	const callArguments = argumentText.split(",").map((writtenArgument) => {
		// take the quotes away and put the values of the properties in
		const plainArgument = writtenArgument.trim().replace(/^(['"`])(.*)\1$/s, "$2")
		return plainArgument.replace(PROPERTY_PATTERN, (_, propertyName: string) => {
			const propertyValue = readProperty(propertyName)
			hasUnknownValue ||= propertyValue === undefined
			return propertyValue ?? ""
		})
	})

	// one unknown value leaves the whole call unknown
	return hasUnknownValue || callArguments.some((callArgument) => callArgument.includes("$("))
		? undefined
		: callArguments
}
