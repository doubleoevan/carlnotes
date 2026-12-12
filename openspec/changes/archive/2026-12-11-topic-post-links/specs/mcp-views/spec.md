# Spec Delta

## MODIFIED Requirements

### Requirement: The topic post MCP view shows the post with its discussion and thread

The topic post MCP view SHALL show the shared Topic Post page component from a `read_topic_post` result: the image, the
title with its author and date, the body, Carl's Take with no play button, the discussion's player, and the comment
thread. It SHALL show no editor, no Regenerate control, no take card for a Topic Post with no summary, and no chat, the
Topic Post's author included. The thread SHALL read and post through `read_hot_takes` and `post_hot_take`, and the audio
SHALL play through the audio route with a signed play token, as podcast audio does.

#### Scenario: The post renders with its player

- **WHEN** a host renders a `read_topic_post` result for a Topic Post with a discussion
- **THEN** the MCP view shows the image, the body, and the Coffee Break Discussion player, and makes no tool call on
  load

#### Scenario: A Comment posts through the tool

- **WHEN** a signed-in user posts a Comment in the MCP view
- **THEN** the view calls `post_hot_take` with the Topic Post as its target and shows the new Comment
