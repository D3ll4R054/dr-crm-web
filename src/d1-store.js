function id(value) {
  if (typeof value !== "string" || !value || value.includes("/") || ["__proto__", "constructor", "prototype"].includes(value)) {
    throw new Error("Identificador inválido");
  }
  return value;
}

function revive(k, v) {
  if (v && typeof v === "object" && Number.isInteger(v._seconds)) {
    Object.defineProperty(v, "toMillis", {
      value: () => v._seconds * 1000 + (v._nanoseconds || 0) / 1e6,
    });
  }
  return v;
}

export const fields = {
  serverTimestamp: () => ({ opCRM: "now" }),
  arrayUnion: (...values) => ({ opCRM: "union", values }),
  increment: (value) => ({ opCRM: "inc", value }),
};

function resolve(v, old) {
  if (v?.opCRM === "now") {
    const n = Date.now();
    return { _seconds: Math.floor(n / 1000), _nanoseconds: (n % 1000) * 1e6 };
  }
  if (v?.opCRM === "inc") return Number(old || 0) + Number(v.value);
  if (v?.opCRM === "union") {
    const a = Array.isArray(old) ? old.slice() : [];
    for (const item of v.values) {
      if (!a.some((x) => JSON.stringify(x) === JSON.stringify(item))) a.push(item);
    }
    return a;
  }
  if (Array.isArray(v)) return v.map((x) => resolve(x));
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [id(k), resolve(x, old?.[k])]));
  }
  return v;
}

function snap(ref, row) {
  return {
    ref,
    id: ref.id,
    exists: !!row,
    rev: row?.rev || 0,
    data: () => (row ? JSON.parse(row.body, revive) : undefined),
  };
}

class Ref {
  constructor(d1, parent, key) {
    this.d1 = d1;
    this.id = id(key);
    this.parent = parent;
    this.path = `${parent}/${key}`;
  }
  collection(name) {
    return new Collection(this.d1, `${this.path}/${id(name)}`);
  }
  async get() {
    const row = await this.d1.prepare("SELECT body, rev FROM docs WHERE path = ?").bind(this.path).first();
    return snap(this, row);
  }
  async set(values, opts) {
    return this._write("set", values, opts);
  }
  async update(values) {
    return this._write("update", values);
  }
  async create(values) {
    return this._write("create", values);
  }
  async delete() {
    await this.d1.prepare("DELETE FROM docs WHERE path = ?").bind(this.path).run();
  }
  async _write(mode, values, opts) {
    const before = await this.get();
    if (mode === "create" && before.exists) throw new Error("Registro existente");
    if (mode === "update" && !before.exists) throw new Error("Registro inexistente");
    const data = mode === "update" || opts?.merge ? before.data() || {} : {};
    for (const [key, v] of Object.entries(values)) {
      const keys = (mode === "update" ? key.split(".") : [key]).map(id);
      let obj = data;
      for (const k of keys.slice(0, -1)) {
        if (!Object.hasOwn(obj, k)) obj[k] = {};
        obj = obj[k];
      }
      const k = keys.at(-1);
      obj[k] = resolve(v, obj[k]);
    }
    await this.d1
      .prepare("INSERT INTO docs (path, parent, body, rev) VALUES (?, ?, ?, 1) ON CONFLICT(path) DO UPDATE SET body = excluded.body, rev = docs.rev + 1")
      .bind(this.path, this.parent, JSON.stringify(data))
      .run();
  }
}

class Collection {
  constructor(d1, path, filters = [], max = Infinity, after = "") {
    Object.assign(this, { d1, path, filters, max, after });
  }
  doc(k = crypto.randomUUID().replace(/-/g, "").slice(0, 20)) {
    return new Ref(this.d1, this.path, k);
  }
  where(k, op, v) {
    return new Collection(this.d1, this.path, [...this.filters, [k, op, v]], this.max, this.after);
  }
  limit(n) {
    return new Collection(this.d1, this.path, this.filters, n, this.after);
  }
  orderBy() {
    return this;
  }
  startAfter(k) {
    return new Collection(this.d1, this.path, this.filters, this.max, k);
  }
  async get() {
    const { results } = await this.d1.prepare("SELECT path, body, rev FROM docs WHERE parent = ? ORDER BY path").bind(this.path).all();
    const docs = (results || [])
      .map((row) => snap(this.doc(row.path.split("/").at(-1)), row))
      .filter(
        (d) =>
          d.id > this.after &&
          this.filters.every(([k, op, v]) => {
            const a = k.split(".").reduce((x, y) => x?.[y], d.data());
            return op === "in" ? v.includes(a) : a === v;
          })
      )
      .slice(0, this.max);
    return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
  }
}

export function createDb(d1) {
  return {
    collection: (k) => new Collection(d1, id(k)),
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, v, o) => ref.set(v, o),
        update: (ref, v) => ref.update(v),
        create: (ref, v) => ref.create(v),
        delete: (ref) => ref.delete(),
      };
      return fn(tx);
    },
  };
}