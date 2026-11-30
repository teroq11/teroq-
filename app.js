// web/public/app.js
const app = document.getElementById('app');
const userBox = document.getElementById('user');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(url, method = 'GET', body) {
  const r = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function toast(msg, ok = true) {
  const t = document.createElement('div');
  t.className = 'toast ' + (ok ? 'ok' : 'err');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

// Runs an action, shows the result, then redraws the current page
async function run(fn, reload = true) {
  try {
    const out = await fn();
    toast(out?.message || 'Done');
    if (reload) await route();
  } catch (err) {
    toast(err.message, false);
  }
}

const options = (list, selectedId, placeholder) =>
  `<option value="">${esc(placeholder)}</option>` +
  list.map(c => `<option value="${esc(c.id)}" ${c.id === selectedId ? 'selected' : ''}>#${esc(c.name)}</option>`).join('');

const voiceOptions = (list, placeholder) =>
  `<option value="">${esc(placeholder)}</option>` +
  list.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');

async function home() {
  let me;
  try {
    me = await api('/api/me');
  } catch {
    app.innerHTML = `
      <div class="card center">
        <p>Log in with your Discord account. Only members with the support role can open the dashboard.</p>
        <a class="btn" href="/api/login">Log in with Discord</a>
      </div>`;
    return;
  }
  userBox.innerHTML = `${me.avatar ? `<img src="${esc(me.avatar)}" alt="">` : ''}
    <span>${esc(me.name)}</span> <a href="/api/logout">Log out</a>`;

  const list = await api('/api/guilds');
  if (!list.length) {
    app.innerHTML = `<div class="card"><p>No servers found where you have the support role.</p></div>`;
    return;
  }
  app.innerHTML = `<div class="grid">${list.map(g => `
    <a class="card server" href="#/g/${esc(g.id)}">
      ${g.icon ? `<img src="${esc(g.icon)}" alt="">` : ''}
      <span>${esc(g.name)}</span>
    </a>`).join('')}</div>`;
}

async function guildPage(id) {
  const s = await api(`/api/guilds/${id}/settings`);
  const base = `/api/guilds/${id}`;
  const text = s.textChannels;

  app.innerHTML = `
    <a href="#/">← All servers</a>
    <h2>${esc(s.guild.name)}</h2>

    <section class="card">
      <h3>Welcome message</h3>
      <form id="f-welcome">
        <label>Channel <select name="channelId">${options(text, s.welcome?.channelId, 'Choose a channel')}</select></label>
        <label>Message <textarea name="description" rows="3">${esc(s.welcome?.description || '')}</textarea></label>
        <div class="row">
          <button>Save</button>
          <button type="button" class="ghost" id="off-welcome">Turn off</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h3>Level-up channel</h3>
      <form id="f-levelup">
        <label>Channel <select name="channelId">${options(text, s.levelupChannelId, 'Choose a channel')}</select></label>
        <div class="row">
          <button>Save</button>
          <button type="button" class="ghost" id="off-levelup">Turn off</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h3>Tag message channel</h3>
      <form id="f-tagchannel">
        <label>Channel <select name="channelId">${options(text, s.tagChannelId, 'Choose a channel')}</select></label>
        <div class="row">
          <button>Save</button>
          <button type="button" class="ghost" id="off-tagchannel">Turn off</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h3>Auto responses</h3>
      <table>
        <thead><tr><th>Member</th><th>Response</th><th></th></tr></thead>
        <tbody>${s.autores.length ? s.autores.map(a => `
          <tr>
            <td>${esc(a.name)}<br><small>${esc(a.memberId)}</small></td>
            <td>${esc(a.text)}</td>
            <td><button class="ghost" data-del-autores="${esc(a.memberId)}">Remove</button></td>
          </tr>`).join('') : `<tr><td colspan="3">None yet.</td></tr>`}
        </tbody>
      </table>
      <form id="f-autores">
        <label>Member ID <input name="memberId" placeholder="Right-click member → Copy ID" required></label>
        <label>Response <textarea name="text" rows="2" required></textarea></label>
        <button>Save</button>
      </form>
    </section>

    <section class="card">
      <h3>Top tag users</h3>
      <table>
        <thead><tr><th>Member</th><th>Tags</th></tr></thead>
        <tbody>${s.tagUsers.length ? s.tagUsers.map(t => `
          <tr><td>${esc(t.name)}</td><td>${esc(t.count)}</td></tr>`).join('') : `<tr><td colspan="2">No tags yet.</td></tr>`}
        </tbody>
      </table>
    </section>

    <section class="card">
      <h3>Memes (every 5 minutes)</h3>
      <form id="f-meme">
        <label>Channel <select name="channelId">${options(text, '', 'Choose a channel')}</select></label>
        <div class="row">
          <button name="action" value="start">Start</button>
          <button name="action" value="stop" class="ghost">Stop</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h3>Moderation</h3>
      <form id="f-chat">
        <label>Text channel <select name="channelId">${options(text, '', 'Choose a channel')}</select></label>
        <div class="row">
          <button name="action" value="lock">Chat lock</button>
          <button name="action" value="unlock" class="ghost">Chat unlock</button>
        </div>
      </form>
      <form id="f-vc">
        <label>Voice channel <select name="channelId">${voiceOptions(s.voiceChannels, 'Choose a voice channel')}</select></label>
        <div class="row">
          <button name="action" value="lock">VC lock</button>
          <button name="action" value="unlock" class="ghost">VC unlock</button>
        </div>
      </form>
      <form id="f-purge">
        <label>Text channel <select name="channelId">${options(text, '', 'Choose a channel')}</select></label>
        <label>Messages to delete (max 100) <input name="count" type="number" min="1" max="100" value="10"></label>
        <button>Purge</button>
      </form>
    </section>`;

  const submit = (formId, handler) => document.getElementById(formId).addEventListener('submit', e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    if (e.submitter) data.action = e.submitter.value;
    run(() => handler(data));
  });
  const click = (btnId, fn) => document.getElementById(btnId).addEventListener('click', () => run(fn));

  submit('f-welcome', d => api(`${base}/welcome`, 'PUT', d));
  click('off-welcome', () => api(`${base}/welcome`, 'DELETE'));
  submit('f-levelup', d => api(`${base}/levelup`, 'PUT', d));
  click('off-levelup', () => api(`${base}/levelup`, 'DELETE'));
  submit('f-tagchannel', d => api(`${base}/tagchannel`, 'PUT', d));
  click('off-tagchannel', () => api(`${base}/tagchannel`, 'DELETE'));

  submit('f-autores', d => api(`${base}/autores/${encodeURIComponent(d.memberId.trim())}`, 'PUT', { text: d.text }));
  document.querySelectorAll('[data-del-autores]').forEach(btn =>
    btn.addEventListener('click', () => run(() => api(`${base}/autores/${btn.dataset.delAutores}`, 'DELETE'))));

  submit('f-meme', d => api(`${base}/meme`, 'POST', { channelId: d.channelId, action: d.action }));
  submit('f-chat', d => api(`${base}/moderation`, 'POST', { kind: 'chat', action: d.action, channelId: d.channelId }));
  submit('f-vc', d => api(`${base}/moderation`, 'POST', { kind: 'vc', action: d.action, channelId: d.channelId }));
  submit('f-purge', d => api(`${base}/purge`, 'POST', { channelId: d.channelId, count: d.count })
    .then(r => ({ message: r.message || `Deleted ${r.deleted} messages` })));
}

async function route() {
  const m = location.hash.match(/^#\/g\/(\d+)/);
  try {
    if (m) await guildPage(m[1]);
    else await home();
  } catch (err) {
    app.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

window.addEventListener('hashchange', route);
route();
