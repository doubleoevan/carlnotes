// Cleanup makes no reachability claim about Java and Kotlin files and changes none of its claims beside them
import { expect, test } from "bun:test"
import {
	BILLING_FOLDER,
	findQualityLeads,
	type MapFields,
	ORDERS_FOLDER,
	type QualityLead,
	type ReadFields,
	toDeclaredSymbol,
	toSourceText,
} from "./jvmQualityTestFixtures"
import { toLeadText } from "./sourceReadTestFixtures"

test("a Java class with no caller and a name that no importer uses are no Cleanup leads", async () => {
	// a bean that no selected file uses, a service that uses a repository, a second class of the repository's file
	// that no other file names, and a test that uses the service
	const serviceTestPath = "orders/src/test/java/com/acme/orders/OrderServiceTest.java"
	const repositoryText = toSourceText({
		openingLines: ["package com.acme.orders;", "", "public class OrderRepository {"],
		closingLines: ["}", "class LegacyOrderFinder {}"],
		lineCount: 401,
	})
	const files = new Map([
		[`${ORDERS_FOLDER}/OrderNotifier.java`, "package com.acme.orders;\n\n@Component\npublic class OrderNotifier {}"],
		[
			`${ORDERS_FOLDER}/OrderService.java`,
			"package com.acme.orders;\n\nclass OrderService {\n    OrderRepository rows;\n}",
		],
		[`${ORDERS_FOLDER}/OrderRepository.java`, repositoryText],
		[serviceTestPath, "package com.acme.orders;\n\nclass OrderServiceTest {\n    OrderService service;\n}"],
	])
	const qualityLeads = await findQualityLeads(files, {
		[`${ORDERS_FOLDER}/OrderNotifier.java`]: { symbols: [toDeclaredSymbol("OrderNotifier", "class", 4)] },
		[`${ORDERS_FOLDER}/OrderService.java`]: {
			symbols: [toDeclaredSymbol("OrderService", "class", 3)],
			references: [`${ORDERS_FOLDER}/OrderRepository.java`],
		},
		[`${ORDERS_FOLDER}/OrderRepository.java`]: {
			symbols: [toDeclaredSymbol("OrderRepository", "class", 3), toDeclaredSymbol("LegacyOrderFinder", "class", 401)],
		},
		[serviceTestPath]: {
			symbols: [toDeclaredSymbol("OrderServiceTest", "class", 3)],
			references: [`${ORDERS_FOLDER}/OrderService.java`],
		},
	})

	// the checks read the files. the long repository file is a Structure lead, and Cleanup reports none of them
	expect(qualityLeads.map(toLeadText)).toEqual([
		`fileStructure ${ORDERS_FOLDER}/OrderRepository.java:1 401 lines, 2 public declarations`,
	])
})

test("a Kotlin file beside TypeScript files changes none of the TypeScript reachability leads", async () => {
	// a Kotlin class that checks an argument with require, a Kotlin test below a test folder, a Kotlin script below a
	// scripts folder, and a TypeScript program with an unused file, an unused export and an unused dependency
	const refundText = "package com.acme.billing\n\nclass Refund(val amount: Long) {\n    init { require(amount > 0) }\n}"
	const refundTestPath = "billing/src/test/kotlin/com/acme/billing/RefundTest.kt"
	const files = new Map([
		["package.json", '{\n  "dependencies": {\n    "okio": "3.9.0"\n  }\n}'],
		[`${BILLING_FOLDER}/Refund.kt`, refundText],
		[refundTestPath, "package com.acme.billing\n\nclass RefundTest {\n    val refund = Refund(1)\n}"],
		["scripts/seed.main.kts", "println(1)"],
		["src/main.ts", 'import { toCents } from "./rates"\nconsole.log(toCents(1))'],
		[
			"src/rates.ts",
			"export const toCents = (euros: number) => euros * 100\nexport const toEuros = (cents: number) => cents / 100",
		],
		["src/legacy.ts", "export const legacyRate = 1"],
	])

	// the Kotlin file has an import that resolves to no selected file and has the name of the declared npm package
	const mapFieldsByPath: Record<string, MapFields> = {
		[`${BILLING_FOLDER}/Refund.kt`]: { symbols: [toDeclaredSymbol("Refund", "class", 3)], unresolved: ["okio"] },
		[refundTestPath]: {
			symbols: [toDeclaredSymbol("RefundTest", "class", 3)],
			references: [`${BILLING_FOLDER}/Refund.kt`],
		},
		"scripts/seed.main.kts": {},
		"src/main.ts": { references: ["src/rates.ts"] },
		"src/rates.ts": {
			symbols: [toDeclaredSymbol("toCents", "variable", 1), toDeclaredSymbol("toEuros", "variable", 2)],
		},
		"src/legacy.ts": { symbols: [toDeclaredSymbol("legacyRate", "variable", 1)] },
		"src/plugins.ts": { symbols: [toDeclaredSymbol("loadPlugin", "variable", 1)] },
	}
	const readFields: ReadFields = {
		packageManifests: [
			{
				manifestKind: "packageJson",
				path: "package.json",
				requires: [{ packageName: "okio", group: "dependencies", line: 3 }],
			},
		],
	}

	// the precondition is no dynamic loader and the Kotlin import is no use of the npm package
	const unusedDependencyLead: QualityLead = {
		subject: "cleanup",
		path: "package.json",
		line: 3,
		checkName: "declaredDependency",
		checkObservation: "okio",
	}
	const qualityLeads = await findQualityLeads(files, mapFieldsByPath, readFields)
	expect(qualityLeads.slice(0, 2).map(toLeadText)).toEqual([
		"noStaticCallers src/legacy.ts:1 No static path from a known entry. Verify dynamic consumers.",
		"unusedExport src/rates.ts:2 toEuros",
	])
	expect(qualityLeads.slice(2)).toEqual([unusedDependencyLead])

	// the Kotlin test and the Kotlin script are no entries. with no TypeScript entry no file is reported as unreachable
	files.delete("src/main.ts")
	expect(await findQualityLeads(files, mapFieldsByPath, readFields)).toEqual([unusedDependencyLead])

	// a TypeScript file that loads a module by a value still switches the reachability leads off
	files.set("src/main.ts", 'import { toCents } from "./rates"\nconsole.log(toCents(1))')
	files.set("src/plugins.ts", "export const loadPlugin = (pluginName: string) => require(pluginName)")
	expect(await findQualityLeads(files, mapFieldsByPath, readFields)).toEqual([
		{ ...unusedDependencyLead, hasDynamicLoader: true },
	])
})

test("an artifact that a Maven or Gradle build file declares is no unused dependency lead", async () => {
	// a pom.xml and a Gradle build file that each declare an artifact that no selected file uses, beside a package.json
	// with a dependency that no file imports
	const files = new Map([
		["pom.xml", "<project>\n  <dependencies/>\n</project>"],
		["billing/build.gradle.kts", 'dependencies {\n    implementation("com.squareup.okhttp3:okhttp:4.12.0")\n}'],
		["web/package.json", '{\n  "dependencies": {\n    "left-pad": "1.3.0"\n  }\n}'],
		[`${ORDERS_FOLDER}/OrderService.java`, "package com.acme.orders;\n\npublic class OrderService {}"],
		[`${BILLING_FOLDER}/Refund.kt`, "package com.acme.billing\n\nclass Refund"],
	])
	const qualityLeads = await findQualityLeads(
		files,
		{
			[`${ORDERS_FOLDER}/OrderService.java`]: { symbols: [toDeclaredSymbol("OrderService", "class", 3)] },
			[`${BILLING_FOLDER}/Refund.kt`]: { symbols: [toDeclaredSymbol("Refund", "class", 3)] },
		},
		{
			packageManifests: [
				{
					manifestKind: "mavenPom",
					path: "pom.xml",
					groupId: "com.acme",
					artifactId: "shop",
					version: "1.0.0",
					modules: [],
					properties: [],
					dependencies: [{ groupId: "org.apache.commons", artifactId: "commons-lang3", version: "3.14.0", line: 2 }],
					managedDependencies: [],
				},
				{
					manifestKind: "gradleBuild",
					path: "billing/build.gradle.kts",
					dependencies: [
						{
							configuration: "implementation",
							line: 2,
							coordinate: { groupId: "com.squareup.okhttp3", artifactId: "okhttp", version: "4.12.0" },
						},
					],
					unreadableDependencies: [],
					managedDependencies: [],
					plugins: [],
					constants: [],
					bomImports: [],
					bomProperties: [],
				},
				{
					manifestKind: "packageJson",
					path: "web/package.json",
					requires: [{ packageName: "left-pad", group: "dependencies", line: 3 }],
				},
			],
		},
	)

	// the npm dependency alone is a lead
	expect(qualityLeads.map(toLeadText)).toEqual(["declaredDependency web/package.json:3 left-pad"])
})
