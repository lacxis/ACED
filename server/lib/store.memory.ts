import type { Store } from './store';

type Obj = Record<string, unknown>;
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const parts = (p: string) => p.split('/').filter(Boolean);

function prune(o: Obj) {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (isObj(v)) { prune(v); if (Object.keys(v).length === 0) delete o[k]; }
  }
}

export function memoryStore(seed: object = {}, nowDate: Date = new Date()): Store & { dump(): object } {
  const root: Obj = clone(seed) as Obj;
  let counter = 0;

  const read = (path: string): unknown => {
    let cur: unknown = root;
    for (const k of parts(path)) {
      if (!isObj(cur) || !(k in cur)) return null;
      cur = cur[k];
    }
    return cur === undefined ? null : clone(cur);
  };
  const write = (path: string, value: unknown) => {
    const ks = parts(path);
    let cur = root;
    for (let i = 0; i < ks.length - 1; i++) {
      if (!isObj(cur[ks[i]])) {
        if (value === null) return;
        cur[ks[i]] = {};
      }
      cur = cur[ks[i]] as Obj;
    }
    const last = ks[ks.length - 1];
    if (value === null || value === undefined) delete cur[last];
    else cur[last] = clone(value);
  };

  return {
    async get<T>(path: string) { return read(path) as T | null; },
    async update(updates) {
      for (const [p, v] of Object.entries(updates)) write(p, v);
      prune(root);
    },
    async transaction<T>(path: string, fn: (cur: T | null) => T | undefined) {
      const cur = read(path) as T | null;
      const next = fn(clone(cur));
      if (next === undefined) return { committed: false, value: cur };
      write(path, next);
      prune(root);
      return { committed: true, value: read(path) as T | null };
    },
    newId() { counter += 1; return `id${String(counter).padStart(6, '0')}`; },
    now() { return new Date(nowDate.getTime()); },
    dump() { return clone(root); },
  };
}
