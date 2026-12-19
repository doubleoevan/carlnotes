import { schema } from "@carlnotes/db"
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api"

// Build DDL directly from the live TypeScript definitions without writing migration files.
const empty = generateDrizzleJson({})
const model = generateDrizzleJson(schema)
const statements = await generateMigration(empty, model)
console.log(JSON.stringify(statements))
