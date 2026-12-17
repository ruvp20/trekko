# trekko

An open-source Progressive Web App (PWA) for planning trips, day-by-day itineraries, and group expense splits. Built with React 19, Vite, Tailwind CSS v4, and [Hairline UI](https://hairlineui.com/) components.

## Features

- **Interactive landing and Google sign-in**: Explore the globe and try the expense and itinerary demo. Use Google or open the username and password form to sync trips. An offline workspace is also available.
- **Offline-first PWA & sequential one-by-one sync queue**: Installed PWA mode opens seamlessly, supports offline caching (`localStorage` + service worker), queues offline changes in strict FIFO order (`trekko-sync-queue-v1`), and transmits them one by one to Cloudflare D1 when internet returns.
- **Cloud-first isolated workspaces & RBAC**: Every account (`alice`, `bob`, etc.) syncs its own private trip workspace directly with Cloudflare D1 (`GET /api/trips` scoped strictly to membership, live polling every 4s for newly joined travelers). Only trip creators (`owner`) can delete, archive, rename, or regenerate invite codes; joined friends (`member`) can view itineraries, add expenses, and settle up but cannot delete the trip.
- **Cover photos**: Upload, preview, change, or remove cover photos when creating a trip, from the Home hero card, or directly on Trips cards (compressed client-side to JPEG).
- **Runtime world map geocoding**: Recognizes cities, regions, and countries at runtime (Open-Meteo + Nominatim geocoding with an expanded offline gazetteer) and pins trip dots accurately at their resolved destinations.
- **Liquid navigation & RTL transitions**: Hairline `LiquidTabs` spring pill transition on both desktop navigation and the floating mobile bottom dock, with right-to-left page transitions.
- **6-character alphanumeric invite codes**: Every created trip generates a randomized 6-character code combining uppercase letters and digits (`joinCode`, e.g. `K7M4P9`) with one-click copy (`CopyButton`), shareable invite link (`?join=CODE&d=...`), and instant verification via Hairline `CodeInput`.
- **Trip deletion with undo**: Owners can delete their trip from `Trips` via confirmation dialog with toast undo recovery.
- **Splitwise-inspired Expense & Bill Splitting Engine**:
  - **8 Split Methods**: Equal, Percentage (`%` in basis points), Exact Amount, Weighted Shares (`0`-share exclusion), Adjustments (`±`), Reimbursements (partial/completed tracking), Itemized Bills (qty/price/discounts, assignees, proportional/equal/manual tax & tip), and Personal Expenses (private or shared visibility).
  - **Multiple Payers & Multi-Currency**: Split upfront payments across multiple members, record expenses in `INR`, `USD`, `EUR`, `GBP`, `JPY`, `AED`, `THB`, `SGD`, `CHF` with historical snapshot FX rates.
  - **17 Expense Categories + Custom Categories**: Accommodation, Flights, Train, Bus, Taxi & Cab, Fuel, Food & Drinks, Groceries, Shopping, Activities, Sightseeing, Entertainment, Tickets, Parking, Tolls, Medical, Miscellaneous, plus custom per-trip categories.
  - **Balances, Debt Simplification & Settle Up**: Greedy cash-flow simplification toggle (`Simplify debts`) alongside pairwise view, partial/full settlement tracking (UPI deep links, Cash, Bank, Card), explicit payment confirmation, payment proof uploads, and rate-limited reminders.
  - **Overview, Insights, Exports & Day Integration**: 11 financial dashboard KPIs, filterable Hairline analytics (`DonutChart`, `PillarChart`, `ShareBar`, `BalanceMeter`), CSV & printable PDF summaries, financial audit trail, notification bell, and direct `Day X` expense links inside the itinerary planner.
- **Day-by-day itinerary & checklists**: Add/reorder stops, schedule pacing, edit trip notes inline, and manage travel checklists.
- **Installable PWA**: Configured `manifest.webmanifest`, app icons (`192x192`, `512x512`, `apple-touch-icon`), service worker (`sw.js`) for offline caching, and install prompt integration.
- **Light-only visual system**: `#06402B` forest green accent over `#F6F7F4` off-white background, using `Comic Neue` for headings (`h1`–`h6`) and `Inter` for body and inputs.

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite development server |
| `npm run typecheck` | Run TypeScript check (`tsc --noEmit`) |
| `npm run lint` | Run ESLint |
| `npm run build` | Type-check and build production bundle into `dist/` |
| `npm test` | Run expense splitting & backend API test suites (`node --test`) |
| `npm run preview` | Preview production build locally |

### Cloudflare Pages + D1 Cloud Sync

- API routes live in `functions/api/` (`health.ts`, `auth.ts`, `trips/index.ts`, `trips/[id].ts`, `trips/join.ts`, `expenses/index.ts`, `settlements/index.ts`).
- Database schemas are in `migrations/` (`0001_init.sql`, `0002_users.sql`, `0003_expense_module.sql`, `0004_rbac_alphanumeric.sql` covering normalized relational tables for members, RBAC ownership, expenses, payers, shares, itemized items, settlements, categories, audit logs, and notifications using minor currency units).
- Required Cloudflare Pages settings:
  - **D1 Binding**: `DB` → your D1 database (`trekko-db`)
  - **Environment Variables**: `TREKKO_DB_NAME`, `TREKKO_APP_ENV`, `VITE_TREKKO_CLOUD_DB=true`

### Google sign-in setup

In [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients), create a **Web application** OAuth client. Add these exact **Authorized redirect URIs**:

| Environment | Authorized redirect URI |
| --- | --- |
| Production | `https://trekko1.pages.dev/api/auth/google/callback` |
| Optional local testing | `http://localhost:8788/api/auth/google/callback` |

**Authorized JavaScript origins** can be left empty. Trekko uses a server-side redirect and callback. If the OAuth app is in Testing, add the Google accounts you will use under **Audience → Test users**.

Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the Cloudflare Pages project. Store the secret as an encrypted secret. Keep both values out of the frontend configuration and source control. Keep the Pages D1 binding named `DB`. The server creates the Google account mapping table if it does not exist. The equivalent migration is `migrations/0006_google_accounts.sql`.

To test locally, put the same two variables in a git-ignored `.dev.vars` file at the repo root, then use the Pages runtime so the callback can set a cookie on localhost:

```bash
npm run build
npx wrangler pages dev dist --d1 DB --port 8788
```

Open `http://localhost:8788`. The Vite preview on port 5173 proxies API requests to production and is intended for frontend development.

Existing username and password accounts can sign in under **Use username and password**. Select **Create account** to register a new username. Google accounts use Google's stable account ID and keep a separate workspace. The password endpoint uses the `0007_password_attempts.sql` migration for rate limiting, which the server also creates automatically.

## License

Released under the [MIT License](./LICENSE).
