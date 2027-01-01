// the literals, the regular expressions, the here documents and the comments of a source text
import { isRubyPath } from "./rubyFilePaths"

// a comment starts a line or follows a space. a number sign with no space after it can also start a color or a
// directive, but in Ruby it always starts a comment
const COMMENT_PATTERN = /(?:(?<![^\n])[ \t]*|(?<=[ \t]))(?:\/\/|#(?=\s))[^\r\n]*/
const RUBY_COMMENT_PATTERN = /(?:(?<![^\n])[ \t]*|(?<=[ \t]))#[^\r\n]*/
// read a literal up to the quote that ends it
const LITERAL_PATTERN =
	/`(?:\\[\s\S]|[^`\\])*(?:`|$)|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)/
// close each here document at its own delimiter. the line that opens one in Ruby can go on after the delimiter, as in
// File.write(".env", <<~SETTINGS), and list << item opens none. (?!\w) reads the whole delimiter before anything else
const HERE_DOCUMENT_PATTERN =
	/<<[-~]?[ \t]*["']?(?<delimiter>\w+)["']?[ \t]*\r?\n[\s\S]*?(?:(?<=\n)[ \t]*\k<delimiter>[ \t]*;?(?=\r?\n|$)|$)/
const RUBY_HERE_DOCUMENT_PATTERN =
	/<<(?:[-~]["'`]?|["'`]?(?=[A-Z_]))(?<delimiter>[A-Za-z_]\w*)(?!\w)["'`]?[^\n]*(?:$|\n[\s\S]*?(?:(?<=\n)[ \t]*\k<delimiter>[ \t]*(?=\r?\n|$)|$))/
// a comment between /* and */, whose apostrophes open no literal. Ruby has no such comment, and a list of folders such
// as %w[app/* lib/*] looks like the start of one
const BLOCK_COMMENT_PATTERN = /\/\*[\s\S]*?(?:\*\/|$)/
// a regular expression, whose quotes open no literal. it follows a sign or return, where nothing can be divided. the
// length of a class and the number of classes have a limit, so a line of classes is read in linear time
const REGEX_PATTERN =
	/\/(?<=(?:[(,=~:[!&|?;{]|=>|\breturn)\s*\/)(?![*/])(?:\\.|[^/\\[\r\n])*(?:\[(?:\\.|[^\]\\\r\n]){0,200}\](?:\\.|[^/\\[\r\n])*){0,50}\/[a-z]*/
const EMBEDDED_TEXT_PATTERN = new RegExp(
	[BLOCK_COMMENT_PATTERN, COMMENT_PATTERN, REGEX_PATTERN, LITERAL_PATTERN, HERE_DOCUMENT_PATTERN]
		.map(({ source }) => source)
		.join("|"),
	"g",
)
const RUBY_EMBEDDED_TEXT_PATTERN = new RegExp(
	[RUBY_COMMENT_PATTERN, REGEX_PATTERN, LITERAL_PATTERN, RUBY_HERE_DOCUMENT_PATTERN]
		.map(({ source }) => source)
		.join("|"),
	"g",
)

/**
 * Returns a reader that says whether an offset is inside a literal, a regular expression or a comment. The offsets must
 * rise from call to call, so the reader advances through the literal ranges once.
 */
export function createLiteralRangeReader(searchedText: string, filePath: string): (textOffset: number) => boolean {
	const embeddedText = searchedText.matchAll(isRubyPath(filePath) ? RUBY_EMBEDDED_TEXT_PATTERN : EMBEDDED_TEXT_PATTERN)
	let currentLiteral: RegExpExecArray | undefined
	return (textOffset) => {
		// skip each literal that ends before the offset. after the last one nothing is inside a literal
		while (!currentLiteral || currentLiteral.index + currentLiteral[0].length <= textOffset) {
			currentLiteral = embeddedText.next().value
			if (!currentLiteral) {
				return false
			}
		}
		// distinguish a later literal from the one containing the setting
		return currentLiteral.index <= textOffset
	}
}
