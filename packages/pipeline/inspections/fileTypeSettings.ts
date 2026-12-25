// the settings that only one file type writes: a properties or YAML file, an XML file such as a project file of .NET, and
// a PHP file
import { posix } from "node:path"
import { isPhpPath } from "./inspectionFileRules"
import type { NamedSetting } from "./namedSettings"

// the settings that only one file type writes, by the file's extension. a properties or YAML file can join the words of
// a name with dots and dashes, as in client-secret, and an XML file, such as a project file of .NET, has elements and
// named properties. the last word of a name says what the value is
const JOINED_NAME_SETTING_PATTERN =
	/^[ \t]*(?:[\w.-]*[.-])?(\w+)[ \t]*[:=][ \t]*([^\s"'#,;()]{6,})(?:[ \t]+#.*)?[ \t]*$/gm
const XML_SETTING_PATTERN =
	/(?:<|\b(?:name|key)=["'])(?:[\w.:-]*[.:-])?(\w+)(?:["'](?:\s+serializeAs=["']\w+["'])?)?\s*>\s*(?:<value>)?([^\s"'<>()]{6,})/gi

// the attributes of an XML element, and the ones that name a setting and give its value in any order, as in
// <add key="Database:Password" value="…"/>. the value of $(ApiKey) and ENC(…) stands somewhere else
const XML_ATTRIBUTES_PATTERN = /<[\w.:-]+\s([^<>]{1,2000})/g
const XML_NAME_ATTRIBUTE_PATTERN = /\b(?:name|key)\s*=\s*["'](?:[\w.:-]*[.:-])?(\w+)["']/i
const XML_VALUE_ATTRIBUTE_PATTERN = /\bvalue\s*=\s*(["'])((?![\w$@%]*\([^"']*\)["'])[^\s"']{6,200})\1/i
const FILE_SETTING_PATTERNS = new Map([
	[".config", XML_SETTING_PATTERN],
	[".csproj", XML_SETTING_PATTERN],
	[".props", XML_SETTING_PATTERN],
	[".targets", XML_SETTING_PATTERN],
	[".xml", XML_SETTING_PATTERN],
	[".properties", JOINED_NAME_SETTING_PATTERN],
	[".yaml", JOINED_NAME_SETTING_PATTERN],
	[".yml", JOINED_NAME_SETTING_PATTERN],
])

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
	const settingPattern = FILE_SETTING_PATTERNS.get(posix.extname(filePath).toLowerCase())
	const namedSettings = [
		...(settingPattern ? toNamedSettings(searchedText.matchAll(settingPattern)) : []),
		...(settingPattern === XML_SETTING_PATTERN ? findXmlEntries(searchedText) : []),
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
