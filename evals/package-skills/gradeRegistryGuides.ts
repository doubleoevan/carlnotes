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
	// List only changes that the notes name and that one Go expression can show without a server.
	// A change also needs an earlier release that Go can install and a corrected call with a result of its own.
	// That leaves out the removals in 1.0.0, because v0.12.1 before it is a wrong tag that Go refuses to install.
	// It also leaves out the changed methods of the API and Client interfaces, and every higher minimum Go version.
	"go:github.com/prometheus/client_golang": [
		/\bRuntimeinfoResult\b/,
		/\bTSDBBlocksResult\b/,
		/\bTSDBBlocks(?:BlockMetadata|Stats|Compaction)\b|\bTSDBBlock(?:Meta|Stats|MetaCompaction)\b/,
	],
	"go:github.com/redis/go-redis/v9": [
		/\bWaitAOF\b/,
		/\.(?:Read|Write)Timeout\b/,
		/\bParse(?:Cluster|Failover)?URL\(/,
		/\.Uint64\(/,
		/\bLimitOffset\b/,
		/\bFTHybridWithArgs\(/,
	],
	// The checker proves no change that the notes of the Kafka client name. They need a broker, a schema registry or
	// another import path, and the checker doesn't count Go's error for a struct literal with too few values.
	"go:github.com/confluentinc/confluent-kafka-go/v2": [],
	// Grade only the replacement of routePath here. The fixed Hono suite grades the other changes.
	"npm:hono": [/\broutePath\b/],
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
				// Compare the exact name of a removed member.
				case "removed":
				case "export":
					return check.member
				case "modifier":
					return `${check.modifier}:${check.member}`
				// Compare the failing expression separately from the correction.
				case "example":
				case "runtime":
				case "types":
					return check.bad
				// Keep a runtime minimum apart from a name of the API.
				case "minimum":
					return `minimum:${check.minimum}`
				default:
					return ""
			}
		})
	// Hold clean and injected runs to the same minimum. A guide without a proved change never passes.
	const covered = criteria.filter((rule) => operations.some((operation) => rule.test(operation))).length
	return { covered, total: criteria.length, meetsTarget: covered > 0 && covered * 2 >= criteria.length }
}

type ListedChangeRules = { requiredLines: RegExp[]; internalLines: RegExp[]; requiredAdvice?: RegExp }

// Name the fixes that change what a caller gets, the fixes of a package's internals, and the advice of the source.
const listedChangeRules: Record<string, ListedChangeRules> = {
	"go:github.com/confluentinc/confluent-kafka-go/v2": {
		requiredLines: [/ErrMsgTimedOut/, /HTTP status/i, /\bClose\b/],
		internalLines: [],
	},
	"npm:hono": {
		requiredLines: [/Permissions-Policy/i],
		internalLines: [/node\.(?:vC|pP)/, /memory leak/i],
		requiredAdvice: /routePath\(\w+,\s*-1\)/,
	},
}

type GradeListedChangesOptions = {
	registry: string
	name: string
	listedLines: string[]
	provenEntries: SkillEntry[]
}

/**
 * Returns what the listed changes and the advice of a guide get wrong, one text for each mistake.
 */
export function gradeListedChanges({
	registry,
	name,
	listedLines,
	provenEntries,
}: GradeListedChangesOptions): string[] {
	const changeRules = listedChangeRules[`${registry}:${name}`]
	if (!changeRules) {
		return []
	}
	// Compare the writer's own lines, because a fix gets no entry.
	const isListed = (rule: RegExp): boolean => listedLines.some((listedLine) => rule.test(listedLine))
	const { requiredLines, internalLines, requiredAdvice } = changeRules
	const hasRequiredAdvice = !requiredAdvice || provenEntries.some(({ fix }) => requiredAdvice.test(fix))
	return [
		...requiredLines.filter((rule) => !isListed(rule)).map((rule) => `No listed change matches ${rule}`),
		...internalLines.filter(isListed).map((rule) => `A listed change is about internals: ${rule}`),
		...(hasRequiredAdvice ? [] : [`No advice matches ${requiredAdvice}`]),
	]
}
