// web/api/index.js
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const { getDb } = require('../lib/db');
const discord = require('../lib/discord');

const SUPPORT = () => process.env.SUPPORT_ROLE_ID;
const app = express();

app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieSession({
  name: 'dash',
  keys: [process.env.SESSION_SECRET || 'change-me'],
  maxAge: 7 * 24 * 3600 * 1000,
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
}));

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const redirectUri = req => `https://${req.get('host')}/api/callback`;

// ---------- Discord login ----------
app.get('/api/login', (req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  req.session.state = state;
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: 'identify guilds',
    state,
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params}`);
});

app.get('/api/callback', wrap(async (req, res) => {
  const { code, state } = req.query;
  if (!code || state !== req.session.state) return res.status(400).send('Login failed. Go back and try again.');

  const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      client_secret: process.env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(req),
    }),
  });
  if (!tokenRes.ok) return res.status(400).send('Discord login failed.');
  const { access_token } = await tokenRes.json();

  const me = await discord.user(access_token, '/users/@me');
  const userGuilds = await discord.user(access_token, '/users/@me/guilds');
  const botIds = new Set((await discord.bot('/users/@me/guilds')).map(g => g.id));

  // Servers where the bot is present and this user has the support role
  const allowed = [];
  for (const g of userGuilds.filter(g => botIds.has(g.id))) {
    const m = await discord.bot(`/guilds/${g.id}/members/${me.id}`).catch(() => null);
    if (m && m.roles.includes(SUPPORT())) {
      allowed.push({
        id: g.id,
        name: g.name,
        icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64` : null,
      });
    }
  }

  req.session.user = {
    id: me.id,
    name: me.global_name || me.username,
    avatar: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=64` : null,
  };
  req.session.allowed = allowed;
  res.redirect('/');
}));

app.get('/api/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

// ---------- Access checks ----------
const requireUser = (req, res, next) =>
  req.session.user ? next() : res.status(401).json({ error: 'Log in with Discord first.' });

// Checks the support role live, so removing it takes effect right away
const requireGuild = wrap(async (req, res, next) => {
  const gid = req.params.guildId;
  const info = (req.session.allowed || []).find(g => g.id === gid);
  if (!info) return res.status(403).json({ error: 'You need the support role in this server.' });
  const m = await discord.bot(`/guilds/${gid}/members/${req.session.user.id}`).catch(() => null);
  if (!m || !m.roles.includes(SUPPORT())) {
    return res.status(403).json({ error: 'You need the support role in this server.' });
  }
  req.gid = gid;
  req.guildName = info.name;
  next();
});
const auth = [requireUser, requireGuild];

// ---------- Helpers ----------
async function channelsOf(gid) {
  const all = await discord.bot(`/guilds/${gid}/channels`);
  return {
    text: all.filter(c => c.type === 0).map(c => ({ id: c.id, name: c.name })),
    voice: all.filter(c => c.type === 2).map(c => ({ id: c.id, name: c.name })),
  };
}

async function nameOf(gid, uid) {
  const m = await discord.bot(`/guilds/${gid}/members/${uid}`).catch(() => null);
  return m?.nick || m?.user?.global_name || m?.user?.username || uid;
}

const G = async () => (await getDb()).collection('guilds');

// Live actions: queue for the bot, then wait up to ~20s for the result
async function enqueue(req, res, type, payload) {
  const db = await getDb();
  const col = db.collection('actions');
  const { insertedId } = await col.insertOne({
    guildId: req.gid,
    type,
    payload,
    requestedBy: req.session.user.name,
    status: 'pending',
    createdAt: new Date(),
  });

  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
    const a = await col.findOne({ _id: insertedId });
    if (a?.status === 'done') return res.json({ ok: true, ...a.result });
    if (a?.status === 'failed') return res.status(400).json({ error: a.error });
  }
  res.json({ ok: true, message: 'Queued. The bot will run it shortly.' });
}

// ---------- API ----------
app.get('/api/me', requireUser, (req, res) => res.json(req.session.user));
app.get('/api/guilds', requireUser, (req, res) => res.json(req.session.allowed || []));

app.get('/api/guilds/:guildId/settings', ...auth, wrap(async (req, res) => {
  const gid = req.gid;
  const db = await getDb();
  const doc = (await db.collection('guilds').findOne({ _id: gid })) || {};
  const autoList = await db.collection('autores').find({ _id: { $regex: `^${gid}:` } }).toArray();
  const topTags = await db.collection('tagusage').find({ guildId: gid }).sort({ count: -1 }).limit(20).toArray();
  const { text, voice } = await channelsOf(gid);

  res.json({
    guild: { id: gid, name: req.guildName },
    welcome: doc.welcome || null,
    levelupChannelId: doc.levelup || null,
    tagChannelId: doc.tagmsg?.channelId || null,
    autores: await Promise.all(autoList.map(async a => {
      const memberId = a._id.split(':')[1];
      return { memberId, name: await nameOf(gid, memberId), text: a.text || '' };
    })),
    tagUsers: await Promise.all(topTags.map(async t => ({ name: await nameOf(gid, t.userId), count: t.count }))),
    textChannels: text,
    voiceChannels: voice,
  });
}));

// Welcome
app.put('/api/guilds/:guildId/welcome', ...auth, wrap(async (req, res) => {
  const { channelId, description } = req.body;
  if (!(await channelsOf(req.gid)).text.some(c => c.id === channelId)) return res.status(400).json({ error: 'Pick a text channel.' });
  if (!description?.trim()) return res.status(400).json({ error: 'Write a welcome message.' });
  await (await G()).updateOne(
    { _id: req.gid },
    { $set: { welcome: { channelId, description: description.trim() } } },
    { upsert: true }
  );
  res.json({ ok: true });
}));
app.delete('/api/guilds/:guildId/welcome', ...auth, wrap(async (req, res) => {
  await (await G()).updateOne({ _id: req.gid }, { $unset: { welcome: '' } });
  res.json({ ok: true });
}));

// Level-up channel
app.put('/api/guilds/:guildId/levelup', ...auth, wrap(async (req, res) => {
  const { channelId } = req.body;
  if (!(await channelsOf(req.gid)).text.some(c => c.id === channelId)) return res.status(400).json({ error: 'Pick a text channel.' });
  await (await G()).updateOne({ _id: req.gid }, { $set: { levelup: channelId } }, { upsert: true });
  res.json({ ok: true });
}));
app.delete('/api/guilds/:guildId/levelup', ...auth, wrap(async (req, res) => {
  await (await G()).updateOne({ _id: req.gid }, { $unset: { levelup: '' } });
  res.json({ ok: true });
}));

// Tag message channel
app.put('/api/guilds/:guildId/tagchannel', ...auth, wrap(async (req, res) => {
  const { channelId } = req.body;
  if (!(await channelsOf(req.gid)).text.some(c => c.id === channelId)) return res.status(400).json({ error: 'Pick a text channel.' });
  await (await G()).updateOne({ _id: req.gid }, { $set: { 'tagmsg.channelId': channelId } }, { upsert: true });
  res.json({ ok: true });
}));
app.delete('/api/guilds/:guildId/tagchannel', ...auth, wrap(async (req, res) => {
  await (await G()).updateOne({ _id: req.gid }, { $unset: { tagmsg: '' } });
  res.json({ ok: true });
}));

// Auto responses
app.put('/api/guilds/:guildId/autores/:memberId', ...auth, wrap(async (req, res) => {
  const { memberId } = req.params;
  const { text } = req.body;
  if (!/^\d{17,20}$/.test(memberId)) return res.status(400).json({ error: 'Enter a valid member ID.' });
  if (!text?.trim()) return res.status(400).json({ error: 'Write the response text.' });
  await (await getDb()).collection('autores').updateOne(
    { _id: `${req.gid}:${memberId}` },
    { $set: { text: text.trim(), guildId: req.gid, memberId } },
    { upsert: true }
  );
  res.json({ ok: true });
}));
app.delete('/api/guilds/:guildId/autores/:memberId', ...auth, wrap(async (req, res) => {
  await (await getDb()).collection('autores').deleteOne({ _id: `${req.gid}:${req.params.memberId}` });
  res.json({ ok: true });
}));

// Meme loop, chat/VC lock, purge: these go through the bot's queue
app.post('/api/guilds/:guildId/meme', ...auth, wrap(async (req, res) => {
  const { channelId, action } = req.body;
  if (!(await channelsOf(req.gid)).text.some(c => c.id === channelId)) return res.status(400).json({ error: 'Pick a text channel.' });
  if (!['start', 'stop'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
  return enqueue(req, res, 'meme', { channelId, action });
}));

app.post('/api/guilds/:guildId/moderation', ...auth, wrap(async (req, res) => {
  const { kind, action, channelId } = req.body;
  const chans = await channelsOf(req.gid);
  const list = kind === 'vc' ? chans.voice : chans.text;
  if (!list.some(c => c.id === channelId)) return res.status(400).json({ error: 'Pick a valid channel.' });
  if (!['lock', 'unlock'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
  return enqueue(req, res, 'moderation', { kind, action, channelId });
}));

app.post('/api/guilds/:guildId/purge', ...auth, wrap(async (req, res) => {
  const { channelId } = req.body;
  if (!(await channelsOf(req.gid)).text.some(c => c.id === channelId)) return res.status(400).json({ error: 'Pick a text channel.' });
  const count = Math.min(Math.max(parseInt(req.body.count, 10) || 0, 1), 100);
  return enqueue(req, res, 'purge', { channelId, count });
}));

app.use((err, req, res, next) => {
  console.error('[dashboard]', err);
  res.status(500).json({ error: 'Something went wrong.' });
});

// Local testing: node api/index.js
if (require.main === module) {
  app.listen(3000, () => console.log('Dashboard on http://localhost:3000'));
}

module.exports = app;
