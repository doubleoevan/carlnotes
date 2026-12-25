// check the table that says what the members of the types in NuGet packages yield. fixtures/AcmeKettle.cs is the source
// of the read assembly
import { expect, test } from "bun:test"
import { readAssemblyTypes } from "./dotnetAssembly"
import { collectTableTypes, toMembersText } from "./nugetMembersTable"
import type { NugetPackageTypes } from "./nugetPackageTypes"
import { addAssemblyTypes, createShippedTypes, type ExtensionMethods, type ShippedType } from "./nugetShippedTypes"

// the assembly that holds the .NET types of the fixture
const DOTNET_NAMES = {
	assemblyNames: new Set(["system.runtime", "system.linq.expressions", "system.collections"]),
	typeNames: new Set<string>(),
	extensionNames: new Set<string>(),
	dotnetMethods: new Map(),
}

test("writes what every kind of member of a package yields and gives to a lambda", async () => {
	const shippedTypes = createShippedTypes()
	const assemblyTypes = readAssemblyTypes(await Bun.file(new URL("./fixtures/AcmeKettle.dll", import.meta.url)).bytes())
	if (assemblyTypes) {
		addAssemblyTypes(shippedTypes, assemblyTypes, 0, DOTNET_NAMES)
	}

	// an enum has no line, and neither has a type that says nothing. Heat, Lid and PourStep are such types
	const kettlePackage = { packageName: "acme.kettle", packageVersions: [], ...shippedTypes }
	expect(toMembersText(kettlePackage, collectTableTypes([kettlePackage]))).toBe(`namespace	
type	NoNamespace
returns	Acme.Kettle.Cup	Cup
namespace	Acme.Kettle
type	Boiler
has	OnBoiled
returns	.Cup	Drain
returns	.Lid	Lid
returns	.Lid.Hinge	Hinge
returns	.Steam	Boil
type	Cup
has	EqualityContract PrintMembers
returns	.Level	Level
type	IBoiler
returns	.Steam	Boil
type	IKettle	.IBoiler
gives1/1	.Cup	Filled
has	Filled
returns	*.Cup	Cups
type	Kettle	.Boiler	:System.Collections.Generic.IEnumerable\`1
gives1/1	.Cup	Filled
gives1/1	.Kettle.Settings	new
gives1/2	.Cup	Filter Pour
gives2/2	.Steam	Filter
gives2/2@1:step	.Lid	Pour
gives2/2@2:step	.Steam	Pour
has	Copy Describe Filled Filter GetEnumerator LargestVolume Pour WaitAsync
returns	*.Cup	Cups
returns	.Cup	[] foreach
returns	.Shelf\`1<.Cup	OpenShelf
returns	.Steam	Boil
returns	~*.Cup	BoilAllAsync
returns	~.Cup	BoilAsync
type	Kettle.Gauge
type	Kettle.Settings
returns	.Heat	Heat
returns	.Kettle.Settings	UseLid
type	KettleExtensions
returns	.Kettle	Create
type	Level
returns	.Level	Next
type	Lid.Hinge
type	Shelf\`1
gives1/1	!0	Where
gives1/2	!0	Map
returns	!0	Take
returns	.Shelf\`1<!!0	Map
returns	.Shelf\`1<!0	Where
type	Whistle.Tone
extends	
returns	.Cup	ToCup
extends	!!0
returns	!!0	Rinse
extends	:System.Collections.Generic.IEnumerable\`1<!!0
gives1/1	!!0	ToShelf
returns	.Shelf\`1<!!0	ToShelf
extends	.Kettle
returns	.Kettle	AddCups
extends	~.Cup
returns	~.Cup	FillAsync`)
})

test("names an interface or a type of .NET only where an extension method of any package asks for it", () => {
	const kettlePackage = toPackage("acme.kettle", {
		writtenTypes: [
			{ typeName: "Boiler", interfaceTypeTexts: ["Acme.IBoiler"], dotnetTypeTexts: [":System.IDisposable"] },
			{
				typeName: "Kettle",
				baseTypeTexts: ["Acme.Boiler"],
				interfaceTypeTexts: ["Acme.IBoiler", "Acme.IKettle", "Acme.IUnasked"],
				dotnetTypeTexts: [
					":System.IDisposable",
					":System.Collections.Generic.ICollection`1<Acme.Cup",
					":System.ICloneable",
				],
			},
		],
	})
	const toolsPackage = toPackage("acme.tools", {
		extendedTexts: [
			"Acme.IBoiler",
			"Acme.IKettle",
			":System.IDisposable",
			":System.Collections.Generic.ICollection`1<!!0",
		],
	})

	// the class above has IBoiler already, and nearly every type is an IDisposable
	expect(toMembersText(kettlePackage, collectTableTypes([kettlePackage, toolsPackage]))).toBe(`namespace	Acme
type	Boiler	&.IBoiler
type	Kettle	.Boiler	&.IKettle	:System.Collections.Generic.ICollection\`1`)
})

test("an interface stands before the ones that it extends itself", () => {
	const toInterface = (typeName: string, interfaceTypeTexts: string[]): WrittenType => ({
		typeName,
		interfaceTypeTexts,
		isInterface: true,
	})
	const kettlePackage = toPackage("acme.kettle", {
		writtenTypes: [
			toInterface("IBoiler", ["Acme.IAppliance"]),
			toInterface("IKettle", ["Acme.IAppliance", "Acme.IBoiler", "Acme.IVessel"]),
			toInterface("IVessel", []),
		],
	})

	// IBoiler can hide a member of IAppliance
	expect(toMembersText(kettlePackage, collectTableTypes([kettlePackage]))).toBe(`namespace	Acme
type	IBoiler	.IAppliance
type	IKettle	.IBoiler	.IAppliance	.IVessel`)
})

test("leaves a member out that a newer version offers as an extension method", () => {
	// the helper for tests gives every extended type the method Use of the newest version
	const toText = (versionRank: number): string => {
		const kettlePackage = toPackage("acme.kettle", {
			writtenTypes: [{ typeName: "IKettle", versionRank, returnTypeTexts: { Use: "Acme.Steam", Lid: "Acme.Lid" } }],
			extendedTexts: ["Acme.IKettle"],
		})
		return toMembersText(kettlePackage, collectTableTypes([kettlePackage]))
	}
	expect(toText(1)).toBe(`namespace	Acme
type	IKettle
returns	.Lid	Lid
extends	.IKettle
has	Use`)

	// a member that the newest version has too comes before the extension method
	expect(toText(0)).toBe(`namespace	Acme
type	IKettle
returns	.Lid	Lid
returns	.Steam	Use
extends	.IKettle
has	Use`)
})

// a type of the namespace Acme as a test writes it
type WrittenType = {
	typeName: string
	versionRank?: number
	isInterface?: boolean
	returnTypeTexts?: Record<string, string>
	baseTypeTexts?: string[]
	interfaceTypeTexts?: string[]
	dotnetTypeTexts?: string[]
}

/** Returns a package with types of the namespace Acme and with one method for each extended type. */
function toPackage(
	packageName: string,
	{ writtenTypes = [], extendedTexts = [] }: { writtenTypes?: WrittenType[]; extendedTexts?: string[] },
): NugetPackageTypes {
	const toExtensionMethods = (extendedTypeText: string): ExtensionMethods => ({
		namespaceName: "Acme",
		extendedTypeText,
		memberVersionRanks: new Map([["Use", 0]]),
		returnTypeTexts: new Map([["Use", { tableText: "", versionRank: 0 }]]),
		lambdaInputTexts: new Map(),
	})
	return {
		packageName,
		packageVersions: [],
		typesByName: new Map(
			writtenTypes.map((writtenType) => [`Acme.${writtenType.typeName}`, toShippedType(writtenType)]),
		),
		extensionMethods: new Map(
			extendedTexts.map((extendedTypeText) => [`Acme\t${extendedTypeText}`, toExtensionMethods(extendedTypeText)]),
		),
	}
}

function toShippedType({
	typeName,
	versionRank = 0,
	isInterface = false,
	returnTypeTexts = {},
	...parentTypeTexts
}: WrittenType): ShippedType {
	const toVersionRanks = (listedTexts: string[] = []): Map<string, number> =>
		new Map(listedTexts.map((listedText) => [listedText, versionRank]))
	return {
		namespaceName: "Acme",
		typeName,
		versionRank,
		isInterface,
		isEnum: false,
		protectedNames: new Set(),
		memberVersionRanks: toVersionRanks(Object.keys(returnTypeTexts)),
		returnTypeTexts: new Map(
			Object.entries(returnTypeTexts).map(([memberName, tableText]) => [memberName, { tableText, versionRank }]),
		),
		lambdaInputTexts: new Map(),
		baseTypeTexts: toVersionRanks(parentTypeTexts.baseTypeTexts),
		interfaceTypeTexts: toVersionRanks(parentTypeTexts.interfaceTypeTexts),
		dotnetTypeTexts: toVersionRanks(parentTypeTexts.dotnetTypeTexts),
	}
}
