// check what the members table says about a type in the signature of a package's member
import { expect, test } from "bun:test"
import type { SignatureType } from "./dotnetSignatures"
import { listLambdaInputs, toExtendedTypeText, toValueText } from "./nugetMemberTexts"

const DOTNET_ASSEMBLIES = new Set(["system.runtime"])

const CUP_TYPE: SignatureType = { fullName: "Acme.Cup", typeKind: "named", typeArguments: [] }
const TEXT_TYPE: SignatureType = { fullName: "string", typeKind: "builtIn", typeArguments: [] }
const [TYPE_PARAMETER, METHOD_PARAMETER, SECOND_PARAMETER] = ["!0", "!!0", "!1"].map(
	(fullName): SignatureType => ({ fullName, typeKind: "typeParameter", typeArguments: [] }),
) as [SignatureType, SignatureType, SignatureType]

test.each([
	["Acme.Cup", CUP_TYPE],
	["Acme.Shelf`1<Acme.Cup", toShelf(CUP_TYPE)],
	["Acme.Shelf`1<!0", toShelf(TYPE_PARAMETER)],
	["Acme.Shelf`1", toShelf(TEXT_TYPE)],
	["Acme.Shelf`1<Acme.Shelf`1", toShelf(toShelf(CUP_TYPE))],
	["!0", TYPE_PARAMETER],
	["!!0", METHOD_PARAMETER],
	["", SECOND_PARAMETER],
	["", TEXT_TYPE],
	["", undefined],
	["", toDotnetType("System.DateTime")],
	["Acme.Cup", toDotnetType("System.Nullable`1", [CUP_TYPE])],
	["*Acme.Cup", { fullName: "[]", typeKind: "builtIn", typeArguments: [CUP_TYPE] }],
	["*Acme.Cup", toDotnetType("System.Collections.Generic.IReadOnlyList`1", [CUP_TYPE])],
	["*!!0", toDotnetType("System.Linq.IQueryable`1", [METHOD_PARAMETER])],
	["", toDotnetType("System.Collections.Generic.List`1", [TEXT_TYPE])],
	["", toDotnetType("System.Collections.Generic.Dictionary`2", [CUP_TYPE, CUP_TYPE])],
	["~Acme.Cup", toTask(CUP_TYPE)],
	["~*Acme.Cup", toTask(toDotnetType("System.Collections.Generic.List`1", [CUP_TYPE]))],
	["", toTask(TEXT_TYPE)],
	["", toTask(toTask(CUP_TYPE))],
	["", toDotnetType("System.Threading.Tasks.Task")],
] satisfies [string, SignatureType | undefined][])("writes %j for what a member yields", (valueText, signatureType) => {
	expect(toValueText(signatureType, DOTNET_ASSEMBLIES)).toBe(valueText)
})

test.each([
	["Acme.Cup", CUP_TYPE],
	["!!0", METHOD_PARAMETER],
	[":string", TEXT_TYPE],
	[
		":System.Collections.Generic.IEnumerable`1<!!0",
		toDotnetType("System.Collections.Generic.IEnumerable`1", [METHOD_PARAMETER]),
	],
	[":System.Collections.Generic.IEnumerable`1", toDotnetType("System.Collections.Generic.IEnumerable`1", [TEXT_TYPE])],
	["~Acme.Cup", toTask(CUP_TYPE)],
	["~", toDotnetType("System.Threading.Tasks.Task")],
	["", { fullName: "object", typeKind: "builtIn", typeArguments: [] }],
	["", undefined],
] satisfies [string, SignatureType | undefined][])(
	"writes %j for what a method extends",
	(extendedTypeText, signatureType) => {
		expect(toExtendedTypeText(signatureType, DOTNET_ASSEMBLIES)).toBe(extendedTypeText)
	},
)

test.each([
	[["1/1 Acme.Cup"], toDotnetType("System.Action`1", [CUP_TYPE])],
	[["1/2 Acme.Cup", "2/2 "], toDotnetType("System.Func`3", [CUP_TYPE, TEXT_TYPE, CUP_TYPE])],
	[
		["1/1 !0"],
		toDotnetType("System.Linq.Expressions.Expression`1", [toDotnetType("System.Func`2", [TYPE_PARAMETER, TEXT_TYPE])]),
	],
	[["1/1 Acme.Cup"], toDotnetType("System.Predicate`1", [CUP_TYPE])],
	[["1/2 Acme.Cup", "2/2 Acme.Cup"], toDotnetType("System.Comparison`1", [CUP_TYPE])],
	[["1/2 ", "2/2 Acme.Cup"], toDotnetType("System.EventHandler`1", [CUP_TYPE])],
	[
		["1/2 Acme.Cup", "2/2 Acme.Shelf`1<Acme.Lid"],
		{ ...CUP_TYPE, fullName: "Acme.PourStep`1", typeArguments: [toShelf(CUP_TYPE, "Acme.Lid")] },
	],
	[[], toDotnetType("System.Func`1", [CUP_TYPE])],
	[[], toDotnetType("System.Action")],
	[[], toDotnetType("System.Action`5", [CUP_TYPE, CUP_TYPE, CUP_TYPE, CUP_TYPE, CUP_TYPE])],
	[[], CUP_TYPE],
] satisfies [string[], SignatureType][])("lists %j for what a lambda gets", (inputTexts, signatureType) => {
	// the package's own delegate takes a cup and what its type parameter stands for
	const delegateParameters = new Map([["Acme.PourStep`1", [CUP_TYPE, TYPE_PARAMETER]]])
	const lambdaInputs = listLambdaInputs(signatureType, delegateParameters, DOTNET_ASSEMBLIES)
	expect(lambdaInputs.map(({ inputPosition, valueText }) => `${inputPosition} ${valueText}`)).toEqual(inputTexts)
})

function toDotnetType(fullName: string, typeArguments: SignatureType[] = []): SignatureType {
	return { fullName, typeKind: "named", assemblyName: "System.Runtime", typeArguments }
}

function toTask(resultType: SignatureType): SignatureType {
	return toDotnetType("System.Threading.Tasks.Task`1", [resultType])
}

function toShelf(itemType: SignatureType, itemName = itemType.fullName): SignatureType {
	return { ...CUP_TYPE, fullName: "Acme.Shelf`1", typeArguments: [{ ...itemType, fullName: itemName }] }
}
