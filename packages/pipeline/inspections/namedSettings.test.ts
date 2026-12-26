// check that the secret finder reads a password from each language's calls, pairs and defaults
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
	// the short name of a password beside its user
	["app.ts", 'createTransport({ auth: { user: "orders", pass: "Tr0ub4dor" } })'],
	["app.rb", 'connect(:username => "orders", :pass => "Tr0ub4dor")'],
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

test.each([
	// the calls that log a user in, add a user or open a certificate
	["src/Mail.cs", 'new System.Net.NetworkCredential("clinic", "SummerHoliday", "CLINIC")', "SummerHoliday"],
	["src/Mail.cs", 'await client.AuthenticateAsync("clinic", "Tr0ub4dor");', "Tr0ub4dor"],
	["src/Seed.cs", 'await userManager.CreateAsync(admin, "Tr0ub4dor");', "Tr0ub4dor"],
	["src/Seed.cs", 'await _userManager.AddPasswordAsync(admin, "Tr0ub4dor");', "Tr0ub4dor"],
	["src/Login.cs", 'await signInManager.PasswordSignInAsync("admin", "Tr0ub4dor", true, false);', "Tr0ub4dor"],
	["src/Program.cs", 'new X509Certificate2("clinic.pfx", "Tr0ub4dor")', "Tr0ub4dor"],
	["src/Program.cs", 'X509CertificateLoader.LoadPkcs12FromFile(certificatePath, "Tr0ub4dor")', "Tr0ub4dor"],
	["src/Program.cs", 'listenOptions.UseHttps("clinic.pfx", "Tr0ub4dor");', "Tr0ub4dor"],
	["src/Program.cs", 'new ClientSecretCredential(tenantId, clientId, "a8Fq2LpX9vRtZ3mWkQ7c")', "a8Fq2LpX9vRtZ3mWkQ7c"],
	["src/Program.cs", 'new BasicAWSCredentials("a clinic", "a8Fq2LpX9vRtZ3mWkQ7c")', "a8Fq2LpX9vRtZ3mWkQ7c"],
	["src/Program.cs", 'TwilioClient.Init(accountId, "a8Fq2LpX9vRtZ3mWkQ7c");', "a8Fq2LpX9vRtZ3mWkQ7c"],
	["src/Program.cs", 'new HMACSHA256(Encoding.UTF8.GetBytes("a8Fq2LpX9vRtZ3mWkQ7c"))', "a8Fq2LpX9vRtZ3mWkQ7c"],
	["src/Program.cs", 'new AuthenticationHeaderValue("Basic", "Y2xpbmljOlRyMHViNGRvcg==")', "Y2xpbmljOlRyMHViNGRvcg=="],
	["src/Program.cs", 'request.Headers.Add("Ocp-Subscription-Key", "a8Fq2LpX9vRtZ3mWkQ7c");', "a8Fq2LpX9vRtZ3mWkQ7c"],
	// the pairs of a connection string, and of the options of Redis
	["src/appsettings.json", '"Default": "Server=db;User Id=clinic;Password = Tr0ub4dor;"', "Tr0ub4dor"],
	["src/appsettings.json", '"Default": "Server=db;User Id=clinic;Password=SummerRain;"', "SummerRain"],
	["src/appsettings.json", '"Default": "Server=db;User Id=clinic;Password=Tr0$$ub4dor;"', "Tr0$$ub4dor"],
	["src/appsettings.json", '"Cache": "cache:6380,password=a8Fq2LpX9vRtZ3mWk=,ssl=True"', "a8Fq2LpX9vRtZ3mWk="],
])("finds the credential of a .NET app in %s: %s", (filePath, settingText, credential) => {
	expect(findSecretValues(settingText, filePath)).toEqual([credential])
})

test("leaves a plain word in a connection string or a query readable, because its mask would hide the word everywhere", () => {
	expect(findSecretValues('"Default": "Server=db;User Id=clinic;Password=postgres;"', "appsettings.json")).toEqual([])
	expect(findSecretValues('"SELECT id FROM users WHERE password = address1"', "Users.cs")).toEqual([])
})

test.each([
	// a word after the password's name says where it is used
	["config/production.yml", "db_password_prod: prod-7f3k9x2m4q8w1z5v", "prod-7f3k9x2m4q8w1z5v"],
	["settings.py", 'DB_PASSWORD_STAGING = "hunter-two-two"', "hunter-two-two"],
	["Orders.java", 'static final String PASSWORD_ADMIN = "SummerRain";', "SummerRain"],
	// words about public keys and keywords beside the word for a secret
	["app.ts", 'const publicKeyPassword = "Tr0ub4dor"', "Tr0ub4dor"],
	["settings.py", 'PUBLIC_KEY_PASSPHRASE = "Tr0ub4dor"', "Tr0ub4dor"],
	["app.ts", 'const keywordApiKey = "a8Fq2LpX9vRtZ3mWkQ7c"', "a8Fq2LpX9vRtZ3mWkQ7c"],
	// signs that a template or a path can have too
	["app.ts", 'const password = "Tr0ub{3}dor"', "Tr0ub{3}dor"],
	["app.ts", 'const password = "@dmin.2024"', "@dmin.2024"],
	["app.ts", 'const password = "@(4kPz!7wQ2x"', "@(4kPz!7wQ2x"],
	// a key that a person typed
	["src/appsettings.json", '"Jwt": { "Key": "my_super_secret_key_12345" }', "my_super_secret_key_12345"],
	["src/appsettings.json", '"Jwt": { "Secret": "This is my custom Secret key" }', "This is my custom Secret key"],
	["src/Tokens.cs", 'const string SigningKey = "MySuperSecretSigningKey";', "MySuperSecretSigningKey"],
])("finds the credential in %s under its name: %s", (filePath, settingText, credential) => {
	expect(findSecretValues(settingText, filePath)).toEqual([credential])
})

test("leaves a cancellation token out, which stops work and is no secret", () => {
	expect(findSecretValues('var cancellationToken = "a8Fq2LpX9vRtZ3mWkQ7c";', "Visits.cs")).toEqual([])
	expect(findSecretValues('var accessToken = "a8Fq2LpX9vRtZ3mWkQ7c";', "Visits.cs")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
})

test("finds a passphrase, which can be plain words", () => {
	expect(findSecretValues('createServer({ key, passphrase: "kettle steam" })', "app.ts")).toEqual(["kettle steam"])
})

test.each([
	// each form of a C# string
	'const string ApiKey = "a8Fq2LpX9vRtZ3mWkQ7c";',
	'const string ApiKey = @"a8Fq2LpX9vRtZ3mWkQ7c";',
	'const string ApiKey = $"a8Fq2LpX9vRtZ3mWkQ7c";',
	'const string ApiKey = $@"a8Fq2LpX9vRtZ3mWkQ7c";',
	'const string ApiKey = """a8Fq2LpX9vRtZ3mWkQ7c""";',
	'const string ApiKey = $$"""a8Fq2LpX9vRtZ3mWkQ7c""";',
	'const string ApiKey = """\n\t\ta8Fq2LpX9vRtZ3mWkQ7c\n\t\t""";',
	// a property with accessors, a setting, a fallback and an entry of a dictionary
	'public string ApiKey { get; set; } = "a8Fq2LpX9vRtZ3mWkQ7c";',
	'public string ApiKey { get; private init; } = "a8Fq2LpX9vRtZ3mWkQ7c";',
	'settings["Payments:ApiKey"] = "a8Fq2LpX9vRtZ3mWkQ7c";',
	'configuration["Payments:ApiKey"] ?? "a8Fq2LpX9vRtZ3mWkQ7c"',
	'new Dictionary<string, string> { { "ApiKey", "a8Fq2LpX9vRtZ3mWkQ7c" } }',
	// a type that holds a key, and the bytes of a key
	'new ApiKeyCredential("a8Fq2LpX9vRtZ3mWkQ7c")',
	'new Azure.AzureKeyCredential("a8Fq2LpX9vRtZ3mWkQ7c")',
	'new StorageSharedKeyCredential(accountName, "a8Fq2LpX9vRtZ3mWkQ7c")',
	'new SymmetricSecurityKey(Encoding.UTF8.GetBytes("a8Fq2LpX9vRtZ3mWkQ7c"))',
	'var signingKey = Convert.FromBase64String("a8Fq2LpX9vRtZ3mWkQ7c");',
	'new AuthenticationHeaderValue("Bearer", "a8Fq2LpX9vRtZ3mWkQ7c")',
])("finds the key in C#: %s", (settingText) => {
	expect(findSecretValues(settingText, "src/Payments.cs")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
})

test.each([
	// a line of Ruby ends with no sign, so a value with no quote is code. an apostrophe in a comment opens no text
	["app/models/reader.rb", "  token = params[:reset_token2]\n"],
	["app/models/reader.rb", "  password = params[:password2]\n"],
	["app/models/reader.rb", "find_card # don't wait\n  token = params[:card_token2]\n"],
	["app/models/reader.rb", "JWT.decode(token, Rails.application.credentials.signing_key2)"],
	["app/models/reader.rb", 'head :gone unless params[:key] == "library:readers:active"'],
	["app/models/reader.rb", '  key = Reader.config.session_options[:key2] # "library"\n'],
	["app/models/reader.rb", '# Bearer credentials.\nheader = "Bearer credentials."'],
	// the code between two texts, and a page and a controller about passwords
	["test/login_test.rb", 'fill_in "Password:", with: "#{reader.password}"'],
	["app/views/login.html.erb", '<% password_button_type = "submit" %>'],
	["config/routes.rb", 'get "/keys", key: "/v3/service_credentials/parameters"'],
	["config/routes.rb", 'devise_for :readers, controllers: { passwords: "readers/passwords" }'],
	["config/routes.rb", 'get "forgot", password: "passwords#new"'],
	// a text in another language under a secret's name
	["config/locales/de.yml", "de:\n  password: Passwort"],
	["config/locales/fr.yml", 'fr:\n  no_token: "Vous ne pouvez pas ouvrir cette page"'],
	["src/locales/ja.ts", 'export default { password: "8文字以上のパスワードを入力してください" }'],
	["lang/de/auth.php", "return ['password' => 'Kennwort2'];"],
	["language/de-DE/users.ini", 'USERS_PASSWORD="Kennwort2"'],
	["res/values-de/strings.xml", '<string name="password">Kennwort2</string>'],
])("leaves the code or the translation in %s out: %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual([])
})

test("finds a key in a folder of translations", () => {
	const settingText = 'const MAPS_API_KEY = "a8Fq2LpX9vRtZ3mWkQ7c"'
	expect(findSecretValues(settingText, "src/i18n/maps.ts")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
})

test.each([
	// texts that the code fills in, names of things in code, and the settings of a configuration
	["src/Keys.cs", 'var cacheKey = $"visits:{clinicId}:{day}:2026-page";'],
	["src/Keys.cs", 'mailbox.SetPassword($"{prefix}abc123");'],
	["src/Keys.cs", 'new ApiKeyCredential($"{prefix}-2026-clinic-key")'],
	["src/Keys.cs", 'const string CacheKey = "Clinic.visits.byday.{0}-{1}";'],
	["src/Keys.cs", 'const string HeaderKey = "X-Clinic-Request-Header";'],
	["src/Keys.cs", 'const string EventKey = "VisitBookedHandlerCompleted";'],
	["src/Keys.cs", 'const string ForgotPasswordPath = "ForgotPassword";'],
	["src/Keys.cs", 'const string PasswordManagerFlag = "pm-39071-password-manager";'],
	["src/Keys.cs", 'const string SystemKeyword = "EditVisit2026AttributeValue";'],
	["src/Keys.cs", 'var apiKey = configuration["PaymentProvider2:ApiKey"];'],
	["src/Keys.cs", 'names.Add(new() { "password", "address1" });'],
	["src/Keys.cs", 'const string UseServiceForPasswordLogin = "use-service-for-password-login-2";'],
	["src/Keys.cs", 'const string QueueKeyName = "Clinic:Queue:Client:VisitQueueName";'],
	["src/Keys.cs", 'const string CustomerKeyName = "Settings:MySuperCustomKey:Name";'],
	["src/Users.cs", 'user.PasswordHash = "stored-password-hash";'],
	["src/Users.cs", 'user.PasswordSalt = "explicit-salt-value";'],
	["infra/database.bicep", "passwordAuth: 'Disabled'"],
	// the code beside a text
	["src/Visits.cs", "\t\tPassword = visit?.Clinic?.Password2\n"],
	["src/Visits.cs", `"WHERE password = '" + visitorPassword2 + "' AND active = 1"`],
	["src/Visits.cs", 'header.Append("token=\\"").Append(settings.Token2).Append("\\", ");'],
	["src/Visits.cs", '$"mssql://{UserName:uri}:{Password:uri}@{HostName}"'],
	["src/Visits.razor", '<VisitRow ItemKey="visit => visit.RowKey2" TotalKey="@visit.GetTotalKey2(day)" />'],
	["src/Visits.razor", '<input @onkeydown="SaveVisitOnEnterKeyDown2" />'],
	["src/Visits.cshtml", `<li data-visit-key="@(visit.ClinicPath2 + '/' + visit.FileName)">`],
	["src/Visits.cs", '[TestCase("Mode", "Basic", "none of Token2, OpenIdConnect and Unsecured")]'],
	// the names, bindings and build variables of an XML file
	["src/Visits.xaml", '<Style x:Key="VisitTitleStyle2026" TargetType="TextBlock" />'],
	["src/Visits.xaml", '<PasswordBox PasswordChar="{TemplateBinding PasswordChar2}" />'],
	["src/web.config", '<add key="ClientValidationEnabled2" value="true" />'],
	["src/web.config", '<assemblyIdentity name="System.Web.Mvc" publicKeyToken="31bf3856ad364e35" />'],
	["src/web.config", '<add assembly="System.Data, Version=4.0.0.0, PublicKeyToken=b77a5c561934e089" />'],
	["src/web.config", '<add name="Members" passwordFormat="Hashed" />'],
	["nuget.config", '<add key="ClearTextPassword" value="%NUGET_TOKEN_2%" />'],
	["src/Clinic.csproj", "<ApiKey>$(PublishApiKey2)</ApiKey>"],
	["src/Clinic.csproj", "<UserSecretsId>a1b2c3d4-5e6f-7a8b-9c0d-1e2f3a4b5c6d</UserSecretsId>"],
	["src/Clinic.csproj", "<AssemblyOriginatorKeyFile>keys/Clinic2026.snk</AssemblyOriginatorKeyFile>"],
	// the placeholders of a JSON file
	["src/appsettings.json", `"Default": "Server=db;User Id=clinic;Password=\${DB_PASSWORD_2}"`],
	["src/appsettings.json", '"Password": "__DbPassword2__"'],
	["src/appsettings.json", '"Default": "Server=db;User Id=clinic;Password=YourPassword;"'],
])("leaves the text of a .NET repository in %s out: %s", (filePath, settingText) => {
	// a prompt is searched again with no path
	expect(findSecretValues(settingText, filePath)).toEqual([])
	expect(findSecretValues(settingText)).toEqual([])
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
	["Long.java", `password(${`${" ".repeat(99)}a,`.repeat(2)}${" ".repeat(199_000)}x`],
	["Long.java", `getConnection(${`${" ".repeat(99)}a,`.repeat(2)}${" ".repeat(199_000)}x`],
	["Long.java", `getConnection("a", "b",${" ".repeat(200_000)}x`],
	["Long.java", `basic_auth(${" ".repeat(200_000)}x`],
	["Long.java", "basic_auth(a,".repeat(15_000)],
	["long.py", '("password", "'.repeat(15_000)],
	["long.ts", `"${"password=a1b2c3&".repeat(12_000)}"`],
	["long.ts", `"${"password=a1b2c3".repeat(13_000)}`],
	["long.yml", `\${a.b-c:`.repeat(25_000)],
	["long.rb", "a # b ".repeat(33_000)],
	["long.rb", "redis://:".repeat(22_000)],
	["long.php", `'key' =>${" ".repeat(200_000)}x`],
	["long.php", `$salts['salt'${" ".repeat(100_000)}]${" ".repeat(100_000)}x`],
	["long.php", `'key' => env('APP_KEY'${" ".repeat(200_000)}x`],
	["long.php", `'${"api_".repeat(50_000)}`],
	["wp-config.php", `define('AUTH_KEY',${" ".repeat(200_000)}x`],
	["long.php", "password='$abcde';".repeat(11_000)],
	["long.php", "'mysql://a:$abc@b' ".repeat(11_000)],
	["Long.cs", `apiKey { get; set;${" ".repeat(200_000)}x`],
	["Long.cs", "apiKey { get; set; } ".repeat(10_000)],
	["Long.cs", `apiKey = """${" ".repeat(200_000)}x`],
	["Long.cs", `apiKey = """${"a ".repeat(100_000)}`],
	["Long.cs", 'apiKey="""'.repeat(20_000)],
	["Long.cs", `new ${"Azure.".repeat(33_000)}`],
	["Long.cs", "new ApiKeyCredential(".repeat(9_500)],
	["Long.cs", '"Bearer", '.repeat(20_000)],
	["Long.cs", `"Basic", "${"a".repeat(200_000)}`],
	["Long.cs", `Server=a;${"password = a1b2c3;".repeat(11_000)}`],
	["Long.cs", `"${"Server=a;".repeat(22_000)}password=a1b2c3"`],
	["Long.cs", `SG.${"a-".repeat(100_000)}`],
	["Long.cs", `apiKey = "${"long".repeat(50_000)}"`],
	["Long.cs", `apiKey = "${"a_".repeat(100_000)}1"`],
	["Long.cs", `${"publicKey".repeat(22_000)} = "a8Fq2LpX9vRtZ3mWkQ7c"`],
	["Long.cs", `apiKey = "${"Visit".repeat(40_000)}1"`],
	["Long.cs", `apiKey = "${"visit.".repeat(33_000)}!"`],
	["long.config", `key="a"${" ".repeat(200_000)}x`],
	["long.config", 'key="a" value='.repeat(14_000)],
	["long.config", `name="password" serializeAs="String"${" ".repeat(200_000)}x`],
	["long.csproj", "<a:".repeat(66_000)],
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
