// the paths of the files that hold an app's texts in each language

// a file whose name says that it holds the texts of a language, as in messages_de.properties, i18n.js and Android's
// res/values-de/strings.xml, and every file of Rails' config/locales
const TRANSLATION_FILE_PATTERN =
	/(?:^|\/)(?:[^/]+-)?i18n\.[jt]s$|(?:^|\/)(?:messages?|strings?|translations?)[._-][a-z]{2}(?:[_-][a-z]{2,4})?\.(?:json|properties|resx|ya?ml)$|(?:^|\/)messages\/[a-z]{2}(?:[_-][a-z]{2,4})?\.json$|(?:^|\/)res\/values(?:-[\w+-]+)?\/strings\.xml$|(?:^|\/)config\/locales\/.+\.(?:rb|ya?ml)$/i

// a file of data right in a folder for translations, as in lang/de.json. a service can have such a folder's name, so the
// settings of an app don't count, as in translations/docker-compose.yml
const TRANSLATION_FOLDER = String.raw`(?:^|\/)(?:i18n|l10n|lang(?:uage)?s?|locales?|locali[sz]ations?|translations?)`
const TRANSLATION_DATA_PATTERN = new RegExp(
	String.raw`${TRANSLATION_FOLDER}\/(?!(?:app(?:lication|settings)?|compose|config|credentials|database|docker-compose|package|secrets?|settings|values)\b)[^/]+\.(?:ini|json|php|po|properties|resx|ya?ml)$`,
	"i",
)

// a file of texts, and the part of its path from such a folder up to the file's ending
const TEXT_FILE_PATTERN = /\.(?:ini|[jt]s|json|php|po|properties|resx|ya?ml)$/i
const BELOW_TRANSLATIONS_PATTERN = new RegExp(String.raw`${TRANSLATION_FOLDER}\/(.*)\.\w+$`, "i")

// a language by its code, but not the names of folders that are codes of rare languages too, and one by its English name
const LANGUAGE_CODE_PATTERN = /^(?!(?:bin|ext|man|new|run|src)$)[a-z]{2,3}$/
const LANGUAGE_WORD_PATTERN =
	/^(?:arabic|chinese|czech|danish|dutch|english|finnish|french|german|greek|hebrew|hungarian|italian|japanese|korean|norwegian|polish|portuguese|romanian|russian|spanish|swedish|turkish|ukrainian|vietnamese)$/
const languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" })

/**
 * Checks whether a path names a file of translated texts. Its names say what a text is about, so a text under the name
 * password is a word or a message and no password.
 */
export function isTranslationPath(filePath: string): boolean {
	if (TRANSLATION_FILE_PATTERN.test(filePath) || TRANSLATION_DATA_PATTERN.test(filePath)) {
		return true
	}

	// a file further below counts under the name of a language, as in locales/pt-BR/errors.json and languages/german.js
	const pathBelowFolder = TEXT_FILE_PATTERN.test(filePath) ? BELOW_TRANSLATIONS_PATTERN.exec(filePath)?.[1] : undefined
	return !!pathBelowFolder?.toLowerCase().split(/[/.]/).some(isLanguageName)
}

// whether a part of a path is named after a language, as in de, pt-br, zh_hans and german
function isLanguageName(pathPart: string): boolean {
	const [languageName = ""] = pathPart.split(/[-_]/)
	return (
		LANGUAGE_WORD_PATTERN.test(languageName) ||
		(LANGUAGE_CODE_PATTERN.test(languageName) && languageNames.of(languageName) !== undefined)
	)
}
