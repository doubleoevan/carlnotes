// check which extension methods nobody can call, because the type of .NET has the same method itself
import { expect, test } from "bun:test"
import type { AssemblyType, TypeMember } from "./dotnetAssembly"
import { addDotnetMethods, type DotnetMethods, hasDotnetMethod } from "./dotnetMethods"
import type { SignatureType } from "./dotnetSignatures"

const BYTES_TYPE = toNamedType("[]", [toBuiltInType("byte")])
const TEXT_TYPE = toBuiltInType("string")
const FIRST_TYPE_PARAMETER: SignatureType = { fullName: "!0", typeKind: "typeParameter", typeArguments: [] }
const FIRST_METHOD_PARAMETER: SignatureType = { ...FIRST_TYPE_PARAMETER, fullName: "!!0" }

test("finds a method of the type itself or of one that it extends", () => {
	const dotnetMethods = toDotnetMethods([
		toType("System.IO.Stream", [toMethod("Read", [BYTES_TYPE, toBuiltInType("int")])]),
		toType("System.IO.FileStream", [toMethod("Lock", [])], { baseType: toNamedType("System.IO.Stream") }),
		toType("System.String", [toMethod("Contains", [toBuiltInType("char")])]),
		toType("System.Object", [toMethod("ToString", [])]),
	])
	const hasMethod = (extendedType: SignatureType | undefined, extensionMethod: TypeMember): boolean =>
		hasDotnetMethod(dotnetMethods, extendedType, extensionMethod)
	expect(hasMethod(toNamedType("System.IO.FileStream"), toMethod("Lock", []))).toBeTrue()
	expect(
		hasMethod(toNamedType("System.IO.FileStream"), toMethod("Read", [BYTES_TYPE, toBuiltInType("int")])),
	).toBeTrue()

	// a method with other parameters is another one, and so is one of a type below
	expect(hasMethod(toNamedType("System.IO.FileStream"), toMethod("Read", [BYTES_TYPE]))).toBeFalse()
	expect(hasMethod(toNamedType("System.IO.Stream"), toMethod("Lock", []))).toBeFalse()

	// C# writes some types by a word. a method that extends every type extends object
	expect(hasMethod(TEXT_TYPE, toMethod("Contains", [toBuiltInType("char")]))).toBeTrue()
	expect(hasMethod(FIRST_METHOD_PARAMETER, toMethod("ToString", []))).toBeTrue()
	expect(hasMethod(undefined, toMethod("ToString", []))).toBeTrue()
	expect(hasMethod(toNamedType("Acme.Kettle"), toMethod("ToString", []))).toBeFalse()
})

test("an interface has the methods of the ones above it, and a class only the ones that it has too", () => {
	const listMethod = toMethod("Add", [FIRST_TYPE_PARAMETER])
	const collectionType = toNamedType("System.ICollection`1")
	const dotnetMethods = toDotnetMethods([
		toType("System.ICollection`1", [listMethod], { isInterface: true }),
		toType("System.IList`1", [], { isInterface: true, interfaceTypes: [collectionType] }),
		toType("System.FixedList`1", [], { interfaceTypes: [collectionType] }),
	])

	// what the list holds is the first type parameter of the method that extends it
	const extensionMethod = toMethod("Add", [FIRST_METHOD_PARAMETER])
	expect(hasDotnetMethod(dotnetMethods, toNamedType("System.IList`1"), extensionMethod)).toBeTrue()
	expect(hasDotnetMethod(dotnetMethods, toNamedType("System.FixedList`1"), extensionMethod)).toBeFalse()
})

test("joins a type of .NET and of .NET Framework, and leaves out what only a class below can call", () => {
	const dotnetMethods = toDotnetMethods([toType("System.Text", [toMethod("Trim", [])])])
	addDotnetMethods(dotnetMethods, [
		toType("System.Text", [
			toMethod("Split", []),
			{ ...toMethod("Copy", []), isProtected: true },
			{ ...toMethod("Length", []), memberKind: "property" },
		]),
	])
	expect([...(dotnetMethods.get("System.Text")?.methodTexts ?? [])]).toEqual(["Trim()", "Split()"])
})

function toDotnetMethods(assemblyTypes: AssemblyType[]): DotnetMethods {
	const dotnetMethods: DotnetMethods = new Map()
	addDotnetMethods(dotnetMethods, assemblyTypes)
	return dotnetMethods
}

function toType(fullName: string, typeMembers: TypeMember[], parentTypes: Partial<AssemblyType> = {}): AssemblyType {
	const nameStart = fullName.lastIndexOf(".") + 1
	return {
		namespaceName: fullName.slice(0, nameStart - 1),
		typeName: fullName.slice(nameStart),
		isInterface: false,
		interfaceTypes: [],
		typeMembers,
		...parentTypes,
	}
}

function toMethod(memberName: string, parameterTypes: SignatureType[]): TypeMember {
	const memberParameters = parameterTypes.map((parameterType) => ({ parameterName: "", parameterType }))
	return { memberName, memberKind: "method", isProtected: false, memberParameters }
}

function toNamedType(fullName: string, typeArguments: SignatureType[] = []): SignatureType {
	return { fullName, typeKind: "named", assemblyName: "System.Runtime", typeArguments }
}

function toBuiltInType(fullName: string): SignatureType {
	return { fullName, typeKind: "builtIn", typeArguments: [] }
}
