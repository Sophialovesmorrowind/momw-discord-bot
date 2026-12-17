# MOMW file reviews

The feed reads new posts from one Nexus Mods Discord channel every five minutes.
It checks each mod against the published [MOMW lists](https://modding-openmw.com/lists/).
When several lists use the same mod, the feed names them all in one post per file.

Click the title to open the file on Nexus. Click **☐ Mark as checked** to show
your Discord name above the post. Anyone in the review channel can use
**☑ Checked · Reopen** to clear the check. A new file starts unchecked.

## Setup

Use Node.js 24.13 or later. From the repository root, enter `momw/` before
running npm. The preview reads public MOMW and Nexus data without connecting
to Discord or writing to the review database.

```sh
cd momw
npm ci --ignore-scripts
npm run preview
```

1. [Create a Discord app](https://discord.com/developers/applications) or use your existing one.
   On the **Bot** tab, enable [Message Content Intent](https://docs.discord.com/developers/events/gateway#message-content-intent)
   so the feed can read Nexus embeds. Leave **Interactions Endpoint URL** blank.
   The bot receives button clicks through the Discord Gateway.
2. [Install the bot on the server](https://docs.discord.com/developers/quick-start/getting-started#install-to-server)
   using the app's install link. Use two text channels on that server.
   In the Nexus channel, give it **View Channel** and **Read Message History**.
   In the review channel, give it **View Channel**, **Send Messages** and **Embed Links**.
   Limit access to the review channel to people who can mark files checked.
3. If `.env` is missing, copy `.env.example` to `.env`. Run `chmod 600 .env`
   and fill in the three values. Keep the token private.

| Setting | What to paste |
| --- | --- |
| `DISCORD_TOKEN` | The bot token from the app's **Bot** tab |
| `DISCORD_CHANNEL_ID` | The numeric ID of the review channel |
| `NEXUS_SOURCE_MESSAGE_URL` | Right-click one of the official bot's mod updates and choose **Copy Message Link**. Use the Discord link, which starts with `https://discord.com/channels/`. |

Run `npm run check:discord` to check both channels and read the example post
without sending anything. If that succeeds, run `npm start`. Keep one copy
running. Press Ctrl+C to stop it.

## What the feed checks

The first run starts at the newest message in the source channel. On restart
it catches up from the last saved message. It accepts posts from the bot or
webhook that sent the example. If that post disappears or the server replaces
the webhook, copy a fresh example link and restart.

Every hour the feed rebuilds the list of game domains and mod IDs from MOMW's
published lists. The API index also contains drafts, so the feed takes list
names from the public page. It skips WIP lists, Morrowind PBR and the retired
One Day Morrowind Modernization list. If a refresh fails, the next poll
retries before sending new posts.

The source channel determines which updates reach the feed. Adding a mod
to a list alone won't create a post. For matching updates, the feed asks Nexus
for active files. It skips old versions, archived files and removed files.
An explicit file link selects that file. A mod-level update can cover several
uploads, each with its own button.

Keep `data/` when moving the bot. The SQLite database holds the last message
ID, when each mod joined the feed, delivery receipts and current reviewer IDs.
It stores no Discord message text. The repository ignores `.env`, `data/`
and the local `creds/` directory.

## Local checks

Run `npm run typecheck` and `npm test`. The tests use simulated Discord posts
and API responses. They require no credentials.
