// utils/actionWorker.js
// Carries out dashboard requests (meme loop, chat/VC lock, purge) inside the bot
const { MongoClient } = require('mongodb');
const memeLoop = require('./memeLoop');
const moderation = require('./moderation');

let actions = null;

async function getActions() {
  if (actions) return actions;
  const client = new MongoClient(process.env.MONGO_URI);
  await client.connect();
  actions = client.db(process.env.MONGO_DB || 'kerala_bot').collection('actions');
  return actions;
}

async function runAction(client, a) {
  const guild = await client.guilds.fetch(a.guildId);
  const p = a.payload;

  if (a.type === 'meme') {
    const channel = await guild.channels.fetch(p.channelId);
    if (p.action === 'start') {
      await memeLoop.startLoop(channel, { username: a.requestedBy, displayName: a.requestedBy, tag: a.requestedBy });
      return { message: 'Meme loop started.' };
    }
    memeLoop.stopLoop(channel.id);
    return { message: 'Meme loop stopped.' };
  }

  if (a.type === 'moderation') {
    const channel = await guild.channels.fetch(p.channelId);
    if (p.action === 'lock') await moderation.lockChannel(channel, p.kind);
    else await moderation.unlockChannel(channel, p.kind);
    return { message: `${p.kind === 'vc' ? 'VC' : 'Chat'} ${p.action === 'lock' ? 'locked' : 'unlocked'}.` };
  }

  if (a.type === 'purge') {
    const channel = await guild.channels.fetch(p.channelId);
    const deleted = await channel.bulkDelete(p.count, true);
    return { message: `Deleted ${deleted.size} messages.`, deleted: deleted.size };
  }

  throw new Error('Unknown action type');
}

function start(client) {
  const tick = async () => {
    try {
      const col = await getActions();
      const a = await col.findOneAndUpdate(
        { status: 'pending' },
        { $set: { status: 'running', startedAt: new Date() } },
        { sort: { createdAt: 1 }, returnDocument: 'after' }
      );
      if (a) {
        try {
          const result = await runAction(client, a);
          await col.updateOne({ _id: a._id }, { $set: { status: 'done', result } });
        } catch (err) {
          console.error('[action]', a.type, err);
          await col.updateOne({ _id: a._id }, { $set: { status: 'failed', error: err.message } });
        }
      }
    } catch (err) {
      console.error('[action worker]', err);
    }
    setTimeout(tick, 1000);
  };
  tick();
}

module.exports = { start };
