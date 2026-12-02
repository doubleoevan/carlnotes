# Topics tab

## MODIFIED Requirements

### Requirement: Home shows the existing Feed sections

The Topics tab SHALL read the same API as web and show Yours, Subscribed, Popular topics, and Staff pick topics using the web's section
labels and delivered Topic order. Each Topic SHALL show its name, unread count, and delivered Findings under the shared
sort. The list SHALL support variable card heights and long feeds without rendering every Finding at once.

#### Scenario: A Topic heading matches the web

- **WHEN** a Topic has attribution, tags, and unread Findings
- **THEN** its linked title sits above the team-or-owner "Brewed by" link and plain "N new" text with a separate share
  icon, followed by secondary tag badges; section counts include "topic" or "topics"

#### Scenario: A user opens a byline or shares a Topic

- **WHEN** the user presses a team or username byline or the share icon
- **THEN** the byline opens the native Team or Profile page, or the share icon opens the Topic sharing options; native
  Share is one option, and private Topics retain their access restrictions

#### Scenario: A user opens Home

- **WHEN** the Feed loads for a signed-in user on the Topics tab
- **THEN** the tab shows the delivered sections, Topics, and Findings with the requesting user's read and bookmark state

#### Scenario: The initial section follows the web

- **WHEN** a user owns no Topics and follows at least one
- **THEN** Subscribed opens first; a user who owns Topics initially sees Yours open

#### Scenario: A long Feed scrolls

- **WHEN** a user scrolls a Feed with many variable-height cards
- **THEN** offscreen Finding cards are recycled without carrying another Topic's control state or Finding image

#### Scenario: Staff pick topics follows Popular topics

- **WHEN** the Topics tab renders both public sections
- **THEN** “Popular topics” immediately precedes “Staff pick topics” in visual and accessibility order, and their Topics retain the same ranking as the web directory
