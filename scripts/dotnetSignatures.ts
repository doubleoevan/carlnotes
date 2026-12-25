// read the types in the signatures of a .NET assembly's members, as ECMA-335 describes them

import { type MetadataTables, readPackedNumber, toTargetRow } from "./dotnetMetadata"

/** A type that a member of an assembly takes, returns or holds. */
export type SignatureType = {
	// the namespace, the types around it and the own name, such as System.Collections.Generic.List`1. a built-in type has
	// its C# word, an array is [], and the first parameter of a type is !0, of a method !!0
	fullName: string
	typeKind: "named" | "builtIn" | "typeParameter"
	// the assembly of a named type. the read assembly holds a type without one
	assemblyName?: string
	typeArguments: SignatureType[]
}

type MethodSignature = { returnType: SignatureType; parameterTypes: SignatureType[] }

/** The name of a type. A nested type has the names of the types around it in front, such as Outer.Inner. */
export type TypeName = { namespaceName: string; typeName: string }

export type SignatureReader = {
	// names a type of the assembly by its row, and finds the row of the type around it
	readTypeName: (typeRow: number) => TypeName
	findOuterType: (typeRow: number) => number | undefined
	// reads the type that a column for several tables points to. a column without a type has none
	readTypeColumn: (columnValue: number) => SignatureType | undefined
	// a property has the signature of a method
	readMethodSignature: (blobOffset: number) => MethodSignature
	readFieldType: (blobOffset: number) => SignatureType
}

// the bytes that stand for a built-in type
const BUILT_IN_NAMES: Record<number, string> = {
	1: "void",
	2: "bool",
	3: "char",
	4: "sbyte",
	5: "byte",
	6: "short",
	7: "ushort",
	8: "int",
	9: "uint",
	10: "long",
	11: "ulong",
	12: "float",
	13: "double",
	14: "string",
	22: "System.TypedReference",
	24: "System.IntPtr",
	25: "System.UIntPtr",
	28: "object",
}

// the bytes that start any other type
const VALUE_TYPE_CODE = 0x11
const CLASS_CODE = 0x12
const TYPE_PARAMETER_CODE = 0x13
const WIDE_ARRAY_CODE = 0x14
const GENERIC_TYPE_CODE = 0x15
const FUNCTION_POINTER_CODE = 0x1b
const ARRAY_CODE = 0x1d
const METHOD_PARAMETER_CODE = 0x1e

// the bytes that stand before another type
const POINTER_CODE = 0x0f
const REFERENCE_CODE = 0x10
const REQUIRED_MODIFIER_CODE = 0x1f
const OPTIONAL_MODIFIER_CODE = 0x20
const PINNED_CODE = 0x45

// the bit in the first byte of a method's signature that says that the number of its type parameters follows
const GENERIC_METHOD_FLAG = 0x10

// a pointer names no type that C# code of an app follows
const POINTER_TYPE: SignatureType = { fullName: "*", typeKind: "builtIn", typeArguments: [] }

// a signature with the position that the reader has reached
type SignatureCursor = Pick<SignatureReader, "readTypeColumn"> & { signatureBytes: Buffer; bytePosition: number }

/**
 * Opens the signatures of an assembly.
 */
export function openSignatures(metadataTables: MetadataTables): SignatureReader {
	const { countRows, readRow, readText, readBlob } = metadataTables
	const outerTypes = new Map<number, number>()
	for (let rowNumber = 1; rowNumber <= countRows("nestedType"); rowNumber++) {
		const [innerType = 0, outerType = 0] = readRow("nestedType", rowNumber)
		outerTypes.set(innerType, outerType)
	}

	// many signatures name the same few types, so each name is put together once
	const typeNames = new Map<number, TypeName>()
	const readTypeName = (typeRow: number): TypeName =>
		typeNames.getOrInsertComputed(typeRow, () => {
			const [, nameOffset = 0, namespaceOffset = 0] = readRow("type", typeRow)
			const outerRow = outerTypes.get(typeRow)
			return addOuterType(outerRow ? readTypeName(outerRow) : undefined, {
				namespaceName: readText(namespaceOffset),
				typeName: readText(nameOffset),
			})
		})

	// keep each type of another assembly, because many signatures name the same one
	const referencedTypes = new Map<number, TypeName & { assemblyName: string }>()
	const nameReference = (referenceRow: number): TypeName & { assemblyName: string } =>
		referencedTypes.getOrInsertComputed(referenceRow, () => {
			const [scopeValue = 0, nameOffset = 0, namespaceOffset = 0] = readRow("typeReference", referenceRow)
			const scopeRow = toTargetRow("resolutionScope", scopeValue)
			const outerType = scopeRow.tableName === "typeReference" ? nameReference(scopeRow.rowNumber) : undefined
			const ownName = { namespaceName: readText(namespaceOffset), typeName: readText(nameOffset) }

			// take the assembly from the outer type of a nested one
			const assemblyRow =
				scopeRow.tableName === "assemblyReference" ? readRow("assemblyReference", scopeRow.rowNumber) : []
			return {
				...addOuterType(outerType, ownName),
				assemblyName: outerType?.assemblyName ?? readText(assemblyRow[6] ?? 0),
			}
		})

	// a type without type arguments is one row of a table, and one with them has a signature of its own
	const readTypeColumn = (columnValue: number): SignatureType | undefined => {
		const { tableName, rowNumber } = toTargetRow("typeOrReference", columnValue)
		if (!rowNumber) {
			return undefined
		}
		if (tableName === "typeSpecification") {
			return consumeType(openSignature(readRow("typeSpecification", rowNumber)[0]))
		}

		// the assembly declares the type itself or refers to another one
		return tableName === "type"
			? { fullName: toFullName(readTypeName(rowNumber)), typeKind: "named", typeArguments: [] }
			: toReferencedType(nameReference(rowNumber))
	}
	const openSignature = (blobOffset = 0, bytePosition = 0): SignatureCursor => ({
		signatureBytes: readBlob(blobOffset),
		bytePosition,
		readTypeColumn,
	})
	return {
		readTypeName,
		findOuterType: (typeRow) => outerTypes.get(typeRow),
		readTypeColumn,
		readMethodSignature: (blobOffset) => consumeMethodSignature(openSignature(blobOffset)),

		// a field's signature starts with a byte that says so
		readFieldType: (blobOffset) => consumeType(openSignature(blobOffset, 1)),
	}
}

/**
 * Joins the namespace and the name of a type.
 */
export function toFullName({ namespaceName, typeName }: TypeName): string {
	return namespaceName ? `${namespaceName}.${typeName}` : typeName
}

function addOuterType(outerType: TypeName | undefined, { namespaceName, typeName }: TypeName): TypeName {
	return outerType
		? { namespaceName: outerType.namespaceName, typeName: `${outerType.typeName}.${typeName}` }
		: { namespaceName, typeName }
}

function toReferencedType({ assemblyName, ...typeName }: TypeName & { assemblyName: string }): SignatureType {
	return { fullName: toFullName(typeName), typeKind: "named", assemblyName, typeArguments: [] }
}

function consumeMethodSignature(signatureCursor: SignatureCursor): MethodSignature {
	const isGenericMethod = (consumeByte(signatureCursor) & GENERIC_METHOD_FLAG) !== 0
	if (isGenericMethod) {
		consumeNumber(signatureCursor)
	}
	const parameterCount = consumeNumber(signatureCursor)
	return {
		returnType: consumeType(signatureCursor),
		parameterTypes: Array.from({ length: parameterCount }, () => consumeType(signatureCursor)),
	}
}

function consumeType(signatureCursor: SignatureCursor): SignatureType {
	const typeByte = consumeByte(signatureCursor)
	const builtInName = BUILT_IN_NAMES[typeByte]
	if (builtInName) {
		return { fullName: builtInName, typeKind: "builtIn", typeArguments: [] }
	}

	// read what follows the byte
	switch (typeByte) {
		case VALUE_TYPE_CODE:
		case CLASS_CODE:
			return consumeNamedType(signatureCursor)
		case GENERIC_TYPE_CODE: {
			// pass over the byte that tells a class from a value type
			signatureCursor.bytePosition += 1
			const genericType = consumeNamedType(signatureCursor)
			const typeArguments = Array.from({ length: consumeNumber(signatureCursor) }, () => consumeType(signatureCursor))
			return { ...genericType, typeArguments }
		}

		// a type parameter has a number instead of a name
		case TYPE_PARAMETER_CODE:
			return { fullName: `!${consumeNumber(signatureCursor)}`, typeKind: "typeParameter", typeArguments: [] }
		case METHOD_PARAMETER_CODE:
			return { fullName: `!!${consumeNumber(signatureCursor)}`, typeKind: "typeParameter", typeArguments: [] }

		// an array holds the type of its items
		case ARRAY_CODE:
			return { fullName: "[]", typeKind: "builtIn", typeArguments: [consumeType(signatureCursor)] }
		case WIDE_ARRAY_CODE: {
			const itemType = consumeType(signatureCursor)
			skipArrayShape(signatureCursor)
			return { fullName: "[]", typeKind: "builtIn", typeArguments: [itemType] }
		}

		// these bytes leave the type after them as it is
		case REFERENCE_CODE:
		case PINNED_CODE:
			return consumeType(signatureCursor)
		case REQUIRED_MODIFIER_CODE:
		case OPTIONAL_MODIFIER_CODE:
			consumeNumber(signatureCursor)
			return consumeType(signatureCursor)

		// read past what a pointer points to
		case POINTER_CODE:
			consumeType(signatureCursor)
			return POINTER_TYPE
		case FUNCTION_POINTER_CODE:
			consumeMethodSignature(signatureCursor)
			return POINTER_TYPE

		// a signature that holds any other byte is broken
		default:
			throw new Error(`A signature holds the unknown byte ${typeByte}`)
	}
}

function consumeNamedType(signatureCursor: SignatureCursor): SignatureType {
	return (
		signatureCursor.readTypeColumn(consumeNumber(signatureCursor)) ?? {
			fullName: "",
			typeKind: "builtIn",
			typeArguments: [],
		}
	)
}

// an array of several dimensions says how many there are, then the sizes and the first indexes of some of them
function skipArrayShape(signatureCursor: SignatureCursor): void {
	consumeNumber(signatureCursor)
	skipNumbers(signatureCursor)
	skipNumbers(signatureCursor)
}

// a list of numbers starts with their count
function skipNumbers(signatureCursor: SignatureCursor): void {
	for (let remainingNumbers = consumeNumber(signatureCursor); remainingNumbers > 0; remainingNumbers--) {
		consumeNumber(signatureCursor)
	}
}

function consumeByte(signatureCursor: SignatureCursor): number {
	return signatureCursor.signatureBytes.readUInt8(signatureCursor.bytePosition++)
}

function consumeNumber(signatureCursor: SignatureCursor): number {
	const { packedNumber, endPosition } = readPackedNumber(signatureCursor.signatureBytes, signatureCursor.bytePosition)
	signatureCursor.bytePosition = endPosition
	return packedNumber
}
