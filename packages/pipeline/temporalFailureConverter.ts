// the failure converter that the Temporal data converter names by path, which the Worker bundles into the workflow
// code, so it imports nothing the workflow sandbox cannot load. it moves a failure's message and stack trace into a
// payload, which the payload codec encrypts
import { DefaultFailureConverter } from "@temporalio/common"

/**
 * The failure converter of every Temporal client, Worker, and workflow. Temporal loads it by this export's name.
 */
export const failureConverter = new DefaultFailureConverter({ encodeCommonAttributes: true })
