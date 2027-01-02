import { db } from "@carlnotes/db"
import { and, asc, eq, type InferColumnsDataTypes, type SQL, sql } from "drizzle-orm"
import type { PgColumn, PgTable, PgUpdateSetSource } from "drizzle-orm/pg-core"
import { REAP_BATCH_SIZE, type RestartOutcome, type StaleRow, toCreatedStaleRow, toStartedBeforeFilter } from "./reaper"

type RestartedTable = PgTable & { id: PgColumn; status: PgColumn; restartedAt: PgColumn }

type LoadCreatedStaleRowsOptions<ExtraColumns extends Record<string, PgColumn>> = {
	table: RestartedTable & { createdAt: PgColumn }
	status: string
	filter?: SQL
	toWorkflowId: (workId: string) => string
	startedBefore: Date
	extraColumns?: ExtraColumns
}

// Select the oldest eligible rows using the status required by the partial index.
export async function loadCreatedStaleRows<ExtraColumns extends Record<string, PgColumn> = Record<never, PgColumn>>({
	table,
	status,
	filter,
	toWorkflowId,
	startedBefore,
	extraColumns,
}: LoadCreatedStaleRowsOptions<ExtraColumns>): Promise<(StaleRow & ExtraRowData<ExtraColumns>)[]> {
	const createdRows = await db
		.select({ id: table.id, ...extraColumns, createdAt: table.createdAt, restartedAt: table.restartedAt })
		.from(table)
		.where(
			and(
				sql`${table.status} = ${sql.raw(`'${status}'`)}`,
				filter,
				toStartedBeforeFilter(table.restartedAt, table.createdAt, startedBefore),
			),
		)
		.orderBy(asc(table.createdAt))
		.limit(REAP_BATCH_SIZE)

	// Keep extra columns available to the restart handler.
	return (createdRows as CreatedStaleRowData<ExtraColumns>[]).map(
		({ id: workId, createdAt, restartedAt, ...extraRow }) => ({
			...extraRow,
			...toCreatedStaleRow({ id: workId, createdAt, restartedAt, workflowId: toWorkflowId(workId) }),
		}),
	)
}

type CreatedStaleRowData<ExtraColumns extends Record<string, PgColumn>> = {
	id: string
	createdAt: Date
	restartedAt: Date | null
} & InferColumnsDataTypes<ExtraColumns>

type ExtraRowData<ExtraColumns extends Record<string, PgColumn>> = Omit<
	CreatedStaleRowData<ExtraColumns>,
	"id" | "createdAt" | "restartedAt"
>

// Claim the restart only while the row still has its observed status.
export async function recordRestart<Table extends RestartedTable>(
	table: Table,
	workId: string,
	status: string,
): Promise<RestartOutcome> {
	await db
		.update(table)
		.set({ restartedAt: new Date() } as PgUpdateSetSource<Table>)
		.where(and(eq(table.id, workId), eq(table.status, status)))
	return "restarted"
}
