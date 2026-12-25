# Design

- **The image alone, not a smaller title.** A phone's day column is 39 pixels wide and its entry 30, so a 48-pixel
  thumbnail and a title never fit. The image keeps its 3:2 shape at the entry's width.
- **A skipped image is muted.** It has no title to strike through, and a line across the image reads as clutter. It
  shows at 40% with no border or fill, and a past entry at 60% with its fill.
- **The line goes behind the entries, not away.** The entries' own fills hide it, and it still shows beside them and in
  the hour column. FullCalendar sets its layer with an important rule, so the web's rule is important too. The app sets
  it through super-calendar's theme.
- **The breakdown keeps its columns.** Half the gap between the columns and a narrow Topic column that wraps fit all
  four at 375 pixels. Larger system text in the app still scrolls the table sideways.
- **No hint on a phone or on an empty calendar.** A phone's card is only as tall as its heading, and an empty calendar
  has nothing to press.
