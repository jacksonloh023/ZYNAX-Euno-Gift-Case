# ZYNAX · The Christmas Gift Case

A detective-themed gift exchange led by Euno. Each participant has a private board, the projector shows the shared game, and the host runs turns, confirms clue answers and tracks gift pickup.

## Try the visual guide

Install **Node.js 22** and run these commands from the project folder.

```sh
npm ci
npm run dev
```

Open [How to Play on localhost](http://localhost:3000/how-to-play) or select **How to play** in the game. Seven recordings show a sample round, a successful Steal, a Firewall block, the final swap and gift pickup. The player and host screens show who acts at each step. Pick any chapter or follow them in order. Each clip ends with a practice question and includes a transcript. The walkthrough runs without a database, sign-in or live event.

All detectives move one shared marker. If Mei rolls 4 from space 01 and lands on 05, Jo starts on 05. A roll of 2 moves through 06 and lands on 07. After 12 the marker continues on 01.

Cards drawn in a round become ready at the start of the next round. Cards drawn in the last round are ready for the final exchange. While the board is running, a signed-in detective holding a gift and a ready Steal can choose any other gift holder on **Live board** or **My board**, even during someone else’s turn. A ready Firewall automatically blocks one valid Steal. Both cards are spent on a block.

Steals are processed in the order the game receives them. Each one targets the chosen detective’s current gift, whoever originally brought it. For example, if Jo has one Firewall, it blocks Mei’s first attempt. Sam’s later attempt can then swap gifts with Jo. The detectives involved see a private notification immediately. At the start of the next round, the live board and projector show those attempts in order, including which gifts changed hands and which Steals a Firewall blocked. The last board round’s recap appears when recovery begins.

During the final exchange window, a player can submit one target, change it or cancel. Choosing a different target moves the request to the end of the queue. When the window closes, the game processes the remaining requests in order. The host then confirms ownership and records each gift at handover.

## Run a local game

1. Create a separate Postgres database in Neon for development.
2. Create an ignored `.env.local` file in the project root. Set `DATABASE_URL` to that database's connection string and `SETUP_KEY` to a private code of your choice. The schema installer also accepts `DATABASE_URL_UNPOOLED`. Use a dedicated `GAME_STORE_KEY` if hosting multiple events in one database.
3. Run `npm run db:migrate` once against the development database. Start or restart `npm run dev` to load the settings.
4. Open the [local host desk](http://localhost:3000/?view=host), enter the setup code and add the participant names in playing order. Save the generated host access code. Under **Participants**, export the private invitations and give each person their own code. Under **View-only access**, create a separate invitation for the projector.

| Screen | What it shows |
| --- | --- |
| My board · `/?view=player` | Your turn reminder, roll button, gift and private cards |
| Live board · `/?view=board` | Shared die, movement, clue and gift ownership. Signed-in players can roll on their turn and use a ready Steal. |
| Projector · `/?view=watch` | The shared game through a host-approved viewer invitation |
| Host desk · `/?view=host` | Turn controls, Pass/Fail confirmation, invitations and the final gift pickup checklist |

## Checks

```sh
npm test
npm run build
```

The automated tests use sample data and a simulated store. Build the app once before running the optional `npm run typecheck` so the route types are available.

## Hosting

The app uses Next.js, React and Neon Postgres. Vercel settings are in `vercel.json`. Put database connection strings and the setup key in the hosting project's environment settings. On an existing event, retain the database and the same `GAME_STORE_KEY` (the default is `event`) to continue the saved game. Schema setup is a separate, explicit command.

The source includes the board artwork, Euno poses, fonts, server routes, database schema and tests. Keep local environment files, organizer codes, invitations and event exports private when publishing this repository.
