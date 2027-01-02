// chat mention tests: an unseen mention in a team's own chat room badges the team until the member opens that room,
// which clears it, read and written against an in-memory database
import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSqliteRows } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import {
	loadTeamChatMentions,
	loadTeamTopicChatMentions,
	loadTopicChatMentions,
	saveChatMentions,
	saveSeenChatMentions,
} from "./mentions"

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

test("page shared topics by the newest visible mention and count every older message", async () => {
	// Give one topic two team rooms with interleaved messages and a blocked author.
	const chatDatabase = toChatMentionDatabase()
	chatDatabase.exec(`
		insert into room_messages values (3,'team-2','topic-1','user-3','alex','hello',null,null),
			(4,'team-1','topic-1','user-2','maya','again',null,null),
			(5,'team-2','topic-1','user-4','bea','blocked',null,null);
		insert into room_mentions values (3,'user-1',null),(4,'user-1',null),(5,'user-1',null);
		insert into user_blocks values ('user-1','user-4');
	`)
	stubConnectionPool((query) => toSqliteRows(chatDatabase, { ...query, text: query.text.replaceAll("::text", "") }))

	// Keep the oldest message on the first page and skip that room on the next.
	const first = await loadTeamTopicChatMentions("user-1", ["team-1", "team-2"], 1)
	expect(first.topicMentionCount).toBe(3)
	expect(first.nextMentionId).toBe(4)
	expect(first.mentionsByTopicId.get("topic-1")?.map((m) => m.chatMessageId)).toEqual([4, 2])
	const second = await loadTeamTopicChatMentions("user-1", ["team-1", "team-2"], 1, first.nextMentionId ?? undefined)
	expect(second.mentionsByTopicId.get("topic-1")?.map((m) => m.chatMessageId)).toEqual([3])
	expect(second.nextMentionId).toBeNull()
})

test("a post reads only the members that it names or replies to, and none if it addresses nobody", async () => {
	// maya and penny, as the member read returns them, and maya as the replied-to author
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "team_members"')) {
			return [
				["user-2", "maya"],
				["user-3", "Pen-ny"],
			]
		}
		return text.startsWith('select "author_user_id" from "room_messages"') ? [["user-2"]] : []
	})
	const toMemberReads = () => sentQueries.filter(({ text }) => text.includes('from "team_members"'))

	// a message with no mention and no reply reads no member, and an email address is no mention
	expect(await saveChatMentions("team-1", "user-1", 7, "write to me@penny.com", null)).toBe(0)
	expect(toMemberReads()).toEqual([])

	// a named member and the replied-to author are the only members asked for
	expect(await saveChatMentions("team-1", "user-1", 8, "@PENNY look", 6)).toBe(2)
	expect(toMemberReads()[0]?.values).toEqual(["team-1", true, "penny", "user-2"])

	// @all asks for every active member
	expect(await saveChatMentions("team-1", "user-1", 9, "@all look", null)).toBe(2)
	expect(toMemberReads()[1]?.values).toEqual(["team-1", true, "user-1", 500])
})

test("write each @all batch before reading the next active members", async () => {
	// Return one full page and a tail, without looking up the replied-to author.
	const batches: number[] = []
	const queries = stubConnectionPool(({ text, values }) => {
		if (text.includes('from "team_members"')) {
			batches.push(-1)
			return values?.includes("member-499")
				? [["tail"]]
				: Array.from({ length: 500 }, (_, index) => ["member-" + index])
		}

		// Count each pair of insert parameters.
		batches.push((values?.length ?? 0) / 2)
		return []
	})

	// Preserve the total that triggers a push after all inserts.
	expect(await saveChatMentions("team-1", "sender", 42, "@all", 17)).toBe(501)
	expect(batches).toEqual([-1, 500, -1, 1])
	expect(queries[2]?.values).toEqual(["team-1", true, "sender", "member-499", 500])
})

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
