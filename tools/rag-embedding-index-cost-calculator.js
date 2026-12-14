(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const fields = [...document.querySelectorAll('.fields input, .fields select')];
  // Documents, chunks/doc, tokens/chunk, dimensions, precision, HNSW factor,
  // price per million, churn %, queries/month and tokens/query.
  const presets = {
    startup: [10000, 5, 500, 1536, 'float32', 1.6, .02, 5, 100000, 32],
    enterprise: [400000, 5, 750, 1536, 'float32', 1.6, .13, 8, 2000000, 64],
    scale: [1000000, 10, 600, 768, 'int8', 1.6, .02, 10, 10000000, 32]
  };
  const bytes = {float32: 4, float16: 2, int8: 1, binary: .125};
  const fmt = n => n.toLocaleString('en-US', {maximumFractionDigits: 4});
  const dollars = n => n > 0 && n < .000001 ? '<$0.000001' : n.toLocaleString('en-US', {style:'currency', currency:'USD', maximumFractionDigits:6});
  const storage = n => n < 100 ? `${fmt(n)} B` : `${fmt(n / 1e6)} MB / ${fmt(n / 1e9)} GB`;
  let format = 'Markdown';

  function estimate(v) {
    const vectors = Math.ceil(v.document_count * v.avg_chunks_per_doc);
    const width = bytes[v.quantization];
    const raw = vectors * v.embedding_dimensions * width;
    const ram = raw * v.hnsw_overhead_multiplier;
    const rate = v.embedding_price_per_1m_tokens_usd / 1e6;
    const initial = vectors * v.avg_tokens_per_chunk * rate;
    const reindex = initial * v.monthly_churn_pct / 100;
    const queries = v.monthly_queries * v.tokens_per_query * rate;
    const target = Math.ceil(ram * 1.3 / 1e9);
    const node = [4, 8, 16, 32, 64, 128].find(size => size >= target);
    return {
      vector_count: vectors, raw_vector_bytes: raw, hnsw_ram_bytes: ram,
      ram_savings_pct: (1 - width / 4) * 100,
      initial_usd: initial, monthly_reindex_usd: reindex,
      monthly_queries_usd: queries, monthly_total_usd: reindex + queries,
      sizing: node ? `Benchmark a ${node} GB single node.` : `Consider sharding across at least ${Math.ceil(target / 128)} × 128 GB nodes.`
    };
  }

  function update() {
    $('feedback').textContent = $('report').value = '';
    const bad = fields.find(field => !field.validity.valid);
    $('error').textContent = bad ? `${bad.labels[0].firstChild.textContent}: ${bad.validationMessage}` : '';
    $('results').hidden = $('copySizing').disabled = !!bad;
    if (bad) return;
    const inputs = Object.fromEntries(fields.map(f => [f.id, f.id === 'quantization' ? f.value : Number(f.value)]));
    const r = estimate(inputs);
    const metrics = {
      vectors: fmt(r.vector_count), raw: storage(r.raw_vector_bytes), ram: storage(r.hnsw_ram_bytes),
      savings: `${fmt(r.ram_savings_pct)}%`, initial: dollars(r.initial_usd),
      monthly: dollars(r.monthly_total_usd), reindex: dollars(r.monthly_reindex_usd), queries: dollars(r.monthly_queries_usd)
    };
    for (const [id, value] of Object.entries(metrics)) $(id).textContent = value;
    $('tier').textContent = r.sizing;
    $('share').style.width = `${100 - r.ram_savings_pct}%`;
    const assumptions = $('assumptions').textContent;
    const lines = [...document.querySelectorAll('.result')].map(el => `- ${el.firstElementChild.textContent}: ${el.lastElementChild.textContent}`);
    $('report').value = format === 'JSON' ? JSON.stringify({inputs, results:r, assumptions}, null, 2) :
      ['# RAG vector index sizing', '', ...lines, '', r.sizing, '', assumptions, '', '## Inputs',
        ...Object.entries(inputs).map(([key, value]) => `- ${key.replaceAll('_',' ')}: ${value}`)].join('\n');
  }

  function load(values) {
    fields.forEach((field, i) => field.value = values[i]);
    update();
  }
  for (const field of fields) field.addEventListener('input', update);
  for (const [id, values] of Object.entries(presets)) $(id).onclick = () => load(values);
  $('markdown').onclick = () => { format = 'Markdown'; update(); };
  $('json').onclick = () => { format = 'JSON'; update(); };
  $('copySizing').onclick = async () => {
    const report = $('report'), text = report.value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (text === report.value) $('feedback').textContent = 'Copied.';
    } catch {
      if (text !== report.value) return;
      report.focus();
      report.select();
      $('feedback').textContent = 'Report selected for manual copying.';
    }
  };
  $('reset').onclick = () => { format = 'Markdown'; load(presets.startup); };
  $('reset').click();
})();
