(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const samples = {
    api: {
      strategy: 'fixed', size: 220, overlap: 40, k: 3, window: 512,
      text: `# Catalog API v2

GET /v2/products returns products in ascending order of creation time. Set limit to an integer from 1 to 100. The default page contains 25 products. Archived products are hidden unless include_archived is true.

## Cursor pagination

Each response contains an items array and a next_cursor field. To fetch the next page, pass that value as the cursor query parameter. Keep all other filters unchanged. A null cursor means you have reached the last page.

## Rate limits

Each workspace can make 600 requests per minute. A 429 response includes a Retry-After header in seconds. Wait for the full interval before retrying the same page. If the cursor expires, restart from page one and deduplicate by product ID.

## Conditional reads

Save the ETag on successful reads. Send it in If-None-Match to check whether a product has changed. A 304 response has no body, so reuse your cached representation.`
    },
    policy: {
      strategy: 'paragraph', size: 345, overlap: 0, k: 4, window: 1024,
      text: `# Records retention handbook

## Scope

This policy covers customer correspondence, support tickets and related attachments. It applies to permanent staff and contractors who work with service records.

## Retention schedule

Keep closed support cases for 18 months after resolution. Reopening a case resets the retention clock. Store financial correspondence separately and follow the finance team's seven-year retention schedule.

## Exceptions

A legal hold suspends deletion for all records in scope. Only the records officer may lift a hold. Document the release date and recalculate the disposal date before resuming normal retention.

## Quarterly review

At the end of each quarter, team leads must review overdue records and report outstanding holds. The records officer records the review date, the number of cases checked and the action taken for each exception.`
    },
    code: {
      strategy: 'heading', size: 215, overlap: 25, k: 5, window: 512,
      text: `# Combining ranked search results

The catalog has two indexes, one for titles and one for body text. Combine them by rank rather than comparing raw scores.

## Reciprocal rank fusion

\`\`\`python
from collections import defaultdict

def fuse(rankings, limit=5, bias=60):
    scores = defaultdict(float)
    for ranking in rankings:
        for rank, doc_id in enumerate(ranking, start=1):
            scores[doc_id] += 1 / (bias + rank)
    return sorted(scores, key=scores.get, reverse=True)[:limit]
\`\`\`

## Example

\`\`\`python
by_title = ['guide', 'faq', 'api']
by_body = ['api', 'guide', 'terms']
assert fuse([by_title, by_body], limit=1) == ['guide']
\`\`\`

## Ties

The sort is stable. For equal scores, the first document encountered wins. Pass the title ranking first to make the tie break deterministic.`
    }
  };

  // Index boundaries once in Unicode code points, including fenced lines. Each
  // flag describes a cut immediately before the character at that offset.
  function boundaries(text, chars) {
    const flags = {};
    for (const name of ['sentence', 'paragraph', 'heading', 'code']) {
      flags[name] = new Uint8Array(chars.length + 1);
    }
    let offset = 0, fence = '';
    for (const line of text.split('\n')) {
      const end = offset + Array.from(line).length;
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (fence || marker) {
        const closing = fence && marker?.startsWith(fence) && line.trim() === marker;
        flags.code.fill(1, offset + (fence ? 0 : 1), end + (closing ? 0 : 1));
        fence = closing ? '' : fence || marker;
      } else if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) {
        flags.heading[offset] = 1;
      } else if (!line.trim() && offset && end < chars.length) {
        flags.paragraph[end + 1] = 1;
      }
      offset = end + 1;
    }
    for (let i = 1; i < chars.length; i++) {
      if (flags.code[i]) continue;
      const prev = chars[i - 1];
      if ((/[.!?]/.test(prev) && /\s/.test(chars[i])) || /[。！？]/.test(prev) ||
          (flags.sentence[i - 1] && /\s/.test(prev))) flags.sentence[i] = 1;
    }
    return flags;
  }

  function split(text, chars, config) {
    const { strategy, chunk_size: size, chunk_overlap: overlap } = config;
    const flags = boundaries(text, chars);
    const chunks = [];
    let start = 0, covered = 0, volume = 0;
    while (covered < chars.length) {
      const limit = Math.min(start + size, chars.length);
      let end = limit;
      if (strategy !== 'fixed' && limit < chars.length) {
        // Never accept a boundary already included in the preceding chunk.
        const floor = Math.max(covered, start + overlap);
        while (end > floor && !flags[strategy][end]) end--;
        if (end <= floor) end = limit;
      }
      const length = end - start;
      volume += length;
      if (chunks.length >= 2000 || volume > 1000000) return null;
      let warning = '';
      if (end < chars.length) {
        if (flags.code[end]) warning = 'Code-block split';
        else if (!flags.sentence[end] && !flags.paragraph[end] && !flags.heading[end] && chars[end - 1] !== '\n') warning = 'Mid-sentence split';
      }
      chunks.push({ start, end, length, overlap: covered - start, estimated_tokens: Math.ceil(length / 4), warning, text: chars.slice(start, end).join('') });
      covered = end;
      start = end - overlap;
    }
    return chunks;
  }

  const hue = index => ['var(--ice)', 'var(--violet)', 'var(--mint)'][index % 3];
  const fmt = number => number.toLocaleString('en-US');
  const sum = chunks => chunks.reduce((total, c) => total + c.estimated_tokens, 0);
  let report, shown;

  function showMore() {
    const { chunks, config } = report;
    const next = Math.min(shown + 20, chunks.length);
    for (; shown < next; shown++) {
      const chunk = chunks[shown];
      const card = document.createElement('div');
      card.className = 'chunk';
      card.style.setProperty('--hue', hue(shown));
      const title = document.createElement('strong');
      title.textContent = `#${shown + 1}${shown < config.max_context_chunks ? ' in budget sample' : ''}`;
      card.append(title, ` · ${fmt(chunk.length)} chars · ~${fmt(chunk.estimated_tokens)} tokens`);
      if (chunk.warning) {
        const warning = document.createElement('div');
        warning.className = 'warn';
        warning.textContent = chunk.warning;
        card.append(warning);
      }
      const pre = document.createElement('pre');
      const chars = Array.from(chunk.text);
      if (chunk.overlap) {
        const mark = document.createElement('mark');
        mark.textContent = chars.slice(0, chunk.overlap).join('');
        pre.append(mark);
      }
      pre.append(chars.slice(chunk.overlap).join(''));
      card.append(pre);
      $('chunks').append(card);
    }
    $('more').hidden = shown === chunks.length;
  }

  function render(config, chunks) {
    const selected = chunks.slice(0, config.max_context_chunks);
    const used = sum(selected), capacity = config.model_context_window;
    const percent = used * 100 / capacity;
    const meter = $('meter');
    meter.classList.toggle('over', used > capacity);
    meter.setAttribute('aria-valuenow', Math.min(percent, 100));
    const ratio = percent < 0.1 ? '<0.1' : percent.toFixed(1);
    $('budget').textContent = `~${fmt(used)} / ${fmt(capacity)} tokens (${ratio}%)`;
    meter.setAttribute('aria-valuetext', $('budget').textContent);
    meter.replaceChildren();
    selected.forEach((chunk, index) => {
      const segment = document.createElement('span');
      segment.style.setProperty('--hue', hue(index));
      segment.style.width = `${100 * chunk.estimated_tokens / capacity}%`;
      segment.title = `Chunk ${index + 1}: ~${chunk.estimated_tokens} tokens`;
      meter.append(segment);
    });
    const balance = used > capacity ? `${fmt(used - capacity)} tokens over budget` : `${fmt(capacity - used)} tokens left`;
    $('remaining').classList.toggle('warn', used > capacity);
    $('remaining').textContent = `First ${selected.length} of ${chunks.length} chunks: ~${balance}.`;
    const lengths = chunks.map(c => c.length);
    const avg = lengths.reduce((a, b) => a + b) / chunks.length;
    $('metrics').textContent = `All chunks: ~${fmt(sum(chunks))} tokens · ${avg.toFixed(1)} chars avg · ${fmt(Math.min(...lengths))} min · ${fmt(Math.max(...lengths))} max`;
    const warnings = chunks.filter(c => c.warning).length;
    $('count').textContent = `${chunks.length} chunk${chunks.length === 1 ? '' : 's'} · ${warnings} split warning${warnings === 1 ? '' : 's'}`;
    report = { config, top_k_estimated_tokens: used, chunks };
    shown = 0;
    $('chunks').scrollTop = 0;
    showMore();
  }

  function update(sample = '') {
    for (const button of document.querySelectorAll('[data-sample]')) {
      button.setAttribute('aria-pressed', button.dataset.sample === sample);
    }
    report = null;
    $('manual').hidden = true;
    $('manual').value = $('feedback').textContent = '';
    $('chunks').replaceChildren();
    const text = $('source').value;
    const size = $('chunk_size').valueAsNumber, overlap = $('chunk_overlap').valueAsNumber;
    const k = $('max_context_chunks').valueAsNumber;
    const config = { strategy: $('strategy').value, chunk_size: size, chunk_overlap: overlap, max_context_chunks: k, model_context_window: Number($('model_context_window').value) };
    let error = '';
    if (!text.trim()) error = 'Paste a document or choose a sample.';
    else if (!Number.isInteger(size) || size < 1 || size > 100000) error = 'Choose a whole chunk size from 1 to 100,000.';
    else if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) error = 'Overlap must be a whole number from 0 to one less than the chunk size.';
    else if (!Number.isInteger(k) || k < 1 || k > 2000) error = 'Choose a whole top-k value from 1 to 2,000.';
    else {
      const chars = text.length <= 200000 ? Array.from(text) : null;
      if (!chars || chars.length > 100000) error = 'Shorten the document to 100,000 characters or less.';
      else {
        const chunks = split(text, chars, config);
        if (chunks) render(config, chunks);
        else error = 'Preview exceeds 2,000 chunks or 1,000,000 characters with repeats. Increase size or reduce overlap.';
      }
    }
    $('error').textContent = error;
    $('results').hidden = $('copyJson').disabled = $('copyPython').disabled = !!error;
  }

  function load(name) {
    const sample = samples[name];
    $('source').value = sample.text;
    $('source').scrollTop = 0;
    $('strategy').value = sample.strategy;
    $('chunk_size').value = sample.size;
    $('chunk_overlap').value = sample.overlap;
    $('max_context_chunks').value = sample.k;
    $('model_context_window').value = sample.window;
    update(name);
  }

  async function copy(python) {
    const current = report;
    const payload = python ? 'splitter_config = ' + JSON.stringify(current.config, null, 4) : JSON.stringify(current, null, 2);
    $('manual').hidden = true;
    try {
      await navigator.clipboard.writeText(payload);
      if (report === current) $('feedback').textContent = python ? 'Python config copied.' : 'JSON copied.';
    } catch {
      if (report !== current) return;
      $('feedback').textContent = 'Clipboard unavailable. Copy the selected text below.';
      $('manual').value = payload;
      $('manual').hidden = false;
      $('manual').select();
    }
  }

  for (const button of document.querySelectorAll('[data-sample]')) button.onclick = () => load(button.dataset.sample);
  $('controls').oninput = () => update();
  $('more').onclick = showMore;
  $('copyJson').onclick = () => copy(false);
  $('copyPython').onclick = () => copy(true);
  load('api');
})();
