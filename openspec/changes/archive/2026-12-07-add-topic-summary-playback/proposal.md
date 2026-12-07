# Proposal

## Why

Readers want to hear the Topic roast summary or one Topic Finding without playing a full podcast episode. Today, interrupting a spoken chat reply also loses the listener's place.

## What Changes

- Give the Topic roast popup and the Topic page's roast card a Play button for the opening summary and one beside each Topic Finding explanation. A summary and 20 explanations give the reader 21 choices.
- Give each Topic Finding popup one button beside the “Carl’s notes” heading. It controls the same explanation as the corresponding numbered result.
- Use Play, Pause, Resume and Replay for all these buttons and for host replies in private chat and rooms on web, iOS and Android. Pause keeps the listener's exact position.
- Start speech only for the selected text. Keep chat and signed-in playback on the existing voice and user budget. Let visitors hear a public Topic’s published passages through rate-limited, shared Topic speech.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `topic-detail-page` covers the summary and Topic Finding controls in both Topic roast views and the Topic Finding popup.
- `voice-chat` covers resumable playback and the queue shared by chat and summaries.
- `team-chat` replaces the Stop action on Carl's messages in both rooms.
- `mobile-voice` covers native playback, file lifetime and control states on iOS and Android.

## Impact

Both apps use the shared spoken answer queue and their existing audio players. Visitors use a separate route that checks the current public text before serving cached audio or generating speech on the platform account. Resume reuses the loaded audio. Opening a roast with 20 results incurs no speech requests. The change needs no new speech provider, database migration or prerecorded audio.
