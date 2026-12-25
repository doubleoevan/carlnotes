// open the metadata tables of a .NET assembly, as ECMA-335 describes them. no code of the assembly runs

// the metadata tables in the order of their numbers, with the columns of each one. a number is a size in bytes, a name
// in capital letters is a heap, and any other name is a table or a group of tables that the column points into. the
// tables after the last one hold nothing that this file reads
const TABLE_COLUMNS = {
	module: "2 STRINGS GUIDS GUIDS GUIDS",
	typeReference: "resolutionScope STRINGS STRINGS",
	type: "4 STRINGS STRINGS typeOrReference field method",
	fieldPointer: "field",
	field: "2 STRINGS BLOBS",
	methodPointer: "method",
	method: "4 2 2 STRINGS BLOBS parameter",
	parameterPointer: "parameter",
	parameter: "2 2 STRINGS",
	implementedInterface: "type typeOrReference",
	memberReference: "memberParent STRINGS BLOBS",
	constant: "2 constantOwner BLOBS",
	attribute: "attributeOwner attributeConstructor BLOBS",
	fieldMarshal: "marshalOwner BLOBS",
	securityDeclaration: "2 securityOwner BLOBS",
	classLayout: "2 4 type",
	fieldLayout: "4 field",
	signature: "BLOBS",
	eventMap: "type event",
	eventPointer: "event",
	event: "2 STRINGS typeOrReference",
	propertyMap: "type property",
	propertyPointer: "property",
	property: "2 STRINGS BLOBS",
	methodSemantics: "2 method semanticsOwner",
	methodImplementation: "type methodOrReference methodOrReference",
	moduleReference: "STRINGS",
	typeSpecification: "BLOBS",
	nativeMethod: "2 nativeMember STRINGS moduleReference",
	fieldAddress: "4 field",
	editLog: "4 4",
	editMap: "4",
	assembly: "4 2 2 2 2 4 BLOBS STRINGS STRINGS",
	assemblyProcessor: "4",
	assemblySystem: "4 4 4",
	assemblyReference: "2 2 2 2 4 BLOBS STRINGS STRINGS BLOBS",
	assemblyReferenceProcessor: "4 assemblyReference",
	assemblyReferenceSystem: "4 4 4 assemblyReference",
	file: "4 STRINGS BLOBS",
	exportedType: "4 4 STRINGS STRINGS implementationTarget",
	resource: "4 4 STRINGS implementationTarget",
	nestedType: "type type",
	genericParameter: "2 2 typeOrMethod STRINGS",
	methodInstance: "methodOrReference BLOBS",
	parameterConstraint: "genericParameter typeOrReference",
} as const

/** Names a metadata table. */
export type TableName = keyof typeof TABLE_COLUMNS
const TABLE_NAMES = Object.keys(TABLE_COLUMNS) as TableName[]

// the tables that one column can point into. the low bits of the column's value name the table by its index here
const TABLE_GROUPS: Record<string, (TableName | undefined)[]> = {
	typeOrReference: ["type", "typeReference", "typeSpecification"],
	constantOwner: ["field", "parameter", "property"],
	attributeOwner: [
		...(["method", "field", "typeReference", "type", "parameter", "implementedInterface", "memberReference"] as const),
		...(["module", "securityDeclaration", "property", "event", "signature", "moduleReference"] as const),
		...(["typeSpecification", "assembly", "assemblyReference", "file", "exportedType", "resource"] as const),
		...(["genericParameter", "parameterConstraint", "methodInstance"] as const),
	],
	marshalOwner: ["field", "parameter"],
	securityOwner: ["type", "method", "assembly"],
	memberParent: ["type", "typeReference", "moduleReference", "method", "typeSpecification"],
	semanticsOwner: ["event", "property"],
	methodOrReference: ["method", "memberReference"],
	nativeMember: ["field", "method"],
	implementationTarget: ["file", "assemblyReference", "exportedType"],
	attributeConstructor: [undefined, undefined, "method", "memberReference", undefined],
	resolutionScope: ["module", "moduleReference", "assemblyReference", "typeReference"],
	typeOrMethod: ["type", "method"],
}

// the bit of the heap sizes that makes the offsets of a heap four bytes long
const HEAP_SIZE_BITS: Record<string, number> = { STRINGS: 1, GUIDS: 2, BLOBS: 4 }

/** The tables of an assembly with the texts and the signatures that they point to. */
export type MetadataTables = {
	countRows: (tableName: TableName) => number
	// a row's columns as numbers. the first row has the number 1
	readRow: (tableName: TableName, rowNumber: number) => number[]
	readText: (textOffset: number) => string
	readBlob: (blobOffset: number) => Buffer
}

/**
 * Opens the metadata of an assembly. Returns undefined for a native library.
 */
export function openMetadata(assemblyBytes: Uint8Array): MetadataTables | undefined {
	const assemblyBuffer = Buffer.from(assemblyBytes.buffer, assemblyBytes.byteOffset, assemblyBytes.byteLength)
	const metadataStart = findMetadataStart(assemblyBuffer)
	return metadataStart === undefined ? undefined : openMetadataTables(assemblyBuffer, metadataStart)
}

/**
 * Reads a number that takes one, two or four bytes, as its first bits say, with the offset after it.
 */
export function readPackedNumber(
	packedBytes: Buffer,
	startPosition: number,
): { packedNumber: number; endPosition: number } {
	const firstByte = packedBytes.readUInt8(startPosition)
	if (firstByte < 0x80) {
		return { packedNumber: firstByte, endPosition: startPosition + 1 }
	}

	// the first two bits of a longer number say whether it takes two or four bytes
	return firstByte < 0xc0
		? { packedNumber: packedBytes.readUInt16BE(startPosition) & 0x3fff, endPosition: startPosition + 2 }
		: { packedNumber: packedBytes.readUInt32BE(startPosition) & 0x1fffffff, endPosition: startPosition + 4 }
}

/**
 * Splits a column that can point into several tables into the table and the row.
 */
export function toTargetRow(
	columnName: string,
	columnValue: number,
): { tableName: TableName | undefined; rowNumber: number } {
	const groupBits = countGroupBits(columnName)
	const tableIndex = columnValue & (2 ** groupBits - 1)
	return { tableName: TABLE_GROUPS[columnName]?.[tableIndex], rowNumber: columnValue >>> groupBits }
}

// find where the metadata of an assembly starts
function findMetadataStart(assemblyBuffer: Buffer): number | undefined {
	const headerStart = assemblyBuffer.readUInt32LE(0x3c)
	if (assemblyBuffer.toString("latin1", headerStart, headerStart + 4) !== "PE\0\0") {
		return undefined
	}

	// the header lists the sections of the file after its optional part, which is longer in a 64-bit file
	const optionalStart = headerStart + 24
	const sectionsStart = optionalStart + assemblyBuffer.readUInt16LE(headerStart + 20)
	const is64Bit = assemblyBuffer.readUInt16LE(optionalStart) === 0x20b
	const runtimeAddress = assemblyBuffer.readUInt32LE(optionalStart + (is64Bit ? 224 : 208))
	if (!runtimeAddress) {
		return undefined
	}

	// turn an address of the loaded program into an offset of the file
	const sectionStarts = Array.from(
		{ length: assemblyBuffer.readUInt16LE(headerStart + 6) },
		(_, sectionIndex) => sectionsStart + sectionIndex * 40,
	)
	const toFileOffset = (loadedAddress: number): number => {
		// the sections stand in the order of their addresses, so the last one that starts before the address holds it
		const sectionStart =
			sectionStarts.findLast(
				(possibleSectionStart) => assemblyBuffer.readUInt32LE(possibleSectionStart + 12) <= loadedAddress,
			) ?? sectionsStart

		// the section says where it starts in the loaded program and where in the file
		return (
			loadedAddress - assemblyBuffer.readUInt32LE(sectionStart + 12) + assemblyBuffer.readUInt32LE(sectionStart + 20)
		)
	}
	return toFileOffset(assemblyBuffer.readUInt32LE(toFileOffset(runtimeAddress) + 8))
}

// list where each stream of the metadata starts
function listStreamStarts(assemblyBuffer: Buffer, metadataStart: number): Map<string, number> {
	const streamStarts = new Map<string, number>()
	const headersStart = metadataStart + 16 + assemblyBuffer.readUInt32LE(metadataStart + 12)
	let headerPosition = headersStart + 4
	for (let remainingStreams = assemblyBuffer.readUInt16LE(headersStart + 2); remainingStreams > 0; remainingStreams--) {
		const streamNameEnd = assemblyBuffer.indexOf(0, headerPosition + 8)
		streamStarts.set(
			assemblyBuffer.toString("latin1", headerPosition + 8, streamNameEnd),
			metadataStart + assemblyBuffer.readUInt32LE(headerPosition),
		)

		// a name fills up to a multiple of four bytes
		headerPosition += 8 + (Math.floor((streamNameEnd - headerPosition - 8) / 4) + 1) * 4
	}
	return streamStarts
}

function openMetadataTables(assemblyBuffer: Buffer, metadataStart: number): MetadataTables {
	const streamStarts = listStreamStarts(assemblyBuffer, metadataStart)
	const tablesStart = streamStarts.get("#~") ?? streamStarts.get("#-") ?? 0
	const stringsStart = streamStarts.get("#Strings") ?? 0
	const blobsStart = streamStarts.get("#Blob") ?? 0
	const heapSizes = assemblyBuffer.readUInt8(tablesStart + 6)

	// a bit for each table says whether the file has it. the row counts of those stand one after another
	const presentTables = assemblyBuffer.readBigUInt64LE(tablesStart + 8)
	let tablePosition = tablesStart + 24
	const rowCounts = new Map<string, number>()

	// read the row count of each table that the file has
	for (let tableNumber = 0; tableNumber < 64; tableNumber++) {
		if ((presentTables >> BigInt(tableNumber)) & 1n) {
			rowCounts.set(TABLE_NAMES[tableNumber] ?? "", assemblyBuffer.readUInt32LE(tablePosition))
			tablePosition += 4
		}
	}

	// the tables follow in the order of their numbers
	const tableLayouts = new Map<TableName, { tableStart: number; columnSizes: number[]; rowSize: number }>()
	for (const tableName of TABLE_NAMES) {
		const columnSizes = TABLE_COLUMNS[tableName]
			.split(" ")
			.map((columnName) => toColumnSize(columnName, heapSizes, rowCounts))
		const rowSize = columnSizes.reduce((totalSize, columnSize) => totalSize + columnSize, 0)

		// the next table starts after the last row of this one
		tableLayouts.set(tableName, { tableStart: tablePosition, columnSizes, rowSize })
		tablePosition += rowSize * (rowCounts.get(tableName) ?? 0)
	}
	return {
		countRows: (tableName) => rowCounts.get(tableName) ?? 0,
		readRow: (tableName, rowNumber) => {
			const { tableStart, columnSizes, rowSize } = tableLayouts.get(tableName) ?? {
				tableStart: 0,
				columnSizes: [],
				rowSize: 0,
			}

			// the columns of a row stand one after another
			let columnStart = tableStart + rowSize * (rowNumber - 1)
			return columnSizes.map((columnSize) => {
				columnStart += columnSize
				return assemblyBuffer.readUIntLE(columnStart - columnSize, columnSize)
			})
		},
		readText: (textOffset) => {
			const textStart = stringsStart + textOffset
			return assemblyBuffer.toString("utf8", textStart, assemblyBuffer.indexOf(0, textStart))
		},
		readBlob: (blobOffset) => {
			const { packedNumber: blobLength, endPosition: blobStart } = readPackedNumber(
				assemblyBuffer,
				blobsStart + blobOffset,
			)
			return assemblyBuffer.subarray(blobStart, blobStart + blobLength)
		},
	}
}

// an offset in a heap or a row number of a table takes two bytes until the heap or the table is too long for them
function toColumnSize(columnName: string, heapSizes: number, rowCounts: Map<string, number>): number {
	if (/^\d$/.test(columnName)) {
		return Number(columnName)
	}
	const heapSizeBit = HEAP_SIZE_BITS[columnName]
	if (heapSizeBit) {
		return heapSizes & heapSizeBit ? 4 : 2
	}

	// a column for several tables gives some of its bits to the table's index
	const targetTables = TABLE_GROUPS[columnName] ?? [columnName]
	const longestTable = Math.max(...targetTables.map((tableName) => rowCounts.get(tableName ?? "") ?? 0))
	return longestTable < 2 ** (16 - countGroupBits(columnName)) ? 2 : 4
}

function countGroupBits(columnName: string): number {
	return Math.ceil(Math.log2(TABLE_GROUPS[columnName]?.length ?? 1))
}
