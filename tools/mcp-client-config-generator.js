(() => {
  'use strict';
  const images = {
    'agent-ci': 'ghcr.io/rxlee123/agent-ci-mcp-server:1.0.3',
    'mcp-guard': 'ghcr.io/rxlee123/mcp-guard-mcp-server:1.0.2',
    'rag-eval': 'ghcr.io/rxlee123/rag-eval-mcp-server:1.0.3',
    'mcp-migration-report': 'ghcr.io/rxlee123/mcp-migration-report:1.0.5',
    repomemguard: 'ghcr.io/rxlee123/repomemguard:1.0.4',
    'llm-cost': 'ghcr.io/rxlee123/llm-cost-mcp-server:1.0.3',
    'prompt-diff': 'ghcr.io/rxlee123/prompt-diff-mcp-server:1.0.2',
    'agent-trace': 'ghcr.io/rxlee123/agent-trace-mcp-server:1.0.4',
    'mcp-server-starter': 'ghcr.io/rxlee123/mcp-server-starter-core:1.0.5',
    'agent-eval': 'ghcr.io/rxlee123/agent-eval-mcp-server:1.0.5',
  };
  const clients = {
    claude: ['claude_desktop_config.json', 'Claude Desktop → Settings → Developer → Edit Config.'],
    cursor: ['.cursor/mcp.json', 'Save relative to your Cursor project root.'],
    vscode: ['.vscode/mcp.json', 'Save in your workspace. VS Code reads “servers”, not “mcpServers”.'],
    windsurf: ['mcp_config.json', 'Open the raw MCP configuration in Windsurf under ~/.codeium/windsurf/.'],
    cline: ['cline_mcp_settings.json', 'In Cline, open MCP Servers → Configure MCP Servers.'],
  };
  const $ = id => document.getElementById(id);
  const output = $('json');
  const boxes = Object.entries(images).map(([name, image]) => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.defaultChecked = true;
    box.value = name;
    const version = document.createElement('span');
    version.textContent = image.split(':')[1];
    label.title = image;
    label.append(box, name, version);
    $('presets').append(label);
    return box;
  });

  function stdio(client, command, args, env = {}) {
    const entry = {command, args};
    if (client === 'vscode' || client === 'cline') entry.type = 'stdio';
    if (Object.keys(env).length) entry.env = env;
    return entry;
  }

  function remote(client) {
    const url = $('url').value.trim();
    if (!/^https?:\/\/[^/\s]/i.test(url) || /[\s\\]/.test(url) || !URL.canParse(url)) {
      throw new Error('Enter a complete endpoint URL, such as https://example.org/mcp.');
    }
    const endpoint = new URL(url);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (endpoint.username || endpoint.password || endpoint.hash || (endpoint.protocol === 'http:' && !local)) {
      throw new Error('Use HTTPS or localhost HTTP without login details or fragments.');
    }
    switch (client) {
      case 'claude': return stdio(client, 'mcp-remote', [url]);
      case 'windsurf': return {serverUrl: url};
      case 'cline': return {type: 'streamableHttp', url};
      case 'vscode': return {type: 'http', url};
      case 'cursor': return {url};
    }
  }

  function environment() {
    const env = Object.create(null);
    for (const line of $('env').value.split('\n')) {
      if (!line.trim()) continue;
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (!match || match[1] in env) throw new Error('Use a unique NAME=value on each environment line.');
      env[match[1]] = match[2];
    }
    return env;
  }

  function looksSensitive(line) {
    const split = line.indexOf('=');
    if (split < 1) return false;
    const key = line.slice(0, split);
    const value = line.slice(split + 1).trim();
    if (!value || /^\$\{[\w:.-]+\}$/.test(value)) return false;
    return /key|token|secret|pass(word|wd)?|auth|credential|cookie|session/i.test(key) ||
      /^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|Bearer\s|-----BEGIN .*PRIVATE KEY|[\w+/=-]{32,})/i.test(value);
  }

  function render() {
    const client = $('client').value;
    const enabled = $('custom').checked;
    const http = $('transport').value === 'http';
    const selected = boxes.filter(box => box.checked);
    $('toggle').textContent = selected.length === boxes.length ? 'Clear all' : 'Select all';
    $('customFields').hidden = !enabled;
    $('stdio').hidden = http;
    $('http').hidden = !http;
    $('bridge').hidden = client !== 'claude';
    $('warning').textContent = enabled && !http && $('env').value.split('\n').some(looksSensitive)
      ? 'Possible plaintext secret. Replace it before copying or saving. JSON includes the value as typed.' : '';
    [$('path').textContent, $('hint').textContent] = clients[client];
    $('feedback').textContent = '';
    $('error').textContent = '';
    const servers = Object.create(null);
    try {
      for (const {value: name} of selected) {
        servers[name] = stdio(client, 'docker', ['run', '-i', '--rm', images[name]]);
      }
      if (enabled) {
        const name = $('name').value.trim();
        if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(name) || name in servers || name in Object.prototype) {
          throw new Error('Use a unique server name starting with a letter or digit. Dots, dashes and underscores are allowed.');
        }
        if (http) servers[name] = remote(client);
        else {
          const command = $('command').value.trim();
          if (!command) throw new Error('Enter an executable name or path for the command.');
          servers[name] = stdio(client, command, $('args').value.split('\n').filter(Boolean), environment());
        }
      }
      const count = Object.keys(servers).length;
      if (!count) throw new Error('Select a Docker server or add a custom server.');
      $('count').textContent = `${count} server${count === 1 ? '' : 's'}`;
      output.value = JSON.stringify({[client === 'vscode' ? 'servers' : 'mcpServers']: servers}, null, 2);
    } catch (error) {
      $('error').textContent = error.message;
      $('count').textContent = 'Check settings';
      output.value = '';
    }
    $('copyJson').disabled = $('download').disabled = !output.value;
  }

  $('builder').addEventListener('input', render);
  $('toggle').onclick = () => {
    const select = boxes.some(box => !box.checked);
    boxes.forEach(box => { box.checked = select; });
    render();
  };
  $('reset').onclick = () => {
    HTMLFormElement.prototype.reset.call($('builder'));
    render();
    $('client').focus();
  };
  $('copyJson').onclick = async () => {
    const text = output.value;
    try {
      await navigator.clipboard.writeText(text);
      if (output.value === text) $('feedback').textContent = 'JSON copied.';
    } catch {
      output.focus();
      output.select();
      $('feedback').textContent = 'JSON selected. Use Copy or press Ctrl+C / ⌘C.';
    }
  };
  $('download').onclick = () => {
    const link = document.createElement('a');
    link.download = $('path').textContent.split('/').pop();
    link.href = URL.createObjectURL(new Blob([output.value], {type: 'application/json'}));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    $('feedback').textContent = `Requested download: ${link.download}`;
  };
  render();
})();
