// the Inspection start's failure tests. a rejected reservation or a workflow that does not start fails the row
// and frees the Topic. a start that Temporal may have seen keeps its row and its reservation
import { expect, spyOn, test } from "bun:test"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import * as temporalClient from "../temporalClient"
import {
	OWNER_ID,
	releaseSpy,
	reserveSpy,
	startManual,
	stubbedTables,
	stubInspectionStartForEachTest,
	unreservedSpy,
	workflowSpy,
} from "./startInspectionTestFixtures"

// the stubbed connection pool and spies before each test, put back after it
stubInspectionStartForEachTest()

test("a rejected reservation keeps the owner’s remaining Budget private", async () => {
	// Reject the hold without comparing it to a different payer's balance.
	reserveSpy.mockResolvedValue("rejected")
	unreservedSpy.mockResolvedValue(7800)
	expect(await startManual()).toEqual({ status: "refused", refusal: "short" })
	expect(unreservedSpy).toHaveBeenCalledWith(OWNER_ID)
	expect(stubbedTables.inspectionRows).toMatchObject([{ status: "failed", failureReason: "reservationRejected" }])
	expect(workflowSpy).not.toHaveBeenCalled()
})

test("a workflow that does not start fails the row and releases the reservation", async () => {
	// Temporal refuses the start
	quietErrorReports()
	workflowSpy.mockRejectedValue(new Error("temporal unavailable"))
	expect(await startManual()).toEqual({ status: "unavailable" })
	const [failedRow] = stubbedTables.inspectionRows
	expect(failedRow).toMatchObject({ status: "failed", failureReason: "workflowStartFailed" })
	expect(releaseSpy).toHaveBeenCalledWith({ userId: OWNER_ID, reservationId: `inspection-${failedRow?.id}` })
})

test("a reservation error frees the Topic before any workflow starts", async () => {
	quietErrorReports()
	reserveSpy.mockRejectedValue(new Error("reservation timed out"))
	expect(await startManual()).toEqual({ status: "unavailable" })
	expect(stubbedTables.inspectionRows).toMatchObject([{ status: "failed", failureReason: "reservationRejected" }])
	expect(releaseSpy).toHaveBeenCalledTimes(1)
	expect(workflowSpy).not.toHaveBeenCalled()
})

test("a lost start response preserves the running workflow and its reservation", async () => {
	quietErrorReports()
	workflowSpy.mockRejectedValue(new Error("deadline exceeded"))
	spyOn(temporalClient, "readWorkflowStatus").mockResolvedValue("RUNNING")
	expect(await startManual()).toMatchObject({ status: "started" })
	expect(stubbedTables.inspectionRows).toMatchObject([{ status: "running" }])
	expect(releaseSpy).not.toHaveBeenCalled()
})

test("a deadline before Temporal sees the start keeps the reservation for reconciliation", async () => {
	quietErrorReports()
	workflowSpy.mockRejectedValue(new Error("deadline exceeded"))
	spyOn(temporalClient, "isTemporalTransportFailure").mockReturnValue(true)
	expect(await startManual()).toEqual({ status: "unavailable" })
	expect(stubbedTables.inspectionRows).toMatchObject([{ status: "running" }])
	expect(releaseSpy).not.toHaveBeenCalled()
})
