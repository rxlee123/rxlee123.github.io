/* build: 2026-12-14 */
// Agent CI config builder — generates .github/workflows/agent-ci.yml and .mcp.json locally.
(function () {
  "use strict";

  var GH = "rxlee123";

  var GATES = [
    { key: "agent-eval", label: "Agent eval regression gate", action: "agent-eval-action",
      inputs: [["baseline", "evals/agent/baseline.json"], ["candidate", "evals/agent/candidate.json"], ["min-pass-rate", "0.95"], ["max-p95-latency-ms", "4000"]] },
    { key: "llm-cost", label: "LLM token budget & retry-storm gate", action: "llm-cost-gate-action",
      inputs: [["trace-file", "traces/ci-sample.jsonl"], ["max-total-cost-usd", "1.50"], ["max-retry-ratio", "0.20"]] },
    { key: "rag-eval", label: "RAG Recall/MRR/nDCG gate", action: "rag-eval-action",
      inputs: [["eval-file", "evals/rag/run.jsonl"], ["top-k", "5"], ["min-recall-at-k", "0.90"], ["min-mrr", "0.70"]] },
    { key: "mcp-lint", label: "MCP contract lint", action: "mcp-contract-lint-action",
      inputs: [["manifest-file", "contracts/tools.json"], ["strict-descriptions", "true"]] },
    { key: "prompt-diff", label: "Prompt diff structured-output gate", action: "prompt-diff-action",
      inputs: [["base-prompt", "prompts/base.md"], ["candidate-prompt", "prompts/candidate.md"], ["base-schema", "schemas/base.json"], ["candidate-schema", "schemas/candidate.json"], ["sample-output", "fixtures/sample.json"]] },
    { key: "agent-trace", label: "Agent trace loop & latency gate", action: "agent-trace-action",
      inputs: [["trace-file", "traces/agent.jsonl"], ["max-span-ms", "8000"], ["max-repeats", "3"]] }
  ];

  var SERVERS = [
    { key: "agent-ci", name: "agent-ci", label: "Agent CI MCP Server",
      registry: "io.github." + GH + "/agent-ci-mcp-server", image: "ghcr.io/" + GH + "/agent-ci-mcp-server:1.0.3" },
    { key: "mcp-guard", name: "mcp-guard", label: "MCP Guard MCP Server",
      registry: "io.github." + GH + "/mcp-guard-mcp-server", image: "ghcr.io/" + GH + "/mcp-guard-mcp-server:1.0.2" },
    { key: "rag-eval", name: "rag-eval", label: "RAG Eval MCP Server",
      registry: "io.github." + GH + "/rag-eval-mcp-server", image: "ghcr.io/" + GH + "/rag-eval-mcp-server:1.0.3" },
    { key: "mcp-migration-report", name: "mcp-migration-report", label: "MCP Migration Report",
      registry: "io.github." + GH + "/mcp-migration-report", image: "ghcr.io/" + GH + "/mcp-migration-report:1.0.5" },
    { key: "repomemguard", name: "repomemguard", label: "RepoMemGuard",
      registry: "io.github." + GH + "/repomemguard", image: "ghcr.io/" + GH + "/repomemguard:1.0.4" },
    { key: "llm-cost", name: "llm-cost", label: "LLM Cost MCP Server",
      registry: "io.github." + GH + "/llm-cost-mcp-server", image: "ghcr.io/" + GH + "/llm-cost-mcp-server:1.0.3" },
    { key: "prompt-diff", name: "prompt-diff", label: "Prompt Diff MCP Server",
      registry: "io.github." + GH + "/prompt-diff-mcp-server", image: "ghcr.io/" + GH + "/prompt-diff-mcp-server:1.0.2" },
    { key: "agent-trace", name: "agent-trace", label: "Agent Trace MCP Server",
      registry: "io.github." + GH + "/agent-trace-mcp-server", image: "ghcr.io/" + GH + "/agent-trace-mcp-server:1.0.4" },
    { key: "mcp-server-starter", name: "mcp-server-starter", label: "MCP Server Starter Core",
      registry: "io.github." + GH + "/mcp-server-starter-core", image: "ghcr.io/" + GH + "/mcp-server-starter-core:1.0.5" },
    { key: "agent-eval", name: "agent-eval", label: "Agent Eval MCP Server",
      registry: "io.github." + GH + "/agent-eval-mcp-server", image: "ghcr.io/" + GH + "/agent-eval-mcp-server:1.0.5" }
  ];

  var PRESETS = {
    "preset-full": { python: "3.12", branches: "main, release/**", gates: ["agent-eval", "llm-cost", "rag-eval", "mcp-lint", "prompt-diff", "agent-trace"], servers: ["agent-ci", "mcp-guard", "rag-eval", "mcp-migration-report", "repomemguard", "llm-cost", "prompt-diff", "agent-trace", "mcp-server-starter", "agent-eval"] },
    "preset-security": { python: "3.11", branches: "main", gates: ["mcp-lint", "llm-cost", "agent-trace"], servers: ["mcp-guard", "agent-ci"] },
    "preset-rag": { python: "3.13", branches: "main", gates: ["rag-eval", "prompt-diff"], servers: ["rag-eval"] }
  };

  var $ = function (id) { return document.getElementById(id); };
  var workflow = "";
  var mcpJson = "";

  function branchList() {
    var seen = {};
    return $("branches").value.split(/[\s,]+/).map(function (b) {
      return b.replace(/^[\/\s]+|[\/\s]+$/g, "").replace(/["'\\]/g, "");
    }).filter(function (b) {
      if (!b || seen[b]) return false;
      seen[b] = true;
      return true;
    });
  }

  function quoted(list) {
    return list.map(function (v) { return '"' + v + '"'; }).join(", ");
  }

  function jsonServers(servers) {
    var body = servers.map(function (s) {
      return '    "' + s.name + '": { "command": "docker", "args": ["run", "-i", "--rm", "' + s.image + '"] }';
    });
    return '{\n  "mcpServers": {\n' + body.join(",\n") + "\n  }\n}";
  }

  function buildWorkflow(py, branches, gates, servers) {
    var y = [
      "# .github/workflows/agent-ci.yml",
      "# Generated in the RannyX Agent CI Config Builder — edit the fixture paths to match your repository.",
      "name: Agent CI",
      "on:",
      "  push:",
      "    branches: [" + quoted(branches) + "]",
      "  pull_request:",
      "    branches: [" + quoted(branches) + "]",
      "permissions:",
      "  contents: read",
      "concurrency:",
      "  group: agent-ci-${{ github.ref }}",
      "  cancel-in-progress: true",
      "jobs:",
      "  agent-ci:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v5",
      "      - uses: actions/setup-python@v5",
      "        with:",
      '          python-version: "' + py + '"'
    ];
    gates.forEach(function (g) {
      y.push("      - name: " + g.label);
      y.push("        uses: " + GH + "/" + g.action + "@v1");
      y.push("        with:");
      g.inputs.forEach(function (pair) {
        y.push("          " + pair[0] + ": '" + pair[1] + "'");
      });
    });
    if (servers.length) {
      y.push("      # Commit the .mcp.json generated below next to this workflow.");
      y.push("      - name: Validate .mcp.json");
      y.push("        run: python -m json.tool .mcp.json > /dev/null");
    }
    return y.join("\n");
  }

  function disabled(on) {
    ["copy", "dlYml", "copyMcp", "dlJson"].forEach(function (id) { $(id).disabled = on; });
  }

  function render() {
    var py = $("python").value;
    var branches = branchList();
    var gates = GATES.filter(function (g) { return $("g-" + g.key).checked; });
    var servers = SERVERS.filter(function (s) { return $("s-" + s.key).checked; });
    mcpJson = jsonServers(servers);
    var invalid = branches.length === 0;
    workflow = buildWorkflow(py, invalid ? ["main"] : branches, gates, servers);
    $("yaml").textContent = workflow;
    $("mcp").textContent = mcpJson;
    $("msg").textContent = invalid ? "Add at least one trigger branch." : "";
    disabled(invalid);
    $("summary").textContent = (invalid ? "Preview uses main until you add a branch. " : "") +
      gates.length + " of " + GATES.length + " CI gates · " +
      servers.length + " of " + SERVERS.length + " MCP servers · " +
      "Python " + py + " · " + branches.length + " trigger branch" + (branches.length === 1 ? "" : "es");
  }

  function apply(name) {
    var p = PRESETS[name];
    if (!p) return;
    $("python").value = p.python;
    $("branches").value = p.branches;
    GATES.forEach(function (g) { $("g-" + g.key).checked = p.gates.indexOf(g.key) !== -1; });
    SERVERS.forEach(function (s) { $("s-" + s.key).checked = p.servers.indexOf(s.key) !== -1; });
    render();
  }

  function download(filename, text, type) {
    var link = document.createElement("a");
    link.download = filename;
    link.href = URL.createObjectURL(new Blob([text], { type: type }));
    link.click();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
  }

  function wireCopy(id, get, label) {
    $(id).addEventListener("click", function () {
      var b = this;
      function done(ok) { b.textContent = ok ? "Copied" : "Select and copy"; setTimeout(function () { b.textContent = label; }, 1500); }
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(get()).then(function () { done(true); }, function () { done(false); });
      } else { done(false); }
    });
  }

  $("form").addEventListener("input", render);
  $("form").addEventListener("submit", function (e) { e.preventDefault(); });
  Object.keys(PRESETS).forEach(function (id) {
    $(id).addEventListener("click", function () { apply(id); });
  });
  $("dlYml").addEventListener("click", function () { download("agent-ci.yml", workflow, "text/yaml;charset=utf-8"); });
  $("dlJson").addEventListener("click", function () { download("mcp.json", mcpJson, "application/json;charset=utf-8"); });
  wireCopy("copy", function () { return workflow; }, "Copy YAML");
  wireCopy("copyMcp", function () { return mcpJson; }, "Copy .mcp.json");

  apply("preset-full");
})();
