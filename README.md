# Trip Switch

Six houses. One transformer. Dinner at seven.

It is Christmas Day, five o'clock. Six houses on one street cook at once on one shared line. Every plate has a switch. On cooks. Off cools. Gas is slow and never trips. Guests sit where the drink is ready and the food smells good. At seven, every seated guest scores 2 for each hot or fresh plate and 1 for each cold one. The best table wins.

One needle shows the whole street. The switch that pushes it over the line darkens every house, and that house loses its best plate for the night. Hold a switch to take the risk.

The evening runs from 17:00 to 19:00 in two real minutes. Pick a dinner and you are at the stove. Press "+ Kitchen" or scan the code, and a friend cooks next door, live.

## One Netlify Server holds every street

- **The socket.** `netlify/server/index.mjs` answers `/ws` with `upgradeWebSocket` from `@netlify/server`. Every kitchen on every street talks to the same process.
- **The clock.** One loop ticks each street once a second: the guests, the bots, the plates and the shared load. Each socket gets its own view. A neighbour's switch moves your needle in the same tick. A trip lands on every screen at once.
- **One instance.** `config.scale.max` is 1, so an invite opened on another phone always finds its street. When the instance is swapped, every socket closes with 1012 and comes straight back. The street reopens under its old code and name, and each cook takes their old house.
- **Joining.** A click on a dinner starts the clock at 17:00 on a street of your own. An invite link seats you in a neighbour's house mid-dinner, live, and the other kitchens hear who joined.
- **The title.** `GET /api/peek` returns the busiest street in under 50 ms, with no socket. The title polls it, so the street on the first screen is already cooking.
- **The ledger.** `@netlify/blobs` keeps one document a day: dinners served, trips, the hall of blame and the best host. It is read on start and written once per dinner, guarded by the etag.
- **The page.** `public/` is static and served by the CDN. The server claims only `/ws` and `/api/*`.

`netlify/server/engine.mjs` is the game. It is pure and seeded, with no clock and no I/O, so the same street replays the same way.

## Run it

Node 24.

```sh
npm install
npm run dev
```

Open http://localhost:5180. Add `?practice` for a private street with Pause, Play, Fast and Step. Set `PORT` to move it.

| Command | What it does |
|---|---|
| `npm run dev` | The page, the socket, `/api/stats` and `/api/peek` on one local server. |
| `npm run check` | Loads every asset, plays dinners over the socket and checks the copy. The browser part needs Playwright: install it, or point `PLAYWRIGHT_MJS` at its `index.mjs`. |
| `npm run smoke` | Server tests: the title peek, one click to 17:00, an invite joining mid-dinner, a lost plate on two kitchens, a dropped cook, an instance swap, the Netlify entry, the ledger and deploy readiness. |
| `npm run sim` | Plays 500 seeded dinners per strategy and checks the balance bands. |

## Deploy

Netlify CLI 27.17.0 or later, Node 24, and a team on a credit-based plan.

1. `npm install`
2. `netlify login`
3. `netlify sites:create` for a new site, or `netlify link` to an existing one.
4. `netlify deploy` for a draft URL. Play one dinner there in two tabs.
5. `netlify deploy --prod`

The publish folder is `public`. The server is found at `netlify/server/index.mjs` and carries its own config: the paths it answers and one instance. Blobs needs no setup on Netlify.

## Credits

The QR code is drawn by qrcode-generator by Kazuhiko Arase, MIT licence, vendored in `public/vendor/qr.js` with its notice.
