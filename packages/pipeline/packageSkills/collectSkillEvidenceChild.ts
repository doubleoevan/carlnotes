// the child process that collects one job's guide sections for its parent, which collectSkillEvidenceProcess.ts starts
import { endWithParentOnly } from "@carlnotes/server/childProcessRequest"
import { collectSkillEvidence, type SkillEvidenceRequest } from "./collectSkillEvidence"

// collect what the parent asks for and reply with it, or with the reason the collection failed
process.on("message", async (skillEvidenceRequest: SkillEvidenceRequest) => {
	try {
		process.send?.({ status: "collected", skillJobEvidence: await collectSkillEvidence(skillEvidenceRequest) })
	} catch (error) {
		process.send?.({ status: "failed", reason: error instanceof Error ? error.message : String(error) })
	}
})

// tell the parent that it can send its request
endWithParentOnly()
process.send?.({ status: "ready" })
