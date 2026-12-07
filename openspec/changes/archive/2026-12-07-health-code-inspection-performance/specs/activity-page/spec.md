# Spec Delta

## MODIFIED Requirements

### Requirement: The monthly spend meter renders on the Account page

The Account page SHALL show a horizontal progress bar of the user's month-to-date spend versus their effective monthly
budget — the plan's backstop, or the per-user override when set — fed by the Activity payload. Spend SHALL be the
same per-user figure the Scan budget records and the admin page reports, never a second computed cost. All figures
SHALL reset with the budget period. The Account page SHALL share the Activity page's width.

The section SHALL read as the product's own fund rather than as an account balance, because the money is what the
product spends serving the user and never what the user owes.

The heading SHALL NOT repeat the spend as a percentage. The money figures beside it and the bar below it already carry
the proportion, and a third statement of it says nothing new.

The Activity payload SHALL include the user's monthly budget cutoffs, lowest share first. Each cutoff SHALL show as a
circle above the bar that holds its percent, with a line from the circle down through the bar that stops at the bar's
bottom edge. A cutoff closer than 9 percentage points to the circle before it SHALL share that circle. Each circle SHALL
have a tooltip with a heading per cutoff, such as "At 75%: new podcast episodes pause", over bullets that say what it
stops. A circle SHALL fade once the spend passes its first cutoff. A circle that marks the daily Scans cutoff alone,
which moves each day, SHALL have a dashed edge. A circle whose percent is that of a manual Inspections cutoff that the
reserve for scheduled Inspections has lowered below the plan's fixed share SHALL have a dashed edge too, as the daily
Scans circle has. `monthly-budget-cutoffs` states each share and when an inspection Topic is in that reserve, and the
meter SHALL draw the shares that the Activity payload holds. A list under the bar SHALL give each cutoff's percent and
line, end with the spent line at 100%, and strike through each cutoff the spend has passed. The spent line SHALL read
"Every brew and inspection pauses until the 1st" for a user whose plan has inspections, which is a plan with a
`repositoryLimit` above zero, and "Every brew pauses until the 1st" for every other user. The daily Scans cutoff's line
SHALL say "(this cutoff moves each day)", and the spoken questions cutoff's line SHALL add "You can still text with
Carl" as its own sentence. The manual Inspections cutoff's line SHALL read "Manual inspections pause". A budget with no
cutoffs, an admin's with no override, SHALL show no circles and no list.

The manual Inspections cutoff's tooltip heading SHALL follow the form of the others, "At 80%: manual inspections
pause" at its fixed share, over the bullets "Scheduled inspections keep running" and "Manual inspections come back on
the 1st". The heading SHALL show the lowered percent if the reserve has lowered the cutoff.

In place of a static disclaimer, the section SHALL show a state line that changes as the month goes on. While a cutoff
is still ahead, it SHALL name the next one, such as "Next at 75%: new podcast episodes pause." For the manual
Inspections cutoff it SHALL read "Next at 80%: manual inspections pause.", with the lowered percent if the reserve has
lowered that cutoff. Once every cutoff is passed, or for a budget with none, it SHALL be keyed on the fraction of the
budget spent:

- under 60% — a line saying the fund is full
- 60% to 89% — a line saying it is getting low
- 90% to 99% — a line saying it is nearly out
- at 100% — a line saying it is spent until the period resets, and that the product is still working but cannot record
  its results

The 100% line SHALL carry an inline upgrade link, because a user who has just run out is at the highest-intent moment
the page offers.

The bar's segments SHALL keep their labels: Brews, Coffee Break podcast, and Coffee Talk. The bar SHALL have a fourth
segment labelled "Inspections" for the user's recorded Inspection cost this month, against the same budget total
and in a color of its own. The segment SHALL show if the month has Inspection cost, whatever the user's plan is now and
whether or not the inspection Topic still exists, and the Activity payload SHALL include that cost. A month with no
Inspection cost SHALL show the three segments alone. The cost of an Inspection's podcast episode and
topic video SHALL show in the "Coffee Break podcast" segment and never in "Inspections".

#### Scenario: The bar reads the recorded spend and the effective budget
- **WHEN** the Activity payload is assembled
- **THEN** spend comes from the same per-user Scan-budget source the admin console reads, and the budget is the override
  when set, else the plan backstop

#### Scenario: The state line follows the spend
- **WHEN** a plus user's month-to-date spend crosses 40 percent, and later every cutoff
- **THEN** the line names each next cutoff in turn, then says the fund is nearly out, without the figures or the bar
  changing meaning

#### Scenario: A spent budget offers the way up
- **WHEN** a user has spent their whole monthly budget
- **THEN** the line says so, says the product is still reading but cannot file notes, and offers an upgrade link inline

#### Scenario: The heading carries no percentage
- **WHEN** the section renders at any spend level
- **THEN** the heading names the fund and does not repeat the percentage

#### Scenario: Each cutoff is a circle above the bar
- **GIVEN** a free user at 57 percent of their budget, with a daily Scans cutoff at 58 percent
- **WHEN** the Account page renders
- **THEN** the 15 and 20 percent cutoffs share one faded circle at 15 percent, a dashed circle sits at 58 percent, a
  circle sits at 90 percent, and the state line says "Next at 58%: daily brews go weekly."

#### Scenario: An admin with no budget override sees no cutoffs
- **GIVEN** an admin with no budget override
- **WHEN** the Account page renders
- **THEN** the bar has no circles and no list, and the state line is keyed on the fraction spent

#### Scenario: The list on the Enterprise plan holds the inspection line

- **GIVEN** a user on the Enterprise plan
- **WHEN** the Account page renders
- **THEN** the list under the bar holds "Manual inspections pause" with its percent, and ends with "Every brew and
  inspection pauses until the 1st" at 100%

#### Scenario: The list on a plan with no inspections keeps its line

- **GIVEN** a plus user
- **WHEN** the Account page renders
- **THEN** the list under the bar holds no "Manual inspections pause" line and ends with "Every brew pauses until the
  1st" at 100%

#### Scenario: A circle the reserve lowers is dashed

- **GIVEN** a user on the Enterprise plan with a $115 budget whose scheduled Inspection cents left are 2400
- **WHEN** the Account page renders
- **THEN** the manual Inspections cutoff sits on a circle at 79 percent, and that circle has a dashed edge

#### Scenario: A circle at the plan's fixed share is not dashed

- **GIVEN** a user on the Enterprise plan whose scheduled Inspection of this UTC month is under way or has succeeded,
  so the scheduled Inspection cents left are 0
- **WHEN** the Account page renders
- **THEN** the manual Inspections cutoff sits at 80 percent, and it does not make its circle dashed

#### Scenario: A failed scheduled Inspection dashes the circle again

- **GIVEN** a user on the Enterprise plan with a $115 budget whose scheduled Inspection of this UTC month failed, so
  its Topic is back in the reserve and the scheduled Inspection cents left are 2400
- **WHEN** the Account page renders
- **THEN** the manual Inspections cutoff sits on a circle at 79 percent with a dashed edge

#### Scenario: The manual Inspections cutoff's tooltip

- **GIVEN** a user on the Enterprise plan whose scheduled Inspection cents left are 0
- **WHEN** they open the tooltip of the circle that holds the manual Inspections cutoff
- **THEN** it holds the heading "At 80%: manual inspections pause" over the bullets "Scheduled inspections keep
  running" and "Manual inspections come back on the 1st"

#### Scenario: A lowered cutoff's tooltip heading shows the lowered percent

- **GIVEN** a user on the Enterprise plan with a $115 budget whose scheduled Inspection cents left are 2400
- **WHEN** they open the tooltip of the circle at 79 percent
- **THEN** it holds the heading "At 79%: manual inspections pause" over its two bullets

#### Scenario: The state line names the next inspection cutoff

- **GIVEN** a user on the Enterprise plan with no daily Topic whose scheduled Inspection cents left are 0
- **WHEN** the Account page renders at 72 percent of the budget spent
- **THEN** the state line reads "Next at 80%: manual inspections pause."

#### Scenario: The state line shows a lowered percent

- **GIVEN** a user on the Enterprise plan with no daily Topic, a $115 budget, 72 percent of it spent, and scheduled
  Inspection cents left of 2400
- **WHEN** the Account page renders
- **THEN** the state line reads "Next at 79%: manual inspections pause."

#### Scenario: A month with inspection cost shows the Inspections segment

- **GIVEN** a user whose Inspection cost $21 this month
- **WHEN** the Account page renders
- **THEN** the bar has an "Inspections" segment of $21 beside "Brews", "Coffee Break podcast", and "Coffee Talk",
  in a color of its own against the one budget total

#### Scenario: A month with no inspection cost keeps three segments

- **GIVEN** a user on the Enterprise plan with no Inspection cost this month
- **WHEN** the Account page renders
- **THEN** the bar's segments are "Brews", "Coffee Break podcast", and "Coffee Talk", with no "Inspections" segment

#### Scenario: A user who left the Enterprise plan keeps the segment that month

- **GIVEN** a user with $21 of Inspection cost this month who is now on premium
- **WHEN** the Account page renders
- **THEN** the bar has an "Inspections" segment of $21, the list holds no "Manual inspections pause" line, and it
  ends with "Every brew pauses until the 1st" at 100%

#### Scenario: A deleted inspection Topic's cost stays in the segment

- **GIVEN** a user whose Inspection cost $21 this month
- **WHEN** the user deletes the inspection Topic and the Account page renders
- **THEN** the bar still has an "Inspections" segment of $21

#### Scenario: An Inspection's podcast episode shows in the podcast segment

- **GIVEN** a user whose Inspection cost $21 and whose podcast episode and topic video for it cost $2.40 this month
- **WHEN** the Account page renders
- **THEN** the "Inspections" segment is $21 and the $2.40 is in the "Coffee Break podcast" segment
