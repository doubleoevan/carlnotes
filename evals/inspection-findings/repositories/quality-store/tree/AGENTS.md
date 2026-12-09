This storefront sells digital books. Use bun test, bun run build, bun run lint and bun run start. The public entry is shop.ts.
Keep the compact components in badges together. These are an explicit exception to one view per module.
All exported functions in vocabulary must have a doc comment describing their contract. Use the term receipt everywhere.
The checkout and invoice share one statutory rounding policy. Update it in one place.
Return a tagged result from both adapters for invalid orders. Do not throw.
All audit writes must use the shared audit sink in audit/sink.ts. Console output loses retention.
Refunds and tax have independent rates and separate legal owners. Preserve both calculators.
