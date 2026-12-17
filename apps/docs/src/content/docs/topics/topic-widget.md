---
title: Add a topic widget to your site
description: Put a live card for a public topic on your own site, with its latest findings and Coffee Break.
sidebar:
  order: 10
---

A topic widget puts a public topic on your own site. It shows the topic's name and image, its five newest findings with
Carl's reason for each, and its latest Coffee Break film and podcast, which both play right in the widget. Subscribe
opens the podcast on CarlNotes, ready to add to your podcast app. Carl keeps it fresh after every
brew.

**Follow** sits at the top right beside CarlNotes. The topic name lines up with the top of the image. The description
starts below the name and wraps under the image when it needs more room.

Visitors who click a finding, **Follow**, or a podcast episode's title open CarlNotes in a new tab. Nothing in the
widget signs anyone in or sets a cookie on your site.

## Copy the widget

1. Open the topic and select **Share**.
2. Select **Add Widget**. The dialog opens with the title **Topic Widget** or **Inspection Widget** for an inspection Topic.
3. Choose a theme and a format, then select **Copy**.

The row works only for a public topic. On an invite or private topic it shows why, and the topic's owner can make the
topic public from it. A post's share menu has no widget.

The dialog shows the live widget under the theme choice, so you see what your visitors will see before you copy
anything.

## Pick a theme

- **Auto** matches each visitor's light or dark setting.
- **Light** and **Dark** keep the widget in one theme.

## Pick a format

- **HTML** is the frame and a small script. Paste both where the widget should go. The script sizes the frame to the
  widget, so nothing scrolls inside it, and the widget takes your site's font.
- **Embed URL** is the frame's address alone, for a site builder or CMS that adds its own frame. Without the script, the
  frame keeps the height you give it and the widget uses the system font. Start at 560 pixels and adjust.
- **Prompt** asks a coding agent to add the HTML for you. Paste it into the agent and name the page. If you name none,
  the agent puts the widget where your site shows news, press, or updates. It fits the widget to your framework and
  changes nothing else.

## If your site sets a Content Security Policy

Allow `https://carlnotes.com` in `frame-src` and `script-src`. The Prompt tells the agent to do this.

## How fresh is it?

The widget shows what the topic page shows. New findings appear within a few minutes after a brew finishes.

If the topic becomes private or is deleted, the widget shows a short line from Carl and nothing of the topic.
