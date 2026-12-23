// check where a file declares the symbol that a report names, on the map that the source reader gives a Rust file
import { expect, test } from "bun:test"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { readTestMap } from "./sourceReadTestFixtures"

test("a Rust trait implementation is found by its trait and by its type, and a method by the type that holds it", () => {
	// two types implement Display in one file, so the file declares two methods named fmt
	const libraryLines = [
		"use std::fmt::{Display, Formatter, Result};",
		"",
		"pub struct Parcel;",
		"pub struct Depot;",
		"",
		"impl Display for Parcel {",
		"    fn fmt(&self, formatter: &mut Formatter<'_>) -> Result {",
		"        Ok(())",
		"    }",
		"}",
		"",
		"impl Display for Depot {",
		"    fn fmt(&self, formatter: &mut Formatter<'_>) -> Result {",
		"        Ok(())",
		"    }",
		"}",
		"",
	]
	const files = new Map([
		["Cargo.toml", '[package]\nname = "parcels"\nversion = "0.1.0"\nedition = "2021"\n'],
		["src/lib.rs", libraryLines.join("\n")],
	])
	const mapFile = readTestMap(files).files.find(({ path }) => path === "src/lib.rs")
	const toRanges = (symbolName: string): [number, number][] =>
		readSymbolRanges({ mapFile, symbolName }).map(({ startLine, endLine }) => [startLine, endLine])

	// the trait names both blocks. a type names its struct and the one block that implements the trait for the type
	expect(toRanges("Display")).toEqual([
		[6, 10],
		[12, 16],
	])
	expect(toRanges("Parcel")).toEqual([
		[3, 3],
		[6, 10],
	])

	// a method named with its type is the method of that type's block, and a bare name finds both
	expect(toRanges("Parcel.fmt")).toEqual([[7, 9]])
	expect(toRanges("Depot.fmt")).toEqual([[13, 15]])
	expect(toRanges("fmt")).toEqual([
		[7, 9],
		[13, 15],
	])
})
