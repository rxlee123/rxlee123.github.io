'use strict';
const $ = id => document.getElementById(id);
const pretty = value => JSON.stringify(value, null, 2);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const defaults = `{
  "allow": ["read_note", "search_docs"],
  "root": "./notes",
  "deny_paths": ["options.draft"],
  "deny_patterns": ["private/"],
  "max_payload_bytes": 128
}`;
const samples = {
  safe: { name: 'read_note', arguments: { path: 'release.txt' } },
  unknown: { name: 'edit_note', arguments: { path: 'release.txt' } },
  blocked: { name: 'read_note', arguments: { path: 'private/plans.txt' } },
  field: { name: 'search_docs', arguments: { query: 'release', options: { draft: true } } },
  oversize: { name: 'search_docs', arguments: { query: 'release notes '.repeat(8) } }
};

function parse(id) {
  const text = $(id).value;
  const label = id === 'call' ? 'Tool call' : 'Policy';
  let data;
  try { data = JSON.parse(text); }
  catch { throw Error(`${label}: check your JSON syntax, including quotes and commas.`); }
  if (!isObject(data)) throw Error(`${label}: expected a JSON object.`);
  // JSON.parse keeps only the last duplicate. Check decoded keys per object.
  const stack = [];
  for (const [token, key, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}\[\]]/g)) {
    if (token === '{' || token === '[') stack.push(new Set());
    else if (token === '}' || token === ']') stack.pop();
    else if (colon) {
      const keys = stack.at(-1), name = JSON.parse(key);
      if (keys.has(name)) throw Error(`${label}: remove the duplicate key “${name}”.`);
      keys.add(name);
    }
    if (stack.length > 64) throw Error(`${label}: limit nesting to 64 levels.`);
  }
  return data;
}

function readPolicy() {
  const policy = parse('policy');
  const known = ['allow', 'allowed_tools', 'root', 'deny_paths', 'deny_patterns', 'max_payload_bytes'];
  for (const key of Object.keys(policy)) {
    if (!known.includes(key)) throw Error(`Unknown policy field “${key}”. Check the rule names.`);
  }
  if ('allow' in policy && 'allowed_tools' in policy) throw Error('Use only one allowlist.');
  const allow = 'allow' in policy ? policy.allow : policy.allowed_tools;
  if (!Array.isArray(allow) || !allow.every(name => typeof name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(name))) {
    throw Error('Supply allow as an array of tool names (1–128 letters, digits, dots, underscores or hyphens).');
  }
  if ('root' in policy && (typeof policy.root !== 'string' || !policy.root.trim())) throw Error('root must be a non-empty directory name.');
  for (const key of ['deny_paths', 'deny_patterns']) {
    if (key in policy && (!Array.isArray(policy[key]) || !policy[key].every(s => typeof s === 'string' && s.length))) {
      throw Error(`${key} must be an array of non-empty strings.`);
    }
  }
  if (policy.deny_paths?.some(s => s.split('.').includes(''))) throw Error('Use non-empty segments in deny_paths.');
  const limit = policy.max_payload_bytes;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) throw Error('max_payload_bytes must be a non-negative integer.');
  return policy;
}

function readCall() {
  const call = parse('call');
  const envelope = 'method' in call || 'params' in call || 'jsonrpc' in call;
  if (envelope && call.method !== 'tools/call') throw Error('Expected method “tools/call” or bare params.');
  const params = envelope ? call.params : call;
  if (!isObject(params) || typeof params.name !== 'string' || !params.name.trim()) throw Error('Supply a tool name in name or params.name.');
  if ('arguments' in params && !isObject(params.arguments)) throw Error('Tool arguments must be an object.');
  return params;
}

function* fields(object, prefix = []) {
  for (const [key, value] of Object.entries(object)) {
    const path = [...prefix, key];
    yield { path, value };
    if (value !== null && typeof value === 'object') yield* fields(value, path);
  }
}

function evaluate(params, policy) {
  const { name, arguments: args = {} } = params;
  const checks = [];
  const check = (rule, pass, detail) => checks.push({ rule, pass, detail });
  const allowed = (policy.allow ?? policy.allowed_tools).includes(name);
  check('Allowlist', allowed, `${name} is ${allowed ? 'listed' : 'not listed'}.`);
  if ('path' in args) {
    const path = args.path;
    const valid = typeof path === 'string' && !/[\\:\0]/.test(path) && !path.split('/').some(part => ['', '.', '..'].includes(part));
    check('Relative path', valid, valid ? 'Canonical form; file not checked.' : 'Use a relative file path without empty, dot or parent segments, backslashes or colons.');
  }
  const paths = (policy.deny_paths || []).map(path => path.split('.'));
  const patterns = policy.deny_patterns || [];
  let blockedField, blockedText;
  for (const { path, value } of fields(args)) {
    const match = paths.find(parts => parts.length === path.length && parts.every((part, i) => part === '*' || part === path[i]));
    if (match) blockedField ??= `${path.join('.')} matches ${match.join('.')}.`;
    if (typeof value === 'string') {
      const pattern = patterns.find(text => value.includes(text));
      if (pattern) blockedText ??= `${path.join('.')} contains “${pattern}”.`;
    }
  }
  if (paths.length) check('deny_paths', !blockedField, blockedField || 'No blocked field.');
  if (patterns.length) check('deny_patterns', !blockedText, blockedText || 'No blocked text.');
  const bytes = new TextEncoder().encode(JSON.stringify(params)).length;
  const limit = policy.max_payload_bytes;
  check('Payload', limit === undefined || bytes <= limit, `${bytes} bytes · ${limit === undefined ? 'no limit' : `limit ${limit} bytes`}`);
  return checks;
}

let currentPolicy, coreOnly = false;
function renderSnippet() {
  $('core').setAttribute('aria-pressed', String(coreOnly));
  $('full').setAttribute('aria-pressed', String(!coreOnly));
  $('feedback').textContent = '';
  $('format').textContent = coreOnly
    ? 'Core accepts only allow and root. The argument filters and byte cap are omitted. Set root to an existing local directory.'
    : 'Simulator only. Core and the manifest audit server do not enforce deny_paths, deny_patterns or max_payload_bytes.';
  const policy = currentPolicy;
  $('snippet').textContent = !policy ? '' : pretty(coreOnly ? { allow: policy.allow ?? policy.allowed_tools, root: policy.root ?? '.' } : policy);
  $('copyPolicy').disabled = !policy;
}

function showDecision() {
  $('checks').replaceChildren();
  currentPolicy = null;
  try {
    const params = readCall();
    currentPolicy = readPolicy();
    const checks = evaluate(params, currentPolicy);
    const failed = checks.find(check => !check.pass);
    $('verdict').className = failed ? 'verdict breaking' : 'verdict';
    $('verdict').textContent = failed ? `DENY — ${failed.rule}: ${failed.detail}` : `ALLOW — ${params.name} passed all ${checks.length} checks.`;
    for (const { rule, pass, detail } of checks) {
      const row = $('checks').insertRow();
      row.insertCell().textContent = rule;
      const status = document.createElement('span');
      status.className = `sev-badge ${pass ? 'safe' : 'breaking'}`;
      status.textContent = pass ? 'PASS' : 'FAIL';
      row.insertCell().append(status, ' ', detail);
    }
  } catch (error) {
    currentPolicy = null;
    $('verdict').className = 'verdict warning';
    $('verdict').textContent = `Not evaluated — ${error.message}`;
  }
  renderSnippet();
}

for (const [id, params] of Object.entries(samples)) {
  $(id).onclick = () => { $('call').value = pretty(params); showDecision(); };
}
$('reset').onclick = () => { $('policy').value = defaults; showDecision(); };
for (const id of ['call', 'policy']) $(id).oninput = showDecision;
$('evaluate').onclick = () => { showDecision(); $('verdict').scrollIntoView({ block: 'nearest' }); };
for (const id of ['core', 'full']) $(id).onclick = () => { coreOnly = id === 'core'; renderSnippet(); };
$('copyPolicy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('snippet').textContent);
    $('feedback').textContent = 'Copied JSON.';
  } catch {
    const range = document.createRange();
    range.selectNodeContents($('snippet'));
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    $('feedback').textContent = 'Clipboard unavailable. Copy the selected JSON manually.';
  }
};
$('policy').value = defaults;
$('safe').click();
