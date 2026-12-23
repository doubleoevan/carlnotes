// the Structure and duplicate leads of Java and Kotlin files
import { expect, test } from "bun:test"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import {
	BILLING_FOLDER,
	findQualityLeads,
	ORDERS_FOLDER,
	type ReadFields,
	toDeclaredSymbol,
	toLeadText,
	toSourceText,
} from "./jvmQualityTestFixtures"
import { toQualityStaticChecksInput } from "./qualityStaticChecks"
import { toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"

test("a long Java method and a deeply nested Kotlin function are Structure leads", async () => {
	// a Java method of 91 lines and a Kotlin function with a statement at the fifth level of nesting
	const longMethodText = toSourceText({
		openingLines: ["package com.acme.orders;", "", "public class OrderService {", "    public void settleOrders() {"],
		closingLines: ["    }", "}"],
		lineCount: 95,
	})
	const nestedFunctionText = [
		"package com.acme.billing",
		"",
		"class Refund {",
		"    fun approve(amounts: List<Long>) {",
		"        for (amount in amounts) {",
		"            if (amount > 0) {",
		"                while (isOpen) {",
		"                    try {",
		// the fifth level
		"                        when (amount) {",
		"                            else -> send(amount)",
		"                        }",
		"                    } catch (error: Exception) {",
		"                    }",
		"                }",
		"            }",
		"        }",
		"    }",
		"}",
	].join("\n")
	const files = new Map([
		[`${ORDERS_FOLDER}/OrderService.java`, longMethodText],
		[`${BILLING_FOLDER}/Refund.kt`, nestedFunctionText],
	])

	// the candidates as the source reader's rule reports them, with the line and the kind of the syntax
	const qualityLeads = await findQualityLeads(
		files,
		{
			[`${ORDERS_FOLDER}/OrderService.java`]: { symbols: [toDeclaredSymbol("OrderService", "class", 3)] },
			[`${BILLING_FOLDER}/Refund.kt`]: { symbols: [toDeclaredSymbol("Refund", "class", 3)] },
		},
		{
			candidates: [
				{
					subject: "structure",
					path: `${ORDERS_FOLDER}/OrderService.java`,
					line: 4,
					checkName: "functionStructure",
					checkObservation: "MethodDeclaration",
				},
				{
					subject: "structure",
					path: `${BILLING_FOLDER}/Refund.kt`,
					line: 9,
					checkName: "functionStructure",
					checkObservation: "WhenExpression",
				},
			],
		},
	)
	expect(qualityLeads.map(toLeadText)).toEqual([
		`functionStructure ${BILLING_FOLDER}/Refund.kt:9 WhenExpression`,
		`functionStructure ${ORDERS_FOLDER}/OrderService.java:4 MethodDeclaration`,
	])
})

test("a Java or Kotlin file over 400 lines is a Structure lead, and its number of declarations is not", async () => {
	// a Kotlin file of 120 lines with a sealed interface and the five classes that implement it
	const sealedFamilyNames = ["PaymentResult", "Approved", "Declined", "Refunded", "Expired", "Disputed"]
	const sealedFamilyText = toSourceText({
		openingLines: [
			"package com.acme.billing",
			"",
			"sealed interface PaymentResult",
			"class Approved(val amount: Long) : PaymentResult",
			"class Declined(val reason: String) : PaymentResult",
			"class Refunded(val amount: Long) : PaymentResult",
			"class Expired(val at: Long) : PaymentResult",
			"class Disputed(val caseId: String) : PaymentResult",
		],
		lineCount: 120,
	})

	// a Java file with one public class and two classes with no access modifier, at a number of lines
	const toJavaText = (className: string, lineCount: number): string =>
		toSourceText({
			openingLines: ["package com.acme.orders;", "", `public class ${className} {`],
			closingLines: ["}", `class ${className}Row {}`, `class ${className}Cursor {}`],
			lineCount,
		})
	const toJavaSymbols = (className: string, lineCount: number): SourceReaderFile["symbols"] => [
		toDeclaredSymbol(className, "class", 3),
		toDeclaredSymbol(`${className}Row`, "class", lineCount - 1),
		toDeclaredSymbol(`${className}Cursor`, "class", lineCount),
	]
	const longKotlinText = toSourceText({
		openingLines: ["package com.acme.billing", "", "class InvoiceExport {"],
		closingLines: ["}"],
		lineCount: 401,
	})

	// a TypeScript file with three public declarations beside them
	const files = new Map([
		[`${BILLING_FOLDER}/PaymentResult.kt`, sealedFamilyText],
		[`${BILLING_FOLDER}/InvoiceExport.kt`, longKotlinText],
		[`${ORDERS_FOLDER}/OrderArchive.java`, toJavaText("OrderArchive", 401)],
		[`${ORDERS_FOLDER}/OrderHistory.java`, toJavaText("OrderHistory", 400)],
		["web/src/results.ts", "export class Approved {}\nexport class Declined {}\nexport class Refunded {}"],
	])
	const qualityLeads = await findQualityLeads(files, {
		[`${BILLING_FOLDER}/PaymentResult.kt`]: {
			symbols: sealedFamilyNames.map((symbolName, symbolIndex) =>
				toDeclaredSymbol(symbolName, symbolIndex ? "class" : "interface", 3 + symbolIndex),
			),
		},
		[`${BILLING_FOLDER}/InvoiceExport.kt`]: { symbols: [toDeclaredSymbol("InvoiceExport", "class", 3)] },
		[`${ORDERS_FOLDER}/OrderArchive.java`]: { symbols: toJavaSymbols("OrderArchive", 401) },
		[`${ORDERS_FOLDER}/OrderHistory.java`]: { symbols: toJavaSymbols("OrderHistory", 400) },
		"web/src/results.ts": {
			symbols: ["Approved", "Declined", "Refunded"].map((symbolName, symbolIndex) =>
				toDeclaredSymbol(symbolName, "class", 1 + symbolIndex),
			),
		},
	})

	// the two files past 400 lines and the TypeScript file. the sealed family and the Java file of 400 lines are no lead
	expect(qualityLeads.map(toLeadText)).toEqual([
		`fileStructure ${BILLING_FOLDER}/InvoiceExport.kt:1 401 lines, 1 public declarations`,
		`fileStructure ${ORDERS_FOLDER}/OrderArchive.java:1 401 lines, 3 public declarations`,
		"fileStructure web/src/results.ts:1 3 lines, 3 public declarations",
	])
})

test("the checks get the public declarations of a long Java file and no symbol of a short one", () => {
	const [shortPath, longPath] = [`${ORDERS_FOLDER}/Order.java`, `${ORDERS_FOLDER}/OrderArchive.java`]
	const files = new Map([
		[shortPath, "package com.acme.orders;\n"],
		[longPath, "package com.acme.orders;\n".repeat(401)],
	])
	const sourceRead = toTestSourceRead({
		files: [
			toTestSourceReaderFile(shortPath, { lines: 400, symbols: [toDeclaredSymbol("Order", "class", 3)] }),
			toTestSourceReaderFile(longPath, {
				lines: 401,
				symbols: [
					toDeclaredSymbol("OrderArchive", "class", 3),
					{ ...toDeclaredSymbol("Entry", "class", 5), container: "OrderArchive" },
					{ ...toDeclaredSymbol("close", "method", 9), container: "OrderArchive" },
				],
			}),
		],
	})
	const { map: repositoryMap } = toQualityStaticChecksInput(files, sourceRead).request.sourceRead
	expect(
		repositoryMap.files.map(({ path, symbols }) => [path, symbols.map(({ name: symbolName }) => symbolName)]),
	).toEqual([
		[shortPath, []],
		[longPath, ["OrderArchive"]],
	])
})

test("a Gradle build script gets no Structure or Cleanup lead", async () => {
	// a build script of 500 lines, a settings script, a script plugin, a Kotlin script that is no Gradle script and a
	// Kotlin file. a rule of the guide denies an import of the settings script
	const buildScriptText = toSourceText({
		openingLines: ["plugins {", '    kotlin("jvm") version "2.1.0"', "}", "", "dependencies {"],
		closingLines: ["}"],
		lineCount: 500,
	})
	const conventionsPath = "buildSrc/src/main/kotlin/acme.conventions.gradle.kts"
	const files = new Map([
		["AGENTS.md", ". must not import settings.gradle.kts"],
		["build.gradle.kts", buildScriptText],
		["settings.gradle.kts", 'rootProject.name = "shop"\ninclude(":app")'],
		[conventionsPath, "plugins {\n    kotlin\n}"],
		["scripts/seed.main.kts", "fun seedOrders() {\n    println(1)\n}\nseedOrders()"],
		["app/src/main/kotlin/com/acme/App.kt", "package com.acme\n\nclass App {\n    fun start() {}\n}"],
	])

	// the source reader returns no symbols, imports or candidates for a Gradle script. this read names three
	// declarations, imports that form a cycle and a long block for each script
	const scriptSymbols = ["Versions", "Libraries", "Plugins"].map((symbolName, symbolIndex) =>
		toDeclaredSymbol(symbolName, "class", 1 + symbolIndex),
	)
	const toCandidate = (path: string, line: number): NonNullable<ReadFields["candidates"]>[number] => ({
		subject: "structure",
		path,
		line,
		checkName: "functionStructure",
		checkObservation: "FunctionDeclaration",
	})
	const qualityLeads = await findQualityLeads(
		files,
		{
			"build.gradle.kts": { symbols: scriptSymbols, references: ["settings.gradle.kts"] },
			"settings.gradle.kts": { references: ["build.gradle.kts"] },
			[conventionsPath]: { symbols: scriptSymbols, references: ["settings.gradle.kts"] },
			"scripts/seed.main.kts": {},
			"app/src/main/kotlin/com/acme/App.kt": { symbols: [toDeclaredSymbol("App", "class", 3)] },
		},
		{
			candidates: [
				toCandidate("build.gradle.kts", 5),
				toCandidate(conventionsPath, 1),
				toCandidate("scripts/seed.main.kts", 1),
				toCandidate("app/src/main/kotlin/com/acme/App.kt", 4),
			],
		},
	)

	// the Kotlin file and the Kotlin script keep their leads. no Gradle script has a lead
	expect(qualityLeads.map(toLeadText)).toEqual([
		"functionStructure app/src/main/kotlin/com/acme/App.kt:4 FunctionDeclaration",
		"functionStructure scripts/seed.main.kts:1 FunctionDeclaration",
	])
})

test("Java and Kotlin files that use each other are no import cycle", async () => {
	// two Java files of one package, two Kotlin files of two packages and two TypeScript files. each pair imports
	// each other
	const customerPath = "billing/src/main/kotlin/com/acme/customers/Customer.kt"
	const files = new Map([
		[`${ORDERS_FOLDER}/Order.java`, "package com.acme.orders;\n\nclass Order {\n    OrderLine firstLine;\n}"],
		[`${ORDERS_FOLDER}/OrderLine.java`, "package com.acme.orders;\n\nclass OrderLine {\n    Order order;\n}"],
		[`${BILLING_FOLDER}/Invoice.kt`, "package com.acme.billing\n\nimport com.acme.customers.Customer\n"],
		[customerPath, "package com.acme.customers\n\nimport com.acme.billing.Invoice\n"],
		["web/src/cart.ts", 'import { checkout } from "./checkout"\nexport const cart = checkout'],
		["web/src/checkout.ts", 'import { cart } from "./cart"\nexport const checkout = cart'],
	])
	const qualityLeads = await findQualityLeads(files, {
		[`${ORDERS_FOLDER}/Order.java`]: {
			symbols: [toDeclaredSymbol("Order", "class", 3)],
			references: [`${ORDERS_FOLDER}/OrderLine.java`],
		},
		[`${ORDERS_FOLDER}/OrderLine.java`]: {
			symbols: [toDeclaredSymbol("OrderLine", "class", 3)],
			references: [`${ORDERS_FOLDER}/Order.java`],
		},
		[`${BILLING_FOLDER}/Invoice.kt`]: { references: [customerPath] },
		[customerPath]: { references: [`${BILLING_FOLDER}/Invoice.kt`] },
		// the TypeScript pair
		"web/src/cart.ts": { symbols: [toDeclaredSymbol("cart", "variable", 2)], references: ["web/src/checkout.ts"] },
		"web/src/checkout.ts": {
			symbols: [toDeclaredSymbol("checkout", "variable", 2)],
			references: ["web/src/cart.ts"],
		},
	})

	// the TypeScript pair alone is a possible cycle
	expect(qualityLeads.map(toLeadText)).toEqual([
		"possibleImportCycle web/src/checkout.ts:1 web/src/cart.ts → web/src/checkout.ts → web/src/cart.ts",
	])
})

test("a module boundary and a repeated block are leads for Java and Kotlin files", async () => {
	// a Java file of the billing module that uses a class of the orders module's internal package, against a rule of the
	// guide, and two Kotlin functions that repeat one block of 18 lines
	const invoiceServicePath = "billing/src/main/java/com/acme/billing/InvoiceService.java"
	const invoiceServiceText = [
		"package com.acme.billing;",
		"",
		"import com.acme.orders.internal.OrderRow;",
		"",
		"class InvoiceService {",
		"    OrderRow firstRow;",
		"}",
	].join("\n")
	const orderRatesPath = "orders/src/main/kotlin/com/acme/orders/OrderRates.kt"
	const repeatedBlock = Array.from({ length: 18 }, (_, rateIndex) => `    val rate${rateIndex} = ${rateIndex}`).join(
		"\n",
	)
	const toRatesText = (packageName: string, functionName: string): string =>
		`package ${packageName}\n\nfun ${functionName}(): Int {\n${repeatedBlock}\n    return rate0\n}`
	const files = new Map([
		["AGENTS.md", `billing must not import ${ORDERS_FOLDER}/internal`],
		[invoiceServicePath, invoiceServiceText],
		[`${ORDERS_FOLDER}/internal/OrderRow.java`, "package com.acme.orders.internal;\n\npublic class OrderRow {}"],
		[`${BILLING_FOLDER}/RefundRates.kt`, toRatesText("com.acme.billing", "toRefundRate")],
		[orderRatesPath, toRatesText("com.acme.orders", "toOrderRate")],
	])
	const qualityLeads = await findQualityLeads(files, {
		[invoiceServicePath]: {
			symbols: [toDeclaredSymbol("InvoiceService", "class", 5)],
			references: [`${ORDERS_FOLDER}/internal/OrderRow.java`],
		},
		[`${ORDERS_FOLDER}/internal/OrderRow.java`]: { symbols: [toDeclaredSymbol("OrderRow", "class", 3)] },
		[`${BILLING_FOLDER}/RefundRates.kt`]: { symbols: [toDeclaredSymbol("toRefundRate", "function", 3)] },
		[orderRatesPath]: { symbols: [toDeclaredSymbol("toOrderRate", "function", 3)] },
	})

	// the boundary lead names the rule and the imported file, and the duplicate lead names both copies
	expect(qualityLeads).toEqual([
		{
			subject: "structure",
			path: invoiceServicePath,
			line: 1,
			checkName: "moduleBoundary",
			checkObservation: "AGENTS.md:1",
			matchingFilePath: `${ORDERS_FOLDER}/internal/OrderRow.java`,
			matchingStartLine: 1,
		},
		expect.objectContaining({
			subject: "duplication",
			path: orderRatesPath,
			checkName: "matchingTokenSequence",
			matchingFilePath: `${BILLING_FOLDER}/RefundRates.kt`,
		}),
	])
})
