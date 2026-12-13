/* build: 2026-12-14 */
'use strict';
// Browser port of mcp-migration-report v1.0.0 (diff.py + render.py). Runs locally; no network.
const BREAKING = 'BREAKING', WARNING = 'WARNING', NON = 'NON-BREAKING';
const RANK = {[BREAKING]: 0, [WARNING]: 1, [NON]: 2};
const ICON = {[BREAKING]: '🔴', [WARNING]: '🟡', [NON]: '🟢', CLEAN: '✅'};
const VERDICT = {
  [BREAKING]: 'Breaking changes found: clients must be updated before upgrading.',
  [WARNING]: 'No breaking changes, but some changes need review.',
  [NON]: 'Only backwards-compatible changes.',
  CLEAN: 'No changes between the two tool lists.'
};
const LOWER = ['minimum','exclusiveMinimum','minLength','minItems','minProperties'];
const UPPER = ['maximum','exclusiveMaximum','maxLength','maxItems','maxProperties'];
const REPO = 'https://github.com/rxlee123/mcp-migration-report';
const SUITE = 'https://rxlee3.gumroad.com/l/qklfjg';
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const get = (o, k) => has(o, k) ? o[k] : undefined;

// Python-style json.dumps(sort_keys=True) and repr(), so messages match the CLI.
function pyJson(v) {
  if (Array.isArray(v)) return '[' + v.map(pyJson).join(', ') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort(cmp).map(k => JSON.stringify(k) + ': ' + pyJson(v[k])).join(', ') + '}';
  return v === undefined ? 'null' : JSON.stringify(v);
}
function repr(v) {
  if (v === undefined || v === null) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
  if (Array.isArray(v)) return '[' + v.map(repr).join(', ') + ']';
  if (isObj(v)) return '{' + Object.keys(v).map(k => repr(k) + ': ' + repr(v[k])).join(', ') + '}';
  return String(v);
}
const eq = (a, b) => pyJson(a) === pyJson(b);
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sorted = it => [...it].sort(cmp);
const norm = v => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';

// difflib.SequenceMatcher(None, a, b).ratio() for short strings (no autojunk below 200 chars).
function ratio(a, b) {
  if (!a.length && !b.length) return 1;
  const match = (alo, ahi, blo, bhi) => {
    let best = [alo, blo, 0], len = new Map();
    for (let i = alo; i < ahi; i++) {
      const next = new Map();
      for (let j = blo; j < bhi; j++) {
        if (a[i] !== b[j]) continue;
        const k = (len.get(j - 1) || 0) + 1;
        next.set(j, k);
        if (k > best[2]) best = [i - k + 1, j - k + 1, k];
      }
      len = next;
    }
    return best;
  };
  const count = (alo, ahi, blo, bhi) => {
    const [i, j, k] = match(alo, ahi, blo, bhi);
    if (!k) return 0;
    return k + (alo < i && blo < j ? count(alo, i, blo, j) : 0) + (i + k < ahi && j + k < bhi ? count(i + k, ahi, j + k, bhi) : 0);
  };
  return 2 * count(0, a.length, 0, b.length) / (a.length + b.length);
}

function extractTools(data, source) {
  if (isObj(data)) {
    if (isObj(data.result)) return extractTools(data.result, source);
    if (has(data, 'manifest')) return extractTools(data.manifest, source);
    if (has(data, 'tools')) data = data.tools;
    else throw Error(`${source}: expected a "tools" array, a JSON-RPC "result" or a "manifest".`);
  }
  if (!Array.isArray(data)) throw Error(`${source}: tools must be a JSON array.`);
  const seen = new Set();
  data.forEach((tool, i) => {
    if (!isObj(tool)) throw Error(`${source}: tools[${i}] must be an object.`);
    if (typeof tool.name !== 'string' || !tool.name) throw Error(`${source}: tools[${i}] is missing a string "name".`);
    if (seen.has(tool.name)) throw Error(`${source}: duplicate tool name "${tool.name}".`);
    seen.add(tool.name);
  });
  return data;
}
function parseTools(id, label) {
  let data;
  try { data = JSON.parse($(id).value); } catch (e) { throw Error(`${label}: invalid JSON. ${e.message}`); }
  return extractTools(data, label);
}

function types(s) {
  if (!has(s, 'type') || s.type === null) return null;
  const t = new Set(Array.isArray(s.type) ? s.type : [s.type]);
  if (t.has('number')) t.add('integer');
  return t;
}
const subset = (a, b) => [...a].every(x => b.has(x));
const sameSet = (a, b) => a === b || (a && b && a.size === b.size && subset(a, b));
const props = s => isObj(s) && isObj(s.properties) ? s.properties : {};
const required = s => new Set(isObj(s) && Array.isArray(s.required) ? s.required.filter(r => typeof r === 'string') : []);
// Mirrors Python's f"{_type_label(s) or 'any'}" (str() of a string, repr() of a list).
const typeLabel = s => { const t = isObj(s) ? s.type : null; return !t || (Array.isArray(t) && !t.length) ? 'any' : typeof t === 'string' ? t : repr(t); };
const schemaOf = (t, k = 'inputSchema') => isObj(t[k]) ? t[k] : {};
function similarity(a, b) {
  const pa = new Set(Object.keys(props(schemaOf(a)))), pb = new Set(Object.keys(props(schemaOf(b))));
  const union = new Set([...pa, ...pb]);
  const schema = union.size ? [...pa].filter(x => pb.has(x)).length / union.size : 1;
  return 0.5 * schema + 0.3 * ratio(norm(a.description), norm(b.description)) + 0.2 * ratio(a.name || '', b.name || '');
}

function differ(tool, changes) {
  const add = (severity, kind, message, path = '', before = null, after = null, action = '') =>
    changes.push({severity, kind, tool, message, path, before, after, action});
  const label = (path, input) => input ? (path ? `parameter '${path}'` : 'input schema') : (path ? `output field '${path}'` : 'output schema');
  const at = path => `${tool}.${path || 'arguments'}`;
  function schema(b, a, path, input) {
    // type
    const bt = types(b), aT = types(a);
    if (!sameSet(bt, aT)) {
      const l = label(path, input), bv = get(b, 'type') ?? null, av = get(a, 'type') ?? null;
      if (aT !== null && (bt === null || !subset(bt, aT))) {
        if (input) add(BREAKING, 'type-narrowed', `${l} type narrowed from ${repr(bv)} to ${repr(av)}`, path, bv, av, `Send ${at(path)} as ${repr(av)}; other types previously allowed by ${repr(bv)} are now rejected.`);
        else add(WARNING, 'output-type-changed', `${l} type changed from ${repr(bv)} to ${repr(av)}`, path, bv, av, `Update parsing of ${tool} output field '${path}' to accept ${repr(av)}.`);
      } else if (bt !== null && (aT === null || !subset(aT, bt))) {
        if (input) add(NON, 'type-widened', `${l} type widened from ${repr(bv)} to ${repr(av)}`, path, bv, av);
        else add(BREAKING, 'output-type-widened', `${l} may now be ${repr(av)} (was ${repr(bv)})`, path, bv, av, `Handle the new ${repr(av)} values in ${tool} output field '${path}'.`);
      }
    }
    // enum
    const be = get(b, 'enum'), ae = get(a, 'enum');
    if (!eq(be, ae)) {
      const l = label(path, input);
      if (Array.isArray(ae) && !Array.isArray(be)) add(input ? BREAKING : NON, 'enum-added', `${l} is now restricted to ${repr(ae)}`, path, null, ae, input ? `Only send one of ${repr(ae)} for ${tool}.${path}.` : '');
      else if (Array.isArray(be) && !Array.isArray(ae)) add(input ? NON : WARNING, 'enum-removed', `${l} is no longer restricted to ${repr(be)}`, path, be, null, input ? '' : `Handle arbitrary values in ${tool} output field '${path}'.`);
      else if (Array.isArray(be) && Array.isArray(ae)) {
        const gone = be.filter(v => !ae.some(x => eq(x, v))), fresh = ae.filter(v => !be.some(x => eq(x, v)));
        if (gone.length) add(input ? BREAKING : NON, 'enum-values-removed', `${l} enum values removed: ${repr(gone)}`, path, be, ae, input ? `Stop sending ${repr(gone)} for ${tool}.${path}; allowed values are ${repr(ae)}.` : '');
        if (fresh.length) add(input ? NON : WARNING, 'enum-values-added', `${l} enum values added: ${repr(fresh)}`, path, be, ae, input ? '' : `Handle new values ${repr(fresh)} in ${tool} output field '${path}'.`);
      }
    }
    // format
    const bf = get(b, 'format') ?? null, af = get(a, 'format') ?? null;
    if (!eq(bf, af)) {
      const l = label(path, input);
      if (af !== null) add(input ? BREAKING : WARNING, 'format-narrowed', `${l} ${bf !== null ? `format changed from ${repr(bf)} to ${repr(af)}` : `must now use format ${repr(af)}`}`, path, bf, af,
        input ? `Ensure ${tool}.${path} values are valid '${af}' strings.` : `Re-check parsing of ${tool} output field '${path}' (${af}).`);
      else add(NON, 'format-relaxed', `${l} no longer requires format ${repr(bf)}`, path, bf, null);
    }
    // numeric and size bounds
    for (const key of [...LOWER, ...UPPER]) {
      const bv = get(b, key) ?? null, av = get(a, key) ?? null;
      if (eq(bv, av) || typeof bv === 'boolean' || typeof av === 'boolean') continue;
      if (![bv, av].every(v => v === null || typeof v === 'number')) continue;
      const narrowed = av === null ? false : bv === null ? true : LOWER.includes(key) ? av > bv : av < bv;
      const l = label(path, input);
      if (narrowed && input) add(BREAKING, 'constraint-narrowed', bv !== null ? `${l} ${key} tightened from ${repr(bv)} to ${repr(av)}` : `${l} now has ${key}=${repr(av)}`, path, bv, av, `Keep ${tool}.${path} within ${key}=${repr(av)}.`);
      else add(NON, narrowed ? 'output-constraint-narrowed' : 'constraint-relaxed', `${l} ${key} changed from ${repr(bv)} to ${repr(av)}`, path, bv, av);
    }
    // pattern
    const bp = get(b, 'pattern') ?? null, ap = get(a, 'pattern') ?? null;
    if (!eq(bp, ap)) {
      const l = label(path, input);
      if (ap !== null && input) add(BREAKING, 'pattern-narrowed', `${l} ${bp !== null ? `pattern changed from ${repr(bp)} to ${repr(ap)}` : `must now match pattern ${repr(ap)}`}`, path, bp, ap, `Validate ${tool}.${path} against /${ap}/ before calling.`);
      else add(NON, 'pattern-relaxed', `${l} pattern changed from ${repr(bp)} to ${repr(ap)}`, path, bp, ap);
    }
    // default
    if (has(b, 'default') || has(a, 'default')) {
      const bd = get(b, 'default') ?? null, ad = get(a, 'default') ?? null;
      if (!(has(b, 'default') && has(a, 'default') && eq(bd, ad)))
        add(WARNING, 'default-changed', `${label(path, input)} default changed from ${repr(bd)} to ${repr(ad)}`, path, bd, ad, `Pass ${tool}.${path} explicitly if you relied on the old default ${repr(bd)}.`);
    }
    // additionalProperties
    const ba = has(b, 'additionalProperties') ? b.additionalProperties : true, aa = has(a, 'additionalProperties') ? a.additionalProperties : true;
    if (ba !== false && aa === false && input)
      add(BREAKING, 'additional-properties-closed', `${label(path, input)} no longer accepts unknown properties`, path, ba, aa, `Remove any undocumented arguments sent to ${tool}${path ? '.' + path : ''}.`);
    properties(b, a, path, input);
    if (isObj(b.items) && isObj(a.items)) schema(b.items, a.items, `${path}[]`, input);
  }
  function properties(b, a, path, input) {
    const bp = props(b), ap = props(a), br = required(b), ar = required(a);
    const closed = a.additionalProperties === false, prefix = path ? path + '.' : '';
    for (const name of sorted(Object.keys(bp).filter(n => !has(ap, n)))) {
      const p = prefix + name;
      if (!input) add(BREAKING, 'output-field-removed', `output field '${p}' was removed`, p, bp[name], null, `Stop reading '${p}' from ${tool} output.`);
      else if (br.has(name) || closed) add(BREAKING, 'parameter-removed', br.has(name) ? `required parameter '${p}' was removed` : `parameter '${p}' was removed and unknown properties are rejected`, p, bp[name], null, `Stop sending '${p}' to ${tool}.`);
      else add(WARNING, 'optional-parameter-removed', `optional parameter '${p}' was removed and will be ignored or rejected`, p, bp[name], null, `Stop sending '${p}' to ${tool}; check whether its behaviour moved elsewhere.`);
    }
    for (const name of sorted(Object.keys(ap).filter(n => !has(bp, n)))) {
      const p = prefix + name;
      if (input && ar.has(name)) add(BREAKING, 'required-parameter-added', `new required parameter '${p}'`, p, null, ap[name], `Send '${p}' (${typeLabel(ap[name])}) on every ${tool} call.`);
      else add(NON, input ? 'optional-parameter-added' : 'output-field-added', input ? `new optional parameter '${p}'` : `new output field '${p}'`, p, null, ap[name]);
    }
    for (const name of sorted(Object.keys(bp).filter(n => has(ap, n)))) {
      const p = prefix + name;
      if (input) {
        if (ar.has(name) && !br.has(name)) add(BREAKING, 'parameter-became-required', `parameter '${p}' became required`, p, 'optional', 'required', `Always send '${p}' to ${tool}.`);
        else if (br.has(name) && !ar.has(name)) add(NON, 'parameter-became-optional', `parameter '${p}' became optional`, p, 'required', 'optional');
      } else if (br.has(name) && !ar.has(name)) add(WARNING, 'output-field-optional', `output field '${p}' may now be absent`, p, 'required', 'optional', `Handle a missing '${p}' in ${tool} output.`);
      if (isObj(bp[name]) && isObj(ap[name])) {
        if (norm(bp[name].description) !== norm(ap[name].description)) add(NON, 'parameter-description-changed', `parameter '${p}' description changed`, p, bp[name].description ?? null, ap[name].description ?? null);
        schema(bp[name], ap[name], p, input);
      }
    }
  }
  return {add, schema};
}

function compareTool(name, bt, at, changes) {
  const d = differ(name, changes);
  if (norm(bt.description) !== norm(at.description)) d.add(WARNING, 'description-changed', `tool '${name}' description changed (possible behaviour change)`, '', bt.description ?? null, at.description ?? null, `Review the new description of '${name}' and confirm prompts still match its behaviour.`);
  if (!eq(bt.title ?? null, at.title ?? null)) d.add(NON, 'title-changed', `tool '${name}' title changed`, '', bt.title ?? null, at.title ?? null);
  const ba = isObj(bt.annotations) ? bt.annotations : {}, aa = isObj(at.annotations) ? at.annotations : {};
  for (const [hint, risky] of [['readOnlyHint', false], ['destructiveHint', true], ['idempotentHint', false], ['openWorldHint', true]]) {
    const bv = get(ba, hint) ?? null, av = get(aa, hint) ?? null;
    if (!eq(bv, av) && has(aa, hint)) {
      const sev = av === risky ? WARNING : NON;
      d.add(sev, 'annotation-changed', `tool '${name}' ${hint} changed from ${repr(bv)} to ${repr(av)}`, '', bv, av, sev === WARNING ? `Re-approve '${name}': its ${hint} is now ${repr(av)}.` : '');
    }
  }
  d.schema(schemaOf(bt), schemaOf(at), '', true);
  const bo = schemaOf(bt, 'outputSchema'), ao = schemaOf(at, 'outputSchema');
  const nb = Object.keys(bo).length, na = Object.keys(ao).length;
  if (nb && !na) d.add(WARNING, 'output-schema-removed', `tool '${name}' no longer declares an outputSchema`, '', null, null, `Stop relying on structured output from '${name}'.`);
  else if (nb && na) d.schema(bo, ao, '', false);
  else if (na) d.add(NON, 'output-schema-added', `tool '${name}' now declares an outputSchema`);
}

function compareTools(before, after, threshold = 0.75) {
  const b = new Map(before.map(t => [t.name, t])), a = new Map(after.map(t => [t.name, t]));
  const changes = [];
  const removed = new Map([...b].filter(([n]) => !a.has(n))), added = new Map([...a].filter(([n]) => !b.has(n)));
  const scored = [];
  for (const [o, x] of removed) for (const [n, y] of added) { const s = similarity(x, y); if (s >= threshold) scored.push([s, o, n]); }
  scored.sort((p, q) => q[0] - p[0] || cmp(p[1], q[1]) || cmp(p[2], q[2]));
  const pairs = [], usedO = new Set(), usedN = new Set();
  for (const [, o, n] of scored) if (!usedO.has(o) && !usedN.has(n)) { pairs.push([o, n]); usedO.add(o); usedN.add(n); }
  pairs.sort((p, q) => cmp(p[0], q[0]) || cmp(p[1], q[1]));
  for (const [o, n] of pairs) {
    changes.push({severity: BREAKING, kind: 'tool-renamed', tool: o, message: `tool '${o}' appears to be renamed to '${n}'`, path: '', before: o, after: n, action: `Replace calls to '${o}' with '${n}' and re-check its parameters.`});
    removed.delete(o); added.delete(n);
    compareTool(o, b.get(o), a.get(n), changes);
  }
  for (const n of sorted(removed.keys())) changes.push({severity: BREAKING, kind: 'tool-removed', tool: n, message: `tool '${n}' was removed`, path: '', before: n, after: null, action: `Remove or replace every call to '${n}'.`});
  for (const n of sorted(added.keys())) changes.push({severity: NON, kind: 'tool-added', tool: n, message: `tool '${n}' was added`, path: '', before: null, after: n, action: ''});
  for (const n of sorted([...a.keys()].filter(k => b.has(k)))) compareTool(n, b.get(n), a.get(n), changes);
  changes.sort((p, q) => RANK[p.severity] - RANK[q.severity] || cmp(p.tool, q.tool) || cmp(p.path, q.path) || cmp(p.kind, q.kind));
  const count = s => changes.filter(c => c.severity === s).length;
  const verdict = count(BREAKING) ? BREAKING : count(WARNING) ? WARNING : changes.length ? NON : 'CLEAN';
  return {changes, verdict, before: b.size, after: a.size, breaking: count(BREAKING), warning: count(WARNING), non: count(NON),
    checklist: changes.filter(c => c.severity !== NON)};
}

// ----- rendering -----
const short = (v, limit = 80) => {
  if (v === null || v === undefined) return '';
  const t = typeof v === 'string' ? v : pyJson(v);
  return t.length <= limit ? t : t.slice(0, limit - 1) + '…';
};
// Escape untrusted schema text for Markdown tables and inline code.
const mdCell = v => short(v).replace(/[\r\n]+/g, ' ').replace(/[|<>]/g, ch => ({'|': '\\|', '<': '&lt;', '>': '&gt;'})[ch]);
const mdCode = v => '`' + String(v).replace(/[`\r\n]/g, ' ').replace(/[|<>]/g, ch => ({'|': '\\|', '<': '&lt;', '>': '&gt;'})[ch]) + '`';
const esc = v => String(v).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);

function toMarkdown(r, title) {
  const lines = [`## ${ICON[r.verdict]} ${mdCell(title)}`, '', `**Verdict: ${r.verdict}** — ${VERDICT[r.verdict]}`, '',
    '| Tools before | Tools after | 🔴 Breaking | 🟡 Warning | 🟢 Non-breaking |', '|---:|---:|---:|---:|---:|',
    `| ${r.before} | ${r.after} | ${r.breaking} | ${r.warning} | ${r.non} |`, ''];
  if (r.changes.length) {
    lines.push('| Severity | Tool | Change | Before | After |', '|---|---|---|---|---|');
    for (const c of r.changes) lines.push(`| ${ICON[c.severity]} ${c.severity} | ${mdCode(c.tool)} | ${mdCell(c.message)} | ${mdCell(c.before)} | ${mdCell(c.after)} |`);
    lines.push('');
  }
  if (r.checklist.length) {
    lines.push('### Upgrade checklist', '');
    r.checklist.forEach((c, i) => lines.push(`- [${done.has(i) ? 'x' : ' '}] **${mdCell(c.tool)}**: ${mdCell(c.action || c.message)}`));
    lines.push('');
  }
  lines.push(`<sub>Generated in the browser with the [MCP migration diff](https://rxlee123.github.io/tools/mcp-migration-diff.html). Run it in CI with [mcp-migration-report](${REPO}).</sub>`);
  return lines.join('\n') + '\n';
}

function toHtml(r, title) {
  const row = c => `<tr data-severity="${c.severity}"><td><span class="sev ${c.severity}">${c.severity}</span></td><td><code>${esc(c.tool)}</code></td><td>${esc(c.message)}</td><td class="val"><code>${esc(short(c.before, 160))}</code></td><td class="val"><code>${esc(short(c.after, 160))}</code></td></tr>`;
  const items = r.checklist.map((c, i) => `<li><input type="checkbox" id="step-${i + 1}" aria-label="Done"${done.has(i) ? ' checked' : ''}><span><b>${esc(c.tool)}</b> <span class="sev ${c.severity}">${c.severity}</span><br>${esc(c.action || c.message)}</span></li>`).join('');
  const css = `:root{--bg:#f7f7f5;--fg:#1d1f23;--muted:#61656d;--card:#fff;--line:#e2e2dd;--red:#c0392b;--red-bg:#fdecea;--amber:#a66a00;--amber-bg:#fff4dc;--green:#1e7a46;--green-bg:#e6f5ec;--accent:#3554d1;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#15171b;--fg:#e8e8e6;--muted:#9aa0a8;--card:#1d2026;--line:#2e323a;--red:#ff7b6e;--red-bg:#3a1f1d;--amber:#f2b648;--amber-bg:#382b12;--green:#5fd08f;--green-bg:#16301f;--accent:#8ea2ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}main{max-width:1100px;margin:0 auto;padding:32px 20px 48px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 12px}code{font:12.5px ui-monospace,monospace}
.verdict{margin:20px 0;padding:14px 16px;border-radius:10px;border:1px solid var(--line);background:var(--card);font-weight:600}
.verdict.BREAKING{border-color:var(--red);background:var(--red-bg);color:var(--red)}.verdict.WARNING{border-color:var(--amber);background:var(--amber-bg);color:var(--amber)}
.verdict.NON-BREAKING,.verdict.CLEAN{border-color:var(--green);background:var(--green-bg);color:var(--green)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.kpi b{display:block;font-size:28px;line-height:1.1}.kpi span{color:var(--muted);font-size:13px}.kpi.BREAKING b{color:var(--red)}.kpi.WARNING b{color:var(--amber)}.kpi.NON-BREAKING b{color:var(--green)}
.wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line)}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line);font-size:13.5px}
th{font-size:12px;text-transform:uppercase;color:var(--muted)}td.val{max-width:260px;word-break:break-word}
.sev{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:700;white-space:nowrap}.sev.BREAKING{background:var(--red-bg);color:var(--red)}.sev.WARNING{background:var(--amber-bg);color:var(--amber)}.sev.NON-BREAKING{background:var(--green-bg);color:var(--green)}
ol{list-style:none;padding:0}ol li{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:0 0 8px;display:flex;gap:10px}ol li.done>span{text-decoration:line-through;color:var(--muted)}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}a{color:var(--accent)}@media print{.noprint{display:none}tr,li{break-inside:avoid}}`;
  const js = `document.querySelectorAll('ol input').forEach(function(b){function u(){b.parentNode.classList.toggle('done',b.checked)}b.addEventListener('change',u);u()});document.getElementById('print').onclick=function(){window.print()};`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="RannyX MCP migration diff (browser)"><title>${esc(title)}</title><style>${css}</style></head>
<body><main><h1>${esc(title)}</h1>
<div class="verdict ${r.verdict}">Verdict: ${r.verdict} — ${VERDICT[r.verdict]}</div>
<section class="kpis"><div class="kpi"><b>${r.before} → ${r.after}</b><span>Tools</span></div><div class="kpi BREAKING"><b>${r.breaking}</b><span>Breaking</span></div><div class="kpi WARNING"><b>${r.warning}</b><span>Warnings</span></div><div class="kpi NON-BREAKING"><b>${r.non}</b><span>Non-breaking</span></div></section>
<h2>Changes</h2>${r.changes.length ? `<div class="wrap"><table><thead><tr><th>Severity</th><th>Tool</th><th>Change</th><th>Before</th><th>After</th></tr></thead><tbody>${r.changes.map(row).join('')}</tbody></table></div>` : '<p>No differences found.</p>'}
<h2>Upgrade checklist <button type="button" id="print" class="noprint">Print</button></h2>
${items ? `<ol>${items}</ol>` : '<p>Nothing to do: no breaking changes or warnings.</p>'}
<footer>Generated offline with the <a href="https://rxlee123.github.io/tools/mcp-migration-diff.html">RannyX MCP migration diff</a>. Run the same check in CI with <a href="${REPO}">mcp-migration-report</a> (MIT). Full CI toolkit: <a href="${SUITE}">RannyX AI Agent &amp; MCP Engineering Suite</a>.</footer>
</main><script>${js}</script></body></html>
`;
}

// ----- presets -----
const tool = (name, description, properties, req, extra = {}) => ({name, description, inputSchema: {type: 'object', properties, ...(req ? {required: req} : {})}, ...extra});
const V1 = [
  tool('search_issues', 'Search issues in a project by text query. Returns up to `limit` matches.', {
    project: {type: 'string', description: 'Project key, e.g. WEB.'}, query: {type: 'string', description: 'Free-text query.'},
    state: {type: 'string', enum: ['open', 'closed', 'all'], default: 'open'}, limit: {type: 'integer', minimum: 1, maximum: 100, default: 25},
    include_archived: {type: 'boolean', description: 'Also search archived projects.'}}, ['project', 'query'], {annotations: {readOnlyHint: true}}),
  tool('create_issue', 'Create a new issue in a project.', {
    project: {type: 'string'}, title: {type: 'string', maxLength: 255}, body: {type: 'string'},
    priority: {type: 'string', enum: ['low', 'medium', 'high', 'urgent']}, labels: {type: 'array', items: {type: 'string'}}, due: {type: 'string', description: 'Due date.'}},
    ['project', 'title'], {outputSchema: {type: 'object', properties: {id: {type: 'string'}, url: {type: 'string'}, number: {type: 'integer'}}, required: ['id', 'url', 'number']}}),
  tool('get_issue', 'Fetch one issue by its number.', {project: {type: 'string'}, number: {type: ['integer', 'string']}}, ['project', 'number'], {annotations: {readOnlyHint: true}}),
  tool('close_issue', 'Close an issue with an optional comment.', {project: {type: 'string'}, number: {type: 'integer'}, comment: {type: 'string'}}, ['project', 'number'], {annotations: {destructiveHint: false}}),
  tool('list_projects', 'List projects visible to the current token.', {page: {type: 'integer', minimum: 1}}, null, {annotations: {readOnlyHint: true}}),
  tool('export_csv', 'Export matching issues to a CSV string.', {project: {type: 'string'}, query: {type: 'string'}}, ['project'])
];
const V2 = [
  tool('search_issues', 'Search issues in a workspace by text query. Results are paginated with `cursor`.', {
    workspace: {type: 'string', description: 'Workspace slug.'}, project: {type: 'string', description: 'Project key, e.g. WEB.'}, query: {type: 'string', description: 'Free-text query.'},
    state: {type: 'string', enum: ['open', 'closed'], default: 'open'}, limit: {type: 'integer', minimum: 1, maximum: 50, default: 20},
    cursor: {type: 'string', description: 'Pagination cursor from a previous call.'}}, ['workspace', 'project', 'query'], {annotations: {readOnlyHint: true}}),
  tool('create_issue', 'Create a new issue in a project.', {
    project: {type: 'string'}, title: {type: 'string', maxLength: 120}, body: {type: 'string'}, priority: {type: 'string', enum: ['low', 'medium', 'high']},
    labels: {type: 'array', items: {type: 'string'}, maxItems: 10}, due: {type: 'string', format: 'date', description: 'Due date (YYYY-MM-DD).'}, assignee: {type: 'string'}},
    ['project', 'title', 'priority'], {outputSchema: {type: 'object', properties: {id: {type: 'string'}, url: {type: 'string', format: 'uri'}, created_at: {type: 'string', format: 'date-time'}}, required: ['id', 'url']}}),
  tool('fetch_issue', 'Fetch one issue by its number.', {project: {type: 'string'}, number: {type: 'integer'}}, ['project', 'number'], {annotations: {readOnlyHint: true}}),
  tool('close_issue', 'Close an issue with an optional comment. Also unassigns everyone and deletes open draft comments.', {
    project: {type: 'string'}, number: {type: 'integer'}, comment: {type: 'string'}, reason: {type: 'string', enum: ['completed', 'not_planned']}}, ['project', 'number'], {annotations: {destructiveHint: true}}),
  tool('list_projects', 'List projects visible to the current token.', {page: {type: ['integer', 'null'], minimum: 1}}, null, {annotations: {readOnlyHint: true}}),
  tool('add_comment', 'Add a comment to an issue.', {project: {type: 'string'}, number: {type: 'integer'}, body: {type: 'string', minLength: 1}}, ['project', 'number', 'body'])
];
V2[0].inputSchema.additionalProperties = false;
const SAFE_BEFORE = [
  tool('get_weather', 'Current weather for a city.', {city: {type: 'string'}, units: {type: 'string', enum: ['metric', 'imperial']}}, ['city'], {annotations: {readOnlyHint: true}}),
  tool('get_forecast', 'Daily forecast for a city.', {city: {type: 'string'}, days: {type: 'integer', minimum: 1, maximum: 7}}, ['city'], {annotations: {readOnlyHint: true}})
];
const SAFE_AFTER = [
  tool('get_weather', 'Current weather for a city.', {city: {type: 'string'}, units: {type: 'string', enum: ['metric', 'imperial', 'standard']}, lang: {type: 'string', description: 'Optional response language.'}}, ['city'], {annotations: {readOnlyHint: true}}),
  tool('get_forecast', 'Daily forecast for a city.', {city: {type: 'string'}, days: {type: 'integer', minimum: 1, maximum: 14}}, ['city'], {annotations: {readOnlyHint: true}}),
  tool('get_alerts', 'Active weather alerts for a region.', {region: {type: 'string'}}, ['region'], {annotations: {readOnlyHint: true}})
];
const PRESETS = {
  breaking: ['Issue tracker MCP server: v1 → v2', {jsonrpc: '2.0', id: 2, result: {tools: V1}}, {jsonrpc: '2.0', id: 2, result: {tools: V2}}],
  safe: ['Weather MCP server: additive release', {tools: SAFE_BEFORE}, {tools: SAFE_AFTER}]
};

// ----- UI -----
let report = null, title = '', filter = 'ALL';
const done = new Set();
function download(name, text, type) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([text], {type}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function renderRows() {
  $('rows').replaceChildren();
  for (const c of report.changes) {
    if (filter !== 'ALL' && c.severity !== filter) continue;
    const row = tableRow($('rows'), ['', c.tool, c.message, short(c.before), short(c.after)]);
    const badge = document.createElement('span');
    badge.className = 'sev-badge ' + (c.severity === BREAKING ? 'breaking' : c.severity === WARNING ? 'warning' : 'safe');
    badge.textContent = c.severity;
    row.cells[0].append(badge);
    row.dataset.severity = c.severity;
    row.cells[1].className = 'mono';
  }
  if (!$('rows').rows.length) tableRow($('rows'), [report.changes.length ? 'No changes at this severity.' : 'No differences found.']).cells[0].colSpan = 5;
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', b.dataset.filter === filter);
}
function renderChecklist() {
  const list = $('checklist');
  list.replaceChildren();
  report.checklist.forEach((c, i) => {
    const li = document.createElement('li'), box = document.createElement('input'), text = document.createElement('span');
    box.type = 'checkbox'; box.id = 'step-' + (i + 1); box.checked = done.has(i);
    box.setAttribute('aria-label', `Done: ${c.tool}`);
    box.onchange = () => { box.checked ? done.add(i) : done.delete(i); li.classList.toggle('done', box.checked); progress(); };
    const b = document.createElement('b'); b.textContent = c.tool;
    const s = document.createElement('span'); s.className = 'sev-badge ' + (c.severity === BREAKING ? 'breaking' : 'warning'); s.textContent = c.severity;
    text.append(b, ' ', s, document.createElement('br'), c.action || c.message);
    li.classList.toggle('done', box.checked);
    li.append(box, text); list.append(li);
  });
  $('emptyChecklist').hidden = report.checklist.length > 0;
  progress();
}
function progress() { $('progress').textContent = report.checklist.length ? `${done.size} of ${report.checklist.length} done` : ''; }
function update() {
  $('msg').textContent = '';
  try {
    report = compareTools(parseTools('before', 'Before'), parseTools('after', 'After'));
    done.clear();
    $('verdict').textContent = `${report.verdict}: ${VERDICT[report.verdict]}`;
    $('verdict').className = 'verdict ' + report.verdict.toLowerCase();
    $('toolCount').textContent = `${report.before} → ${report.after}`;
    $('nBreaking').textContent = report.breaking; $('nWarning').textContent = report.warning; $('nSafe').textContent = report.non;
    $('fAll').textContent = `All (${report.changes.length})`;
    renderRows(); renderChecklist();
    $('results').hidden = false;
    for (const id of ['copyMd', 'exportHtml', 'exportMd']) $(id).disabled = false;
  } catch (error) {
    report = null;
    $('results').hidden = true;
    for (const id of ['copyMd', 'exportHtml', 'exportMd']) $(id).disabled = true;
    $('msg').textContent = error.message;
  }
}
function load(key) {
  const [t, b, a] = PRESETS[key];
  title = t; filter = 'ALL';
  $('before').value = JSON.stringify(b, null, 2);
  $('after').value = JSON.stringify(a, null, 2);
  update();
}
for (const key of Object.keys(PRESETS)) $(key).onclick = () => load(key);
for (const b of document.querySelectorAll('[data-filter]')) b.onclick = () => { filter = b.dataset.filter; renderRows(); };
for (const id of ['before', 'after']) $(id).oninput = () => { title = 'MCP tools/list migration report'; update(); };
$('copyMd').onclick = async () => {
  const text = toMarkdown(report, title);
  try { await navigator.clipboard.writeText(text); $('copyMd').textContent = 'Copied'; }
  catch { $('copyMd').textContent = 'Copy blocked: use Download'; }
  setTimeout(() => { $('copyMd').textContent = 'Copy PR comment'; }, 2000);
};
$('exportMd').onclick = () => download('mcp-migration-pr-comment.md', toMarkdown(report, title), 'text/markdown;charset=utf-8');
$('exportHtml').onclick = () => download('mcp-migration-report.html', toHtml(report, title), 'text/html;charset=utf-8');
$('print').onclick = () => window.print();
$('swap').onclick = () => { [$('before').value, $('after').value] = [$('after').value, $('before').value]; update(); };
load('breaking');
