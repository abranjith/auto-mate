---
version: alpha
name: Auto-Mate
description: Calm and plain, with one clear thing to do on each page
colors:
  light:
    surface: "#F5F7FA"
    surface-raised: "#FFFFFF"
    text: "#17212F"
    text-muted: "#536275"
    border: "#D7E0E8"
    outline: "#74869A"
    accent: "#165DBA"
    accent-foreground: "#FFFFFF"
    accent-soft: "#E6EEFA"
    danger: "#B42318"
    danger-foreground: "#FFFFFF"
    warning: "#8A5300"
    success: "#147D46"
  dark:
    surface: "#10151C"
    surface-raised: "#1B2430"
    text: "#EAF0F6"
    text-muted: "#A9B9C9"
    border: "#344252"
    outline: "#6F8399"
    accent: "#7BB4FF"
    accent-foreground: "#102033"
    accent-soft: "#1A3353"
    danger: "#FF8D82"
    danger-foreground: "#33100C"
    warning: "#E8B75E"
    success: "#71D69A"
typography:
  headline: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 1.5rem, fontWeight: 700, lineHeight: 1.25 }
  title: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 1.25rem, fontWeight: 600, lineHeight: 1.3 }
  subtitle: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 1rem, fontWeight: 600, lineHeight: 1.5 }
  body: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 1rem, fontWeight: 400, lineHeight: 1.5 }
  small: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 0.875rem, fontWeight: 400, lineHeight: 1.5 }
  figure: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 1.5rem, fontWeight: 600, lineHeight: 1.2 }
  tab-label: { fontFamily: "ui-sans-serif, system-ui, sans-serif", fontSize: 0.75rem, fontWeight: 500, lineHeight: 1.2 }
  exact: { fontFamily: "ui-monospace, Consolas, monospace", fontSize: 0.8125rem, fontWeight: 400, lineHeight: 1.55 }
rounded: { control: 8px, panel: 12px }
spacing: { xs: 4px, sm: 8px, md: 16px, lg: 24px, xl: 32px, xxl: 40px }
motion:
  surface-enter: { duration: 200ms, timingFunction: ease-out }
components:
  button-primary:
    backgroundColor: "{colors.light.accent}"
    textColor: "{colors.light.accent-foreground}"
    rounded: "{rounded.control}"
    minHeight: 44px
  button:
    backgroundColor: "{colors.light.surface-raised}"
    borderColor: "{colors.light.outline}"
    textColor: "{colors.light.text}"
    rounded: "{rounded.control}"
    minHeight: 44px
  current-panel:
    backgroundColor: "{colors.light.surface-raised}"
    borderColor: "{colors.light.border}"
    rounded: "{rounded.panel}"
    padding: 24px
---

## Overview

Auto-Mate is for people who work with spreadsheets and do not write code. It should feel calm, plain, and honest: it says what it knows, what it was told, and what it cannot promise.

The memorable element is the count: **40 → 35 rows**, large and exact, next to the question "Did this do what you wanted?".

## Colors

Names match the CSS variables in `packages/web/src/design-system/theme.css`. Four are new: `outline`, `accent-soft`, `danger-foreground`, and `warning`. `border` keeps its value but is now for separators only.

- **accent**: the one filled button, links, focus, and the current place. Nothing decorative.
- **accent-soft**: pressed and selected controls, with accent text and border.
- **border**: the line between two rows of a list, and the edge of a panel. It is too faint for a control.
- **outline**: the edge of every field, button, and drop zone, at 3:1 or better against its background.
- **warning**: something to look at that may be fine, such as an empty result or a warning on this run.
- **danger**: something failed, or something will be deleted. On a filled red button, use `danger-foreground`; white on the dark theme's red is not readable.
- **success**: a finished check. Always with words or a tick.

Color never carries meaning alone.

## Typography

The system font, for speed and familiarity. One `headline` for each page, `title` for sections, `subtitle` inside them. `small` is for facts and explanations, never for the only copy of a warning about this run. `figure` uses tabular numbers. `exact` is for text shown exactly as sent or produced, and for codes to copy.

## Layout

- Pages are one centered column of at most 47rem. Setup and forms are at most 42.5rem. The top bar is at most 64rem. The full-size viewer is at most 90rem.
- Page sides are 24px, and 16px below 768px. Panels have 24px inside, and 16px below 480px.
- Sections are separated by space and a heading, never by a line. Space between sections is 32px, inside a section 16px, and between a heading and its own line 8px or less.

| Width | What changes | Why |
|---|---|---|
| 480px | Below: the trail becomes "Step 3 of 4", and dialogs become bottom sheets | Four steps do not fit |
| 768px | Below: bottom bar. From: top bar | Seven places fit from here |

Label and value pairs wrap by the space they have, not by screen width. Targets are 44px on coarse pointers; small buttons, links, and folds may be 36px with a mouse.

## Elevation & Depth

No shadows. A page is `surface`; the current panel, fields, and bars are `surface-raised`. Dialogs add a dimmed backdrop.

## Shapes

8px corners on controls, 12px on panels and dialogs. Borders are 1px. Warning and danger notes have a 3px line on the left and no box. Neutral notes are small muted text without a line. Icons are used only in the bottom bar, as 22px outlines with a label, and for the favorite star, which has a spoken name.

## Motion & Micro-interaction

A new current panel fades and rises slightly once, in 200ms, and only when the person has not asked for reduced motion. Progress uses the browser's own bar. Nothing else moves.

## Voice & Content Strategy

Short, everyday sentences. Say what happened, then what to do. State limits plainly and without alarm.

- Good: "Anthropic did not accept the request. The key was not saved."
- Bad: "Authentication error: provider rejected credentials (401)."

Buttons say what will happen: "Run with another file", not "Submit".

## Components

- **Button**: outlined by default. One filled button on a page. A disabled main button has its reason beside it. A working button keeps its size and changes its words.
- **Field**: a visible label above it. Help and errors go below, joined to the field. Errors use danger text and say how to fix the value.
- **Focus**: a 2px accent ring, 2px outside the control, on everything that takes the keyboard.
- **Current panel**: the only box on a page.
- **List row**: text first, actions after. Actions move under the text when they do not fit. One hairline between rows, none before the first or after the last.
- **Fold**: plus or minus, then a label that says what is inside.
- **Note**: warning or danger, by its left line and first words.
- **Dialog**: names what it is about. For a deletion, focus starts on the button that keeps the thing.
- **Generated content**: always inside its frame. Auto-Mate's own controls are outside it and never on top.
- **Table**: scrolls inside its own area, with a fixed header row and, full size, a fixed first column. Numbers align right.

## Do's and Don'ts

- Do lead with the decision, and put details in folds below.
- Do show assumptions and what is sent in full.
- Do separate what Auto-Mate counted from what the script says.
- Don't put a box around something the person does not need to act on.
- Don't add a divider, a second column, or a heading where space or one fold is enough.
- Don't show execution numbers, file paths, or codes outside technical details.
- Don't say or suggest that a program is contained, isolated, or safe.
- Don't use tiles, icons, or color to make a number look more important than it is.
