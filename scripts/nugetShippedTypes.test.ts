// check how the types that the versions of a NuGet package ship become one list
import { expect, test } from "bun:test"
import type { AssemblyType, AssemblyTypes, TypeMember } from "./dotnetAssembly"
import type { SignatureType } from "./dotnetSignatures"
import {
	addAssemblyTypes,
	createShippedTypes,
	type DotnetNames,
	type ShippedType,
	type ShippedTypes,
} from "./nugetShippedTypes"

const DOTNET_NAMES: DotnetNames = {
	assemblyNames: new Set(["system.runtime"]),
	typeNames: new Set(["System.Index", "System.Linq.Enumerable"]),
	extensionNames: new Set(["System.Linq.Chunk"]),
	dotnetMethods: new Map([["System.IO.Stream", { methodTexts: new Set(["Flush()"]), parentNames: new Set<string>() }]]),
}

const CUP_TYPE = toPackageType("Acme.Cup")
const LID_TYPE = toPackageType("Acme.Lid")
const TEXT_TYPE: SignatureType = { fullName: "string", typeKind: "builtIn", typeArguments: [] }
const TYPE_PARAMETER: SignatureType = { fullName: "!0", typeKind: "typeParameter", typeArguments: [] }

test("an older version adds what the newer one no longer has", () => {
	const shippedTypes = createShippedTypes()
	addTypes(shippedTypes, 0, [toType("Acme.Kettle", [toMember("Fill", LID_TYPE), toMember("Open", TEXT_TYPE)])])
	addTypes(shippedTypes, 1, [
		toType("Acme.Kettle", [toMember("Fill", CUP_TYPE), toMember("Open", LID_TYPE), toMember("Drain", CUP_TYPE)]),
		toType("Acme.Spout", []),
	])

	// the newest version that has a member says what it yields, also where that is no type of a package
	expect(listReturnedTexts(shippedTypes, "Acme.Kettle")).toEqual({ Fill: "Acme.Lid", Open: "", Drain: "Acme.Cup" })
	expect([...shippedTypes.typesByName.values()].map(({ typeName, versionRank }) => [typeName, versionRank])).toEqual([
		["Kettle", 0],
		["Spout", 1],
	])
})

test("the text that says the most stands for the forms of a member in one version", () => {
	const shippedTypes = createShippedTypes()
	const shelfType = toPackageType("Acme.Shelf`1", [CUP_TYPE])
	const valueTypes = [TYPE_PARAMETER, TEXT_TYPE, CUP_TYPE, shelfType, toPackageType("Acme.Shelf`1")]
	addTypes(shippedTypes, 0, [
		toType("Acme.Kettle", [...valueTypes.map((valueType) => toMember("Take", valueType)), toMember("Take", LID_TYPE)]),
	])
	expect(listReturnedTexts(shippedTypes, "Acme.Kettle")).toEqual({ Take: "Acme.Shelf`1<Acme.Cup" })
})

test("a name that .NET has too stays out", () => {
	const shippedTypes = createShippedTypes()
	const cupListType = toDotnetType("System.Collections.Generic.IEnumerable`1", [CUP_TYPE])
	const enumerableType = toType("System.Linq.Enumerable", [
		toExtensionMethod("Chunk", toPackageType("Acme.Kettle")),
		toExtensionMethod("Pour", cupListType),
	])
	addTypes(
		shippedTypes,
		0,
		[toType("System.Index", []), toType("System.Index.Inner", []), enumerableType],
		[
			{ namespaceName: "System", typeName: "Range", assemblyName: "System.Runtime" },
			{ namespaceName: "Acme", typeName: "Whistle", assemblyName: "Acme.Parts" },
		],
	)

	// Chunk is a method of .NET in this namespace. Range moved to .NET, and Whistle to another package
	expect([...shippedTypes.typesByName.keys()]).toEqual(["Acme.Whistle"])
	expect(listExtensionNames(shippedTypes)).toEqual([[":System.Collections.Generic.IEnumerable`1<Acme.Cup", "Pour"]])
})

test("an extension method that a type of .NET has itself stays out", () => {
	const shippedTypes = createShippedTypes()
	const streamType = toDotnetType("System.IO.Stream")
	const extensionMethods = [
		toExtensionMethod("Flush", streamType),
		toExtensionMethod("Flush", streamType, [TEXT_TYPE]),
		toExtensionMethod("Flush", toPackageType("Acme.Kettle")),
	]
	addTypes(shippedTypes, 0, [toType("Acme.StreamExtensions", extensionMethods)])

	// code can still call the form with a text, because no stream has it
	expect(listExtensionNames(shippedTypes)).toEqual([
		[":System.IO.Stream", "Flush"],
		["Acme.Kettle", "Flush"],
	])
	addTypes(shippedTypes, 0, [toType("Acme.OtherExtensions", [toExtensionMethod("Flush", streamType)])])
	expect(listExtensionNames(shippedTypes)).toHaveLength(2)
})

test("a lambda keeps its position among the arguments and the name of its parameter", () => {
	const shippedTypes = createShippedTypes()
	const cupAction = toDotnetType("System.Action`1", [CUP_TYPE])
	const lidAction = toDotnetType("System.Action`1", [LID_TYPE])
	addTypes(shippedTypes, 0, [toType("Acme.Kettle", [toMember("Pour", TEXT_TYPE, [cupAction])])])
	addTypes(shippedTypes, 1, [toType("Acme.Kettle", [toMember("Pour", TEXT_TYPE, [TEXT_TYPE, lidAction])])])
	expect([...(findType(shippedTypes, "Acme.Kettle").lambdaInputTexts.get("1/1 Pour") ?? [])]).toEqual([
		[1, { tableText: "Acme.Cup", versionRank: 0, parameterName: "input1" }],
		[2, { tableText: "Acme.Lid", versionRank: 1, parameterName: "input2" }],
	])
})

test("a name that no C# code can write stays out", () => {
	const shippedTypes = createShippedTypes()
	addTypes(shippedTypes, 0, [
		toType("Acme.Kettle", [
			toMember("<Clone>$", CUP_TYPE),
			toMember("pour a cup", CUP_TYPE),
			toMember("Füllen_2", CUP_TYPE),
		]),
		toType("Acme.<Module>", []),
		toType("Acme.\u0002", []),
	])
	expect([...shippedTypes.typesByName.keys()]).toEqual(["Acme.Kettle"])
	expect(listReturnedTexts(shippedTypes, "Acme.Kettle")).toEqual({ Füllen_2: "Acme.Cup" })
})

test("an enum or an interface is what its newest version says", () => {
	const shippedTypes = createShippedTypes()
	const enumType = { ...toType("Acme.Heat", []), baseType: toDotnetType("System.Enum") }
	addTypes(shippedTypes, 0, [toType("Acme.Heat", []), { ...toType("Acme.IKettle", []), isInterface: true }])
	addTypes(shippedTypes, 1, [enumType, toType("Acme.IKettle", [])])
	expect(findType(shippedTypes, "Acme.Heat").isEnum).toBeFalse()
	expect(findType(shippedTypes, "Acme.IKettle").isInterface).toBeTrue()
})

function addTypes(
	shippedTypes: ShippedTypes,
	versionRank: number,
	publicTypes: AssemblyType[],
	forwardedTypes: AssemblyTypes["forwardedTypes"] = [],
): void {
	addAssemblyTypes(
		shippedTypes,
		{ publicTypes, forwardedTypes, delegateParameters: new Map() },
		versionRank,
		DOTNET_NAMES,
	)
}

function toType(fullName: string, typeMembers: TypeMember[]): AssemblyType {
	// the namespace of every test has no type around it
	const [namespaceName = "", typeName = ""] = /^(System\.Linq|\w+)\.(.+)$/s.exec(fullName)?.slice(1) ?? []
	return { namespaceName, typeName, isInterface: false, interfaceTypes: [], typeMembers }
}

function toMember(memberName: string, valueType: SignatureType, parameterTypes: SignatureType[] = []): TypeMember {
	const memberParameters = parameterTypes.map((parameterType, parameterIndex) => ({
		parameterName: `input${parameterIndex + 1}`,
		parameterType,
	}))
	return { memberName, memberKind: "method", isProtected: false, valueType, memberParameters }
}

function toExtensionMethod(
	memberName: string,
	extendedType: SignatureType,
	parameterTypes: SignatureType[] = [],
): TypeMember {
	return { ...toMember(memberName, CUP_TYPE, [extendedType, ...parameterTypes]), memberKind: "extensionMethod" }
}

function toPackageType(fullName: string, typeArguments: SignatureType[] = []): SignatureType {
	return { fullName, typeKind: "named", assemblyName: "Acme.Parts", typeArguments }
}

function toDotnetType(fullName: string, typeArguments: SignatureType[] = []): SignatureType {
	return { fullName, typeKind: "named", assemblyName: "System.Runtime", typeArguments }
}

function findType({ typesByName }: ShippedTypes, fullName: string): ShippedType {
	const shippedType = typesByName.get(fullName)
	if (!shippedType) {
		throw new Error(`No version ships ${fullName}`)
	}
	return shippedType
}

// name the methods of each extended type
function listExtensionNames({ extensionMethods }: ShippedTypes): string[][] {
	return [...extensionMethods.values()].map(({ extendedTypeText, returnTypeTexts }) => [
		extendedTypeText,
		...returnTypeTexts.keys(),
	])
}

function listReturnedTexts(shippedTypes: ShippedTypes, fullName: string): Record<string, string> {
	const returnTypeTexts = [...findType(shippedTypes, fullName).returnTypeTexts]
	return Object.fromEntries(returnTypeTexts.map(([memberName, { tableText }]) => [memberName, tableText]))
}
