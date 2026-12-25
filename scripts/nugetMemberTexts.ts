// write what the members of NuGet packages yield as the members table does. a type of a package has its full name, ~
// stands for a task of it, * for a list of it, and < before its first type argument. a type of .NET has : in front.
// only the type that a method extends and the parents of a type can name one

import type { SignatureType } from "./dotnetSignatures"

/** What a lambda gets in one of its parameters. The position 1/2 is the first parameter of two. */
type LambdaInput = { inputPosition: string; valueText: string }

// the type parameters that the source reader follows: the first one of a type and the first one of a method
const FOLLOWED_TYPE_PARAMETERS = ["!0", "!!0"]

const TASK_TYPE_NAMES = new Set(
	["Task", "Task`1", "ValueTask", "ValueTask`1"].map((typeName) => `System.Threading.Tasks.${typeName}`),
)
const LIST_TYPE_NAMES = new Set([
	"[]",
	...toListTypeNames("System.Linq", ["IQueryable", "IOrderedQueryable", "IOrderedEnumerable"]),
	...toListTypeNames("System.Collections.Generic", [
		"IEnumerable",
		"IAsyncEnumerable",
		"ICollection",
		"IReadOnlyCollection",
	]),
	...toListTypeNames("System.Collections.Generic", ["IList", "IReadOnlyList", "List", "LinkedList", "Queue", "Stack"]),
	...toListTypeNames("System.Collections.Generic", ["ISet", "IReadOnlySet", "HashSet", "SortedSet"]),
	...toListTypeNames("System.Collections.ObjectModel", ["Collection", "ReadOnlyCollection", "ObservableCollection"]),
	...toListTypeNames("System.Collections.Immutable", ["ImmutableArray", "ImmutableList"]),
	...toListTypeNames("System.Collections.Concurrent", ["ConcurrentBag", "ConcurrentQueue", "ConcurrentStack"]),
])
const OBJECT_TYPE_NAMES = ["object", "System.Object"]
const NULLABLE_TYPE_NAME = "System.Nullable`1"
const EXPRESSION_TYPE_NAME = "System.Linq.Expressions.Expression`1"

// the source reader follows this many parameters of a lambda
const MAX_LAMBDA_PARAMETERS = 4

/**
 * Checks whether a type belongs to a package. The read assembly's own types have no assembly name.
 */
export function isPackageType(
	{ typeKind, assemblyName }: SignatureType,
	dotnetAssemblies: ReadonlySet<string>,
): boolean {
	return typeKind === "named" && !(assemblyName && dotnetAssemblies.has(assemblyName.toLowerCase()))
}

/**
 * Writes what a member yields. A value that says nothing about a package has no text.
 */
export function toValueText(signatureType: SignatureType | undefined, dotnetAssemblies: ReadonlySet<string>): string {
	const [firstArgument] = signatureType?.typeArguments ?? []
	const argumentText = toTypeNameText(firstArgument, dotnetAssemblies)
	if (!signatureType || signatureType.typeKind === "typeParameter" || isPackageType(signatureType, dotnetAssemblies)) {
		return joinTypeArgument(toTypeNameText(signatureType, dotnetAssemblies), argumentText)
	}

	// a value that can be missing counts as the value
	if (signatureType.fullName === NULLABLE_TYPE_NAME) {
		return toValueText(firstArgument, dotnetAssemblies)
	}
	if (TASK_TYPE_NAMES.has(signatureType.fullName)) {
		// a task of a task is rare, and the table has no text for it
		const resultText = toValueText(firstArgument, dotnetAssemblies)
		return resultText && !resultText.startsWith("~") ? `~${resultText}` : ""
	}
	return LIST_TYPE_NAMES.has(signatureType.fullName) && argumentText ? `*${argumentText}` : ""
}

/**
 * Writes the type that an extension method extends, or a type of .NET that a type is. A method that extends every type
 * has no text.
 */
export function toExtendedTypeText(
	signatureType: SignatureType | undefined,
	dotnetAssemblies: ReadonlySet<string>,
): string {
	if (!signatureType || OBJECT_TYPE_NAMES.includes(signatureType.fullName)) {
		return ""
	}
	if (signatureType.typeKind === "typeParameter" || isPackageType(signatureType, dotnetAssemblies)) {
		return toValueText(signatureType, dotnetAssemblies)
	}

	// a type of .NET has its own name, and a task has the name of what it yields
	const argumentText = toTypeNameText(signatureType.typeArguments[0], dotnetAssemblies)
	return TASK_TYPE_NAMES.has(signatureType.fullName)
		? `~${argumentText}`
		: joinTypeArgument(`:${signatureType.fullName}`, argumentText)
}

/**
 * Lists what a lambda gets where a member takes one or holds one. An input that says nothing about a package has an
 * empty text.
 */
export function listLambdaInputs(
	signatureType: SignatureType | undefined,
	delegateParameters: ReadonlyMap<string, SignatureType[]>,
	dotnetAssemblies: ReadonlySet<string>,
): LambdaInput[] {
	const parameterTypes = listLambdaParameters(signatureType, delegateParameters)
	return parameterTypes.length > MAX_LAMBDA_PARAMETERS
		? []
		: parameterTypes.map((parameterType, parameterIndex) => ({
				inputPosition: `${parameterIndex + 1}/${parameterTypes.length}`,
				valueText: toValueText(parameterType, dotnetAssemblies),
			}))
}

function listLambdaParameters(
	signatureType: SignatureType | undefined,
	delegateParameters: ReadonlyMap<string, SignatureType[]>,
): SignatureType[] {
	const { fullName = "", typeArguments = [], assemblyName } = signatureType ?? {}
	const [firstArgument] = typeArguments
	if (fullName === EXPRESSION_TYPE_NAME) {
		return listLambdaParameters(firstArgument, delegateParameters)
	}

	// an action takes each of its types
	if (/^System\.(?:Action`\d+|Predicate`1)$/.test(fullName)) {
		return typeArguments
	}

	// the last type of a function is what it returns
	if (/^System\.(?:Func`\d+|Converter`2)$/.test(fullName)) {
		return typeArguments.slice(0, -1)
	}
	if (fullName === "System.Comparison`1" && firstArgument) {
		return [firstArgument, firstArgument]
	}

	// an event passes its sender first
	if (fullName === "System.EventHandler`1" && firstArgument) {
		return [{ fullName: "object", typeKind: "builtIn", typeArguments: [] }, firstArgument]
	}

	// a delegate of the package itself can name its own type parameters
	const ownParameters = assemblyName ? undefined : delegateParameters.get(fullName)
	return ownParameters?.map((parameterType) => replaceTypeParameters(parameterType, typeArguments)) ?? []
}

// replace the type parameters of a delegate with its type arguments
function replaceTypeParameters(signatureType: SignatureType, typeArguments: SignatureType[]): SignatureType {
	const [, parameterIndex] = /^!(\d+)$/.exec(signatureType.fullName) ?? []
	if (signatureType.typeKind === "typeParameter" && parameterIndex) {
		return typeArguments[Number(parameterIndex)] ?? { ...signatureType, fullName: "" }
	}
	return {
		...signatureType,
		typeArguments: signatureType.typeArguments.map((typeArgument) =>
			replaceTypeParameters(typeArgument, typeArguments),
		),
	}
}

// each list has one type parameter
function toListTypeNames(namespaceName: string, typeNames: string[]): string[] {
	return typeNames.map((typeName) => `${namespaceName}.${typeName}\`1`)
}

// write a type without its type arguments
function toTypeNameText(signatureType: SignatureType | undefined, dotnetAssemblies: ReadonlySet<string>): string {
	const isFollowedParameter =
		signatureType?.typeKind === "typeParameter" && FOLLOWED_TYPE_PARAMETERS.includes(signatureType.fullName)
	return signatureType && (isFollowedParameter || isPackageType(signatureType, dotnetAssemblies))
		? signatureType.fullName
		: ""
}

function joinTypeArgument(nameText: string, argumentText: string): string {
	return nameText && argumentText ? `${nameText}<${argumentText}` : nameText
}
