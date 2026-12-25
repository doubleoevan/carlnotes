// check that the secret finder reads the settings that only one file type writes
import { expect, test } from "bun:test"
import { findSecretValues } from "./secretValues"

test.each([
	["config/application.properties", "server.ssl.key-store-password: Tr0ub4dor # the key store"],
	["config/application.yml", "    key-store-password: Tr0ub4dor"],
	["config/application.yaml", "spring.datasource.password: Tr0ub4dor"],
	["pom.xml", "<db.password>Tr0ub4dor</db.password>"],
	["config/persistence.xml", '<property name="jakarta.persistence.jdbc.password" value="Tr0ub4dor"/>'],
	["config/hibernate.cfg.xml", '<property name="hibernate.connection.password">Tr0ub4dor</property>'],
	["src/web.config", '<add key="Database:Password" value="Tr0ub4dor" />'],
	["src/web.config", '<add value="Tr0ub4dor" key="SmtpPassword" />'],
	["src/web.config", "<add key = 'SmtpPassword'\n\tvalue = 'Tr0ub4dor' />"],
	["src/App.config", '<setting name="ServicePassword" serializeAs="String">\n<value>Tr0ub4dor</value></setting>'],
	["NuGet.Config", '<add key="ClearTextPassword" value="Tr0ub4dor" />'],
	["src/Clinic.csproj", "<SigningPassword>Tr0ub4dor</SigningPassword>"],
	["Directory.Build.props", "<SigningPassword>Tr0ub4dor</SigningPassword>"],
	["build/Publish.targets", "<SigningPassword>Tr0ub4dor</SigningPassword>"],
])("finds the password that only a file of this type writes this way: %s %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual(["Tr0ub4dor"])
	expect(findSecretValues(settingText, "notes.txt")).toEqual([])
})

test("finds a password with brackets in an XML setting and leaves out a reference and an encrypted value", () => {
	const readValue = (settingValue: string): string[] =>
		findSecretValues(`<add key="SmtpPassword" value="${settingValue}" />`, "src/web.config")
	expect(readValue("Tr0ub(4)dor")).toEqual(["Tr0ub(4)dor"])
	expect(readValue("$(SmtpPassword2)")).toEqual([])
	expect(readValue("ENC(nrmZtkF7T0kjG)")).toEqual([])
	expect(readValue("%SMTP_PASSWORD_2%")).toEqual([])
})

test("finds a key of a PHP file as a whole if it holds the other quote mark", () => {
	const quotedKey = `k3J9xQ2mV7rT${'"'}1bN8wL5pZ0sD4f`
	expect(findSecretValues(`'key' => '${quotedKey}',`, "config/app.php")).toEqual([quotedKey])
	expect(findSecretValues(`'key' => env('APP_KEY', '${quotedKey}'),`, "config/app.php")).toEqual([quotedKey])
	expect(findSecretValues(`$settings["hash_salt"] = "${quotedKey.replace('"', "'")}";`, "settings.php")).toEqual([
		quotedKey.replace('"', "'"),
	])
})

test.each([
	["many attributes", `<add ${'key="a"'.repeat(28_000)}`],
	["many open elements", '<add key="'.repeat(20_000)],
	["many open values", `<add ${'value="abcdef'.repeat(15_000)}`],
	["one long name", `<add key="${"a.".repeat(100_000)}`],
	["one long value", `<add key="password" value="${"a".repeat(190_000)}`],
])("reads the attributes of a crafted element in linear time: %s", (_, craftedText) => {
	const startedAt = performance.now()
	findSecretValues(craftedText, "long.config")
	expect(performance.now() - startedAt).toBeLessThan(500)
})
