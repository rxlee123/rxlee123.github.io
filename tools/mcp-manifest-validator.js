'use strict';
const $ = id => document.getElementById(id);
const registryTemplate = { name: 'io.github.example/weather-mcp', version: '1.0.0', description: 'Weather information MCP server', packages: [{ registryType: 'oci', identifier: 'ghcr.io/example/weather-mcp:1.0.0', transport: { type: 'stdio' } }] };
const clientTemplate = { mcpServers: { 'weather-mcp': { command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/example/weather-mcp:1.0.0'] } } };
const samples = {
  valid: ['registry', registryTemplate],
  broken: ['registry', { name: 'weather-mcp', packages: [{ registryType: 'oci', identifier: 'ghcr.io/example/weather-mcp:latest', transport: { type: 'http', url: 'http://localhost:8000' } }] }],
  leaky: ['client', { mcpServers: { 'weather-mcp': { command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/example/weather-mcp:latest'], env: { API_KEY: 'sk-example-secret-token', GITHUB_TOKEN: 'ghp_exampletoken123456789' } } } }]
};
let mode = 'registry', current = {}, sourceData = null;
const text = value => JSON.stringify(value, null, 2);
function add(items, severity, field, message) { items.push({ severity, field, message }); }
function validateRegistry(data) {
  const out = [];
  if (typeof data.name !== 'string' || !data.name.trim()) add(out, 'ERROR', 'name', 'Required non-empty package name is missing.');
  if (typeof data.version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(data.version)) add(out, 'ERROR', 'version', 'Required semantic version (for example 1.2.3) is missing or invalid.');
  if (!Array.isArray(data.packages) || data.packages.length === 0) add(out, 'ERROR', 'packages', 'At least one package entry is required.');
  (Array.isArray(data.packages) ? data.packages : []).forEach((pkg, i) => {
    const p = `packages[${i}]`;
    if (!pkg || typeof pkg !== 'object') { add(out, 'ERROR', p, 'Package entry must be an object.'); return; }
    if (!pkg.registryType) add(out, 'ERROR', `${p}.registryType`, 'Registry type is missing.');
    if (typeof pkg.identifier !== 'string' || !pkg.identifier) add(out, 'ERROR', `${p}.identifier`, 'Package identifier is missing.');
    if (typeof pkg.identifier === 'string' && /(?:^|:)latest(?:$|\s)/i.test(pkg.identifier)) add(out, 'WARN', `${p}.identifier`, 'Avoid the mutable :latest tag; pin an explicit version or digest.');
    if (!pkg.transport || !['stdio', 'http', 'sse', 'streamable-http'].includes(pkg.transport.type)) add(out, 'ERROR', `${p}.transport.type`, 'Transport must declare stdio or HTTP (streamable-http).');
    if (pkg.transport?.type === 'stdio' && pkg.transport.url) add(out, 'ERROR', `${p}.transport.url`, 'stdio transport must not define a URL.');
    if (['http', 'sse', 'streamable-http'].includes(pkg.transport?.type) && (!pkg.transport.url || !/^https:\/\//i.test(pkg.transport.url))) add(out, 'ERROR', `${p}.transport.url`, 'HTTP transport needs an https:// URL.');
    if (pkg.transport?.type && !['stdio', 'http', 'sse', 'streamable-http'].includes(pkg.transport.type)) add(out, 'ERROR', `${p}.transport.type`, 'Unsupported transport type.');
  });
  if (!out.length) add(out, 'PASS', 'manifest', 'Required registry fields and transport look good.');
  return out;
}
function validateClient(data) {
  const out = [], servers = data.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers) || !Object.keys(servers).length) { add(out, 'ERROR', 'mcpServers', 'Expected a non-empty mcpServers object.'); return out; }
  const serialized = JSON.stringify(data);
  if (/(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{12,})/.test(serialized)) add(out, 'ERROR', 'mcpServers.*.env', 'Hardcoded credential-like value detected (OpenAI, GitHub, or AWS pattern). Replace it with an environment variable reference and rotate exposed credentials.');
  for (const [name, cfg] of Object.entries(servers)) {
    const base = `mcpServers.${name}`;
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { add(out, 'ERROR', base, 'Server entry must be an object.'); continue; }
    if (typeof cfg.command === 'string') {
      if (!cfg.command.trim()) add(out, 'ERROR', `${base}.command`, 'stdio command cannot be empty.');
      if ('url' in cfg) add(out, 'ERROR', `${base}.url`, 'stdio config should not include an HTTP URL.');
      if (cfg.args !== undefined && (!Array.isArray(cfg.args) || !cfg.args.every(a => typeof a === 'string'))) add(out, 'ERROR', `${base}.args`, 'stdio args must be an array of strings.');
    } else if (typeof cfg.url === 'string') {
      if (!/^https:\/\//i.test(cfg.url)) add(out, 'ERROR', `${base}.url`, 'HTTP transport URL must use https://.');
      if ('command' in cfg || 'args' in cfg) add(out, 'ERROR', base, 'Do not mix HTTP url with stdio command/args fields.');
    } else add(out, 'ERROR', base, 'Provide a stdio command or HTTP url.');
    const joined = `${cfg.command || ''} ${(cfg.args || []).join(' ')}`;
    if (/(?:^|\s)[\w./-]+:[\s]*latest(?:\s|$)/i.test(joined)) add(out, 'WARN', `${base}.args`, 'Docker image uses mutable :latest; pin an explicit version or digest.');
    if (cfg.env && typeof cfg.env === 'object') for (const [key, value] of Object.entries(cfg.env)) {
      if (typeof value === 'string' && /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{12,})/.test(value)) add(out, 'ERROR', `${base}.env.${key}`, 'Hardcoded secret pattern detected. Use a local environment variable reference and rotate exposed credentials.');
    }
    if (cfg.env && typeof cfg.env !== 'object') add(out, 'ERROR', `${base}.env`, 'env must be an object.');
  }
  if (!out.length) add(out, 'PASS', 'mcpServers', 'Client server entries use recognizable transport fields with no common secret patterns.');
  return out;
}
function lineFor(field) {
  const key = field.split(/[.\[]/).pop().replace(/\]$/, '');
  const lines = $('source').value.split('\n');
  const idx = lines.findIndex(line => line.includes(`"${key}"`));
  return idx < 0 ? '—' : `line ${idx + 1}`;
}
function safeJSON(data) {
  if (!data || typeof data !== 'object') return text(mode === 'registry' ? registryTemplate : clientTemplate);
  const clone = JSON.parse(JSON.stringify(data));
  const scrub = value => {
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, scrub(v)]));
    if (typeof value === 'string' && /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{12,})/.test(value)) return '${REPLACE_WITH_ENVIRONMENT_VARIABLE}';
    return value;
  };
  return text(scrub(clone));
}
function render() {
  const tbody = $('diagnostics'); tbody.replaceChildren();
  try {
    sourceData = JSON.parse($('source').value);
    if (!sourceData || typeof sourceData !== 'object' || Array.isArray(sourceData)) throw new Error('Top-level JSON value must be an object.');
    current = sourceData;
    const findings = mode === 'registry' ? validateRegistry(sourceData) : validateClient(sourceData);
    for (const finding of findings) {
      const row = tbody.insertRow(), badge = document.createElement('span');
      badge.className = `sev-badge ${finding.severity === 'ERROR' ? 'breaking' : finding.severity === 'WARN' ? 'warning' : 'safe'}`;
      badge.textContent = finding.severity; row.insertCell().append(badge);
      row.insertCell().textContent = `${finding.field} · ${lineFor(finding.field)}`;
      row.insertCell().textContent = finding.message;
    }
    const errors = findings.filter(x => x.severity === 'ERROR').length, warnings = findings.filter(x => x.severity === 'WARN').length;
    $('summary').className = `verdict ${errors ? 'breaking' : warnings ? 'warning' : ''}`;
    $('summary').textContent = errors ? `${errors} error${errors === 1 ? '' : 's'} · ${warnings} warning${warnings === 1 ? '' : 's'}` : warnings ? `No errors · ${warnings} warning${warnings === 1 ? '' : 's'}` : 'PASS — no common issues found.';
    $('report').textContent = safeJSON(sourceData);
  } catch (error) {
    sourceData = null; $('summary').className = 'verdict breaking'; $('summary').textContent = `ERROR · ${error.message}`;
    add([{severity:'ERROR', field:'JSON', message:error.message}], 'ERROR', 'JSON', error.message);
    const row = tbody.insertRow(), badge = document.createElement('span'); badge.className = 'sev-badge breaking'; badge.textContent = 'ERROR'; row.insertCell().append(badge); row.insertCell().textContent = 'JSON'; row.insertCell().textContent = error.message;
    $('report').textContent = mode === 'registry' ? text(registryTemplate) : text(clientTemplate);
  }
}
function setMode(next) { mode = next; $('registryMode').setAttribute('aria-pressed', String(mode === 'registry')); $('clientMode').setAttribute('aria-pressed', String(mode === 'client')); $('source').value = text(mode === 'registry' ? registryTemplate : clientTemplate); render(); }
$('registryMode').onclick = () => setMode('registry'); $('clientMode').onclick = () => setMode('client');
$('validSample').onclick = () => { setMode(samples.valid[0]); $('source').value = text(samples.valid[1]); render(); };
$('brokenSample').onclick = () => { setMode(samples.broken[0]); $('source').value = text(samples.broken[1]); render(); };
$('leakySample').onclick = () => { setMode(samples.leaky[0]); $('source').value = text(samples.leaky[1]); render(); };
$('source').oninput = render; $('validate').onclick = render;
async function copy(value, message) { try { await navigator.clipboard.writeText(value); $('feedback').textContent = message; } catch { const fallback = document.createElement('textarea'); fallback.value = value; fallback.setAttribute('readonly', ''); fallback.style.position = 'fixed'; fallback.style.opacity = '0'; document.body.append(fallback); fallback.select(); const copied = document.execCommand('copy'); fallback.remove(); $('feedback').textContent = copied ? message : 'Clipboard unavailable; select and copy the text manually.'; } }
$('copyTemplate').onclick = () => copy(text(mode === 'registry' ? registryTemplate : clientTemplate), 'Safe template copied.');
$('copyReport').onclick = () => copy($('report').textContent, 'JSON report copied.');
$('source').value = text(registryTemplate); render();
