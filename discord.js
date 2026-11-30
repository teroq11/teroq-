// web/lib/discord.js
const API = 'https://discord.com/api/v10';

async function call(path, authorization) {
  const r = await fetch(API + path, { headers: { Authorization: authorization } });
  if (!r.ok) throw new Error(`Discord ${r.status} on ${path}`);
  return r.json();
}

module.exports = {
  user: (accessToken, path) => call(path, `Bearer ${accessToken}`),
  bot: path => call(path, `Bot ${process.env.TOKEN}`),
};
