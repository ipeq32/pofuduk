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
  over = false;            // main starts every showing with the clicks going through
  sendCardRect();
});

// The window is bigger than the card (the drop and the swing need room); clicks elsewhere go
// to the windows below. Linux: the card's resting rect becomes the window's input shape, with
// room for the swing. Windows and macOS: the window takes clicks while the pointer is over it.
const card = $('#banner');
function sendCardRect() {
  const w = card.offsetWidth, h = card.offsetHeight, x = (window.innerWidth - w) / 2, y = card.offsetTop, m = 8;
  api.invoke('banner:input', { rects: [[x - m, y - m, w + 2 * m, h + 2 * m]], dpr: window.devicePixelRatio || 1 }).catch(() => {});
}
let over = false;
function setOver(on) { if (on === over) return; over = on; api.invoke('banner:hit', on).catch(() => {}); }
window.addEventListener('mousemove', (e) => setOver(card.contains(document.elementFromPoint(e.clientX, e.clientY))));
document.addEventListener('mouseleave', () => setOver(false));

$('#banner').addEventListener('click', () => { clearTimeout(timer); hide(); api.invoke('banner:click'); });
$('#banner').addEventListener('mouseenter', () => clearTimeout(timer));
$('#banner').addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(hide, 2500); });
