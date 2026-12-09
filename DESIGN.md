# Cherryy design system

## Direction

Cherryy's visual direction is “Last call”: a nocturnal, tactile interface in
deep indigo, with ultramarine and orchid light. Photography leads when a
feature needs photos; the shell stays quiet so the content remains the focus.

The app shell uses one deliberate break from a standard dating-app grid: the
camera tab is a larger, framed center action on mobile.

```text
Mobile
[profile] [section] [search] [friends] [more]
               content
[Nearby] [Chat] [Camera] [Reels] [Stories]

Tablet
           [avatar] [section] [search] [actions]
[icon rail]                content
                 [Your people drawer]

Desktop
           [avatar] [section] [search] [actions]
[icon rail] [people sidebar] [content]
```

The Nearby tab opens the existing discovery feed. Its location-led map route
is a protected placeholder. Camera is also a protected placeholder, not a
capture feature, and the tab does not request device permissions. Reels and
Stories remain protected placeholders until their feature steps are ready.

## Tokens

Tokens are defined in `src/client/design/tokens.css` and consumed by app
styles in `src/app/globals.css`.

| Role                            | Token                                   |
| ------------------------------- | --------------------------------------- |
| Base surface                    | `--ink`                                 |
| Primary action/highlight        | `--orchid`                              |
| Secondary action/link           | `--ultramarine`                         |
| Secondary text and strokes      | `--mist`                                |
| Light surface                   | `--paper`                               |
| Match/unread/destructive moment | `--spark`                               |
| Display and body type           | `--typeface-display`, `--typeface-body` |
| Focus                           | `--focus-ring`                          |

Semantic aliases (`--bg`, `--surface`, `--text`, `--primary`, and related
tokens) let components follow the user's light or dark color-scheme preference.
Do not add raw palette colors to component styles.

## Type and shape

- Fraunces is reserved for display text and section titles.
- Instrument Sans is used for controls, body text, and navigation.
- Controls use pill shapes; content panels use asymmetric corners; photos use
  clipped corners.
- Interactive targets remain at least 44px where practical. Keyboard focus is
  visible, and reduced-motion preferences disable route animation.

## Navigation

The primary destinations are Nearby, Chat, Camera, Reels, and Stories.
Desktop adds Profile to the icon rail. Search, Find friends, and the More menu
stay in the top bar; Membership, Store, Wallet, and Settings are under More.

Chat continues to enter through the existing mutual-match route. The people
sidebar links to eligible chats and the existing discovery feed; it does not
change chat authorization.

## Chat navigation map

```text
Chat tab
├── Stories row → /stories/[id] (viewer preview)
├── Quick Chat → /chat/[matchId]
├── Conversations → /chat/[matchId]
├── New chat → group creation preview (no group API yet)
└── Message request → local preview (no request API yet)

Conversation
├── Realtime messages, typing, presence, delivery and read receipts
├── Report/block/unmatch → existing authorized match endpoints
├── Pin/mute/hide → this-device preferences
└── Voice/video/media → controls are previews until their services exist
```

Stories and the message-request card are typed demo data. The requests,
stories, and group-chat APIs/data models do not exist yet; accepting or
declining these samples does not affect a real account. Group creation,
voice/video calling, media sending, and clearing server history also remain
unwired. Pinning, muting, hiding a conversation, and saving/hiding a message
are stored locally and do not alter server data.

The conversation list uses the latest message sender, delivery/read timestamps,
and unread state returned by `/api/matches` to render New Chat, Received, Sent,
Delivered, and Opened. Typing is available in a live conversation only.
Horizontal row actions have matching menu controls for keyboard and assistive
technology users. A swipe over a message quotes it into the composer; vertical
history scrolling remains within the message thread.

## Responsive layout

- Below 768px: compact top bar and fixed five-item bottom navigation, with
  safe-area padding.
- From 768px: top bar plus icon rail; the people drawer is available as a
  collapsible panel.
- From 1024px: the people panel becomes a persistent sidebar.

## Placeholder copy and next steps

Placeholder screens say what is not available yet and provide an existing,
working action. They do not imply that map discovery, capture, or media feeds
are operational. Implement those capabilities only in their respective
follow-up steps, with their own permission, privacy, and authorization checks.
