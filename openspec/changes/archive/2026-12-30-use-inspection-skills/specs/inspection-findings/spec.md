# Spec Delta

## MODIFIED Requirements

### Requirement: A repeat report of a fingerprint replaces the first report's fields

An ordinary verified report whose fingerprint was already reported by the ordinary pass SHALL replace that pass's first report fields. A report informed by a Skill SHALL only add verified evidence, strengthen a fix or raise severity. Keep the independent finding, its evidence and at least its severity regardless of report order. Neither path SHALL add a duplicate Inspection Finding. Every `<module>` report of one file and finding type has one fingerprint. So a
file SHALL hold at most one `<module>` Inspection Finding for each finding type, and the model widens it by reporting
it again with a wider line range.

#### Scenario: A second top-level report in one file

- **GIVEN** a verified `<module>` finding of the type `synchronousIoOnHotPath` at lines 3 to 9 of `src/boot.ts`
- **WHEN** the ordinary pass reports a `<module>` finding of that type at lines 3 to 34 of `src/boot.ts` and verification
  accepts it
- **THEN** the pass SHALL hold one `<module>` finding of that type for `src/boot.ts`
- **AND** its line range SHALL be 3 to 34

#### Scenario: Another finding type in the same file

- **GIVEN** a verified `<module>` finding of the type `synchronousIoOnHotPath` in `src/boot.ts`
- **WHEN** the model reports a `<module>` finding of the type `unboundedFanOut` in `src/boot.ts`
- **THEN** the pass SHALL hold both findings

#### Scenario: A symbol reported twice under one name

- **GIVEN** a verified finding of the type `nPlusOneQuery` in the symbol `OrderService.listOrders` of `src/orders.ts`
- **WHEN** the ordinary pass reports a finding of that type in the symbol `OrderService.listOrders` of `src/orders.ts` again
  and verification accepts it
- **THEN** the pass SHALL hold one finding for it, with the second report's fields

#### Scenario: A repeat report that verification refuses

- **WHEN** a repeat report of a fingerprint is refused by verification
- **THEN** the first report's fields SHALL stay

#### Scenario: A weaker repeat from an entry
- **WHEN** an entry leads to a lower severity, a rejection, a narrower citation or a conflicting fix for the same repair
- **THEN** retain the independently verified issue and its severity, preserve its citations and accept only compatible improvements
- **AND** reach the same result after a retry or publication recovery

## ADDED Requirements

### Requirement: Judge installed behavior independently
Keep ordinary rechecks. Save the ordinary result first. One subsequent entry review SHALL consider the applicable entries alongside those files’ leads and issues on either path. It may reopen rejected leads without repeating the finder. Entries SHALL never suppress a lead, justify closure, reduce severity or displace ordinary work. Only verified evidence can add an issue or sharpen its fix.

#### Scenario: A version trap with a real issue
- **WHEN** an earlier release allows a call that returns an empty answer body in `partner-api/src/routes/partners.ts`
- **THEN** still report the empty answer at its independent severity and make no claim that the installed release breaks the call

#### Scenario: Matching and missing notes
- **WHEN** the same installed package is used by two selected files, one without a note
- **THEN** review both files with their matched entries after the ordinary result and use facts only for the first
- **AND** never send unrelated workspace advice or migration entries to current judgments

#### Scenario: A Skill disappears
- **WHEN** a prior finding's entry is retired or absent on the next read
- **THEN** require the ordinary evidence of a fix before closing it and preserve its prior attribution while that finding stands
