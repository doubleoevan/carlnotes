## ADDED Requirements

### Requirement: Position 0 always clears a featured item's home order

Setting a Podcast Episode's, a film's, or a Topic Post's home order to position 0 SHALL clear it and move every item
below it up by one, whatever state the item is in: a draft, a removed Podcast Episode, a film still rendering or failed,
or an item whose Topic is no longer public and shown. Any other position SHALL need an item that may be featured, and
SHALL change nothing for one that may not. All three SHALL write their home order through one shared write, so the rule
holds for each of them.

#### Scenario: A hidden Topic's Podcast Episode is cleared

- **GIVEN** Podcast Episodes A, B, and C hold home orders 1, 2, and 3, and B's Topic is hidden
- **WHEN** an admin sets B to position 0
- **THEN** the request succeeds, B holds no home order, and the orders become A=1, C=2

#### Scenario: An item that may not be featured takes no other position

- **GIVEN** a draft Podcast Episode, a film still rendering, or a hidden Topic's Topic Post
- **WHEN** an admin sets it to position 1
- **THEN** the request is rejected and no home order changes

#### Scenario: A failed film is cleared

- **GIVEN** films A and B hold home orders 1 and 2, and A's render failed
- **WHEN** an admin sets A to position 0
- **THEN** A holds no home order and B holds order 1
