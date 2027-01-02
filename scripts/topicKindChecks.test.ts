// checks that no code guesses a Topic's kind from whether the Topic has an inspection kind or a package.
// the stored kind and its definition in packages/contracts/topicKinds.ts say what a Topic can do
import { expect, test } from "bun:test"
import { parse } from "@babel/parser"
import { child, nodes, type SyntaxNode, syntaxChildren, syntaxName, syntaxPosition } from "./componentSyntax"
import { readSourceFiles } from "./sourceFiles"

// the fields that name a Topic's Inspection or its package, and the functions that read a value as a yes or a no
const TOPIC_KIND_DETAIL_FIELDS = new Set(["inspectionKind", "packageSkill", "topicInspectionKind", "topicPackageSkill"])
const YES_OR_NO_FUNCTION_NAMES = new Set(["Boolean", "isNull", "isNotNull"])

// the files and folders that may read these fields as a yes or a no, each with the reason.
// a path that ends in a slash is a folder
const ALLOWED_GUESS_PATHS: Record<string, string> = {
	"packages/contracts/topicKinds.ts": "it reads the kind from a response of an earlier release",
	"packages/models/": "an Inspection's model call names its kind, and every other call has none",
	"packages/pipeline/inspections/": "an Inspection's own files ask which of the four kinds it is",
	"packages/core/hooks/useInspectionWorkspaces.ts": "the price of an Inspection depends on its kind",
	"packages/db/packageSkills.ts": "it joins a published Skill to the Topic that follows its package",
	"packages/core/components/InspectionStartButton.tsx": "the window's title and its AI models depend on the kind",
	"packages/core/components/SkillTopicSection.tsx": "it shows the package's name and its Skill",
	"packages/core/lib/saveTopic.ts": "it checks the package that the edit form sends",
	"apps/api/topic/createTopic.ts": "it checks and saves the package of a new Topic",
	"apps/api/topic/fixedTopicSettings.ts": "it checks whether the edit form's save names a package",
	"apps/api/topic/packageSkill.ts": "it sets and clears a Topic's package",
	"apps/api/topic/skillTeam.ts": "the package of a Skill says which language its Team gets",
	"apps/api/topic/topics.ts": "it reads the published Skill of a Topic's package",
	"apps/api/mcp/searchResults.ts": "it names the package in the text of a search result",
	"apps/worker/workflows/closeTopicScanActivities.ts": "a Scan starts the update of its package's Skill",
}

// the names of the tests, stories and fixtures, which this check leaves out
const TEST_FILE_PATTERN = /\.(?:test|smoke|stories)\.|Stories\.|Fixtures?\.|SmokeSections\./

test("only a listed file or folder reads an inspection kind or a package as a yes or a no", () => {
	const topicKindGuesses: string[] = []
	const usedGuessPaths = new Set<string>()
	// read every source file of the apps and the packages except the tests
	for (const { filePath, fileText } of readSourceFiles(["apps", "packages"])) {
		if (!/\.tsx?$/.test(filePath) || TEST_FILE_PATTERN.test(filePath)) {
			continue
		}
		// find the listed path that allows this file
		const allowedGuessPath = Object.keys(ALLOWED_GUESS_PATHS).find((guessPath) =>
			guessPath.endsWith("/") ? filePath.startsWith(guessPath) : filePath === guessPath,
		)
		for (const guessLineNumber of findTopicKindGuessLines({ fileText, hasJsx: filePath.endsWith(".tsx") })) {
			// record that the listed path is needed, or record the line as a guess
			if (allowedGuessPath) {
				usedGuessPaths.add(allowedGuessPath)
			} else {
				topicKindGuesses.push(`${filePath}:${guessLineNumber}`)
			}
		}
	}
	// expect no guess outside the list, and no listed path without a guess.
	// toTopicKindDefinition and isInspectionTopic read the kind without a guess
	expect(topicKindGuesses).toEqual([])
	expect(Object.keys(ALLOWED_GUESS_PATHS).filter((guessPath) => !usedGuessPaths.has(guessPath))).toEqual([])
})

test("the check finds each way to guess a Topic's kind", () => {
	for (const kindGuessCode of [
		// a condition, alone, in a chain, and in markup
		"if (topic.inspectionKind) {}",
		"const label = topic?.packageSkill ? 'Skill' : 'Topic'",
		"const isShown = isOwner && !isPending && topic.inspectionKind ? 1 : 2",
		"const button = <div>{topic.packageSkill && <Button />}</div>",
		// after an exclamation mark
		"const isTopic = !topic.inspectionKind",
		"const isSkill = !!packageSkill",
		// in Boolean()
		"toTopicScanAction(Boolean(topic.packageSkill))",
		// in a comparison with null or undefined
		"const isInspection = topic.inspectionKind !== null",
		"const isTopic = undefined == newsEvent.topicPackageSkill",
		// in a query
		"const isScanned = isNull(topics.inspectionKind)",
		"const isSkill = and(isNotNull(topics.packageSkill), isPublic)",
	]) {
		expect([kindGuessCode, findTopicKindGuessLines({ fileText: kindGuessCode, hasJsx: true })]).toEqual([
			kindGuessCode,
			[1],
		])
	}
})

test("the check allows code that reads the value of a field", () => {
	for (const fieldReadCode of [
		"if (topic.inspectionKind === 'security') {}",
		"const { name } = topic.packageSkill ?? {}",
		"const labels = INSPECTION_KINDS[topic.inspectionKind]",
		"const answer = { packageSkill: topic.packageSkill ?? undefined }",
		"if (isInspectionTopic(topic)) { read(topic.inspectionKind) }",
	]) {
		expect([fieldReadCode, findTopicKindGuessLines({ fileText: fieldReadCode, hasJsx: true })]).toEqual([
			fieldReadCode,
			[],
		])
	}
})

// return the numbers of the lines that read an inspection kind or a package as a yes or a no
function findTopicKindGuessLines({ fileText, hasJsx }: { fileText: string; hasJsx: boolean }): number[] {
	const guessLineNumbers = new Set<number>()
	// keep parsing if a type and a value share a name, which the parser reports as an error
	const { program } = parse(fileText, {
		sourceType: "module",
		errorRecovery: true,
		plugins: hasJsx ? ["typescript", "jsx"] : ["typescript"],
	})
	visitSyntaxNode(program as unknown as SyntaxNode, guessLineNumbers)
	return [...guessLineNumbers].sort((lineNumber, otherLineNumber) => lineNumber - otherLineNumber)
}

// record the guesses in a syntax node and in every node inside it
function visitSyntaxNode(syntaxNode: SyntaxNode, guessLineNumbers: Set<number>): void {
	for (const conditionNode of toConditionNodes(syntaxNode)) {
		recordGuessLines(conditionNode, guessLineNumbers)
	}
	for (const childNode of syntaxChildren(syntaxNode)) {
		visitSyntaxNode(childNode, guessLineNumbers)
	}
}

// the expressions that a node reads as a yes or a no
function toConditionNodes(syntaxNode: SyntaxNode): (SyntaxNode | undefined)[] {
	const [leftNode, rightNode] = [child(syntaxNode, "left"), child(syntaxNode, "right")]
	switch (syntaxNode.type) {
		// && and || read only their left side as a yes or a no. a condition around them reads both sides
		case "LogicalExpression":
			return syntaxNode.operator === "??" ? [] : [leftNode]
		case "UnaryExpression":
			return syntaxNode.operator === "!" ? [child(syntaxNode, "argument")] : []
		case "BinaryExpression":
			return [leftNode, rightNode].some(isNullOrUndefined) ? [leftNode, rightNode] : []
		case "CallExpression":
			return YES_OR_NO_FUNCTION_NAMES.has(syntaxName(child(syntaxNode, "callee"))) ? nodes(syntaxNode.arguments) : []
		// an if, a loop, and a choice between two values
		default:
			return [child(syntaxNode, "test")]
	}
}

// record the line of a condition that reads one of the fields, alone or joined with other conditions
function recordGuessLines(conditionNode: SyntaxNode | undefined, guessLineNumbers: Set<number>): void {
	if (conditionNode?.type === "LogicalExpression") {
		recordGuessLines(child(conditionNode, "left"), guessLineNumbers)
		recordGuessLines(child(conditionNode, "right"), guessLineNumbers)
		return
	}
	// the last name of a chain, such as inspectionKind in topic?.inspectionKind
	const fieldName = syntaxName(child(conditionNode, "property") ?? conditionNode)
	if (conditionNode && TOPIC_KIND_DETAIL_FIELDS.has(fieldName)) {
		guessLineNumbers.add(syntaxPosition(conditionNode).line)
	}
}

// whether an operand is null or undefined
function isNullOrUndefined(operandNode: SyntaxNode | undefined): boolean {
	return operandNode?.type === "NullLiteral" || (operandNode?.type === "Identifier" && operandNode.name === "undefined")
}
