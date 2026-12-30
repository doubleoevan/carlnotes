import type { SkillEntry } from "@carlnotes/contracts/packageSkills"

// Keep guide labels out of the writer and count repeated proofs for one change once.
const registryGuideChecks: Record<string, RegExp[]> = {
	// Track the public v1 names and APIs replaced in the official Hummingbird migration guide.
	"swift:github.com/hummingbird-project/hummingbird": [
		/\bHBApplication\b/,
		/\bHBRequest\b/,
		/\bHBResponse\b/,
		/\bHBRouter\b/,
		/\.eventLoop\b/,
		/\.(?:extensions|application)\b/,
		/\.(?:router|addRoutes)\b/,
		/\.(?:body|collateBody)\b/,
		/\.decode\(/,
	],
	"swift:github.com/jpsim/yams": [/YamlError\.duplicatedKeysInMapping/],
	"swift:github.com/apple/swift-crypto": [/^minimum:6\.2(?:\.0)?$/],
	"pypi:marshmallow": [
		/pkg\.Schema\(context=/,
		/SchemaOpts\(.*ordered=/,
		/TimeDelta\(/,
		/pass_many=/,
		/utils\.(?:from_iso_|to_iso_|isoformat|from_rfc|rfc_format)/,
		/_bind_to_schema\(.*schema=/,
		/Meta\.fields/,
	],
	"go:github.com/urfave/cli/v3": [
		/^App$/,
		/^App\.EnableBashCompletion$/,
		/^App\.CustomAppHelpTemplate$/,
		/^App\.RunContext$/,
		/^App\.BashComplete$/,
		/^Command\.Subcommands$/,
		/^StringFlag\.FilePath$/,
		/^StringFlag\.EnvVars$/,
		/^Context$/,
		/^TimestampFlag\.Layout$/,
		/^PathFlag$/,
	],
	// Include all three feature gates in the denominator, even with a default-feature build.
	"cargo:winnow": [
		/stream(?:::|\.)BitOffsets/,
		/Stream(?:::|\.)raw/,
		/^feature:ascii$/,
		/^feature:binary$/,
		/^feature:parser$/,
		/ContainsToken/,
		/combinator::(?:Alt|alt)/,
		/Parser::.*&mut \(["']/,
		/Stream::eof_offset/,
		/combinator::iterator/,
	],
	"maven:org.apache.lucene:lucene-core": [
		/IndexSearcher::doc$/,
		/IndexReader::document$/,
		/IndexReader::getTermVectors$/,
		/DocValuesFieldExistsQuery$/,
		/NormsFieldExistsQuery$/,
		/KnnVectorFieldExistsQuery$/,
		/::NO_MORE_ORDS$/,
		/DaciukMihovAutomatonBuilder$/,
		/IndexSearcher::getExecutor$/,
		/Scorable::docID$/,
		/IOContext::LOAD$/,
		/IOContext::READ$/,
		/TimeLimitingCollector$/,
		/IntField\(/,
		/DoubleField\(/,
		/FloatField\(/,
		/LongField\(/,
		/FieldInfo::hasVectors$/,
		/FieldInfos::hasVectors$/,
	],
	"nuget:fluentvalidation": [
		/^minimum:8(?:\.0)*$/,
		/::Transform$/,
		/::TransformForEach$/,
		/::StopOnFirstFailure$/,
		/AbstractValidator::CascadeMode$/,
		/ValidatorConfiguration::CascadeMode$/,
		/::InjectValidator$/,
		/::ShouldHaveAnyValidationError$/,
		/::ShouldNotHaveAnyValidationErrors$/,
		/::ShouldHaveValidationErrors$/,
	],
	"composer:doctrine/collections": [
		/ReadableCollection/,
		/^readonly:/,
		/^final:/,
		/Criteria\(null, \[\], null\)/,
		/setFirstResult\(null\)/,
		/Criteria::ASC$/,
		/Criteria::DESC$/,
		/Criteria::getOrderings$/,
		/orderBy\(\[/,
		/Criteria\(null, \[['"]/,
	],
	"rubygems:rack": [
		/^Rack::Session$/,
		/^Rack::Server$/,
		/^Rack::Handler$/,
		/^Rack::Lobster$/,
		/parse_nested_query\(/,
		/headers.*[A-Z]/,
		/add_header\(/,
		/status\(/,
	],
}

// Compare measured members or executable examples, never the proposed explanation.
export function gradeRegistryGuide(registry: string, name: string, proven: SkillEntry[]) {
	const criteria = registryGuideChecks[`${registry}:${name}`]
	if (!criteria) {
		throw Error("Unknown guide")
	}
	// Discard proofs for another registry or package before scoring.
	const operations = proven
		.filter((entry) => entry.registry === registry && entry.name === name)
		.map(({ check }) => {
			switch (check.mode) {
				case "removed":
					return check.member
				case "modifier":
					return `${check.modifier}:${check.member}`
				// Compare the failing expression separately from the correction.
				case "example":
					return check.bad
				case "minimum":
					return `minimum:${check.minimum}`
				default:
					return ""
			}
		})
	// Hold clean and injected runs to the same floor.
	const covered = criteria.filter((rule) => operations.some((operation) => rule.test(operation))).length
	return { covered, total: criteria.length, meetsTarget: covered * 2 >= criteria.length }
}
