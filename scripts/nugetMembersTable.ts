// write what the members of the types in a NuGet package yield, and what they give to the lambdas that they take. the
// source reader follows a chain of calls by these lines, so it knows the type and the package of each member that C#
// code uses.
//
// each line starts with its kind, and tabs stand between its parts:
//   namespace  the namespace of the next types and extension methods
//   type       a type, the package types that it extends, then its interfaces with & and its types of .NET with :
//   extends    the type that the next extension methods extend. a type of .NET has : and a method of every type has nothing
//   returns    a value and the names of the members that yield it
//   has        the names of members that yield nothing from a package
//   gives1/2   what the first of two parameters of a lambda gets, and the names of the members that take the lambda.
//              @3:build follows only if a lambda at another position gets something else. 3 is the argument, and build
//              is the name of its parameter
//
// a value is a type of a package. it has ~ in front for a task of it, * for a list of it and < before its type
// argument. !0 is the type argument of the owner and !!0 the one of the call. a name that starts with a dot goes on
// from the namespace

import { toFullName } from "./dotnetSignatures"
import type { NugetPackageTypes } from "./nugetPackageTypes"
import {
	compareText,
	type ExtensionMethods,
	type LambdaInputText,
	type MemberTexts,
	type ShippedType,
} from "./nugetShippedTypes"

// nearly every type can be disposed, so this says nothing about one
const OMITTED_BASE_TYPE = ":System.IDisposable"

/** What the lines of one package need to know about the types of every package. */
type TableTypes = {
	// each type as the package with its newest version ships it, by its full name
	newestTypes: Map<string, ShippedType>
	// the types that an extension method extends
	extendedNames: Set<string>
}

/**
 * Collects what the lines of one package need to know about the types of every package.
 */
export function collectTableTypes(tablePackages: NugetPackageTypes[]): TableTypes {
	const tableTypes: TableTypes = { newestTypes: new Map(), extendedNames: new Set() }
	for (const { typesByName, extensionMethods } of tablePackages) {
		// keep the newest form of a type that several packages ship
		for (const [fullName, shippedType] of typesByName) {
			const otherType = tableTypes.newestTypes.get(fullName)
			if (!otherType || shippedType.versionRank < otherType.versionRank) {
				tableTypes.newestTypes.set(fullName, shippedType)
			}
		}

		// remember which types have extension methods
		for (const { extendedTypeText } of extensionMethods.values()) {
			tableTypes.extendedNames.add(removeTypeArgument(extendedTypeText))
		}
	}
	return tableTypes
}

/**
 * Writes what the members of a package yield and give to lambdas. A type that says nothing has no line.
 */
export function toMembersText({ typesByName, extensionMethods }: NugetPackageTypes, tableTypes: TableTypes): string {
	const typesByNamespace = Map.groupBy(typesByName.values(), ({ namespaceName }) => namespaceName)
	const methodsByNamespace = Map.groupBy(extensionMethods.values(), ({ namespaceName }) => namespaceName)
	const methodsByType = Map.groupBy(extensionMethods.values(), ({ extendedTypeText }) =>
		removeTypeArgument(extendedTypeText),
	)

	// write the types of each namespace and then its extension methods
	return [...new Set([...typesByNamespace.keys(), ...methodsByNamespace.keys()])]
		.sort(compareText)
		.flatMap((namespaceName) => {
			const memberLines = [
				...(typesByNamespace.get(namespaceName) ?? [])
					.sort((firstType, secondType) => compareText(firstType.typeName, secondType.typeName))
					.flatMap((shippedType) =>
						listTypeLines(shippedType, tableTypes, methodsByType.get(toFullName(shippedType)) ?? []),
					),
				...(methodsByNamespace.get(namespaceName) ?? [])
					.sort((firstMethods, secondMethods) =>
						compareText(firstMethods.extendedTypeText, secondMethods.extendedTypeText),
					)
					.flatMap(listExtensionLines),
			]
			return memberLines.length ? [`namespace\t${namespaceName}`, ...memberLines] : []
		})
		.join("\n")
}

// a nested type always has a line, because the list of the types holds only outer ones. an enum never has one, because
// its values are no types
function listTypeLines(
	shippedType: ShippedType,
	tableTypes: TableTypes,
	extensionMethods: ExtensionMethods[],
): string[] {
	const { namespaceName, typeName, isEnum, protectedNames } = shippedType
	const baseTypeTexts = sortBaseTypeTexts(listBaseTypeTexts(shippedType), tableTypes)
	const parentTypeTexts = [
		...baseTypeTexts.map((baseTypeText) => toShortTypeText(baseTypeText, namespaceName)),
		...listOtherTypeTexts(shippedType, tableTypes, namespaceName),
	]

	// list a member that yields nothing only if a base type can have the same member or if the member is protected
	const memberLines = listMemberLines(
		removeOlderMembers(shippedType, extensionMethods),
		namespaceName,
		(memberName) => baseTypeTexts.length > 0 || protectedNames.has(memberName),
	)
	const hasTypeLine = !isEnum && (memberLines.length > 0 || parentTypeTexts.length > 0 || typeName.includes("."))
	return hasTypeLine ? [["type", typeName, ...parentTypeTexts].join("\t"), ...memberLines] : []
}

// a newer version can offer a member of the type as an extension method instead. interfaces lose helpers this way
function removeOlderMembers(
	{ memberVersionRanks, returnTypeTexts, lambdaInputTexts }: ShippedType,
	extensionMethods: ExtensionMethods[],
): MemberTexts {
	const isMemberListed = (memberName: string): boolean => {
		const memberVersionRank = memberVersionRanks.get(memberName) ?? 0
		return !extensionMethods.some(
			(otherMethods) => (otherMethods.memberVersionRanks.get(memberName) ?? memberVersionRank) < memberVersionRank,
		)
	}
	return {
		memberVersionRanks,
		returnTypeTexts: new Map([...returnTypeTexts].filter(([memberName]) => isMemberListed(memberName))),
		lambdaInputTexts: new Map(
			[...lambdaInputTexts].filter(([inputName]) => isMemberListed(inputName.split(" ")[1] ?? "")),
		),
	}
}

function listExtensionLines(extensionMethods: ExtensionMethods): string[] {
	const { namespaceName, extendedTypeText } = extensionMethods
	return [
		`extends\t${toShortTypeText(extendedTypeText, namespaceName)}`,
		...listMemberLines(extensionMethods, namespaceName, () => true),
	]
}

// members with the same value share a line
function listMemberLines(
	{ returnTypeTexts, lambdaInputTexts }: MemberTexts,
	namespaceName: string,
	isPlainMemberListed: (memberName: string) => boolean,
): string[] {
	const namesByLineStart = new Map<string, string[]>()
	const addName = (lineStart: string, memberName: string): void => {
		namesByLineStart.getOrInsertComputed(lineStart, () => []).push(memberName)
	}

	// write what each member yields. one that yields nothing known still says that the type has it
	for (const [memberName, { tableText }] of returnTypeTexts) {
		if (tableText) {
			addName(`returns\t${toShortTypeText(tableText, namespaceName)}`, memberName)
		} else if (isPlainMemberListed(memberName)) {
			addName("has", memberName)
		}
	}

	// write what each member gives to a lambda
	for (const [inputName, argumentTexts] of lambdaInputTexts) {
		const [inputPosition = "", memberName = ""] = inputName.split(" ")
		for (const { argumentPosition, argumentText } of listArgumentTexts(argumentTexts)) {
			addName(`gives${inputPosition}${argumentPosition}\t${toShortTypeText(argumentText, namespaceName)}`, memberName)
		}
	}

	// sort the lines and their names, so that the same packages always give the same text
	return [...namesByLineStart]
		.sort(([firstLine], [secondLine]) => compareText(firstLine, secondLine))
		.map(([lineStart, memberNames]) => `${lineStart}\t${memberNames.sort(compareText).join(" ")}`)
}

// the position of the lambda counts only where a lambda at another position gets something else
function listArgumentTexts(
	argumentTexts: Map<number, LambdaInputText>,
): { argumentPosition: string; argumentText: string }[] {
	const distinctTexts = new Set([...argumentTexts.values()].map(({ tableText }) => tableText))
	const [onlyText = ""] = distinctTexts
	if (distinctTexts.size === 1) {
		return onlyText ? [{ argumentPosition: "", argumentText: onlyText }] : []
	}
	return [...argumentTexts].map(([argumentIndex, { tableText, parameterName }]) => ({
		argumentPosition: `@${[argumentIndex, parameterName].filter(Boolean).join(":")}`,
		argumentText: tableText,
	}))
}

// list the base class or, for an interface, the other interfaces that it extends, with the newest version that says so
function listBaseTypeTexts({ isInterface, baseTypeTexts, interfaceTypeTexts }: ShippedType): [string, number][] {
	return [...baseTypeTexts, ...(isInterface ? interfaceTypeTexts : [])]
}

// an assembly lists every ancestor of an interface, also the ones that another listed interface extends. a member of a
// descendant hides the same member of its ancestor, so the descendant comes first. it has more ancestors
function sortBaseTypeTexts(baseTypeTexts: [string, number][], { newestTypes }: TableTypes): string[] {
	const countAncestorNames = (baseTypeText: string): number => {
		const baseType = newestTypes.get(removeTypeArgument(baseTypeText))
		const typesWithBaseTexts = baseType ? [baseType, ...listAncestorTypes(baseType, newestTypes)] : []
		return new Set(
			typesWithBaseTexts.flatMap(listBaseTypeTexts).map(([ancestorText]) => removeTypeArgument(ancestorText)),
		).size
	}

	// take the newer version first and then the descendant
	return baseTypeTexts
		.map(([baseTypeText, versionRank]) => ({ baseTypeText, versionRank, nameCount: countAncestorNames(baseTypeText) }))
		.sort(
			(firstBase, secondBase) =>
				firstBase.versionRank - secondBase.versionRank ||
				secondBase.nameCount - firstBase.nameCount ||
				compareText(firstBase.baseTypeText, secondBase.baseTypeText),
		)
		.map(({ baseTypeText }) => baseTypeText)
}

// list what else a type is, where an extension method asks for it and no ancestor says it already
function listOtherTypeTexts(
	shippedType: ShippedType,
	{ newestTypes, extendedNames }: TableTypes,
	namespaceName: string,
): string[] {
	const ancestorNames = new Set(
		listAncestorTypes(shippedType, newestTypes)
			.flatMap(({ dotnetTypeTexts, interfaceTypeTexts }) => [...dotnetTypeTexts.keys(), ...interfaceTypeTexts.keys()])
			.map(removeTypeArgument),
	)
	const listNewNames = (versionRanks: Map<string, number>): string[] =>
		[...new Set([...versionRanks.keys()].map(removeTypeArgument))]
			.filter(
				(typeName) => typeName !== OMITTED_BASE_TYPE && extendedNames.has(typeName) && !ancestorNames.has(typeName),
			)
			.sort(compareText)
	const interfaceNames = shippedType.isInterface ? [] : listNewNames(shippedType.interfaceTypeTexts)
	return [
		...interfaceNames.map((interfaceName) => `&${toShortTypeText(interfaceName, namespaceName)}`),
		...listNewNames(shippedType.dotnetTypeTexts),
	]
}

function listAncestorTypes(shippedType: ShippedType, newestTypes: Map<string, ShippedType>): ShippedType[] {
	const ancestorTypes = new Set<ShippedType>()
	const remainingTypes = [shippedType]
	for (let checkedType = remainingTypes.pop(); checkedType; checkedType = remainingTypes.pop()) {
		for (const [baseTypeText] of listBaseTypeTexts(checkedType)) {
			const baseType = newestTypes.get(removeTypeArgument(baseTypeText))

			// two types can extend the same one
			if (baseType && !ancestorTypes.has(baseType)) {
				ancestorTypes.add(baseType)
				remainingTypes.push(baseType)
			}
		}
	}
	return [...ancestorTypes]
}

// Acme.Shelf`1<Acme.Cup becomes Acme.Shelf`1
function removeTypeArgument(typeText: string): string {
	return typeText.split("<")[0] ?? ""
}

// a type of the same namespace starts with a dot
function toShortTypeText(typeText: string, namespaceName: string): string {
	const [typeMarks = ""] = /^[~*]*/.exec(typeText) ?? []
	const shortTexts = typeText
		.slice(typeMarks.length)
		.split("<")
		.map((fullName) =>
			namespaceName && fullName.startsWith(`${namespaceName}.`) ? fullName.slice(namespaceName.length) : fullName,
		)
	return typeMarks + shortTexts.join("<")
}
