// the credentials that a command holds with no name before them: the user and the password of a private gem server, the
// password of MySQL and a key that a script writes into its file
import type { NamedSetting } from "./namedSettings"

// the user and the password that Bundler sends to a private gem server, as in BUNDLE_GEMS__ACME__COM=user:password,
// bundle config gems.acme.com user:password and bundle config set GEMS__ACME__COM user:password. the settings build,
// local and mirror look the same but take an option, a folder or an address. each part has a length limit, so a long
// line is read in linear time
const GEM_SERVER_PATTERN =
	/(?:\bBUNDLE_(?!(?:BUILD|LOCAL|MIRROR)__)[A-Z\d_]{1,80}__[A-Z\d_]{1,40}["'\]]{0,2}(?:[ \t]*[=:][ \t]*|[ \t]+)|\bbundle config (?:set )?(?:--\w{1,20} ){0,3}(?:(?!(?:BUILD|LOCAL|MIRROR)__)[A-Z\d_]{1,80}__[A-Z\d_]{1,40}|(?!(?:build|local|mirror)\.)(?:https?:\/\/)?[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}[^\s"']{0,200})[ \t]+)["']?([^\s"'$%{}<>;,&|\\]{6,200})/g

// a token as the user of a gem server's address, as in gem sources --add https://…@gems.acme.com. only an address in a
// gem or bundle command counts, because the user of another service's address can be a public key
const GEM_SERVER_USER_PATTERN = /https?:\/\/([^\s"'`$%{}<>@:/\\]{6,200})@(?<=\b(?:gem|bundle)[ \t][^\r\n|;&]{0,420})/g

// the password right after the option -p of MySQL's programs, as in mysqldump -u root -p…
const MYSQL_PASSWORD_PATTERN =
	/\bmysql(?:admin|check|dump|import)?[ \t][^\r\n|;&]{0,200}?(?<=[ \t])-p(?!assw)["']?([^\s"'`$%{}<>;|&\\]{6,200})/g

// the key that a script writes into a key file, as in echo "…" > config/master.key
const KEY_FILE_PATTERN =
	/echo[ \t]+(?:-\w+[ \t]+)?["']?([^\s"'`$%{}<>;|&\\]{16,200})["']?[ \t]*>[ \t]*["']?[^\s"'<>;|&]{0,200}\.key\b/g

/**
 * Returns the credentials in the commands of a text.
 */
export function findCommandSettings(searchedText: string): NamedSetting[] {
	return [GEM_SERVER_PATTERN, GEM_SERVER_USER_PATTERN, MYSQL_PASSWORD_PATTERN, KEY_FILE_PATTERN].flatMap(
		(credentialPattern) =>
			Array.from(searchedText.matchAll(credentialPattern), ([, settingValue = ""]) => ({
				settingName: "password",
				settingValue,
				isCredentialPlace: true,
			})),
	)
}
