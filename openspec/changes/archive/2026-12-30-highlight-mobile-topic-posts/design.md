# Design

## Context

Web colors each code block after rendering its paragraphs. Mobile passes the whole article to EnrichedText, whose code style accepts one foreground color.

## Goals / Non-Goals

Keep the shared TopicPostPage, the native rich text reader and the web reader’s server output. This change covers reading written Topic Posts. It leaves the native editing controls, chat and Tasting Notes alone.

## Decisions

- Move the existing highlighter’s portable functions into core. Keep DOM updates in web. A second grammar set could choose different languages for the same untagged examples.
- Give the mobile body adapter separate rich text and code sections. Preserve the surrounding HTML for the native reader and draw each code block as one selectable text with nested colored runs. A WebView would duplicate the article layout and link handling.
- Keep the code string independent of highlighting. Apply only color to the runs so loading or changing themes preserves wrapping and text selection.

## Risks / Trade-offs

- Splitting inside a list could damage numbering. Keep surrounding structures intact and test mixed articles and older document wrappers.
- Loading grammars for every article would slow ordinary reads. Load on demand and retain readable text if highlighting fails.

## Migration Plan

Ship with the clients. Reverting the renderer restores the old appearance without changing stored posts.
