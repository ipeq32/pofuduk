const api = window.pofuduk;
const $ = (s) => document.querySelector(s);
let timer = null, seconds = 7;

function hide() {
  document.body.className = 'hide';
  setTimeout(() => api.invoke('banner:done'), 500);
}

api.on('banner:show', (p) => {
  clearTimeout(timer);
  const kind = ['done', 'error', 'reminder', 'approval'].includes(p.kind) ? p.kind : 'done';
  $('#banner').className = `banner ${kind}`;
  $('#face').textContent = { done: '🐼', error: '🐼💦', reminder: '⏰', approval: '🐼❓' }[kind];
  $('#title').textContent = p.title || 'Görev bitti!';
  $('#sub').textContent = p.text || '';
  $('#sum').textContent = p.summary || '';
  document.body.className = '';
  void document.body.offsetWidth;
  document.body.className = 'show';
  timer = setTimeout(hide, (p.seconds || seconds) * 1000);
});

$('#banner').addEventListener('click', () => { clearTimeout(timer); hide(); api.invoke('banner:click'); });
$('#banner').addEventListener('mouseenter', () => clearTimeout(timer));
$('#banner').addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(hide, 2500); });
