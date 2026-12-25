// parse the XML documents that Maven Central and NuGet publish for a package, and the settings files of NuGet
import type { XMLParser } from "fast-xml-parser"

/**
 * Parses an XML document, throwing a SyntaxError for a text that is none.
 */
export function parseXmlDocument(xmlParser: XMLParser, documentText: string): unknown {
	// a document type can declare entities that expand without limit
	if (/<!DOCTYPE/i.test(documentText)) {
		throw new SyntaxError("The document has a document type")
	}
	// check that every element closes before the parse
	try {
		return xmlParser.parse(documentText, true)
	} catch {
		throw new SyntaxError("The document is not valid XML")
	}
}
