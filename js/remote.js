// The shared database that real leaderboards are kept in: a free Firebase project.
//
// Each browser signs in anonymously, which gives it an id of its own without anyone
// making an account or typing a password. The database's rules (firestore.rules) only
// let that id write its own line on a board.
//
// The key below is not a secret. It only says which project to talk to, and every web
// page that uses Firebase ships one. What protects the data is the rules.

const PROJECT = 'gradient-c2d41';
const KEY = 'AIzaSyC4ZqcaskXQug8DFxacOKiaE2ouH4DTYMg';
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH_KEY = 'gradient.boards.auth.v1';

const OFFLINE = 'Could not reach the leaderboards. Check your connection and try again.';

function problem(status) {
  if (status === 403) return 'That was not allowed. The board may be gone, or you were removed from it.';
  if (status === 409) return 'That code is taken. Try again.';
  if (status === 429) return 'Leaderboards are busy right now. Try again in a while.';
  return 'The leaderboards did not answer properly. Try again.';
}

async function send(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new Error(OFFLINE);
  }
  return res;
}

// ---- Who this browser is ------------------------------------------------------

let session = null;
let signingIn = null;

function remember(s) {
  session = s;
  try { localStorage.setItem(AUTH_KEY, JSON.stringify(s)); } catch (e) { /* stays for this visit only */ }
  return s;
}

async function freshSession() {
  let saved = session;
  if (!saved) {
    try { saved = JSON.parse(localStorage.getItem(AUTH_KEY)); } catch (e) { saved = null; }
  }
  if (saved && saved.idToken && saved.exp > Date.now() + 60000) return (session = saved);

  if (saved && saved.refreshToken) {
    const res = await send(`https://securetoken.googleapis.com/v1/token?key=${KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(saved.refreshToken)}`,
    });
    if (res.ok) {
      const j = await res.json();
      return remember({ uid: j.user_id, idToken: j.id_token, refreshToken: j.refresh_token, exp: Date.now() + Number(j.expires_in) * 1000 });
    }
    // Only a clear "this sign-in is no longer valid" starts over with a new id.
    if (res.status !== 400) throw new Error(problem(res.status));
  }

  const res = await send(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true }),
  });
  if (!res.ok) throw new Error(problem(res.status));
  const j = await res.json();
  return remember({ uid: j.localId, idToken: j.idToken, refreshToken: j.refreshToken, exp: Date.now() + Number(j.expiresIn) * 1000 });
}

function signIn() {
  if (!signingIn) signingIn = freshSession().finally(() => { signingIn = null; });
  return signingIn;
}

// ---- Reading and writing documents --------------------------------------------

const pack = (obj) => {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    fields[k] = typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : { doubleValue: v };
  }
  return { fields };
};

const unpack = (doc) => {
  const out = {};
  for (const [k, v] of Object.entries((doc && doc.fields) || {})) {
    if ('stringValue' in v) out[k] = v.stringValue;
    else if ('booleanValue' in v) out[k] = v.booleanValue;
    else if ('doubleValue' in v) out[k] = Number(v.doubleValue);
    else if ('integerValue' in v) out[k] = Number(v.integerValue);
    else out[k] = null;
  }
  return out;
};

// Returns the parsed answer, or null when the document does not exist.
async function call(method, path, body) {
  const s = await signIn();
  const res = await send(DOCS + path, {
    method,
    headers: { Authorization: `Bearer ${s.idToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(problem(res.status));
  return res.json();
}

const id = (s) => encodeURIComponent(s);

export function remoteBackend() {
  if (typeof fetch !== 'function') return null;
  return {
    async uid() { return (await signIn()).uid; },

    async create(board) {
      await call('POST', `/boards?documentId=${id(board.code)}`, pack(board));
    },

    async board(code) {
      const doc = await call('GET', `/boards/${id(code)}`);
      return doc ? unpack(doc) : null;
    },

    async entries(code) {
      const res = await call('GET', `/boards/${id(code)}/entries?pageSize=300`);
      return ((res && res.documents) || []).map(unpack);
    },

    async put(code, entry) {
      const res = await call('PATCH', `/boards/${id(code)}/entries/${id(entry.uid)}`, pack(entry));
      if (!res) throw new Error('That board no longer exists.');
    },

    async remove(code, who) {
      await call('DELETE', `/boards/${id(code)}/entries/${id(who)}`);
    },

    // Keeps someone from adding themselves back after being removed.
    async ban(code, who) {
      await call('PATCH', `/boards/${id(code)}/banned/${id(who)}`, pack({ uid: who }));
    },

    // Lines first, then the board, because only the board says who may clear the lines.
    async destroy(code) {
      for (const part of ['entries', 'banned']) {
        const res = await call('GET', `/boards/${id(code)}/${part}?pageSize=300`);
        for (const doc of (res && res.documents) || []) {
          await call('DELETE', `/boards/${id(code)}/${part}/${id(doc.name.split('/').pop())}`);
        }
      }
      await call('DELETE', `/boards/${id(code)}`);
    },
  };
}
