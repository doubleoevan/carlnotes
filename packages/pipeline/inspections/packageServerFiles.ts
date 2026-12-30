// the package files of each ecosystem that can name a server, and the credentials that their settings hold. a new
// ecosystem adds its files here and its public hosts in packageServerAddress.ts
import type { PackageText } from "./dependencyAddresses"
import { isPlaceholder } from "./namedSecrets"
import { isGradleScript, isJvmBuildFile, isPythonPackageFile } from "./packageManifestPaths"
import { isGemLock, isRubyPath } from "./rubyFilePaths"
import { findSecretValues, maskSourceSecret, redactSecretValues } from "./secretValues"
import { HIDDEN_CREDENTIAL } from "./serverPlaceholders"
import { isSwiftSettingFile, maskSwiftSettings } from "./swiftSettings"

// a value that only says where the credential comes from: a variable of a shell, of PowerShell or of MSBuild, a function
// of MSBuild, and a flag that says that the credential is needed
const CREDENTIAL_REFERENCE_PATTERN = /^(?:%\w+%|\$[A-Z_][A-Z\d_]*|\$env:\w+|(?:[$@%]\([\w.]+\))+|\$\(\[.*|true|false)$/

// a text with a digit and no sign of a path, as a function of MSBuild gets it
const LITERAL_CREDENTIAL_PATTERN = /["'](?=[^"'\d]*\d)[^"'/\\.$\s]{6,}["']/

// a part of a value that a shell, a build or a template fills in, as in ${NEXUS_PASSWORD}, $(NuGetApiKey) and <your key>
const FILLED_PART_PATTERN = /\$?\{[^{}]*\}|[$@%]\([^()]*\)|%\w+%|__\w+__|<[^<>]*>|\$(?:env:)?[A-Za-z_]\w*/g

// the files of npm, pnpm, Yarn and Bun
const NPM_FILE_PATTERN =
	/(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|\.yarnrc\.yml|bun\.lock|bunfig\.toml)$/

// the settings files of pip, Poetry and uv, beside the manifests and lockfiles that Tech Stack reads
const PYTHON_SETTINGS_FILE_PATTERN = /(?:^|\/)(?:pip\.(?:conf|ini)|setup\.cfg|poetry\.toml|uv\.toml)$/

// the Cargo files that can name a registry or a git dependency, in any folder
const CARGO_FILE_PATTERN = /(?:^|\/)(?:Cargo\.(?:toml|lock)|\.cargo\/(?:config|credentials)(?:\.toml)?)$/i

// the Maven and Gradle files beside the build files that Tech Stack reads: the settings of both wrappers, a build's
// local settings, a version catalog and a lockfile of any name
const JVM_FILE_PATTERN = /(?:-wrapper\.properties|(?:^|\/)local\.properties|\.versions\.toml|\.lockfile)$/i

// an xml file of Maven, Ivy or Gradle by its first element, because such a file can have any name
const JVM_ROOT_ELEMENT_PATTERN =
	/^\s*(?:<\?(?:(?!\?>)[\s\S])*\?>\s*|<!--(?:(?!-->)[\s\S])*-->\s*|<!DOCTYPE[^>]*>\s*)*<(?:project|settings|settingsSecurity|extensions|ivysettings|ivy-module|verification-metadata)[\s>]/

// the solutions, the project files, the shared build files and the package files of .NET. Windows reads a name in any
// letter case
const DOTNET_FILE_PATTERN =
	/(?:(?:^|\/)(?:nuget\.config|packages\.config|packages\.lock\.json|global\.json)|\.(?:slnx?|(?:cs|fs|vb|sql)proj|props|targets|projitems))$/i

// a nuget.config file, and the sections that tell a NuGet config of any other name, such as NuGet.Release.config
const NUGET_CONFIG_PATH_PATTERN = /(?:^|\/)nuget\.config$/i
const NUGET_SECTION_PATTERN = /<(?:packageSources|packageSourceCredentials|apikeys|clientCertificates)[\s>]/i

// the files of Bundler and Rake by the names that a Ruby project gives them: a list of gems, a gem's own specification, a
// lock and the tasks that publish a gem. any other Ruby file counts with a line that declares a gem or a server, because
// a list of gems can evaluate it
const BUNDLER_FILE_PATTERN = /(?:^|\/)(?:gems\.(?:rb|locked)|(?:[^/]*\.)?gemfile(?:\.lock)?|[^/]*\.gemspec|Rakefile)$/i
const BUNDLER_LINE_PATTERN = /\b(?:gem[ (]+["'][\w.-]|source[ (]+["']https?:|gem (?:install|push|sources) )/

// a value that Ruby code puts into a text, as in "https://#{ENV["GEM_TOKEN"]}@gems.acme.example", and an address with
// such values. the quotes in a value would end the address
const RUBY_VALUE_PATTERN = /#\{((?:[^{}\r\n]|\{[^{}\r\n]*\})*)\}/g
const RUBY_ADDRESS_PATTERN = new RegExp(String.raw`:\/\/(?:[^\s"'#]|#(?!\{)|${RUBY_VALUE_PATTERN.source})+`, "g")
// the setting or the variable that such a value reads. any other code can hold the credential itself
const RUBY_SETTING_PATTERN = /^\s*(?:ENV(?:\.fetch)?[([]\s*["']?(?<settingName>\w+)|(?<variableName>[\w.]+)\s*$)/

// the rest of a line that joins the parts of an address, as in "https://" + token + "@gems.acme.example"
const RUBY_JOINED_ADDRESS_PATTERN = /(?<=:\/\/)["'][ \t]*(?:\+|<<)[^\r\n]*/g

// the tables of Composer that hold the credential of each host
const COMPOSER_HOST_TABLES = [
	...["http-basic", "bearer", "custom-headers", "client-certificate"],
	...["github-oauth", "gitlab-oauth", "bitbucket-oauth", "gitlab-token", "forgejo-token"],
]

// the Composer files by their names, and the root fields that tell a Composer file of any other name, such as
// composer.local.json
const COMPOSER_FILE_PATTERN = /(?:^|\/)composer\.(?:json|lock)$/
const COMPOSER_ROOT_FIELDS = ["repositories", "require", ...COMPOSER_HOST_TABLES]
const COMPOSER_ROOT_FIELD_PATTERN = new RegExp(`"(?:${COMPOSER_ROOT_FIELDS.join("|")})"\\s*:`)

// one of Composer's tables of hosts, whose entries can be tables too. a text that nothing closes ends with its line,
// and a table that nothing closes ends with the file, so a broken file is read once and masked too
const JSON_CHARACTER_PATTERN = String.raw`(?:\\.|[^"\\\r\n])`
const UNCLOSED_JSON_STRING_PATTERN = `"${JSON_CHARACTER_PATTERN}*`
const JSON_STRING_PATTERN = `${UNCLOSED_JSON_STRING_PATTERN}"?`
const COMPOSER_HOST_TABLE_PATTERN = new RegExp(
	String.raw`("(?:${COMPOSER_HOST_TABLES.join("|")})"\s*:\s*)(\{(?:[^{}"]|${JSON_STRING_PATTERN}|\{(?:[^{}"]|${JSON_STRING_PATTERN})*\}?)*\}?)`,
	"g",
)

// the rest of a script that sets an entry of one of these tables, as in composer config http-basic.host user password,
// or that writes a table, as in COMPOSER_AUTH='{"bearer":{"host":"token"}}'. each quote in a script has an escape
const COMPOSER_SCRIPT_PATTERN = new RegExp(
	String.raw`((?:${COMPOSER_HOST_TABLES.join("|")})(?:\.|\\+"\s*:))${JSON_CHARACTER_PATTERN}+`,
	"g",
)

// the headers that Composer sends to one repository, the passphrase of its certificate and the password of its SSH user
const COMPOSER_OPTION_PATTERN = new RegExp(
	String.raw`("(?:header|passphrase|password)"\s*:\s*)(${JSON_STRING_PATTERN}|\[(?:[^\]"]|${JSON_STRING_PATTERN})*\]?)`,
	"g",
)

// a JSON name with its colon, or a JSON text, which can be empty
const JSON_NAME_OR_TEXT_PATTERN = new RegExp(String.raw`${UNCLOSED_JSON_STRING_PATTERN}"\s*:|"((?:\\.|[^"\\])*)"`, "g")

// a word of a broken table
const JSON_WORD_PATTERN = /[^\s{}[\],:"]+/g

// a setting of any other properties file whose name says that it names a package server, with its continued lines
const PACKAGE_SETTING_PATTERN =
	/^[ \t]*[\w.-]{0,100}(?:nexus|artifactory|repositor|registr|maven|gradle|nuget|proxy|mirror)[\w.-]{0,100}[ \t]*[=: \t](?:\\\r?\n|[^\r\n])*/gim

// the name of a setting that can hold a credential in a file of a .cargo folder: a registry's token or secret key. a
// longer name that ends in one of them counts, as in CARGO_REGISTRY_TOKEN. the name `value` counts, because a table of
// an env setting holds the setting's text in a field of that name. a quoted name with an escape counts too, because the
// escape can spell any of the names
const CARGO_CREDENTIAL_NAME_PATTERN =
	/(?:(?<![\w-])(?:[\w-]*(?:token|secret[-_]key)|value)["']?|"[^"\\\r\n]*\\[^"\r\n]*")/

// the value after its opening quote, up to its closing quote. a value that is never closed ends with its line, or with
// the file after three quotes. a value of any length counts, because the name alone says that it is a credential.
// each alternative matches a character in one way and needs nothing after it, so a hostile value is read once
const QUOTED_CREDENTIAL_PATTERN =
	/(?<=""")(?:\\[\s\S]|(?!""")[^\\])+|(?<=''')(?:(?!''')[\s\S])+|(?<=")(?:\\.|[^"\\\r\n])+|(?<=')[^'\r\n]+/

// a credential's setting in a TOML file, as the text up to the value and the value
const CARGO_CREDENTIAL_PATTERN = new RegExp(
	`(${CARGO_CREDENTIAL_NAME_PATTERN.source}\\s*=\\s*(?:"""|'''|"|'))(${QUOTED_CREDENTIAL_PATTERN.source})`,
	"gi",
)
const TOML_CREDENTIAL_PATTERN = new RegExp(
	`((?<![\\w-])["']?(?:token|password)["']?\\s*=\\s*(?:"""|'''|"|'))(${QUOTED_CREDENTIAL_PATTERN.source})`,
	"g",
)

// a token or a user name and password in a .yarnrc.yml file, on the setting's line or the next one
const YARN_CREDENTIAL_PATTERN =
	/(["']?\bnpmAuth(?:Token|Ident)["']?:[ \t]*(?:[>|][+-]?[ \t]*)?(?:\r?\n[ \t]+(?!["']?[\w./@-]+["']?:(?:\s|$)))?["']?)([^\s"'][^"'\r\n]*)/g

// a registry's credential in a script or a publishConfig of a package.json file, as in //host/:_authToken=…
const NPM_CREDENTIAL_PATTERN =
	/(:_(?:authToken|auth|password)(?:\\*["'])?(?:[ \t]*[:=][ \t]*|[ \t]+)(?:\\*["'])?)([^\s"'\\]+)/g

// the end of a name that says that its setting holds a credential
const CREDENTIAL_NAME_END = String.raw`(?:pass(?:w(?:or)?d|phrase)?|pwd|secret|(?<!publickey)token|(?:access|api|private|secret|signing)[\w.-]{0,40}key)`

// a credential's setting in the properties of a build and a credential's element in a Maven file, as the text up to the
// value and the value. a header of a Maven server holds its token in the value element after its name. the name alone
// says that the value is a credential, so a value of any length counts. each name has a length limit, so a hostile file
// is read in linear time
const GRADLE_CREDENTIAL_PATTERN = new RegExp(
	String.raw`^([ \t]*[\w.-]*${CREDENTIAL_NAME_END}(?:[ \t]*[=:][ \t]*|[ \t]+))((?:\\\r?\n|\S)(?:\\\r?\n|[^\r\n])*)`,
	"gim",
)
const MAVEN_CREDENTIAL_PATTERN =
	/((?:<(?:password|passphrase|master)>|<name>[^<]{0,80}?(?:authorization|token|key|art-api)[^<]{0,80}<\/name>\s*<value>)\s*(?:<!\[CDATA\[)?)((?<=CDATA\[)(?:(?!\]\]>)[\s\S])+|[^<\s][^<]*)/gi

// an entry of a nuget.config file, the name of one that holds a password, and the section that holds an api key for
// each source. a section that closes its own tag holds none. each of them ends at the next one, so a hostile file is
// read in linear time
const NUGET_ENTRY_PATTERN = /<add\s[^<]*/gi
const NUGET_PASSWORD_NAME_PATTERN = /\skey\s*=\s*["'][^"'<]*password["']/i
const NUGET_API_KEYS_PATTERN = /<apikeys(?![^<>]*\/>)[\s>](?:(?!<\/?apikeys)[\s\S])*/gi

// an entry's value, which can hold the other kind of quote
const NUGET_VALUE_PATTERN = /(\svalue\s*=\s*["'])((?<=")[^"<]+|(?<=')[^'<]+)/gi

// a project file or a shared build file of .NET, which can run any command
const DOTNET_BUILD_FILE_PATTERN = /\.(?:(?:cs|fs|vb|sql)proj|props|targets|projitems)$/i

// the quote before a value in a build file, and a value up to its closing quote. a value with no quote ends at a space
const XML_QUOTE = `(?:&quot;|["'])`
const XML_VALUE = String.raw`(?<=&quot;)[^"<\r\n&]+(?:&(?!quot;)[^"<\r\n&]*)*|(?<=")[^"<]+|(?<=')[^'<]+|[^\s"'<;&]+(?:&(?!quot;)(?:#?\w+;)?[^\s"'<;&]*)*`

// an element of a build file whose name says that it holds a credential
const DOTNET_ELEMENT_PATTERN = new RegExp(
	String.raw`(<[\w.-]*${CREDENTIAL_NAME_END}(?:\s[^<>]*)?>\s*(?:<!\[CDATA\[)?)((?<=CDATA\[)(?:(?!\]\]>)[\s\S])+|[^<\s](?:[^<]*[^<\s])?)`,
	"gi",
)

// an attribute, a variable, a command's option or a header with such a name, as in ApiKey="…", NUGET_API_KEY=…,
// --password … and X-NuGet-ApiKey: …
const DOTNET_SETTING_PATTERN = new RegExp(
	String.raw`((?<![\w.-])(?:[\w.-]*${CREDENTIAL_NAME_END}(?:\s*=\s*|${XML_QUOTE}\s*:\s*)|(?:-|x-)[\w.-]*${CREDENTIAL_NAME_END}(?::[ \t]*|[ \t]+))${XML_QUOTE}?)(${XML_VALUE})`,
	"gi",
)

// a command that can get a credential with no such name before it. it ends with its line
const CREDENTIAL_COMMAND_PATTERN = /\b(?:nuget|signtool|sqlcmd|bcp|curl)(?:\.exe)?\b[^<\r\n]*/gi

// what stands before such a credential: a short option such as -p and -k, the name of a user, the command setapikey, and
// the package that nuget.exe pushes. -p:Version=1.0 sets a property
const SHORT_OPTION = String.raw`\s[-/](?:p|s?k)(?:[ \t]+|[:=](?![\w.]+=))${XML_QUOTE}?`
const USER_NAME = String.raw`\s(?:-u|--user)[ \t]+${XML_QUOTE}?[^\s:"'&]+:`
const KEY_COMMAND = String.raw`\bsetapikey[ \t]+${XML_QUOTE}?`
const PUSHED_PACKAGE = String.raw`\bpush[ \t]+(?:&quot;[^&]*&quot;|"[^"]*"|'[^']*'|[^\s"'&]+)[ \t]+(?![-/|>&]|\S+\.s?nupkg)${XML_QUOTE}?`
const COMMAND_CREDENTIAL_PATTERN = new RegExp(
	`(${SHORT_OPTION}|${USER_NAME}|${KEY_COMMAND}|${PUSHED_PACKAGE})(${XML_VALUE})`,
	"gi",
)

// the package files of one ecosystem
type PackageFileKind = {
	isPackageFile: (filePath: string, fileText: string) => boolean
	// mask the credentials of settings whose name says that they hold one
	maskCredentials?: (filePath: string, fileText: string) => string
	// the tables whose entries are named after hosts. the first group is a table's name, and the second one is the table
	hostTablePattern?: RegExp
}

const PACKAGE_FILE_KINDS: PackageFileKind[] = [
	{ isPackageFile: isSwiftSettingFile, maskCredentials: maskSwiftSettings },
	{ isPackageFile: (filePath) => NPM_FILE_PATTERN.test(filePath), maskCredentials: maskNpmCredentials },
	{
		isPackageFile: (filePath) => isPythonPackageFile(filePath) || PYTHON_SETTINGS_FILE_PATTERN.test(filePath),
		maskCredentials: maskPythonCredentials,
	},
	{ isPackageFile: (filePath) => CARGO_FILE_PATTERN.test(filePath), maskCredentials: maskCargoCredentials },
	{
		isPackageFile: (filePath, fileText) => DOTNET_FILE_PATTERN.test(filePath) || isNugetConfig(filePath, fileText),
		maskCredentials: maskNuGetCredentials,
	},
	{ isPackageFile: isBundlerFile, maskCredentials: maskBundlerCredentials },
	{ isPackageFile: isJvmPackageFile, maskCredentials: maskJvmCredentials },
	{
		isPackageFile: isComposerFile,
		maskCredentials: maskComposerCredentials,
		hostTablePattern: COMPOSER_HOST_TABLE_PATTERN,
	},
]

/**
 * Returns the text of a package file that can name a server, with its credential settings masked. Returns undefined for
 * any other file, such as a go.mod file, because the code imports each Go module by its path.
 */
export function readPackageText(filePath: string, fileText: string): PackageText | undefined {
	const packageFileKind = PACKAGE_FILE_KINDS.find(({ isPackageFile }) => isPackageFile(filePath, fileText))
	if (packageFileKind) {
		const packageText = packageFileKind.maskCredentials?.(filePath, fileText) ?? fileText
		const { hostTablePattern } = packageFileKind
		const isBuildScript = isGradleScript(filePath) || isRubyPath(filePath)
		return { packageText, isBuildScript, ...(hostTablePattern && { hostTablePattern }) }
	}

	// an application's own properties can name a package server too
	return /\.properties$/i.test(filePath)
		? { packageText: fileText, settingPattern: PACKAGE_SETTING_PATTERN }
		: undefined
}

// a command such as dotnet restore --configfile can name a NuGet config of any name
function isNugetConfig(filePath: string, fileText: string): boolean {
	return (
		NUGET_CONFIG_PATH_PATTERN.test(filePath) || (/\.config$/i.test(filePath) && NUGET_SECTION_PATTERN.test(fileText))
	)
}

function isBundlerFile(filePath: string, fileText: string): boolean {
	return BUNDLER_FILE_PATTERN.test(filePath) || (isRubyPath(filePath) && BUNDLER_LINE_PATTERN.test(fileText))
}

function isJvmPackageFile(filePath: string, fileText: string): boolean {
	return (
		isJvmBuildFile(filePath) ||
		isGradleScript(filePath) ||
		JVM_FILE_PATTERN.test(filePath) ||
		(/\.xml$/i.test(filePath) && JVM_ROOT_ELEMENT_PATTERN.test(fileText))
	)
}

// check a JSON file's root fields, because a Composer file can have any name. a field below the root doesn't count
function isComposerFile(filePath: string, fileText: string): boolean {
	if (COMPOSER_FILE_PATTERN.test(filePath)) {
		return true
	}
	if (!/\.json$/i.test(filePath) || !COMPOSER_ROOT_FIELD_PATTERN.test(fileText)) {
		return false
	}

	// Composer reads no file that is not valid JSON
	try {
		const composerFields: unknown = JSON.parse(fileText)

		// take a file with a field that only Composer writes at the root
		return (
			composerFields instanceof Object &&
			COMPOSER_ROOT_FIELDS.some((fieldName) => Object.hasOwn(composerFields, fieldName))
		)
	} catch {
		return false
	}
}

// mask the tokens and passwords of a .yarnrc.yml, a bunfig.toml or a package.json file
function maskNpmCredentials(filePath: string, fileText: string): string {
	if (filePath.endsWith(".yarnrc.yml")) {
		return maskCredentialValues(fileText, YARN_CREDENTIAL_PATTERN)
	}
	if (filePath.endsWith("bunfig.toml")) {
		return maskCredentialValues(fileText, TOML_CREDENTIAL_PATTERN)
	}

	// a package.json file holds one in a script or in its publishConfig
	return filePath.endsWith("package.json") ? maskCredentialValues(fileText, NPM_CREDENTIAL_PATTERN) : fileText
}

// mask the passwords of a poetry.toml file. the other files of Python hold a credential only in an address
function maskPythonCredentials(filePath: string, fileText: string): string {
	return filePath.endsWith("poetry.toml") ? maskCredentialValues(fileText, TOML_CREDENTIAL_PATTERN) : fileText
}

// mask the value of each setting of a .cargo folder whose name says that it can hold a credential. a crate can have the
// name token in a manifest or a lockfile, so only a file of that folder names a credential
function maskCargoCredentials(filePath: string, fileText: string): string {
	return /(?:^|\/)\.cargo\//i.test(filePath)
		? fileText.replace(
				CARGO_CREDENTIAL_PATTERN,
				(_setting, settingStart: string, credentialText: string) =>
					`${settingStart}${maskSourceSecret(credentialText)}`,
			)
		: fileText
}

// mask the credentials in the code of a list of gems or a task. a lock holds one only in an address
function maskBundlerCredentials(filePath: string, fileText: string): string {
	if (isGemLock(filePath)) {
		return fileText
	}

	// write each value that the code puts into an address with no quotes, as in https://#{GEM_TOKEN}@host, so that the
	// address is read up to its end
	const textWithReferences = fileText
		.replace(RUBY_ADDRESS_PATTERN, (addressText) =>
			addressText.replace(RUBY_VALUE_PATTERN, (_rubyValue, rubyCode: string) => {
				const { settingName, variableName } = RUBY_SETTING_PATTERN.exec(rubyCode)?.groups ?? {}
				return `#{${settingName ?? variableName ?? "value"}}`
			}),
		)
		.replace(RUBY_JOINED_ADDRESS_PATTERN, `${HIDDEN_CREDENTIAL}"`)
	return redactSecretValues(textWithReferences, findSecretValues(textWithReferences, filePath))
}

// mask the passwords and api keys of a NuGet config, and those that a project file gives a command or a property
function maskNuGetCredentials(filePath: string, fileText: string): string {
	if (DOTNET_BUILD_FILE_PATTERN.test(filePath)) {
		const textWithMaskedSettings = [DOTNET_ELEMENT_PATTERN, DOTNET_SETTING_PATTERN].reduce(
			maskCredentialValues,
			fileText,
		)
		return textWithMaskedSettings.replace(CREDENTIAL_COMMAND_PATTERN, (commandText) =>
			maskCredentialValues(commandText, COMMAND_CREDENTIAL_PATTERN),
		)
	}
	if (!isNugetConfig(filePath, fileText)) {
		return fileText
	}

	// a client certificate has its password in an attribute. an entry can write its name and its value in any order
	const textWithoutPasswords = maskCredentialValues(fileText, DOTNET_SETTING_PATTERN).replace(
		NUGET_ENTRY_PATTERN,
		(entryText) =>
			NUGET_PASSWORD_NAME_PATTERN.test(entryText) ? maskCredentialValues(entryText, NUGET_VALUE_PATTERN) : entryText,
	)
	return textWithoutPasswords.replace(NUGET_API_KEYS_PATTERN, (apiKeysText) =>
		maskCredentialValues(apiKeysText, NUGET_VALUE_PATTERN),
	)
}

// mask every text that a table of hosts, a header or a passphrase holds. a user name can be a token too
function maskComposerCredentials(_filePath: string, fileText: string): string {
	const maskSetting = (_setting: string, settingStart: string, settingValue: string): string =>
		settingStart + maskJsonTexts(settingValue)
	return fileText
		.replace(COMPOSER_HOST_TABLE_PATTERN, maskSetting)
		.replace(COMPOSER_OPTION_PATTERN, maskSetting)
		.replace(COMPOSER_SCRIPT_PATTERN, `$1${HIDDEN_CREDENTIAL}`)
}

// mask each text of a JSON value and keep the names. a broken value can't tell its texts from its names
function maskJsonTexts(jsonValue: string): string {
	return isValidJson(jsonValue)
		? jsonValue.replace(JSON_NAME_OR_TEXT_PATTERN, (jsonNameOrText, credentialText?: string) =>
				credentialText ? `"${maskSourceSecret(credentialText)}"` : jsonNameOrText,
			)
		: jsonValue.replace(JSON_WORD_PATTERN, HIDDEN_CREDENTIAL)
}

function isValidJson(jsonText: string): boolean {
	try {
		JSON.parse(jsonText)
		return true
	} catch {
		return false
	}
}

// mask the credentials of a Maven or Gradle file. a package can have the name token in a version catalog or a lockfile,
// so neither of them names a credential
function maskJvmCredentials(filePath: string, fileText: string): string {
	if (!/\.(?:xml|properties|gradle|kts)$/i.test(filePath)) {
		return fileText
	}

	// mask the values whose names are enough in the file's type. then mask the secret-shaped values of any file
	const isBuildProperties = /(?:^|\/)(?:gradle|local)\.properties$/.test(filePath)
	const textWithMaskedSettings = maskCredentialValues(
		fileText,
		isBuildProperties ? GRADLE_CREDENTIAL_PATTERN : MAVEN_CREDENTIAL_PATTERN,
	)
	return redactSecretValues(textWithMaskedSettings, findSecretValues(textWithMaskedSettings, filePath))
}

// mask the value of each setting that a pattern matches as the text up to the value and the value. a reference such as
// ${env.NEXUS_PASSWORD}, $NPM_TOKEN or %NUGET_TOKEN% stays
function maskCredentialValues(fileText: string, credentialPattern: RegExp): string {
	return fileText.replace(credentialPattern, (settingText: string, settingStart: string, credentialText: string) =>
		hasNoCredential(credentialText) ? settingText : `${settingStart}${maskSourceSecret(credentialText)}`,
	)
}

// whether a credential's setting holds only a reference or a placeholder. a password can have the word example or a sign
// of a variable in it, so a placeholder with a digit of its own counts as a credential
function hasNoCredential(credentialText: string): boolean {
	// a function of MSBuild can get the credential itself as a text
	if (credentialText.startsWith("$([") && LITERAL_CREDENTIAL_PATTERN.test(credentialText)) {
		return false
	}
	const hasOwnDigit = /\d/.test(credentialText.replace(FILLED_PART_PATTERN, ""))
	return CREDENTIAL_REFERENCE_PATTERN.test(credentialText) || (isPlaceholder(credentialText) && !hasOwnDigit)
}
