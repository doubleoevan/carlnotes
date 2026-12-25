// join the types that the versions of a NuGet package ship. the newest release comes first, and any other version only
// adds what the ones before it do not have

import type { AssemblyType, AssemblyTypes, MemberParameter, TypeMember } from "./dotnetAssembly"
import { type DotnetMethods, hasDotnetMethod } from "./dotnetMethods"
import { type TypeName, toFullName } from "./dotnetSignatures"
import { isPackageType, listLambdaInputs, toExtendedTypeText, toValueText } from "./nugetMemberTexts"

/** A text of the members table with the rank of the first version that says it. The newest release has the rank 0. */
type MemberText = { tableText: string; versionRank: number }

/** What a member gives a lambda, with the name of the parameter that takes the lambda. */
export type LambdaInputText = MemberText & { parameterName: string }

/** What the members of a type yield, and what they give to the lambdas that they take. */
export type MemberTexts = {
	// the rank of the first version that has a member, by its name
	memberVersionRanks: Map<string, number>
	// by the name of the member. an indexer is [], and a loop over the type is foreach
	returnTypeTexts: Map<string, MemberText>
	// by the position in the lambda and the name of the member, such as 1/2 Join. then by the index of the argument that is
	// the lambda, the first of which is 1
	lambdaInputTexts: Map<string, Map<number, LambdaInputText>>
}

/** A public type with what its versions say about it. */
export type ShippedType = TypeName &
	MemberTexts & {
		versionRank: number
		isInterface: boolean
		isEnum: boolean
		protectedNames: Set<string>
		// the types of packages and of .NET that it extends or implements, with the newest version that says so
		baseTypeTexts: Map<string, number>
		interfaceTypeTexts: Map<string, number>
		dotnetTypeTexts: Map<string, number>
	}

/** The methods of one namespace that extend one type. */
export type ExtensionMethods = MemberTexts & { namespaceName: string; extendedTypeText: string }

/** What a package ships. The types have their full names, and the methods the namespace and the type that they extend. */
export type ShippedTypes = { typesByName: Map<string, ShippedType>; extensionMethods: Map<string, ExtensionMethods> }

/** What .NET has without a package: its assemblies in lower case, its types, and its extension methods by namespace. */
export type DotnetNames = {
	assemblyNames: Set<string>
	typeNames: Set<string>
	extensionNames: Set<string>
	// the methods that a type has itself
	dotnetMethods: DotnetMethods
}

// what the members table calls a member without a name of its own
const INDEXER_MEMBER_NAME = "[]"
const LOOP_MEMBER_NAME = "foreach"
const CREATION_MEMBER_NAME = "new"

// the names that C# code can write. a compiler and a tool that hides code make up others
const WRITABLE_NAME_PATTERN = /^[\p{L}\p{N}\p{M}\p{Pc}.`]+$/u

// every type has one of these, so an extension method for one of them says nothing about a type
const COMMON_BASE_TYPE_NAMES = [
	"object",
	...["Object", "ValueType", "Enum", "MulticastDelegate", "Attribute"].map((typeName) => `System.${typeName}`),
]
const ENUM_TYPE_NAME = "System.Enum"

// what every member of an assembly is read with
type AssemblyContext = Pick<AssemblyTypes, "delegateParameters"> & { versionRank: number; dotnetNames: DotnetNames }

/**
 * Starts the types of a package.
 */
export function createShippedTypes(): ShippedTypes {
	return { typesByName: new Map(), extensionMethods: new Map() }
}

/**
 * Adds what an assembly of one version ships. A name that .NET has too says nothing about the package, so it stays out.
 */
export function addAssemblyTypes(
	shippedTypes: ShippedTypes,
	{ publicTypes, forwardedTypes, delegateParameters }: AssemblyTypes,
	versionRank: number,
	dotnetNames: DotnetNames,
): void {
	const assemblyContext = { delegateParameters, versionRank, dotnetNames }
	for (const assemblyType of publicTypes) {
		addExtensionMethods(shippedTypes, assemblyType, assemblyContext)
		if (isOwnType(assemblyType, dotnetNames)) {
			addTypeTexts(getOrInsertShippedType(shippedTypes, assemblyType, versionRank), assemblyType, assemblyContext)
		}
	}

	// a type that moved to another assembly still comes with the package that names it
	for (const forwardedType of forwardedTypes) {
		const isDotnetAssembly = dotnetNames.assemblyNames.has(forwardedType.assemblyName.toLowerCase())
		if (!isDotnetAssembly && isOwnType(forwardedType, dotnetNames)) {
			getOrInsertShippedType(shippedTypes, forwardedType, versionRank)
		}
	}
}

/**
 * Names an extension method. One that .NET has too is one of .NET in nearly every call, whatever type it extends.
 */
export function toExtensionName(namespaceName: string, methodName: string): string {
	return `${namespaceName}.${methodName}`
}

// a nested type belongs to the type around it
function isOwnType({ namespaceName, typeName }: TypeName, { typeNames }: DotnetNames): boolean {
	const [outerName = ""] = typeName.split(".")
	return (
		WRITABLE_NAME_PATTERN.test(toFullName({ namespaceName, typeName })) &&
		!typeNames.has(toFullName({ namespaceName, typeName: outerName }))
	)
}

function getOrInsertShippedType(
	{ typesByName }: ShippedTypes,
	{ namespaceName, typeName }: TypeName,
	versionRank: number,
): ShippedType {
	return typesByName.getOrInsertComputed(toFullName({ namespaceName, typeName }), () => ({
		namespaceName,
		typeName,
		versionRank,
		isInterface: false,
		isEnum: false,
		protectedNames: new Set(),
		...createMemberTexts(),
		baseTypeTexts: new Map(),
		interfaceTypeTexts: new Map(),
		dotnetTypeTexts: new Map(),
	}))
}

function createMemberTexts(): MemberTexts {
	return { memberVersionRanks: new Map(), returnTypeTexts: new Map(), lambdaInputTexts: new Map() }
}

function addTypeTexts(shippedType: ShippedType, assemblyType: AssemblyType, assemblyContext: AssemblyContext): void {
	if (assemblyContext.versionRank === shippedType.versionRank) {
		shippedType.isInterface = assemblyType.isInterface
		shippedType.isEnum = assemblyType.baseType?.fullName === ENUM_TYPE_NAME
	}
	addParentTexts(shippedType, assemblyType, assemblyContext)

	// an extension method belongs to the type that it extends
	for (const typeMember of assemblyType.typeMembers) {
		if (typeMember.memberKind !== "extensionMethod" && WRITABLE_NAME_PATTERN.test(typeMember.memberName)) {
			addMemberTexts(shippedType, typeMember, assemblyContext)

			// only a class that extends the type reaches a protected member
			if (typeMember.isProtected) {
				shippedType.protectedNames.add(typeMember.memberName)
			}
		}
	}
}

function addParentTexts(
	shippedType: ShippedType,
	{ baseType, interfaceTypes }: AssemblyType,
	{ versionRank, dotnetNames: { assemblyNames } }: AssemblyContext,
): void {
	const parentTypes = baseType && !COMMON_BASE_TYPE_NAMES.includes(baseType.fullName) ? [baseType] : []
	for (const parentType of [...parentTypes, ...interfaceTypes]) {
		if (isPackageType(parentType, assemblyNames)) {
			const parentTypeTexts = parentType === baseType ? shippedType.baseTypeTexts : shippedType.interfaceTypeTexts
			keepNewestRank(parentTypeTexts, toValueText(parentType, assemblyNames), versionRank)
			continue
		}

		// a type that is a list of .NET gives its items to a loop
		keepNewestRank(shippedType.dotnetTypeTexts, toExtendedTypeText(parentType, assemblyNames), versionRank)
		const listText = toValueText(parentType, assemblyNames)
		if (listText.startsWith("*")) {
			keepBestMemberText(shippedType.returnTypeTexts, LOOP_MEMBER_NAME, { tableText: listText.slice(1), versionRank })
		}
	}
}

function addExtensionMethods(
	{ extensionMethods }: ShippedTypes,
	{ namespaceName, typeMembers }: AssemblyType,
	assemblyContext: AssemblyContext,
): void {
	const { dotnetNames } = assemblyContext
	for (const typeMember of typeMembers) {
		if (typeMember.memberKind !== "extensionMethod" || !WRITABLE_NAME_PATTERN.test(typeMember.memberName)) {
			continue
		}

		// no project needs the package for a method that .NET ships too
		if (dotnetNames.extensionNames.has(toExtensionName(namespaceName, typeMember.memberName))) {
			continue
		}

		// the first parameter is the type that the method extends. C# never calls an extension method if the type has the
		// same method itself
		const [extendedParameter, ...otherParameters] = typeMember.memberParameters
		const extensionMethod = { ...typeMember, memberParameters: otherParameters }
		if (hasDotnetMethod(dotnetNames.dotnetMethods, extendedParameter?.parameterType, extensionMethod)) {
			continue
		}
		const extendedTypeText = toExtendedTypeText(extendedParameter?.parameterType, dotnetNames.assemblyNames)
		const namespaceMethods = extensionMethods.getOrInsertComputed(`${namespaceName}\t${extendedTypeText}`, () => ({
			namespaceName,
			extendedTypeText,
			...createMemberTexts(),
		}))
		addMemberTexts(namespaceMethods, extensionMethod, assemblyContext)
	}
}

function addMemberTexts(memberTexts: MemberTexts, typeMember: TypeMember, assemblyContext: AssemblyContext): void {
	const { memberName, memberKind, valueType, memberParameters } = typeMember
	const { versionRank, dotnetNames } = assemblyContext
	keepNewestRank(memberTexts.memberVersionRanks, memberName, versionRank)

	// an indexer has no name of its own, so it is listed only for what it yields
	const isIndexer = memberKind === "property" && memberParameters.length > 0
	const returnedText = memberKind === "event" ? "" : toValueText(valueType, dotnetNames.assemblyNames)
	if (memberKind !== "constructor" && (returnedText || !isIndexer)) {
		keepBestMemberText(memberTexts.returnTypeTexts, isIndexer ? INDEXER_MEMBER_NAME : memberName, {
			tableText: returnedText,
			versionRank,
		})
	}
	addLambdaTexts(memberTexts, typeMember, assemblyContext)
}

function addLambdaTexts(
	memberTexts: MemberTexts,
	typeMember: TypeMember,
	{ delegateParameters, versionRank, dotnetNames }: AssemblyContext,
): void {
	const { memberName, memberKind } = typeMember
	const isMethod = memberKind === "method" || memberKind === "extensionMethod"

	// an unknown input of a method counts, because another form of the method can take a lambda at another index
	for (const [argumentIndex, { parameterName, parameterType }] of listMemberInputs(typeMember).entries()) {
		for (const { inputPosition, valueText } of listLambdaInputs(
			parameterType,
			delegateParameters,
			dotnetNames.assemblyNames,
		)) {
			// keep the name of the parameter, because a call can name its arguments
			if (valueText || isMethod) {
				const inputName = `${inputPosition} ${memberKind === "constructor" ? CREATION_MEMBER_NAME : memberName}`
				const argumentTexts = memberTexts.lambdaInputTexts.getOrInsertComputed(inputName, () => new Map())
				keepBestMemberText(argumentTexts, argumentIndex + 1, { tableText: valueText, versionRank, parameterName })
			}
		}
	}
}

// a property, an event or a field holds the lambda itself
function listMemberInputs({ memberKind, valueType, memberParameters }: TypeMember): MemberParameter[] {
	if (memberKind === "method" || memberKind === "extensionMethod" || memberKind === "constructor") {
		return memberParameters
	}
	return valueType ? [{ parameterName: "", parameterType: valueType }] : []
}

// several forms of a member can yield different types, and the table has room for one
function keepBestMemberText<Key, Text extends MemberText>(
	memberTexts: Map<Key, Text>,
	memberKey: Key,
	memberText: Text,
): void {
	const listedMemberText = memberTexts.get(memberKey)
	if (!listedMemberText || compareMemberTexts(memberText, listedMemberText) < 0) {
		memberTexts.set(memberKey, memberText)
	}
}

function keepNewestRank(versionRanks: Map<string, number>, listedText: string, versionRank: number): void {
	versionRanks.set(listedText, Math.min(versionRank, versionRanks.get(listedText) ?? versionRank))
}

// the newest version that has a member says what it yields. of its several forms in one version, the one with a known type
// comes first, and then the one that says more
function compareMemberTexts(firstText: MemberText, secondText: MemberText): number {
	// a type with fewer unknown parts says more, and so does one with more marks
	return (
		firstText.versionRank - secondText.versionRank ||
		countUnknownParts(firstText.tableText) - countUnknownParts(secondText.tableText) ||
		countGenericMarks(secondText.tableText) - countGenericMarks(firstText.tableText) ||
		firstText.tableText.length - secondText.tableText.length ||
		compareText(firstText.tableText, secondText.tableText)
	)
}

// a type parameter says less than a type, and no text says nothing
function countUnknownParts(typeText: string): number {
	return typeText ? Number(/^[~*]*!/.test(typeText)) : 2
}

// a generic type has the members of the plain one and more
function countGenericMarks(typeText: string): number {
	return typeText.split("`").length * 100 + typeText.split("<").length
}

/**
 * Compares by the numbers of the characters, so every computer writes the same order.
 */
export function compareText(firstText: string, secondText: string): number {
	return firstText < secondText ? -1 : Number(firstText > secondText)
}
