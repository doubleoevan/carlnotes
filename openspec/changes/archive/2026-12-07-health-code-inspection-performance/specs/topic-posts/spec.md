# Spec Delta

## MODIFIED Requirements

### Requirement: The info popup follows the Topic's popup

A Topic Post's info popup SHALL show, in order: the title, a Written by section with the author's link, the
reactions, and Share at the row's right, a Topic section with the Topic's image and link, the post's image at full
width, a Coffee Break Recap section with the play button, then the recording's date, length, and hosts, and
Carl's Notes with the summary and a copy button. It SHALL leave out a missing image and an unfinished recording.

#### Scenario: A published post shows every section

- **WHEN** a reader opens the popup of a published Topic Post with an image, a recording, and a summary
- **THEN** the popup shows the author with the reactions and Share, the Topic, the image, the discussion, and the notes

#### Scenario: A draft shows what it has

- **WHEN** an author opens the popup of their draft
- **THEN** the popup shows the author and the Topic, with no reactions, no Share, no discussion, and no notes yet
