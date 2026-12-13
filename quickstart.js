const copyConfig = document.querySelector('#copy-config');
const snippet = document.querySelector('#mcp-config');
const feedback = document.querySelector('#copy-status');
copyConfig.hidden = false;
copyConfig.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(snippet.textContent);
    feedback.textContent = 'Copied';
  } catch {
    window.getSelection().selectAllChildren(snippet);
    feedback.textContent = 'Config selected. Use your device’s Copy command.';
  }
});
