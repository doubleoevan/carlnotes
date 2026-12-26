// the tests of the files that can name a package server, and of the credentials in their settings
import { describe, expect, test } from "bun:test"
import { readPackageText } from "./packageServerFiles"
import { toRedactedSecret } from "./secretValues"

describe("the package files of each ecosystem", () => {
	test.each([
		// npm, pnpm, Yarn and Bun
		"package.json",
		"apps/web/package.json",
		"package-lock.json",
		"npm-shrinkwrap.json",
		"pnpm-lock.yaml",
		"pnpm-workspace.yaml",
		"yarn.lock",
		".yarnrc.yml",
		"bun.lock",
		"bunfig.toml",
		// Python
		"pyproject.toml",
		"Pipfile",
		"Pipfile.lock",
		"poetry.lock",
		"uv.lock",
		"requirements.txt",
		"requirements-dev.txt",
		"requirements/base.in",
		"constraints.txt",
		"setup.cfg",
		"pip.conf",
		"config/pip.ini",
		"poetry.toml",
		"uv.toml",
		// Cargo
		"Cargo.toml",
		"crates/kit/Cargo.lock",
		".cargo/config",
		"crates/kit/.cargo/credentials.toml",
		// Maven and Gradle
		"pom.xml",
		"build.gradle",
		"app/build.gradle.kts",
		"settings.gradle.kts",
		"init.gradle.kts",
		"gradle/publishing.gradle",
		"gradle.properties",
		"local.properties",
		"gradle/wrapper/gradle-wrapper.properties",
		".mvn/wrapper/maven-wrapper.properties",
		"gradle/libs.versions.toml",
		"gradle/kit.versions.toml",
		"gradle.lockfile",
		// Bundler
		"Gemfile",
		"api/Gemfile.lock",
		"gems.rb",
		"gems.locked",
		"pricing/acme-pricing.gemspec",
		"gemfiles/rails_8.gemfile",
		"gemfiles/rails_8.gemfile.lock",
		// .NET, in any letter case
		"nuget.config",
		"NuGet.Config",
		"src/NuGet.config",
		"src/Orders/Orders.csproj",
		"src/Orders/Orders.fsproj",
		"Directory.Build.props",
		"Directory.Packages.props",
		"build/Common.targets",
		"shared/Shared.projitems",
		"packages.config",
		"src/Orders/packages.lock.json",
		"global.json",
		"Orders.sln",
		"src/Orders.slnx",
		// Composer
		"composer.json",
		"packages/billing/composer.lock",
	])("%s can name a package server", (filePath) => {
		expect(readPackageText(filePath, "text")).toMatchObject({ packageText: "text" })
	})

	test.each([
		[
			"parent-pom.xml",
			'<?xml version="1.0"?>\n<!-- the parent -->\n<project xmlns="http://maven.apache.org/POM/4.0.0">',
		],
		["ci/release-settings.xml", "<settings>"],
		[".mvn/extensions.xml", "<extensions>"],
		["config/settings-security.xml", "<settingsSecurity>"],
		["ivysettings.xml", "<ivysettings>"],
		["modules/ivy.xml", '<ivy-module version="2.0">'],
		["gradle/verification-metadata.xml", "<verification-metadata>"],
	])("%s is known by its first element", (filePath, fileText) => {
		expect(readPackageText(filePath, fileText)?.packageText).toBe(fileText)
		expect(readPackageText(filePath, `<beans>${fileText}</beans>`)).toBeUndefined()
	})

	test.each([
		["composer.local.json", '{ "repositories": [] }'],
		["ci/satis.json", '{\n\t"name": "acme/satis",\n\t"require": { "acme/kit": "*" }\n}'],
		["docker/auth.json", '{ "http-basic": {} }'],
	])("%s is a Composer file by its root fields", (filePath, fileText) => {
		expect(readPackageText(filePath, fileText)?.packageText).toBe(fileText)

		// a field below the root, a list, a broken file and another kind of file don't count
		for (const nonComposerText of [`{ "composer": ${fileText} }`, `[${fileText}]`, `${fileText}}`]) {
			expect(readPackageText(filePath, nonComposerText)).toBeUndefined()
		}
		expect(readPackageText(`${filePath}.md`, fileText)).toBeUndefined()
	})

	test.each([
		"<configuration><packageSources><add /></packageSources></configuration>",
		"<configuration><packageSourceCredentials>",
		"<apikeys>",
		"<clientCertificates>",
	])("a .config file of any name is a NuGet config by a section that only NuGet reads: %s", (fileText) => {
		expect(readPackageText("ci/NuGet.Release.config", fileText)?.packageText).toBe(fileText)
		expect(readPackageText("ci/NuGet.Release.xml", fileText)).toBeUndefined()
	})

	test.each([
		"go.mod",
		"go.sum",
		"src/Orders/OrderClient.cs",
		"src/main/java/com/acme/Docs.java",
		".github/workflows/ci.yml",
		"Dockerfile",
		"docs/registries.md",
		"config.toml",
		"src/Orders/appsettings.json",
		"src/Orders/web.config",
		"package-names.json",
	])("%s is no package file", (filePath) => {
		expect(readPackageText(filePath, "https://nexus.acme.example")).toBeUndefined()
	})

	test("a Gradle script is read by its statements, and any other file by its settings", () => {
		expect(readPackageText("build.gradle", "text")?.isBuildScript).toBe(true)
		expect(readPackageText("gradle.properties", "text")?.isBuildScript).toBe(false)
	})

	test("another properties file counts only with the settings that name a package server", () => {
		const { settingPattern } =
			readPackageText("src/main/resources/application.properties", "spring.application.name=orders") ?? {}
		const settingsText = [
			"spring.datasource.url=jdbc:postgresql://db.acme.example/orders",
			"nexus.url=https://nexus.acme.example/releases",
			"acme.repositoryUrl : https://nexus.acme.example/\\",
			"  snapshots",
			"spring.data.redis.host=cache.acme.example",
			"https.proxyHost=proxy.acme.example",
		].join("\n")
		expect(settingPattern && settingsText.match(settingPattern)).toEqual([
			"nexus.url=https://nexus.acme.example/releases",
			"acme.repositoryUrl : https://nexus.acme.example/\\\n  snapshots",
			"https.proxyHost=proxy.acme.example",
		])
	})
})

describe("a credential of a package file's setting", () => {
	test("is masked in a nuget.config file, however short, and a variable stays", () => {
		// a plain and an encrypted password, a proxy's password, and an api key for each source
		const toNuGetSettings = (clearPassword: string, encryptedPassword: string, apiKey: string): string =>
			[
				"<configuration>",
				'  <packageSources><add key="acme" value="https://nuget.acme.example/v3/index.json" /></packageSources>',
				"  <packageSourceCredentials><acme>",
				'    <add key="Username" value="ci" />',
				`    <add key="ClearTextPassword" value="${clearPassword}" />`,
				`    <add key='Password' value='${encryptedPassword}' />`,
				'    <add key="ClearTextPassword" value="%NUGET_TOKEN%" />',
				"  </acme></packageSourceCredentials>",
				`  <config><add key="http_proxy.password" value="${encryptedPassword}" /></config>`,
				`  <apikeys><add key="https://nuget.acme.example" value="${apiKey}" /></apikeys>`,
				'  <disabledPackageSources><add key="acme" value="true" /></disabledPackageSources>',
				"</configuration>",
			].join("\n")
		const nugetSettings = toNuGetSettings("kettle", "AQAAANCMnd8BFdERjHoAwE", "oy2kettle")
		const maskedSettings = toNuGetSettings(
			toRedactedSecret("kettle"),
			toRedactedSecret("AQAAANCMnd8BFdERjHoAwE"),
			toRedactedSecret("oy2kettle"),
		)
		for (const filePath of ["nuget.config", "src/NuGet.Config"]) {
			expect(readPackageText(filePath, nugetSettings)?.packageText).toBe(maskedSettings)
		}
	})

	test("is masked in a .yarnrc.yml and a bunfig.toml file, and a variable stays", () => {
		const toYarnSettings = (accessToken: string, userPassword: string): string =>
			[
				"npmRegistries:",
				"  //npm.acme.example:",
				`    npmAuthToken: "${accessToken}"`,
				"    npmAlwaysAuth: true",
				`npmAuthIdent: ${userPassword}`,
				`npmAuthToken: "\${NPM_TOKEN}"`,
			].join("\n")
		expect(readPackageText(".yarnrc.yml", toYarnSettings("kettle", "ci:kettle"))?.packageText).toBe(
			toYarnSettings(toRedactedSecret("kettle"), toRedactedSecret("ci:kettle")),
		)

		// a scope's registry as a table, with a user name and a password, and one with a variable
		const toBunSettings = (accessToken: string, userPassword: string): string =>
			[
				"[install.scopes]",
				`acme = { url = "https://npm.acme.example", token = "${accessToken}" }`,
				`kit = { username = "ci", "password" = '${userPassword}', url = "https://npm.acme.example" }`,
				'other = { token = "$NPM_TOKEN" }',
			].join("\n")
		expect(readPackageText("bunfig.toml", toBunSettings("kettle", "kettle"))?.packageText).toBe(
			toBunSettings(toRedactedSecret("kettle"), toRedactedSecret("kettle")),
		)
	})

	test("is masked in each table of a Composer file, with its user name, and in a repository's headers", () => {
		const toComposerSettings = (userPassword: string, accessToken: string, headerText: string): string =>
			JSON.stringify(
				{
					require: { "acme/token": "^1.0", "acme/password": "^2.0" },
					repositories: [
						{
							type: "composer",
							url: "https://repo.packagist.org",
							options: {
								http: { header: [headerText] },
								ssl: { local_cert: "/etc/ssl/ci.pem", passphrase: userPassword },
							},
						},
					],
					config: {
						"sort-packages": true,
						"http-basic": { "repo.packagist.org": { username: accessToken, password: userPassword } },
						bearer: { "repo.packagist.org": accessToken },
						"custom-headers": { "repo.packagist.org": [headerText, headerText] },
						"client-certificate": { "repo.packagist.org": { local_cert: userPassword, local_pk: userPassword } },
						"github-oauth": { "github.com": accessToken },
						"gitlab-oauth": { "gitlab.com": { token: accessToken } },
						"gitlab-token": { "gitlab.com": { username: accessToken, token: accessToken } },
						"forgejo-token": { "codeberg.org": { username: accessToken, token: accessToken } },
						"bitbucket-oauth": { "bitbucket.org": { "consumer-key": accessToken, "consumer-secret": userPassword } },
						platform: { php: "8.4.0" },
					},
				},
				null,
				2,
			)

		// a password with a quote and a token with a slash, which Composer escapes
		const [userPassword, accessToken, headerText] = ['ket"tle', "a1b2/c3d4/e5f6/g7h8", "API-TOKEN: kettle"]
		const composerSettings = toComposerSettings(userPassword, accessToken, headerText).replaceAll("/", "\\/")
		const maskedSettings = toComposerSettings(
			toRedactedSecret(userPassword),
			toRedactedSecret(accessToken),
			toRedactedSecret(headerText),
		).replaceAll("/", "\\/")
		expect(readPackageText("composer.json", composerSettings)?.packageText).toBe(maskedSettings)
	})

	test.each([
		// an empty text beside the credential
		["composer.json", '{"config":{"http-basic":{"code.acme.example":{"username":"","password":"kettle99"}}}}'],
		["auth.json", '{"http-basic":{"a.example":{"username":"kettle99","password":""},"b.example":{"password":""}}}'],
		["composer.json", '{"repositories":[{"options":{"http":{"header":["","API-TOKEN: kettle99"]}}}]}'],
		// a table one level deeper, and two that the file never closes
		["composer.json", '{"config":{"http-basic":{"code.acme.example":{"login":{"password":"kettle99"}}}}}'],
		["composer.json", '{"config":{"http-basic":{"code.acme.example":{"username":"ci","password":"kettle99"'],
		["composer.json", '{"config":{"bearer":{"code.acme.example":"kettle99\n'],
		// the password of an SSH user
		["composer.json", '{"repositories":[{"options":{"ssh2":{"username":"ci","password":"kettle99"}}}]}'],
		// a script that sets an entry of a table, with and without quotes, and one that writes a table
		["composer.json", '{"scripts":{"login":"composer config http-basic.code.acme.example ci kettle99 && ls"}}'],
		[
			"composer.json",
			'{"scripts":{"login":"composer config \\"http-basic.code.example\\" \\"ci\\" \\"a&kettle99\\""}}',
		],
		[
			"composer.json",
			`{"scripts":{"login":"COMPOSER_AUTH='{\\"bearer\\":{\\"code.example\\":\\"kettle99\\"}}' composer i"}}`,
		],
		// a registry's token in a script and in a table, and the password of a Poetry repository
		["package.json", '{"scripts":{"login":"npm config set //npm.acme.example/:_authToken kettle99"}}'],
		["package.json", '{"scripts":{"login":"echo \\"//npm.acme.example/:_authToken=kettle99\\" > .npmrc"}}'],
		["package.json", '{"publishConfig":{"//npm.acme.example/:_authToken":"kettle99"}}'],
		["poetry.toml", '[http-basic.acme]\nusername = "ci"\npassword = "kettle99"'],
		// an element with CDATA, the header of Artifactory's key, and a text that only starts like a variable
		["settings.xml", "<settings><server><password><![CDATA[ket<tle99]]></password></server></settings>"],
		["settings.xml", "<settings><property><name>X-JFrog-Art-Api</name><value>kettle99</value></property></settings>"],
		["settings.xml", "<settings><server><password>$kettle99</password></server></settings>"],
		// the value before its name, and a value with the other kind of quote or a sign of a tag
		["nuget.config", '<add value="kettle99" key="ClearTextPassword" />'],
		["nuget.config", `<add key="ClearTextPassword" value="'ket>tle99" />`],
		["nuget.config", `<apikeys><add key='acme' value='"kettle99' /></apikeys>`],
		["nuget.config", '<apikeys >\n<add key="acme" value="kettle99" /></apikeys>'],
		// a config that a command names, and the password of a client certificate
		["ci/NuGet.Release.config", '<packageSourceCredentials><acme><add key="Password" value="kettle99" /></acme>'],
		["nuget.config", '<clientCertificates><fileCert packageSource="acme" password="kettle99" /></clientCertificates>'],
		["nuget.config", '<clientCertificates><fileCert path="a.pfx" clearTextPassword="kettle99" />'],
		// a password with a word of a placeholder or a sign of a variable in it
		["nuget.config", '<add key="ClearTextPassword" value="Example-ket!tle99" />'],
		["nuget.config", `<add key="ClearTextPassword" value="ket\${9}tle99" />`],
		["gradle.properties", "nexusPassword=xxxx-kettle99"],
		// NuGet's commands in a project file, with a long and a short option, and with quotes of each kind
		["App.csproj", '<Exec Command="dotnet nuget add source https://nuget.acme.example -u ci -p kettle99" />'],
		["App.csproj", '<Exec Command="dotnet nuget update source acme --password &quot;kett tle99&quot;" />'],
		["App.csproj", `<Exec Command='dotnet nuget update source acme -p "kettle99"' />`],
		["App.csproj", `<Exec Command="dotnet nuget push a.nupkg -k 'kettle99'" />`],
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg -k:kettle99" />'],
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg --api-key=kettle99" />'],
		["App.csproj", '<Exec Command="cmd /c &quot;dotnet nuget push a.nupkg -k kettle99&quot;" />'],
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg -sk ket&amp;tle99" />'],
		["Directory.Build.targets", '<Exec Command="nuget push a.nupkg -ApiKey kettle99 -Source acme" />'],
		["Directory.Build.targets", '<Exec Command="nuget.exe push &quot;a b.nupkg&quot; kettle99 -Source acme" />'],
		["Directory.Build.targets", '<Exec Command="nuget setapikey kettle99 -Source acme" />'],
		// other commands that send a package, sign it or write to a database
		["App.vbproj", "<PostBuildEvent>\nsigntool sign /f a.pfx /p kettle99 App.dll\n</PostBuildEvent>"],
		["App.fsproj", '<Exec Command="curl -u ci:kettle99 -T a.nupkg https://nuget.acme.example" />'],
		["App.fsproj", '<Exec Command="curl -H &quot;X-NuGet-ApiKey: kettle99&quot; https://nuget.acme.example" />'],
		["App.sqlproj", '<Exec Command="sqlcmd -S db.acme.example -U sa -P kettle99 -i seed.sql" />'],
		// a property, an attribute and a variable whose name says that it holds a credential
		["Directory.Build.props", "<NuGetApiKey>\n  kettle99\n</NuGetApiKey>"],
		["Directory.Build.props", "<Password Condition=\"'$(Password)' == ''\"><![CDATA[kettle99]]></Password>"],
		["Directory.Build.props", "<SigningPassword><![CDATA[ket<b>tle99</b>&tle99]]></SigningPassword>"],
		["Directory.Build.props", "<SigningPassword>$([System.String]::Copy('kettle99'))</SigningPassword>"],
		["App.csproj", '<PushPackage ApiKey = "kettle99" />'],
		["App.csproj", '<Exec Command="./push.sh" EnvironmentVariables="FEED_TOKEN=kettle99;DEBUG=1" />'],
		[
			"App.csproj",
			'<Exec Command="./push.sh" EnvironmentVariables="FEED={&quot;password&quot;:&quot;kettle99&quot;}" />',
		],
		// a short name, and a value on the line after its name
		["gradle.properties", "nexusPass=kettle99"],
		["gradle.properties", "nexusPassword=\\\n    kettle99\nother=1"],
		[".yarnrc.yml", "npmAuthToken:\n  kettle99\nother: 1"],
		[".yarnrc.yml", "npmAuthToken: >-\n  kettle99\nother: 1"],
	])("is masked in %s, and the file keeps its lines: %s", (filePath, fileText) => {
		const packageText = readPackageText(filePath, fileText)?.packageText ?? ""
		expect(packageText).not.toContain("tle99")
		expect(packageText.split("\n")).toHaveLength(fileText.split("\n").length)
	})

	test.each([
		// a reference to a variable, a setting with no value and a public package
		["package.json", '{"scripts":{"login":"npm config set //npm.acme.example/:_authToken $NPM_TOKEN"}}'],
		["settings.xml", "<settings><server><password>$NEXUS_PASSWORD</password></server></settings>"],
		[".yarnrc.yml", 'npmAuthToken:\n  npmRegistryServer: "https://npm.acme.example"'],
		// a reference of each kind in a project file, a flag, a public key's token, and options that hold no credential
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg -k $(NuGetApiKey) -s %FEED%" />'],
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg --api-key $env:NUGET_KEY" />'],
		["App.csproj", '<Exec Command="nuget push %(Package.FullPath) %(Package.ApiKey) -Source acme" />'],
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg &amp;&amp; dotnet pack -p:Version=1.0 -o packages" />'],
		["App.csproj", '<Exec Command="dotnet nuget push a.nupkg b.nupkg -s https://api.nuget.org/v3/index.json" />'],
		["App.csproj", "<RequiresGitHubToken>true</RequiresGitHubToken>"],
		["App.csproj", "<NuGetApiKey>$([System.Environment]::GetEnvironmentVariable('KEY'))</NuGetApiKey>"],
		["App.csproj", "<NuGetApiKey>$([System.IO.File]::ReadAllText('../keys/nuget2.txt'))</NuGetApiKey>"],
		[
			"App.csproj",
			'<Reference Include="Acme, PublicKeyToken=b77a5c561934e089"><SpecificVersion>false</SpecificVersion>',
		],
		["App.csproj", '<PackageReference Include="NuGet.Protocol" Version="6.9.1" PrivateAssets="all" />'],
		["App.csproj", "<Description>Checks a password and a token: both stay on the device.</Description>"],
		["Directory.Packages.props", '<PackageVersion Include="Duende.AccessToken" Version="7.0.6" />'],
		// a placeholder that says where the password goes, and a variable with a digit in its name
		["nuget.config", '<add key="ClearTextPassword" value="your-password-here" />'],
		["nuget.config", `<add key="ClearTextPassword" value="\${NUGET_TOKEN_2}" />`],
		// a setting after a section of keys that is empty
		["nuget.config", '<apikeys /><config><add key="http_proxy" value="proxy.acme.local:8080" /></config>'],
		["composer.json", '{"require":{"acme/http-basic":"^1.0","acme/password":"^2.0"}}'],
	])("leaves %s as it is with no credential in it: %s", (filePath, fileText) => {
		expect(readPackageText(filePath, fileText)?.packageText).toBe(fileText)
	})

	describe("a hostile file of the largest admitted size is read in linear time", () => {
		// 200 KB of each crafted run, which a nested search would read in quadratic time
		const longRuns: [string, string][] = [
			["nuget.config", "<apikeys>".repeat(22_000)],
			["nuget.config", "<add ".repeat(40_000)],
			["nuget.config", `<add ${' key="password" value="'.repeat(8_000)}`],
			["nuget.config", `<add key="${"password".repeat(25_000)}`],
			["nuget.config", `<add key="password"${" value ".repeat(28_000)}`],
			["nuget.config", "<clientCertificates password=".repeat(7_000)],
			["App.csproj", "<Password".repeat(22_000)],
			["App.csproj", `<Password>${"<![CDATA[".repeat(22_000)}`],
			["App.csproj", `<Password>$([a]${"'".repeat(200_000)}</Password>`],
			["App.csproj", `<Password>$([a]'${"1".repeat(200_000)}</Password>`],
			["App.csproj", `<Password${" a".repeat(100_000)}`],
			["App.csproj", `<Password>${" ".repeat(200_000)}`],
			["App.csproj", "password".repeat(25_000)],
			["App.csproj", "api".repeat(66_000)],
			["App.csproj", "-password ".repeat(20_000)],
			["App.csproj", `password${" ".repeat(200_000)}`],
			["App.csproj", `password=${"&".repeat(200_000)}`],
			["App.csproj", "nuget -p ".repeat(22_000)],
			["App.csproj", "nuget push ".repeat(18_000)],
			["App.csproj", `nuget push ${'"'.repeat(200_000)}`],
			["App.csproj", `nuget push a${" ".repeat(200_000)}`],
			["App.csproj", `curl${" -u a".repeat(40_000)}`],
			[".yarnrc.yml", "npmAuthToken: ".repeat(14_000)],
			["bunfig.toml", 'token = "'.repeat(22_000)],
			["bunfig.toml", `token = "${"\\".repeat(200_000)}`],
			["other.xml", "<!--".repeat(50_000)],
			["other.xml", "<?".repeat(100_000)],
			["other.xml", "<!-- -->".repeat(25_000)],
			["composer.json", '"bearer":{'.repeat(20_000)],
			["composer.json", `"bearer":{${'"bearer":{}'.repeat(18_000)}`],
			["composer.json", `"bearer":{${'"a":{"b":"c"},'.repeat(14_000)}`],
			["composer.json", `"bearer":{"${"\\".repeat(200_000)}`],
			["composer.json", '"header":["'.repeat(18_000)],
			["composer.json", `"header"${" ".repeat(200_000)}`],
			["composer.json", '"header":['.repeat(20_000)],
			["composer.json", '\\""bearer":{'.repeat(16_000)],
			["composer.json", " \n".repeat(100_000)],
			["composer.json", "http-basic.".repeat(18_000)],
			["package.json", ":_authToken ".repeat(16_000)],
			["package.json", `:_authToken${" ".repeat(200_000)}`],
			["settings.xml", `<settings>${"<password><![CDATA[".repeat(10_000)}`],
			["settings.xml", `<settings><password>${" ".repeat(200_000)}`],
			["gradle.properties", `nexusPass=${"\\\n".repeat(100_000)}`],
			[".yarnrc.yml", "npmAuthToken:\n ".repeat(13_000)],
			[".yarnrc.yml", `npmAuthToken:\n${" ".repeat(200_000)}`],
			["other.json", `{"require":${"[".repeat(200_000)}`],
			["Gemfile", "://#{".repeat(40_000)],
			["Gemfile", `://#{${"a".repeat(200_000)}`],
			["Gemfile", `://#{${"{}".repeat(100_000)}`],
			["Gemfile", `://${"#{a}".repeat(50_000)}`],
			["Gemfile", `://#{ENV${"[".repeat(200_000)}}`],
			["Gemfile", `://#{${"a.".repeat(100_000)} }`],
			["Gemfile", `://"${" ".repeat(200_000)}`],
		]

		// try a slow read again, because a nested search is slow each time and a busy machine is not
		test.each(longRuns)(
			"%s, text %#",
			(filePath, craftedText) => {
				const startedAt = performance.now()
				readPackageText(filePath, craftedText)
				expect(performance.now() - startedAt, craftedText.slice(0, 40)).toBeLessThan(1000)
			},
			{ retry: 2 },
		)

		test.each(["nexus".repeat(40_000), "nexus.url=\\\n".repeat(16_000), `nexus${" ".repeat(200_000)}`])(
			"the settings of application.properties, text %#",
			(craftedText) => {
				const startedAt = performance.now()
				craftedText.match(readPackageText("application.properties", craftedText)?.settingPattern ?? /never/)
				expect(performance.now() - startedAt, craftedText.slice(0, 40)).toBeLessThan(1000)
			},
			{ retry: 2 },
		)
	})
})
