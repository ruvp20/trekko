# trekko — Complete System Architecture, Logic & Workflows

**trekko** is an open-source (MIT-licensed), offline-capable Progressive Web App (PWA) for collaborative trip planning, day-by-day itinerary building, live world destination mapping, and Splitwise-style multi-currency group expense management backed by **Cloudflare Pages Functions** and **Cloudflare D1**.

- **Production URL**: `https://trekko1.pages.dev`
- **Cloudflare D1 Database**: `trekko-db` (`c95c49b9-ef32-430c-9b7f-a377285f822b`)
- **Repository**: `https://github.com/ruvp20/trekko` (`main`)
- **License**: MIT ([LICENSE](./LICENSE))

---

## 1. Visual System, Typography & Stack

### Core Technology Stack

| Layer | Technologies Used |
| --- | --- |
| **Frontend Framework** | React `19.3.1`, TypeScript (`~6.0.2`), Vite `8` (`@tailwindcss/vite`) |
| **Styling & Design System** | Tailwind CSS v4, custom Hairline UI primitives (`src/components/*`), `lucide-react`, `tw-animate-css`, `shadcn` utilities |
| **3D Landing Visuals** | `three` (`0.187.0`), `@react-three/fiber` (`9.8.2`), `@react-three/drei` (`10.7.9`) |
| **Typography** | `Comic Neue` (`400`, `700`) for `h1`–`h6` & `.font-heading`; `Inter` (`300`–`700`) for `body`, `p`, `input` |
| **Backend & Database** | Cloudflare Pages Functions (`functions/api/*`) + Cloudflare D1 (SQLite) |
| **PWA & Offline Engine** | Web App Manifest (`public/manifest.webmanifest`), Service Worker (`public/sw.js`), FIFO Sync Queue (`src/lib/sync-queue.ts`) |
| **Testing** | Node native test runner (`node --import ./tests/register.mjs --test tests/*.test.ts`), ESLint `10`, `tsc --noEmit` |

### Light-Only Color Tokens (`src/index.css`)

| Token | Hex / Value | Usage |
| --- | --- | --- |
| `--background` | `#f6f7f4` | App canvas off-white, authenticated PWA `<meta name="theme-color">`, `AppShell` sticky header |
| `--primary` / `--ring` / `--chart-1` | `#06402b` | Forest green brand accent, landing gradient backdrop, hero cards, unauthenticated `theme-color` |
| `--card` / `--popover` | `#ffffff` | Surface cards, modals, dialogs |
| `--foreground` | `#0c2118` | Primary typography |
| `--secondary` / `--accent` | `#e7efe9` | Soft green pills, active chips, category icon badges |
| `--muted` | `#ecefe9` | Subtle containers, inactive tracks |
| `--muted-foreground` | `#5a6a61` | Captions, metadata, world map base dots |
| `--destructive` | `#c45e52` | Delete actions, owes indicators, validation warnings |
| `--chart-2` / `--chart-3` / `--chart-4` | `#1f7353` / `#d9a14a` / `#4e8b73` | Progress arcs, chart rings, pill highlights |

---

## 2. Repository & Module Map

```text
trekko/
├── index.html                           # Root HTML, viewport-fit=cover, dynamic theme-color base (#f6f7f4)
├── vite.config.ts                       # Vite config + /api proxy to https://trekko1.pages.dev in local dev
├── migrations/
│   ├── 0001_init.sql                    # Base `trips` table
│   ├── 0002_users.sql                   # `users` auth table
│   ├── 0003_expense_module.sql          # Relational expense/settlement/category/audit/notification tables
│   └── 0004_rbac_alphanumeric.sql       # `owner_username` column + ownership & membership indexes
├── functions/api/
│   ├── _db.ts                           # D1 schema bootstrap, minor-unit validator, batch persistence, join-code finder
│   ├── auth.ts                          # POST /api/auth (PBKDF2-SHA256 auth + auto-registration)
│   ├── health.ts                        # GET /api/health (D1 availability & trip count check)
│   ├── trips/
│   │   ├── index.ts                     # GET /api/trips (workspace-scoped) & POST /api/trips (create)
│   │   ├── [id].ts                      # GET / PUT / DELETE /api/trips/:id (RBAC + merges + cascade delete)
│   │   └── join.ts                      # POST /api/trips/join (join/rejoin via 6-char code)
│   ├── expenses/index.ts                # POST /api/expenses (create/update/delete/comment + idempotency + 409 lock)
│   └── settlements/index.ts             # POST /api/settlements (record & confirm repayments + idempotency)
├── public/
│   ├── manifest.webmanifest             # PWA standalone metadata (`theme_color: #f6f7f4`)
│   ├── sw.js                            # Service worker (`trekko-v4`) for offline asset & navigation shell caching
│   ├── _headers                         # Cloudflare Pages cache headers (no-cache sw/manifest, immutable assets)
│   └── icons/                           # icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
├── src/
│   ├── App.tsx                          # Error boundary, auth routing (Landing vs AppShell), dynamic PWA theme bar
│   ├── index.css                        # Tailwind v4 tokens, Comic Neue + Inter @fontsource imports, RTL keyframe animations
│   ├── types/trip.ts                    # Complete TypeScript domain types (Trip, Traveler, TripExpense, SettlementRecord, etc.)
│   ├── data/constants.ts                # 9 supported currencies & 17 built-in expense categories
│   ├── context/trip-context.tsx         # Central workspace state, isolated local caches, RBAC helpers, 4s live polling
│   ├── lib/
│   │   ├── cloud-api.ts                 # HTTP API client, x-trekko-user header management, offline SHA-256 fallback
│   │   ├── sync-queue.ts                # Strict FIFO outbox queue (localStorage + IndexedDB)
│   │   ├── join-code.ts                 # Mixed 6-character alphanumeric code generator + URL invite encode/decode
│   │   ├── expense-engine.ts            # Integer minor-unit split engine (8 modes), FX, ledger, greedy/pairwise debt graph, RBAC
│   │   ├── expense-export.ts            # 5-section CSV & printable HTML/PDF report builder
│   │   ├── geocoder.ts                  # 196-entry offline gazetteer + Open-Meteo & Nominatim runtime geocoder
│   │   ├── image-utils.ts               # Client-side cover compression (max 1080px JPEG @ 0.76)
│   │   ├── receipt-ocr.ts               # Receipt compression (max 1280px JPEG / 1.2 MB PDF) + TextDetector & line parser
│   │   └── trip-math.ts                 # Major currency formatting helpers
│   ├── pages/
│   │   ├── landing-page.tsx             # Forest-green landing hero, staggered `trekko.` reveal, 3D particle Earth, login CTA
│   │   ├── home-page.tsx                # Active trip hero, KPIs, 3 Hairline charts (Donut, ActivityRings, PillarChart)
│   │   ├── trips-page.tsx               # Trip list, status filters, Owner/Member RBAC controls, live World Map (`LiveMap`)
│   │   ├── plan-page.tsx                # Day tabs, stop timeline/reorder, Day X linked expenses, notes, checklists
│   │   ├── expenses-page.tsx            # 4-section Splitwise module (Overview, Expenses, Balances, Insights)
│   │   └── you-page.tsx                 # Profile editing, currency preference, PWA install badge, Cloud Sync (D1) status
│   └── components/
│       ├── ui/3d-globe.tsx              # Three.js globe with 600k/220k particle shell, hover pause, destination pins
│       ├── live-map.tsx                 # Dotted equirectangular SVG world map with WAAPI ripple pings & curved route arcs
│       ├── liquid-tabs.tsx              # Spring-driven morphing SVG pill navigation (desktop top + mobile bottom dock)
│       ├── command-palette.tsx          # Global Cmd/Ctrl+K quick navigation & action palette
│       ├── date-picker.tsx              # Single-date Hairline calendar picker (top-layer portalled z-[80])
│       ├── date-range-picker.tsx        # Liquid range band travel-date picker (top-layer portalled z-[80] + auto-flip)
│       ├── time-picker.tsx              # Hairline cylindrical Time Roller (Hour/Min/AM-PM wheel drums, z-[80] portal)
│       ├── wheel-picker.tsx             # 3D cylindrical Wheel / WheelPicker UI + use-wheel-drum.ts motion engine
│       ├── expenses/*                   # ExpenseCard, ExpensesBalancesView, ExpensesInsightsView
│       └── planner/*                    # AppShell, Modals (Create/Join/Share/Delete/AddStop/Login), ExpenseEditorDialog, ItemizedBillEditor, SettleUpDialog
└── tests/
    ├── register.mjs                     # Custom ESM hook stripping `@/` aliases & `.ts` extensions for Node test runner
    ├── expense-engine.test.ts           # 10 suites testing math, splits, FX, OCR, join codes & RBAC helpers
    └── backend-api.test.ts              # 4 integration tests using InMemoryD1Mock across endpoints & RBAC isolation
```

---

## 3. Core Application Workflows

### 3.1 Entry, Authentication & Dynamic PWA Top Bar

```mermaid
flowchart TD
    Boot["App Boots (AppContent)"] --> CheckAuth{"isAuthenticated = Boolean(authSession) || isStandalonePWA"}
    CheckAuth -- "false" --> Landing["Render LandingPage (#06402B)"]
    Landing --> SetGreenBar["Sync theme-color=#06402B & status-bar=black-translucent"]
    Landing --> AuthActions{"User Action"}
    AuthActions -- "Login" --> LoginDialog["LoginDialog -> POST /api/auth"]
    AuthActions -- "Use offline locally" --> LocalMode["Create mode: local + Stable Device UID"]
    AuthActions -- "Join by code" --> JoinFlow["JoinTripDialog -> POST /api/trips/join"]

    LoginDialog -- "200 / 201 OK" --> SwitchWorkspace["Load trekko-state-v1:username + Sync D1"]
    LoginDialog -- "Network offline" --> LocalSHA["SHA-256 check against trekko-local-users-v1"]
    LocalSHA --> SwitchWorkspace
    LocalMode --> SwitchWorkspace
    JoinFlow --> SwitchWorkspace

    CheckAuth -- "true" --> AppShell["Render AppShell (#F6F7F4)"]
    SwitchWorkspace --> AppShell
    AppShell --> SetLightBar["Sync theme-color=#f6f7f4 & status-bar=default"]
```

1. **Authentication Modes (`functions/api/auth.ts`, `src/lib/cloud-api.ts`)**:
   - **Cloud Account (`POST /api/auth`)**: Accepts `username` (`2–32` chars, trimmed lowercase key) and `password` (`4–128` chars). Uses Web Crypto `PBKDF2` (`SHA-256`, `10,000` iterations, `256`-bit derived key, `16`-byte random hex salt, constant-time hex comparison `timingSafeEqualHex`). If the username does not exist yet, it **auto-registers** the account (`201 Created`); otherwise it verifies the password (`200 OK` or `401`). On successful login online, credentials are also hashed into `localStorage["trekko-local-users-v1"]` via `SHA-256` (`localOfflineAuth`) so returning to the app offline still authenticates locally.
   - **Offline / Standalone PWA (`continueLocalOffline` / `isStandalonePWA`)**: Standalone PWAs skip the marketing landing screen immediately (`isAuthenticated = Boolean(authSession) || isStandalonePWA`). Anonymous local users are assigned a persistent browser identifier stored in `localStorage["trekko-device-uid-v1"]` (`local-<12 hex chars>`) via `getStableLocalDeviceId()`, preventing collisions with other anonymous users in Cloudflare D1.
2. **Dynamic PWA Status Bar / Notch Matching (`src/App.tsx`, `index.html`, `app-shell.tsx`)**:
   - `index.html` configures `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />` and `<meta name="theme-color" content="#f6f7f4" />`. `public/manifest.webmanifest` matches `"background_color": "#f6f7f4"` and `"theme_color": "#f6f7f4"`.
   - `AppContent` in `src/App.tsx` updates `meta[name="theme-color"]`, `meta[name="apple-mobile-web-app-status-bar-style"]`, `html.style.backgroundColor`, and `body.style.backgroundColor` dynamically: `#06402B` + `"black-translucent"` on the green `LandingPage`, and `#f6f7f4` + `"default"` inside `AppShell`.
   - `AppShell`'s sticky `<header>` uses solid `bg-background pt-[env(safe-area-inset-top)]` (and `landing-page.tsx` uses `pt-[env(safe-area-inset-top)]`) so camera cutouts and battery indicators blend directly into the app chrome without scrolled cards bleeding behind them.

---

### 3.2 Cloud Sync, Localhost Proxy & Live Multi-Device Runtime Updates

- **Local Development Proxy (`vite.config.ts`)**: Any `/api/*` call made on `http://localhost:5173` proxies directly to `https://trekko1.pages.dev` (`changeOrigin: true, secure: true`), letting local development share the exact same live Cloudflare D1 workspace as production.
- **Per-User Workspace Isolation (`src/context/trip-context.tsx`)**:
  - Browser state is stored strictly per account key: `trekko-state-v1:<username>` (`trekko-state-v1:local` for anonymous PWA mode).
  - Switching accounts via `loginWithCredentials` or `logoutToLanding` swaps/clears in-memory state (`tripsRef.current = []` on logout) so one user's trips never leak into another user's session on shared browsers.
  - All cloud responses are transformed by `localizeTripForUser(trip, requesterId, fallbackDisplayName)`, recalculating each member's local `isSelf` flag cleanly for the active viewer without altering D1 ownership fields.
  - Cross-tab synchronization uses `BroadcastChannel("trekko-sync-v1")` gated by `resolveTripRole(updated, requesterIdentity) !== null`.
- **Automatic Live Runtime Member & State Sync (`pullCloudWorkspace`)**:
  1. Runs automatically on mount and on account switch (`GET /api/health` + `drainSyncQueue` + `GET /api/trips`).
  2. Polls every **4 seconds** (`window.setInterval(..., 4000)`) while online and tab-visible (`!document.hidden`), as well as immediately on `window` `focus` and `visibilitychange` (debounced at `>= 2500ms`).
  3. **Queue Safety**: If pending local outbox mutations exist (`readSyncQueueSync().length > 0`), `pullCloudWorkspace` drains the outbox first and aborts overwriting local state until the queue reaches `0`.
  4. **Runtime Join Detection**: Compares incoming `members` per trip against `tripsRef.current`. Whenever a new active member (`!m.isSelf && m.status !== "left"`) appears who was not previously in that trip, trekko triggers an instant toast (`"<Member> joined <Trip>"`) and renders them inside member chips and split lists without reloading.

---

### 3.3 Offline-First PWA & Strict FIFO Sync Queue (`src/lib/sync-queue.ts`, `public/sw.js`)

```mermaid
sequenceDiagram
    participant UI as "UI Action (offline)"
    participant LS as "Per-User State Cache"
    participant Q as "FIFO Outbox (LS + IDB)"
    participant API as "Cloudflare Pages API"

    UI->>LS: Optimistically update trip / expense / settlement
    UI->>Q: enqueueSyncOperation(type, tripId, payload)
    Note over Q: Persists synchronously to localStorage<br/>and asynchronously to IndexedDB (trekko-device-db)
    Q--xAPI: navigator.onLine === false -> pauses queue intact
    Note over UI,API: Device regains connectivity (`online` event)
    loop While queue.length > 0
        Q->>API: Replay head operation (create/update/delete/expense/settlement)
        alt Network failure or 5xx / 429 (`retriable: true`)
            API-->>Q: Stop immediately to preserve causal ordering
        else 2xx Success or 4xx terminal error (`retriable: false`)
            API-->>Q: queue.shift(), persist remaining, update UI trip
        end
    end
    API-->>UI: Toast: "Online · Synced N offline change(s) one by one"
```

- **Queue Durability (`sync-queue.ts`)**: Stores queued `OutboxOperation` records (`create_trip`, `update_trip`, `delete_trip`, `expense_action`, `settlement_action`) under `localStorage["trekko-sync-queue-v1"]` and replicates to IndexedDB (`trekko-device-db`, object store `meta`, key `sync-queue`) so large cover/receipt images exceeding `localStorage` limits survive reloads.
- **Sequential Head-of-Line Ordering (`flushSyncQueue`)**: Uses an in-flight singleton `activeFlush` lock. Sends `queue[0]` strictly one at a time in chronological FIFO order; stops immediately on offline or retriable responses (`status >= 500 || status === 429` or fetch exception).
- **Service Worker (`public/sw.js`, `CACHE_NAME = "trekko-v4"`)**:
  - Pre-caches `/`, `/index.html`, `/manifest.webmanifest`, and app icons.
  - Explicitly bypasses all non-`GET`, cross-origin, and `/api/*` requests.
  - Navigation requests use **Network-First** (falling back to cached `/index.html` or `/`); static hashed assets use **Cache-First** with runtime cache-fill.
  - Registered only in production (`import.meta.env.PROD` in `src/main.tsx`).

---

### 3.4 Invites, Mixed Alphanumeric Join Codes & Non-Retroactive Joins

- **Code Generation (`src/lib/join-code.ts`, `functions/api/_db.ts`)**:
  - `generateJoinCode` uses `crypto.getRandomValues` to draw 3 unambiguous uppercase letters (`ABCDEFGHJKLMNPQRSTUVWXYZ` — omitting `I` and `O`) and 3 digits (`23456789` — omitting `0` and `1`), then Fisher-Yates shuffles all 6 characters (e.g., `K7M4P9`).
  - `normalizeJoinCode(raw)` strips non-`[A-Z0-9]` characters, uppercases input, and slices to 6 characters—preserving backwards compatibility with legacy 6-digit numeric invite codes (e.g., `638858`).
  - `findAvailableJoinCode` on the server verifies uniqueness against `UPPER(join_code)` across up to 30 attempts (falling back to ``T<4-digits>K``).
- **Shareable URL Invites (`encodeInviteLink` / `decodeInviteFromUrl`)**: Generates links formatted as `https://trekko1.pages.dev/?join=<CODE>&d=<base64url-trip>` (capping `b64.length <= 3500` and omitting `heroImage`). If `/?join=...` is present when the app loads, `JoinTripDialog` opens pre-filled and cleans the URL query string once joined.
- **Non-Retroactive Member Additions (`POST /api/trips/join`)**:
  - Joining creates a `Traveler` with `role: "member"`, `status: "active"`, `joinedAt: now`, and never mutates `splitWithIds` or `shares` on historical expenses.
  - Previously departed members (`status === "left"`) who rejoin with the same code are reactivated with `leftAt: undefined` while preserving past balances and ledgers.

---

### 3.5 Role-Based Access Control (RBAC) & Data Privacy

| Capability | `owner` (Trip Creator) | `member` (Joined / Invited) | Outsider / Unauthenticated |
| --- | --- | --- | --- |
| View trip & itinerary (`GET /api/trips`, `GET /api/trips/:id`) | Allowed | Allowed | Blocked (`401` / `403`) |
| Add stops, toggle tasks, edit notes | Allowed | Allowed | Blocked (`403`) |
| Log, edit, delete shared expenses & record/confirm settlements | Allowed | Allowed | Blocked (`403`) |
| View/delete another user's `isPrivate` expense | Hidden / Blocked (`403`) | Hidden / Blocked (`403`) | Blocked |
| Change trip `name`, `destination`, `budgetINR`, `archived`, or `joinCode` | Allowed | Blocked (`403` + UI hidden) | Blocked |
| Remove/restore other trip members | Allowed | Self-leave only (`status: "left"`) | Blocked |
| Permanently delete trip (`DELETE /api/trips/:id`) | Allowed (`200`) | Blocked (`403` + UI hidden) | Blocked |

- Role determination is evaluated symmetrically in both client and backend via `resolveTripRole(trip, requesterUsernameOrId)` (`src/lib/expense-engine.ts` lines 1435–1468): checks `trip.ownerUsername`, active `trip.members` (`m.username`, `m.id`, `m.name`), `m.role`, `trip.ownerMemberId`, and legacy single-owner fallback when `ownerUsername` is absent.
- `PUT /api/trips/:id` merges remote members, preserves private expenses invisible to the caller, pins `ownerUsername` & `ownerMemberId`, and prevents non-owners from mutating anyone else's member record.

---

## 4. Visual Modules, Geocoding & Media Processing

### 4.1 3D Interactive Landing Globe (`src/components/ui/3d-globe.tsx`)

- **Real-World Earth Mesh**: `SphereGeometry(radius = 2, 64, 64)` textured with NASA Blue Marble diffuse (`DEFAULT_EARTH_TEXTURE`, `SRGBColorSpace`, `anisotropy = 16`) and terrain elevation (`DEFAULT_BUMP_TEXTURE`, `anisotropy = 8`, `bumpScale * 0.05` = `0.20` on `LandingPage`), wrapped in `GlobeTextureBoundary` falling back to `FallbackSphere` (`#0a4c33`).
- **Dual-Layer Particle Shell (`ParticleShell`)**:
  - Automatically scales count by device capability: **`600,000`** particles when `window.innerWidth >= 768 && (navigator.hardwareConcurrency ?? 4) >= 4`, else **`220,000`** on mobile/constrained devices.
  - `80%` near-surface mist (`1.004–1.028 × radius`, mint `vec3(0.74, 0.94, 0.84)`, `basePt = 0.95`, `baseAlpha = 0.075`) and `20%` outer orbital stardust (`1.03–1.45 × radius`, gold `vec3(0.92, 0.78, 0.48)`, `basePt = 1.35`, `baseAlpha = 0.16`), driven by custom GLSL `uTime` shimmer & smoothly interpolated `uHover` factor (`particleGlow = 0.75`).
- **Fresnel Atmosphere & Rotation**:
  - `Atmosphere` (`THREE.BackSide` sphere at `1.1×` scale, custom Fresnel rim shader `#6CD1A5`, `intensity = 0.35`, `blur = 2.6`).
  - Auto-rotates continuously (`autoRotateSpeed = 0.55`) via `OrbitControls` and pauses smoothly whenever the pointer enters `[data-globe-container]` (`pauseOnHover = true`).
- **3D Destination Pins (`Marker`)**: Converts `{ lat, lng }` via `latLngToVector3` to cone/stem/circular image pins (`Goa Escape`, `Kyoto Autumn`, `Zermatt Snow`), hiding rear pins smoothly when `dot(markerDirection, cameraDirection) <= 0.1`.

### 4.2 Runtime Destination Geocoding (`src/lib/geocoder.ts`) & Live World Map (`src/components/live-map.tsx`)

- **Resolution Pipeline (`resolvePlaceSync` -> `resolvePlaceAsync`)**:
  1. Direct `"lat, lon"` string parsing (`|lat| <= 90, |lon| <= 180` -> `precision: "exact"`).
  2. `localStorage["trekko-geocode-cache-v1"]` hit lookup (normalized lowercase single-spaced key).
  3. **196-entry Offline Gazetteer**: **170 city/region coordinates** (58 India, 38 Asia-Pacific, 13 Middle East & Africa, 36 Europe, 25 Americas -> `precision: "city"`) + **26 country centroids** (`precision: "country"`).
  4. **Runtime Online Refinement** (when city match isn't exact): queries **Open-Meteo Geocoding API** (`https://geocoding-api.open-meteo.com/v1/search?count=6`) matching comma country/admin1 hints, falling back to **OpenStreetMap Nominatim** (`search?format=jsonv2&limit=1`), and persisting `"exact"` coordinates locally. `CreateTripDialog` debounces typing by `350ms` and caps submit lookup via `Promise.race` timeouts (`1200ms` destination, `900ms` origin). `TripContext` also repairs any loaded trip lacking `destCoords` asynchronously.
- **Dotted World Map (`LiveMap`)**:
  - Clamped linear equirectangular SVG (`viewBox="0 0 350 165"`, `LON0 = -170..180`, `LAT0 = 76..-56`, `SY = 1.25`).
  - Cached staggered dot field (`STEP = 2.6`, `DOT = 0.8`) rasterized inside 18 landmass outlines minus Black Sea & Caspian Sea holes.
  - Non-interactive display component animating WAAPI dot glow (`r = 5.2`, `afterglow = 9000ms`), `1400ms` ripple rings, `3200ms` Bezier origin-to-destination arcs with a `1500ms` traveling comet dash, and an edge-aware `TextMorph` location card following the active trip.

### 4.3 Itinerary Planner & Cover Photos (`src/pages/plan-page.tsx`, `src/lib/image-utils.ts`)

- Generates `1–14` sequential `ItineraryDay` entries evenly allocating `budgetINR / dayCount`.
- Supports switching between **Timeline** (`StageTimeline` energy curve across `transit`, `stay`, `food`, `explore`) and drag-and-sort **Reorder** (`SortableList` with time/cost quick sorts), inline editable notes (`InlineEdit`), and 3 grouped `TaskCard` checklists (`bookings`, `bag`, `group`).
- Any itinerary stop includes a direct **"Log expense"** action opening `ExpenseEditorDialog` pre-filled with `dayNumber`, `linkedStopId`, `title`, and converted `estimatedINR`, while the **Day X expenses** panel totals Day `X` shared spending and opens individual splits for editing.
- **Cover Photos (`compressCoverPhoto`)**: Resizes selected JPG/PNG/WebP images proportionally to max width **`1080px`** via `<canvas>` and exports JPEG at **`0.76`** quality so covers serialize cleanly inside D1 and `localStorage`.

---

## 5. Expense & Bill Splitting Engine (`src/lib/expense-engine.ts`)

All financial storage, validation, and balance math operate strictly on **integer minor currency units** (`paise`, `cents`, whole `yen`), eliminating floating-point rounding drift.

### 5.1 Supported Currencies & FX Rules

| Code | Symbol | Minor Digits | Minor Factor | Default Rate Reference (`inrPerUnit`) |
| --- | --- | --- | --- | --- |
| `INR` | `₹` | `2` | `100` | `1` |
| `USD` | `$` | `2` | `100` | `84.5` |
| `EUR` | `€` | `2` | `100` | `91.2` |
| `GBP` | `£` | `2` | `100` | `107.0` |
| `JPY` | `¥` | `0` | `1` | `0.56` |
| `AED` | `AED` | `2` | `100` | `23.0` |
| `THB` | `฿` | `2` | `100` | `2.45` |
| `SGD` | `S$` | `2` | `100` | `63.0` |
| `CHF` | `CHF` | `2` | `100` | `96.0` |

- Historical conversion rates (`exchangeRate`: `1` major `originalCurrency` = `exchangeRate` major `baseCurrency`) are snapshotted per expense/settlement (`convertMinorUnits(minor, from, to, rate)`).
- **Deterministic Rounding (`allocateProportionalMinor`)**: Uses `BigInt` integer arithmetic (`weight * 10000`) to divide `absTotal * w / sumW` and distributes leftover remainder units `+1` / `-1` sorted deterministically by **descending remainder**, then **ascending input index**, then **lexicographical member ID**. Payers and participant shares are both independently normalized via `allocateProportionalMinor` to `totalBaseMinor`, guaranteeing $\sum \text{payers} = \sum \text{shares} = \text{totalBaseMinor}$.

### 5.2 All 8 Split Methods (`calculateSplitAllocations`)

| Method (`SplitMethod`) | Calculation & Validation Rule |
| --- | --- |
| **`equal`** | Divides `effectiveTotalOriginalMinor` across selected participants (`weight: 1`) via `allocateProportionalMinor`. Requires $\ge 1$ participant. |
| **`percent`** | Stores percentages in **basis points** (`100% = 10,000 bps`). Validates `pct >= 0` and requires `sum(percentBps) === 10000`. |
| **`exact`** | Assigns manual original-currency minor amounts (`>= 0`). Validates `total - sum(exact) === 0`. |
| **`shares`** | Stores weights in **milli-shares** (`1 share = 1000`). Validates `totalShares > 0`. `0`-share members are excluded (`included: false`) cleanly while positive members receive $\text{total} \times \frac{\text{shares}_i}{\sum \text{shares}}$. |
| **`adjustment`** | Subtracts $\sum \text{adjustments}$ from total, splits remaining signed pool via `allocateSignedEqualMinor`, then adds each member's adjustment. Validates every final share $\ge 0$ and total sum conserved. |
| **`reimbursement`** | Credits payer(s) full amount (`isReimbursement: true`); splits obligation across selected beneficiaries either equally or by custom exact beneficiary amounts (`sum === total`). Tracks `requested` / `partially_reimbursed` / `completed` status against linked settlements without double-counting. |
| **`itemized`** | Sums line items (`round(qty * unitPriceMinor) - discountMinor >= 0`) assigned with custom per-item weights (`weightByMemberId`), adds net extras (`tax + tip + service + delivery - billDiscount`) distributed `"proportional"`, `"equal"`, or `"manual"`, and validates `grandTotalMinor > 0` and non-negative per-member totals. |
| **`personal`** | Records `isPersonal: true` assigned `100%` (`paid` and `share` both equal `expBaseMinor`) to one member (`ownerId`), leaving group net balance unaffected (`+0`). Optional `isPrivate: true` hides the entry and receipt from all other trip members (`filterTripForRequester`). |

- Supports **multiple payers** (`payers: ExpensePayer[]`, UI `+Rest` auto-fill) and blocks saving via sticky footer until `title.trim()` is non-empty, `exchangeRate > 0`, split totals balance (`Remaining = 0`), and `sum(payers) === total`.

### 5.3 Categories & Local Receipt OCR (`src/data/constants.ts`, `src/lib/receipt-ocr.ts`)

- **17 Built-in Categories**: `accommodation` (`hotel`), `flights` (`plane`), `train` (`train`), `bus` (`bus`), `taxi` (`car`), `fuel` (`fuel`), `food` (`utensils`), `groceries` (`groceries`), `shopping` (`bag`), `activities` (`compass`), `sightseeing` (`camera`), `entertainment` (`music`), `tickets` (`ticket`), `parking` (`parking`), `tolls` (`tolls`), `medical` (`medical`), `miscellaneous` (`sparkles`). Legacy IDs (`stay`, `transport`, `gear`) map automatically. Users can also add custom per-trip categories.
- **Receipts & OCR**: Accepts JPG/PNG/WebP (scaled to max `1280px`, JPEG `0.78`) or PDF (`<= 1.2 MB`). If Chromium's local `TextDetector` API exists (or user pastes SMS/receipt text), `parseReceiptText` extracts candidate merchant name, normalized `YYYY-MM-DD` date, trailing prices, `tax`/`tip`/`service`/`discount`/`total`, and `N x Item` lines—always requiring explicit user review before applying (`verified`).

- **Expense / Settlement / Stop Scheduling**:
  - `CreateTripDialog` uses `DateRangePicker` (`top-layer` `<dialog>` portal at `z-[80]`, smart viewport flip, outside-click/Escape isolation).
  - `ExpenseEditorDialog` & `SettleUpDialog` pair Hairline `DatePicker` (`YYYY-MM-DD`) + Hairline `TimePicker` (cylindrical 3D Time Roller in `hour12` emitting `"HH:mm"`) in local timezone cleanly without native HTML `<input type="datetime-local">`.
  - `AddStopDialog` uses Hairline `TimePicker` (`minuteStep = 5`) for itinerary stop scheduling.

### 5.4 Group Ledger, Debt Simplification & Settlements

- **Zero-Sum Member Net Formula (`computeFinancialLedger`)**:
  $$\text{NetBalance}_i = \text{Paid}_i - \text{Share}_i + \text{SettlementsSent}_i - \text{SettlementsReceived}_i$$
  Only `status === "confirmed"` settlements enter the ledger (`sum(NetBalance) === 0` invariant).
- **11 Financial KPIs Computed Live**: Total Shared Spend, Personal Spend, Combined Spend, Trip Budget, Remaining Budget, Total Settled, Current User Paid, User Share, User Owes, User Owed, User Net Balance, plus `averagePerPersonBaseMinor` and `averagePerDayBaseMinor`.
- **Two Transfer Views (`ExpensesBalancesView`)**:
  1. **Simplify Debts ON (`simplifyDebtsGreedy`)**: Matches largest debtor with largest creditor greedily (`min(debtor, creditor)`), minimizing transaction count while preserving every member's net balance.
  2. **Simplify Debts OFF (`computeRawPairwiseDebts`)**: Preserves exact per-expense bilateral debt edges adjusted by confirmed settlements.
- **Settlements & UPI (`SettleUpDialog`)**: Supports `upi`, `cash`, `bank`, `card`, and `other`, partial or full amounts, proof attachments, reference IDs, and optional FX rates. In INR UPI mode with a valid `@` VPA, builds a deep link `upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...` and automatically flips `confirmImmediately = false` (`Pending confirmation`) so external payments are never auto-marked confirmed without verification.
- **Exports (`src/lib/expense-export.ts`)**: Generates a 5-section CSV (`trekko-<slug>-expenses.csv`: Trip Info, Members & Balances, 16-column Expense History, Category Breakdown, Settlements) and an escaped printable HTML summary (`window.print()` for Save PDF).

---

## 6. Navigation & Interactive Controls

- **5 Primary Views (`AppShell`)**: `home` (**Home**), `trips` (**Trips**), `plan` (**Plan**), `expenses` (**Expenses** — sub-sections `Overview`, `Expenses`, `Balances`, `Insights`), and `you` (**You**).
- **`LiquidTabs` (`src/components/liquid-tabs.tsx`)**: Drives desktop header tabs and the fixed mobile bottom dock (`bottom-[max(12px,env(safe-area-inset-bottom))]`) via three 240Hz critically damped springs (`FRONT: 620/49.8`, `BEHIND: 380/39`, `WIDTH: 450/42.4`) morphing an SVG drop (`REACH = 0.45`, `PINCH = 0.2`) and clipping white active foreground text dynamically with `clipPath: path(...)`. Switching views animates `.trekko-page-enter` (`320ms` right-to-left slide, disabled under `prefers-reduced-motion: reduce`).
- **Command Palette (`Cmd/Ctrl + K`)**: Global keyboard shortcut (`hotkey = "k"`) jumping between tabs, trips, currency presets (`INR`, `USD`, `EUR`), create/join dialogs, expense creation, and invite sharing.
- **Notifications & Audit Logs**: Financial mutations append `ExpenseActivityEntry` (`<= 150` rows persisted per trip) and `TripNotification` (`<= 100` rows persisted per trip, accessible via top-bar notification bell); settlement reminders update per-edge `reminderLastSent` timestamps cleanly.

---

## 7. Cloudflare D1 Database Schema

Managed across `migrations/0001_init.sql`–`0004_rbac_alphanumeric.sql` and bootstrapped safely at runtime via `ensureSchema(db)` (`functions/api/_db.ts`):

| Table | Primary Key | Purpose & Key Columns |
| --- | --- | --- |
| **`trips`** | `id` | Master trip JSON snapshot (`data`), `join_code` (`UNIQUE`), `name`, `destination`, `owner_username`, `updated_at`. Indexes: `idx_trips_join_code`, `idx_trips_owner` |
| **`users`** | `username` | User accounts (`display_name`, `salt`, PBKDF2-SHA256 `password_hash`, `created_at`) |
| **`trip_members`** | `(trip_id, member_id)` | Normalized traveler roster (`username`, `display_name`, `initials`, `avatar`, `is_self`, `status`, `joined_at`, `left_at`). Index: `idx_trip_members_username` |
| **`expense_categories`** | `(trip_id, id)` | Custom trip categories (`label`, `default_sub`, `icon_key`, `is_custom`, `created_by`) |
| **`expenses`** | `id` | Header ledger row with minor amounts (`original_amount_minor`, `base_amount_minor`, FX rate, `split_method`, `day_number`, `is_personal`, `is_private`, `is_reimbursement`, receipt fields, `version`, `idempotency_key`). Indexes: `idx_expenses_trip`, `UNIQUE idx_expenses_idempotency (trip_id, idempotency_key)` |
| **`expense_payers`** | `(expense_id, member_id)` | Upfront payer contributions (`paid_minor`) |
| **`expense_shares`** | `(expense_id, member_id)` | Split allocations (`share_minor`, `percent_bps`, `exact_minor`, `weight_shares`, `adjustment_minor`, `included`) |
| **`expense_items`** | `id` | Itemized receipt line items (`name`, `quantity`, `unit_price_minor`, `discount_minor`, tax/tip/service/delivery extras) |
| **`expense_item_allocations`** | `(item_id, member_id)` | Per-item member assignments & weights (`weight`) |
| **`settlements`** | `id` | Repayments (`from_member_id`, `to_member_id`, minor amounts, `method`, `status`, `confirmed_by_id`, `confirmed_at`, `idempotency_key`, `reimbursement_expense_id`). Indexes: `idx_settlements_trip`, `UNIQUE idx_settlements_idempotency (trip_id, idempotency_key)` |
| **`expense_audit_logs`** | `id` | Financial & membership activity feed (`actor_id`, `actor_name`, `action`, `summary`, `created_at`). Index: `idx_audit_trip` |
| **`trip_notifications`** | `id` | Notification inbox (`kind`, `title`, `body`, `recipient_ids` JSON array, `is_read`, `reminder_key`). Index: `idx_notif_trip` |

Every write via `persistTripTransaction(db, trip, now)` executes atomically in a single `db.batch([...])` transaction.

---

## 8. Backend HTTP API Reference (`functions/api/*`)

All responses use `Content-Type: application/json; charset=utf-8` and `Cache-Control: no-store`. Identity header `x-trekko-user` supplies the requester username/device ID.

| Endpoint | Method | Auth / RBAC Rule | Behavior & Status Codes |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Public | Runs `ensureSchema` & returns `{ ok, database, env, cloudDb, tripCount }` (`200` / `500`) |
| `/api/auth` | `POST` | Public (`username`, `password`) | Authenticates (`200`) or registers new PBKDF2-SHA256 user (`201`); `400` invalid length, `401` wrong password |
| `/api/trips` | `GET` | Required (`x-trekko-user`) | Queries D1 by ownership/membership, filters strictly with `resolveTripRole !== null` & `filterTripForRequester`; returns `200` `{ trips }` or `401` |
| `/api/trips` | `POST` | Required (`x-trekko-user`); owner if overwriting | Validates minor sums (`validateTripExpensesOnServer`), assigns unique mixed code (`findAvailableJoinCode`), stamps `ownerUsername`/`ownerMemberId`/`role: "owner"`; `201`/`200`/`400`/`401`/`403` |
| `/api/trips/:id` | `GET` | Member or Owner | `filterTripForRequester` hides others' `isPrivate` expenses; `200`, `401`, `403`, `404` |
| `/api/trips/:id` | `PUT` | Member (`edit` splits/stops) or Owner (all) | Blocks non-owners changing `joinCode`, `name`, `destination`, `budgetINR`, `archived`, roles, or other members (`403`); detects join-code collisions (`409`); preserves remote members & private expenses; `200`, `400`, `401`, `403`, `404`, `409` |
| `/api/trips/:id` | `DELETE` | **Owner only** | Non-owners rejected with `403`; owner runs 11 cascading deletes in `db.batch`; `200`, `401`, `403`, `404` |
| `/api/trips/join` | `POST` | Optional header + `{ code, memberName, username }` | Matches `UPPER(join_code) = ?`; appends `role: "member"` or reactivates departed member without altering historical splits; emits join audit log & notification; `200`, `400`, `404` |
| `/api/expenses` | `POST` | Active Member or Owner | Supports `create`, `update`, `delete`, `comment`. Deduplicates `idempotencyKey` (`200` `duplicate: true`), recalculates & validates splits server-side via `calculateSplitAllocations` (`400`), enforces optimistic lock `expectedVersion` (`409`), restricts deleting another user's `isPrivate` expense (`403`); `201`/`200` |
| `/api/settlements` | `POST` | Active Member or Owner | Supports `record` (`201`) & `confirm` (`200`). Deduplicates by `idempotencyKey` / `id` (`200` `duplicate: true`); records audit logs & recipient notifications |

---

## 9. Development Scripts, Tests & Environment

### NPM Scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `npm run dev` | `vite` | Start Vite dev server with `/api` proxied to `https://trekko1.pages.dev` |
| `npm run build` | `tsc -b && vite build` | Full TypeScript build check + bundle output into `dist/` |
| `npm test` | `node --import ./tests/register.mjs --test tests/*.test.ts` | Run all 14 unit and backend integration tests |
| `npm run typecheck` | `tsc --noEmit` | Fast type checking across `src/`, `functions/`, and `tests/` |
| `npm run lint` | `eslint .` | Lint workspace |
| `npm run preview` | `vite preview` | Preview built production bundle locally |

### Cloudflare Pages Deployment Configuration

- **D1 Binding**: `DB` → `trekko-db` (`c95c49b9-ef32-430c-9b7f-a377285f822b`)
- **Environment Variables**: `TREKKO_DB_NAME=trekko-db`, `TREKKO_APP_ENV=production`, `VITE_TREKKO_CLOUD_DB=true`
- **Cache Headers (`public/_headers`)**: `/sw.js` and `/manifest.webmanifest` served with `Cache-Control: no-cache, must-revalidate`; `/assets/*` served with `Cache-Control: public, max-age=31536000, immutable`.
