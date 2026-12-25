// read the public types of a .NET assembly with what their members take and return. no code of the assembly runs

import { type MetadataTables, openMetadata, type TableName, toTargetRow } from "./dotnetMetadata"
import { openSignatures, type SignatureReader, type SignatureType, type TypeName, toFullName } from "./dotnetSignatures"

/** What a member takes as one argument. A compiler can leave the name out. */
export type MemberParameter = { parameterName: string; parameterType: SignatureType }

/** A member that code outside the assembly can use. A protected one needs a class that extends the type. */
export type TypeMember = {
	memberName: string
	memberKind: "method" | "extensionMethod" | "constructor" | "property" | "event" | "field"
	isProtected: boolean
	// what a method returns and what any other member holds. a constructor has none
	valueType?: SignatureType
	// an indexer is a property with parameters
	memberParameters: MemberParameter[]
}

/** A public type of an assembly. The name of a generic type ends with ` and the number of its parameters. */
export type AssemblyType = TypeName & {
	isInterface: boolean
	baseType?: SignatureType
	interfaceTypes: SignatureType[]
	typeMembers: TypeMember[]
}

/** A type that an assembly names and another assembly holds. */
type ForwardedType = TypeName & { assemblyName: string }

export type AssemblyTypes = {
	publicTypes: AssemblyType[]
	forwardedTypes: ForwardedType[]
	// what each delegate of the assembly takes, by its full name
	delegateParameters: Map<string, SignatureType[]>
}

// the flags of a type and of its members that this file reads
const ACCESS_MASK = 0x7
const PUBLIC_TYPE_ACCESS = 0x1
const VISIBLE_NESTED_TYPE_ACCESS = [0x2, 0x4, 0x7]
const PUBLIC_MEMBER_ACCESS = 0x6
const PROTECTED_MEMBER_ACCESS = [0x4, 0x5]
const INTERFACE_FLAG = 0x20
const FORWARDED_TYPE_FLAG = 0x200000
const SPECIAL_METHOD_FLAG = 0x800

// the methods behind a property or an event
const SETTER_FLAG = 0x1
const GETTER_FLAG = 0x2
const EVENT_ADD_METHOD_FLAG = 0x8

// the tables whose rows belong to a row of another table, with the column that says where the rows of that one start
const OWNED_TABLES = {
	field: { ownerTable: "type", startColumn: -2 },
	method: { ownerTable: "type", startColumn: -1 },
	parameter: { ownerTable: "method", startColumn: -1 },
} as const

const DELEGATE_TYPE_NAME = "System.MulticastDelegate"
const CONSTRUCTOR_NAME = ".ctor"

// the attribute that makes a static method an extension method
const EXTENSION_ATTRIBUTE_NAME = "ExtensionAttribute"

// what the lists of an assembly's members share
type AssemblyReader = MetadataTables &
	SignatureReader & {
		extensionMethods: Set<number>
		// the rows of all properties and events of each type, and the methods behind each property and event
		propertyRows: Map<number, number[]>
		eventRows: Map<number, number[]>
		accessorRows: Map<string, Map<number, number>>
	}

/**
 * Lists the public types of an assembly and the types that it names for another one. Returns undefined for a native
 * library.
 */
export function readAssemblyTypes(assemblyBytes: Uint8Array): AssemblyTypes | undefined {
	const metadataTables = openMetadata(assemblyBytes)
	if (!metadataTables) {
		return undefined
	}
	const assemblyReader: AssemblyReader = {
		...metadataTables,
		...openSignatures(metadataTables),
		extensionMethods: findExtensionMethods(metadataTables),
		propertyRows: listMappedRows(metadataTables, "propertyMap", "property"),
		eventRows: listMappedRows(metadataTables, "eventMap", "event"),
		accessorRows: listAccessorRows(metadataTables),
	}
	return {
		publicTypes: listPublicTypes(assemblyReader),
		forwardedTypes: listForwardedTypes(assemblyReader),
		delegateParameters: listDelegateParameters(assemblyReader),
	}
}

// a nested type counts if every type around it does. the outer types come first in the table
function listPublicTypes(assemblyReader: AssemblyReader): AssemblyType[] {
	const { countRows, readRow, readTypeName, findOuterType, readTypeColumn } = assemblyReader
	const interfaceColumns = listInterfaceColumns(assemblyReader)
	const publicRows = new Set<number>()
	const publicTypes: AssemblyType[] = []

	// read each type with the types around it before it
	for (let typeRow = 1; typeRow <= countRows("type"); typeRow++) {
		const [typeFlags = 0, , , baseColumn = 0] = readRow("type", typeRow)
		const typeAccess = typeFlags & ACCESS_MASK
		const isVisibleNestedType =
			VISIBLE_NESTED_TYPE_ACCESS.includes(typeAccess) && publicRows.has(findOuterType(typeRow) ?? 0)
		if (typeAccess !== PUBLIC_TYPE_ACCESS && !isVisibleNestedType) {
			continue
		}

		// list the type with its members
		publicRows.add(typeRow)
		publicTypes.push({
			...readTypeName(typeRow),
			isInterface: (typeFlags & INTERFACE_FLAG) !== 0,
			baseType: readTypeColumn(baseColumn),
			interfaceTypes: (interfaceColumns.get(typeRow) ?? []).flatMap(
				(interfaceColumn) => readTypeColumn(interfaceColumn) ?? [],
			),
			typeMembers: [
				...listMethods(assemblyReader, typeRow),
				...listProperties(assemblyReader, typeRow),
				...listEvents(assemblyReader, typeRow),
				...listFields(assemblyReader, typeRow),
			],
		})
	}
	return publicTypes
}

function listInterfaceColumns({ countRows, readRow }: MetadataTables): Map<number, number[]> {
	const interfaceColumns = new Map<number, number[]>()
	for (let rowNumber = 1; rowNumber <= countRows("implementedInterface"); rowNumber++) {
		const [typeRow = 0, interfaceColumn = 0] = readRow("implementedInterface", rowNumber)
		interfaceColumns.getOrInsertComputed(typeRow, () => []).push(interfaceColumn)
	}
	return interfaceColumns
}

function listMethods(assemblyReader: AssemblyReader, typeRow: number): TypeMember[] {
	const { readRow, readText, readMethodSignature, extensionMethods } = assemblyReader
	return listOwnRows(assemblyReader, "method", typeRow).flatMap((methodRow) => {
		const [, , methodFlags = 0, nameOffset = 0, signatureOffset = 0] = readRow("method", methodRow)
		const memberName = readText(nameOffset)
		const isConstructor = memberName === CONSTRUCTOR_NAME

		// code reaches the methods behind a property, an event or an operator by other names. a method with a dot in its
		// name belongs to an interface alone
		if (
			!isUsableMember(methodFlags) ||
			(!isConstructor && (methodFlags & SPECIAL_METHOD_FLAG || memberName.includes(".")))
		) {
			return []
		}

		// name the parameters by the rows of the method
		const { returnType, parameterTypes } = readMethodSignature(signatureOffset)
		const memberParameters = nameParameters(parameterTypes, listParameterNames(assemblyReader, methodRow))
		const isProtected = isProtectedMember(methodFlags)
		return isConstructor
			? { memberName, memberKind: "constructor", isProtected, memberParameters }
			: {
					memberName,
					memberKind: extensionMethods.has(methodRow) ? "extensionMethod" : "method",
					isProtected,
					valueType: returnType,
					memberParameters,
				}
	})
}

// each name stands with its index. the first parameter has the index 1, and what the method returns has 0
function listParameterNames(metadataTables: MetadataTables, methodRow: number): Map<number, string> {
	const { readRow, readText } = metadataTables
	return new Map(
		listOwnRows(metadataTables, "parameter", methodRow).map((parameterRow) => {
			const [, parameterIndex = 0, nameOffset = 0] = readRow("parameter", parameterRow)
			return [parameterIndex, readText(nameOffset)]
		}),
	)
}

function nameParameters(parameterTypes: SignatureType[], parameterNames?: Map<number, string>): MemberParameter[] {
	return parameterTypes.map((parameterType, parameterIndex) => ({
		parameterName: parameterNames?.get(parameterIndex + 1) ?? "",
		parameterType,
	}))
}

function listProperties(assemblyReader: AssemblyReader, typeRow: number): TypeMember[] {
	const { readRow, readText, readMethodSignature, propertyRows, accessorRows } = assemblyReader
	return (propertyRows.get(typeRow) ?? []).flatMap((propertyRow) => {
		// the method that reads the property decides who can use it
		const propertyAccessors = accessorRows.get(`property ${propertyRow}`)
		const accessorFlags = readMethodFlags(
			assemblyReader,
			propertyAccessors?.get(GETTER_FLAG) ?? propertyAccessors?.get(SETTER_FLAG),
		)
		if (!isUsableMember(accessorFlags)) {
			return []
		}
		const [, nameOffset = 0, signatureOffset = 0] = readRow("property", propertyRow)
		const { returnType, parameterTypes } = readMethodSignature(signatureOffset)
		return {
			memberName: readText(nameOffset),
			memberKind: "property",
			isProtected: isProtectedMember(accessorFlags),
			valueType: returnType,
			memberParameters: nameParameters(parameterTypes),
		}
	})
}

function listEvents(assemblyReader: AssemblyReader, typeRow: number): TypeMember[] {
	const { readRow, readText, readTypeColumn, eventRows, accessorRows } = assemblyReader
	return (eventRows.get(typeRow) ?? []).flatMap((eventRow) => {
		const accessorFlags = readMethodFlags(
			assemblyReader,
			accessorRows.get(`event ${eventRow}`)?.get(EVENT_ADD_METHOD_FLAG),
		)
		if (!isUsableMember(accessorFlags)) {
			return []
		}

		// read the name and the type of the event
		const [, nameOffset = 0, typeColumn = 0] = readRow("event", eventRow)
		return {
			memberName: readText(nameOffset),
			memberKind: "event",
			isProtected: isProtectedMember(accessorFlags),
			valueType: readTypeColumn(typeColumn),
			memberParameters: [],
		}
	})
}

function listFields(assemblyReader: AssemblyReader, typeRow: number): TypeMember[] {
	const { readRow, readText, readFieldType } = assemblyReader
	return listOwnRows(assemblyReader, "field", typeRow).flatMap((fieldRow) => {
		const [fieldFlags = 0, nameOffset = 0, signatureOffset = 0] = readRow("field", fieldRow)
		if (!isUsableMember(fieldFlags)) {
			return []
		}
		return {
			memberName: readText(nameOffset),
			memberKind: "field",
			isProtected: isProtectedMember(fieldFlags),
			valueType: readFieldType(signatureOffset),
			memberParameters: [],
		}
	})
}

function isUsableMember(memberFlags: number): boolean {
	return (memberFlags & ACCESS_MASK) === PUBLIC_MEMBER_ACCESS || isProtectedMember(memberFlags)
}

function isProtectedMember(memberFlags: number): boolean {
	return PROTECTED_MEMBER_ACCESS.includes(memberFlags & ACCESS_MASK)
}

// a member without a method behind it has no flags, so nothing can use it
function readMethodFlags({ readRow }: MetadataTables, methodRow: number | undefined): number {
	return methodRow ? (readRow("method", methodRow)[2] ?? 0) : 0
}

// the methods of a type stand together and end where those of the next type start, and so do its fields and the
// parameters of a method
function listOwnRows(
	{ countRows, readRow }: MetadataTables,
	ownedTable: keyof typeof OWNED_TABLES,
	ownerRow: number,
): number[] {
	const { ownerTable, startColumn } = OWNED_TABLES[ownedTable]
	const firstRow = readRow(ownerTable, ownerRow).at(startColumn) ?? 0
	const nextFirstRow = ownerRow < countRows(ownerTable) ? readRow(ownerTable, ownerRow + 1).at(startColumn) : undefined
	return listRowsBetween(firstRow, nextFirstRow || countRows(ownedTable) + 1)
}

// the properties of a type stand together, and so do its events. a table of its own says where they start
function listMappedRows(
	{ countRows, readRow }: MetadataTables,
	mapTable: TableName,
	memberTable: TableName,
): Map<number, number[]> {
	const mappedRows = new Map<number, number[]>()
	const mapRowCount = countRows(mapTable)

	// end the rows of a type where those of the next type start
	for (let mapRow = 1; mapRow <= mapRowCount; mapRow++) {
		const [typeRow = 0, firstRow = 0] = readRow(mapTable, mapRow)
		const nextFirstRow = mapRow < mapRowCount ? readRow(mapTable, mapRow + 1)[1] : undefined
		mappedRows.set(typeRow, listRowsBetween(firstRow, nextFirstRow || countRows(memberTable) + 1))
	}
	return mappedRows
}

function listRowsBetween(firstRow: number, endRow: number): number[] {
	return Array.from({ length: Math.max(0, endRow - firstRow) }, (_, rowIndex) => firstRow + rowIndex)
}

// list the methods behind each property and each event by what they do
function listAccessorRows({ countRows, readRow }: MetadataTables): Map<string, Map<number, number>> {
	const accessorRows = new Map<string, Map<number, number>>()

	// find each method by its property or its event and by what it does there
	for (let rowNumber = 1; rowNumber <= countRows("methodSemantics"); rowNumber++) {
		const [accessorKind = 0, methodRow = 0, ownerValue = 0] = readRow("methodSemantics", rowNumber)
		const accessorOwner = toTargetRow("semanticsOwner", ownerValue)

		// a property has one method that reads it and one that sets it
		accessorRows
			.getOrInsertComputed(`${accessorOwner.tableName} ${accessorOwner.rowNumber}`, () => new Map())
			.set(accessorKind, methodRow)
	}
	return accessorRows
}

// a delegate is a type with one method that takes what a lambda gets
function listDelegateParameters(assemblyReader: AssemblyReader): Map<string, SignatureType[]> {
	const { countRows, readRow, readText, readTypeName, readTypeColumn, readMethodSignature } = assemblyReader
	const delegateParameters = new Map<string, SignatureType[]>()

	// pass over every type that is no delegate
	for (let typeRow = 1; typeRow <= countRows("type"); typeRow++) {
		const [, , , baseColumn = 0] = readRow("type", typeRow)
		if (readTypeColumn(baseColumn)?.fullName !== DELEGATE_TYPE_NAME) {
			continue
		}
		for (const methodRow of listOwnRows(assemblyReader, "method", typeRow)) {
			const [, , , nameOffset = 0, signatureOffset = 0] = readRow("method", methodRow)
			// take the parameters of the method that calls the lambda
			if (readText(nameOffset) === "Invoke") {
				delegateParameters.set(toFullName(readTypeName(typeRow)), readMethodSignature(signatureOffset).parameterTypes)
			}
		}
	}
	return delegateParameters
}

// find the methods that have the attribute of an extension method
function findExtensionMethods(metadataTables: MetadataTables): Set<number> {
	const { countRows, readRow } = metadataTables
	const attributeConstructors = findExtensionAttributeConstructors(metadataTables)
	const extensionMethods = new Set<number>()
	for (let rowNumber = 1; rowNumber <= countRows("attribute"); rowNumber++) {
		const [ownerValue = 0, constructorValue = 0] = readRow("attribute", rowNumber)
		const attributeOwner = toTargetRow("attributeOwner", ownerValue)
		const { tableName, rowNumber: constructorRow } = toTargetRow("attributeConstructor", constructorValue)

		// keep a method that the attribute stands on
		if (attributeOwner.tableName === "method" && attributeConstructors.has(`${tableName} ${constructorRow}`)) {
			extensionMethods.add(attributeOwner.rowNumber)
		}
	}
	return extensionMethods
}

// find the constructors of the attribute as the table and the row of each one. they belong to another assembly, or to
// this one if it brings the attribute itself
function findExtensionAttributeConstructors(metadataTables: MetadataTables): Set<string> {
	const { countRows, readRow, readText } = metadataTables
	const isExtensionAttribute = (tableName: "type" | "typeReference", rowNumber: number): boolean =>
		readText(readRow(tableName, rowNumber)[1] ?? 0) === EXTENSION_ATTRIBUTE_NAME
	const attributeConstructors = new Set<string>()

	// list the ones that another assembly has
	for (let rowNumber = 1; rowNumber <= countRows("memberReference"); rowNumber++) {
		const parentRow = toTargetRow("memberParent", readRow("memberReference", rowNumber)[0] ?? 0)
		if (parentRow.tableName === "typeReference" && isExtensionAttribute("typeReference", parentRow.rowNumber)) {
			attributeConstructors.add(`memberReference ${rowNumber}`)
		}
	}

	// every method of the attribute counts, because it has nothing but constructors
	for (let typeRow = 1; typeRow <= countRows("type"); typeRow++) {
		const attributeMethods = isExtensionAttribute("type", typeRow) ? listOwnRows(metadataTables, "method", typeRow) : []
		for (const methodRow of attributeMethods) {
			attributeConstructors.add(`method ${methodRow}`)
		}
	}
	return attributeConstructors
}

function listForwardedTypes({ countRows, readRow, readText }: MetadataTables): ForwardedType[] {
	const forwardedTypes = new Map<number, ForwardedType>()

	for (let rowNumber = 1; rowNumber <= countRows("exportedType"); rowNumber++) {
		const [typeFlags = 0, , nameOffset = 0, namespaceOffset = 0, implementationValue = 0] = readRow(
			"exportedType",
			rowNumber,
		)
		const implementationRow = toTargetRow("implementationTarget", implementationValue)
		const outerType =
			implementationRow.tableName === "exportedType" ? forwardedTypes.get(implementationRow.rowNumber) : undefined
		if (!outerType && !(typeFlags & FORWARDED_TYPE_FLAG && implementationRow.tableName === "assemblyReference")) {
			continue
		}

		// a nested type moves with the type around it
		forwardedTypes.set(rowNumber, {
			namespaceName: outerType?.namespaceName ?? readText(namespaceOffset),
			typeName: [outerType?.typeName ?? [], readText(nameOffset)].flat().join("."),
			assemblyName:
				outerType?.assemblyName ?? readText(readRow("assemblyReference", implementationRow.rowNumber)[6] ?? 0),
		})
	}
	return [...forwardedTypes.values()]
}
