// the settings that only one file type writes: a properties, YAML or JSON file, an XML file such as a project file of
// .NET, and a PHP file
import { posix } from "node:path"
import { isPhpPath } from "./inspectionFileRules"
import type { NamedSetting } from "./namedSettings"

// a setting of a properties or YAML file, which can join the words of a name with dots and dashes, as in client-secret,
// and an XML element or a named property, as in a project file of .NET. the last word of a name says what the value is
const PROPERTY_PATTERN = /^[ \t]*(?:[\w.-]*[.-])?(\w+)[ \t]*[:=][ \t]*([^\s"'#,;()]{6,})(?:[ \t]+#.*)?[ \t]*$/gm
const XML_SETTING_PATTERN =
	/(?:<|\b(?:name|key)=["'])(?:[\w.:-]*[.:-])?(\w+)(?:["'](?:\s+serializeAs=["']\w+["'])?)?\s*>\s*(?:<value>)?([^\s"'<>()]{6,})/gi

// a setting of a YAML file whose value has any sign in it, because only a space before a number sign ends one. a name
// can start with a colon, which makes it a symbol of Ruby, and the value of ENC(…) stands somewhere else
const YAML_SETTING_PATTERN =
	/^[ \t]*(?:-[ \t]+)?:?(?:[\w.-]*[.-])?(\w+):[ \t]+(?!\w*\(\S*\)[ \t]*$)([^\s"'#&*!|>{[%@`,]\S{5,})(?:[ \t]+#.*)?[ \t]*$/gm

// a variable of a service with its value on the next line, as in the YAML files of Render and Kubernetes, and with its
// value in an object, as in Heroku's app.json and in a parameter file of Azure. the value of ENC(…) stands somewhere else
const YAML_VARIABLE_PATTERN =
	/\b(?:key|name):[ \t]*["']?(?:[\w.-]*[.-])?(\w+)["']?[ \t]*\r?\n[ \t]*value:[ \t]*["']?(?!\w*\([^\s"']*\)(?:["' \t]|$))([^\s"'#&*!|>{[%@`,][^\s"']{5,})["']?[ \t]*(?:#.*)?$/gm
const JSON_VARIABLE_PATTERN =
	/"(?:[\w.-]*[.-])?(\w+)"\s*:\s*\{\s*(?:"\w{1,40}"\s*:\s*(?:"[^"\\\r\n]{0,300}"|\w{1,20})\s*,\s*){0,4}"value"\s*:\s*"(?!\w*\([^"\\\s]*\)")([^"\\\s]{6,300})"/g

// the settings that only one file type writes, by the file's extension
const YAML_PATTERNS = [PROPERTY_PATTERN, YAML_SETTING_PATTERN, YAML_VARIABLE_PATTERN]
const FILE_SETTING_PATTERNS = new Map([
	[".config", [XML_SETTING_PATTERN]],
	[".csproj", [XML_SETTING_PATTERN]],
	[".json", [JSON_VARIABLE_PATTERN]],
	[".properties", [PROPERTY_PATTERN]],
	[".props", [XML_SETTING_PATTERN]],
	[".targets", [XML_SETTING_PATTERN]],
	[".xml", [XML_SETTING_PATTERN]],
	[".yaml", YAML_PATTERNS],
	[".yml", YAML_PATTERNS],
])

// the attributes of an XML element, and the ones that name a setting and give its value in any order, as in
// <add key="Database:Password" value="…"/>. the value of $(ApiKey) and ENC(…) stands somewhere else
const XML_ATTRIBUTES_PATTERN = /<[\w.:-]+\s([^<>]{1,2000})/g
const XML_NAME_ATTRIBUTE_PATTERN = /\b(?:name|key)\s*=\s*["'](?:[\w.:-]*[.:-])?(\w+)["']/i
const XML_VALUE_ATTRIBUTE_PATTERN = /\bvalue\s*=\s*(["'])((?![\w$@%]*\([^"']*\)["'])[^\s"']{6,200})\1/i

// a setting that says where a credential is or what it looks like, as in <AssemblyOriginatorKeyFile> and <UserSecretsId>
const SETTING_ABOUT_CREDENTIAL_PATTERN = /(?:file|format|id|name|path|url)$/i

// a key or a salt that a PHP file writes after a quoted name, as in 'key' => env('APP_KEY', '…') and
// $settings['hash_salt'] = '…'. the value can hold the other quote mark
const PHP_KEY_PATTERN =
	/["'](?:\w*_)?(?:key|salt)["']\s*(?:,|\]\s*=|=>(?:\s*env\(\s*["']\w+["']\s*,)?)\s*(["'])((?:(?!\1)[^\r\n]){16,200})\1/gi

/**
 * Returns the settings in the form of the file's own type.
 */
export function findFileSettings(searchedText: string, filePath: string): NamedSetting[] {
	const settingPatterns = FILE_SETTING_PATTERNS.get(posix.extname(filePath).toLowerCase()) ?? []
	const namedSettings = [
		...settingPatterns.flatMap((settingPattern) => toNamedSettings(searchedText.matchAll(settingPattern))),
		...(settingPatterns.includes(XML_SETTING_PATTERN) ? findXmlEntries(searchedText) : []),
		...(isPhpPath(filePath) ? findPhpKeys(searchedText) : []),
	]
	return namedSettings.filter(({ settingName }) => !SETTING_ABOUT_CREDENTIAL_PATTERN.test(settingName))
}

// the settings that an XML element names and gives in two attributes
function findXmlEntries(xmlText: string): NamedSetting[] {
	return Array.from(xmlText.matchAll(XML_ATTRIBUTES_PATTERN)).flatMap(([, attributesText = ""]) => {
		const settingName = XML_NAME_ATTRIBUTE_PATTERN.exec(attributesText)?.[1]
		const settingValue = settingName && XML_VALUE_ATTRIBUTE_PATTERN.exec(attributesText)?.[2]
		return settingValue ? [{ settingName, settingValue }] : []
	})
}

// the keys and salts of a PHP text. a salt is as secret as a key
function findPhpKeys(phpText: string): NamedSetting[] {
	return Array.from(phpText.matchAll(PHP_KEY_PATTERN), ([, quoteMark, settingValue = ""]) => ({
		settingName: "key",
		settingValue,
		isSingleQuoted: quoteMark === "'",
	}))
}

/**
 * Returns a setting for each match, with the first group as its name and the second group as its value.
 */
export function toNamedSettings(settingMatches: Iterable<RegExpMatchArray>): NamedSetting[] {
	return Array.from(settingMatches, ([, settingName = "", settingValue = ""]) => ({ settingName, settingValue }))
}
