import { DEFAULT_INSPECTION_MODEL, type InspectionKind, type InspectionModel } from "./enums"

// the Performance inspection's finding types, a closed list
const performanceFindingTypes = [
	"nPlusOneQuery",
	"unboundedQuery",
	"synchronousIoOnHotPath",
	"unboundedFanOut",
	"unboundedModelSpend",
	"modelCallWithoutDeadline",
	"unboundedModelConcurrency",
	"longModelWorkWithoutCheckpoint",
	"uncachedRepeatedPrompt",
	"unboundedModelContext",
	"sharedWorkerPool",
	"unwatchedQueue",
	"deployInterruptsLongWork",
] as const

// the Quality checks share one type for a module’s naming and comment evidence
const qualityFindingTypes = [
	"duplicateLogic",
	"duplicateContract",
	"duplicateValue",
	"duplicateUi",
	"duplicateSetup",
	"deadCode",
	"unusedDependency",
	"unnecessaryPassThroughLayer",
	"obsoleteCode",
	"parallelImplementations",
	"layoutDrift",
	"crossedModuleBoundary",
	"importCycle",
	"mixedResponsibilities",
	"misplacedCode",
	"fragmentedRead",
	"moduleNamingAndComments",
	"inconsistentOperation",
	"competingPatterns",
	"unsafeType",
	"brokenWrittenRule",
	"staleDocumentation",
	"missingOrStaleRootAgentGuidance",
	"missingModuleAgentGuidance",
	"conflictingAgentGuidance",
	"missingOrBrokenCommand",
	"undocumentedDomainVocabulary",
	"unclearEntryPointOrUntypedBoundary",
] as const
const qualitySubjects = [
	"duplication",
	"cleanup",
	"structure",
	"namingAndComments",
	"consistency",
	"conventions",
	"agentReadiness",
] as const

// the Security inspection's finding types, a closed list of defensive weaknesses
const securityFindingTypes = [
	"queryInjection",
	"commandInjection",
	"codeInjection",
	"crossSiteScripting",
	"missingAuthorization",
	"insecureDirectObjectReference",
	"privilegeEscalation",
	"brokenAuthentication",
	"crossSiteRequestForgery",
	"hardcodedSecret",
	"secretExposure",
	"pathTraversal",
	"serverSideRequestForgery",
	"unsafeDeserialization",
	"openRedirect",
	"unrestrictedFileUpload",
	"prototypePollution",
	"regexDenialOfService",
	"weakPasswordHashing",
	"insecureRandomness",
	"brokenCryptography",
	"disabledCertificateVerification",
	"permissiveCors",
	"insecureCookie",
	"debugExposure",
	"insecureDefault",
] as const
const securitySubjects = [
	"injection",
	"accessControl",
	"secrets",
	"inputHandling",
	"cryptography",
	"configuration",
] as const

// every inspection kind's finding types
export const inspectionFindingTypes = [
	...performanceFindingTypes,
	...qualityFindingTypes,
	...securityFindingTypes,
	"adopt",
	"replace",
	"adoptPackageFeature",
	"replacePackage",
	"reviewPackageChange",
] as const
export type InspectionFindingType = (typeof inspectionFindingTypes)[number]

// the subjects graded only when the snapshot contains an applicable operation
export const performanceControlSubjects = ["aiCalls", "capacityAndDeploys"] as const

/**
 * Checks whether a Performance subject requires a model call, worker, queue or release candidate.
 */
export function isPerformanceControlSubject(
	subject: string | undefined,
): subject is (typeof performanceControlSubjects)[number] {
	return performanceControlSubjects.some((candidate) => candidate === subject)
}

// the Performance inspection's subjects, the parts of a codebase that its report card grades
const performanceSubjects = [
	"databaseQueries",
	"hotPathIo",
	"memoryAndAllocation",
	"frontendRenderingAndBundle",
	"concurrencyAndJobs",
	...performanceControlSubjects,
] as const

// every inspection kind's subjects
export const inspectionSubjects = [
	...performanceSubjects,
	...qualitySubjects,
	"stackHealth",
	...securitySubjects,
] as const
export type InspectionSubject = (typeof inspectionSubjects)[number]

// each subject's name, as the report card shows it
export const INSPECTION_SUBJECT_NAMES: Record<InspectionSubject, string> = {
	stackHealth: "Stack health",
	databaseQueries: "Database queries",
	duplication: "Duplication",
	cleanup: "Cleanup",
	structure: "Structure",
	namingAndComments: "Naming and comments",
	consistency: "Consistency",
	conventions: "Conventions",
	agentReadiness: "Agent readiness",

	hotPathIo: "Hot-path I/O",
	memoryAndAllocation: "Memory and allocation",
	frontendRenderingAndBundle: "Frontend rendering and bundle",
	concurrencyAndJobs: "Concurrency and jobs",
	aiCalls: "AI guardrails",
	capacityAndDeploys: "Worker reliability",

	injection: "Injection",
	accessControl: "Access control",
	secrets: "Secrets in code",
	inputHandling: "Input handling",
	cryptography: "Cryptography",
	configuration: "Configuration",
}

// the subject of a stored finding that no report gave one, by its finding type
export const FINDING_TYPE_SUBJECTS: Record<InspectionFindingType, InspectionSubject> = {
	adopt: "stackHealth",
	replace: "stackHealth",
	adoptPackageFeature: "stackHealth",
	replacePackage: "stackHealth",
	reviewPackageChange: "stackHealth",
	nPlusOneQuery: "databaseQueries",
	duplicateLogic: "duplication",
	duplicateContract: "duplication",
	duplicateValue: "duplication",
	duplicateUi: "duplication",
	duplicateSetup: "duplication",
	deadCode: "cleanup",
	unusedDependency: "cleanup",
	unnecessaryPassThroughLayer: "cleanup",
	obsoleteCode: "cleanup",
	parallelImplementations: "cleanup",
	layoutDrift: "structure",
	crossedModuleBoundary: "structure",
	importCycle: "structure",
	mixedResponsibilities: "structure",
	misplacedCode: "structure",
	fragmentedRead: "structure",
	moduleNamingAndComments: "namingAndComments",
	inconsistentOperation: "consistency",
	competingPatterns: "consistency",
	unsafeType: "consistency",
	brokenWrittenRule: "conventions",
	staleDocumentation: "conventions",
	missingOrStaleRootAgentGuidance: "agentReadiness",
	missingModuleAgentGuidance: "agentReadiness",
	conflictingAgentGuidance: "agentReadiness",
	missingOrBrokenCommand: "agentReadiness",
	undocumentedDomainVocabulary: "agentReadiness",
	unclearEntryPointOrUntypedBoundary: "agentReadiness",

	unboundedQuery: "databaseQueries",
	synchronousIoOnHotPath: "hotPathIo",
	unboundedFanOut: "concurrencyAndJobs",
	unboundedModelSpend: "aiCalls",
	modelCallWithoutDeadline: "aiCalls",
	unboundedModelConcurrency: "aiCalls",
	longModelWorkWithoutCheckpoint: "aiCalls",
	uncachedRepeatedPrompt: "aiCalls",
	unboundedModelContext: "aiCalls",
	sharedWorkerPool: "capacityAndDeploys",
	unwatchedQueue: "capacityAndDeploys",
	deployInterruptsLongWork: "capacityAndDeploys",

	queryInjection: "injection",
	commandInjection: "injection",
	codeInjection: "injection",
	crossSiteScripting: "injection",
	missingAuthorization: "accessControl",
	insecureDirectObjectReference: "accessControl",
	privilegeEscalation: "accessControl",
	brokenAuthentication: "accessControl",
	crossSiteRequestForgery: "accessControl",
	hardcodedSecret: "secrets",
	secretExposure: "secrets",
	pathTraversal: "inputHandling",
	serverSideRequestForgery: "inputHandling",
	unsafeDeserialization: "inputHandling",
	openRedirect: "inputHandling",
	unrestrictedFileUpload: "inputHandling",
	prototypePollution: "inputHandling",
	regexDenialOfService: "inputHandling",
	weakPasswordHashing: "cryptography",
	insecureRandomness: "cryptography",
	brokenCryptography: "cryptography",
	disabledCertificateVerification: "cryptography",
	permissiveCors: "configuration",
	insecureCookie: "configuration",
	debugExposure: "configuration",
	insecureDefault: "configuration",
}

/**
 * Returns the reported subject or the type’s default for an older Inspection Finding.
 */
export function toInspectionFindingSubject({
	subject,
	findingType,
}: {
	subject?: InspectionSubject | null
	findingType: InspectionFindingType
}): InspectionSubject {
	return subject ?? FINDING_TYPE_SUBJECTS[findingType]
}

// the Fix Prompt shapes, each an order of steps. a later inspection kind adds a shape, and no column
const fixPromptShapes = ["measureFirst", "quality", "adoptPackageFeature", "planPackageMigration", "testFirst"] as const
export type FixPromptShape = (typeof fixPromptShapes)[number]

// one Fix Prompt case of an inspection kind: the shape of its steps
type FixPromptCase = { shape: FixPromptShape }

// one inspection kind's constants. a later kind adds an entry, and no rule that names Performance's numbers changes
export type InspectionKindConstants = {
	// how many days apart its scheduled Inspections are. 28 or more is monthly, on the first scheduled weekday
	frequencyDays: number
	findingTypes: readonly InspectionFindingType[]
	subjects: readonly InspectionSubject[]
	// the finding pass's spend limit in cents, and its step limit, where null means none
	passCentLimit: number
	passStepLimit: number | null
	// the input tokens at which the finding pass compacts its context
	compactionTriggerTokens: number
	// the spend limit of the architecture read and the rechecks together, in cents
	architectureAndRecheckCentLimit: number
	// the estimate of a Topic with no succeeded Inspection: fixed cents and cents a megabyte of inspectable text
	defaultEstimateFixedCents: number
	defaultEstimateCentsPerMegabyte: number
	// the architecture chapter's length in minutes
	architectureMinutes: { min: number; max: number }
	fixPromptCases: Record<"default", FixPromptCase>
}

// the constants of each inspection kind
export const INSPECTION_KINDS: Record<InspectionKind, InspectionKindConstants> = {
	upgrades: {
		frequencyDays: 7,
		findingTypes: ["adoptPackageFeature", "replacePackage", "reviewPackageChange"],
		subjects: ["stackHealth"],
		passCentLimit: 50000,
		passStepLimit: null,
		compactionTriggerTokens: 300000,
		architectureAndRecheckCentLimit: 1500,
		defaultEstimateFixedCents: 900,
		// dependency resolution and call-site searches run locally. the model ranks a bounded shortlist
		defaultEstimateCentsPerMegabyte: 0,
		architectureMinutes: { min: 0.25, max: 1 },
		fixPromptCases: { default: { shape: "adoptPackageFeature" } },
	},
	performance: {
		frequencyDays: 30,
		findingTypes: performanceFindingTypes,
		subjects: performanceSubjects,
		passCentLimit: 50_000,
		passStepLimit: null,
		compactionTriggerTokens: 300_000,
		// Keep an additional $5 for accuracy checks and stored fix guidance on top of the recheck allowance.
		architectureAndRecheckCentLimit: 1_500,
		defaultEstimateFixedCents: 900,
		defaultEstimateCentsPerMegabyte: 1_200,
		architectureMinutes: { min: 3, max: 5 },
		fixPromptCases: { default: { shape: "measureFirst" } },
	},
	quality: {
		frequencyDays: 30,
		findingTypes: qualityFindingTypes,
		subjects: qualitySubjects,
		passCentLimit: 50_000,
		passStepLimit: null,
		compactionTriggerTokens: 300_000,
		// Keep an additional $5 for accuracy checks and stored fix guidance on top of the recheck allowance.
		architectureAndRecheckCentLimit: 1_500,
		defaultEstimateFixedCents: 900,
		defaultEstimateCentsPerMegabyte: 1_200,
		architectureMinutes: { min: 3, max: 5 },
		fixPromptCases: { default: { shape: "quality" } },
	},
	security: {
		frequencyDays: 30,
		findingTypes: securityFindingTypes,
		subjects: securitySubjects,
		passCentLimit: 50_000,
		passStepLimit: null,
		compactionTriggerTokens: 300_000,
		// Keep an additional $5 for accuracy checks and stored fix guidance on top of the recheck allowance.
		architectureAndRecheckCentLimit: 1_500,
		defaultEstimateFixedCents: 900,
		defaultEstimateCentsPerMegabyte: 1_200,
		architectureMinutes: { min: 3, max: 5 },
		fixPromptCases: { default: { shape: "testFirst" } },
	},
}

/** Keep an older player's label readable when a newer inspection kind arrives. */
export function toInspectionBadgeLabel(kind?: InspectionKind | "unknown" | null): string | undefined {
	return kind === "unknown" ? "Inspection" : kind ? INSPECTION_KIND_NAMES[kind] : undefined
}

export const INSPECTION_KIND_NAMES: Record<InspectionKind, string> = {
	performance: "Performance",
	quality: "Code Quality",
	upgrades: "Tech Stack",
	security: "Security",
}

// every inspection estimate is at least this many cents, above what the smallest repositories' runs cost
export const MIN_INSPECTION_ESTIMATE_CENTS = 500

// what an Inspection's reservation holds from its recording stage on, for its podcast episode of up to 30 finding
// chapters and its topic video
export const INSPECTION_RECORDING_RESERVATION_CENTS = 1_500

// An inspection episode narrates at most this many findings.
export const INSPECTION_TOP_FINDING_COUNT = 30

// the inspection size limit, against abuse alone, and the sum of every blob in a tree that a create refuses and a pin
// pauses at
export const INSPECTION_SIZE_LIMIT_BYTES = 50_000_000
export const INSPECTION_TREE_LIMIT_BYTES = 1_000_000_000

// a megabyte as the picker shows it
const BYTES_PER_MEGABYTE = 1_000_000

/**
 * Returns a byte count in megabytes of 1,000,000 bytes to one decimal, as "12.4 MB".
 */
export function toMegabyteText(bytes: number): string {
	return `${(bytes / BYTES_PER_MEGABYTE).toFixed(1)} MB`
}

/**
 * Returns a measured size against the inspection size limit, as "12.4 MB of 50.0 MB".
 */
export function toInspectionSizeText(bytes: number): string {
	return `${toMegabyteText(bytes)} of ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)}`
}

/**
 * Returns the most an Inspection of a kind reserves at its start: its finding pass's limit, its architecture read's and
 * rechecks' limit, and its recording's reservation.
 */
export function toInspectionReservationCents(inspectionKind: InspectionKind): number {
	const { passCentLimit, architectureAndRecheckCentLimit } = INSPECTION_KINDS[inspectionKind]
	return passCentLimit + architectureAndRecheckCentLimit + INSPECTION_RECORDING_RESERVATION_CENTS
}

/**
 * Returns what an Inspection's reservation keeps back from its finding pass: the limit its architecture read and its
 * rechecks share, and its recording's cents.
 */
export function toInspectionKeptCents(inspectionKind: InspectionKind): number {
	return INSPECTION_KINDS[inspectionKind].architectureAndRecheckCentLimit + INSPECTION_RECORDING_RESERVATION_CENTS
}

/**
 * Returns the unreserved budget an Inspection needs to start: its estimate, and never less than what its reservation
 * keeps back with the minimum estimate left for its finding pass.
 */
export function toInspectionStartCents(inspectionKind: InspectionKind, estimateCents: number): number {
	return Math.max(estimateCents, toInspectionKeptCents(inspectionKind) + MIN_INSPECTION_ESTIMATE_CENTS)
}

// Fable and Astra share the same base rates. Opus costs half as much and Sol costs a quarter
const INSPECTION_MODEL_COST_RATIO: Record<InspectionModel, number> = {
	anthropicPremium: 1,
	anthropicStandard: 0.5,
	openaiPremium: 1,
	openaiStandard: 0.25,
}

/**
 * Returns the estimate in cents of a Topic with no succeeded Inspection, from its kind and its inspectable bytes,
 * rounded up to a cent and never under the minimum.
 */
export function toDefaultInspectionEstimateCents(
	inspectionKind: InspectionKind,
	inspectableBytes: number,
	inspectionModel: InspectionModel = DEFAULT_INSPECTION_MODEL,
): number {
	// scale the variable cost by each model’s input and output rates. fixed work and the minimum stay the same
	const { defaultEstimateFixedCents, defaultEstimateCentsPerMegabyte } = INSPECTION_KINDS[inspectionKind]
	// Tech Stack scales only the allowance above the minimum. subsequent estimates use actual Topic costs
	const aiModelCostRatio = INSPECTION_MODEL_COST_RATIO[inspectionModel]
	if (inspectionKind === "upgrades") {
		return (
			MIN_INSPECTION_ESTIMATE_CENTS +
			Math.ceil((defaultEstimateFixedCents - MIN_INSPECTION_ESTIMATE_CENTS) * aiModelCostRatio)
		)
	}

	// source inspections scale with the selected workspaces
	const centsPerMegabyte = defaultEstimateCentsPerMegabyte * aiModelCostRatio
	const cents = defaultEstimateFixedCents + (centsPerMegabyte * inspectableBytes) / BYTES_PER_MEGABYTE
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(cents))
}
