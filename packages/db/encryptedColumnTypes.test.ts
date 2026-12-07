// the encrypted column types send ciphertext on every write, return plaintext on every mapped read, and throw an error
// on a stored value that does not decrypt
import { afterEach, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { restoreConnectionPool, stubConnectionPool, toStoredJson, toStoredText } from "./connectionPoolStub"
import { db } from "./index"
import { inspectionFieldNotes } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"

// a field note's text and a script, as the app writes them
const FIELD_NOTE_TEXT = "The cart loads once per request"
const SCRIPT = { coldOpen: [], segments: [], signOff: [{ speaker: "host" as const, text: "Thanks for listening" }] }

afterEach(restoreConnectionPool)

test("an encryptedText write sends ciphertext that a mapped read returns as plaintext", async () => {
	// the update sends the text under the test ring's key, with none of the plaintext
	const sentQueries = stubConnectionPool()
	await db.update(inspectionFieldNotes).set({ text: FIELD_NOTE_TEXT }).where(eq(inspectionFieldNotes.id, "note-1"))
	const [storedText] = sentQueries[0]?.values ?? []
	expect(String(storedText).startsWith("enc2:test:")).toBe(true)
	expect(String(storedText)).not.toContain("cart")

	// the stored value reads back as the text
	stubConnectionPool(() => [[storedText]])
	expect(await db.select({ text: inspectionFieldNotes.text }).from(inspectionFieldNotes)).toEqual([
		{ text: FIELD_NOTE_TEXT },
	])
})

test("an encryptedJson write sends one json string of ciphertext that a mapped read returns parsed", async () => {
	// the update sends the script as a json string, which keeps the column jsonb
	const sentQueries = stubConnectionPool()
	await db.update(podcastEpisodes).set({ script: SCRIPT }).where(eq(podcastEpisodes.id, "episode-1"))
	const [storedJson] = sentQueries[0]?.values ?? []
	const storedText = JSON.parse(String(storedJson))
	expect(storedText.startsWith("enc2:test:")).toBe(true)
	expect(storedText).not.toContain("listening")

	// the driver returns the parsed jsonb, which is the ciphertext, or its json text, and both read back as the script
	for (const driverValue of [storedText, storedJson, toStoredJson(SCRIPT)]) {
		stubConnectionPool(() => [[driverValue]])
		expect(await db.select({ script: podcastEpisodes.script }).from(podcastEpisodes)).toEqual([{ script: SCRIPT }])
	}
})

test("a stored value that does not decrypt throws an error", async () => {
	// plaintext, a value under a key the ring lacks, and a tampered value
	const otherKeyText = toStoredText(FIELD_NOTE_TEXT)?.replace("enc2:test:", "enc2:gone:")
	const tamperedText = `${toStoredText(FIELD_NOTE_TEXT)?.slice(0, -4)}AAAA`
	for (const storedText of [FIELD_NOTE_TEXT, otherKeyText, tamperedText]) {
		stubConnectionPool(() => [[storedText]])
		const selectFieldNoteText = db.select({ text: inspectionFieldNotes.text }).from(inspectionFieldNotes).execute()
		await expect(selectFieldNoteText).rejects.toThrow("does not decrypt with ENCRYPTION_KEYS")
	}
})
