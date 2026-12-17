// A stand-in for the MongoDB Db object that RECORDS the commands a lab
// function would send, instead of sending them. Used by the "Generated query"
// preview in the Setup panel, so previewing a write step never changes data.

function dateAware(v) {
  // JSON.stringify calls Date.toJSON before the replacer sees it: convert first
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return v.map(dateAware);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dateAware(x)]));
  return v;
}

export async function recordCommands(fn) {
  const commands = [];
  const push = (c) => commands.push(dateAware(c));

  const cursor = (coll, filter, opts = {}) => {
    const c = { find: coll, filter };
    if (opts.projection) c.projection = opts.projection;
    const api = {
      sort(s) { c.sort = s; return api; },
      skip(n) { c.skip = n; return api; },
      limit(n) { c.limit = n; return api; },
      project(p) { c.projection = p; return api; },
      async toArray() { push(c); return []; },
      async next() { push(c); return null; },
      async explain(verbosity = 'queryPlanner') {
        push({ explain: c, verbosity });
        return { queryPlanner: { winningPlan: {} }, executionStats: {} };
      },
      [Symbol.asyncIterator]: async function* gen() { push(c); },
    };
    return api;
  };

  const collection = (name) => {
    const known = {
      insertOne: async (doc) => { push({ insert: name, documents: [doc] }); return { acknowledged: true, insertedId: doc?._id }; },
      insertMany: async (docs) => { push({ insert: name, documents: docs }); return { acknowledged: true, insertedCount: docs.length }; },
      findOne: async (filter = {}, opts = {}) => {
        const c = { find: name, filter };
        if (opts.projection) c.projection = opts.projection;
        if (opts.sort) c.sort = opts.sort;
        c.limit = 1;
        push(c);
        return null;
      },
      find: (filter = {}, opts) => cursor(name, filter, opts),
      updateOne: async (q, u, o = {}) => { push({ update: name, updates: [{ q, u, ...o }] }); return { acknowledged: true, matchedCount: 0, modifiedCount: 0 }; },
      updateMany: async (q, u, o = {}) => { push({ update: name, updates: [{ q, u, multi: true, ...o }] }); return { acknowledged: true, matchedCount: 0, modifiedCount: 0 }; },
      replaceOne: async (q, u, o = {}) => { push({ update: name, updates: [{ q, u, ...o }] }); return { acknowledged: true, matchedCount: 0, modifiedCount: 0 }; },
      deleteOne: async (q) => { push({ delete: name, deletes: [{ q, limit: 1 }] }); return { acknowledged: true, deletedCount: 0 }; },
      deleteMany: async (q) => { push({ delete: name, deletes: [{ q, limit: 0 }] }); return { acknowledged: true, deletedCount: 0 }; },
      countDocuments: async (filter = {}) => { push({ aggregate: name, pipeline: [{ $match: filter }, { $group: { _id: 1, n: { $sum: 1 } } }] }); return 0; },
      aggregate: (pipeline = []) => ({
        async toArray() { push({ aggregate: name, pipeline }); return []; },
        async next() { push({ aggregate: name, pipeline }); return null; },
        async explain(verbosity = 'queryPlanner') { push({ explain: { aggregate: name, pipeline }, verbosity }); return {}; },
      }),
      createIndex: async (key, opts = {}) => { push({ createIndexes: name, indexes: [{ key, ...opts }] }); return opts.name || 'index'; },
    };
    // any other driver method: record its name and arguments
    return new Proxy(known, {
      get(target, prop) {
        if (prop in target) return target[prop];
        return async (...args) => { push({ [String(prop)]: name, args }); return {}; };
      },
    });
  };

  const db = {
    collection,
    command: async (cmd) => { push(cmd); return { ok: 1 }; },
  };

  let error = null;
  try { await fn(db); } catch (e) { error = e; }
  return { commands, error };
}
