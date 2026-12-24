// check that the secret finder reads a password from each language's calls, pairs and defaults, and from the settings
// that only one file type writes
import { expect, test } from "bun:test"
import { findSecretValues } from "./secretValues"

test.each([
	// a call named after the password, with each kind of quotes and the wrappers of Rust and Java
	["app.py", 'user.set_password("Tr0ub4dor")'],
	["app.py", 'keyring.set_password("orders", "admin", "Tr0ub4dor")'],
	["app.go", "redis.WithPassword(`Tr0ub4dor`)"],
	["app.rs", 'PgConnectOptions::new().password("Tr0ub4dor")'],
	["app.rs", 'config.set_password(String::from("Tr0ub4dor"))'],
	["app.rs", 'config.password("Tr0ub4dor".to_string())'],
	["app.ts", 'account.setPassword("Tr0ub4dor")'],
	["app.vue", "account.setPassword('Tr0ub4dor')"],
	["app.rb", 'user.set_password("Tr0ub4dor")'],
	["app.php", "$user->setPassword('Tr0ub4dor');"],
	["app.cs", 'builder.WithPassword("Tr0ub4dor")'],
	["app.swift", 'client.setPassword("Tr0ub4dor")'],
	["app.m", '[client setPassword:@"Tr0ub4dor"]'],
	["OrdersConfig.java", 'dataSource.setPassword("Tr0ub4dor".toCharArray());'],
	["OrdersConfig.kt", 'ClientOptions.builder().password("Tr0ub4dor").build()'],
	// a call that takes a user and then the password, or an address, a user and then the password
	["app.py", "requests.get(url, auth=HTTPBasicAuth('orders', 'Tr0ub4dor'))"],
	["app.go", 'url.UserPassword("orders", "Tr0ub4dor")'],
	["app.rs", 'client.get(url).basic_auth("orders", Some("Tr0ub4dor"))'],
	["app.cs", 'new NetworkCredential("orders", "Tr0ub4dor")'],
	["app.php", "new PDO($databaseUrl, 'orders', 'Tr0ub4dor')"],
	["app.php", 'mysqli_connect("localhost", "orders", "Tr0ub4dor", "orders")'],
	["Orders.java", 'DriverManager.getConnection(databaseUrl, "orders", "Tr0ub4dor")'],
	["Orders.java", 'new UsernamePasswordCredentials("orders", "Tr0ub4dor".toCharArray())'],
	// a name and its value as the two arguments of a call
	["app.py", 'os.getenv("DB_PASSWORD", "Tr0ub4dor")'],
	["app.py", 'config("DB_PASSWORD", default="Tr0ub4dor")'],
	["app.go", 'viper.SetDefault("database.password", "Tr0ub4dor")'],
	["app.rs", 'env::set_var("DB_PASSWORD", "Tr0ub4dor")'],
	["app.rb", 'ENV.fetch("DB_PASSWORD", "Tr0ub4dor")'],
	["app.php", "define('DB_PASSWORD', 'Tr0ub4dor');"],
	["app.cs", 'config.GetValue("Database:Password", "Tr0ub4dor")'],
	["Orders.java", 'properties.setProperty("hibernate.connection.password", "Tr0ub4dor");'],
	// a fallback after the call that reads the setting
	["app.ts", 'Deno.env.get("DB_PASSWORD") ?? "Tr0ub4dor"'],
	["app.py", 'os.environ.get("DB_PASSWORD") or "Tr0ub4dor"'],
	["app.rb", 'ENV.fetch("DB_PASSWORD") { "Tr0ub4dor" }'],
	["Orders.kt", 'System.getenv("DB_PASSWORD") ?: "Tr0ub4dor"'],
	// an arrow, a word or a space between the name and the value
	["app.rb", ':password => "Tr0ub4dor"'],
	["app.php", "'password' => 'Tr0ub4dor',"],
	["Orders.scala", 'Map("password" -> "Tr0ub4dor")'],
	["Orders.kt", 'mapOf("password" to "Tr0ub4dor")'],
	["build.gradle", "credentials { password 'Tr0ub4dor' }"],
	["schema.sql", "CREATE USER orders WITH PASSWORD 'Tr0ub4dor';"],
	// a pair inside a connection string, and a pair of a settings file
	["app.go", 'sql.Open("postgres", "host=db user=orders password=Tr0ub4dor dbname=orders")'],
	["app.cs", 'new SqlConnection("Server=db;User Id=orders;Password=Tr0ub4dor;")'],
	["appsettings.json", '"Default": "Server=db;User Id=orders;Pwd=Tr0ub4dor"'],
	["Orders.java", 'DriverManager.getConnection("jdbc:mysql://db/orders?user=orders&password=Tr0ub4dor")'],
	["application.properties", "spring.datasource.url=jdbc:mysql://db/orders?user=orders&password=Tr0ub4dor"],
	["compose.yml", "      - POSTGRES_PASSWORD=Tr0ub4dor"],
	["application.properties", "spring.datasource.password=Tr0ub4dor"],
	// the default of a placeholder
	["Orders.java", `@Value("\${db.password:Tr0ub4dor}")`],
	["application.yml", `    password: \${DB_PASSWORD:Tr0ub4dor}`],
	["application.yml", `db.password: \${DB_PASSWORD:-Tr0ub4dor}`],
	["compose.yml", `      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:-Tr0ub4dor}`],
])("finds the password in %s: %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual(["Tr0ub4dor"])
})

test("finds a key in a header's call and leaves a short text under the same name out", () => {
	expect(findSecretValues('headers.set("x-api-key", "a8Fq2LpX9vRtZ3mWkQ7c")', "app.ts")).toEqual([
		"a8Fq2LpX9vRtZ3mWkQ7c",
	])
	expect(findSecretValues('headers.set("x-api-key", "orders-v2")', "app.ts")).toEqual([])
})

test("finds a passphrase, which can be plain words", () => {
	expect(findSecretValues('createServer({ key, passphrase: "kettle steam" })', "app.ts")).toEqual(["kettle steam"])
})

test.each([
	["config/application.properties", "server.ssl.key-store-password: Tr0ub4dor # the key store"],
	["config/application.yml", "    key-store-password: Tr0ub4dor"],
	["config/application.yaml", "spring.datasource.password: Tr0ub4dor"],
	["pom.xml", "<db.password>Tr0ub4dor</db.password>"],
	["config/persistence.xml", '<property name="jakarta.persistence.jdbc.password" value="Tr0ub4dor"/>'],
	["config/hibernate.cfg.xml", '<property name="hibernate.connection.password">Tr0ub4dor</property>'],
])("finds the password that only a file of this type writes this way: %s %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual(["Tr0ub4dor"])
	expect(findSecretValues(settingText, "notes.txt")).toEqual([])
})

test.each([
	// a list of field names, a choice of rules, and calls that take another text
	["forms.py", 'fields = ("username", "password1", "password2")'],
	["forms.py", 'fields = ("password1", "password2")'],
	["users.ts", 'pick(user, "password", "address1")'],
	["login.ts", 't("password", "Enter your password")'],
	["LoginRequest.php", "'password' => 'required|string|min:8|confirmed',"],
	["Orders.java", 'orders.containsKey("OrderStatus2024Shipped")'],
	["Users.kt", 'users.resetPassword("user-1234")'],
	["errors.ts", 'parser.token("expected token 42 before the end")'],
	// a variable of source code, a bound parameter, a database function and a variable of a shell
	["login.py", "connect(\n    password=secret123\n)"],
	["login.py", "connect(password=password1)"],
	["build.gradle.kts", "password = nexusPassword"],
	["build.gradle", "password = nexusPassword"],
	["users.rb", '"UPDATE users SET password=:password1 WHERE id=:id"'],
	["users.ts", '"SELECT id FROM users WHERE password=md5(token1)"'],
	["deploy.sh", 'psql "host=db password=$DB_PASSWORD_2"'],
	// a translation, a reference, an encrypted value and a cache key
	["messages_de.properties", "login.password=Passwort"],
	["messages_es.properties", "login.password=Contrase\\u00f1a"],
	["application.properties", `spring.datasource.password=\${DB_PASSWORD_2}`],
	["application.properties", "spring.datasource.password=ENC(nrmZtkF7T0kjG)"],
	["compose.yml", `POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?set version 2}`],
	["pom.xml", `<db.password>\${env.DB_PASSWORD_2}</db.password>`],
	["application.yml", "cache-key: node-modules-v12-linux-x64"],
])("leaves the text in %s out: %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual([])
})

test.each([
	["long.properties", "a-b.".repeat(50_000)],
	["long.properties", `password=abc123${" ".repeat(200_000)}x`],
	["long.xml", "<a.".repeat(70_000)],
	["long.xml", `<password>${" ".repeat(200_000)}<`],
	["long.gradle", `password${" ".repeat(200_000)}x`],
	["Long.java", "setPassword".repeat(20_000)],
	["Long.java", 'password("'.repeat(20_000)],
	["Long.java", `password(${" ".repeat(200_000)}x`],
	["Long.java", 'getConnection("a", '.repeat(12_000)],
	["long.py", '("password", "'.repeat(15_000)],
	["long.ts", `"${"password=a1b2c3&".repeat(12_000)}"`],
	["long.ts", `"${"password=a1b2c3".repeat(13_000)}`],
	["long.yml", `\${a.b-c:`.repeat(25_000)],
	["long.rb", "password => ".repeat(17_000)],
	["long.php", `'key' =>${" ".repeat(200_000)}x`],
	["long.php", `$salts['salt'${" ".repeat(100_000)}]${" ".repeat(100_000)}x`],
	["long.php", `'key' => env('APP_KEY'${" ".repeat(200_000)}x`],
	["long.php", `'${"api_".repeat(50_000)}`],
	["wp-config.php", `define('AUTH_KEY',${" ".repeat(200_000)}x`],
	["long.php", "password='$abcde';".repeat(11_000)],
	["long.php", "'mysql://a:$abc@b' ".repeat(11_000)],
])("reads a long run of characters in linear time: %s", (filePath, craftedText) => {
	// 200 KB of each crafted run, which a nested search would read in quadratic time
	const startedAt = performance.now()
	findSecretValues(craftedText, filePath)
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test.each([
	["logo.php", '"', "a"],
	["logo.php", '"', "a\\n"],
	["logo.php", "'", "a"],
	["logo.ts", "`", "a"],
	["logo.json", '"', "a"],
])("finds a password in %s after a text of 190,000 characters between %s", (filePath, quoteMark, textPart) => {
	const longText = textPart.repeat(190_000 / textPart.length)
	const fileText = `logo = ${quoteMark}${longText}${quoteMark}; password = "Tr0ub4dor";`
	expect(findSecretValues(fileText, filePath)).toEqual(["Tr0ub4dor"])
})
