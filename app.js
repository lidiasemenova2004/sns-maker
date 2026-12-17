import { loadState, saveState, clearState } from './storage.js';
import { GitHubClient } from './github-sync.js';

// ============================================================
// Константы и утилиты
// ============================================================

const NANOID_ALPHABET = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';
function nanoid(len = 21) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let id = '';
  for (let i = 0; i < len; i++) id += NANOID_ALPHABET[bytes[i] % NANOID_ALPHABET.length];
  return id;
}
function nowISO() { return new Date().toISOString(); }

function formatTime(t) {
  if (!t) return '';
  const d = new Date(t);
  const diff = (Date.now() - d) / 1000;
  if (diff < 60) return 'сейчас';
  if (diff < 3600) return Math.floor(diff / 60) + ' мин';
  if (diff < 86400) return Math.floor(diff / 3600) + ' ч';
  return d.toLocaleDateString('ru');
}

function avatarFallback(a) {
  const letter = ((a && a.username) || '?')[0].toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
    `<rect width="100" height="100" fill="#1d9bf0"/>` +
    `<text x="50" y="50" font-size="50" fill="white" text-anchor="middle" dominant-baseline="central" font-family="sans-serif">${letter}</text>` +
    `</svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

// Ресайз картинки в data URL (jpg). Формат единый — меньше возни.
async function resizeImage(file, maxW, maxH, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      const ratio = Math.min(maxW / width, maxH / height, 1);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}
const uploadAvatar = f => resizeImage(f, 200, 200, 0.85);
const uploadBanner = f => resizeImage(f, 500, 250, 0.85);
const uploadPostMedia = f => resizeImage(f, 800, 800, 0.85);

// ============================================================
// Store
// ============================================================

const store = {
  accounts: [],
  posts: [],
  conversations: [],
  messages: [],
  notifications: [],
  get activeAccountId() { return localStorage.getItem('activeAccountId') || null; },
  set activeAccountId(v) {
    if (v) localStorage.setItem('activeAccountId', v);
    else localStorage.removeItem('activeAccountId');
  },
  view: 'timeline',
  currentConversationId: null,
  profileAccountId: null,
  syncStatus: 'Готово.',
  syncStatusKind: '',
};

function getStateSnapshot() {
  return {
    version: 1,
    accounts: store.accounts,
    posts: store.posts,
    conversations: store.conversations,
    messages: store.messages,
    notifications: store.notifications,
  };
}

function applyState(snapshot) {
  store.accounts = snapshot.accounts || [];
  store.posts = snapshot.posts || [];
  store.conversations = snapshot.conversations || [];
  store.messages = snapshot.messages || [];
  store.notifications = snapshot.notifications || [];
}

async function saveLocal() { await saveState(getStateSnapshot()); }
async function loadLocal() {
  const s = await loadState();
  if (s) applyState(s);
}

// ============================================================
// GitHub-настройки (в localStorage)
// ============================================================

const ghConfig = {
  get owner() { return localStorage.getItem('gh_owner') || ''; },
  set owner(v) { localStorage.setItem('gh_owner', v); },
  get repo() { return localStorage.getItem('gh_repo') || ''; },
  set repo(v) { localStorage.setItem('gh_repo', v); },
  get branch() { return localStorage.getItem('gh_branch') || 'main'; },
  set branch(v) { localStorage.setItem('gh_branch', v); },
  get path() { return localStorage.getItem('gh_path') || 'data/fanfic.json'; },
  set path(v) { localStorage.setItem('gh_path', v); },
  get token() { return localStorage.getItem('gh_token') || ''; },
  set token(v) { localStorage.setItem('gh_token', v); },
};

function isGhConfigured() {
  return !!(ghConfig.owner && ghConfig.repo && ghConfig.token);
}

function makeGhClient() {
  return new GitHubClient({
    owner: ghConfig.owner,
    repo: ghConfig.repo,
    branch: ghConfig.branch,
    path: ghConfig.path,
    token: ghConfig.token,
  });
}

// ============================================================
// CRUD (локально) — все операции меняют store и сохраняют в IDB
// ============================================================

async function createAccount(data) {
  const now = nowISO();
  const account = {
    id: nanoid(),
    platform: 'twitter',
    handle: data.handle,
    username: data.username,
    bio: data.bio || '',
    verified: data.verified ? 1 : 0,
    isPrivate: data.isPrivate ? 1 : 0,
    avatarUrl: data.avatarUrl || null,
    bannerUrl: data.bannerUrl || null,
    createdAt: now,
    updatedAt: now,
  };
  store.accounts.push(account);
  await saveLocal();
  return account;
}

async function updateAccount(id, data) {
  const a = store.accounts.find(x => x.id === id);
  if (!a) return null;
  for (const k of ['handle','username','bio','avatarUrl','bannerUrl']) {
    if (data[k] !== undefined) a[k] = data[k];
  }
  if (data.verified !== undefined) a.verified = data.verified ? 1 : 0;
  if (data.isPrivate !== undefined) a.isPrivate = data.isPrivate ? 1 : 0;
  a.updatedAt = nowISO();
  await saveLocal();
  return a;
}

async function deleteAccount(id) {
  store.accounts = store.accounts.filter(a => a.id !== id);
  if (store.activeAccountId === id) store.activeAccountId = null;
  await saveLocal();
}

async function createPost(data) {
  const now = nowISO();
  const parent = data.parentId ? store.posts.find(p => p.id === data.parentId) : null;
  const post = {
    id: nanoid(),
    accountId: data.accountId,
    platform: 'twitter',
    text: data.text || '',
    mediaUrl: data.mediaUrl || null,
    parentId: data.parentId || null,
    threadRootId: parent ? (parent.threadRootId || parent.id) : null,
    likeCount: 0,
    repostCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  if (!parent) post.threadRootId = post.id;
  store.posts.unshift(post);
  if (parent && parent.accountId !== data.accountId) {
    store.notifications.unshift({
      id: nanoid(),
      accountId: parent.accountId,
      type: 'reply',
      refId: post.id,
      text: `Ответ на ваш пост`,
      read: 0,
      createdAt: now,
      updatedAt: now,
    });
  }
  await saveLocal();
  return post;
}

async function updatePost(id, data) {
  const p = store.posts.find(x => x.id === id);
  if (!p) return null;
  Object.assign(p, data, { updatedAt: nowISO() });
  await saveLocal();
  return p;
}

async function deletePost(id) {
  store.posts = store.posts.filter(p => p.id !== id);
  await saveLocal();
}

async function createConversation(data) {
  const now = nowISO();
  const conv = {
    id: nanoid(),
    platform: 'twitter',
    isGroup: data.isGroup ? 1 : 0,
    name: data.name || null,
    members: data.memberIds,
    createdAt: now,
    updatedAt: now,
  };
  store.conversations.push(conv);
  await saveLocal();
  return conv;
}

async function createMessage(convId, data) {
  const now = nowISO();
  const msg = {
    id: nanoid(),
    conversationId: convId,
    accountId: data.accountId,
    text: data.text || '',
    mediaUrl: data.mediaUrl || null,
    replyToId: data.replyToId || null,
    createdAt: now,
    updatedAt: now,
  };
  store.messages.push(msg);
  const conv = store.conversations.find(c => c.id === convId);
  if (conv && conv.members) {
    for (const accId of conv.members) {
      if (accId !== data.accountId) {
        store.notifications.unshift({
          id: nanoid(),
          accountId: accId,
          type: 'dm',
          refId: msg.id,
          text: 'Новое сообщение',
          read: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }
  await saveLocal();
  return msg;
}

// ============================================================
// Слияние (last-write-wins по updatedAt)
// ============================================================

function mergeById(localArr, remoteArr) {
  const map = new Map(localArr.map(x => [x.id, x]));
  let added = 0, updated = 0;
  for (const r of remoteArr) {
    const l = map.get(r.id);
    if (!l) { map.set(r.id, r); added++; continue; }
    const lTs = l.updatedAt || l.createdAt || '';
    const rTs = r.updatedAt || r.createdAt || '';
    if (rTs > lTs) { map.set(r.id, r); updated++; }
  }
  return { result: Array.from(map.values()), added, updated };
}

function mergeDumps(local, remote) {
  const summary = { accounts:{a:0,u:0}, posts:{a:0,u:0}, conversations:{a:0,u:0}, messages:{a:0,u:0}, notifications:{a:0,u:0} };
  const merged = { version: 1 };
  for (const key of ['accounts','posts','conversations','messages','notifications']) {
    const m = mergeById(local[key] || [], (remote && remote[key]) || []);
    merged[key] = m.result;
    summary[key] = { a: m.added, u: m.updated };
  }
  return { merged, summary };
}

// ============================================================
// Синхронизация с GitHub
// ============================================================

async function syncWithGitHub() {
  if (!isGhConfigured()) {
    throw new Error('Заполни owner, repo и token в настройках');
  }
  const gh = makeGhClient();

  const { dump: remote, sha } = await gh.readFile();
  const local = getStateSnapshot();
  const { merged, summary } = mergeDumps(local, remote);

  applyState(merged);
  await saveLocal();

  try {
    await gh.writeFile(merged, sha, `sync ${nowISO()}`);
  } catch (e) {
    // Конфликт sha — кто-то успел записать между нашим чтением и записью.
    if (e.status === 409 || e.status === 422) {
      throw new Error('Конфликт версий на GitHub. Попробуй синхронизироваться ещё раз.');
    }
    throw e;
  }
  return summary;
}

function formatSyncSummary(s) {
  const lines = [];
  const labels = { accounts:'аккаунты', posts:'посты', conversations:'диалоги', messages:'сообщения', notifications:'уведомления' };
  for (const [k, v] of Object.entries(s)) {
    if (v.a || v.u) lines.push(`${labels[k]}: +${v.a} обновл.${v.u}`);
  }
  return lines.length ? lines.join('\n') : 'Уже всё синхронизировано';
}

// ============================================================
// UI helpers
// ============================================================

const $ = sel => document.querySelector(sel);
const el = (tag, props = {}, ...children) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  children.flat().forEach(c => e.append(c?.nodeType ? c : document.createTextNode(c ?? '')));
  return e;
};
const acc = id => store.accounts.find(a => a.id === id);

function render() {
  const app = $('#app');
  app.innerHTML = '';
  app.append(renderTopbar(), renderTabs());
  const main = el('div', { id: 'main' });
  if (store.view === 'timeline') main.append(...renderTimeline());
  else if (store.view === 'dms') main.append(...renderDMs());
  else if (store.view === 'chat') main.append(...renderChat());
  else if (store.view === 'notifications') main.append(...renderNotifications());
  else if (store.view === 'profile') main.append(...renderProfile());
  else if (store.view === 'accounts') main.append(...renderAccounts());
  else if (store.view === 'sync') main.append(...renderSync());
  app.append(main);

  if (store.view === 'chat') {
    const cl = $('#chat-list');
    if (cl) cl.scrollTop = cl.scrollHeight;
  }
}

function renderTopbar() {
  const active = acc(store.activeAccountId);
  return el('div', { className: 'topbar' },
    el('h1', {}, 'Fanfic Social'),
    active
      ? el('span', { className: 'badge' }, `@${active.handle}`)
      : el('span', { className: 'badge' }, 'выбери аккаунт'),
    el('button', { className: 'btn ghost', onclick: () => { store.view = 'accounts'; render(); } }, 'Аккаунты')
  );
}

function renderTabs() {
  const tabs = [
    ['timeline','Лента'],
    ['dms','Сообщ.'],
    ['notifications','Уведомл.'],
    ['profile','Профиль'],
    ['sync','Синхр.'],
  ];
  return el('div', { className: 'tabs' },
    ...tabs.map(([v, label]) =>
      el('button', {
        className: 'tab' + (store.view === v ? ' active' : ''),
        onclick: () => { store.view = v; render(); }
      }, label)
    )
  );
}

// ---------- Timeline ----------
function renderTimeline() {
  const compose = el('div', { className: 'compose' },
    el('textarea', { id: 'compose-text', placeholder: 'Что происходит?', rows: 3 }),
    el('button', {
      className: 'btn',
      onclick: async () => {
        const text = $('#compose-text').value.trim();
        if (!text) return;
        if (!store.activeAccountId) return alert('Сначала выбери аккаунт');
        await createPost({ accountId: store.activeAccountId, text });
        $('#compose-text').value = '';
        render();
      }
    }, 'Пост')
  );
  const roots = store.posts
    .filter(p => !p.parentId)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const list = roots.length
    ? roots.map(p => renderPost(p))
    : [el('div', { className: 'empty' }, 'Пока пусто. Напиши первый пост!')];
  return [compose, ...list];
}

function renderPost(p, depth = 0) {
  const author = acc(p.accountId);
  if (!author) return el('div', { style: 'padding:8px 16px;color:var(--muted)' }, `[пост от удалённого аккаунта]`);
  const replies = store.posts.filter(x => x.parentId === p.id);

  const node = el('div', {
    className: 'post',
    style: depth ? 'margin-left:32px;border-left:2px solid #2f3336;padding-left:12px' : ''
  },
    el('img', { className: 'avatar', src: author.avatarUrl || avatarFallback(author) }),
    el('div', { className: 'post-body' },
      el('div', { className: 'post-head' },
        el('span', {
          className: 'name', style: 'cursor:pointer',
          onclick: () => { store.view = 'profile'; store.profileAccountId = author.id; render(); }
        }, author.username),
        author.verified ? el('span', { className: 'verified' }, '✓') : null,
        el('span', { className: 'handle' }, `@${author.handle}`),
        el('span', { className: 'time' }, '· ' + formatTime(p.createdAt)),
        author.isPrivate ? el('span', { className: 'badge private' }, '🔒') : null
      ),
      el('div', { className: 'post-text' }, p.text),
      p.mediaUrl ? el('img', { src: p.mediaUrl, style: 'max-width:100%;border-radius:12px;margin-top:8px' }) : null,
      el('div', { className: 'post-actions' },
        el('button', { onclick: async () => {
          await updatePost(p.id, { likeCount: (p.likeCount || 0) + 1 });
          render();
        }}, `♥ ${p.likeCount || 0}`),
        el('button', { onclick: () => openReplyComposer(p) }, `💬 ${replies.length}`)
      )
    )
  );
  const children = depth < 3 ? replies.flatMap(r => [renderPost(r, depth + 1)]) : [];
  return el('div', {}, node, ...children);
}

function openReplyComposer(parentPost) {
  if (!store.activeAccountId) return alert('Выбери аккаунт');
  const modal = el('div', { className: 'modal' });
  const card = el('div', { className: 'modal-card' },
    el('h3', { style: 'margin-top:0' }, 'Ответ'),
    el('div', { style: 'color:var(--muted);font-size:13px;margin-bottom:8px' },
      `На пост @${acc(parentPost.accountId)?.handle}: ${(parentPost.text || '').slice(0, 80)}`),
    el('div', { className: 'field' },
      el('textarea', { id: 'reply-text', rows: 3, placeholder: 'Твой ответ...' })
    ),
    el('div', { className: 'row' },
      el('button', { className: 'btn ghost', onclick: () => modal.remove() }, 'Отмена'),
      el('button', { className: 'btn', onclick: async () => {
        const text = $('#reply-text').value.trim();
        if (!text) return;
        await createPost({ accountId: store.activeAccountId, text, parentId: parentPost.id });
        modal.remove();
        render();
      }}, 'Ответить')
    )
  );
  modal.append(card);
  document.body.append(modal);
}

// ---------- DMs ----------
function renderDMs() {
  if (!store.conversations.length) {
    return [el('div', { className: 'empty' }, 'Нет диалогов.')];
  }
  return store.conversations.map(c => {
    const members = (c.members || []).map(acc).filter(Boolean);
    const title = c.isGroup ? (c.name || 'Группа') : members.map(m => m.username).join(', ');
    return el('div', {
      className: 'post', style: 'cursor:pointer',
      onclick: () => {
        store.currentConversationId = c.id;
        store.view = 'chat';
        render();
      }
    },
      el('div', { className: 'avatar' }, title.slice(0, 1).toUpperCase()),
      el('div', { className: 'post-body' },
        el('div', { className: 'name' }, title),
        el('div', { className: 'handle' }, c.isGroup ? 'Групповой чат' : 'Личный чат')
      )
    );
  });
}

// ---------- Chat ----------
function renderChat() {
  const conv = store.conversations.find(c => c.id === store.currentConversationId);
  if (!conv) { store.view = 'dms'; return renderDMs(); }
  const msgs = store.messages
    .filter(m => m.conversationId === conv.id)
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  const members = (conv.members || []).map(acc).filter(Boolean);
  const title = conv.isGroup ? (conv.name || 'Группа') : members.map(m => m.username).join(', ');

  const list = msgs.map(m => {
    const a = acc(m.accountId);
    const isMe = m.accountId === store.activeAccountId;
    return el('div', { className: 'chat' + (isMe ? ' me' : '') },
      el('img', { className: 'avatar', style: 'width:32px;height:32px', src: a?.avatarUrl || avatarFallback(a || { username:'?' }) }),
      el('div', { className: 'bubble' },
        !isMe ? el('div', { style: 'font-size:12px;font-weight:700;margin-bottom:2px' }, a?.username || '?') : null,
        m.text
      )
    );
  });

  const input = el('div', { className: 'compose', style: 'border-top:1px solid var(--border)' },
    el('textarea', { id: 'msg-text', placeholder: 'Сообщение...', rows: 1 }),
    el('button', { className: 'btn', onclick: async () => {
      const text = $('#msg-text').value.trim();
      if (!text || !store.activeAccountId) return;
      await createMessage(conv.id, { accountId: store.activeAccountId, text });
      $('#msg-text').value = '';
      render();
    }}, 'Отпр.')
  );

  return [
    el('div', { className: 'topbar', style: 'position:static' },
      el('button', { className: 'btn ghost', onclick: () => { store.view = 'dms'; render(); } }, '←'),
      el('h1', {}, title)
    ),
    el('div', { id: 'chat-list' }, ...list),
    input
  ];
}

// ---------- Notifications ----------
function renderNotifications() {
  const list = store.notifications
    .filter(n => !store.activeAccountId || n.accountId === store.activeAccountId)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (!list.length) return [el('div', { className: 'empty' }, 'Уведомлений нет')];
  return list.map(n =>
    el('div', { className: 'post' },
      el('div', { className: 'avatar' }, '🔔'),
      el('div', { className: 'post-body' },
        el('div', { className: 'name' }, n.type),
        el('div', { className: 'post-text' }, n.text),
        el('div', { className: 'handle' }, formatTime(n.createdAt))
      )
    )
  );
}

// ---------- Profile ----------
function renderProfile() {
  const a = acc(store.profileAccountId || store.activeAccountId);
  if (!a) return [el('div', { className: 'empty' }, 'Аккаунт не выбран')];
  const posts = store.posts
    .filter(p => p.accountId === a.id && !p.parentId)
    .sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));

  const header = el('div', {},
    el('div', { style: `height:120px;background:${a.bannerUrl ? `url(${a.bannerUrl}) center/cover` : '#333'}` }),
    el('div', { style: 'padding:12px 16px' },
      el('img', { src: a.avatarUrl || avatarFallback(a),
        style: 'width:80px;height:80px;border-radius:50%;border:4px solid #000;margin-top:-50px;background:#000' }),
      el('div', { style: 'margin-top:8px;font-weight:700;font-size:18px' },
        a.username, a.verified ? el('span', { className: 'verified' }, ' ✓') : null
      ),
      el('div', { style: 'color:var(--muted)' }, `@${a.handle}`),
      el('div', { style: 'margin-top:8px' }, a.bio),
      el('div', { style: 'display:flex;gap:12px;margin-top:8px;font-size:13px' },
        a.isPrivate ? el('span', { className: 'badge private' }, '🔒 Закрытый') : null,
        a.verified ? el('span', { className: 'badge verified' }, '✓ Верифицирован') : null
      )
    )
  );
  return [header, ...posts.map(p => renderPost(p))];
}

// ---------- Accounts ----------
function renderAccounts() {
  const btnNew = el('div', { style: 'padding:16px' },
    el('button', { className: 'btn', onclick: () => openAccountModal() }, '+ Новый аккаунт')
  );
  const list = store.accounts.map(a =>
    el('div', { className: 'post' },
      el('img', { className: 'avatar', src: a.avatarUrl || avatarFallback(a) }),
      el('div', { className: 'post-body' },
        el('div', { className: 'post-head' },
          el('span', { className: 'name' }, a.username),
          a.verified ? el('span', { className: 'verified' }, '✓') : null,
          el('span', { className: 'handle' }, `@${a.handle}`)
        ),
        el('div', { style: 'display:flex;gap:8px;margin-top:8px' },
          el('button', { className: 'btn ghost',
            onclick: () => { store.activeAccountId = a.id; store.view = 'timeline'; render(); }
          }, store.activeAccountId === a.id ? '✓ Активен' : 'Выбрать'),
          el('button', { className: 'btn ghost', onclick: () => openAccountModal(a) }, '✎'),
          el('button', { className: 'btn ghost', onclick: async () => {
            if (!confirm(`Удалить @${a.handle}?`)) return;
            await deleteAccount(a.id);
            render();
          }}, '🗑')
        )
      )
    )
  );
  return [btnNew, ...(list.length ? list : [el('div', { className: 'empty' }, 'Нет аккаунтов')])];
}

function openAccountModal(existing = null) {
  const modal = el('div', { className: 'modal' });
  const card = el('div', { className: 'modal-card' });
  card.append(el('h3', { style: 'margin-top:0' }, existing ? 'Редактировать' : 'Новый аккаунт'));

  const handleIn = el('input', { value: existing?.handle || '', placeholder: 'username' });
  const nameIn = el('input', { value: existing?.username || '', placeholder: 'Отображаемое имя' });
  const bioIn = el('textarea', { rows: 3, placeholder: 'Био' });
  bioIn.value = existing?.bio || '';
  const verifiedIn = el('input', { type: 'checkbox' });
  verifiedIn.checked = !!existing?.verified;
  const privateIn = el('input', { type: 'checkbox' });
  privateIn.checked = !!existing?.isPrivate;
  const avatarIn = el('input', { type: 'file', accept: 'image/*' });
  const bannerIn = el('input', { type: 'file', accept: 'image/*' });

  card.append(
    el('div', { className: 'field' }, el('label', {}, 'Handle (@)'), handleIn),
    el('div', { className: 'field' }, el('label', {}, 'Имя'), nameIn),
    el('div', { className: 'field' }, el('label', {}, 'Био'), bioIn),
    el('div', { className: 'field' }, el('label', {}, 'Аватар (ресайзится до 200×200)'), avatarIn),
    el('div', { className: 'field' }, el('label', {}, 'Баннер (до 500×250)'), bannerIn),
    el('div', { className: 'row', style: 'gap:16px;margin-bottom:12px' },
      el('label', { className: 'row' }, verifiedIn, 'Верифицирован'),
      el('label', { className: 'row' }, privateIn, 'Приватный')
    ),
    el('div', { className: 'row' },
      el('button', { className: 'btn ghost', onclick: () => modal.remove() }, 'Отмена'),
      el('button', { className: 'btn', onclick: async () => {
        const avatarUrl = avatarIn.files[0] ? await uploadAvatar(avatarIn.files[0]) : existing?.avatarUrl;
        const bannerUrl = bannerIn.files[0] ? await uploadBanner(bannerIn.files[0]) : existing?.bannerUrl;
        const payload = {
          handle: handleIn.value.trim(),
          username: nameIn.value.trim(),
          bio: bioIn.value,
          verified: verifiedIn.checked,
          isPrivate: privateIn.checked,
          avatarUrl, bannerUrl,
        };
        if (existing) await updateAccount(existing.id, payload);
        else await createAccount(payload);
        modal.remove();
        render();
      }}, 'Сохранить')
    )
  );
  modal.append(card);
  document.body.append(modal);
}

// ============================================================
// Sync tab
// ============================================================

function renderSync() {
  const statusClass = 'status ' + (store.syncStatusKind || '');
  const statusBox = el('div', { id: 'sync-status', className: statusClass }, store.syncStatus || 'Готово.');

  const configSection = el('div', { className: 'sync-section' },
    el('h3', {}, 'GitHub'),
    el('p', {}, 'Файл с данными хранится в репозитории. Нужен Personal Access Token с доступом к Contents (read/write). Токен живёт только в этом браузере.'),
    el('div', { className: 'field' }, el('label', {}, 'Owner (юзер или организация)'),
      Object.assign(el('input', { value: ghConfig.owner, placeholder: 'octocat' }), {
        oninput: e => ghConfig.owner = e.target.value.trim()
      })),
    el('div', { className: 'field' }, el('label', {}, 'Repo'),
      Object.assign(el('input', { value: ghConfig.repo, placeholder: 'fanfic-data' }), {
        oninput: e => ghConfig.repo = e.target.value.trim()
      })),
    el('div', { className: 'field' }, el('label', {}, 'Branch'),
      Object.assign(el('input', { value: ghConfig.branch, placeholder: 'main' }), {
        oninput: e => ghConfig.branch = e.target.value.trim() || 'main'
      })),
    el('div', { className: 'field' }, el('label', {}, 'Path'),
      Object.assign(el('input', { value: ghConfig.path, placeholder: 'data/fanfic.json' }), {
        oninput: e => ghConfig.path = e.target.value.trim() || 'data/fanfic.json'
      })),
    el('div', { className: 'field' }, el('label', {}, 'Token (ghp_… или github_pat_…)'),
      Object.assign(el('input', { type: 'password', value: ghConfig.token, placeholder: 'ghp_...' }), {
        oninput: e => ghConfig.token = e.target.value.trim()
      }))
  );

  const actionsSection = el('div', { className: 'sync-section' },
    el('div', { className: 'row', style: 'gap:8px;flex-wrap:wrap' },
      el('button', { className: 'btn ghost', onclick: async () => {
        store.syncStatus = 'Проверяю подключение...'; store.syncStatusKind = '';
        render();
        try {
          const gh = makeGhClient();
          const info = await gh.testConnection();
          store.syncStatus = `✓ Подключение OK. Репозиторий: ${info.full_name}.`;
          store.syncStatusKind = 'ok';
        } catch (e) {
          store.syncStatus = `✗ ${e.message}`;
          store.syncStatusKind = 'err';
        }
        render();
      }}, 'Проверить подключение'),
      el('button', { className: 'btn', onclick: async () => {
        store.syncStatus = 'Синхронизация...'; store.syncStatusKind = '';
        render();
        try {
          const summary = await syncWithGitHub();
          store.syncStatus = '✓ ' + formatSyncSummary(summary);
          store.syncStatusKind = 'ok';
        } catch (e) {
          store.syncStatus = '✗ ' + e.message;
          store.syncStatusKind = 'err';
        }
        render();
      }}, 'Синхронизировать')
    ),
    statusBox
  );

  const backupSection = el('div', { className: 'sync-section' },
    el('h3', {}, 'Локальный бэкап'),
    el('p', {}, 'Скачать всё в JSON или загрузить из JSON (сливается с текущими данными).'),
    el('div', { className: 'row', style: 'gap:8px;flex-wrap:wrap' },
      el('button', { className: 'btn ghost', onclick: () => {
        const dump = getStateSnapshot();
        const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `fanfic-export-${Date.now()}.json` });
        document.body.append(a); a.click(); a.remove();
      }}, 'Экспорт JSON'),
      el('button', { className: 'btn ghost', onclick: () => {
        const input = el('input', { type: 'file', accept: 'application/json' });
        input.onchange = async () => {
          const file = input.files[0];
          if (!file) return;
          try {
            const text = await file.text();
            const remote = JSON.parse(text);
            const { merged, summary } = mergeDumps(getStateSnapshot(), remote);
            applyState(merged);
            await saveLocal();
            store.syncStatus = '✓ Импортировано. ' + formatSyncSummary(summary);
            store.syncStatusKind = 'ok';
            render();
          } catch (e) {
            store.syncStatus = '✗ Ошибка импорта: ' + e.message;
            store.syncStatusKind = 'err';
            render();
          }
        };
        input.click();
      }}, 'Импорт JSON')
    )
  );

  const helpSection = el('div', { className: 'sync-section', style: 'color:var(--muted);font-size:12px;line-height:1.5' },
    el('p', { style: 'margin:0 0 6px' }, 'Как это работает:'),
    el('ol', { style: 'margin:0;padding-left:20px' },
      el('li', {}, 'Каждое устройство хранит данные локально (IndexedDB).'),
      el('li', {}, 'Sync читает JSON из GitHub, сливает с локальными (по updatedAt), пишет обратно.'),
      el('li', {}, 'Медиа едет внутри JSON как data-URL — картинки ресайзятся при загрузке.'),
      el('li', {}, 'Чтобы синхронизировать телефон — открой там эту же страницу, введи те же настройки и нажми «Синхронизировать».')
    )
  );

  return [configSection, actionsSection, backupSection, helpSection];
}

// ============================================================
// Init
// ============================================================

async function init() {
  await loadLocal();
  if (store.accounts.length && !store.activeAccountId) {
    store.activeAccountId = store.accounts[0].id;
  }
  render();
}

init();

// Регистрация SW (PWA)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// BroadcastChannel: если открыто несколько вкладок, они синхронизируются
try {
  const bc = new BroadcastChannel('fanfic-social');
  bc.addEventListener('message', async (e) => {
    if (e.data === 'reload') {
      await loadLocal();
      render();
    }
  });
  const origSave = saveLocal;
  window.saveLocal = async () => { await origSave(); bc.postMessage('reload'); };
} catch {}