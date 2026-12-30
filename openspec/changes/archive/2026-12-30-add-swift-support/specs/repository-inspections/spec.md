## MODIFIED Requirements

### Requirement: A Gemfile of phone tools makes no Ruby project

A `Gemfile` without Ruby code below its root SHALL qualify no Ruby workspace and enable no Ruby folder rule. A `Rakefile` and files below `fastlane/` SHALL NOT count as that code. A phone-tools-only Gemfile SHALL contribute no gem changes. `Fastfile` SHALL stay excluded. Tech Stack SHALL admit `Podfile` and its lock as bounded dependency metadata independently of Ruby eligibility.

#### Scenario: An iPhone app
- **WHEN** a Swift repository holds a `Gemfile` with `cocoapods` and `fastlane`, a `Podfile` and `fastlane/Fastfile`
- **THEN** Tech Stack ignores the Ruby tooling, reads pod declarations as data and leaves the Fastfile out

#### Scenario: Phone tools beside a script
- **WHEN** the same repository also holds `scripts/release.rb`
- **THEN** the report holds no package change for `cocoapods` or `fastlane`

## ADDED Requirements

### Requirement: Swift selection agrees across the read
All kinds SHALL apply the same Swift exclusions and Git attributes in measurement, quotes, workspace picks, pinning, archives, expansion and stored evidence. They SHALL exclude generated Swift, build output, vendored sources, asset catalogs, storyboards and xib files. Test source SHALL be limited to Quality and the Security secret scan. Tech Stack SHALL keep test dependency declarations and applicable project metadata.

#### Scenario: Source and build products
- **WHEN** a selected module contains hand-written code alongside `.build/`, `DerivedData/`, `Pods/`, `Carthage/`, `SourcePackages/`, `*.generated.swift`, `*.xcassets/`, storyboards and xib files
- **THEN** only the hand-written source counts toward the source read, with the same paths and bytes at quote and pin

#### Scenario: A UI test has an ordinary filename
- **WHEN** a project has a UI test target with a custom directory, `Tests/`, `*Tests.swift`, and a helper shared with production
- **THEN** test-only code stays out of Performance, Tech Stack and ordinary Security subjects
- **AND** the shared helper remains production code and the test package declaration stays eligible for Tech Stack

### Requirement: Swift files reach applicable subjects
The reader SHALL admit relevant Swift app, library and server files to their subjects without requiring a static candidate. Uncertain membership or operations SHALL keep applicable files available and explain unresolved scope. A Swift-only signal SHALL NOT widen another language's scope.

#### Scenario: Server code under a client folder
- **WHEN** a server target sits under a folder named client beside a screen target
- **THEN** its handlers and supporting code remain available for applicable server subjects and screen files reach their own subjects

### Requirement: Swift settings stay private
All model inputs, stored model evidence, telemetry, film and public output SHALL exclude credentials. An unproved private package address SHALL stay inside the authorized repository boundary, even on a public host. Redaction SHALL precede note reuse and every fallback request.

#### Scenario: A token and a private package
- **WHEN** a package URL contains user information, a private path recurs in source, and secrets occur in project settings, plist, Podfile and xcconfig text
- **THEN** neither raw nor decoded values reach any external request, public artifact or log
- **AND** a change to the visible masked input invalidates only affected notes

#### Scenario: A setting cannot be decoded safely
- **WHEN** a binary plist or malformed credential setting defeats safe parsing
- **THEN** the reader withholds unsafe text, names the coverage gap and proceeds with the other files
