// Client Supabase en memoire pour le mode demo. AUCUN appel reseau.
//
// Couvre exactement les chaines utilisees par src/App.jsx :
//   from(t).select(cols).eq(..).eq(..).order(col,{ascending}).maybeSingle()/.single()
//   from(t).insert(rows) | upsert(rows,{onConflict}) [.select(cols).single()]
//   from(t).update(patch).eq(..) [.select(cols).single()] | delete().eq(..)
//   auth.getSession / onAuthStateChange / signInWithOtp / signUp / signInWithPassword / signOut
//   storage.from(b).upload / remove / createSignedUrls
// Chaque requete est "thenable" et renvoie { data, error }, comme supabase-js.
//
// Les ecritures restent en memoire et sont recopiees dans un stockage (localStorage en
// navigateur), protege par try/catch : un stockage absent ou plein ne casse rien.

const STATE_KEY = "ph_demo_state_v1";
const TABLES = ["profiles", "sessions", "personal_bests", "streaks", "weigh_ins", "active_session"];

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const uuid = () => {
  try { if (globalThis.crypto && globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID(); } catch (_e) { /* repli */ }
  return "demo-" + Math.random().toString(16).slice(2) + Date.now().toString(16);
};

// Etat initial a partir du fixture : la seance rejouee est deja retiree de `sessions` ;
// on applique les "replay_*" pour revenir a l'etat d'avant la seance du 2026-12-01.
export function initialStateFromFixture(fx) {
  const profile = { ...clone(fx.profile || {}) };
  const ov = fx.replay_profile_overrides || {};
  Object.keys(ov).forEach((k) => { profile[k] = clone(ov[k]); });
  return {
    profiles: fx.profile ? [profile] : [],
    sessions: clone(fx.sessions || []),
    personal_bests: clone(fx.personal_bests || []),
    streaks: clone(fx.replay_streaks_override || fx.streaks || []),
    weigh_ins: clone(fx.weigh_ins || []),
    active_session: clone(fx.active_session || []),
  };
}

function project(row, cols) {
  if (!cols || cols.trim() === "*") return clone(row);
  const out = {};
  cols.split(",").map((c) => c.trim()).filter(Boolean).forEach((c) => { out[c] = clone(row[c]); });
  return out;
}

const cmp = (a, b) => {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return a < b ? -1 : 1;
};

export function createMockSupabase({ fixture, storage = null, userName = "Demo", log = null } = {}) {
  const userId = (fixture && fixture._meta && fixture._meta.user_id) || "demo-user";
  const user = { id: userId, email: "demo@local.test", user_metadata: { name: userName }, app_metadata: {}, aud: "authenticated" };
  let session = { user, access_token: "demo", token_type: "bearer", expires_in: 3600 };

  let db = null;
  try {
    const raw = storage && storage.getItem(STATE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && parsed.userId === userId && parsed.tables) db = parsed.tables;
  } catch (_e) { db = null; }
  if (!db) db = initialStateFromFixture(fixture || {});
  TABLES.forEach((t) => { if (!Array.isArray(db[t])) db[t] = []; });

  const persist = () => {
    try { storage && storage.setItem(STATE_KEY, JSON.stringify({ userId, tables: db })); } catch (_e) { /* stockage plein ou bloque */ }
  };
  const note = (...a) => { try { log && log(...a); } catch (_e) { /* rien */ } };

  class Query {
    constructor(table) {
      this.table = table; this.op = null; this.cols = "*"; this.filters = [];
      this.orders = []; this.mode = "many"; this.payload = null; this.opts = {}; this.returning = false;
    }
    select(cols = "*") { if (this.op) this.returning = true; else this.op = "select"; this.cols = cols; return this; }
    insert(rows) { this.op = "insert"; this.payload = rows; return this; }
    upsert(rows, opts = {}) { this.op = "upsert"; this.payload = rows; this.opts = opts || {}; return this; }
    update(patch) { this.op = "update"; this.payload = patch; return this; }
    delete() { this.op = "delete"; return this; }
    eq(col, val) { this.filters.push([col, val]); return this; }
    order(col, { ascending = true } = {}) { this.orders.push([col, ascending]); return this; }
    single() { this.mode = "single"; return this; }
    maybeSingle() { this.mode = "maybe"; return this; }
    match(row) { return this.filters.every(([c, v]) => row[c] === v); }

    run() {
      const rows = db[this.table];
      if (!rows) return { data: null, error: { message: `relation "${this.table}" does not exist (demo)`, code: "42P01" } };
      let out = [];
      if (this.op === "select" || !this.op) {
        out = rows.filter((r) => this.match(r));
      } else if (this.op === "insert" || this.op === "upsert") {
        const list = Array.isArray(this.payload) ? this.payload : [this.payload];
        const keys = this.op === "upsert" ? String(this.opts.onConflict || "id").split(",").map((s) => s.trim()) : null;
        list.forEach((item) => {
          const rec = clone(item) || {};
          let existing = null;
          if (keys) existing = rows.find((r) => keys.every((k) => r[k] !== undefined && r[k] === rec[k]));
          if (existing) { Object.assign(existing, rec); out.push(existing); }
          else {
            if (rec.id === undefined && this.table !== "active_session") rec.id = uuid();
            if (rec.created_at === undefined) rec.created_at = new Date().toISOString();
            rows.push(rec); out.push(rec);
          }
        });
        persist(); note(this.op, this.table, list.length);
      } else if (this.op === "update") {
        rows.forEach((r) => { if (this.match(r)) { Object.assign(r, clone(this.payload)); out.push(r); } });
        persist(); note("update", this.table, out.length);
      } else if (this.op === "delete") {
        const keep = []; rows.forEach((r) => (this.match(r) ? out.push(r) : keep.push(r)));
        db[this.table] = keep; persist(); note("delete", this.table, out.length);
      }
      if (this.orders.length) {
        out = out.slice().sort((a, b) => {
          for (const [c, asc] of this.orders) { const d = cmp(a[c], b[c]); if (d) return asc ? d : -d; }
          return 0;
        });
      }
      const isWrite = this.op && this.op !== "select";
      if (isWrite && !this.returning) return { data: null, error: null, status: 201 };
      const data = out.map((r) => project(r, this.cols));
      if (this.mode === "single") {
        if (data.length !== 1) return { data: null, error: { message: `JSON object requested, ${data.length} rows returned`, code: "PGRST116" } };
        return { data: data[0], error: null };
      }
      if (this.mode === "maybe") {
        if (data.length > 1) return { data: null, error: { message: "multiple rows returned", code: "PGRST116" } };
        return { data: data[0] || null, error: null };
      }
      return { data, error: null };
    }
    then(resolve, reject) {
      let res;
      try { res = this.run(); } catch (e) { res = { data: null, error: { message: String((e && e.message) || e) } }; }
      return Promise.resolve(res).then(resolve, reject);
    }
  }

  const listeners = new Set();
  const emit = (evt) => listeners.forEach((cb) => { try { cb(evt, session); } catch (_e) { /* rien */ } });
  const signedIn = () => { session = { user, access_token: "demo", token_type: "bearer", expires_in: 3600 }; emit("SIGNED_IN"); return { data: { user, session }, error: null }; };

  const auth = {
    getSession: async () => ({ data: { session }, error: null }),
    getUser: async () => ({ data: { user: session ? user : null }, error: null }),
    onAuthStateChange(cb) {
      listeners.add(cb);
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
    },
    signInWithOtp: async () => { signedIn(); return { data: {}, error: null }; },
    signUp: async () => signedIn(),
    signInWithPassword: async () => signedIn(),
    signOut: async () => { session = null; emit("SIGNED_OUT"); return { error: null }; },
  };

  const files = new Map();
  const storageApi = {
    from: () => ({
      upload: async (path, blob) => { files.set(path, blob); return { data: { path }, error: null }; },
      remove: async (paths) => { (paths || []).forEach((p) => files.delete(p)); return { data: [], error: null }; },
      // Aucune URL reseau en demo : les photos ne s'affichent pas, l'app gere ce cas (map vide).
      createSignedUrls: async () => ({ data: [], error: null }),
    }),
  };

  return {
    from: (table) => new Query(table),
    auth,
    storage: storageApi,
    // Outils de demo (non presents dans supabase-js).
    __demo: {
      userId,
      tables: () => clone(db),
      reset() { db = initialStateFromFixture(fixture || {}); try { storage && storage.removeItem(STATE_KEY); } catch (_e) { /* rien */ } },
    },
  };
}

export const DEMO_STATE_KEY = STATE_KEY;
