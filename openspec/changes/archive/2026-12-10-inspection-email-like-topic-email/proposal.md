# Proposal

## Why

The inspection email looked unlike the topic scan email. It listed three Inspection Findings with no way to open
their code, named the repository as `owner/name`, and showed no podcast episode cover. A reader had to open the
Topic's page to see where each issue lives.

## What Changes

- Lay the inspection email out like the topic scan email. Its heading reads "Health Code <kind> Inspection of
  <Name>", where the name is the repository's name as capitalized words without its owner.
- Open with the new count and a link to the Topic's page, then the counts still open, reopened and fixed.
- Show the podcast episode with its cover under "Health Code podcast with Carl and Vienna".
- Add Carl's notes, which link the repository and the pinned commit on GitHub and show the commit's subject.
- List the first five Inspection Findings in chapter order. Each title links its lines on GitHub at the commit that
  last saw it, with its file path and impact under the title and its mechanism under them.
- End with the line that links the podcast episode's page.

## Capabilities

### Modified Capabilities

- `email-delivery` replaces the inspection email's layout requirement.

## Impact

- `packages/emails/inspection-email.tsx` and `topic-scan-email.tsx`, which gains an optional line under a card's title
  and a podcast name for its podcast card.
- `packages/pipeline/inspections/inspectionEmailContent.ts` and `sendInspectionEmail.ts`, which read the commit's
  subject, each Inspection Finding's title, lines and last commit, and the podcast episode's cover.
- `packages/contracts/topics.ts` shares the repository's capitalized name with the Topic's default name.
