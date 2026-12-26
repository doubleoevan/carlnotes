// the settings of a text that hold a secret: a password by its name, and a key or a token that is long and varied
// enough
import { isPhpPath } from "./inspectionFileRules"
import { findNamedSettings, isSourcePath, type NamedSetting, SECRET_NAME_PATTERN } from "./namedSettings"

// a name with the word password, a name that ends in it, and the last word of a name that only says something about
// passwords, as in PasswordFormat
const PASSWORD_NAME_PATTERN = /passw|passphrase|pwd/i
const PASSWORD_NAME_END_PATTERN = /(?:passw(?:or)?d|passphrase|pwd)s?_?\d*$/i
const DESCRIBING_WORD_PATTERN =
	/(?:action|algorithm|auth|char|claim|class|code|command|control|description|error|event|failed|field|flag|format|handler|hash|header|hint|icon|id|invalid|key|label|link|message|method|missing|mode|name|page|path|placeholder|policy|property|provider|required|requirement|route|rule|salt|scheme|section|setting|status|template|text|title|type|uri|url|view)s?$/i
// the last word of a name that can hold a secret of one word, as in password_salt
const SECRET_LAST_WORD_PATTERN = /(?:auth|code|hash|key|salt)s?$/i

// the names whose secret can be a phrase. a phrase under another key, such as product_key or cacheKey, is no secret
const PHRASE_NAME_PATTERN =
	/passw|passphrase|pwd|pepper|secret|token|credential|(?:access|account|aes|api|app|auth\w{0,20}|cipher|crypt\w{0,20}|encryption|hmac|jwt|license|master|private|rsa|session|sign\w{0,20}|symmetric)[-_]?key/i

// the words of a name for a public key, its token in the name of a .NET assembly, a keyword, a key on the keyboard and a
// password manager
const NO_SECRET_WORDS_PATTERN = /public_?key(?:_?token)?|key(?:word|down|press|shortcut)|onkeyup|password_?manager/gi

// values that only show where a secret goes or name one, such as placeholders, templates, names in braces, URLs, a
// regular expression's class such as [a-z], the autocomplete tokens of a password's field, a GUID of zeros and an
// algorithm such as SHA512. the word password counts too, also after a shell's dollar sign, because as a secret it
// would hide the code that checks passwords
export const PLACEHOLDER_PATTERN =
	/placeholder|example|changeme|change_me|your(?:[_-]|password$)|xxxx|dummy|redacted|\*{3,}|•|[$#]\{|\{\{|\[\^?[a-z0-9]-[a-z0-9]|^\{\s*(?:[\w.:?!=]+(?:,\s+\w+)*\s*)?\}$|^0{8}-(?:0{4}-){3}0{12}$|^(?:hmac)?-?(?:base64|md5|sha-?\d{1,3})$|^\{\$[\w>-]+\}$|^<.*>$|^<%|:\/\/|^(?:(?:current|new)-)?password$|^\$?(?:password|passw?d?|pwd)$/i
// the path of a page or the name of a controller about passwords, as in users/password_resets and passwords#new
const PASSWORD_PAGE_PATTERN = /^\/?(?:[\w.-]+\/)+(?=[\w-]*password)[\w-]+(?:#[a-z_]+)?$|^\w*passwords(?:#[a-z_]+)?$/
// the hash of the word password, which the user factory of older Laravel projects gives every user
const LARAVEL_PASSWORD_HASH_PATTERN = /^\$2y\$10\$92IXUNpkjO0rOQ5byMi\./
// the variables that PHP fills into a text, as in {$user} and $user->id, and a whole text that is a variable whose name
// says that it holds a password, as in $dbPassword and $db_pass. a dollar sign after a backslash starts no variable
export const PHP_VARIABLE_PATTERN = /\{\$\w|(?<!\\)\$\w+\??->|^\$\w*(?:[a-z]P|_p)(?:ass(?:phrase|w(?:or)?d)?|wd)$/
// what a .NET build, a Windows setting, a release and a XAML page fill in, as in $(NuGetApiKey), %NUGET_TOKEN%,
// __ApiKey__ and {Binding ApiKey}, and a text with numbered places in it, as in visits.{0}
const FILLED_VALUE_PATTERN = /^\$\([\w.]+\)$|^%+\w+%+$|^__\w+__$|^\{[\w:]+ [^{}]*\}$|\{0(?:[,:][^{}]*)?\}/
// a value that is code: a property path such as env.DATABASE_PASSWORD, and one with a question mark or a call at its end
const PROPERTY_PATH_PATTERN = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)+$|^@?[A-Za-z_]\w*(?:\??\.[A-Za-z_]\w*)+(?:\([^"']*\))?$/
// a long part of a key that has dots in it, as in k3Jd8sLq02mZx7Tb. a name in code has two numbers at most
const KEY_PART_PATTERN = /(?:^|\.)(?=\w{16})\d*(?:[A-Za-z_]+\d+){3}/
// other code: a Razor expression, a lambda, a list's element or a part of a text, as in options[:api_key] and token[0:-1],
// a selector such as meta[name=token], a call on a variable of PHP, and the code between two texts, as in
// "password='" + password + "'", 'PASSWORD=' . config('mail.password') and "Password:", with: "…"
const CODE_VALUE_PATTERN =
	/^@(?:\([A-Za-z_(]|_?[A-Za-z]+$|[A-Za-z_][\w.]*(?:\[(?:.*\])?|\((?:.*\))?)(?:\.[\w.]+)?$)|^\w+ => |^[A-Za-z_][\w.]*\[(?:(?:[:$]?[A-Za-z_][\w.:-]*(?:[*^$~|]?=[\w./-]+)?|[-\d:]*)\])?$|^\$\w+(?:\??->\w+)+(?:\([^"']*\)(?:\??->\w+)*)?$|^["']?\s*(?:[+,]\s|\)[.,;]|\.\s*(?:\$|\w+(?:\(|::)))/
// the type of a database column and the rules for a field, as in token: "varchar(255) DEFAULT NULL" and
// password: "sometimes|min:8"
const FIELD_RULE_PATTERN =
	/^\w*(?:binary|blob|char|int|text|time|timestamp)\(\d+\)|\b(?:DEFAULT|NOT) NULL\b|^(?=.*\b(?:alpha|bail|between|confirmed|current_password|different|exists|filled|integer|max|min|nullable|numeric|present|required|same|size|sometimes|string|unique))[a-z_]+(?::[\w,]+)?(?:\|[a-z_]+(?::[\w,]+)?)+$/i
// a query and a tag of a page, which the checks have to read, as in tokenSql = "select * from tokens where id = "
const QUERY_OR_PAGE_PATTERN =
	/^\s*(?:(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|FROM|WHERE|AND|OR|SET|select|insert into|update|delete from)\s|<\/?[a-z][\w-]*[\s/>])/
const ENVIRONMENT_NAME_PATTERN = /^\$?(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[A-Z]+)$/
// a storage key such as visits:by-day:2026, the start of one such as visits:by-day:, a path such as
// /v3/service_credentials and a key of the Windows registry such as SOFTWARE\Clinic\Service. a key of a service can look
// like a storage key, but it has a long part of random hexadecimal digits
const STORAGE_KEY_PATTERN =
	/^(?!.*(?<![a-z0-9])(?=[a-f]*\d)[a-f0-9]{16,}(?![a-z0-9]))[~.]{0,2}[_/]?[a-z]+(?:[-_.:/,][a-z0-9]+)+[-_.:/=]?$|^(?:\/[a-z0-9_.-]+){2,}$|^(?:HK[A-Z_]+|S(?:OFTWARE|oftware|YSTEM|ystem))\\/

// a name with no digit: words joined by signs, as in X-Clinic-Header, Jobs:Report:Cron and Reader#open_loans, and words
// with a capital at each start, as in OrderPlacedHandler, bookInOutDate and schoolYearID. only a known word has two
// letters, because the letters of a random key would match otherwise
const JOINED_WORDS_PATTERN = /^_*[A-Za-z]+(?:[-_.:#|][A-Za-z]*)+$/
const CAPITALIZED_WORDS_PATTERN =
	/^_*[a-z]*(?:[A-Z]{1,4}[a-z]{2,}|A[st]|By|D[bo]|I[dfnps]|My|No|O[fnr]|To|U[ip])+(?:[A-Z]{1,4}[a-z]?)?$/

// words that a person types as a key, as in my_super_secret_key_12345, and words that tell a typed key such as
// MyTokenForSigning from a name such as performingUserKey
const TYPED_KEY_PATTERN = /(?:custom|long|strong|super|very)[\w -]{0,40}(?:key|secret)/i
const TYPED_WORD_PATTERN = /^(?:my|the|this)|credential|encrypt|passphrase|passw|private|pwd|secret|signing/i
// the place between two words of a name
const WORD_BORDER_PATTERN = /[a-z][A-Z]|[A-Za-z0-9][^A-Za-z0-9]+[A-Za-z0-9]/

// a sentence or a title, and a word that says what a secret is. a value with both is a message for people, as in
// errors["password"] = "Password is required". a sentence alone can be a passphrase
const SENTENCE_PATTERN = /^[A-Z][a-z]+ [A-Za-z]/
const SECRET_WORD_PATTERN = /(?<![a-z])(?:pass(?:word|phrase)|key|token|secret|credential)s?(?![a-z])/i

// a value of one or two words with at most 15 characters, or a short number, as in admin, some-service and 123456. code
// uses the same words and numbers for other things. a longer value has no second use, and a run of 16 letters is a key,
// such as an app password of Google
const PLAIN_WORD_PATTERN =
	/^(?=[A-Za-z\d].{0,14}$)(?:(?:[A-Z]+|[A-Za-z]?[a-z]*)(?:[ _.-]?[A-Z]{1,3}[a-z]{2,}|[ _.-][a-z]+|[ _-][A-Z]+)?|\d{1,9})$/

/**
 * Returns the value of each setting whose name and value say that it is a secret.
 */
export function findNamedSecrets(searchedText: string, filePath: string): string[] {
	// leave out a value that repeats its name in code, and a variable of PHP
	const isPhpText = isPhpPath(filePath)
	const isCodeFile = isSourcePath(filePath)
	const namedSecrets = findNamedSettings(searchedText, filePath).filter(
		(namedSetting) =>
			isNamedSecret(namedSetting, isPhpText && !namedSetting.isSingleQuoted) &&
			!(isCodeFile && isRepeatedName(namedSetting)),
	)
	const usedVariables = isPhpText ? listUsedVariables(searchedText, namedSecrets) : new Set<string>()
	return namedSecrets.map(({ settingValue }) => settingValue).filter((settingValue) => !usedVariables.has(settingValue))
}

// list the variables that a PHP file uses outside quotes, if a value can be one of them, as in
// "update users set password = '$newPassword'"
function listUsedVariables(phpText: string, namedSecrets: readonly NamedSetting[]): ReadonlySet<string> {
	const hasVariable = namedSecrets.some(({ settingValue }) => settingValue.startsWith("$"))
	const variableMatches = hasVariable ? phpText.matchAll(/(?<!["'])\$[A-Za-z_]\w*\b(?!["'])/g) : []
	return new Set(Array.from(variableMatches, ([variableName]) => variableName))
}

// whether a value is a secret by its name, such as a password, or a key or token that is long and varied enough.
// a placeholder, a message, a property path and a text that PHP fills in are none
function isNamedSecret(namedSetting: NamedSetting, canHoldVariables: boolean): boolean {
	// a name that names no secret and a value that only repeats its name are none
	const { settingName, settingValue } = namedSetting
	const hasSecretName =
		SECRET_NAME_PATTERN.test(settingName) && SECRET_NAME_PATTERN.test(settingName.replace(NO_SECRET_WORDS_PATTERN, ""))
	if (!hasSecretName || settingValue === settingName) {
		return false
	}

	// neither is a placeholder, a message or code. a variable is code only in a text that PHP fills in
	const codePatterns = [
		...(KEY_PART_PATTERN.test(settingValue) ? [] : [PROPERTY_PATH_PATTERN]),
		CODE_VALUE_PATTERN,
		FIELD_RULE_PATTERN,
		QUERY_OR_PAGE_PATTERN,
		...(canHoldVariables ? [PHP_VARIABLE_PATTERN] : []),
	]
	const isCodeReference = codePatterns.some((codePattern) => codePattern.test(settingValue))
	if (isPlaceholder(settingValue) || isMessage(namedSetting) || isCodeReference) {
		return false
	}

	// count a password by its name
	if (PASSWORD_NAME_PATTERN.test(settingName) && !isAboutPasswords(settingName, settingValue)) {
		return true
	}

	// count a key or token by its length and variety. a storage key of PHP can have a variable in it, as in
	// orders-$userId
	const textWithoutVariables = canHoldVariables ? settingValue.replace(/\$\w+/g, "id") : settingValue
	const isCodeName = !isTypedKey(namedSetting) && isNameInCode(textWithoutVariables)
	return settingValue.length >= 16 && toEntropyBits(settingValue) >= 3 && !isCodeName
}

// whether a value reads like a key that a person typed, as in signing_key = "my super secret key"
function isTypedKey({ settingName, settingValue }: NamedSetting): boolean {
	return TYPED_KEY_PATTERN.test(settingValue) && /(?:key|secret)$/i.test(settingName)
}

// whether a value is a text for people: a sentence about a secret or under a name such as tokenError, and words under a
// name such as product_key
function isMessage(namedSetting: NamedSetting): boolean {
	// a header such as Token f944… starts like a message, but a long word with a digit or with mixed case is a token
	const { settingName, settingValue } = namedSetting
	const hasToken = settingValue
		.split(" ")
		.some((settingWord) => settingWord.length >= 16 && /\d|[a-z][A-Z]/.test(settingWord))
	if (hasToken || isTypedKey(namedSetting)) {
		return false
	}

	// a text with a secret's word in it can be a phrase that opens something, so only a sentence is a message then
	const hasSecretWord = SECRET_WORD_PATTERN.test(settingValue)
	const isDescribingName = DESCRIBING_WORD_PATTERN.test(settingName) && !SECRET_LAST_WORD_PATTERN.test(settingName)
	const isSentence = SENTENCE_PATTERN.test(settingValue) && (hasSecretWord || isDescribingName)
	return isSentence || (/\s/.test(settingValue) && !hasSecretWord && !PHRASE_NAME_PATTERN.test(settingName))
}

// whether a value repeats its setting's name in two words or more, as in FEATURE_PORTAL_PASSWORD = "portal_password". the
// value has to be about a secret itself, because rootPassword can be "root"
function isRepeatedName({ settingName, settingValue }: NamedSetting): boolean {
	if (!SECRET_NAME_PATTERN.test(settingValue) || !WORD_BORDER_PATTERN.test(settingValue)) {
		return false
	}
	const [bareName = "", bareValue = ""] = [settingName, settingValue].map((writtenName) =>
		writtenName.replace(/[^A-Za-z0-9]/g, "").toLowerCase(),
	)
	return bareName.includes(bareValue)
}

// whether a setting says something about passwords and holds none. PasswordFormat = "Hashed" has a name as its value,
// forgot_password_button_type = "submit" a word, and passwords: "users/passwords" the path of a page
function isAboutPasswords(settingName: string, settingValue: string): boolean {
	const hasNameAsValue = CAPITALIZED_WORDS_PATTERN.test(settingValue) || STORAGE_KEY_PATTERN.test(settingValue)
	const isDescriptionValue =
		hasNameAsValue || (isPlainWordSecret(settingValue) && !SECRET_LAST_WORD_PATTERN.test(settingName))
	if (DESCRIBING_WORD_PATTERN.test(settingName) && isDescriptionValue) {
		return true
	}

	// if the setting's name ends with the word password, only the path of a page or the name of a controller is no
	// password
	const isNameEndingInPassword = PASSWORD_NAME_END_PATTERN.test(settingName)
	const isValueAboutPasswords = hasNameAsValue && !isNameEndingInPassword && PASSWORD_NAME_PATTERN.test(settingValue)
	return isValueAboutPasswords || PASSWORD_PAGE_PATTERN.test(settingValue)
}

// whether a value only names something in code. a key that a person typed says so, as in MySecretSigningKey
function isNameInCode(settingValue: string): boolean {
	const isTypedName = SECRET_NAME_PATTERN.test(settingValue) && TYPED_WORD_PATTERN.test(settingValue)
	const isNameOfWords = CAPITALIZED_WORDS_PATTERN.test(settingValue) && !isTypedName
	return isNameOfWords || STORAGE_KEY_PATTERN.test(settingValue) || JOINED_WORDS_PATTERN.test(settingValue)
}

/**
 * Checks whether a value only shows where a secret goes.
 */
export function isPlaceholder(candidateSecret: string): boolean {
	return [PLACEHOLDER_PATTERN, FILLED_VALUE_PATTERN, LARAVEL_PASSWORD_HASH_PATTERN, ENVIRONMENT_NAME_PATTERN].some(
		(placeholderPattern) => placeholderPattern.test(candidateSecret),
	)
}

/**
 * Checks whether a secret value is only a word or two or a short number, which code can use for other things too.
 */
export function isPlainWordSecret(secretValue: string): boolean {
	return PLAIN_WORD_PATTERN.test(secretValue)
}

// the Shannon entropy of a value in bits a character, which separates random keys from words
function toEntropyBits(settingValue: string): number {
	// count each character, then sum each share's information
	const characterCounts = new Map<string, number>()
	for (const valueCharacter of settingValue) {
		characterCounts.set(valueCharacter, (characterCounts.get(valueCharacter) ?? 0) + 1)
	}
	// a rarer character has more bits
	return [...characterCounts.values()].reduce((entropyBits, characterCount) => {
		const characterShare = characterCount / settingValue.length
		return entropyBits - characterShare * Math.log2(characterShare)
	}, 0)
}
