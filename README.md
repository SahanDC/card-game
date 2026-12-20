# Tricky Trumps

Online trick-taking card games: **Five of Eight**, **Seven of Twelve** and **Omi**.

Five of Eight and Seven of Twelve are bidding games for 3 players. Bid how many tricks you can take, then play alone against the other two. The points needed to win can be set from 3 to 50 (default 10).

| Mode | Cards | Hand | Deal | Bids | Bidder makes it | Bidder fails: each defender gets |
|---|---|---|---|---|---|---|
| Five of Eight | A K Q J 10 9 (24) | 8 | 3-2-3 | 5–8 | +2 … +5 | +1 … +4 |
| Seven of Twelve | A K Q J 10 9 8 7 6 (36) | 12 | 4-4-4 | 7–12 | +2 … +7 | +1 … +6 |

The bidder never loses points. If two players reach the target level, play continues until one is ahead.

**Omi** (4 players, partners sit opposite each other): A K Q J 10 9 8 7 (32 cards), 8 each, dealt 4 then 4. The first-card player calls trumps after seeing their first 4 cards. A team needs 5 of 8 tricks:

- The trump callers win: +1
- The trump callers lose: the other team gets +2
- Either team takes all 8 tricks: +3
- A 4–4 draw scores nothing, and the next hand is worth +1 extra. Draws in a row add up.

Pick the mode and points to win on the home screen. You can change them in the room before starting, or after a game ends. Switching between 3- and 4-player modes resizes the table.

**Bot levels** (default Medium; pick one on the home screen, in the room, or after a game ends):

- Easy: follows simple rules and is sometimes careless
- Medium: imagines a few possible deals before each move
- Hard: imagines up to 200 possible deals and plays the last few tricks perfectly

Bots never look at hidden cards. A bot that takes over for a player who left uses the same level.

## Run locally

```
npm install
npm start        # http://localhost:3000
npm test         # rules tests + a full game played over the server
```

- **Play vs 2 bots**: test the game on your own.
- **Create room**: share the link or 4-letter code. Fill empty seats with bots if needed.
- To test with 3 people on one PC, open 3 different browsers or private windows. Tabs in the same browser share one player ID.

## Deploy (Render, free)

1. Push this folder to a GitHub repo.
2. On render.com, choose **New → Blueprint**, then pick the repo. `render.yaml` sets up everything.
3. Open the `*.onrender.com` URL and share it.

Any host that runs Node and supports WebSockets will also work (Railway, Fly.io, a VPS). A `Dockerfile` is included.

Game state is kept in memory, so a restart ends the games in progress.

## Credits

Card faces in `public/cards/`: "Vector Playing Cards" by Byron Knoll, public domain, from the borderless versions in [hayeah/playing-cards-assets](https://github.com/hayeah/playing-cards-assets). `back.svg` was made for this project.
