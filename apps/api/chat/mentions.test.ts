// chat mention tests: an unseen mention in a team's own chat room badges the team until the member opens that room,
// which clears it, read and written against an in-memory database
import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSqliteRows } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { loadTeamChatMentions, loadTopicChatMentions, saveSeenChatMentions } from "./mentions"

// put the connection pool and the Redis client back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// a database where user-1 is mentioned once in team-1's own chat room and once in its chat room on topic-1
function toChatMentionDatabase(): Database {
	// the tables the mention reads and the seen write touch
	const chatMentionDatabase = new Database(":memory:")
	chatMentionDatabase.exec(`
		create table room_messages (id integer primary key, team_id text, topic_id text, author_user_id text,
			author_username text, content text, mention_excerpt text, reply_to_message_id integer);
		create table room_mentions (message_id integer, user_id text, seen_at text);
		create table user_blocks (blocker_user_id text, blocked_user_id text);
		create table reports (id text, reporter_user_id text, subject_kind text, subject_id text, withdrawn_at text,
			resolved_at text, resolution text);
	`)

	// one mention in the team's own chat room, and one in the topic's chat room
	chatMentionDatabase.exec(`
		insert into room_messages values (1, 'team-1', null, 'user-2', 'maya', 'see the team room', null, null);
		insert into room_messages values (2, 'team-1', 'topic-1', 'user-2', 'maya', 'see the topic room', null, null);
		insert into room_mentions values (1, 'user-1', null), (2, 'user-1', null);
	`)
	return chatMentionDatabase
}

test("a team room mention badges the team until the room is opened, and a topic room mention stays", async () => {
	// every read and write runs on the database, the Postgres cast left out
	const chatMentionDatabase = toChatMentionDatabase()
	stubRedisClient()
	stubConnectionPool((sentQuery) =>
		toSqliteRows(chatMentionDatabase, { ...sentQuery, text: sentQuery.text.replaceAll("::text", "") }),
	)

	// the team's badge holds the team room's mention alone
	const teamChatMentions = await loadTeamChatMentions("user-1", ["team-1"])
	expect(teamChatMentions.get("team-1")?.map(({ chatMessageId }) => chatMessageId)).toEqual([1])

	// opening the team's room clears its badge, and the topic room's mention is still unseen
	await saveSeenChatMentions("user-1", null, "team-1")
	expect(await loadTeamChatMentions("user-1", ["team-1"])).toEqual(new Map())
	const topicChatMentions = await loadTopicChatMentions("user-1", ["topic-1"])
	expect(topicChatMentions.get("topic-1")?.map(({ chatMessageId }) => chatMessageId)).toEqual([2])
})
