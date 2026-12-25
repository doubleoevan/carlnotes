## MODIFIED Requirements

### Requirement: Daily Topics scan weekly past the daily Scans cutoff
The daily Scans cutoff SHALL sit where the rest of the budget only covers the daily Scans left this month: one minus the
cost of those Scans over the budget, never below zero. That cost SHALL be the user's daily Topics within their daily
topic limit, at the mean cost of the user's latest 20 succeeded Scans that were not started by hand or at the average
Scan cost without any, each daily Topic for each day until the next month starts and each weekdays Topic for each
weekday. A user with no daily Topics SHALL have no such cutoff. Past it, the scheduled sweep SHALL skip a daily or
weekdays Topic that has a Scan that succeeded in the past seven days, and count it as skipped past the daily Scans
cutoff. The sweep MAY act on an owner's cutoff result read up to an hour earlier in the same UTC month. The cutoffs of a
page's owners SHALL be read together. A failed read SHALL be reported once, and the daily Topics of every owner in it
SHALL scan daily, still stopped by the spent budget check that the sweep runs for every owner.

#### Scenario: Past the cutoff, a daily Topic that scanned this week waits
- **GIVEN** a daily Topic that scanned three days ago, whose owner's spend is past the daily Scans cutoff
- **WHEN** the scheduled sweep runs
- **THEN** the Topic starts no Scan

#### Scenario: Past the cutoff, a daily Topic that has not scanned this week scans
- **GIVEN** a daily Topic whose last Scan that succeeded was eight days ago, whose owner's spend is past the cutoff
- **WHEN** the scheduled sweep runs
- **THEN** the Topic's Scan starts

#### Scenario: A weekdays Topic reserves only weekdays
- **GIVEN** a plus user with one weekdays Topic at a mean of 8 cents a Scan
- **WHEN** the cutoff is read on Tuesday October 20, with nine weekdays left
- **THEN** the daily Scans left cost 72 cents, and a manual Scan's cost never joins the mean

#### Scenario: The cutoff climbs through the month
- **GIVEN** a plus user with three daily Topics at a mean of 8 cents a Scan
- **WHEN** the cutoff is read on October 20, with twelve days left
- **THEN** it sits at about 81 percent of the budget, and later in the month it sits higher

#### Scenario: A failed cutoff read lets the page scan

- **WHEN** the read of a page's cutoffs fails
- **THEN** the failure is reported once, and the page's daily Topics scan as if no owner had passed their cutoff
