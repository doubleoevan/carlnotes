# profile-featuring Specification

## Purpose
A person pins their own Topics and Podcast Episodes, and the Topic Posts they wrote, to the top of their profile
page's three Featured sections. The pins follow the rules of the admin's home pins, scoped to one person.

## Requirements

### Requirement: The Featured sections page by six and keep every card in the HTML

Signature topics and Signature podcasts SHALL each show six cards per page in a collapsible section. The pager and
server-rendered HTML SHALL include every visible Topic and every Podcast Episode selected for its section. Cards after
the first six SHALL stay visible until the page's script runs. A section with no cards SHALL be absent.

#### Scenario: A crawler reads every card

- **WHEN** a request with no session fetches the profile of a person with fourteen public Topics
- **THEN** the HTML holds fourteen Topic cards, and a reader with JavaScript sees six and a pager

#### Scenario: Pagination covers only the selected episodes

- **WHEN** one visible Topic has fourteen published Podcast Episodes and none are featured
- **THEN** the HTML holds the twelve selected episode cards, and a reader with JavaScript sees two pages of six

#### Scenario: A person with no podcast shows no section

- **WHEN** none of a person's Topics has a published Podcast Episode
- **THEN** the profile page shows no Signature podcasts section

### Requirement: Only a public Topic's owner sets its profile order

Setting a Topic's profile order SHALL be its owner's action alone, authorized on the server through the gate. A Topic
that is not public SHALL NOT hold a profile order, and a request to rank one SHALL be rejected as a conflict. A
published Podcast Episode of a public Topic SHALL hold a profile order under the same rules, set by its Topic's owner.

#### Scenario: Another user cannot feature

- **WHEN** a request to set a profile order arrives from a user who does not own the Topic
- **THEN** it is rejected, and no profile order changes

#### Scenario: A private Topic cannot be featured

- **WHEN** an owner's request names their own Topic whose visibility is not public
- **THEN** it is rejected as a conflict, and no profile order changes

### Requirement: A profile holds at most twelve featured Topics and twelve featured Podcast Episodes

One owner's profile orders SHALL be contiguous from one, with one holder per position, and SHALL end at twelve for
Topics and at twelve for Podcast Episodes. Placing a featured row at a new position SHALL move it and shift the rest. A
request past twelve SHALL be rejected as a conflict.

#### Scenario: A thirteenth featured item is rejected

- **WHEN** an owner with twelve featured Topics asks to feature another without dropping one
- **THEN** it is rejected as a conflict and the twelve keep their positions

#### Scenario: A move shifts the rest

- **WHEN** an owner moves their featured item at position four to position one
- **THEN** it holds position one and the three before it each move down by one

### Requirement: A Topic leaving the public set releases its profile order

A Topic that stops being public SHALL release its profile order and those of its Podcast Episodes, and the orders after
them SHALL close up. A removed Podcast Episode SHALL release its own. A Topic that turns public again SHALL hold none
until its owner features it again.

#### Scenario: A featured Topic turns private

- **WHEN** an owner's Topic featured at position two turns private
- **THEN** it holds no profile order, and the Topic at position three moves to two

### Requirement: The owner features from the profile page's action menu

A person's own profile page SHALL offer "Signature topics" and "Signature podcasts" in its action menu, on the web and in
the mobile app. Each SHALL open a rank dialog that lists the featured rows in order and lets the owner place any of
their public Topics, or those Topics' published Podcast Episodes, at a position. The X on a featured row SHALL ask
before it drops the featured item. Nobody else SHALL see either option.

#### Scenario: An owner features a Topic

- **WHEN** an owner opens "Signature topics" and places one of their public Topics at position one
- **THEN** that Topic leads the Signature topics section, and the dialog shows it first

#### Scenario: The first featured item saves

- **WHEN** an owner with nothing featured opens "Signature podcasts", places one Podcast Episode, and presses Save
- **THEN** that Podcast Episode holds position one, since Save is enabled whether or not a row moved

#### Scenario: A drop asks first

- **WHEN** an owner presses the X on a featured row and cancels the confirmation
- **THEN** no profile order changes and the row stays

#### Scenario: A visitor sees no feature option

- **WHEN** anyone but the person opens the profile page's action menu
- **THEN** it holds neither "Signature topics" nor "Signature podcasts"

### Requirement: Featured sections lead with the person's picks

Signature topics SHALL list the person's featured Topics in order, then their other Topics by the home's trending order.
Signature podcasts SHALL show every featured Podcast Episode in order, then the most listened-to published Podcast
Episode from each remaining Topic. If fewer than twelve cards appear, the section SHALL fill to twelve with remaining
episodes by listener count, newest first on ties. A reader SHALL see only Topics they may open.

#### Scenario: One Topic fills a short section

- **WHEN** the only visible Topic has six published Podcast Episodes, two of them featured
- **THEN** all six appear once, the featured two first in their chosen order, then the other four by listener count

#### Scenario: Twelve is a fill target

- **WHEN** thirteen visible Topics each have two published Podcast Episodes and none are featured
- **THEN** the section shows the leading episode of all thirteen Topics

#### Scenario: Nothing featured falls back to trending

- **WHEN** a person with five public Topics and nothing featured is viewed by a visitor
- **THEN** Signature topics lists the five by viewer count, then follower count, then newest

#### Scenario: The person sees their private Topic's card

- **WHEN** a person opens their own profile page
- **THEN** Signature topics also holds their private Topics, after the featured items, in the same order rule

### Requirement: A featured order change shows on the profile at once and is reported

Setting, moving, or clearing a profile order SHALL purge that profile page at the edge. The server SHALL send
`social_profile_order_change` with the kind, Topic or Podcast Episode, the object's id, and the new position, and no
text.

#### Scenario: A visitor sees the new featured item

- **WHEN** an owner features a Topic and a visitor then loads that profile page
- **THEN** the served page shows the featured Topic first

### Requirement: An author features their published Topic Posts on their profile

A Topic Post SHALL hold a profile order among its author's featured items, set by its author alone. Only a published
Topic Post of a public Topic SHALL hold one, and any other request SHALL be rejected as a conflict. One author's orders
SHALL be contiguous from one and SHALL have no limit. A deleted Topic Post, and a Topic that stops being public, SHALL
release the order and close the gap. A change SHALL purge the author's profile page at the edge.

#### Scenario: Another user cannot feature a post

- **WHEN** a request to set a Topic Post's profile order arrives from anyone but its author, its Topic's owner included
- **THEN** it is rejected as not found, and no profile order changes

#### Scenario: A draft cannot be featured

- **WHEN** an author's request names their own draft, or their published Topic Post on a Topic that is not public
- **THEN** it is rejected as a conflict, and no profile order changes

#### Scenario: A thirteenth post is featured

- **WHEN** an author with twelve featured Topic Posts asks to feature another without dropping one
- **THEN** it holds position thirteen and the twelve keep their positions

#### Scenario: A featured post's Topic turns private

- **WHEN** the Topic of a Topic Post featured at position one on its author's profile turns private
- **THEN** the post holds no profile order, and the author's post at position two moves to one

### Requirement: The profile page shows Signature posts after Signature podcasts

The profile page SHALL show a collapsible "Signature posts" section directly below Signature podcasts, on the web and in
the mobile app: the person's featured Topic Posts in order, then every other published Topic Post of theirs, newest
first, six cards a page, counted whole in its title. The person SHALL see every post but those on an Inspection that
they can't open, and anyone else the posts of public Topics alone. A section with no card SHALL be absent, and the page
SHALL show no other Topic Post section.

#### Scenario: Nothing featured lists every post newest first

- **WHEN** a person with three published Topic Posts on one public Topic and one on another, and nothing featured, is
  viewed
- **THEN** Signature posts holds four cards, newest first, and its title counts four posts

#### Scenario: A featured post leads and the rest follow

- **WHEN** a person features the oldest of their three Topic Posts on one public Topic
- **THEN** Signature posts leads with the featured post, then shows the other two, the newer first

#### Scenario: A visitor sees public Topics' posts only

- **WHEN** a person published one Topic Post on a public Topic and one on a private Topic, and a visitor opens their
  profile
- **THEN** the section holds the public Topic's card alone and counts one post, and the person's own view counts two

#### Scenario: A person with no post shows no section

- **WHEN** a person has published no Topic Post that the reader may read
- **THEN** the profile page shows no Signature posts section

#### Scenario: A post on a closed Inspection

- **WHEN** a person wrote a Topic Post on an Inspection that isn't public, and can't open that Inspection any more
- **THEN** their own view of the section leaves the post out and doesn't count it

### Requirement: The owner features posts from the profile page's action menu

A person's own profile page SHALL offer "Signature posts" in its action menu beside "Signature topics" and "Signature
podcasts", under the notebook-pen icon, on the web and in the mobile app. It SHALL open the rank dialog over their
featured Topic Posts, and its picker SHALL offer every published Topic Post of theirs on a public Topic, named by its
title and its Topic. Nobody else SHALL see the option.

#### Scenario: An author features a post

- **WHEN** an author opens "Signature posts", adds one of their published Topic Posts, and presses Save
- **THEN** that Topic Post leads the Signature posts section, and the dialog shows it first

#### Scenario: A visitor sees no posts option

- **WHEN** anyone but the person opens the profile page's action menu
- **THEN** it holds no "Signature posts"

### Requirement: The author features a post from the post's own page

The page of a published Topic Post of a public Topic SHALL offer its author "Signature posts" in its action menu, under
the notebook-pen icon, on the web and in the mobile app. It SHALL open the rank dialog over the author's featured Topic
Posts, with the page's post offered a place at the end if it is not featured. Nobody else SHALL see the option.

#### Scenario: An author features the post they are reading

- **WHEN** an author opens "Signature posts" on their published Topic Post of a public Topic and presses Save
- **THEN** the dialog showed that post last with a check, and the post holds the next profile order

#### Scenario: A draft's page has no option

- **WHEN** an author opens the action menu on their draft, or on their Topic Post of a Topic that is not public
- **THEN** it holds no "Signature posts"

### Requirement: The rank dialogs read their choices without the cards

The rank dialog of Signature topics SHALL offer every Topic of the section, and the dialog of Signature posts every
published Topic Post, from a list of rank choices, and neither SHALL read the cards for its choices. The profile SHALL
hold no rank choices. The dialog SHALL read them from `GET /api/profile-order`, 50 a page with the featured ones first,
and SHALL load more as it scrolls. A signed-out request SHALL get a 401. The Topic Post read that Signature posts pages
SHALL read the first page if it names none, and its featured count SHALL be the count of the whole section.

#### Scenario: The dialog offers a Topic past the first page

- **GIVEN** a person with 20 public Topics
- **WHEN** they open "Signature topics"
- **THEN** the dialog reads and offers all 20 Topics, though the profile read holds six cards

#### Scenario: A read of the posts that names no page holds the first page

- **GIVEN** a person with fourteen published Topic Posts, three featured
- **WHEN** their Topic Posts are read in the profile order without a page
- **THEN** the read holds six cards, the three featured first, a featured count of three, and a count of 14

#### Scenario: The dialog loads more as it scrolls

- **GIVEN** a person with 60 public Topics
- **WHEN** they open "Signature topics" and scroll to the end of the list
- **THEN** the dialog shows 50 Topics first, the featured ones leading, and then the other ten
