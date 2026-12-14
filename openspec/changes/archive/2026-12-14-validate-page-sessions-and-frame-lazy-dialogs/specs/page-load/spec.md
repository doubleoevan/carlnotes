## ADDED Requirements

### Requirement: A dialog that loads on intent shows its loading and failed states in the dialog frame

A dialog that loads on intent SHALL open the Nightshift dialog at once, showing the loading state while its code
loads, and SHALL replace it with the dialog once the code has loaded. If the load fails, the dialog SHALL show "That
didn't load" with "Carl couldn't load this. Try again.", a Cancel button if the dialog can close, and Try again, which
loads the code again. Closing the dialog SHALL close it as Cancel does.

#### Scenario: A slow dialog shows the loading state in its frame

- **WHEN** a user opens a confirmation whose code has not loaded yet
- **THEN** the dialog opens with the loading state, and the confirmation replaces it once its code loads

#### Scenario: A failed dialog can be retried or cancelled

- **WHEN** a dialog's code fails to load
- **THEN** the dialog shows "That didn't load" with Cancel and Try again, Try again loads the code again and shows the
  dialog, and Cancel closes it

#### Scenario: Content inside an open popover fails in place

- **WHEN** the share options' code fails to load inside the open share popover
- **THEN** Cancel and Try again show in the popover, with no second dialog

#### Scenario: A dialog that loaded behind the frame returns focus to its opener

- **WHEN** a keyboard user opens a dialog whose code loads behind the frame, then closes the dialog
- **THEN** focus returns to the control that opened it
