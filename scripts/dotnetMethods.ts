// know which methods the types of .NET have themselves. C# calls an extension method only where the type has no method
// with the same name and the same parameters, so nobody uses a package for such a method

import type { AssemblyType, MemberParameter, TypeMember } from "./dotnetAssembly"
import { type SignatureType, toFullName } from "./dotnetSignatures"

/** The methods of the types of .NET with the types that each one extends, by the full name of the type. */
export type DotnetMethods = Map<string, { methodTexts: Set<string>; parentNames: Set<string> }>

// the full names of the types that C# has a word for
const BUILT_IN_TYPES: Record<string, string> = {
	bool: "System.Boolean",
	byte: "System.Byte",
	char: "System.Char",
	double: "System.Double",
	float: "System.Single",
	int: "System.Int32",
	long: "System.Int64",
	object: "System.Object",
	sbyte: "System.SByte",
	short: "System.Int16",
	string: "System.String",
	uint: "System.UInt32",
	ulong: "System.UInt64",
	ushort: "System.UInt16",
}

/**
 * Adds the methods of an assembly's types. If .NET and .NET Framework both have a type, what one of them has counts.
 */
export function addDotnetMethods(dotnetMethods: DotnetMethods, assemblyTypes: AssemblyType[]): void {
	for (const { namespaceName, typeName, isInterface, baseType, interfaceTypes, typeMembers } of assemblyTypes) {
		const { methodTexts, parentNames } = dotnetMethods.getOrInsertComputed(
			toFullName({ namespaceName, typeName }),
			() => ({
				methodTexts: new Set(),
				parentNames: new Set(),
			}),
		)
		for (const { memberKind, memberName, memberParameters, isProtected } of typeMembers) {
			if (memberKind === "method" && !isProtected) {
				methodTexts.add(toMethodText(memberName, memberParameters))
			}
		}

		// code calls the methods of an interface on a class only if the class has them too
		for (const parentType of isInterface ? interfaceTypes : [baseType]) {
			if (parentType) {
				parentNames.add(toTypeName(parentType))
			}
		}
	}
}

/**
 * Checks whether a type of .NET or a type that it extends has a method. A type parameter counts as object.
 */
export function hasDotnetMethod(
	dotnetMethods: DotnetMethods,
	signatureType: SignatureType | undefined,
	{ memberName, memberParameters }: Pick<TypeMember, "memberName" | "memberParameters">,
): boolean {
	const methodText = toMethodText(memberName, memberParameters)
	const typeNames = new Set([
		signatureType?.typeKind === "typeParameter" || !signatureType ? BUILT_IN_TYPES.object : toTypeName(signatureType),
	])
	for (const typeName of typeNames) {
		const dotnetType = dotnetMethods.get(typeName ?? "")
		if (dotnetType?.methodTexts.has(methodText)) {
			return true
		}

		// a set goes on with the names that the loop adds to it
		for (const parentName of dotnetType?.parentNames ?? []) {
			typeNames.add(parentName)
		}
	}
	return false
}

function toTypeName({ fullName }: SignatureType): string {
	return BUILT_IN_TYPES[fullName] ?? fullName
}

function toMethodText(memberName: string, memberParameters: MemberParameter[]): string {
	return `${memberName}(${memberParameters.map(({ parameterType }) => toTypeText(parameterType)).join()})`
}

// a list's own method names the type of its items !0, and an extension method names it !!0. write both the same way
function toTypeText(signatureType: SignatureType): string {
	const argumentTexts = signatureType.typeArguments.map(toTypeText)
	return `${toTypeName(signatureType).replace("!!", "!")}${argumentTexts.length ? `<${argumentTexts.join()}>` : ""}`
}
