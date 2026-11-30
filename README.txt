DASHBOARD PROJECT
==================

bot/utils/actionWorker.js   -> copy into your bot's utils/ folder
web/                        -> the Vercel project (set Root Directory to "web")

BOT (panel)
-----------
1. Copy bot/utils/actionWorker.js into utils/.
2. Delete any old dashboard/ folder from the bot project.
3. In index.js, replace the last line with:

   client.once('ready', () => require('./utils/actionWorker').start(client));
   connectDb().then(() => client.login(process.env.TOKEN));

4. Restart the bot.

DASHBOARD (Vercel)
------------------
1. Push the bot folder to a GitHub repository.
2. Vercel: Add New -> Project -> import the repository. Set Root Directory to "web".
3. Environment variables:
   TOKEN, SUPPORT_ROLE_ID, MONGO_URI, MONGO_DB,
   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SESSION_SECRET
4. Discord developer portal -> OAuth2 -> Redirects:
   https://YOUR-PRODUCTION-DOMAIN/api/callback

NOTES
-----
- Login works on the production domain. Preview links need their own redirect entry.
- Live actions (meme, lock, purge) run through the bot and take a few seconds.
- Field names for welcome, level-up, tag channel and auto responses are guesses;
  check them against your command files if a setting does not take effect.
