import { expect, test } from "bun:test"
import { isReviewedArtifact, listPackageArtifacts } from "./javaPackageArtifacts"
import packageLibraries from "./javaPackageArtifacts.json"

test("each library names its public sources, and each package has one entry", () => {
	const javaPackages = packageLibraries.flatMap(({ packageOwners }) =>
		packageOwners.flatMap((packageOwner) => packageOwner.packages),
	)
	expect(new Set(javaPackages.map((packagePattern) => packagePattern.replace(/\.\*$/, ""))).size).toBe(
		javaPackages.length,
	)
	for (const { checkedAt, packageOwners } of packageLibraries) {
		expect(checkedAt.length > 0 && checkedAt.every((url) => URL.parse(url)?.protocol === "https:")).toBe(true)
		expect(
			packageOwners
				.flatMap(({ artifactNames }) => artifactNames)
				.every((artifactName) => /^[^:]+:[^:]+$/.test(artifactName)),
		).toBe(true)
	}
})

test("the longest package of the table names the artifacts of a class or a function", () => {
	expect(listPackageArtifacts("com.fasterxml.jackson.databind.ObjectMapper")).toEqual([
		"com.fasterxml.jackson.core:jackson-databind",
	])
	expect(listPackageArtifacts("org.springframework.web.reactive.function.client.WebClient")).toEqual([
		"org.springframework:spring-webflux",
	])
	expect(listPackageArtifacts("org.springframework.web.client.RestClient")).toEqual(["org.springframework:spring-web"])
	expect(listPackageArtifacts("org.apache.commons.io.FileUtils")).toEqual(["commons-io:commons-io"])

	// an umbrella artifact brings the client that its library documents
	expect(listPackageArtifacts("com.openai.client.okhttp.OpenAIOkHttpClient")).toContain("com.openai:openai-java")
	expect(listPackageArtifacts("com.anthropic.client.okhttp.AnthropicOkHttpClient")).toEqual([
		"com.anthropic:anthropic-java",
		"com.anthropic:anthropic-java-client-okhttp",
	])
})

test("a package that claims only itself holds its classes and functions and no package below it", () => {
	expect(listPackageArtifacts("org.springframework.boot.SpringApplication")).toEqual([
		"org.springframework.boot:spring-boot",
	])
	expect(listPackageArtifacts("org.springframework.boot.SpringApplication.Running")).toEqual([
		"org.springframework.boot:spring-boot",
	])
	expect(listPackageArtifacts("kotlinx.coroutines.launch")).toContain("org.jetbrains.kotlinx:kotlinx-coroutines-core")
	expect(listPackageArtifacts("kotlinx.coroutines.test.runTest")).toEqual([])
	expect(listPackageArtifacts("org.springframework.boot.unknown.Starter")).toEqual([])
})

test("a starter and a package outside the table have no entry", () => {
	expect(isReviewedArtifact("com.google.guava:guava")).toBe(true)
	expect(isReviewedArtifact("org.springframework.boot:spring-boot-starter-web")).toBe(false)
	expect(listPackageArtifacts("com.acme.kettle.Kettle")).toEqual([])
	expect(listPackageArtifacts("Kettle")).toEqual([])
})
