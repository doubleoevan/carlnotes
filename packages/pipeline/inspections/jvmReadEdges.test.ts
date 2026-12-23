// the Java and Kotlin read edge tests. an incremental read follows the imports, the same-package references and the
// calls of Java and Kotlin files in the previous and the current map, and the read baseline stores only the calls
// through a Kotlin typealias. every map is built by hand in the shape that the source reader returns. a symbol is
// exported unless it is private, a same-package use is a reference with no import, and a call is recorded only if the
// reader found the declaration
import { expect, test } from "bun:test"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { toInspectableFiles } from "./inspectableFiles"
import { decideInspectionRead, type InspectionReadDecision } from "./inspectionReadDecision"
import { expandIncrementalReadPaths } from "./inspectionReadEvidence"
import { toReexportCallersByPath } from "./inspectionReadNeighbors"
import { toInspectionMap, toStoredInspectionMap } from "./inspectionRepositoryMap"
import {
	TEST_READ_FIELDS,
	TEST_READ_INPUT,
	toTestClassSymbols,
	toTestFileHash,
	toTestSourceReaderFile,
} from "./sourceReadTestFixtures"

// the Java files of the orders package and a base class of another package
const ORDER_SERVICE_PATH = "src/main/java/com/acme/orders/OrderService.java"
const ORDER_CONTROLLER_PATH = "src/main/java/com/acme/orders/OrderController.java"
const ORDER_POLICY_PATH = "src/main/java/com/acme/orders/OrderPolicy.java"
const ORDER_MAPPER_PATH = "src/main/java/com/acme/orders/OrderMapper.java"
const BASE_SERVICE_PATH = "src/main/java/com/acme/support/BaseService.java"
// the Kotlin files hold a job and a report of other packages, a set of typealiases and a call through one
const INVOICE_JOB_PATH = "src/main/kotlin/com/acme/billing/InvoiceJob.kt"
const REPORT_PATH = "src/main/kotlin/com/acme/reports/Report.kt"
const ALIASES_PATH = "src/main/kotlin/com/acme/api/Aliases.kt"
const API_PATH = "src/main/kotlin/com/acme/api/Api.kt"

// the same files with one file's text changed
function withChangedFile(sourceFiles: SourceReaderFile[], changedPath: string): SourceReaderFile[] {
	return sourceFiles.map((sourceFile) =>
		sourceFile.path === changedPath ? { ...sourceFile, hash: toTestFileHash(changedPath, 2) } : sourceFile,
	)
}

// a large unrelated file. the neighbors of a change fit in a tenth of the map's bytes beside it
const CATALOG_FILE = toTestSourceReaderFile("src/main/java/com/acme/catalog/Catalog.java", {
	symbols: toTestClassSymbols("Catalog", ["listProducts"]),
	bytes: 100_000,
})

// decide the next read of the current files against a complete read of the previous files as the baseline stores them
function decideNextRead(previousFiles: SourceReaderFile[], currentFiles: SourceReaderFile[]): InspectionReadDecision {
	const previousMap = toStoredInspectionMap(toInspectionMap([...previousFiles, CATALOG_FILE]))
	const currentMap = toInspectionMap([...currentFiles, CATALOG_FILE])
	return decideInspectionRead({
		...TEST_READ_INPUT,
		previous: { ...TEST_READ_FIELDS, map: previousMap },
		current: currentMap,
	})
}

// the paths that an incremental read of one changed file selects, in path order
function toPathsSelectedForChange(sourceFiles: SourceReaderFile[], changedPath: string): string[] {
	const readDecision = decideNextRead(sourceFiles, withChangedFile(sourceFiles, changedPath))
	expect(readDecision).toMatchObject({ mode: "incremental", reasons: [], removed: [] })
	return [...readDecision.paths].sort()
}

// the service class, a controller of its package that uses it with no import, and a Kotlin job that imports it
const ORDER_SERVICE_FILE = toTestSourceReaderFile(ORDER_SERVICE_PATH, {
	symbols: toTestClassSymbols("OrderService", ["listOrders"]),
})
const ORDER_CONTROLLER_FILE = toTestSourceReaderFile(ORDER_CONTROLLER_PATH, {
	symbols: toTestClassSymbols("OrderController", ["showOrders"]),
	references: [ORDER_SERVICE_PATH],
	calls: [{ name: "listOrders", path: ORDER_SERVICE_PATH, line: 6 }],
})
const INVOICE_JOB_FILE = toTestSourceReaderFile(INVOICE_JOB_PATH, {
	symbols: toTestClassSymbols("InvoiceJob", ["run"]),
	references: [ORDER_SERVICE_PATH],
	calls: [{ name: "listOrders", path: ORDER_SERVICE_PATH, line: 9 }],
})

test("a changed class brings in its same-package and importing callers", () => {
	// a mapper of the same package that uses none of the three files and that none of them uses
	const orderMapperFile = toTestSourceReaderFile(ORDER_MAPPER_PATH, {
		symbols: toTestClassSymbols("OrderMapper", ["toRow"]),
	})
	const sourceFiles = [ORDER_SERVICE_FILE, ORDER_CONTROLLER_FILE, INVOICE_JOB_FILE, orderMapperFile]

	expect(toPathsSelectedForChange(sourceFiles, ORDER_SERVICE_PATH)).toEqual(
		[ORDER_CONTROLLER_PATH, ORDER_SERVICE_PATH, INVOICE_JOB_PATH].sort(),
	)
})

test("a changed class with no access modifier brings in the caller of its caller", () => {
	// the policy class has no access modifier, the service of its package uses it, and the controller uses the service
	const toPolicyFiles = (isPolicyExported: boolean): SourceReaderFile[] => [
		toTestSourceReaderFile(ORDER_POLICY_PATH, {
			symbols: toTestClassSymbols("OrderPolicy", ["allows"], isPolicyExported),
		}),
		{ ...ORDER_SERVICE_FILE, references: [ORDER_POLICY_PATH] },
		ORDER_CONTROLLER_FILE,
	]

	// the reader exports the class, so the read follows the second edge to the controller
	expect(toPathsSelectedForChange(toPolicyFiles(true), ORDER_POLICY_PATH)).toEqual(
		[ORDER_CONTROLLER_PATH, ORDER_POLICY_PATH, ORDER_SERVICE_PATH].sort(),
	)
	// a map that counted the class as unexported would stop at the service
	expect(toPathsSelectedForChange(toPolicyFiles(false), ORDER_POLICY_PATH)).toEqual(
		[ORDER_POLICY_PATH, ORDER_SERVICE_PATH].sort(),
	)
})

test("a changed supertype brings in a file that calls a method that only the supertype declares", () => {
	// the service extends the base class, and the report calls logChange on a service. the reader names the supertype's
	// file in the call and adds a reference to that file
	const baseServiceFile = toTestSourceReaderFile(BASE_SERVICE_PATH, {
		symbols: toTestClassSymbols("BaseService", ["logChange"]),
	})
	const orderServiceFile = { ...ORDER_SERVICE_FILE, references: [BASE_SERVICE_PATH] }
	const logChangeCall = { name: "logChange", path: BASE_SERVICE_PATH, line: 9 }
	const reportFile = toTestSourceReaderFile(REPORT_PATH, {
		symbols: toTestClassSymbols("Report", ["print"]),
		references: [BASE_SERVICE_PATH, ORDER_SERVICE_PATH],
		calls: [logChangeCall],
	})
	expect(toPathsSelectedForChange([baseServiceFile, orderServiceFile, reportFile], BASE_SERVICE_PATH)).toEqual(
		[ORDER_SERVICE_PATH, BASE_SERVICE_PATH, REPORT_PATH].sort(),
	)

	// a report that calls logChange on a subclass of the service is three edges from the base class without that
	// reference
	const invoiceServicePath = "src/main/kotlin/com/acme/billing/InvoiceService.kt"
	const billingReportPath = "src/main/kotlin/com/acme/reports/BillingReport.kt"
	const invoiceServiceFile = toTestSourceReaderFile(invoiceServicePath, {
		symbols: toTestClassSymbols("InvoiceService", ["listInvoices"]),
		references: [ORDER_SERVICE_PATH],
	})
	const toBillingReportFile = (referencedPaths: string[]): SourceReaderFile =>
		toTestSourceReaderFile(billingReportPath, {
			symbols: toTestClassSymbols("BillingReport", ["print"]),
			references: referencedPaths,
		})
	const subclassFiles = [baseServiceFile, orderServiceFile, invoiceServiceFile]

	// the reference to the supertype's file selects the report, and a map without the reference would not
	const billingReportFile = { ...toBillingReportFile([invoiceServicePath, BASE_SERVICE_PATH]), calls: [logChangeCall] }
	expect(toPathsSelectedForChange([...subclassFiles, billingReportFile], BASE_SERVICE_PATH)).toContain(
		billingReportPath,
	)
	expect(
		toPathsSelectedForChange([...subclassFiles, toBillingReportFile([invoiceServicePath])], BASE_SERVICE_PATH),
	).not.toContain(billingReportPath)
})

// a file that declares a typealias of the service class, and a file that calls the class through the alias. the reader
// records the use under the class's name with the path of the alias's file
const ALIASES_FILE = toTestSourceReaderFile(ALIASES_PATH, {
	symbols: [{ name: "Orders", kind: "type", line: 3, endLine: 3, exported: true }],
	references: [ORDER_SERVICE_PATH],
})
const API_FILE = toTestSourceReaderFile(API_PATH, {
	symbols: toTestClassSymbols("Api", ["showOrders"]),
	references: [ALIASES_PATH],
	calls: [
		{ name: "OrderService", path: ALIASES_PATH, line: 8 },
		{ name: "OrderService", path: ALIASES_PATH, line: 15 },
	],
})

test("a changed class behind a typealias brings in the alias's file and the file that calls through the alias", () => {
	const sourceFiles = [ORDER_SERVICE_FILE, ALIASES_FILE, API_FILE]
	expect(toPathsSelectedForChange(sourceFiles, ORDER_SERVICE_PATH)).toEqual(
		[ALIASES_PATH, API_PATH, ORDER_SERVICE_PATH].sort(),
	)

	// the stored call makes the calling file a direct caller of the class's file
	const storedMap = toStoredInspectionMap(toInspectionMap(sourceFiles))
	expect(toReexportCallersByPath(storedMap)).toEqual(new Map([[ORDER_SERVICE_PATH, new Set([API_PATH])]]))
})

test("a caller through an import alias is selected if the declaring file changes or disappears", () => {
	// the report imports the service under another name. the reader follows the alias, so the reference and the call
	// name the class and its file
	const reportFile = toTestSourceReaderFile(REPORT_PATH, {
		symbols: toTestClassSymbols("Report", ["print"]),
		references: [ORDER_SERVICE_PATH],
		calls: [{ name: "OrderService", path: ORDER_SERVICE_PATH, line: 7 }],
	})
	expect(toPathsSelectedForChange([ORDER_SERVICE_FILE, reportFile], ORDER_SERVICE_PATH)).toEqual(
		[ORDER_SERVICE_PATH, REPORT_PATH].sort(),
	)

	// the declaring file disappears and the report's text stays as it was
	const readDecision = decideNextRead([ORDER_SERVICE_FILE, reportFile], [reportFile])
	expect(readDecision).toMatchObject({ mode: "incremental", paths: [REPORT_PATH], removed: [ORDER_SERVICE_PATH] })
})

test("a deleted or renamed class brings in the unchanged files that used it at the last read", () => {
	// at the last read the controller used the service by its package and the api called it through the typealias
	const previousFiles = [ORDER_SERVICE_FILE, ORDER_CONTROLLER_FILE, ALIASES_FILE, API_FILE]
	// the same three files with their text as it was, as the reader maps them once the class's name resolves to no file
	const unchangedFiles = [
		{ ...ORDER_CONTROLLER_FILE, references: [], calls: [] },
		{ ...ALIASES_FILE, references: [] },
		{ ...API_FILE, calls: [] },
	]
	const unchangedPaths = unchangedFiles.map((sourceFile) => sourceFile.path).sort()

	// the class is renamed in its file. the previous map's references and its stored call select the unchanged files
	const orderDeskSymbols = toTestClassSymbols("OrderDesk", ["listOrders"])
	const renamedClassFile = {
		...ORDER_SERVICE_FILE,
		hash: toTestFileHash(ORDER_SERVICE_PATH, 2),
		symbols: orderDeskSymbols,
	}
	const readAfterClassRename = decideNextRead(previousFiles, [renamedClassFile, ...unchangedFiles])
	expect(readAfterClassRename).toMatchObject({ mode: "incremental", removed: [] })
	expect([...readAfterClassRename.paths].sort()).toEqual([...unchangedPaths, ORDER_SERVICE_PATH].sort())

	// the file is deleted
	const readAfterDeletion = decideNextRead(previousFiles, unchangedFiles)
	expect(readAfterDeletion).toMatchObject({ mode: "incremental", removed: [ORDER_SERVICE_PATH] })
	expect([...readAfterDeletion.paths].sort()).toEqual(unchangedPaths)

	// the file is renamed with its class
	const orderDeskPath = "src/main/java/com/acme/orders/OrderDesk.java"
	const renamedFile = toTestSourceReaderFile(orderDeskPath, { symbols: orderDeskSymbols })
	const readAfterFileRename = decideNextRead(previousFiles, [renamedFile, ...unchangedFiles])
	expect(readAfterFileRename).toMatchObject({ mode: "incremental", removed: [ORDER_SERVICE_PATH] })
	expect([...readAfterFileRename.paths].sort()).toEqual([...unchangedPaths, orderDeskPath].sort())
})

test("a Performance read leaves out a test that calls a changed class, and a Quality read selects the test", async () => {
	// a test of the service in the Maven test source set
	const orderServiceTestPath = "src/test/java/com/acme/orders/OrderServiceTest.java"
	const orderServiceTestFile = toTestSourceReaderFile(orderServiceTestPath, {
		symbols: toTestClassSymbols("OrderServiceTest", ["listsOrders"]),
		references: [ORDER_SERVICE_PATH],
		calls: [{ name: "listOrders", path: ORDER_SERVICE_PATH, line: 11 }],
	})
	const sourceFiles = [ORDER_SERVICE_FILE, ORDER_CONTROLLER_FILE, orderServiceTestFile, CATALOG_FILE]
	const treeEntries = sourceFiles.map((sourceFile) => ({ path: sourceFile.path, size: sourceFile.bytes }))

	// the files that each kind selects from the tree, without the large file that the read decision adds itself
	const toSelectedSourceFiles = (inspectionKind: "performance" | "quality"): SourceReaderFile[] => {
		const { files: selectedFiles } = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind })
		const selectedPathSet = new Set(selectedFiles.map((selectedFile) => selectedFile.path))
		return sourceFiles.filter((sourceFile) => selectedPathSet.has(sourceFile.path) && sourceFile !== CATALOG_FILE)
	}

	// Performance selects no test, so its map has no entry that a widened read could add
	const performanceFiles = toSelectedSourceFiles("performance")
	expect(performanceFiles).toEqual([ORDER_SERVICE_FILE, ORDER_CONTROLLER_FILE])
	const changedPerformanceFiles = withChangedFile(performanceFiles, ORDER_SERVICE_PATH)
	const readDecision = decideNextRead(performanceFiles, changedPerformanceFiles)
	await expandIncrementalReadPaths({
		previous: toStoredInspectionMap(toInspectionMap([...performanceFiles, CATALOG_FILE])),
		decision: readDecision,
		inspectionKind: "performance",
		snapshotFiles: new Map(changedPerformanceFiles.map((sourceFile) => [sourceFile.path, "class Fixture {}\n"])),
		sourceRead: { map: toInspectionMap([...changedPerformanceFiles, CATALOG_FILE]), candidates: [] },
	})
	expect(readDecision.mode).toBe("incremental")
	expect([...readDecision.paths].sort()).toEqual([ORDER_CONTROLLER_PATH, ORDER_SERVICE_PATH].sort())

	// Quality keeps the test in its selection and reads it as a caller of the changed class
	const qualityFiles = toSelectedSourceFiles("quality")
	expect(qualityFiles).toContain(orderServiceTestFile)
	expect(toPathsSelectedForChange(qualityFiles, ORDER_SERVICE_PATH)).toContain(orderServiceTestPath)
})

// the calls that a read's evidence stores for a file of the map
function toStoredCalls(sourceFiles: SourceReaderFile[], filePath: string): unknown {
	const storedMap = toStoredInspectionMap(toInspectionMap(sourceFiles))
	return storedMap.files.find((mapFile) => mapFile.path === filePath)?.calls
}

test("the read baseline keeps the references of direct and same-package calls and stores neither call", () => {
	// the job calls a method of the class that it imports and a method of a class of its own package
	const invoicePolicyPath = "src/main/kotlin/com/acme/billing/InvoicePolicy.kt"
	const invoicePolicyFile = toTestSourceReaderFile(invoicePolicyPath, {
		symbols: toTestClassSymbols("InvoicePolicy", ["allows"]),
	})
	const invoiceJobFile = {
		...INVOICE_JOB_FILE,
		references: [invoicePolicyPath, ORDER_SERVICE_PATH],
		calls: [...INVOICE_JOB_FILE.calls, { name: "allows", path: invoicePolicyPath, line: 12 }],
	}

	// the stored file holds both references and no call
	const storedMap = toStoredInspectionMap(toInspectionMap([ORDER_SERVICE_FILE, invoicePolicyFile, invoiceJobFile]))
	const storedJobFile = storedMap.files.find((mapFile) => mapFile.path === INVOICE_JOB_PATH)
	expect(storedJobFile?.references).toEqual([invoicePolicyPath, ORDER_SERVICE_PATH])
	expect(storedJobFile?.calls).toEqual([])
	expect(toReexportCallersByPath(storedMap).size).toBe(0)
})

test("the read baseline stores a call through a typealias once, as a name and a path", () => {
	// the api calls the service twice through the alias
	expect(API_FILE.calls).toHaveLength(2)
	expect(toStoredCalls([ORDER_SERVICE_FILE, ALIASES_FILE, API_FILE], API_PATH)).toEqual([
		{ name: "OrderService", path: ALIASES_PATH },
	])
})

test("a getter that no selected file declares links its caller to no file that exports the name", () => {
	// two selected classes declare getId. the order entity gets its getter from Lombok and declares none
	const regionPath = "src/main/java/com/acme/regions/Region.java"
	const addressPath = "src/main/java/com/acme/regions/Address.java"
	const orderPath = "src/main/java/com/acme/orders/Order.java"
	const invoicePath = "src/main/kotlin/com/acme/billing/Invoice.kt"
	// the order reaches the region class through its address
	const regionFile = toTestSourceReaderFile(regionPath, { symbols: toTestClassSymbols("Region", ["getId"]) })
	const invoiceFile = toTestSourceReaderFile(invoicePath, { symbols: toTestClassSymbols("Invoice", ["getId"]) })
	const addressFile = toTestSourceReaderFile(addressPath, {
		symbols: toTestClassSymbols("Address"),
		references: [regionPath],
	})
	const orderFile = toTestSourceReaderFile(orderPath, {
		symbols: toTestClassSymbols("Order"),
		references: [addressPath],
	})
	const entityFiles = [regionFile, invoiceFile, addressFile, orderFile]

	// the controller calls getId() on an order. the reader found no declaration, so its entry holds the reference alone
	const controllerFile = { ...ORDER_CONTROLLER_FILE, references: [orderPath], calls: [] }
	const sourceFiles = [...entityFiles, controllerFile]
	expect(toStoredCalls(sourceFiles, ORDER_CONTROLLER_PATH)).toEqual([])
	expect(toReexportCallersByPath(toInspectionMap(sourceFiles)).size).toBe(0)

	// a change of the region class, three imports away, stops at the order entity
	expect(toPathsSelectedForChange(sourceFiles, regionPath)).toEqual([addressPath, orderPath, regionPath].sort())

	// a map that recorded the call under the entity's file would store it and read the controller as the region's caller
	const getIdCall = { name: "getId", path: orderPath, line: 9 }
	const filesWithRecordedCall = [...entityFiles, { ...controllerFile, calls: [getIdCall] }]
	expect(toStoredCalls(filesWithRecordedCall, ORDER_CONTROLLER_PATH)).toEqual([{ name: "getId", path: orderPath }])
	expect(toPathsSelectedForChange(filesWithRecordedCall, regionPath)).toContain(ORDER_CONTROLLER_PATH)
})
