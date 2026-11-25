---
name: cherry-design
description: Use for any Cherry UI work (landing page, onboarding, discovery deck, matches, chat, settings, emails). Produces a distinctive purple and blue interface with a point of view, and avoids generic SaaS or AI-template styling.
---

# Cherry design skill

Act as the design lead at a studio hired because the client rejected a generic proposal. The client wants Cherry to look like nothing else in dating. Make opinionated choices. Never fall back on defaults.

## The product, for grounding

Adults, 18+, anywhere in the world, who want something casual and say so. The mood is late evening: the phone lit up in a dark room, a message you were hoping for. Confident, warm, a little mischievous, never crude. The interface must feel safe and consent-forward without sounding corporate.

## Direction: "Last call"

A nocturnal, tactile look built from photo-booth strips, contact sheets and torn tape, set in deep indigo with ultramarine and violet light. Photography is the hero.

### Palette (named tokens, define as CSS variables)

- `--ink` #0E0B2B: base background (deep violet-navy, never neutral grey or #000)
- `--ultramarine` #2B3CFF: primary blue, used for actions and links
- `--orchid` #8A4DFF: primary purple, used for highlights and selected states
- `--mist` #C9C6FF: secondary text and strokes on dark
- `--paper` #EDE9FF: light surfaces (chat bubbles, sheets, form panels) for contrast
- `--spark` #FF3B6B: cherry red, allowed ONLY for the match moment, unread dots and destructive confirmations. Tiny amounts.

Photos get a duotone treatment (shadows toward `--ink`, highlights toward `--orchid`/`--mist`) so every profile feels like one world, with the original colors revealed on tap or in full view.

### Type

- Display: Fraunces (variable, use the SOFT and WONK axes, heavy weights, tight tracking). Names are set very large and may overlap the photo edge.
- Body and UI: Instrument Sans. Clearly different from the display face.
- Sentence case everywhere. No tracked-out all-caps eyebrows. No single accented word inside a headline.
- Line length under 70 characters. Define a real type scale (for example 14, 16, 20, 28, 44, 72) and stick to it.

### Layout and shape

- Asymmetric, layered compositions. Overlap photo, name and tape labels. Break the grid on purpose in one place per screen.
- Profile card: full-bleed duotone photo, name in huge display type, an "intent tape" label (angled slightly, hand-cut edge) saying what they are after and when. Distance band and city sit quietly below.
- Mixed radii with meaning: photos have sharp or slightly clipped corners, controls are fully round, sheets have one large top radius. Do not give everything the same rounded card.
- Depth comes from layering and light (soft violet bloom behind the active photo), not identical grey drop shadows.
- Chat: received messages on `--paper`, sent messages in `--ultramarine`, a thin timeline rail on the left. First-message helpers are consent-forward ("Say what you're up for").

### Signature moments (spend the boldness here, keep the rest quiet)

1. The match moment: the two photos slide together and overlap, a single `--spark` flash, then settle. About 700 ms. Respect `prefers-reduced-motion` with a simple cross-fade.
2. The swipe deck: spring physics, cards tilt with the drag, intent tape stays readable while moving.
   No scroll-triggered fade-up on every section. No hover lift on every card. Motion answers a user action or marks the match.

## Never do

- Glassmorphism panels, gradient wash backgrounds as decoration, identical rounded cards with the same soft shadow.
- Centered hero with a phone mockup, three-column feature grid with icons in circles, emoji as icons, numbered 01/02/03 markers unless it is a real sequence.
- Near-black plus one neon accent, cream plus terracotta, newspaper hairline layouts.
- Spaced em-dash labels, middle-dot meta strings, arrows appended to every button.
- Stock "swipe right" or "find your soulmate" copy. Cherry is direct: say what it is.

## Process for every new screen or component

1. Write a compact plan: palette tokens used, type roles, a one-sentence layout concept plus an ASCII wireframe, and the one memorable element.
2. Review the plan against the "Never do" list and against what any dating app would produce. Revise anything generic and say what changed.
3. Build with tokens only (no raw hex in components). Then critique: remove one decoration.
4. Quality floor: mobile-first (360 px up), visible keyboard focus, AA contrast, reduced motion, labeled inputs, 44 px touch targets.

## Copy rules

Active voice, sentence case, name things the way users would. Buttons say what happens ("Send like", "Unmatch", "Save changes") and the confirmation uses the same word. Errors say what went wrong and how to fix it, without apologizing. Empty states point to the next action.
