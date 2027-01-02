// the encrypted column types send ciphertext on every write, return plaintext on every mapped read, and throw an error
// on a stored value that does not decrypt
import { afterEach, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { restoreConnectionPool, stubConnectionPool, toStoredJson, toStoredText } from "./connectionPoolStub"
import { db } from "./index"
import { chatAttachments, chatRoomAttachments, chatRoomSummaries } from "./schema/chat"
import { packReadEvidence, unpackReadEvidence } from "./schema/columns"
import { inspectionFieldNotes } from "./schema/inspectionFieldNotes"
import { inspectionFindings, inspections } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"
import { attachments } from "./schema/topics"

// a field note's text and a script, as the app writes them
const FIELD_NOTE_TEXT = "The cart loads once per request"
const PODCAST_EPISODE_SCRIPT = {
	coldOpen: [],
	segments: [],
	signOff: [{ speaker: "host" as const, text: "Thanks for listening" }],
}

// read evidence with a map of many files, whose json text repeats as a real map's does
const READ_EVIDENCE = {
	commitSha: "c".repeat(40),
	map: {
		version: 2,
		files: Array.from({ length: 1200 }, (_mapFile, fileIndex) => ({
			path: `src/orders/handlers/handler-${fileIndex}.ts`,
			hash: "0".repeat(64),
			references: ["src/orders/service.ts", "src/orders/repository.ts"],
		})),
	},
}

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
	await db.update(podcastEpisodes).set({ script: PODCAST_EPISODE_SCRIPT }).where(eq(podcastEpisodes.id, "episode-1"))
	const [storedJson] = sentQueries[0]?.values ?? []
	const storedText = JSON.parse(String(storedJson))
	expect(storedText.startsWith("enc2:test:")).toBe(true)
	expect(storedText).not.toContain("listening")

	// the driver returns the parsed jsonb, which is the ciphertext, or its json text, and both read back as the script
	for (const driverValue of [storedText, storedJson, toStoredJson(PODCAST_EPISODE_SCRIPT)]) {
		stubConnectionPool(() => [[driverValue]])
		expect(await db.select({ script: podcastEpisodes.script }).from(podcastEpisodes)).toEqual([
			{ script: PODCAST_EPISODE_SCRIPT },
		])
	}
})

test("a read evidence is written as gzipped pages of ciphertext, and an unpacked stored value still reads", async () => {
	// the update sends one json string of ciphertext, far smaller than the evidence's json text
	const sentQueries = stubConnectionPool()
	await db.update(inspections).set({ readEvidence: READ_EVIDENCE }).where(eq(inspections.id, "inspection-1"))
	const [storedJson] = sentQueries[0]?.values ?? []
	const storedText = JSON.parse(String(storedJson))
	expect(storedText.startsWith("enc2:test:")).toBe(true)
	expect(storedText.length).toBeLessThan(JSON.stringify(READ_EVIDENCE).length / 4)

	// the packed value reads back as the evidence. the unpacked value that an earlier release stored reads back too
	for (const driverValue of [storedText, storedJson, toStoredJson(READ_EVIDENCE)]) {
		stubConnectionPool(() => [[driverValue]])
		expect(await db.select({ readEvidence: inspections.readEvidence }).from(inspections)).toEqual([
			{ readEvidence: READ_EVIDENCE },
		])
	}
})

test("a read evidence packs its files in pages, and one with no file list in one page", () => {
	// pack the fields and 1,200 files as four pages: the fields, then 500, 500 and 200 files
	const packedText = packReadEvidence(READ_EVIDENCE)
	expect(packedText.split(".")).toHaveLength(4)
	expect(unpackReadEvidence(packedText)).toEqual(READ_EVIDENCE)

	// the previous release parses the column as json and reads a packed value as a string with no repository map
	expect(typeof JSON.parse(packedText)).toBe("string")

	// an empty file list and an evidence with no repository map read back unchanged
	const emptyEvidence = { ...READ_EVIDENCE, map: { version: 2, files: [] } }
	expect(unpackReadEvidence(packReadEvidence(emptyEvidence))).toEqual(emptyEvidence)
	expect(unpackReadEvidence(packReadEvidence({ commitSha: "c" }))).toEqual({ commitSha: "c" })
	expect(unpackReadEvidence(packReadEvidence(null))).toBeNull()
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

test("chat room summaries and attachment columns require authenticated text even for empty values", () => {
	const protectedTextColumns = [
		chatRoomSummaries.summary,
		chatRoomAttachments.context,
		chatAttachments.rawText,
		chatAttachments.context,
		attachments.context,
	]
	for (const protectedTextColumn of protectedTextColumns) {
		for (const originalColumnText of ["", "first line\nsecond line", "enc2:looks-like-a-frame"]) {
			const storedCiphertext = protectedTextColumn.mapToDriverValue(originalColumnText)
			expect(String(storedCiphertext)).toStartWith("enc2:test:")
			expect(protectedTextColumn.mapFromDriverValue(storedCiphertext)).toBe(originalColumnText)
		}
		// reject plaintext and damaged frames with the same content-free error
		for (const invalidStoredText of ["original", "", "enc2:test:", "enc1:bad"]) {
			expect(() => protectedTextColumn.mapFromDriverValue(invalidStoredText)).toThrow("does not decrypt")
		}
	}
	// a missing ring must never cause a plaintext write
	const originalEncryptionKeys = Bun.env.ENCRYPTION_KEYS
	try {
		delete Bun.env.ENCRYPTION_KEYS
		// a missing key must stop even an empty write
		for (const protectedTextColumn of protectedTextColumns) {
			expect(() => protectedTextColumn.mapToDriverValue("")).toThrow("ENCRYPTION_KEYS")
		}
	} finally {
		Bun.env.ENCRYPTION_KEYS = originalEncryptionKeys
	}
})

test("Security proof attempts round-trip under the active key and legacy null stays null", async () => {
	const securityProof = { digest: "private digest", promptVersion: 4 }
	const sent = stubConnectionPool()
	await db.update(inspectionFindings).set({ securityProof }).where(eq(inspectionFindings.id, "finding"))
	const ciphertext = JSON.parse(String(sent[0]?.values[0]))
	expect(ciphertext.startsWith("enc2:test:")).toBeTrue()
	expect(ciphertext).not.toContain(securityProof.digest)
	// Simulate an encrypted row beside a legacy finding.
	stubConnectionPool(() => [[ciphertext], [null]])
	expect(await db.select({ securityProof: inspectionFindings.securityProof }).from(inspectionFindings)).toEqual([
		{ securityProof },
		{ securityProof: null },
	])
})
