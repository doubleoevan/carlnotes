# Proposal

## Why

The file reader can name every Performance finding type in every project. The verifier accepted `sequentialPageRequests`
and `deepWatchOnGrowingData` only beside a Vue, Svelte or Swift file. In a React project the lead of a real page problem
could then never become a finding. The model repeated its report until the session ended, or rejected the lead because
the type was not allowed. In a test with four React pages both real problems ended as rejected, and the report said
nothing about them.

## What Changes

- Accept both page finding types in every project, with the same checks of location, lines and supporting sites.
- Send the rule for both types with a page lead if the shared instructions leave its type out.
- Add that rule to the id of those leads, so a page lead that was rejected only because of its type is judged again.
- Keep the shared instructions, the policy digest and the id of every other lead.
- Leave the leads that have a verdict out of a file's first judgment.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `inspection-findings` accepts the two page finding types in a project without components.

## Impact

The change covers the verifier and the instructions of a page lead's requests. It adds one prompt,
`inspection-page-findings`. The file notes, their digests, the report schema and the database stay as they are.
