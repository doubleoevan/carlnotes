/// <reference types="bun" />
// checks that each language that the source reader parses has a section with its logo on the docs page about languages
import { expect, test } from "bun:test"
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { LANGUAGE_LOGOS } from "./languageLogoPlugin"

const LANGUAGES_PAGE_URL = new URL("./content/docs/inspections/languages.md", import.meta.url)

test("every language that the source reader parses has a section with its logo", async () => {
	// read the languages with a logo from the page's headings, such as "Java and Kotlin"
	const languagesPageText = await Bun.file(LANGUAGES_PAGE_URL).text()
	const headingTexts = [...languagesPageText.matchAll(/^## (.+)$/gm)].map(([, headingText = ""]) => headingText)
	const documentedLanguages = headingTexts
		.flatMap((headingText) => headingText.split(" and "))
		.filter((languageName) => languageName in LANGUAGE_LOGOS)

	// the source reader writes C# as csharp, and TSX belongs to the section of TypeScript
	const documentedSyntaxLanguages = documentedLanguages.map((documentedLanguage) =>
		documentedLanguage.toLowerCase().replace("#", "sharp"),
	)
	expect(documentedSyntaxLanguages.toSorted()).toEqual(
		SYNTAX_LANGUAGES.filter((syntaxLanguage) => syntaxLanguage !== "tsx").toSorted(),
	)
})
