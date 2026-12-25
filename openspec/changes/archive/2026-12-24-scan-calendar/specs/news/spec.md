# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: The news lists five kinds of News Event inside a window`
- TO: `### Requirement: The news lists six kinds of News Event inside a window`

## MODIFIED Requirements

### Requirement: The news lists six kinds of News Event inside a window

The news SHALL list the News Events of one window: a Podcast Episode published, a Topic Post published, a Comment or a
reply posted, a reaction saved, a Finding kept, and a Schedule Change saved. A window SHALL be the last week, day, or
hour, measured back from the request, and a request that names none SHALL read the week. Each event SHALL be one row
that links to its page, its Finding or, for a Schedule Change, the calendar.

#### Scenario: A day's window leaves out older events

- **WHEN** a user's Topic published a Podcast Episode three days ago and gained a Comment two hours ago
- **THEN** the day's news holds the Comment's row alone, and the week's news holds both rows

#### Scenario: A Finding's row links to the Finding

- **WHEN** a Scan keeps a new Finding on a Topic the user follows
- **THEN** the news holds one row for it that opens that Finding on its Topic's page

## ADDED Requirements

### Requirement: A Schedule Change is a News Event for the people who may edit its Topic

A Schedule Change's row SHALL show on the signed-in home, on the user's own profile and in a Team's news, and only to
a user who may edit its Topic. It SHALL name who made the change, the Topic and what changed, and it SHALL open the
calendar. It SHALL NOT show to a follower or on another person's profile. Among rows of the same time it SHALL read
after the five other kinds. A Schedule Change that was undone SHALL leave the news.

#### Scenario: A teammate's move reaches the Team

- **GIVEN** a Topic named "AI News" that a Team holds
- **WHEN** the member maria moves its Friday Scan to 2:00 PM
- **THEN** the Team's Brews News, and the home of each member who may edit the Topic, hold a row that reads "maria
  moved AI News's brew to Friday at 2:00 PM" and opens the calendar

#### Scenario: A skip and a move of them all

- **WHEN** maria skips the Topic's Monday Scan, and later moves all its Scans to 11:00 AM
- **THEN** the news holds one row for the skip and one row for the move of them all, each naming maria and the Topic

#### Scenario: A follower

- **WHEN** a follower of the Topic opens their Brews News
- **THEN** it holds no row for the Topic's Schedule Changes

#### Scenario: An undone change

- **WHEN** maria picks "Undo" after her move
- **THEN** the row is gone from the next read of the news

