// share the attempt fields with storage and the benchmark
export const readerMetricKeys = [
	"parseWallMs",
	"peakResidentBytes",
	"filesParsed",
	"filesCompleted",
	"filesFailedToParse",
	"filesReused",
	"symbolsMapped",
	"importsResolved",
	"importsUnresolved",
] as const

// keep the weekly means, stored observations and benchmark fields aligned
export const inspectionReadKeys = ["snapshotMs", ...readerMetricKeys, "staticCheckCandidates", "staticCheckMs"] as const

// associate each timed workflow step with its stored duration
export const inspectionStepDurations: Readonly<Record<string, string>> = {
	pinInspectionCommitActivity: "pinMs",
	storeInspectionSnapshotActivity: "archiveMs",
	readInspectionContextActivity: "contextMs",
	findInspectionFindingsActivity: "finderMs",
	recheckInspectionFindingsActivity: "rechecksMs",
	compareInspectionFindingsActivity: "comparisonMs",
	updateInspectionFieldNotesActivity: "fieldNotesMs",
	writeInspectionFindingTitlesActivity: "titlesMs",
	rankInspectionFindingsActivity: "ranksMs",
	askInspectionRecordingPauseActivity: "recordingWaitMs",
	recordInspectionPodcastEpisodeWorkflow: "recordingChildMs",
	sendInspectionEmailActivity: "emailDeliveryMs",
	readInspectionTopicVideoStatusActivity: "videoWaitMs",
}
