// the keys and passwords in the forms that only Ruby has: an argument of a call, a comparison, a block or a method that
// returns one, a fallback after a symbol and a text with a percent sign in place of its quotes
import type { NamedSetting } from "./namedSettings"

// the start of a call, which can have a space in place of the parenthesis, and an argument with the comma after it. an
// argument can be a call or a hash with commas of its own, as in { sub: user.id, exp: expires_at }. it starts at a
// sign, so the spaces around it belong to one part of a pattern and a long run of them is read once
const CALL_ARGUMENTS_START = String.raw`[ (]\s*`
const CALL_ARGUMENT = String.raw`(?=\S)[^,(){}\r\n]{0,100}(?:(?:\([^()\r\n]{0,80}\)|\{[^{}\r\n]{0,200}\})[^,(){}\r\n]{0,100}){0,3},\s*`

// a key that Ruby gives to the call that uses it, as in JWT.encode(payload, "…"),
// OpenSSL::HMAC.hexdigest("SHA256", "…", data), ActiveSupport::MessageVerifier.new("…"), Aws::Credentials.new(id, "…"),
// provider :github, id, "…" and set :session_secret, "…"
const KEY_PLACE_PATTERNS = [
	String.raw`(?:JWT\.(?:en|de)code|HMAC(?:\.|::)(?:hex|base64)?digest|Credentials\.new|REST::Client\.new)${CALL_ARGUMENTS_START}${CALL_ARGUMENT}`,
	String.raw`(?:MessageEncryptor|MessageVerifier|KeyGenerator)\.new${CALL_ARGUMENTS_START}`,
	String.raw`(?:provider|omniauth)${CALL_ARGUMENTS_START}:\w{1,60},\s*${CALL_ARGUMENT}`,
	String.raw`set${CALL_ARGUMENTS_START}:\w{0,40}(?:secret|token|key)\w{0,20},\s*`,
	String.raw`authorization,\s*(?!:basic)["':]\w{1,20}["']?,\s*`,
	String.raw`secure_compare\(\s*(?![^"'\r\n]{0,100}passw)${CALL_ARGUMENT}`,
]

// a password that Ruby gives to a login after the user, to a server, to an encrypted key and to a comparison that takes
// the same time for each value. userinfo belongs to the address of a server
const PASSWORD_PLACE_PATTERNS = [
	String.raw`(?:basic_auth|ftp\.login|PKey::\w{2,4}\.new)${CALL_ARGUMENTS_START}${CALL_ARGUMENT}`,
	String.raw`authorization,\s*:basic,\s*${CALL_ARGUMENT}`,
	String.raw`FTP\.(?:new|open)${CALL_ARGUMENTS_START}(?:${CALL_ARGUMENT}){2}`,
	String.raw`SMTP\.start${CALL_ARGUMENTS_START}(?:${CALL_ARGUMENT}){4}`,
	String.raw`PG(?:\.connect|::Connection\.(?:new|open))${CALL_ARGUMENTS_START}(?:${CALL_ARGUMENT}){6}`,
	String.raw`set${CALL_ARGUMENTS_START}:\w{0,40}passw(?:or)?d,\s*`,
	String.raw`secure_compare\(\s*(?=[^"'\r\n]{0,100}passw)${CALL_ARGUMENT}(?:[\w:]{1,60}\.(?:hex)?digest\(\s*)?`,
	String.raw`userinfo(?::|\s*=)\s*`,
]
const CREDENTIAL_PLACE_PATTERN = new RegExp(
	String.raw`\b(?:(?<keyPlace>${KEY_PLACE_PATTERNS.join("|")})|${PASSWORD_PLACE_PATTERNS.join("|")})(?<quote>["'])(?<text>[^"'#\r\n]{6,300})\k<quote>`,
	"g",
)

// a text that a credential's name is compared with or that its block returns, as in params[:token] == "…" and
// api_key { "…" }, and a password that is compared together with its user, as in [user, password] == ["admin", "…"].
// both patterns start at the sign, because the names stand in most files
const COMPARED_TEXT_PATTERN =
	/(?:={2,3}|\{)\s*(["'])([^"'#\r\n]{6,300})\1(?<=(token|secret|key|passw(?:or)?d)["'\]]{0,2}\s*(?:={2,3}|\{)\s*\1\2\1)/gi
const COMPARED_PAIR_PATTERN =
	/==\s*\[\s*["'][^"'\r\n]{1,100}["'],\s*(["'])([^"'#\r\n]{6,200})\1(?<=(?:\b(?:p|pw|pwd|pass)|passw(?:or)?d)\s*\]\s*==[^\r\n]{0,320})/g

// the text for the place %s of an address, as in "https://%s@gems.acme.example" % "…"
const FORMAT_TEXT_PATTERN =
	/:\/\/[^\s"'%@]{0,100}%(?:s:%)?(?:s|<\w{1,40}>s|\{\w{1,40}\})@[^\s"'%]{0,300}["']\s*%\s*(?:\[\s*(?:["'][^"'\r\n]{1,100}["'],\s*)?|\{\s*\w{1,40}:\s*)?(["'])([^"'#\r\n]{6,200})\1/g

// a method that only returns a text, and the text after a symbol that names a setting, as in
// credentials.dig(:maps, :api_key) || "…"
const TEXT_METHOD_PATTERN =
	/\bdef[ \t]+(?:self\.)?(\w{1,80})(?:\(\))?[ \t]*\r?\n[ \t]*(["'])([^"'#\r\n]{6,300})\2[ \t]*\r?\n[ \t]*end\b/g
const SYMBOL_FALLBACK_PATTERN = /:(\w{1,80})[\])](?:\.presence)?\s*(?:\|\||or\b)\s*(["'])([^\s"'#]{6,300})\2/g

// a text between the delimiters after a percent sign, as in PASSWORD = %q[…], and the name before it. %w lists words, so
// only one that the code takes out of the list counts
const PERCENT_TEXT_PATTERN =
	/%(?:[qQ]?|[wW](?=[^\s\w]\S{6,300}\.first\b))(?:\[([^\]\r\n]{6,300})\]|\{([^}\r\n]{6,300})\}|\(([^)\r\n]{6,300})\)|<([^>\r\n]{6,300})>|\|([^|\r\n]{6,300})\||!([^!\r\n]{6,300})!)/g
const NAME_BEFORE_SIGN_PATTERN = /(\w{1,80})["'\]]{0,2}[ \t]{0,10}(?:=>|\|\|=|=|:)[ \t]{0,10}$/

/**
 * Returns the keys and passwords that Ruby code gives to a call, compares, returns or writes after a percent sign.
 */
export function findRubySettings(rubyText: string): NamedSetting[] {
	return [
		...Array.from(rubyText.matchAll(CREDENTIAL_PLACE_PATTERN), ({ groups }) => ({
			settingName: groups?.keyPlace ? "key" : "password",
			settingValue: groups?.text ?? "",
		})),
		...Array.from(rubyText.matchAll(COMPARED_TEXT_PATTERN), ([, , settingValue = "", settingName = ""]) => ({
			settingName,
			settingValue,
		})),
		...[COMPARED_PAIR_PATTERN, FORMAT_TEXT_PATTERN].flatMap((passwordPattern) =>
			Array.from(rubyText.matchAll(passwordPattern), ([, , settingValue = ""]) => ({
				settingName: "password",
				settingValue,
			})),
		),
		...[TEXT_METHOD_PATTERN, SYMBOL_FALLBACK_PATTERN].flatMap((textPattern) =>
			Array.from(rubyText.matchAll(textPattern), ([, settingName = "", , settingValue = ""]) => ({
				settingName,
				settingValue,
			})),
		),
		...findPercentTexts(rubyText),
	]
}

// the texts after a percent sign that the code gives to a name
function findPercentTexts(rubyText: string): NamedSetting[] {
	return Array.from(rubyText.matchAll(PERCENT_TEXT_PATTERN)).flatMap(({ index: signOffset, ...delimitedTexts }) => {
		const textBefore = rubyText.slice(Math.max(0, signOffset - 110), signOffset)
		const settingName = NAME_BEFORE_SIGN_PATTERN.exec(textBefore)?.[1]
		const settingValue = Object.values(delimitedTexts).slice(1).find(Boolean)
		return settingName && typeof settingValue === "string" ? [{ settingName, settingValue }] : []
	})
}
