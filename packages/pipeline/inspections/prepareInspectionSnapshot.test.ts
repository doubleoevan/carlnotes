// the tests for the secrets that a stored Performance snapshot masks in each kind of settings file
import { expect, test } from "bun:test"
import { redactPerformanceConfigSecrets } from "./prepareInspectionSnapshot"

test("masks a password that counts only in a properties file", () => {
	const propertiesFiles = new Map([
		["application.properties", "server.port=8080\nspring.datasource.password=Tr0ub4dor"],
	])
	redactPerformanceConfigSecrets(propertiesFiles)
	expect(propertiesFiles.get("application.properties")).toBe("server.port=8080\nspring.datasource.password=••••")
})

test("masks the password of a connection string in each settings file of .NET", () => {
	const connectionString = "Server=db;User Id=clinic;Password=Tr0ub4dor;Encrypt=true"
	const dotnetFiles = new Map([
		["src/Web/Web.config", `<add name="Clinic" connectionString="${connectionString}" />`],
		["Directory.Build.props", `<SeedDatabase>${connectionString}</SeedDatabase>`],
		["src/Seed/Seed.csproj", `<SeedDatabase>${connectionString}</SeedDatabase>`],
	])
	redactPerformanceConfigSecrets(dotnetFiles)
	for (const [settingsPath, settingsText] of dotnetFiles) {
		expect(settingsText, settingsPath).toContain("Password=••••;Encrypt=true")
	}
})
