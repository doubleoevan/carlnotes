// an account's events: the full export and the paged list
import { query } from "./db"

export type AccountEvent = { id: string; kind: string; payload: string; createdAt: string }

const EVENT_COLUMNS = 'id, kind, payload, created_at as "createdAt"'

// the most events one page holds
const MAX_PAGE_SIZE = 500

// every event of an account as CSV, oldest first
export async function exportEvents(accountId: string): Promise<string> {
	const events = await query<AccountEvent>(
		`select ${EVENT_COLUMNS} from events where account_id = $1 order by created_at`,
		[accountId],
	)
	const lines = events.map((event) => [event.id, event.kind, JSON.stringify(event.payload), event.createdAt].join(","))
	return ["id,kind,payload,created_at", ...lines].join("\n")
}

// one page of an account's events after a cursor
export async function listEventsPage(accountId: string, after: string | null, pageSize = 100): Promise<AccountEvent[]> {
	const size = Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE)
	return query<AccountEvent>(
		`select ${EVENT_COLUMNS} from events
		where account_id = $1 and ($2::timestamptz is null or created_at > $2)
		order by created_at limit $3`,
		[accountId, after, size],
	)
}
