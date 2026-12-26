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

test.each([
	// a symbol of Ruby as the name, an entry of a list, and each sign that a value with no quotes can hold
	["config/sidekiq.yml", ":password: Tr0ub4dor", "Tr0ub4dor"],
	["config/database.yml", "  - password: Tr0ub4dor", "Tr0ub4dor"],
	["config/database.yml", "  password: Tr0ub#4dor # the reader's", "Tr0ub#4dor"],
	["config/database.yaml", "  password: Tr0(ub);4,dor", "Tr0(ub);4,dor"],
	// a variable with its value on the next line or in an object
	["render.yaml", "- key: DB_PASSWORD\n  value: Tr0ub4dor\n", "Tr0ub4dor"],
	["deploy/library.yml", '- name: "DB_PASSWORD"\n  value: "Tr0ub4dor"\n', "Tr0ub4dor"],
	["app.json", '{ "DB_PASSWORD": { "description": "the reader\'s", "value": "Tr0ub4dor" } }', "Tr0ub4dor"],
	["library.parameters.json", '{ "adminPassword": { "value": "Tr0ub4dor" } }', "Tr0ub4dor"],
])("finds the password in %s: %s", (filePath, settingText, expectedPassword) => {
	expect(findSecretValues(settingText, filePath)).toEqual([expectedPassword])
})

test.each([
	"  password: ENC(nrmZtkF7T0kjG)",
	`  password: \${DB_PASSWORD_2}`,
	`  password: \${{ secrets.DB_PASSWORD_2 }}`,
	'  password: "{{ vault_password_2 }}"',
	'  password: <%= ENV["DB_PASSWORD_2"] %>',
	"  password: !vault |2",
	`- name: DB_PASSWORD\n  value: \${DB_PASSWORD_2}\n`,
	"- name: DB_PASSWORD\n  valueFrom: library2\n",
	"- name: DB_PASSWORD\n  value: ENC(nrmZtkF7T0kjG)\n",
	'- name: DB_PASSWORD\n  value: "ENC(nrmZtkF7T0kjG)" # the main database\n',
])("leaves out a reference and an encrypted value: %s", (settingText) => {
	expect(findSecretValues(settingText, "config/library.yml")).toEqual([])
})

test("leaves out an encrypted value of a variable in a JSON file", () => {
	const variableText = '{ "adminPassword": { "value": "ENC(nrmZtkF7T0kjG)" } }'
	expect(findSecretValues(variableText, "library.parameters.json")).toEqual([])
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

test.each([
	["long.yml", "a.b-".repeat(50_000)],
	["long.yml", `password: ${"a".repeat(200_000)} x`],
	["long.yml", `password: abc123${" ".repeat(200_000)}x`],
	["long.yml", `password: ${"a(".repeat(100_000)}`],
	["long.yml", "name: a.b\n".repeat(20_000)],
	["long.yml", `name: password${" ".repeat(200_000)}x`],
	["long.yml", `name: password\nvalue: ${"a".repeat(200_000)} x`],
	["long.json", '"a":{'.repeat(40_000)],
	["long.json", `"password":{${" ".repeat(200_000)}x`],
	["long.json", `"password":{${'"a":"b",'.repeat(25_000)}`],
	["long.json", `"${"a.".repeat(100_000)}`],
])("reads the settings of a crafted file in linear time: %s", (filePath, craftedText) => {
	const startedAt = performance.now()
	findSecretValues(craftedText, filePath)
	expect(performance.now() - startedAt).toBeLessThan(500)
})
