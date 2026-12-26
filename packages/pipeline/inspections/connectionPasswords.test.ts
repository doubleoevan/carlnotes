// check that the secret finder reads the passwords of connection strings
import { expect, test } from "bun:test"
import { findSecretValues } from "./secretValues"

test("finds a connection string's password that holds a quote", () => {
	// join each connection string at run time so no password-shaped literal is in the source
	const toConnectionText = (connectionPassword: string): string =>
		["postgres://admin", `${connectionPassword}@db.internal/app`].join(":")
	// the other quote and an escaped quote inside a literal, each before a letter, before a sign and before the @
	const quotedPasswords: [string, string][] = [
		[`const url = "${toConnectionText("Tr0ub4'dor")}"`, "Tr0ub4'dor"],
		[`const url = '${toConnectionText('Tr0ub4"$dor')}'`, 'Tr0ub4"$dor'],
		[`const url = "${toConnectionText("Tr0ub4dor'")}"`, "Tr0ub4dor'"],
		[`const url = "jdbc:${toConnectionText('Tr0ub4\\"dor')}"`, 'Tr0ub4\\"dor'],
		[`const url = "${toConnectionText('Tr0ub4dor\\"')}"`, 'Tr0ub4dor\\"'],
		// Rust raw strings, which end only at a quote with their hashes
		[`let url = r#"${toConnectionText('Tr0ub4"dor')}"#;`, 'Tr0ub4"dor'],
		[`let url = r##"${toConnectionText('Tr0ub4"#dor')}"##;`, 'Tr0ub4"#dor'],
		// an apostrophe earlier in the literal, and one on each side
		[`const note = "the app's url: ${toConnectionText("Tr0ub4'dor")}"`, "Tr0ub4'dor"],
		[`const note = "can't reach ${toConnectionText("Tr0ub4'dor")}'s tables"`, "Tr0ub4'dor"],
		// a line with no quote before the connection string
		[`DATABASE_URL=${toConnectionText("Tr0ub4'dor")}`, "Tr0ub4'dor"],
		[`DATABASE_URL=${toConnectionText('Tr0ub4dor"')}`, 'Tr0ub4dor"'],
	]
	quotedPasswords.push([
		// a password with an escaped quote in a JSON text that a string holds
		String.raw`const settings = "{\"url\":\"${toConnectionText(String.raw`Tr0ub4\\\"dor`)}\"}"`,
		String.raw`Tr0ub4\\\"dor`,
	])
	for (const [connectionLine, quotedPassword] of quotedPasswords) {
		expect(findSecretValues(connectionLine)).toEqual([quotedPassword])
	}
})

test("finds a connection string's password that ends in a brace and leaves a placeholder out", () => {
	// join each connection string at run time so no password-shaped literal is in the source
	const toConnectionText = (password: string): string =>
		["DATABASE_URL=postgres://orders", `${password}@db/orders`].join(":")
	expect(findSecretValues(toConnectionText("Tr0ub4dor}"))).toEqual(["Tr0ub4dor}"])
	expect(findSecretValues(toConnectionText("Tr0{4}dor"))).toEqual(["Tr0{4}dor"])

	// read the text of a C# string that takes its values between braces
	expect(findSecretValues('$"mssql://{user:uri}:{password:uri}@{host}"')).toEqual([])
	expect(findSecretValues(['$"mssql://{user:uri}', 'Tr0ub4dor@{host}"'].join(":"))).toEqual(["Tr0ub4dor"])
})

test("finds no password in the code that joins two quoted parts of a connection string", () => {
	// each password's place holds a closing quote, code and an opening quote. the last two lines are JSON inside a
	// string and inside a string of that string, where an escaped quote ends a url with a port
	const joinedLines = [
		"const url = 'postgres://admin:'+adminPassword+'@db.internal/app'",
		'url := "postgres://admin:"+adminPassword+"@db.internal/app"',
		'url = "jdbc:postgres://admin:"if(isLocal)else"replica@db.internal/app"',
		'const settings = "{\\"url\\":\\"postgres://db:5432\\",\\"owner\\":\\"admin@db.internal\\"}"',
		'const settings = "{\\\\"url\\\\":\\\\"postgres://db:5432\\\\",\\\\"owner\\\\":\\\\"admin@db.internal\\\\"}"',
	]
	expect(joinedLines.flatMap((joinedLine) => findSecretValues(joinedLine))).toEqual([])
})

test("finds a password in a connection string whose colons a properties file escapes", () => {
	// join the connection string at run time so no password-shaped literal is in the source
	const connectionStart = "spring.datasource.url=jdbc\\:postgresql\\://app\\"
	const connectionLine = [connectionStart, "Tr0ub4dor@db.internal/app"].join(":")
	expect(findSecretValues(connectionLine, "application.properties")).toEqual(["Tr0ub4dor"])
})
