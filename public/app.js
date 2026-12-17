// Atlas CRM — single-page app (no build step).
// Every API response carries both engines' outcomes: { sql: {...}, mongo: {...} }.
// The page renders the engine picked in the header; the inspector compares both.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n, d = 0) => (n == null || Number.isNaN(Number(n)) ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const money = (n) => (n == null ? '–' : `$${num(n, 0)}`);
const compact = (n) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : money(n));
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const when = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
const ENGINE_NAME = { sql: 'PostgreSQL', mongo: 'MongoDB' };
const TYPE = {
  call: ['CALL', 'Call'], email: ['MAIL', 'Email'], meeting: ['MEET', 'Meeting'], ticket: ['TKT', 'Ticket'],
  webVisit: ['WEB', 'Web visit'], whatsapp: ['WA', 'WhatsApp'],
};

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

const S = {
  focusStep: null,
  engine: store.get('crm.engine', 'sql') === 'mongo' ? 'mongo' : 'sql',
  status: null,
  meta: null,
  history: [],
  inspOpen: false,
  inspIndex: 0,
};
const main = $('#main');

// ================================================================ api
async function api(path, opts = {}) {
  const init = {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  };
  let res;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    // npm start restarts the server whenever a lab file is saved
    await new Promise((r) => setTimeout(r, 1200));
    res = await fetch(`/api${path}`, init);
  }
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 3600);
}

/** Button -> async action, with a busy state and error toast. */
function act(el, fn) {
  if (!el) return;
  el.addEventListener('click', async (e) => {
    e.preventDefault();
    if (el.getAttribute('aria-busy') === 'true') return;
    el.setAttribute('aria-busy', 'true');
    try { await fn(e); } catch (err) { toast(err.message); } finally { el.removeAttribute('aria-busy'); }
  });
}
function onSubmit(form, fn) {
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type="submit"]');
    btn?.setAttribute('aria-busy', 'true');
    try { await fn(Object.fromEntries(new FormData(form)), form); } catch (err) { toast(err.message); } finally { btn?.removeAttribute('aria-busy'); }
  });
}

// ================================================================ engines
const pick = (r) => r?.[S.engine];
const otherEngine = () => (S.engine === 'sql' ? 'mongo' : 'sql');

function record(label, r) {
  if (!r || (!r.sql && !r.mongo)) return;
  S.history.unshift({ label, sql: r.sql, mongo: r.mongo, at: new Date() });
  S.history = S.history.slice(0, 10);
  S.inspIndex = 0;
  renderInspector();
}

function todoBlock(t, extra = '') {
  return `<div class="todo">
    <h3>Your turn: step ${esc(t.step)}, ${esc(t.title || '')}</h3>
    <p>This screen runs your MongoDB code. Open <code>${esc(t.file)}</code> and write <code>${esc(t.fn)}</code>, then save the file: docker compose watch restarts the app.${extra}</p>
    <div class="bar"><button class="btn" data-action="setup">Open Setup</button><button class="btn" data-code="${esc(t.step)}">Before / after</button><button class="btn" data-solve-inline="${esc(t.step)}">Solve it for me</button><button class="btn" data-action="retry">Try again</button></div>
  </div>`;
}
function failBlock(side) {
  if (side.todo) return todoBlock(side.todo);
  return `<div class="err"><b>${ENGINE_NAME[S.engine]} returned an error.</b> <code>${esc(side.error)}</code></div>`;
}
/** Render the selected engine's result, or its TODO / error. */
function view(r, render) {
  const s = pick(r);
  if (!s) return '<p class="empty">No result.</p>';
  if (!s.ok) return failBlock(s);
  return render(s.result, s);
}
function sideSummary(s, eng) {
  if (!s) return '';
  if (s.todo) return `<span class="todoc">step ${esc(s.todo.step)} to do</span>`;
  if (!s.ok) return `<span class="bad">error</span>`;
  const reads = eng === 'sql'
    ? (s.statements || []).some((x) => /^\s*(SELECT|WITH)/i.test(x.sql))
    : (s.commands || []).some((x) => ['find', 'aggregate'].includes(x.name));
  const rows = !reads ? '' : eng === 'sql' ? `<span>${num(s.rows)} row${s.rows === 1 ? '' : 's'}</span>` : `<span>${num(s.docs)} doc${s.docs === 1 ? '' : 's'}</span>`;
  return `<span><b>${num(s.roundTrips)}</b> round trip${s.roundTrips === 1 ? '' : 's'}</span>${rows}`;
}
function outcomes(r, okText = 'Saved') {
  const one = (eng) => {
    const s = r[eng];
    const cls = !s ? '' : s.todo ? 'todoish' : !s.ok ? 'fail' : '';
    const text = !s ? '' : s.todo ? `Step ${esc(s.todo.step)} is still to do` : !s.ok ? esc(s.error) : `${okText} · ${num(s.roundTrips)} ${eng === 'sql' ? 'statement' : 'command'}${s.roundTrips === 1 ? '' : 's'}`;
    return `<div class="outcome ${eng} ${cls}"><b>${ENGINE_NAME[eng]}</b>${text}</div>`;
  };
  return `<div class="outcomes">${one('sql')}${one('mongo')}</div>`;
}
function writeToast(r, okText) {
  const s = pick(r);
  const o = r[otherEngine()];
  if (s?.todo) toast(`${ENGINE_NAME[S.engine]}: step ${s.todo.step} is still to do. Open Setup for the details.`);
  else if (s && !s.ok) toast(`${ENGINE_NAME[S.engine]}: ${s.error}`);
  else toast(`${okText}. ${ENGINE_NAME[S.engine]} ${s.roundTrips} round trip${s.roundTrips === 1 ? '' : 's'}${o?.ok ? `, ${ENGINE_NAME[otherEngine()]} ${o.roundTrips}` : ''}.`);
}

// ================================================================ inspector
function stmtList(s, eng) {
  if (!s) return '<p class="muted small">Not run.</p>';
  const list = s.statements || s.commands || [];
  let html = '';
  if (s.todo) html += `<p class="small" style="color:var(--todo)">Step ${esc(s.todo.step)} (${esc(s.todo.fn)}) is still to do.</p>`;
  else if (!s.ok) html += `<p class="small" style="color:var(--bad)">${esc(s.error)}</p>`;
  if (!list.length) return html || '<p class="muted small">No statements were sent.</p>';
  html += `<ol class="stmts">${list.map((x) => {
    const text = x.sql ? x.sql + (x.params?.length ? `   -- ${JSON.stringify(x.params)}` : '') : `${x.name} ${JSON.stringify(x.command)}`;
    const tail = eng === 'sql' ? (x.rows != null ? `${num(x.rows)} row${x.rows === 1 ? '' : 's'}` : '') : (x.docs != null ? `${num(x.docs)} doc${x.docs === 1 ? '' : 's'}` : '');
    return `<li class="${x.error ? 'failed' : ''}">${tail ? `<span class="ms">${tail}</span>` : ''}${esc(text.length > 1400 ? `${text.slice(0, 1400)} …` : text)}${x.error ? `<br>✗ ${esc(x.error)}` : ''}</li>`;
  }).join('')}</ol>`;
  return html;
}
function renderInspector() {
  const el = $('#inspector');
  const h = S.history[S.inspIndex];
  if (!h) {
    el.innerHTML = '<div class="insp-bar"><span class="label">Query inspector</span><span class="muted">Every screen runs on both databases. Its statements show up here.</span></div>';
    return;
  }
  const engines = [S.engine, otherEngine()];
  el.innerHTML = `<div class="insp-bar">
      <span class="label">${esc(h.label)}</span>
      ${engines.map((e) => `<span class="insp-eng ${e} ${e === S.engine ? 'sel' : ''}"><i class="dot"></i>${ENGINE_NAME[e]} ${sideSummary(h[e], e)}</span>`).join('')}
      <span class="grow"></span>
      ${S.history.length > 1 ? `<select class="inp" id="inspHist" aria-label="Earlier requests">${S.history.map((x, i) => `<option value="${i}" ${i === S.inspIndex ? 'selected' : ''}>${esc(x.label)} · ${x.at.toLocaleTimeString()}</option>`).join('')}</select>` : ''}
      <button class="btn" id="inspToggle" aria-expanded="${S.inspOpen}">${S.inspOpen ? 'Hide statements' : 'Show statements'}</button>
    </div>
    ${S.inspOpen ? `<div class="insp-body">${engines.map((e) => `<div class="insp-col ${e}"><h3>${ENGINE_NAME[e]}</h3>${stmtList(h[e], e)}</div>`).join('')}</div>` : ''}`;
  $('#inspToggle').addEventListener('click', () => { S.inspOpen = !S.inspOpen; renderInspector(); });
  $('#inspHist')?.addEventListener('change', (e) => { S.inspIndex = Number(e.target.value); renderInspector(); });
}

// ================================================================ setup panel
async function refreshStatus() {
  try { S.status = await api('/status'); } catch { return; }
  const st = S.status;
  renderSideCard();
  const steps = st.labs.flatMap((l) => l.steps);
  $('#setupCount').textContent = `${steps.filter((x) => x.done).length}/${steps.length}`;
  if (!$('#setup').hidden) renderSetup();
  // while the sample data loads, poll faster
  clearTimeout(refreshStatus.t);
  if (st.seed.running) refreshStatus.t = setTimeout(refreshStatus, 1500);
  else if (refreshStatus.wasSeeding) { toast('Sample data loaded.'); route(); }
  refreshStatus.wasSeeding = st.seed.running;
}

const STATE_BADGE = { done: ['done', 'Done'], solved: ['solved', 'Solved for you'], next: ['next', 'Next'], locked: ['locked', 'Locked'] };

function renderSetup() {
  const st = S.status;
  const el = $('#setup');
  if (!st) { el.innerHTML = '<p class="empty">Loading…</p>'; return; }
  const scroll = $('.setup-body', el)?.scrollTop || 0;
  const steps = st.labs.flatMap((l) => l.steps.map((x) => ({ ...x, lab: l })));
  const own = steps.filter((x) => x.own).length;
  const solvedN = steps.filter((x) => x.solved).length;
  const next = steps.find((x) => x.state === 'next');
  const focus = steps.find((x) => x.id === S.focusStep) || next;
  const seeded = !!st.seed.marker && st.mongo.customers > 0 && st.postgres.customers > 0;

  // ---- step 0: the databases and the sample data
  const s0Status = st.seed.running
    ? `Loading the sample data: ${num(st.seed.done)} / ${num(st.seed.total)} customers`
    : !st.mongo.ok ? `MongoDB is not reachable: ${st.mongo.error}`
      : !st.postgres.ok ? `PostgreSQL is not reachable: ${st.postgres.error}`
        : seeded ? `PostgreSQL: ${num(st.postgres.customers)} customers · MongoDB: ${num(st.mongo.customers)} customers`
          : 'No sample data yet';
  const s0Badge = st.seed.running ? '<span class="badge next">Loading</span>' : seeded ? '<span class="badge done">Done</span>' : '<span class="badge next">To do</span>';

  // ---- the current step card
  let hero;
  if (!seeded || st.seed.running) {
    const pct = st.seed.total ? Math.round((100 * st.seed.done) / st.seed.total) : 0;
    hero = `<div class="hero">
      <div class="hero-top"><div class="hero-no">0</div><div><div class="hero-kicker">Before you start</div><h3>Load the sample data</h3></div></div>
      <p>${st.seed.running ? `The same CRM data is going into PostgreSQL and MongoDB: ${num(st.seed.done)} of ${num(st.seed.total)} customers so far.` : 'Both databases need the same CRM data. With <code>docker compose watch</code> this happens on first start; you can also load it here.'}</p>
      ${st.seed.running ? `<div class="meter"><i style="width:${pct}%"></i></div>` : `<div class="hero-actions"><button class="pill primary" id="seedNow">Load the sample data</button></div>`}
      ${st.seed.error ? `<p class="err" style="margin-top:10px">${esc(st.seed.error)}</p>` : ''}
    </div>`;
  } else if (!focus) {
    hero = `<div class="hero">
      <div class="hero-top"><div class="hero-no">${steps.length}</div><div><div class="hero-kicker">All steps</div><h3>Every step is done</h3></div></div>
      <p>${own} written by you${solvedN ? `, ${solvedN} solved for you` : ''}. Switch the header to MongoDB and walk through the CRM: every screen now runs on the document model.</p>
    </div>`;
  } else {
    const f = focus;
    hero = `<div class="hero ${f.state}">
      <div class="hero-top"><div class="hero-no">${esc(f.id)}</div><div>
        <div class="hero-kicker">Step ${f.n} of ${steps.length} · Lab ${f.lab.id} · ${esc(f.lab.title)}</div>
        <h3>${esc(f.title)}</h3></div></div>
      <p>Open <code>${esc(f.lab.file)}</code> and write <code>${esc(f.fn)}</code>. ${esc(f.detail)}</p>
      <div class="hero-actions">
        ${f.solved ? '<span class="badge solved">Solved for you</span>' : f.own ? '<span class="badge done">Done: your code</span>' : `<button class="pill primary" data-solve="${esc(f.id)}">Solve it for me</button>`}
        <button class="pill" data-code="${esc(f.id)}">Before / after</button>
        <a class="pill" href="${esc(f.try)}" data-action="close-setup">Try it: ${esc(f.tryLabel)}</a>
      </div>
      <p class="hero-foot">${f.solved ? 'The app runs the reference solution for this step. Your file is unchanged; your own code takes over as soon as you write it.' : 'or write it yourself and save the file: docker compose watch restarts the app'}</p>
      ${f !== next && next ? `<button class="btn link small" id="backToNext">Back to the next step (${esc(next.id)})</button>` : ''}
    </div>`;
  }

  const total = steps.length;
  el.innerHTML = `
    <header>
      <h2 id="setupTitle">Setup</h2>
      <button class="close" data-action="close-setup" aria-label="Close setup">×</button>
    </header>
    <div class="setup-body">
      <div class="group-row"><h3 class="group big">Lab steps</h3><button class="btn link" id="resetAll" ${st.seed.running ? 'disabled' : ''}>Reset all labs</button></div>
      ${hero}
      <div class="progress" role="img" aria-label="${own + solvedN} of ${total} steps done">
        <i class="own" style="width:${(100 * own) / total}%"></i><i class="solved" style="width:${(100 * solvedN) / total}%"></i>
      </div>
      <p class="progress-label">${own + solvedN} of ${total} done${solvedN ? ` · ${solvedN} solved for you` : ''}${st.labMode === 'solution' ? ' · running the reference solutions' : ''}</p>

      <h3 class="group">Before you start</h3>
      <div class="step s0"><div class="no">0</div><div><div class="t">Load the sample data</div><div class="fn">${esc(s0Status)}</div>
        <div class="links"><button id="reseed" ${st.seed.running ? 'disabled' : ''}>${seeded ? 'Reload' : 'Load'} sample data</button></div></div>${s0Badge}</div>

      ${st.labs.map((l) => `
        <h3 class="group">Lab ${l.id} · ${esc(l.title)}</h3>
        ${l.steps.map((x) => `
          <div class="step ${x.state} ${focus && focus.id === x.id ? 'focus' : ''}" data-focus="${esc(x.id)}" tabindex="0" role="button" aria-label="Step ${esc(x.id)}: ${esc(x.title)}">
            <div class="no">${esc(x.id)}</div>
            <div>
              <div class="t">${esc(x.title)}</div>
              <div class="fn"><code>${esc(x.fn)}</code> · <button data-code="${esc(x.id)}">before / after</button></div>
            </div>
            <span class="badge ${STATE_BADGE[x.state][0]}">${STATE_BADGE[x.state][1]}</span>
          </div>`).join('')}`).join('')}

      <h3 class="group">Your workspace</h3>
      <dl class="ws">
        <dt>Attendee</dt><dd>${esc(st.workspace.attendee)}</dd>
        <dt>Database</dt><dd>${esc(st.workspace.mongoDb)}</dd>
        <dt>MongoDB</dt><dd>${esc(st.workspace.mongoHost)}</dd>
        <dt>PostgreSQL</dt><dd>${esc(st.workspace.postgres)}</dd>
        <dt>Your code</dt><dd>${esc(st.labDir)}</dd>
      </dl>
    </div>`;
  $('.setup-body', el).scrollTop = scroll;

  const load = async () => {
    if (seeded && !confirm('Reload the sample data? This drops and recreates the CRM data in both databases.')) return;
    await api('/admin/seed', { body: {} });
    refreshStatus();
  };
  act($('#seedNow'), load);
  act($('#reseed'), load);
  act($('#resetAll'), resetAllLabs);
  $('#backToNext')?.addEventListener('click', () => { S.focusStep = null; renderSetup(); });
  $$('[data-focus]', el).forEach((row) => {
    const pickStep = (e) => { if (e.target.closest('button, a')) return; S.focusStep = row.dataset.focus; renderSetup(); $('.setup-body', el).scrollTop = 0; };
    row.addEventListener('click', pickStep);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') pickStep(e); });
  });
  $$('[data-solve]', el).forEach((b) => act(b, async () => {
    await api(`/steps/${b.dataset.solve}/solve`, { body: {} });
    toast(`Step ${b.dataset.solve} solved. The app runs the reference solution; your file is unchanged.`);
    S.focusStep = null;
    await refreshStatus();
    route();
  }));
}
async function resetAllLabs() {
  const info = await api('/admin/reset');
  const m = openModal('Reset all labs', `
    <p style="margin:0 0 12px">Start the whole lab again from step 1. This resets:</p>
    <ul class="reset-list">
      <li><b>Your progress:</b> steps solved for you go back to <i>To do</i>.</li>
      <li><b>The sample data:</b> customers, interactions and leads are reloaded in PostgreSQL and MongoDB. Customers, leads and activity you created are removed.</li>
      <li><b>Leads:</b> back to release version 1, with the PostgreSQL schema at version 1.</li>
      <li><b>MongoDB:</b> the Lab 5 indexes and the validation rules are removed.</li>
    </ul>
    ${info.canResetCode
      ? `<label class="reset-code"><input type="checkbox" id="resetCode" checked><span>Also replace my code in <code>src/labs</code> with the starter files. <span class="muted">A backup of your files is kept in <code>.lab-state/backups</code>.</span></span></label>`
      : `<div class="reset-cmd"><b>Your code</b> in <code>src/labs</code> is on your computer, so the app can't change it. To start the code from scratch too, run this in the project folder (docker compose watch syncs the files and restarts the app):
          <pre class="qv">${esc(info.command.unix)}</pre>
          <span class="muted small">Windows PowerShell: <code>${esc(info.command.windows)}</code>. Steps you wrote yourself stay <i>Done</i> until you do this.</span></div>`}
    <div class="bar" style="margin-top:18px"><button class="btn primary danger-fill" id="doReset">Reset all labs</button><button class="btn" data-action="close-modal">Cancel</button></div>`, { wide: false });
  act($('#doReset', m), async () => {
    const r = await api('/admin/reset', { body: { code: !!$('#resetCode', m)?.checked } });
    closeModal();
    S.history = []; S.inspIndex = 0; S.focusStep = null;
    for (const k of Object.keys(S5)) delete S5[k];
    renderInspector();
    toast(r.code ? 'Resetting: data first, then your lab files. The app restarts when it is done.' : 'Resetting all labs: the sample data is loading.');
    await refreshStatus();
  });
}

function openSetup() {
  $('#setup').hidden = false;
  $('#scrim').hidden = false;
  renderSetup();
  refreshStatus();
  $('#setup .close')?.focus();
}
function closeSetup() {
  $('#setup').hidden = true;
  $('#scrim').hidden = true;
}

// ================================================================ modal
function openModal(title, body, { wide = true } = {}) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="${wide ? '' : 'width:min(560px,100%)'}"><header><h2>${esc(title)}</h2><button class="close" data-action="close-modal" aria-label="Close">×</button></header><div class="body">${body}</div></div>`;
  m.hidden = false;
  $('.close', m).focus();
  return $('.modal', m);
}
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }

// Before / after: header, starter vs reference code (diffed), generated query
const JS_KW = new Set(['const', 'let', 'var', 'return', 'await', 'async', 'function', 'export', 'import', 'from', 'throw', 'new', 'if', 'else', 'for', 'of', 'in', 'null', 'true', 'false', 'undefined', 'try', 'catch']);
function hlJs(line) {
  const t = line.trim();
  if (/^\/\/\s*[▶◀]\s*LAB/.test(t)) return `<span class="c-mark">${esc(line)}</span>`;
  if (/^(\/\*\*|\*\/|\*|\/\/)/.test(t)) return `<span class="c-com">${esc(line)}</span>`;
  let out = '';
  const re = /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?|([^\w'"`/]+|\/)/g;
  let m;
  let prevDot = false;
  let pos = 0;
  while ((m = re.exec(line))) {
    if (m.index > pos) out += esc(line.slice(pos, m.index)); // anything the tokenizer skipped
    pos = m.index + m[0].length;
    const [all, com, str, n, id, call, other] = m;
    if (com) out += `<span class="c-com">${esc(com)}</span>`;
    else if (str) out += `<span class="c-str">${esc(str)}</span>`;
    else if (n) out += `<span class="c-num">${esc(n)}</span>`;
    else if (id) {
      const cls = JS_KW.has(id) ? 'c-kw' : call ? 'c-fn' : prevDot ? 'c-prop' : id === 'Lab' || id === 'db' ? 'c-obj' : '';
      out += cls ? `<span class="${cls}">${esc(id)}</span>` : esc(id);
      if (call) out += esc(call);
    } else out += esc(other ?? all);
    prevDot = (other ?? '').endsWith('.');
  }
  if (pos < line.length) out += esc(line.slice(pos));
  return out;
}

/** Line diff: marks removed lines in `a` and added lines in `b`. */
function lineDiff(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const del = new Set(); const add = new Set();
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { i++; j++; } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) del.add(i++); else add.add(j++);
  }
  return { del, add };
}
function codeView(lines, marks = new Set(), kind = '') {
  return `<div class="cv"><table>${lines.map((l, i) => `<tr class="${marks.has(i) ? kind : ''}"><td class="ln">${i + 1}</td><td class="lc">${hlJs(l) || ' '}</td></tr>`).join('')}</table></div>`;
}

/** Compact pretty JSON: small objects stay on one line, like the MongoDB docs. */
function fmtJson(v, ind = '', prefix = 0) {
  const flat = (x) => (x === null || typeof x !== 'object' ? JSON.stringify(x)
    : Array.isArray(x) ? `[${x.map(flat).join(', ')}]`
      : `{${Object.entries(x).map(([k, y]) => `${JSON.stringify(k)}: ${flat(y)}`).join(', ')}}`);
  const one = flat(v);
  // keep it on one line when the whole line fits the panel (about 62 columns)
  if (v === null || typeof v !== 'object' || ind.length + prefix + one.length <= 62) return one;
  const nx = `${ind}  `;
  if (Array.isArray(v)) return `[\n${v.map((x) => nx + fmtJson(x, nx)).join(',\n')}\n${ind}]`;
  return `{\n${Object.entries(v).map(([k, x]) => `${nx}${JSON.stringify(k)}: ${fmtJson(x, nx, JSON.stringify(k).length + 2)}`).join(',\n')}\n${ind}}`;
}
function hlJson(text) {
  return esc(text).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g, (m, str, colon, lit) => {
    if (str) return colon ? `<span class="c-key">${str}</span>${colon}` : `<span class="c-str">${str}</span>`;
    if (lit) return `<span class="c-kw">${m}</span>`;
    return `<span class="c-num">${m}</span>`;
  });
}
function queryView(commands) {
  return `<pre class="qv">${commands.map((c, i) => `${commands.length > 1 ? `<span class="c-com">// command ${i + 1} of ${commands.length}</span>\n` : ''}${hlJson(fmtJson(c))}`).join('\n\n')}</pre>`;
}

// ---- SQL for the PostgreSQL section
const SQL_KW = /\b(SELECT|DISTINCT|FROM|WHERE|AND|OR|NOT|IN|IS|NULL|AS|ON|LEFT|OUTER|INNER|JOIN|ORDER|GROUP|BY|DESC|ASC|LIMIT|OFFSET|INSERT|INTO|VALUES|RETURNING|UPDATE|SET|DELETE|UNION|ALL|CREATE|TABLE|INDEX|PRIMARY|KEY|REFERENCES|NOT|BEGIN|COMMIT|ROLLBACK|EXPLAIN|ANALYZE|COSTS|OFF|TIMING|SUMMARY|COUNT|COALESCE|MAX|MIN|ANY|EXISTS|CASE|WHEN|THEN|ELSE|END|CONFLICT|DO|NOTHING|FILTER|BIGINT|BIGSERIAL|TEXT|INTEGER|INT|BOOLEAN|TIMESTAMPTZ|NUMERIC|SMALLINT|DATE)\b/g;
function dedent(text) {
  const lines = text.replace(/\t/g, '  ').split('\n');
  const rest = lines.slice(1).filter((l) => l.trim());
  const pad = rest.length ? Math.min(...rest.map((l) => l.match(/^ */)[0].length)) : 0;
  return [lines[0].trim(), ...lines.slice(1).map((l) => l.slice(Math.min(pad, l.match(/^ */)[0].length)))].join('\n').trimEnd();
}
function fmtSql(sql) {
  if (sql.includes('\n')) return dedent(sql);
  if (sql.length <= 90) return sql;
  return sql.replace(/\s+(FROM|LEFT JOIN|JOIN|WHERE|ORDER BY|GROUP BY|LIMIT|UNION ALL|VALUES|SET|RETURNING|ON CONFLICT)\b/g, '\n$1');
}
function hlSql(text) {
  return esc(text)
    .replace(/(&#39;(?:[^&]|&(?!#39;))*?&#39;)|(\$\d+)|(\b\d+(?:\.\d+)?\b)|(--.*$)/gm, (m, str, prm, n, com) => (str ? `<span class="c-str">${str}</span>` : prm ? `<span class="c-prm">${prm}</span>` : n ? `<span class="c-num">${n}</span>` : `<span class="c-com">${com}</span>`))
    .replace(/(<span[^>]*>.*?<\/span>)|([^<]+)/g, (m, span, plain) => (span || plain.replace(SQL_KW, '<span class="c-kw">$1</span>')));
}
const sqlVal = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'string' ? `'${v.length > 40 ? `${v.slice(0, 40)}…` : v}'` : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v));
function sqlView(q) {
  if (!q.statements?.length) return `<pre class="qv"><span class="c-err">${esc(q.error || 'No statements.')}</span></pre>`;
  let n = 0;
  const blocks = q.statements.map((x) => {
    if (x.display) return `<span class="c-com">-- already in src/sql/schema.sql (not run here)</span>\n${hlSql(fmtSql(x.sql))}`;
    n += 1;
    const meta = x.error ? '' : /^\s*(SELECT|WITH|EXPLAIN)/i.test(x.sql) ? ` · ${x.rows} row${x.rows === 1 ? '' : 's'}` : /^\s*(INSERT|UPDATE|DELETE)/i.test(x.sql) ? ` · ${x.rowCount ?? 0} affected` : '';
    const params = x.params?.length ? `\n<span class="c-com">-- ${esc(x.params.map((v, i) => `$${i + 1} = ${sqlVal(v)}`).join(', '))}</span>` : '';
    const err = x.error ? `\n<span class="c-err">-- ✗ ${esc(x.error)}</span>` : '';
    const plan = x.plan ? `\n<span class="c-plan">${esc(x.plan)}</span>` : '';
    return `<span class="c-com">-- ${n}${meta}</span>\n${hlSql(fmtSql(x.sql))}${params}${err}${plan}`;
  });
  return `<pre class="qv sqlv">${blocks.join('\n\n')}</pre>`;
}

const Q_BADGE = {
  same: ['done', 'Same as the reference'],
  different: ['next', 'Different from the reference'],
  todo: ['locked', 'Not written yet'],
  solved: ['solved', 'Solved for you: runs the reference'],
  error: ['err', 'Throws an error'],
};
async function showCode(step) {
  const c = await api(`/steps/${step}/code`);
  const st = S.status?.labs.flatMap((l) => l.steps).find((x) => x.id === step);
  const state = st?.state || (c.state === 'open' ? 'next' : c.state);
  const before = (c.before || '').split('\n');
  const after = (c.after || '').split('\n');
  const { del, add } = lineDiff(before, after);
  const q = c.query;
  const [bCls, bText] = Q_BADGE[q.status];
  const fnName = (st?.fn || '').split('.').pop() || 'this function';
  const mine = q.status === 'todo'
    ? `<pre class="qv"><span class="c-com">${(st?.fn || '').startsWith('scenarios.')
      ? `// Not written yet: ${esc(fnName)} still has Lab.TODO in it,\n// so the app has no query or index to send for this step.`
      : `// Not written yet: ${esc(fnName)} still throws Lab.todo('${esc(step)}'),\n// so the app sends nothing to MongoDB for this step.`}</span></pre>`
    : q.status === 'error' ? `<pre class="qv"><span class="c-err">${esc(q.mine.error)}</span></pre>` : queryView(q.mine.commands);

  const m = openModal(`Step ${c.step}`, '');
  m.classList.add('ba');
  m.innerHTML = `
    <header class="ba-head">
      <div class="ba-no">${esc(c.step)}</div>
      <div>
        <div class="ba-kicker">Lab ${c.lab.id} · ${esc(c.lab.title)} <span class="badge ${STATE_BADGE[state][0]}">${STATE_BADGE[state][1]}</span></div>
        <h2>${esc(c.title)}</h2>
        <p>${esc(c.summary)}</p>
      </div>
      <button class="close" data-action="close-modal" aria-label="Close">×</button>
    </header>
    <div class="ba-body">
      <section class="ba-sec code">
      <h2 class="ba-sec-h"><i></i>Code <span><code>${esc(c.file)}</code></span></h2>
      <div class="ba-cols">
        <div><h3>Before <span>the starter</span></h3>${codeView(before, del, 'del')}</div>
        <div><h3>After <span>reference solution</span></h3>${codeView(after, add, 'add')}</div>
      </div>
      </section>

      <section class="ba-sec mongo">
        <h2 class="ba-sec-h"><i></i>MongoDB <span>generated query · <code>${esc(q.call)}</code></span></h2>
        <div class="ba-cols">
          <div><h3>Your running app <span class="badge ${bCls}">${esc(bText)}</span></h3>${mine}</div>
          <div><h3>After <span>what the reference solution generates</span></h3>${queryView(q.ref.commands)}</div>
        </div>
      </section>

      <section class="ba-sec sql">
        <h2 class="ba-sec-h"><i></i>PostgreSQL <span>the same operation · <code>${esc(q.call)}</code></span></h2>
        <div class="ba-sqlhead">
          <div class="ba-src">${esc(c.sql.source || '')}</div>
          <div class="ba-metrics">${c.sql.statements?.some((x) => !x.display)
            ? `<span><b>${num(c.sql.roundTrips)}</b> statement${c.sql.roundTrips === 1 ? '' : 's'}</span><span><b>${num(c.sql.rows)}</b> row${c.sql.rows === 1 ? '' : 's'} returned</span>${c.sql.error ? '<span class="badge err">Fails</span>' : ''}`
            : '<span>Definition only, nothing to run</span>'}</div>
        </div>
        ${c.sql.note ? `<p class="ba-note">${esc(c.sql.note)}</p>` : ''}
        ${sqlView(c.sql)}
        ${c.sql.statements?.some((x) => !x.display) ? '<p class="ba-foot">Run for real inside a transaction that is rolled back, so the data does not change.</p>' : ''}
      </section>
    </div>`;
  $('.close', m).focus();
}

// ================================================================ json
function json(v) {
  const s = JSON.stringify(v, null, 2) ?? 'undefined';
  return esc(s).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g, (m, str, colon, bool) => {
    if (str) return colon ? `<span class="j-k">${str}</span>${colon}` : `<span class="j-s">${str}</span>`;
    if (bool) return `<span class="j-b">${m}</span>`;
    if (m === 'null') return '<span class="j-null">null</span>';
    return `<span class="j-n">${m}</span>`;
  });
}

// ================================================================ router
function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  return { parts: (path || 'dashboard').split('/').filter(Boolean), q: new URLSearchParams(qs || '') };
}
let routeSeq = 0;
async function route() {
  const { parts, q } = parseHash();
  const seq = ++routeSeq;
  const section = parts[0];
  $$('#nav a').forEach((a) => (a.dataset.nav === section ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  document.body.classList.remove('menu-open');
  closeDrawer();
  main.innerHTML = '<p class="empty">Loading…</p>';
  try {
    if (section === 'customers' && parts[1] === 'new') await pageNewCustomer(seq);
    else if (section === 'customers' && parts[1]) await pageCustomer(seq, Number(parts[1]));
    else if (section === 'customers') await pageCustomers(seq, q);
    else if (section === 'leads') await pageLeads(seq);
    else if (section === 'activity') await pageActivity(seq, q);
    else if (section === 'orders') await pageOrders(seq, q);
    else if (section === 'tickets') await pageTickets(seq, q);
    else if (section === 'database') await pageDatabase(seq, parts[1] || 'performance');
    else await pageDashboard(seq);
  } catch (e) {
    if (seq === routeSeq) main.innerHTML = `<div class="err"><b>Something went wrong.</b> ${esc(e.message)}</div>`;
  }
}
const stale = (seq) => seq !== routeSeq;
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

// ================================================================ ui kit
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14.6c2 .7 3.2 2.5 3.6 5.4"/>',
  leads: '<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20c.6-3.8 3.3-6 7-6s6.4 2.2 7 6"/><path d="M8.5 20h7"/>',
  orders: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 11.4a1.5 1.5 0 0 0 1.5 1.1h8.6a1.5 1.5 0 0 0 1.5-1.2L21 7H6"/>',
  tickets: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  database: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
  billing: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18"/>',
  megaphone: '<path d="M3 10v4h4l7 4V6l-7 4z"/><path d="M17.5 9a4 4 0 0 1 0 6"/>',
  sms: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10.5h.01M12 10.5h.01M16 10.5h.01"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  money: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9.5v5M18 9.5v5"/>',
  ticketAlert: '<path d="M4 5h16v11H9l-5 4z"/><path d="M12 8v3.5M12 14h.01"/>',
  meeting: '<circle cx="8" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><path d="M2.5 19c.6-3 2.7-4.5 5.5-4.5s4.9 1.5 5.5 4.5M10.5 19c.6-3 2.7-4.5 5.5-4.5s4.9 1.5 5.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  login: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l4-4-4-4M14 12H3"/>',
};
const icon = (name, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>';

function hue(str) { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function initials(name) { return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''); }
function avatar(name, size = 'sm', extra = '') { return `<span class="avatar ${size}" style="--h:${hue(name)}" aria-hidden="true">${esc(initials(name))}${extra}</span>`; }
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const money2 = (n) => { if (n == null) return '–'; const [i, d] = Number(n).toFixed(2).split('.'); return `$${Number(i).toLocaleString('en-US')}<small>.${d}</small>`; };

const pill = (cls, text, ico = '') => `<span class="st ${cls}">${ico}${esc(text)}</span>`;
const statusPill = (s) => (s === 'inactive' ? pill('gray', 'Inactive') : pill('green', 'Active'));
const tierPill = (t) => pill({ Gold: 'gold', Platinum: 'plat', Silver: 'silver', Bronze: 'bronze' }[t] || 'gray', t || '–', t === 'Gold' || t === 'Platinum' ? icon('star') : '');
const ORDER_ST = { paid: ['green', 'Paid'], shipped: ['blue', 'Shipped'], pending: ['amber', 'Pending'], refunded: ['red', 'Refunded'] };
const orderPill = (s) => pill(...(ORDER_ST[s] || ['gray', cap(s)]));
const TAG_CLS = { VIP: 'amber', Loyal: 'blue', 'E-commerce': 'purple', B2B: 'green', Newsletter: 'gray', 'Early adopter': 'blue', 'At risk': 'red' };
const tagPill = (t) => pill(TAG_CLS[t] || 'gray', t);
const PRIO = { low: 'gray', medium: 'blue', high: 'amber', critical: 'red' };
const TICKET_ST = { open: 'amber', pending: 'blue', closed: 'green' };

const TYPE_ICON = { call: 'phone', email: 'mail', meeting: 'meeting', ticket: 'ticketAlert', webVisit: 'globe', whatsapp: 'sms' };
function activityText(i) {
  const min = (s) => `${Math.max(1, Math.round((s || 0) / 60))} min`;
  switch (i.type) {
    case 'call': return [`${cap(i.direction || '')} call · ${min(i.durationSec)}`, `Agent ${i.agent || '–'} · outcome: ${i.outcome || '–'}`];
    case 'email': return [`Email: ${i.subject || '(no subject)'}`, `${i.campaign ? `Campaign "${i.campaign}" · ` : ''}${i.opened ? 'opened' : 'not opened'} · ${i.clicks ?? 0} clicks`];
    case 'meeting': return [`${i.agenda || 'Meeting'} meeting`, `${i.location || '–'}${i.attendees?.length ? ` with ${i.attendees.join(', ')}` : ''}`];
    case 'ticket': return [`Support ticket · ${i.priority || '–'} priority`, `${cap(i.status || '')} · SLA ${i.slaHours ?? '–'} h${i.tags?.length ? ` · ${i.tags.join(', ')}` : ''}`];
    case 'webVisit': { const n = i.pages?.length ?? 0; return ['Website visit', `${n} page${n === 1 ? '' : 's'} on ${i.device || '–'}, from ${i.referrer || '–'} · ${i.sessionSec ?? 0} s`]; }
    case 'whatsapp': return [`WhatsApp message (${i.direction || 'inbound'})`, i.message || ''];
    default: return [cap(i.type), attrsLine(i)];
  }
}

// ================================================================ dashboard
const asOf = (r) => (r?.cachedAt ? ` Totals as of ${new Date(r.cachedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, refreshed every minute on large data.` : '');

async function pageDashboard(seq) {
  const r = await api('/crm/dashboard');
  if (stale(seq)) return;
  record('Dashboard', r);
  main.innerHTML = `<div class="page-head"><div><h1>Dashboard</h1><p>Your book of business, read from ${ENGINE_NAME[S.engine]}.${asOf(r)}</p></div><a class="btn primary" href="#/customers/new">${icon('plus')}New customer</a></div>
  ${view(r, (d) => {
    const maxSeg = Math.max(...d.segments.map((x) => x.n), 1);
    const maxC = Math.max(...d.countries.map((x) => x.n), 1);
    const bars = (rows, max, link) => `<div class="hbars">${rows.map((x) => `<div class="hbar-row"><a href="${link(x._id)}">${esc(x._id)}</a><div class="track"><div class="fill" style="width:${(100 * x.n) / max}%"></div></div><span class="n">${num(x.n)}</span></div>`).join('')}</div>`;
    return `
    <div class="kpis">
      <div class="kpi"><span class="k-ico">${icon('users')}</span><div><b>${num(d.customers)}</b><span>Customers</span></div></div>
      <div class="kpi"><span class="k-ico green">${icon('money')}</span><div><b>${compact(d.revenue)}</b><span>Revenue from paid and shipped orders</span></div></div>
      <div class="kpi"><span class="k-ico amber">${icon('star')}</span><div><b>${money(d.avgSpend)}</b><span>Average annual spend</span></div></div>
      <div class="kpi"><span class="k-ico red">${icon('ticketAlert')}</span><div><b>${num(d.openTickets)}</b><span><a href="#/tickets?status=open" style="color:inherit">Open or pending tickets</a></span></div></div>
    </div>
    <div class="grid g-side">
      <section class="card"><header><h2>Recent activity</h2><a class="link-sm" href="#/activity">View all</a></header>${feedList(d.recent)}</section>
      <div class="stack">
        <section class="card"><header><h2>Customers by segment</h2></header><div class="pad">${bars(d.segments, maxSeg, (v) => `#/customers?segment=${encodeURIComponent(v)}`)}</div></section>
        <section class="card"><header><h2>Customers by country</h2><span class="sub">any address</span></header><div class="pad">${bars(d.countries, maxC, (v) => `#/customers?country=${encodeURIComponent(v)}`)}</div></section>
        <section class="card"><header><h2>Biggest spenders</h2><a class="link-sm" href="#/customers?sort=spend">View all</a></header>
          <ul class="list-rows">${d.top.map((c) => `<li style="grid-template-columns:auto 1fr auto" class="click" data-href="#/customers/${c._id}"><span class="who">${avatar(`${c.firstName} ${c.lastName}`, 'xs')}</span><span class="name"><b>${esc(c.firstName)} ${esc(c.lastName)}</b><span>${esc(c.company || '')}</span></span><span class="num">${money(c.annualSpend)}</span></li>`).join('')}</ul>
        </section>
      </div>
    </div>`;
  })}`;
  $$('[data-href]').forEach((el) => { el.style.cursor = 'pointer'; el.addEventListener('click', () => go(el.dataset.href)); });
}

function attrsLine(i) {
  const skip = new Set(['_id', 'customerId', 'type', 'ts', 'customer']);
  return Object.entries(i).filter(([k, v]) => !skip.has(k) && v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
}
function feedList(items, { showCustomer = true, limit } = {}) {
  if (!items?.length) return '<p class="empty">No activity yet.</p>';
  const list = limit ? items.slice(0, limit) : items;
  return `<ul class="feed">${list.map((i) => {
    const [title, desc] = activityText(i);
    const who = i.customer ? `${esc(i.customer.firstName)} ${esc(i.customer.lastName)}` : `Customer #${esc(i.customerId)}`;
    return `<li><span class="ico ${TYPE_ICON[i.type] ? esc(i.type) : 'other'}">${icon(TYPE_ICON[i.type] || 'activity')}</span>
      <div class="what"><b>${esc(title)}</b>${showCustomer ? ` · <a href="#/customers/${esc(i.customerId)}">${who}</a>` : ''}<div class="attrs">${esc(desc)}</div></div>
      <time>${when(i.ts)}</time></li>`;
  }).join('')}</ul>`;
}

// ================================================================ customers
async function ensureMeta() { if (!S.meta) S.meta = await api('/crm/meta'); return S.meta; }
const opt = (v, label, sel) => `<option value="${esc(v)}" ${String(sel) === String(v) ? 'selected' : ''}>${esc(label ?? v)}</option>`;

async function pageCustomers(seq, q) {
  const meta = await ensureMeta();
  const page = Number(q.get('page') || 0);
  const r = await api(`/crm/customers?${q.toString()}`);
  if (stale(seq)) return;
  record('Customer list', r);
  const f = Object.fromEntries(q.entries());
  const cities = meta.cities.filter((c) => !f.country || c.country === f.country);
  main.innerHTML = `<div class="page-head"><div><h1>Customers</h1><p>Filters run on the engine picked in the top bar. On MongoDB, the interest, city with address type, country and phone filters run the queries you write in Lab 5.</p></div><a class="btn primary" href="#/customers/new">${icon('plus')}New customer</a></div>
  <section class="card">
    <form class="filters" id="filters">
      <label class="f q">Name or email<input name="q" value="${esc(f.q || '')}" placeholder="e.g. Serkan"></label>
      <label class="f">Segment<select class="sel" name="segment">${opt('', 'Any', f.segment)}${meta.segments.map((s) => opt(s, s, f.segment)).join('')}</select></label>
      <label class="f">Interest<select class="sel" name="interest">${opt('', 'Any', f.interest)}${meta.interests.map((s) => opt(s, s, f.interest)).join('')}</select></label>
      <label class="f">Country<select class="sel" name="country">${opt('', 'Any', f.country)}${meta.countries.map((s) => opt(s, s, f.country)).join('')}</select></label>
      <label class="f">City<select class="sel" name="city">${opt('', 'Any', f.city)}${cities.map((c) => opt(c.city, c.city, f.city)).join('')}</select></label>
      <label class="f">Address type<select class="sel" name="type">${opt('', 'Any', f.type)}${['work', 'home', 'billing'].map((s) => opt(s, s, f.type)).join('')}</select></label>
      <label class="f">Spends more than<input name="minSpend" type="number" step="1000" min="0" value="${esc(f.minSpend || '')}" placeholder="0"></label>
      <label class="f">Sort by<select class="sel" name="sort">${opt('spend', 'Highest spend', f.sort)}${opt('newest', 'Newest', f.sort)}${opt('name', 'Name A–Z', f.sort)}</select></label>
      <div class="bar actions"><a class="btn" href="#/customers">Clear</a><button class="btn primary" type="submit">Apply filters</button></div>
      ${f.phone ? `<input type="hidden" name="phone" value="${esc(f.phone)}">` : ''}
    </form>
  </section>
  <div style="margin-top:22px">${view(r, (d) => {
    const caller = f.phone ? `<div class="card pad" style="margin-bottom:16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">${icon('phone', 'pi')}<span>Caller ID for <code>${esc(f.phone)}</code>:</span> ${d.total === 1 ? `<b>${esc(d.rows[0].firstName)} ${esc(d.rows[0].lastName)}</b> <a class="btn primary" href="#/customers/${d.rows[0]._id}">Open profile</a>` : `<b>${num(d.total)} matches</b>`} <a href="#/customers" class="link-sm">Clear</a></div>` : '';
    if (!d.rows.length) return `${caller}<div class="card"><p class="empty">No customers match these filters.</p></div>`;
    return `${caller}<section class="card"><div class="table-wrap">
      <table class="t" id="custTable"><thead><tr><th>Customer</th><th>Email</th><th>Segment</th><th>Loyalty</th><th>Status</th><th>Location</th><th class="num">Annual spend</th></tr></thead>
      <tbody>${d.rows.map((c) => `<tr class="click" data-id="${c._id}" tabindex="0"><td><div class="who">${avatar(`${c.firstName} ${c.lastName}`)}<div class="name"><b>${esc(c.firstName)} ${esc(c.lastName)}</b><span>${esc(c.company || '')}</span></div></div></td><td class="small">${esc(c.email)}</td><td><span class="seg-badge">${esc(c.segment || '')}</span></td><td>${c.loyaltyTier ? tierPill(c.loyaltyTier) : '–'}</td><td>${statusPill(c.status)}</td><td>${esc(c.location || '–')}</td><td class="num">${money(c.annualSpend)}</td></tr>`).join('')}</tbody></table></div>
      <div class="pager"><span>${num(page * 25 + 1)}–${num(page * 25 + d.rows.length)} of ${num(d.total)}</span><span class="bar">
        <button class="btn" id="prev" ${page === 0 ? 'disabled' : ''}>Previous</button><button class="btn" id="next" ${(page + 1) * 25 >= d.total ? 'disabled' : ''}>Next</button></span></div>
    </section>`;
  })}</div>`;

  const form = $('#filters');
  const apply = (extra = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (v) p.set(k, v);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    go(`#/customers?${p.toString()}`);
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  form.elements.country.addEventListener('change', () => { form.elements.city.value = ''; apply(); });
  ['segment', 'interest', 'city', 'type', 'sort'].forEach((n) => form.elements[n].addEventListener('change', () => apply()));
  $('#prev')?.addEventListener('click', () => apply({ page: page - 1 }));
  $('#next')?.addEventListener('click', () => apply({ page: page + 1 }));
  $$('#custTable tr[data-id]').forEach((tr) => {
    const open = () => { $$('#custTable tr').forEach((x) => x.classList.remove('sel')); tr.classList.add('sel'); quickView(Number(tr.dataset.id)); };
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}

// quick view drawer (Lab 3.2)
function closeDrawer() { $('#drawer')?.remove(); }
function drawer(html) {
  closeDrawer();
  const d = document.createElement('aside');
  d.className = 'drawer';
  d.id = 'drawer';
  d.innerHTML = html;
  document.body.appendChild(d);
  $('[data-action="close-drawer"]', d)?.addEventListener('click', closeDrawer);
  return d;
}
async function quickView(id) {
  drawer('<header><h2>Loading…</h2><button class="close" data-action="close-drawer" aria-label="Close">×</button></header>');
  const r = await api(`/crm/customers/${id}/card`);
  record('Customer quick view', r);
  const s = pick(r);
  const title = s?.ok && s.result ? `${esc(s.result.firstName)} ${esc(s.result.lastName)}` : `Customer #${id}`;
  drawer(`<header><div class="who">${s?.ok && s.result ? avatar(`${s.result.firstName} ${s.result.lastName}`) : ''}<div><h2>${title}</h2><div class="muted small">Quick view: only the fields this panel shows</div></div></div><button class="close" data-action="close-drawer" aria-label="Close">×</button></header>
    <div class="body">${view(r, (c, side) => {
      if (!c) return '<p class="empty">Customer not found.</p>';
      const a = c.addresses?.[0];
      return `<dl class="kv-list"><dt>Email</dt><dd>${esc(c.email)}</dd><dt>Segment</dt><dd>${esc(c.segment)}</dd><dt>Annual spend</dt><dd>${money(c.annualSpend)}</dd>
        <dt>First address</dt><dd>${a ? `${esc(cap(a.type))}: ${esc(a.street)}, ${esc(a.city)}, ${esc(a.country)}${(a.phones || []).map((p) => `<br><span class="muted">${esc(p.type)}</span> ${esc(p.number)}`).join('')}` : '–'}</dd></dl>
        <h3 style="font-size:15px;margin:20px 0 6px">Latest orders</h3>
        ${(c.orders || []).length ? `<ul class="list-rows" style="padding:0">${c.orders.map((o) => `<li style="grid-template-columns:auto 1fr auto;padding:10px 0"><span class="oid">#${esc(o.orderId)}</span><span class="muted">${day(o.date)}</span><span class="num">${money(o.total)}</span></li>`).join('')}</ul>` : '<p class="muted small">No orders.</p>'}
        ${S.engine === 'mongo' && side.bytes ? `<p class="muted small" style="margin-top:14px">MongoDB returned ${num(side.bytes)} bytes for this card.</p>` : ''}`;
    })}</div>
    <div class="foot"><span class="muted small">${S.engine === 'mongo' ? 'Step 3.2: projection with $slice' : '3 queries on PostgreSQL'}</span><a class="btn primary" href="#/customers/${id}">Open profile</a></div>`);
}

// ================================================================ new customer
async function pageNewCustomer(seq) {
  const meta = await ensureMeta();
  if (stale(seq)) return;
  const po = meta.preferenceOptions;
  main.innerHTML = `<div class="crumb"><a href="#/customers">Customers</a></div>
  <div class="page-head"><div><h1>New customer</h1><p>The whole form becomes one customer object. PostgreSQL splits it across 8 tables; MongoDB stores it as it is (step 1.1).</p></div><button class="btn" id="fill">Fill with sample data</button></div>
  <form id="newCust" class="stack">
    <section class="card"><header><h2>Basic information</h2></header><div class="pad"><div class="form">
      <label class="f">First name<input name="firstName" required></label>
      <label class="f">Last name<input name="lastName" required></label>
      <label class="f">Email<input name="email" type="email" required></label>
      <label class="f">Company<input name="company"></label>
      <label class="f">Occupation<input name="occupation"></label>
      <label class="f">Date of birth<input name="dob" type="date"></label>
      <label class="f">Gender<select class="sel" name="gender">${['Not specified', 'Female', 'Male'].map((s) => opt(s, s, 'Not specified')).join('')}</select></label>
      <label class="f">Customer type<select class="sel" name="customerType">${['Individual', 'Corporate'].map((s) => opt(s, s, 'Individual')).join('')}</select></label>
      <label class="f">Segment<select class="sel" name="segment">${meta.segments.map((s) => opt(s, s, 'SMB')).join('')}</select></label>
      <label class="f">Annual spend<input name="annualSpend" type="number" min="0" step="100" value="0"></label>
      <label class="f">Account manager<select class="sel" name="accountManager">${meta.accountManagers.map((s) => opt(s, s)).join('')}</select></label>
    </div>
    <h3 style="font-size:15px;margin:20px 0 10px">Tags</h3>
    <div class="chips" id="tagPick">${meta.tags.map((t) => `<button type="button" class="toggle-chip" aria-pressed="false" data-v="${esc(t)}">${esc(t)}</button>`).join('')}</div>
    </div></section>
    <div class="grid g2">
      <section class="card"><header><h2>Address</h2></header><div class="pad"><div class="form">
        <label class="f">Type<select class="sel" name="addrType">${['home', 'work', 'billing'].map((s) => opt(s, cap(s), 'home')).join('')}</select></label>
        <label class="f">Street<input name="street"></label>
        <label class="f">City<select class="sel" name="city">${meta.cities.map((c) => opt(c.city, `${c.city}, ${c.country}`, 'Istanbul')).join('')}</select></label>
        <label class="f">Mobile phone<input name="phone" placeholder="+90 5…"></label>
      </div></div></section>
      <section class="card"><header><h2>Preferences</h2></header><div class="pad"><div class="form">
        <label class="f">Language<select class="sel" name="language">${po.language.map((s) => opt(s, s, 'English')).join('')}</select></label>
        <label class="f">Contact preference<select class="sel" name="contactChannel">${po.contactChannel.map((s) => opt(s, s, 'Email')).join('')}</select></label>
        <label class="f">Favourite category<select class="sel" name="favoriteCategory">${po.favoriteCategory.map((s) => opt(s, s)).join('')}</select></label>
        <label class="f">Notifications<select class="sel" name="notification">${po.notification.map((s) => opt(s, s)).join('')}</select></label>
        <label class="f" style="flex-direction:row;align-items:center;gap:12px"><span class="switch"><input type="checkbox" name="marketingConsent" checked><i></i></span>Marketing consent</label>
        <label class="f" style="flex-direction:row;align-items:center;gap:12px"><span class="switch"><input type="checkbox" name="smsConsent"><i></i></span>SMS consent</label>
      </div></div></section>
    </div>
    <section class="card"><header><h2>Interests</h2></header><div class="pad">
      <div class="chips" id="interestPick">${meta.interests.map((i) => `<button type="button" class="toggle-chip" aria-pressed="false" data-v="${esc(i)}">${esc(i)}</button>`).join('')}</div>
    </div></section>
    <div class="bar"><button class="btn primary" type="submit">Create customer</button><a class="btn" href="#/customers">Cancel</a></div>
    <div id="newOut"></div>
  </form>`;
  const form = $('#newCust');
  $$('#interestPick button, #tagPick button').forEach((b) => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true')));
  act($('#fill'), async () => {
    const { customer: c } = await api('/crm/sample-customer');
    const a = c.addresses[0] || {};
    const el = form.elements;
    el.firstName.value = c.firstName; el.lastName.value = c.lastName; el.email.value = c.email.replace(/\.0@/, `.${Date.now() % 100000}@`);
    el.company.value = c.company; el.segment.value = c.segment; el.annualSpend.value = c.annualSpend; el.occupation.value = c.occupation || '';
    el.gender.value = c.gender; el.customerType.value = c.customerType; el.accountManager.value = c.accountManager;
    el.dob.value = String(c.dob).slice(0, 10);
    if (a.city) { el.addrType.value = a.type; el.street.value = a.street; el.city.value = a.city; el.phone.value = a.phones?.[0]?.number || ''; }
    const p = c.preferences || {};
    el.language.value = p.language; el.contactChannel.value = p.contactChannel; el.favoriteCategory.value = p.favoriteCategory; el.notification.value = p.notification;
    el.marketingConsent.checked = !!p.marketingConsent; el.smsConsent.checked = !!p.smsConsent;
    $$('#interestPick button').forEach((b) => b.setAttribute('aria-pressed', String(c.interests.includes(b.dataset.v))));
    $$('#tagPick button').forEach((b) => b.setAttribute('aria-pressed', String((c.tags || []).includes(b.dataset.v))));
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    const city = meta.cities.find((c) => c.city === v.city);
    const customer = {
      firstName: v.firstName.trim(), lastName: v.lastName.trim(), email: v.email.trim(), company: v.company.trim() || null,
      occupation: v.occupation.trim() || null, gender: v.gender, customerType: v.customerType, accountManager: v.accountManager,
      segment: v.segment, annualSpend: Number(v.annualSpend) || 0, dob: v.dob ? new Date(`${v.dob}T00:00:00Z`).toISOString() : null,
      tags: $$('#tagPick button[aria-pressed="true"]').map((b) => b.dataset.v),
      preferences: { language: v.language, contactChannel: v.contactChannel, favoriteCategory: v.favoriteCategory, notification: v.notification, marketingConsent: !!form.elements.marketingConsent.checked, smsConsent: !!form.elements.smsConsent.checked },
      addresses: [{ type: v.addrType, street: v.street.trim(), city: city.city, country: city.country, phones: v.phone.trim() ? [{ type: 'mobile', number: v.phone.replace(/\s+/g, '') }] : [] }],
      interests: $$('#interestPick button[aria-pressed="true"]').map((b) => b.dataset.v),
    };
    const btn = form.querySelector('[type="submit"]');
    btn.setAttribute('aria-busy', 'true');
    try {
      const r = await api('/crm/customers', { body: { customer } });
      record('Create customer', r);
      refreshStatus();
      const s = pick(r);
      if (s.ok) { toast(`Customer #${r.id} created.`); go(`#/customers/${r.id}`); return; }
      $('#newOut').innerHTML = `${outcomes(r, 'Saved')}${s.todo ? `<div style="margin-top:12px">${todoBlock(s.todo)}</div>` : ''}`;
    } catch (err) { toast(err.message); } finally { btn.removeAttribute('aria-busy'); }
  });
}

// ================================================================ customer profile
const ADDR_TITLE = { home: 'Home address', work: 'Work address', billing: 'Billing address' };
const YEAR_MS = 365 * 86400000;

async function pageCustomer(seq, id) {
  const meta = await ensureMeta();
  const [r, tl] = await Promise.all([api(`/crm/customers/${id}`), api(`/crm/customers/${id}/timeline`)]);
  if (stale(seq)) return;
  record('Customer timeline', tl);
  record('Customer 360', r);
  const s = pick(r);
  const crumb = '<div class="crumb"><a href="#/customers">Customers</a></div>';
  if (!s.ok) {
    const o = r[otherEngine()];
    main.innerHTML = `${crumb}<div class="page-head"><div><h1>Customer profile</h1></div></div>${failBlock(s)}
      ${o?.ok && o.result ? `<p class="muted" style="margin-top:12px">${ENGINE_NAME[otherEngine()]} has this customer: ${esc(o.result.firstName)} ${esc(o.result.lastName)}. Switch engines in the top bar to see it.</p>` : ''}`;
    return;
  }
  const c = s.result;
  if (!c) { main.innerHTML = `${crumb}<div class="card"><p class="empty">Customer #${id} was not found on ${ENGINE_NAME[S.engine]}.</p></div>`; return; }

  const full = `${c.firstName} ${c.lastName}`;
  const tlSide = pick(tl);
  const timeline = tlSide?.ok ? tlSide.result : [];
  const since = Date.now() - YEAR_MS;
  const recentOrders = (c.orders || []).filter((o) => new Date(o.date).getTime() >= since);
  const spent = recentOrders.reduce((t, o) => t + Number(o.total || 0), 0);
  const prefs = c.preferences || {};
  const po = meta.preferenceOptions;
  const prefSel = (key, label, ico, options) => `<div class="pref">${icon(ico, 'pi')}<label for="pref-${key}">${label}</label><select class="sel" id="pref-${key}" data-pref="${key}">${options.map((o) => opt(o, o, prefs[key])).join('')}</select></div>`;
  const prefSw = (key, label, ico) => `<div class="pref">${icon(ico, 'pi')}<label for="pref-${key}">${label}</label><span class="switch"><input type="checkbox" id="pref-${key}" data-pref="${key}" ${prefs[key] ? 'checked' : ''}><i></i></span></div>`;

  const addresses = (c.addresses || []).map((a, i) => `
    <div class="addr">
      <span class="a-ico ${esc(a.type)}">${icon(a.type === 'work' ? 'work' : a.type === 'billing' ? 'billing' : 'home')}</span>
      <h3>${esc(ADDR_TITLE[a.type] || cap(a.type))}${i === 0 ? pill('blue', 'Default') : ''}</h3>
      <details class="kebab"><summary aria-label="Address actions">${DOTS}</summary><div class="menu"><button data-addphone="${i}">Add a phone number</button></div></details>
      <div class="a-body">
        <div>${esc(a.street || '')}<br>${esc(a.city)}<br>${esc(a.country)}</div>
        <div class="a-phones">${(a.phones || []).length ? a.phones.map((p) => `<span>${esc(cap(p.type))}</span>${esc(p.number)}`).join('<br>') : '<span>Phone</span>–'}</div>
      </div>
      <form class="inline-form" data-phone-city="${esc(a.city)}" data-i="${i}" hidden>
        <select class="inp sel" name="type" aria-label="Phone type" style="flex:0 0 130px">${['mobile', 'landline', 'work'].map((t) => opt(t, cap(t), 'mobile')).join('')}</select>
        <input class="inp" name="number" placeholder="Phone number in ${esc(a.city)}" required aria-label="Phone number in ${esc(a.city)}">
        <button class="btn primary" type="submit">Add</button>
      </form>
    </div>`).join('');

  main.innerHTML = `${crumb}
  <div class="page-head"><h1>Customer profile</h1>
    <div class="bar">
      <button class="btn" id="edit">${icon('edit')}Edit</button>
      <div class="menu-wrap"><button class="btn" id="moreBtn" aria-haspopup="menu" aria-expanded="false">More actions ${icon('chevron')}</button>
        <div class="menu" id="moreMenu" role="menu" hidden>
          <button role="menuitem" id="mLog">Log an activity</button>
          <button role="menuitem" id="mAddr">Add an address</button>
          <button role="menuitem" class="danger" id="mDel">Delete customer</button>
        </div></div>
    </div>
  </div>

  <section class="card profile">
    ${avatar(full, `xl ${c.status === 'inactive' ? 'off' : ''}`, '<i class="dot"></i>')}
    <div class="p-name">
      <h2>${esc(full)}</h2>
      ${statusPill(c.status)}
      <div class="p-lines">
        <div><span class="lbl">Customer ID</span><b>${c._id}</b><button class="copy" id="copyId" aria-label="Copy the customer ID">${icon('copy')}</button></div>
        <div>${icon('mail')}<a href="mailto:${esc(c.email)}">${esc(c.email)}</a></div>
        ${c.addresses?.[0]?.phones?.[0] ? `<div>${icon('phone')}<span>${esc(c.addresses[0].phones[0].number)}</span></div>` : ''}
      </div>
    </div>
    <span class="vr"></span>
    <dl class="p-kv">
      <dt>Loyalty tier</dt><dd>${tierPill(c.loyaltyTier)}</dd>
      <dt>Customer type</dt><dd>${esc(c.customerType || '–')}</dd>
      <dt>Customer since</dt><dd>${day(c.createdAt)}</dd>
      <dt>Last interaction</dt><dd>${timeline[0] ? day(timeline[0].ts) : '–'}</dd>
    </dl>
    <div class="p-kpis">
      <div><span>Total orders</span><b>${num(recentOrders.length)}</b><em>Last 12 months</em></div>
      <div><span>Total spend</span><b>${money2(spent)}</b><em>Last 12 months</em></div>
      <div><span>Average order</span><b>${recentOrders.length ? money2(spent / recentOrders.length) : '–'}</b><em>Last 12 months</em></div>
      <div><span>Loyalty points</span><b>${num(c.loyaltyPoints)}</b><em>Points</em></div>
    </div>
  </section>

  <div class="grid g3" style="margin-top:22px;align-items:start">
    <section class="card"><header><h2>Basic information</h2></header><div class="pad">
      <dl class="kv-list">
        <dt>Full name</dt><dd>${esc(full)}</dd>
        <dt>Date of birth</dt><dd>${day(c.dob)}</dd>
        <dt>Gender</dt><dd>${esc(c.gender || '–')}</dd>
        <dt>Occupation</dt><dd>${esc(c.occupation || '–')}</dd>
        <dt>Company</dt><dd>${esc(c.company || '–')}</dd>
        <dt>Segment</dt><dd><span class="seg-badge">${esc(c.segment || '–')}</span></dd>
        <dt>Status</dt><dd>${statusPill(c.status)}</dd>
        <dt>Account manager</dt><dd><span class="who" style="gap:8px">${avatar(c.accountManager || '?', 'xs')}${esc(c.accountManager || '–')}</span></dd>
        <dt>Tags</dt><dd><div class="chips">${(c.tags || []).map(tagPill).join('') || '–'}</div></dd>
        <dt>Interests</dt><dd><div class="chips">${(c.interests || []).map((i) => `<span class="chip">${esc(i)}<button data-rm="${esc(i)}" aria-label="Remove ${esc(i)}">×</button></span>`).join('') || '<span class="muted">None yet</span>'}</div>
          <form class="inline-form" id="addInterest" style="margin-top:8px"><select class="inp sel" name="interest" aria-label="Add an interest">${meta.interests.filter((i) => !(c.interests || []).includes(i)).map((i) => opt(i, i)).join('')}</select><button class="btn" type="submit">Add</button></form></dd>
      </dl>
    </div></section>

    <section class="card"><header><h2>Addresses</h2><button class="pill-link" id="addAddrBtn">Add address</button></header><div class="pad">
      ${addresses || '<p class="empty">No addresses.</p>'}
    </div></section>

    <section class="card"><header><h2>Preferences</h2></header><div class="pad" style="padding-top:0">
      ${prefSel('language', 'Language', 'globe', po.language)}
      ${prefSel('contactChannel', 'Contact preference', 'mail', po.contactChannel)}
      ${prefSw('marketingConsent', 'Marketing consent', 'megaphone')}
      ${prefSw('smsConsent', 'SMS consent', 'sms')}
      ${prefSel('favoriteCategory', 'Favourite category', 'heart', po.favoriteCategory)}
      ${prefSel('notification', 'Notifications', 'bell', po.notification)}
    </div></section>
  </div>

  <div class="grid g-side" style="margin-top:22px">
    <section class="card"><header><h2>Recent activities</h2><span class="bar"><button class="pill-link" id="logBtn">Log activity</button>${timeline.length > 6 ? '<button class="link-sm" id="allAct">View all</button>' : ''}</span></header>
      <div id="actList">${tlSide?.ok ? feedList(timeline, { showCustomer: false, limit: 6 }) : `<div class="pad">${failBlock(tlSide)}</div>`}</div>
      ${S.engine === 'sql' && tlSide?.ok && tlSide.cells ? `<p class="muted small" style="padding:0 22px 16px;margin:0">${Math.round((100 * tlSide.nullCells) / tlSide.cells)}% of the cells PostgreSQL returned for this timeline are NULL padding from the 8-table UNION.</p>` : ''}
    </section>
    <section class="card"><header><h2>Recent orders</h2>${(c.orders || []).length > 5 ? '<button class="link-sm" id="allOrd">View all</button>' : ''}</header>
      <ul class="list-rows" id="ordList">${ordersRows(c.orders, 5)}</ul>
    </section>
  </div>`;

  const reload = () => pageCustomer(seq, id);
  $('#copyId').addEventListener('click', () => { navigator.clipboard?.writeText(String(c._id)).then(() => toast('Customer ID copied.')).catch(() => toast(String(c._id))); });
  menuToggle($('#moreBtn'), $('#moreMenu'));
  act($('#edit'), () => editProfile(c, reload));
  act($('#mDel'), async () => {
    if (!confirm(`Delete ${full} and all of their activity from both databases? This cannot be undone.`)) return;
    const d = await api(`/crm/customers/${id}`, { method: 'DELETE' });
    record('Delete customer', d);
    writeToast(d, 'Customer deleted');
    go('#/customers');
  });
  const addAddr = () => addAddressModal(id, meta, reload);
  act($('#mAddr'), addAddr);
  act($('#addAddrBtn'), addAddr);
  const logAct = () => logActivityModal(id, meta, reload);
  act($('#mLog'), logAct);
  act($('#logBtn'), logAct);
  $('#allAct')?.addEventListener('click', (e) => { $('#actList').innerHTML = feedList(timeline, { showCustomer: false }); e.target.remove(); });
  $('#allOrd')?.addEventListener('click', (e) => { $('#ordList').innerHTML = ordersRows(c.orders); e.target.remove(); });
  $$('[data-addphone]').forEach((b) => b.addEventListener('click', () => {
    const f = $(`form[data-i="${b.dataset.addphone}"]`);
    f.hidden = false; b.closest('details').open = false; f.elements.number.focus();
  }));
  $$('form[data-phone-city]').forEach((f) => onSubmit(f, async (v) => {
    const d = await api(`/crm/customers/${id}/phones`, { body: { city: f.dataset.phoneCity, type: v.type, number: v.number.replace(/\s+/g, '') } });
    record('Add phone', d); writeToast(d, 'Phone added'); reload();
  }));
  $$('[data-rm]').forEach((b) => act(b, async () => {
    const d = await api(`/crm/customers/${id}/interests/${encodeURIComponent(b.dataset.rm)}`, { method: 'DELETE' });
    record('Remove interest', d); writeToast(d, 'Interest removed'); reload();
  }));
  onSubmit($('#addInterest'), async (v) => {
    const d = await api(`/crm/customers/${id}/interests`, { body: { interest: v.interest } });
    record('Add interest', d); writeToast(d, 'Interest added'); reload();
  });
  // preferences save as you change them: $set on a nested path (step 1.3)
  $$('[data-pref]').forEach((el) => el.addEventListener('change', async () => {
    const key = `preferences.${el.dataset.pref}`;
    const value = el.type === 'checkbox' ? el.checked : el.value;
    try {
      const d = await api(`/crm/customers/${id}`, { method: 'PATCH', body: { [key]: value } });
      record('Update preference', d);
      const side = pick(d);
      if (!side.ok) { if (el.type === 'checkbox') el.checked = !value; else el.value = prefs[el.dataset.pref]; }
      else prefs[el.dataset.pref] = value;
      writeToast(d, 'Preference saved');
    } catch (err) { toast(err.message); }
  }));
}

function ordersRows(orders, limit) {
  const list = (orders || []).slice(0, limit || undefined);
  if (!list.length) return '<li style="display:block" class="empty">No orders yet.</li>';
  return list.map((o) => `<li title="${esc((o.items || []).map((i) => `${i.qty}× ${i.name}`).join(', '))}"><span class="oid">#${esc(o.orderId)}</span><span>${day(o.date)}</span>${orderPill(o.status)}<span class="num">${money2(o.total)}</span></li>`).join('');
}

function menuToggle(btn, menu) {
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    $$('.menu').forEach((m) => { if (m !== menu && !m.closest('details')) m.hidden = true; });
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  menu.addEventListener('click', () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); });
}

function addAddressModal(id, meta, reload) {
  const m = openModal('Add an address', `
    <form class="form" id="addrForm">
      <label class="f">Type<select class="sel" name="type">${['home', 'work', 'billing'].map((t) => opt(t, cap(t), 'work')).join('')}</select></label>
      <label class="f">City<select class="sel" name="city">${meta.cities.map((x) => opt(x.city, `${x.city}, ${x.country}`, 'London')).join('')}</select></label>
      <label class="f wide">Street<input name="street" placeholder="16 Hatfields"></label>
      <label class="f wide">Mobile phone<input name="phone" placeholder="optional"></label>
      <p class="wide muted small" style="margin:0">MongoDB appends it to the addresses array with <code>$push</code> (step 1.4). PostgreSQL looks up the next position, then inserts the address and its phone.</p>
      <div class="wide bar"><button class="btn primary" type="submit">Save address</button><button class="btn" type="button" data-action="close-modal">Cancel</button></div>
    </form>`, { wide: false });
  onSubmit($('#addrForm', m), async (v) => {
    const city = meta.cities.find((x) => x.city === v.city);
    const d = await api(`/crm/customers/${id}/addresses`, { body: { type: v.type, street: v.street, city: city.city, country: city.country, phone: v.phone.replace(/\s+/g, '') } });
    record('Add address', d); writeToast(d, 'Address added'); closeModal(); reload();
  });
}

const LOG_FIELDS = {
  call: [['direction', 'Direction', 'select', ['outbound', 'inbound']], ['durationSec', 'Duration (seconds)', 'number', 300], ['outcome', 'Outcome', 'select', ['resolved', 'callback', 'sale', 'voicemail', 'no-answer']]],
  email: [['subject', 'Subject', 'text', 'Your renewal offer'], ['campaign', 'Campaign', 'text', 'Renewal Q4']],
  meeting: [['location', 'Location', 'select', ['Zoom', 'Teams', 'Customer office', 'Our office']], ['agenda', 'Agenda', 'text', 'Demo'], ['attendees', 'Attendees (comma separated)', 'text', 'CTO, Head of Sales']],
  ticket: [['priority', 'Priority', 'select', ['low', 'medium', 'high', 'critical']], ['status', 'Status', 'select', ['open', 'pending', 'closed']], ['tags', 'Tags (comma separated)', 'text', 'billing']],
  webVisit: [['device', 'Device', 'select', ['desktop', 'mobile', 'tablet']], ['pages', 'Pages (comma separated)', 'text', '/pricing, /features'], ['sessionSec', 'Session (seconds)', 'number', 120]],
  whatsapp: [['direction', 'Direction', 'select', ['inbound', 'outbound']], ['message', 'Message', 'text', 'Can I upgrade to Enterprise mid-year?']],
};
function logActivityModal(id, meta, reload) {
  const m = openModal('Log an activity', `
    <form id="logForm">
      <div class="form"><label class="f">Type<select class="sel" name="type" id="logType">${meta.interactionTypes.map((t) => opt(t, TYPE[t]?.[1] || t, 'call')).join('')}</select></label></div>
      <div class="form" id="logFields" style="margin-top:14px"></div>
      <div class="bar" style="margin-top:16px"><button class="btn primary" type="submit">Log it</button><button class="btn" type="button" data-action="close-modal">Cancel</button></div>
      <div id="logOut"></div>
    </form>`, { wide: false });
  const draw = () => {
    const t = $('#logType', m).value;
    $('#logFields', m).innerHTML = (LOG_FIELDS[t] || []).map(([n, l, kind, v]) => (kind === 'select'
      ? `<label class="f">${l}<select class="sel" name="${n}">${v.map((x) => opt(x, x)).join('')}</select></label>`
      : `<label class="f ${n === 'message' ? 'wide' : ''}">${l}<input name="${n}" type="${kind}" value="${esc(v)}"></label>`)).join('')
      + (t === 'whatsapp' ? '<p class="wide muted small" style="margin:0">A brand-new interaction type. PostgreSQL has no table for it yet (step 4.2).</p>' : '');
  };
  $('#logType', m).addEventListener('change', draw);
  draw();
  onSubmit($('#logForm', m), async (v) => {
    const d = await api(`/crm/customers/${id}/interactions`, { body: v });
    record(`Log ${TYPE[v.type]?.[1] || v.type}`, d);
    writeToast(d, 'Activity logged');
    if (pick(d).ok) { closeModal(); reload(); } else $('#logOut', m).innerHTML = outcomes(d, 'Logged');
  });
}

function editProfile(c, reload) {
  const meta = S.meta;
  const m = openModal('Edit profile', `
    <form class="form" id="editForm">
      <label class="f">First name<input name="firstName" value="${esc(c.firstName)}" required></label>
      <label class="f">Last name<input name="lastName" value="${esc(c.lastName)}" required></label>
      <label class="f wide">Email<input name="email" type="email" value="${esc(c.email)}" required></label>
      <label class="f">Company<input name="company" value="${esc(c.company || '')}"></label>
      <label class="f">Occupation<input name="occupation" value="${esc(c.occupation || '')}"></label>
      <label class="f">Segment<select class="sel" name="segment">${meta.segments.map((s) => opt(s, s, c.segment)).join('')}</select></label>
      <label class="f">Customer type<select class="sel" name="customerType">${['Individual', 'Corporate'].map((s) => opt(s, s, c.customerType)).join('')}</select></label>
      <label class="f">Status<select class="sel" name="status">${['active', 'inactive'].map((s) => opt(s, cap(s), c.status)).join('')}</select></label>
      <label class="f">Account manager<select class="sel" name="accountManager">${meta.accountManagers.map((s) => opt(s, s, c.accountManager)).join('')}</select></label>
      <label class="f">Annual spend<input name="annualSpend" type="number" min="0" step="100" value="${esc(c.annualSpend)}"></label>
      <p class="wide muted small" style="margin:0">Only the fields you change are sent: <code>$set</code> on MongoDB (step 1.3), one UPDATE per table on PostgreSQL. Changing the spend also updates the loyalty tier.</p>
      <div class="wide bar"><button class="btn primary" type="submit">Save changes</button><button class="btn" type="button" data-action="close-modal">Cancel</button></div>
    </form>`, { wide: false });
  onSubmit($('#editForm', m), async (v) => {
    const changes = {};
    for (const [k, val] of Object.entries(v)) {
      const before = k === 'annualSpend' ? Number(c[k]) : c[k] ?? '';
      const after = k === 'annualSpend' ? Number(val) : val;
      if (before !== after) changes[k] = after;
    }
    if (!Object.keys(changes).length) { closeModal(); return; }
    const d = await api(`/crm/customers/${c._id}`, { method: 'PATCH', body: changes });
    record('Edit profile', d);
    writeToast(d, 'Profile saved');
    closeModal();
    reload();
  });
}

// ================================================================ leads (Lab 2)
async function pageLeads(seq) {
  const r = await api('/crm/leads');
  if (stale(seq)) return;
  record('Lead list', r);
  const rel = r.release;
  const v = rel.appVersion;
  const behind = rel.sqlSchemaVersion < v;
  const shapes = rel.shapes?.ok ? rel.shapes.result.map((x) => `v${x._id}: ${num(x.count)}`).join(' · ') : null;
  const VERS = [[1, 'name, company'], [2, '+ title, contact date'], [3, '+ phone numbers']];
  main.innerHTML = `<div class="page-head"><div><h1>Leads</h1><p>The sales team keeps asking for more on a lead. Release each version, see what PostgreSQL needs before the code can run, and notice that your MongoDB code never changes.</p></div></div>
  <section class="card"><header><h2>Release</h2><span class="sub">Lab 2: faster iteration</span></header>
    <div class="release">
      <div class="versions">${VERS.map(([n, t]) => `<div class="ver ${n === v ? 'current' : ''}"><b>Version ${n}${n === 3 && v === 3 && rel.sqlHotfix ? '.1' : ''}</b><span>${t}</span></div>`).join('')}</div>
      <dl class="rel-state">
        <dt>Application</dt><dd>version ${v}${rel.sqlHotfix ? '.1 (hotfix)' : ''}</dd>
        <dt>PostgreSQL schema</dt><dd class="${behind ? 'behind' : ''}">version ${rel.sqlSchemaVersion}${behind ? ': behind the code, run the migration' : ''}</dd>
        <dt>MongoDB leads</dt><dd>${shapes ? esc(shapes) : rel.shapes?.todo ? `<button class="btn link" data-code="2.3">step 2.3 to do</button>` : 'one collection, any shape'}</dd>
      </dl>
      <div class="bar">
        ${v < 3 ? `<button class="btn primary" id="deploy">Release version ${v + 1}</button>` : ''}
        ${rel.sqlSchemaVersion < 3 ? `<button class="btn" id="migrate">Run PostgreSQL migration to v${rel.sqlSchemaVersion + 1}</button>` : ''}
        ${v === 3 && !rel.sqlHotfix ? '<button class="btn" id="hotfix">Release hotfix 3.1</button>' : ''}
        <button class="btn" id="diff">Code changes</button>
        <button class="btn" id="reset">Start over</button>
      </div>
    </div>
  </section>
  <div class="grid g-side" style="margin-top:18px">
    <section class="card"><header><h2>Latest leads</h2><span class="sub">${ENGINE_NAME[S.engine]}</span></header>
      ${view(r, (d) => `<div class="scroll"><table class="t" id="leadTable"><thead><tr><th>#</th><th>Name</th><th>Company</th><th>Title</th><th>Contact date</th><th>Phones</th></tr></thead><tbody>
        ${d.rows.map((l) => `<tr class="click" data-id="${l._id}" tabindex="0"><td class="small muted">${l._id}</td><td>${esc(l.name)}</td><td>${esc(l.company || '')}</td><td>${l.title == null ? '<span class="muted">–</span>' : esc(l.title)}</td><td>${l.contactDate ? day(l.contactDate) : '<span class="muted">–</span>'}</td><td class="small">${(l.phones || []).map((p) => esc(p.number)).join('<br>') || '<span class="muted">–</span>'}</td></tr>`).join('')}
      </tbody></table></div><div class="pager"><span>${num(d.total)} leads, newest first</span><form class="inline-form" id="openLead"><input class="inp" name="id" type="number" value="1" aria-label="Lead number" style="width:100px"><button class="btn" type="submit">Open lead</button></form></div>`)}
    </section>
    <section class="card"><header><h2>New lead</h2><span class="sub">fields of version ${v}</span></header>
      <form class="pad" id="leadForm">
        <div class="form">
          <label class="f">Name<input name="name" required></label>
          <label class="f">Company<input name="company"></label>
          ${v >= 2 ? '<label class="f">Title<input name="title"></label><label class="f">Contact date<input name="contactDate" type="date"></label>' : ''}
          ${v >= 3 ? '<label class="f">Phone type<select name="ptype"><option>work</option><option>mobile</option><option>home</option></select></label><label class="f">Phone number<input name="pnumber" placeholder="optional"></label>' : ''}
        </div>
        <div class="bar" style="margin-top:14px"><button class="btn primary" type="submit">Save lead</button><button class="btn" type="button" id="fillLead">Fill with sample data</button></div>
        <div id="leadOut"></div>
      </form>
    </section>
  </div>`;
  const reload = () => pageLeads(seq);
  act($('#deploy'), async () => { await api('/release/deploy', { body: { version: v + 1 } }); toast(`Version ${v + 1} released.`); reload(); });
  act($('#migrate'), async () => { const d = await api('/release/migrate', { body: {} }); record('PostgreSQL migration', { sql: d.sql }); toast(d.sql.ok ? `PostgreSQL schema migrated to v${d.release.sqlSchemaVersion}.` : d.sql.error); reload(); });
  act($('#hotfix'), async () => { await api('/release/hotfix', { body: {} }); toast('Hotfix 3.1 released: LEFT OUTER JOIN.'); reload(); });
  act($('#reset'), async () => { if (!confirm('Back to version 1 with 5,000 leads?')) return; await api('/release/reset', { body: {} }); toast('Back to version 1.'); reload(); });
  act($('#diff'), showDiff);
  act($('#fillLead'), async () => {
    const { lead } = await api('/crm/sample-lead');
    const f = $('#leadForm').elements;
    f.name.value = lead.name; f.company.value = lead.company || '';
    if (f.contactDate) { f.title.value = lead.title || ''; f.contactDate.value = String(lead.contactDate || '').slice(0, 10); }
    if (f.pnumber) { f.ptype.value = lead.phones?.[0]?.type || 'work'; f.pnumber.value = lead.phones?.[0]?.number || ''; }
  });
  onSubmit($('#leadForm'), async (f) => {
    const lead = { name: f.name, company: f.company, title: f.title, contactDate: f.contactDate || undefined, phones: f.pnumber ? [{ type: f.ptype, number: f.pnumber }] : [] };
    const d = await api('/crm/leads', { body: { lead } });
    record(`Save lead (v${v})`, d);
    $('#leadOut').innerHTML = `${outcomes(d, `Saved lead #${d.lead._id}`)}<p class="muted small" style="margin:8px 0 0">PostgreSQL ran <code>src/sql/leads/${esc(d.sqlDalFile)}</code>.</p>`;
    if (pick(d).ok) setTimeout(reload, 1400);
  });
  onSubmit($('#openLead'), async (f) => openLead(Number(f.id)));
  $$('#leadTable tr[data-id]').forEach((tr) => tr.addEventListener('click', () => openLead(Number(tr.dataset.id))));
}

async function openLead(id) {
  const r = await api(`/crm/leads/${id}`);
  record(`Open lead #${id}`, r);
  const s = pick(r);
  const body = !s.ok ? failBlock(s) : !s.result ? `<p class="empty">Lead #${id} was not found on ${ENGINE_NAME[S.engine]}.</p>` : `<dl class="kv">${Object.entries(s.result).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v === null ? '<span class="muted">NULL</span>' : Array.isArray(v) ? (v.map((p) => esc(p.number ? `${p.type}: ${p.number}` : JSON.stringify(p))).join('<br>') || '<span class="muted">[ ]</span>') : esc(k === 'contactDate' ? day(v) : v)}</dd>`).join('')}</dl>`;
  const found = (x) => (!x ? '' : x.todo ? 'step to do' : !x.ok ? 'error' : x.result ? 'found' : 'not found');
  drawer(`<header><div><h2>Lead #${id}</h2><div class="muted small">${ENGINE_NAME[S.engine]}${S.engine === 'sql' ? `, running ${esc(r.sqlDalFile)}` : ''}</div></div><button class="close" data-action="close-drawer" aria-label="Close">×</button></header>
    <div class="body">${body}</div>
    <div class="foot"><span class="small">PostgreSQL: <b>${found(r.sql)}</b> · MongoDB: <b>${found(r.mongo)}</b></span></div>`);
}

async function showDiff() {
  const d = await api('/release/diff');
  openModal('Code changes since version 1', `
    <div class="code-cols">
      <div><h3 style="color:var(--sql)">PostgreSQL: src/sql/leads/${esc(d.to)} vs v1.js, +${d.added} / −${d.removed} lines</h3>
        <div class="diff">${d.rows.map(([k, t]) => `<div class="${k === '+' ? 'add' : k === '-' ? 'del' : ''}">${esc(k)} ${esc(t)}</div>`).join('')}</div></div>
      <div><h3 style="color:var(--doc)">MongoDB: ${esc(d.mongo.file)}, 0 lines changed</h3><pre class="code">${esc(d.mongo.text)}</pre></div>
    </div>`);
}

// ================================================================ activity
async function pageActivity(seq, q) {
  const type = q.get('type') || '';
  const long = q.get('long') === '1';
  const minSec = Number(q.get('minSec') || 3000);
  const r = await api(`/crm/activity?${long ? `long=1&minSec=${minSec}` : `type=${encodeURIComponent(type)}`}`);
  if (stale(seq)) return;
  record(long ? 'Long calls' : `Activity${type ? `: ${TYPE[type]?.[1] || type}` : ''}`, r);
  const types = ['', 'call', 'email', 'meeting', 'ticket', 'webVisit', 'whatsapp'];
  main.innerHTML = `<div class="page-head"><div><h1>Activity</h1><p>The latest interactions across all customers. Every type has its own attributes; on MongoDB they share one collection.</p></div></div>
  <section class="card"><div class="pad bar">
    ${types.map((t) => `<a class="toggle-chip" aria-pressed="${!long && t === type}" href="#/activity${t ? `?type=${t}` : ''}">${t ? esc(TYPE[t][1]) : 'All types'}</a>`).join('')}
    <span style="flex:1"></span>
    <form class="inline-form" id="longForm" style="margin:0"><label class="small muted" for="minSec" style="align-self:center">Calls of at least</label><input class="inp" id="minSec" name="minSec" type="number" step="100" value="${minSec}" style="width:100px"><span class="small muted" style="align-self:center">seconds</span><button class="btn ${long ? 'primary' : ''}" type="submit">Find long calls</button></form>
  </div></section>
  <section class="card" style="margin-top:18px"><header><h2>${long ? `Calls of ${num(minSec)} seconds or more, longest first` : 'Latest 50'}</h2><span class="sub">${ENGINE_NAME[S.engine]}</span></header>
    ${view(r, (items) => feedList(items))}
  </section>`;
  onSubmit($('#longForm'), async (f) => go(`#/activity?long=1&minSec=${Number(f.minSec) || 3000}`));
}

// ================================================================ orders
async function pageOrders(seq, q) {
  const status = q.get('status') || '';
  const r = await api(`/crm/orders${status ? `?status=${encodeURIComponent(status)}` : ''}`);
  if (stale(seq)) return;
  record(`Orders${status ? `: ${status}` : ''}`, r);
  const by = pick(r)?.ok ? pick(r).result.byStatus : [];
  const all = by.reduce((t, x) => t + x.n, 0);
  main.innerHTML = `<div class="page-head"><div><h1>Orders</h1><p>The latest orders across all customers. MongoDB keeps them inside each customer document and reads customers by their newest order; PostgreSQL joins the orders table to customers.${asOf(r)}</p></div></div>
  <section class="card"><div class="pad bar" style="padding-top:18px">
    <a class="toggle-chip" aria-pressed="${!status}" href="#/orders">All <b>${num(all)}</b></a>
    ${['paid', 'shipped', 'pending', 'refunded'].map((st) => `<a class="toggle-chip" aria-pressed="${status === st}" href="#/orders?status=${st}">${ORDER_ST[st][1]} <b>${num(by.find((x) => x._id === st)?.n)}</b></a>`).join('')}
  </div></section>
  <section class="card" style="margin-top:22px"><header><h2>${status ? `${ORDER_ST[status]?.[1] || status} orders` : 'Latest orders'}</h2><span class="sub">${ENGINE_NAME[S.engine]} · latest 50</span></header>
    ${view(r, (d) => (d.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Items</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>
      ${d.rows.map((o) => `<tr class="click" data-href="#/customers/${o.customerId}"><td><span class="oid">#${esc(o.orderId)}</span></td><td><div class="who">${avatar(`${o.customer.firstName} ${o.customer.lastName}`, 'xs')}<b style="font-weight:600">${esc(o.customer.firstName)} ${esc(o.customer.lastName)}</b></div></td><td>${day(o.date)}</td><td>${num(o.items)}</td><td>${orderPill(o.status)}</td><td class="num">${money2(o.total)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="empty">No orders.</p>'))}
  </section>`;
}

// ================================================================ support tickets
async function pageTickets(seq, q) {
  const status = q.get('status') || '';
  const r = await api(`/crm/activity?type=ticket${status ? `&status=${encodeURIComponent(status)}` : ''}`);
  if (stale(seq)) return;
  record(`Support tickets${status ? `: ${status}` : ''}`, r);
  main.innerHTML = `<div class="page-head"><div><h1>Support tickets</h1><p>Tickets are one kind of interaction. On MongoDB they share the interactions collection with calls, emails and meetings; on PostgreSQL they have their own tables (tickets, ticket_tags).</p></div></div>
  <section class="card"><div class="pad bar" style="padding-top:18px">
    ${[['', 'All'], ['open', 'Open'], ['pending', 'Pending'], ['closed', 'Closed']].map(([k, l]) => `<a class="toggle-chip" aria-pressed="${status === k}" href="#/tickets${k ? `?status=${k}` : ''}">${l}</a>`).join('')}
  </div></section>
  <section class="card" style="margin-top:22px"><header><h2>${status ? `${cap(status)} tickets` : 'Latest tickets'}</h2><span class="sub">${ENGINE_NAME[S.engine]} · latest 50</span></header>
    ${view(r, (rows) => (rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Ticket</th><th>Customer</th><th>Opened</th><th>Priority</th><th>Status</th><th>SLA</th><th>Tags</th></tr></thead><tbody>
      ${rows.map((t) => `<tr class="click" data-href="#/customers/${t.customerId}"><td><span class="oid">#${esc(t._id)}</span></td><td><div class="who">${avatar(`${t.customer?.firstName} ${t.customer?.lastName}`, 'xs')}<b style="font-weight:600">${esc(t.customer?.firstName || '')} ${esc(t.customer?.lastName || '')}</b></div></td><td>${when(t.ts)}</td><td>${pill(PRIO[t.priority] || 'gray', cap(t.priority))}</td><td>${pill(TICKET_ST[t.status] || 'gray', cap(t.status))}</td><td>${t.slaHours ? `${t.slaHours} h` : '–'}</td><td><div class="chips">${(t.tags || []).map((x) => `<span class="chip">${esc(x)}</span>`).join('') || '<span class="muted">–</span>'}</div></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="empty">No tickets.</p>'))}
  </section>`;
}

// ================================================================ database
async function pageDatabase(seq, tab) {
  const tabs = [['performance', 'Performance'], ['indexes', 'Indexes'], ['schema', 'Schema']];
  main.innerHTML = `<div class="page-head"><div><h1>Under the hood</h1><p>The databases behind the CRM: plans, timings, indexes and schemas on both engines.</p></div></div>
  <nav class="tabs">${tabs.map(([k, l]) => `<a href="#/database/${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav><div id="dbBody"></div>`;
  if (tab === 'indexes') return dbIndexes(seq);
  if (tab === 'schema') return dbSchema(seq);
  return dbPerformance(seq);
}
const world = (eng, sub, inner) => `<section class="world ${eng}"><header><b>${ENGINE_NAME[eng]}</b><span>${esc(sub)}</span></header><div class="pad">${inner}</div></section>`;
const sideOr = (s, render) => (!s ? '' : s.todo ? todoBlock(s.todo) : !s.ok ? `<div class="err">${esc(s.error)}</div>` : render(s));

async function dbPerformance(seq) {
  const { id } = await api('/db/random-customer');
  if (stale(seq)) return;
  $('#dbBody').innerHTML = `
    <section class="card"><header><h2>Customer 360 execution plan</h2><span class="sub">Step 3.1</span></header>
      <div class="pad bar"><label class="small muted" for="expId">Customer</label><input class="inp" id="expId" type="number" value="${id}" style="width:110px"><button class="btn primary" id="explain">Explain</button><a class="btn" id="open360" href="#/customers/${id}">Open this customer</a></div>
      <div id="expOut" class="pad" style="padding-top:0"></div>
    </section>
    <section class="card" style="margin-top:18px"><header><h2>Benchmark: load a Customer 360</h2><span class="sub">random customers, one after another</span></header>
      <div class="pad bar"><label class="small muted" for="benchN">Reads</label><input class="inp" id="benchN" type="number" value="500" min="50" max="2000" step="50" style="width:100px"><button class="btn primary" id="bench">Run benchmark</button><span class="muted small">Run it twice: the first run warms the caches.</span></div>
      <div id="benchOut"></div>
    </section>`;
  $('#expId').addEventListener('input', (e) => { $('#open360').href = `#/customers/${e.target.value}`; });
  act($('#explain'), async () => {
    const r = await api(`/db/explain/${Number($('#expId').value)}`);
    record('Explain Customer 360', r);
    const m = r.mongo.summary;
    $('#expOut').innerHTML = `<div class="vs">
      ${world('sql', 'EXPLAIN ANALYZE of the 8-table JOIN', sideOr(r.sql, (s) => `<pre class="code">${esc(s.result)}</pre>`))}
      ${world('mongo', "explain('executionStats')", sideOr(r.mongo, () => `<span class="plan ix">${esc(m.plan)}</span><dl class="mini"><dt>Keys examined</dt><dd>${m.totalKeysExamined}</dd><dt>Documents examined</dt><dd>${m.totalDocsExamined}</dd><dt>Documents returned</dt><dd>${m.nReturned}</dd><dt>Server time</dt><dd>${m.executionTimeMillis} ms</dd></dl>`))}
    </div>`;
  });
  act($('#bench'), async () => {
    $('#benchOut').innerHTML = '<p class="empty">Running…</p>';
    const b = await api('/db/benchmark', { body: { n: Number($('#benchN').value) } });
    if (b.todo) { $('#benchOut').innerHTML = `<div class="pad">${todoBlock(b.todo)}</div>`; return; }
    const rows = [['PostgreSQL, one 8-table JOIN', b.sqlJoin, 'var(--sql)'], ['PostgreSQL, one query per table', b.sqlMulti, '#7f98ba'], ['MongoDB, one document', b.mongo, 'var(--doc)']];
    const max = Math.max(...rows.map((x) => x[1].avg));
    $('#benchOut').innerHTML = `<table class="bench"><tr><th>${num(b.n)} reads</th><th class="barcell"></th><th>avg ms</th><th>p50</th><th>p95</th><th>p99</th><th>reads/s</th></tr>
      ${rows.map(([n, s, c]) => `<tr><td>${n}</td><td class="barcell"><div class="hb" style="width:${(100 * s.avg) / max}%;background:${c}"></div></td><td>${num(s.avg, 3)}</td><td>${num(s.p50, 3)}</td><td>${num(s.p95, 3)}</td><td>${num(s.p99, 3)}</td><td>${num(s.opsPerSec)}</td></tr>`).join('')}</table>`;
  });
}

async function dbIndexes(seq) {
  const list = await api('/db/indexes');
  if (stale(seq)) return;
  $('#dbBody').innerHTML = `<p class="muted" style="margin:0 0 14px;max-width:80ch">The questions below are the queries behind the customer filters, caller ID, the timeline and the long-calls view. Run each one, create the index you wrote in <code>src/labs/lab5-indexes.js</code>, and run it again. The PostgreSQL side already has its indexes.</p><div id="scList">${list.map((s) => scenarioCard(s)).join('')}</div>`;
  list.forEach(bindScenario);
}
const S5 = {};
function scenarioCard(s) {
  const r = S5[s.key];
  const spec = (label, v, todoText) => `<dt>${label}</dt><dd class="${v == null ? 'missing' : ''}">${v == null ? esc(todoText) : esc(v)}</dd>`;
  const m = r?.mongo;
  const sum = m?.result?.summary;
  const mongoOut = !r ? '<p class="muted small">Run the query to see its plan.</p>'
    : m.todo ? todoBlock(m.todo) : !m.ok ? `<div class="err">${esc(m.error)}</div>`
      : `<span class="plan ${sum.verdict === 'scan' ? 'scan' : sum.verdict === 'weak' ? 'weak' : 'ix'}">${esc(sum.plan)}</span>${sum.note ? `<p class="plan-note">${esc(sum.note)}</p>` : ''}
        <dl class="mini"><dt>Documents examined</dt><dd>${num(sum.totalDocsExamined)}</dd><dt>Index keys examined</dt><dd>${num(sum.totalKeysExamined)}</dd><dt>Documents returned</dt><dd>${num(sum.nReturned)}</dd><dt>Server time</dt><dd>${num(sum.executionTimeMillis)} ms</dd>${sum.indexes.length ? `<dt>Index</dt><dd>${esc(sum.indexes.join(', '))}${sum.multiKey ? ' (multikey)' : ''}</dd>` : ''}${sum.inMemorySort ? '<dt>Sort</dt><dd>in memory</dd>' : ''}</dl>`;
  const sql = r?.sql;
  const sqlOut = sql?.ok ? `<dl class="mini"><dt>Rows</dt><dd>${num(sql.result.rowCount)}</dd><dt>Time</dt><dd>${num(sql.ms, 2)} ms</dd></dl><details style="margin-top:8px"><summary class="small muted">The query</summary><pre class="code" style="margin-top:6px">${esc(s.sql)}</pre></details>`
    : sql && !sql.ok ? `<div class="err">${esc(sql.error)}</div>` : `<pre class="code">${esc(s.sql)}</pre>`;
  return `<article class="card scenario" id="s-${s.key}">
    <header><div><h2>${esc(s.step)} ${esc(s.title)}</h2><div class="sub">${esc(s.question)} · collection <code>${esc(s.collection)}</code></div></div>
      <div class="bar"><button class="btn primary" data-run>Run query</button><button class="btn" data-mk ${s.indexExists ? 'disabled' : ''}>Create index</button><button class="btn" data-rm ${s.indexExists ? '' : 'disabled'}>Drop index</button></div></header>
    <dl class="spec"><dt>Parameters</dt><dd>${esc(JSON.stringify(s.params))}</dd>
      ${spec('Filter', s.filter ? JSON.stringify(s.filter) : null, 'To do: write the filter')}
      ${s.sort ? spec('Sort', JSON.stringify(s.sort)) : ''}
      ${spec('Index', s.index ? JSON.stringify(s.index) + (s.indexOptions ? `   options ${JSON.stringify(s.indexOptions)}` : '') : null, 'To do: write the index keys')}
      <dt>State</dt><dd>${s.indexExists ? `index lab5_${esc(s.key)} exists` : 'no index yet'}</dd></dl>
    <div class="out"><div><h3 style="color:var(--doc)">MongoDB</h3>${mongoOut}</div><div><h3 style="color:var(--sql)">PostgreSQL equivalent</h3>${sqlOut}</div></div>
  </article>`;
}
function bindScenario(s) {
  const card = $(`#s-${s.key}`);
  const redraw = async () => {
    const fresh = (await api('/db/indexes')).find((x) => x.key === s.key);
    card.outerHTML = scenarioCard(fresh);
    bindScenario(fresh);
  };
  act($('[data-run]', card), async () => { const r = await api(`/db/indexes/${s.key}/run`, { body: {} }); S5[s.key] = r; record(`Query ${s.step}`, r); await redraw(); refreshStatus(); });
  act($('[data-mk]', card), async () => {
    const r = await api(`/db/indexes/${s.key}`, { body: {} });
    record(`Create index ${s.step}`, r);
    if (r.mongo.todo) S5[s.key] = { mongo: r.mongo, sql: S5[s.key]?.sql };
    else toast(r.mongo.ok ? 'Index created. Run the query again.' : r.mongo.error);
    await redraw();
  });
  act($('[data-rm]', card), async () => { const r = await api(`/db/indexes/${s.key}`, { method: 'DELETE' }); if (!r.mongo.ok) toast(r.mongo.error); await redraw(); });
}

async function dbSchema(seq) {
  const s = await api('/db/shapes');
  if (stale(seq)) return;
  $('#dbBody').innerHTML = `<div class="vs">
    ${world('sql', `${s.sqlTables.length} tables for interactions`, `<table class="t">${s.sqlTables.map((t) => `<tr><td><code>${esc(t.table_name)}</code></td><td class="num">${t.columns} columns</td></tr>`).join('')}</table><p class="muted small" style="margin:12px 0 0">A new interaction type means a new table, new INSERT code and one more branch in every UNION.</p>`)}
    ${world('mongo', `1 collection: interactions${s.sampled ? ' (fields from a random sample of 50,000; counts estimated)' : ''}`, `<table class="t">${s.mongo.map((t) => `<tr><td><b>${esc(TYPE[t._id]?.[1] || t._id)}</b> <span class="muted small">${num(t.count)}</span><div class="order-items">${esc(t.fields.filter((f) => !['_id'].includes(f)).join(', '))}</div></td></tr>`).join('')}</table>`)}
  </div>
  <section class="card" style="margin-top:18px"><header><h2>Flexibility with governance</h2><span class="sub">Step 4.4</span></header>
    <div class="pad">
      <p style="margin:0 0 12px;max-width:80ch">Require only the fields every interaction must have (<code>customerId</code>, <code>type</code>, <code>ts</code>) and leave the rest open. Then insert a broken document (no <code>ts</code>, <code>customerId</code> as text) and log a WhatsApp message on a customer page.</p>
      <div class="bar"><button class="btn primary" id="val">Apply validation rules</button><button class="btn" id="unval">Remove validation rules</button><button class="btn" id="broken">Insert a broken document</button></div>
      <div id="valOut" style="margin-top:12px">${s.validator ? `<p class="small"><b>Validation rules are on.</b></p><pre class="json">${json(s.validator)}</pre>` : '<p class="muted small">No validation rules yet: MongoDB accepts any document.</p>'}</div>
      <div id="brokenOut"></div>
    </div>
  </section>`;
  act($('#val'), async () => { const r = await api('/db/validator', { body: {} }); record('Apply validation', { mongo: r.mongo }); if (r.mongo.todo) $('#valOut').innerHTML = todoBlock(r.mongo.todo); else { toast(r.mongo.ok ? 'Validation rules applied.' : r.mongo.error); dbSchema(seq); refreshStatus(); } });
  act($('#unval'), async () => { await api('/db/validator', { method: 'DELETE' }); toast('Validation rules removed.'); dbSchema(seq); });
  act($('#broken'), async () => { const r = await api('/db/broken-interaction', { body: {} }); record('Insert broken document', r); $('#brokenOut').innerHTML = `<pre class="json" style="margin-top:12px">${json(r.doc)}</pre>${outcomes(r, 'Stored')}`; });
}

// ================================================================ shell
const NAV = [
  ['dashboard', 'Dashboard', '#/dashboard'], ['customers', 'Customers', '#/customers'], ['leads', 'Leads', '#/leads'],
  ['orders', 'Orders', '#/orders'], ['tickets', 'Support tickets', '#/tickets'], ['activity', 'Activity', '#/activity'],
  null, ['database', 'Under the hood', '#/database/performance'],
];
function renderShell() {
  const NAV_ICON = { customers: 'users' };
  $('#nav').innerHTML = NAV.map((n) => (n ? `<a href="${n[2]}" data-nav="${n[0]}" title="${esc(n[1])}">${icon(NAV_ICON[n[0]] || n[0])}<span>${esc(n[1])}</span></a>` : '<div class="nav-sep"></div>')).join('');
  const { parts } = parseHash();
  $$('#nav a').forEach((a) => (a.dataset.nav === parts[0] ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
}
function renderSideCard() {
  const st = S.status;
  if (!st) return;
  const steps = st.labs.flatMap((l) => l.steps);
  const done = steps.filter((x) => x.done).length;
  const next = steps.find((x) => x.state === 'next');
  $('#sideCard').innerHTML = `<div class="sc-t"><svg viewBox="0 0 24 24"><path d="M3 8l4 3 5-6 5 6 4-3-2 11H5z"/></svg>Document model lab</div>
    <p>${done} of ${steps.length} steps done${next ? `. Next: step ${esc(next.id)}, ${esc(next.title.toLowerCase())}.` : '. All done!'}</p>
    <div class="meter2"><i style="width:${(100 * done) / steps.length}%"></i></div>
    <button data-action="setup">Open Setup</button>`;
  const name = st.workspace.attendee === 'local' ? 'Workshop attendee' : st.workspace.attendee;
  $('#userAvatar').outerHTML = `<span class="avatar sm" id="userAvatar" style="--h:${hue(name)}">${esc(initials(name))}</span>`;
  $('#userMenu').innerHTML = `<div class="menu-head"><b>${esc(name)}</b>Database ${esc(st.workspace.mongoDb)}</div>
    <button data-action="setup">Open Setup</button><button id="umReset" class="danger">Reset all labs</button>`;
  $('#umReset').onclick = () => resetAllLabs().catch((e) => toast(e.message));
}

// ================================================================ global wiring
function setEngine(e) {
  S.engine = e;
  store.set('crm.engine', e);
  document.body.classList.toggle('mongo', e === 'mongo');
  $$('.engine button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.engine === e)));
}
$$('.engine button').forEach((b) => b.addEventListener('click', () => { if (S.engine !== b.dataset.engine) { setEngine(b.dataset.engine); route(); } }));

document.addEventListener('click', (e) => {
  const solve = e.target.closest('[data-solve-inline]');
  if (solve) {
    e.preventDefault();
    api(`/steps/${solve.dataset.solveInline}/solve`, { body: {} })
      .then(async () => { toast(`Step ${solve.dataset.solveInline} solved. The app runs the reference solution; your file is unchanged.`); await refreshStatus(); route(); })
      .catch((err) => toast(err.message));
    return;
  }
  const code = e.target.closest('[data-code]');
  if (code) { e.preventDefault(); showCode(code.dataset.code).catch((err) => toast(err.message)); return; }
  const a = e.target.closest('[data-action]');
  if (a) {
    const k = a.dataset.action;
    if (k === 'setup') { e.preventDefault(); openSetup(); }
    if (k === 'close-setup') closeSetup();
    if (k === 'close-modal') { e.preventDefault(); closeModal(); }
    if (k === 'retry') { e.preventDefault(); route(); }
    return;
  }
  const row = e.target.closest('tr[data-href]');
  if (row) go(row.dataset.href);
});
$('#setupBtn').addEventListener('click', openSetup);
$('#scrim').addEventListener('click', closeSetup);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!$('#modal').hidden) closeModal(); else if (!$('#setup').hidden) closeSetup(); else closeDrawer(); $$('.menu-wrap > .menu').forEach((m) => { m.hidden = true; }); }
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#searchInput').focus(); }
});
$('#menuBtn').addEventListener('click', () => {
  if (window.matchMedia('(max-width: 900px)').matches) document.body.classList.toggle('menu-open');
  else { document.body.classList.toggle('collapsed'); store.set('crm.collapsed', document.body.classList.contains('collapsed') ? '1' : ''); }
});
if (store.get('crm.collapsed')) document.body.classList.add('collapsed');
menuToggle($('#plusBtn'), $('#plusMenu'));
menuToggle($('#userBtn'), $('#userMenu'));
document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) $$('.menu-wrap > .menu').forEach((m) => { m.hidden = true; }); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#searchInput').focus(); $('#searchInput').select(); }
});
$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#searchInput').value.trim();
  if (!v) return go('#/customers');
  if (/^\+?\d[\d\s-]{5,}$/.test(v)) go(`#/customers?phone=${encodeURIComponent(v.replace(/[\s-]/g, ''))}`);
  else go(`#/customers?q=${encodeURIComponent(v)}`);
});
window.addEventListener('hashchange', route);

setEngine(S.engine);
renderShell();
renderInspector();
await refreshStatus();
route();
if (!store.get('crm.setupSeen') || (S.status && !S.status.ready)) { store.set('crm.setupSeen', '1'); openSetup(); }
setInterval(refreshStatus, 10000);
