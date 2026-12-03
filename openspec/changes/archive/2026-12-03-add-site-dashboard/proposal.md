# Proposal

## Why

Readers can already see what drew visitors to one person's Topics or plays to their podcast episodes. Weekly and Daily Specials would give anyone a link to what people read, watched, and listened to across CarlNotes yesterday or over the past week.

## What Changes

- Add Weekly and Daily Specials on web and mobile. Week opens at `/specials`. Day opens at `/specials/day`. Both count completed UTC days.
- Rank public Topics, Findings, and Topic Posts by distinct visitors. Rank films and podcast episodes by starts in their respective formats. Exclude Topics belonging to private Teams throughout the build.
- Use the existing Specials layout, summary strip, and Nightshift controls. Each of the five charts has its own item picker. A dropdown in the solid, neutral page-button style forms the first word of Weekly Specials or Daily Specials and sets the window for the whole page. Carl leads with a positive paragraph about that window. Visitors get readable rankings and working links in the initial HTML.
- Add Specials immediately after Topics in visitor navigation and signed-in menus. The existing New Topic action takes visitors through sign-up into Topic creation.
- Publish two indexable, self-canonical URLs, each with its own public snapshot, description, ranked Topic structured data, and cache invalidation.
- Use CSS to hide the pending AI-note skeleton and its reserved space when scripting is disabled on Brews News and every Specials page. With scripting enabled, reserve space from first paint so hydration keeps the updates rows in place. Show any available public text in full to readers with scripting disabled.
- Give Carl ranked titles, their visitor or play counts, and aggregate audience places on platform, Topic, Podcast, and Team Specials. Each note uses only the data visible in its own snapshot.
- Record the vocabulary and approved copy in the domain-model skill and the Specials table on Persona & Voice during implementation.

## Capabilities

### New Capabilities

### Modified Capabilities

- `specials-dashboards` gains a public platform Dashboard with two windows, its own routes and publication rules, and the same chart presentation as the three subject Dashboards.
- `news` specifies how the Brews News recap and Specials paragraph read when a browser cannot fetch or animate a note.

## Impact

The approved design reaches the Dashboard worker, snapshot storage, rebuild and purge paths, a public API read, the typed client, web SSR, Expo routes, and both navigation menus. It uses the existing daily counts and model budget.
