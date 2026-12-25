// check what the NuGet table script reads out of a .NET assembly. fixtures/AcmeKettle.cs is the source of the assembly
import { expect, test } from "bun:test"
import { type AssemblyType, type AssemblyTypes, readAssemblyTypes, type TypeMember } from "./dotnetAssembly"
import { type SignatureType, toFullName } from "./dotnetSignatures"

const KETTLE_PATH = new URL("./fixtures/AcmeKettle.dll", import.meta.url)

test("lists the types that code outside an assembly can name", async () => {
	const { publicTypes } = await readKettleTypes()

	// a protected type counts for the classes that extend the one around it. Element and Secret are out of reach
	expect(publicTypes.map(toFullName).sort()).toEqual([
		"Acme.Kettle.Boiler",
		"Acme.Kettle.Cup",
		"Acme.Kettle.Heat",
		"Acme.Kettle.IBoiler",
		"Acme.Kettle.IKettle",
		"Acme.Kettle.Kettle",
		"Acme.Kettle.Kettle.Gauge",
		"Acme.Kettle.Kettle.Settings",
		"Acme.Kettle.KettleExtensions",
		"Acme.Kettle.Level",
		"Acme.Kettle.Lid",
		"Acme.Kettle.Lid.Hinge",
		"Acme.Kettle.PourStep`1",
		"Acme.Kettle.Shelf`1",
		"NoNamespace",
	])
	expect(publicTypes.filter(({ isInterface }) => isInterface).map(({ typeName }) => typeName)).toEqual([
		"IBoiler",
		"IKettle",
	])
})

test("reads what a type extends and implements", async () => {
	const kettleType = findType(await readKettleTypes(), "Kettle")
	expect(toText(kettleType.baseType)).toBe("Acme.Kettle.Boiler")
	expect(kettleType.interfaceTypes.map(toText)).toEqual([
		"Acme.Kettle.IKettle",
		"Acme.Kettle.IBoiler",
		"System.IDisposable",
		"System.Collections.Generic.IEnumerable`1<Acme.Kettle.Cup>",
		"System.Collections.IEnumerable",
	])

	// a type of the same assembly names none, and an interface extends nothing but interfaces
	expect(kettleType.baseType?.assemblyName).toBeUndefined()
	expect(kettleType.interfaceTypes[2]?.assemblyName).toBe("System.Runtime")
	expect(findType(await readKettleTypes(), "IBoiler").baseType).toBeUndefined()
})

test("reads the members that code outside or a class below can use", async () => {
	const boilerMembers = findType(await readKettleTypes(), "Boiler").typeMembers

	// Peek and Leak stay inside the assembly
	expect(boilerMembers.map(toMemberText)).toEqual([
		"protected method Drain(): Acme.Kettle.Cup",
		"protected method OnBoiled(Acme.Kettle.Steam steam): void",
		"method Boil(Acme.Kettle.Heat heat): Acme.Kettle.Steam",
		"protected constructor .ctor()",
		"property Hinge(): Acme.Kettle.Lid.Hinge",
		"protected field Lid(): Acme.Kettle.Lid",
	])
})

test("reads what each kind of member takes and holds", async () => {
	const assemblyTypes = await readKettleTypes()

	// operators, the methods behind properties and the ones of an interface alone have no name in code. nothing outside
	// the class reads Current
	expect(findType(assemblyTypes, "Kettle").typeMembers.map(toMemberText)).toEqual([
		"constructor .ctor(System.Action`1<Acme.Kettle.Kettle.Settings> configure)",
		"method Boil(Acme.Kettle.Heat heat): Acme.Kettle.Steam",
		"method BoilAsync(): System.Threading.Tasks.Task`1<Acme.Kettle.Cup>",
		"method BoilAllAsync(): System.Threading.Tasks.ValueTask`1<[]<Acme.Kettle.Cup>>",
		"method WaitAsync(): System.Threading.Tasks.Task",
		"method Describe(): string",
		"method OpenShelf(): Acme.Kettle.Shelf`1<Acme.Kettle.Cup>",
		"method Pour(Acme.Kettle.PourStep`1<Acme.Kettle.Lid> step): void",
		"method Pour(string name, Acme.Kettle.PourStep`1<Acme.Kettle.Steam> step): void",
		"method Copy(* target, Acme.Kettle.Cup cup): void",
		"method GetEnumerator(): System.Collections.Generic.IEnumerator`1<Acme.Kettle.Cup>",
		"property Filter(): System.Func`3<Acme.Kettle.Cup, Acme.Kettle.Steam, bool>",
		"property Cups(): System.Collections.Generic.IReadOnlyList`1<Acme.Kettle.Cup>",
		"property Item(int): Acme.Kettle.Cup",
		"event Filled(): System.Action`1<Acme.Kettle.Cup>",
		"field LargestVolume(): int",
	])

	// !0 is the first type parameter of the type, and !!0 the first one of the method
	expect(findType(assemblyTypes, "Shelf`1").typeMembers.map(toMemberText)).toEqual([
		"method Take(): !0",
		"method Where(System.Linq.Expressions.Expression`1<System.Func`2<!0, bool>> filter): Acme.Kettle.Shelf`1<!0>",
		"method Map(System.Func`3<!0, int, !!0> map): Acme.Kettle.Shelf`1<!!0>",
		"method Cast(): !!1",
		"method ToDictionary(): System.Collections.Generic.Dictionary`2<string, !0>",
		"constructor .ctor()",
	])
})

test("tells the extension methods of a class from its other methods", async () => {
	const { typeMembers } = findType(await readKettleTypes(), "KettleExtensions")
	expect(typeMembers.map(({ memberName, memberKind }) => `${memberKind} ${memberName}`)).toEqual([
		"extensionMethod AddCups",
		"extensionMethod ToShelf",
		"extensionMethod Rinse",
		"extensionMethod ToCup",
		"extensionMethod FillAsync",
		"method Create",
	])
})

test("names the types that another assembly holds and what a delegate takes", async () => {
	const { forwardedTypes, delegateParameters } = await readKettleTypes()
	expect(forwardedTypes).toEqual([
		{ namespaceName: "Acme.Kettle", typeName: "Whistle", assemblyName: "AcmeKettleParts" },
		{ namespaceName: "Acme.Kettle", typeName: "Whistle.Tone", assemblyName: "AcmeKettleParts" },
	])
	expect(
		[...delegateParameters].map(([delegateName, parameterTypes]) => [delegateName, ...parameterTypes.map(toText)]),
	).toEqual([["Acme.Kettle.PourStep`1", "Acme.Kettle.Cup", "!0"]])
})

test("a native library has no types", async () => {
	// the directory at byte 208 of a 32-bit file's header names the part that the .NET runtime reads
	const libraryBytes = Buffer.from(await Bun.file(KETTLE_PATH).bytes())
	const optionalStart = libraryBytes.readUInt32LE(0x3c) + 24
	libraryBytes.writeUInt32LE(0, optionalStart + 208)
	expect(readAssemblyTypes(libraryBytes)).toBeUndefined()
	expect(readAssemblyTypes(Buffer.alloc(200, "MZ no library"))).toBeUndefined()
})

async function readKettleTypes(): Promise<AssemblyTypes> {
	const assemblyTypes = readAssemblyTypes(await Bun.file(KETTLE_PATH).bytes())
	if (!assemblyTypes) {
		throw new Error("The fixture holds no types")
	}
	return assemblyTypes
}

function findType({ publicTypes }: AssemblyTypes, typeName: string): AssemblyType {
	const assemblyType = publicTypes.find((publicType) => publicType.typeName === typeName)
	if (!assemblyType) {
		throw new Error(`The fixture holds no ${typeName}`)
	}
	return assemblyType
}

function toMemberText({ memberName, memberKind, isProtected, valueType, memberParameters }: TypeMember): string {
	const accessText = isProtected ? "protected " : ""
	const valueText = valueType ? `: ${toText(valueType)}` : ""
	const parameterTexts = memberParameters.map(({ parameterName, parameterType }) =>
		`${toText(parameterType)} ${parameterName}`.trim(),
	)
	return `${accessText}${memberKind} ${memberName}(${parameterTexts.join(", ")})${valueText}`
}

function toText(signatureType: SignatureType | undefined): string {
	const argumentTexts = signatureType?.typeArguments.map(toText) ?? []
	return `${signatureType?.fullName ?? ""}${argumentTexts.length ? `<${argumentTexts.join(", ")}>` : ""}`
}
