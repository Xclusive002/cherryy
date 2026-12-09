# Cherryy design system

## Direction

Cherryy's visual direction is “Last call”: a nocturnal, tactile interface in
deep indigo, with ultramarine and orchid light. Photography leads when a
feature needs photos; the shell stays quiet so the content remains the focus.

The app shell keeps navigation even-weighted. The inbox owns the conversation
sidebar; discovery uses the existing eligible-profile feed and mutual-like rules.

```text
Mobile
[profile] [section] [search] [filters] [more]
               content
[Nearby] [Chat] [Discover] [Profile]

Tablet
           [avatar] [section] [search] [filters] [more]
[Nearby]                    content
[Chat]
[Discover]
[Profile]
                 [Your people drawer]

Desktop
[avatar] [section] [search] [filters] [more]
[Nearby] [filters panel] [Discover content]
[Chat]
[Discover]
[Profile]
```

Nearby opens the protected map placeholder. Discover uses the existing ranked
feed and mutual-like rules; it does not add a friend-request model or a second
matching engine. The app does not request device permissions at startup.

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

The destinations are Nearby, Chat, Discover, and Profile in that order on
mobile and desktop. The bottom bar uses four equal-width links, safe-area
padding, unread counts for Chat and incoming likes for Discover, and a compact
orchid active marker. Search and filters stay in the top bar; Membership, Store,
Wallet, and Settings are under More.

Chat opens at `/chat`; the former `/matches` inbox URL redirects there.
Individual conversations remain at `/chat/[matchId]`. The conversations
sidebar stays beside the conversation pane on desktop and in a drawer on tablet.

## Discover navigation map

```text
Discover tab (/app)
├── Search overlay → name search, recent searches, People and Matches
├── Likes You → pending incoming likes; Accept = like back, Ignore = pass
│   └── See all → /likes
├── Quick Add → first profiles from the existing ranked feed
├── Nearby → nearest eligible feed profiles; See all opens /nearby
├── Discover grid → ranked feed with infinite pagination
├── Filters → locally saved age, distance, location and interest filters
└── Invite and Cherryy code → share/copy the signed-in user's opaque profile link

Profile card → /people/[opaque-token]
├── Approved-photo carousel, public age/location band, bio and interests
├── Like → existing rate-limited swipe endpoint
├── Chat → only when a mutual match exists
└── More → share, report or block through existing safety endpoints
```

The Likes You section and Discover navigation badge use the same
`pendingIncomingLikesQuery`, so their counts share visibility, age, block,
report and match rules. A successful response refreshes the shell badge
immediately; the periodic refresh remains a fallback.

Distance filters are stored in kilometres and labeled in the signed-in user's
configured unit. Search supports display names because profiles have no
username field. The global-online filter is unavailable because there is no
discovery-wide presence source; online status is available only in live chats.
Profile photos are limited to moderation-approved, short-lived signed URLs.
Shared links contain encrypted opaque profile references and rotate if the
server-only service-role key changes. Viewing profiles still requires an active
signed-in Cherryy account; the QR code does not expose a raw profile/auth ID.

On desktop, Discover uses the main pane and the filter panel as the second
column; on tablet the filters are available as a drawer or sheet. On mobile,
search and filters open full-screen search and bottom-sheet overlays. The
profile preview becomes a right-side panel at desktop widths.

The UI is composed from `DiscoverExperience`, `DiscoverUiProvider`,
`DiscoverFiltersPanel`, `DiscoverSearchOverlay`, `DiscoverLikesPage`,
`DiscoverPersonPage`, `DiscoverProfileActions`, and
`DiscoverMatchCelebration`. Search and profile details use the typed
`/api/discover/*` routes; no extra matching or social graph model is introduced.

## Chat navigation map

```text
Chat tab
├── Quick Chat → /chat/[matchId]
├── Conversations → /chat/[matchId]
├── New chat → group creation preview (no group API yet)
└── Message request → local preview (no request API yet)

Conversation
├── Realtime messages, typing, presence, delivery and read receipts
├── Report/block/unmatch → existing authorized match endpoints
├── Pin/mute/hide → this-device preferences
└── Voice/video calls → controls are previews until signaling exists
```

The message-request card is typed demo data; accepting or declining it does
not affect an account. Friend requests, group messaging, voice/video signaling,
media sending, and clearing server history are not implemented. Pinning,
muting, and hiding a conversation, and saving/hiding a message, are stored
locally and do not alter server data.

The conversation list uses the latest message sender, delivery/read timestamps,
and unread state returned by `/api/matches` to render New Chat, Received, Sent,
Delivered, and Opened. Typing is available in a live conversation only.
Horizontal row actions have matching menu controls for keyboard and assistive
technology users. A swipe over a message quotes it into the composer; vertical
history scrolling remains within the message thread.

## Responsive layout

- Below 768px: compact top bar and fixed four-item bottom navigation, with
  safe-area padding.
- From 768px: top bar plus icon rail; the people drawer is available as a
  collapsible panel.
- From 1024px: the people panel becomes a persistent sidebar.

Retired media destinations have no product screens. Their former URLs redirect
to `/chat`; historical migrations and private-storage cleanup remain outside the
product UI to preserve and remove old records safely.
