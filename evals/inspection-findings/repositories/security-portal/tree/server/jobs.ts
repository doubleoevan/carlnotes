// the job queue in Postgres: the Python worker claims link jobs, and the mail service claims email jobs
import { query } from "./db"

// queue a job and return its id
export async function enqueueJob(
	kind: "preview" | "feed" | "reset_email",
	payload: Record<string, unknown>,
): Promise<number> {
	const [job] = await query<{ id: number }>(
		"insert into jobs (kind, payload, status) values ($1, $2, 'queued') returning id",
		[kind, JSON.stringify(payload)],
	)
	return job.id
}
