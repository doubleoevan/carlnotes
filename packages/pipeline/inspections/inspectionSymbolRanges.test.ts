// check where a Rust, a PHP or a Ruby file declares the symbol that a report names, on the source reader's map of the
// file
import { expect, test } from "bun:test"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { readTestMap } from "./sourceReadTestFixtures"

// return a reader of the first and the last line of each declaration that a name finds in the file
const createSymbolRangeReader =
	(mapFile: SourceReaderFile | undefined) =>
	(symbolName: string): [number, number][] =>
		readSymbolRanges({ mapFile, symbolName }).map(({ startLine, endLine }) => [startLine, endLine])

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
	const toRanges = createSymbolRangeReader(readTestMap(files).files.find(({ path }) => path === "src/lib.rs"))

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

test("a PHP class, interface, trait, enum, function and method is found under each form of its name", () => {
	const classLines = [
		"<?php",
		"namespace App\\Services;",
		"",
		"interface Payable { public function pay(): void; }",
		"trait Refunds { public function refund(): void {} }",
		"enum Status: string { case Paid = 'paid'; }",
		"function to_cents(int $price): int { return $price * 100; }",
		"",
		"/** Adds up orders. */",
		"#[Service]",
		"final class OrderService",
		"{",
		"    // the total of one order",
		"    public function total(int $id): int",
		"    {",
		"        return to_cents($id);",
		"    }",
		"}",
		"",
	]
	const servicePath = "app/Services/OrderService.php"
	const toSymbolRanges = createSymbolRangeReader(readTestMap(new Map([[servicePath, classLines.join("\n")]])).files[0])

	// find each kind of declaration by its own name
	expect(["Payable", "Refunds", "Status", "to_cents"].map(toSymbolRanges)).toEqual([
		[[4, 4]],
		[[5, 5]],
		[[6, 6]],
		[[7, 7]],
	])

	// find a class with its comment and attribute, with and without its namespace, and a method with and without its
	// class
	expect(["OrderService", "App\\Services\\OrderService"].map(toSymbolRanges)).toEqual([[[9, 18]], [[9, 18]]])
	for (const methodName of [
		"total",
		"OrderService::total",
		"OrderService->total",
		"App\\Services\\OrderService::total",
	]) {
		expect(toSymbolRanges(methodName)).toEqual([[13, 17]])
	}
})

test("a Ruby module, class and method is found under each form of its name", () => {
	const billingLines = [
		"module Billing",
		"  # Adds up an invoice.",
		"  class InvoiceTotals",
		"    # the total of its lines",
		"    def total",
		"      lines.sum(&:cents)",
		"    end",
		"",
		"    def paid? = total.zero?",
		"  end",
		"",
		"  class Tax",
		"    def self.total(cents)",
		"      cents / 5",
		"    end",
		"  end",
		"end",
		"",
		"class Admin::ReportsController",
		"  def total",
		"    Billing::Tax.total(100)",
		"  end",
		"end",
		"",
	]
	const mapFiles = readTestMap(new Map([["lib/billing.rb", billingLines.join("\n")]])).files
	const toSymbolRanges = createSymbolRangeReader(mapFiles[0])

	// find a module and a class with its comment, with and without the modules in front
	expect(toSymbolRanges("Billing")).toEqual([[1, 17]])
	expect(["InvoiceTotals", "Billing::InvoiceTotals"].map(toSymbolRanges)).toEqual([[[2, 10]], [[2, 10]]])
	expect(["ReportsController", "Admin::ReportsController"].map(toSymbolRanges)).toEqual([[[19, 23]], [[19, 23]]])

	// find a method by its class, whichever sign stands between them
	for (const methodName of ["Billing::InvoiceTotals#total", "InvoiceTotals#total", "InvoiceTotals.total"]) {
		expect(toSymbolRanges(methodName)).toEqual([[4, 7]])
	}
	expect(toSymbolRanges("Tax.total")).toEqual([[13, 15]])
	expect(toSymbolRanges("Admin::ReportsController#total")).toEqual([[20, 22]])

	// find every method of a bare name, and find paid? with and without its question mark
	for (const methodName of ["#total", "total"]) {
		expect(toSymbolRanges(methodName)).toEqual([
			[4, 7],
			[13, 15],
			[20, 22],
		])
	}
	expect(["paid?", "InvoiceTotals#paid"].map(toSymbolRanges)).toEqual([[[9, 9]], [[9, 9]]])
})
