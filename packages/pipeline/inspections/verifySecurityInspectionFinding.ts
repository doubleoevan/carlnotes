// code's check of a Security report's path evidence against the snapshot, with no model: its subject, who can reach the
// weakness, every control on it read, a committed credential's value, the secret values no stored text may hold, and
// each Security finding type's severity limit
import { type InspectionFindingSeverity, inspectionFindingSeverities } from "@carlnotes/contracts/inspectionFindings"
import { toSourceRootPath } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	FINDING_TYPE_SUBJECTS,
	type InspectionFindingType,
	type InspectionSubject,
} from "@carlnotes/contracts/inspections"
import { toFileLines, toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import {
	type CitedSite,
	type InspectionFindingReport,
	type SecurityFindingReport,
	toCitedSites,
} from "./inspectionFindingReports"
import { isPlainWordSecret } from "./namedSecrets"
import { findFileSecretValues, findSecretValues, hasSecretValue, redactSecretValues } from "./secretValues"
import type { VerificationRule } from "./verificationRules"
import type { InspectionFindingVerification } from "./verifyInspectionFinding"

// the subjects whose weakness starts at an untrusted source or a route, which a Security report cites first
const SECURITY_SOURCE_SUBJECTS = new Set<InspectionSubject>(["injection", "accessControl", "inputHandling"])

// a path in a test, a fixture, an example or a sample, and a provider key's test mode, each a test credential
const TEST_CREDENTIAL_PATH_PATTERN =
	/(^|\/)(?:tests?|__tests__|specs?|fixtures?|__fixtures__|examples?|samples?|mocks?|__mocks__)\/|\.(?:test|spec|example|sample)(?:\.[^/]*)?$/i
const TEST_MODE_SECRET_PATTERN = /^(?:sk|pk|rk)_test_/

/**
 * Returns the less severe of a Security report's severity and its finding type's limit. A credential's lines say
 * whether it is a test credential, which is low at most.
 */
export function toLimitedSecuritySeverity(
	findingType: InspectionFindingType,
	inspectionFindingSeverity: InspectionFindingSeverity,
	findingLines?: { filePath: string; linesText: string },
): InspectionFindingSeverity {
	const securityLimit = toSecuritySeverityLimit(findingType, findingLines)
	const isLimited =
		inspectionFindingSeverities.indexOf(inspectionFindingSeverity) < inspectionFindingSeverities.indexOf(securityLimit)
	return isLimited ? securityLimit : inspectionFindingSeverity
}

/**
 * Verifies a Security report's whole path: its subject, its cited lines, who can reach it, every control on it read,
 * and for a committed credential a value its lines hold. Every text the finding stores has the cited files' secret
 * values redacted, its severity stays within its limit, and only a public reach puts it on the hot path.
 */
export function verifySecurityInspectionFinding(
	securityFindingReport: InspectionFindingReport & Partial<SecurityFindingReport>,
	findingType: InspectionFindingType,
	inspectionSubject: InspectionSubject,
	snapshotFiles: Map<string, string>,
): InspectionFindingVerification {
	// the report's path evidence apart from the fields the finding stores
	const {
		pathSites = [],
		controlSites = [],
		reachability: findingReachability = "unknown",
		isEveryControlRead = false,
		...reportFields
	} = securityFindingReport
	const evidenceRefusal = toSecurityEvidenceRefusal({
		findingType,
		subject: inspectionSubject,
		reachability: findingReachability,
		isEveryControlRead,
		pathSites,
	})
	if (evidenceRefusal) {
		return { status: "refused", ...evidenceRefusal }
	}

	// every cited line is a nonempty line of the snapshot
	const { filePath, symbolName, startLine, endLine } = reportFields
	const focusSite = { path: filePath, line: reportFields.focusLine }
	const citedSites = toCitedSites([focusSite, ...pathSites, ...controlSites], snapshotFiles)
	if (!citedSites) {
		return { status: "refused", reason: "Cite nonempty lines in the snapshot", failedRule: "emptyCitation" }
	}

	// the secret values of every cited file, which no stored text or symbol name may hold
	const secretValues = findFileSecretValues(
		snapshotFiles,
		citedSites.map(({ path: citedPath }) => citedPath),
	)

	// a committed credential needs a value in its lines. some values count only in a file of their type
	const linesText = toFileLines(snapshotFiles.get(filePath) ?? "")
		.slice(startLine - 1, endLine)
		.join("\n")
	const hasCredential =
		secretValues.some((secretValue) => hasSecretValue(linesText, secretValue)) || findSecretValues(linesText).length > 0

	// refuse a report of a committed credential whose lines hold none
	if (findingType === "hardcodedSecret" && !hasCredential) {
		const refusalReason = `lines ${startLine} to ${endLine} hold no credential value. A placeholder, an example value or an environment variable is no finding`
		return { status: "refused", reason: refusalReason, failedRule: "missingCredentialValue" }
	}

	// name the variable and never the value. a password such as admin is a word that a name can have too
	if (secretValues.some((secretValue) => !isPlainWordSecret(secretValue) && symbolName.includes(secretValue))) {
		return {
			status: "refused",
			reason: "Name the variable or the function as symbolName, never the value",
			failedRule: "secretInSymbolName",
		}
	}

	// the finding with its secret values redacted, counted by its distinct source, hop and sink sites
	const inspectionFindingFingerprint = toInspectionFindingFingerprint({
		inspectionKind: "security",
		filePath,
		symbolName,
		findingType,
	})
	const pathSiteCount = toCitedSites([focusSite, ...pathSites], snapshotFiles)?.length ?? 1
	const { fixSketch } = reportFields
	return {
		status: "verified",
		inspectionFinding: {
			...reportFields,
			findingType,
			subject: inspectionSubject,
			mechanism: redactSecretValues(reportFields.mechanism, secretValues),
			fix: redactSecretValues(reportFields.fix, secretValues),
			fixSketch: fixSketch ? redactSecretValues(fixSketch, secretValues) : null,
			fingerprint: inspectionFindingFingerprint,
			severity: toLimitedSecuritySeverity(findingType, reportFields.severity, { filePath, linesText }),
			isOnHotPath: findingReachability === "public",
			affectedSites: pathSiteCount,
			qualityEvidence: { sites: citedSites, pathSiteCount },
		},
	}
}

// the reason a Security report's path evidence proves nothing with its failed rule, or null if it may stand: a subject of
// another type, an unknown reach, an unread control, or an input weakness with no cited source or route
function toSecurityEvidenceRefusal({
	findingType,
	subject: inspectionSubject,
	reachability: findingReachability,
	isEveryControlRead,
	pathSites,
}: {
	findingType: InspectionFindingType
	subject: InspectionSubject
	reachability: SecurityFindingReport["reachability"]
	isEveryControlRead: boolean
	pathSites: CitedSite[]
}): { reason: string; failedRule: VerificationRule } | null {
	// the subject is the finding type's own
	if (FINDING_TYPE_SUBJECTS[findingType] !== inspectionSubject) {
		return { reason: "Wrong Security subject for type", failedRule: "wrongSubject" }
	}

	// an unknown reach or an unread control cannot show the weakness
	if (findingReachability === "unknown") {
		return {
			reason: "Report nothing if no external entry point that reaches the weakness was read",
			failedRule: "unknownReachability",
		}
	}
	if (!isEveryControlRead) {
		return {
			reason: "Report nothing while a control that could block the path is unread. Name it in riskPlaces",
			failedRule: "unreadControl",
		}
	}

	// an input weakness cites its untrusted source or its route first
	if (SECURITY_SOURCE_SUBJECTS.has(inspectionSubject) && !pathSites.length) {
		return {
			reason: "Cite the untrusted source or the route first in pathSites, then each hop and the sink",
			failedRule: "missingPathSource",
		}
	}
	return null
}

// a Security finding type's most severe level: low for a test or example credential, medium for a regular expression
// denial of service, high for Cryptography and Configuration, and critical for the rest
function toSecuritySeverityLimit(
	findingType: InspectionFindingType,
	findingLines?: { filePath: string; linesText: string },
): InspectionFindingSeverity {
	// a credential's limit depends on where it is and what its lines hold
	const inspectionSubject = FINDING_TYPE_SUBJECTS[findingType]
	if (inspectionSubject === "secrets" && findingLines && isTestCredential(findingLines)) {
		return "low"
	}

	// the finding type's or the subject's own limit
	if (findingType === "regexDenialOfService") {
		return "medium"
	}
	return inspectionSubject === "cryptography" || inspectionSubject === "configuration" ? "high" : "critical"
}

// whether a credential is a test or example one: in a test, fixture, example or sample path, or every value its lines
// hold in a provider's test mode. a package below a Java or Kotlin source root is no such path
function isTestCredential({ filePath, linesText }: { filePath: string; linesText: string }): boolean {
	const secretValues = findSecretValues(linesText, filePath)
	return (
		TEST_CREDENTIAL_PATH_PATTERN.test(toSourceRootPath(filePath)) ||
		(secretValues.length > 0 && secretValues.every((secretValue) => TEST_MODE_SECRET_PATTERN.test(secretValue)))
	)
}
