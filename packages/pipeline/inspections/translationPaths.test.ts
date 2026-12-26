// check that only the files of an app's texts count as translations
import { expect, test } from "bun:test"
import { isTranslationPath } from "./translationPaths"

test.each([
	// a folder of Rails, Laravel, Symfony, Django, Joomla, Android and a web app
	"config/locales/de.yml",
	"config/locales/views/bikes.yml",
	"lang/de/auth.php",
	"lang/vendor/backup/en/notifications.php",
	"translations/messages.en.yaml",
	"locale/de/LC_MESSAGES/django.po",
	"language/de-DE/users.ini",
	"app/src/main/res/values-de/strings.xml",
	"src/locales/common.json",
	"src/locales/pt-BR/errors.json",
	"src/locales/ja.ts",
	"src/languages/german.js",
	"src/Localization/Core/sk.json",
	"locale/bqi/translations.json",
	// a file that is named after its texts
	"src/i18n.js",
	"src/redirect-i18n.ts",
	"src/messages_de.properties",
	"messages/pt-BR.json",
])("%s holds the texts of a language", (filePath) => {
	expect(isTranslationPath(filePath)).toBe(true)
})

test.each([
	// the code, the scripts and the settings of a service or a package that is named after translations
	"packages/i18n/src/client.ts",
	"packages/i18n/scripts/upload.py",
	"src/i18n/maps.ts",
	"src/lang.ts",
	"app/services/translations/export.rb",
	"services/translations/config/database.yml",
	"services/translations/k8s/db.yaml",
	"services/translations/src/settings.json",
	"apps/translations/docker-compose.yml",
	"apps/translations/settings.py",
	"apps/translations/values.yaml",
	"translations/appsettings.Production.json",
])("%s holds no texts", (filePath) => {
	expect(isTranslationPath(filePath)).toBe(false)
})

test("reads the longest path in linear time", () => {
	const longPaths = ["lang/", "lang/de.", "i18n/a.yml/"].map(
		(pathPart) => `${pathPart.repeat(800).slice(0, 4_092)}x.yml`,
	)
	const startedAt = performance.now()
	for (const longPath of longPaths) {
		isTranslationPath(longPath)
	}
	expect(performance.now() - startedAt).toBeLessThan(50)
})
