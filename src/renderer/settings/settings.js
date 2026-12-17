import { esc } from '../shared/markdown.js';
import { dropdown, slider, stepper, timePicker, combobox, initTooltips, busyWithControl } from '../shared/controls.js';

const api = window.pofuduk;
const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};

let S = null, STATE = null, tab = 'general', lastLocalSet = 0;

// ---- settings access ---------------------------------------------------------------------------
const getPath = (p) => p.split('.').reduce((o, k) => o?.[k], S);
const patchOf = (p, v) => p.split('.').reduceRight((acc, k) => ({ [k]: acc }), v);
async function setPath(p, v) {
  lastLocalSet = Date.now(); const r = await api.invoke('settings:set', patchOf(p, v));
  if (r && !r.error) { S = r; flash(); } else if (r?.error) { const f = $('#saved'); f.textContent = r.error; }
}
function flash() { const f = $('#saved'); f.textContent = 'Kaydedildi ✓'; f.classList.add('flash'); clearTimeout(flash.t); flash.t = setTimeout(() => { f.textContent = 'Değişiklikler otomatik kaydedilir'; f.classList.remove('flash'); }, 1400); }

// ---- controls ---------------------------------------------------------------------------------
function row(label, hint, ...ctl) {
  return h('div', { class: 'row' }, h('div', { class: 'lab' }, h('div', { class: 'lt' }, label), hint ? h('div', { class: 'lh', html: hint }) : null), h('div', { class: 'ctl' }, ...ctl));
}
function toggle(p, onChange) {
  const i = h('input', { type: 'checkbox' }); i.checked = !!getPath(p);
  i.addEventListener('change', async () => { await setPath(p, i.checked); onChange?.(i.checked); });
  return h('label', { class: 'switch' }, i, h('span'));
}
function select(p, options, onChange) {
  return dropdown({ value: getPath(p), options, onChange: async (v) => { await setPath(p, v); onChange?.(v); } });
}
function text(p, placeholder = '', cls = '') {
  const i = h('input', { type: 'text', placeholder, class: cls }); i.value = getPath(p) ?? '';
  i.addEventListener('change', () => setPath(p, i.value.trim()));
  return i;
}
function number(p, min, max, step = 1, suffix = '') {
  return stepper({ min, max, step, suffix, value: getPath(p), onChange: (v) => setPath(p, v) });
}
function range(p, min, max, step, fmt = (v) => v) {
  return [slider({ min, max, step, value: getPath(p), format: fmt, onChange: (v) => setPath(p, v) })];
}
function seg(value, options, onPick) {
  const wrap = h('div', { class: 'seg' });
  for (const [v, l, cls] of options) {
    const b = h('button', { class: `${v === value ? 'on' : ''} ${cls || ''}` }, l);
    b.addEventListener('click', () => { wrap.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); onPick(v); });
    wrap.append(b);
  }
  return wrap;
}
// a select whose values are numbers (or number lists, "80,95") and are stored as such
function nselect(p, options, list = false) {
  return dropdown({ value: String(getPath(p)), options: options.map(([v, l]) => [String(v), l]), onChange: (v) => setPath(p, list ? v.split(',').map(Number) : Number(v)) });
}
// a status line under a row: a coloured dot, a few words, and an optional detail in mono type
function statusLine(kind, title, detail, tip) {
  return h('div', { class: `status ${kind}` }, h('span', { class: 'sdot' }), h('span', { class: 'stt' }, title), detail ? h('code', { class: 'sdd', 'data-tip': tip || null }, detail) : null);
}
const btn = (label, onclick, cls = '') => h('button', { class: `btn ${cls}`, onclick }, label);
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
// a small round "listen" button, or a pill with the sound's name
const playBtn = (onclick, name) => h('button', { class: `btn ${name ? 'play' : 'ghost play-only'}`, onclick, 'aria-label': name ? null : 'dinle', 'data-tip': name ? null : 'Dinle' }, h('span', { class: 'pi', html: PLAY }), name || null);
const card = (title, desc, ...rows) => h('div', { class: 'card' }, title ? h('h2', {}, title) : null, desc ? h('div', { class: 'desc', html: desc }) : null, ...rows);

// ---- pages ----------------------------------------------------------------------------------------
const ICON = {
  general: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>',
  look: '<path d="M12 3l1.9 4.6L19 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M18.5 15.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>',
  model: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M10 10h4v4h-4zM9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  perm: '<path d="M12 3l7 3v5.5c0 4.3-3 7.9-7 9.5-4-1.6-7-5.2-7-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  notify: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  watch: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  voice: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  log: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".9"/><circle cx="4" cy="12" r=".9"/><circle cx="4" cy="18" r=".9"/>',
  about: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
};
const svgIcon = (id) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICON[id]}</svg>`;
const TABS = [
  ['general', 'Genel'],
  ['look', 'Görünüm ve davranış'],
  ['model', 'Model'],
  ['perm', 'İzinler'],
  ['notify', 'Bildirim ve sesler'],
  ['watch', 'Takip'],
  ['voice', 'Konuşma'],
  ['log', 'İşlem kaydı'],
  ['about', 'Hakkında'],
];

const PAGES = {
  general() {
    const d = STATE.desktop;
    const auto = h('input', { type: 'checkbox' }); auto.checked = d.autostart;
    auto.addEventListener('change', async () => { const r = await api.invoke('settings:desktop', 'autostart', auto.checked); STATE.desktop = r; flash(); });
    const menu = h('input', { type: 'checkbox' }); menu.checked = d.menu;
    menu.addEventListener('change', async () => { const r = await api.invoke('settings:desktop', 'menu', menu.checked); STATE.desktop = r; flash(); });
    return [
      card('Kimlik', null,
        row('Pandanın adı', 'Sohbette ve bildirimlerde görünen ad.', text('general.name', 'Pofuduk')),
        row('Takma adı', 'Kısaca nasıl seslenirsin?', text('general.nickname', 'Pofi')),
        row('Senin adın', 'İstersen sana adınla hitap eder.', text('general.userName', 'ör. Deniz')),
        row('Dil', null, select('general.language', [['tr', 'Türkçe'], ['en', 'English']])),
      ),
      card('Masaüstü', null,
        row('Her zaman üstte', 'Panda diğer pencerelerin üstünde durur.', toggle('general.alwaysOnTop')),
        row('Boyut', 'Pandanın ekrandaki büyüklüğü.', ...range('general.scale', 0.6, 2, 0.05, v => `${Math.round(v * 100)}%`)),
        row('Sohbet kısayolu', 'Her yerden sohbeti açıp kapatır. Örn: <code>Control+Alt+P</code>', text('general.shortcutChat', 'Control+Alt+P')),
        d.store
          ? row('Oturum açılınca başlat', 'Bilgisayar açılınca panda da gelsin. Microsoft Store sürümünde Windows Ayarlar › Uygulamalar › Başlangıç bölümünden açılıp kapatılır.', btn('Başlangıç ayarlarını aç', () => api.invoke('settings:desktop', 'autostart', true)))
          : row('Oturum açılınca başlat', `Bilgisayar açılınca panda da gelsin. ${{ win32: '(Windows’un başlangıç uygulamalarına eklenir)', darwin: '(Giriş öğelerine eklenir)' }[d.platform] || (d.autostartWhere ? `(${esc(d.autostartWhere)} kısayolu)` : '')}`, h('label', { class: 'switch' }, auto, h('span'))),
        d.canMenu ? row(d.platform === 'win32' ? 'Başlat menüsüne ekle' : 'Uygulama menüsüne ekle', d.platform === 'win32' ? 'Başlat menüsünde “Pofuduk” kısayolu oluşturur.' : `Uygulama menüsünde “Pofuduk” kısayolu oluşturur${d.menuWhere ? ` (<code>${esc(d.menuWhere)}</code>)` : ''}.`, h('label', { class: 'switch' }, menu, h('span')))
          : d.menuNote ? row('Uygulama menüsü', esc(d.menuNote)) : null,
        row('Pandayı köşeye getir', 'Ekran dışında kaldıysa ya da bulamıyorsan.', btn('Getir', async () => { await api.invoke('settings:reset-position'); flash(); })),
      ),
      card('Veri', null,
        row('Sohbet geçmişini sakla', 'Kapalıysa uygulama kapanınca sohbet unutulur.', toggle('general.keepHistory')),
        row('Veri klasörü', esc(S._meta.dataDir), btn('Klasörü aç', () => api.invoke('settings:open-data'))),
      ),
    ];
  },

  look() {
    const act = (a, l) => btn(l, () => api.invoke('pet:action', a));
    return [
      card('Görünüm', null,
        row('Başında', 'Uyumadan önce çıkarıp yanına koyar.', select('appearance.accessories.head', [['none', 'Hiçbir şey'], ['cap', 'Şapka 🧢'], ['crown', 'Taç 👑'], ['headphones', 'Kulaklık 🎧'], ['flower', 'Çiçek 🌼'], ['bow', 'Fiyonk 🎀'], ['leaf', 'Yaprak 🍃']])),
        row('Yüzünde', null, select('appearance.accessories.face', [['none', 'Hiçbir şey'], ['glasses', 'Gözlük 👓'], ['sunglasses', 'Güneş gözlüğü 🕶️']])),
        row('Boynunda', null, select('appearance.accessories.neck', [['none', 'Hiçbir şey'], ['scarf', 'Atkı 🧣'], ['bowtie', 'Papyon 🎀']])),
        row('“mozaik_panda” yazısı', 'Atkıda ve şapkada görünür. Yazı değiştirilemez; istersen kaldırabilirsin.', toggle('appearance.brandText')),
        row('Pembe yanaklar', null, toggle('appearance.blush')),
        row('Kontur çizgisi', 'Çizgi film görünümü.', toggle('appearance.outline')),
        row('Akıcılık', 'Tasarruf: en az işlemci. Akıcı: daha yumuşak hareket.', select('appearance.quality', [['saver', 'Tasarruf'], ['balanced', 'Dengeli'], ['smooth', 'Akıcı']])),
        row('Grafik işlemcisi', 'Yeniden başlatınca geçerli olur. Dahili GPU en az güç harcar.', select('appearance.gpu', [['igpu', 'Dahili GPU (önerilen)'], ['system', 'Sistem varsayılanı'], ['software', 'Yazılım (GPU yoksa)']])),
      ),
      card('Davranış', null,
        row('Ekranda dolaşsın', 'Arada bir kendi kendine yürür.', toggle('behavior.wander')),
        row('Dolaşma alanı', null, select('behavior.wanderArea', [['bottom', 'Ekranın altında'], ['anywhere', 'Her yerde']])),
        row('Hareketlilik', null, select('behavior.activity', [['calm', 'Sakin'], ['normal', 'Normal'], ['playful', 'Oyuncu']])),
        row('Uykuya dalma', 'Bu kadar dakika ilgilenilmezse uyur (0 = hiç).', number('behavior.sleepAfterMin', 0, 240, 1, 'dk')),
        row('Gece erken uyusun', '23:00–07:00 arası çabuk uykusu gelir.', toggle('behavior.nightSleep')),
        row('Yerçekimi', 'Bırakınca aşağı düşer; yolda bir pencere varsa onun üstüne konar.', toggle('behavior.gravity')),
        ...(() => {
          const kind = STATE.caps?.desk;
          if (!kind) return [row('Pencerelerin üstüne çıksın', 'Bu masaüstü pencerelerin yerini söylemiyor (KDE Plasma, Windows ve macOS’ta çalışır).', h('span', { class: 'badge off' }, 'bu masaüstünde yok'))];
          return [
            row('Pencerelerin üstüne çıksın', 'Bir pencerenin üst kenarına bırakınca orada oturur, ayaklarını sallar. Pencere taşınınca onunla gider, kapanınca ya da örtülünce aşağı atlar.', toggle('behavior.windowSeats')),
            row('Kendisi de çıksın', 'Arada bir yakındaki bir pencerenin üstüne kendisi zıplar, bir süre sonra iner. Pencere yüksekse kenarına tutunup tırmanır, arada bir de kayar.', toggle('behavior.windowVisits')),
          ];
        })(),
        row('Sallanma hassasiyeti', 'Ne kadar sallayınca başı dönsün?', select('behavior.shakeSensitivity', [['low', 'Az'], ['normal', 'Normal'], ['high', 'Çok']])),
        row('Ziyaretçiler', 'Arada bir bir kuş uçup geçer (panda yakalamaya çalışır), baharla yazın kelebek burnuna konar, kışın kar yağar. Hepsi uydurma; bilgisayardan bir şey okunmaz.', toggle('behavior.visitors')),
        row('Oyunlar', 'Sağ tık menüsünde Oyna altında: Top sektirme, Kuş avı, Ce-ee. Oyun sırasında pandaya tıklayarak oynarsın; bitirmek için pandayı tutup salla.', toggle('behavior.games', () => render())),
      ),
      card('Dene', null,
        h('div', { class: 'try' }, h('div', { class: 'try-h' }, 'Hareketler'),
          h('div', { class: 'buttons' }, act('dance', 'Dans 💃'), act('wave', 'El salla 👋'), act('jump', 'Zıpla'), act('eat', 'Bambu ye 🎋'), act('tea', 'Bambu çayı 🍵'), act('spin', 'Dön'), act('celebrate', 'Kutla 🎉'), act('sleep', 'Uyu 💤'), act('wake', 'Uyan'))),
        h('div', { class: 'try' }, h('div', { class: 'try-h' }, 'Ziyaretçiler'),
          h('div', { class: 'buttons' }, act('visit:bird', 'Kuş 🐦'), act('visit:butterfly', 'Kelebek 🦋'), act('visit:snow', 'Kar ❄️')))),
      // the playable ones on their own: they wait for clicks on the panda, the ones above just run
      card('Oyna', S.behavior.games === false
        ? 'Oyunlar kapalı. Açmak için yukarıdaki <b>Oyunlar</b> anahtarını kullan.'
        : 'Bir oyun seç, sonra pandaya tıklayarak oyna. Bitirmek için pandayı tutup salla.',
        h('div', { class: 'buttons' }, ...[['game:ball', 'Top sektirme 🏐'], ['game:birds', 'Kuş avı 🐦'], ['game:peek', 'Ce-ee 🙈']].map(([a, l]) => {
          const b = act(a, l); b.classList.add('primary'); b.disabled = S.behavior.games === false; return b;
        }))),
    ];
  },

  model() {
    const m = S.model;
    const list = h('div');
    m.providers.forEach((p, idx) => list.append(providerCard(p, idx)));
    const add = btn('+ Sağlayıcı ekle', async () => {
      const id = `custom-${Date.now().toString(36)}`;
      await setPath('model.providers', [...S.model.providers, { id, name: 'Yeni sağlayıcı', type: 'openai', baseUrl: 'http://127.0.0.1:8080/v1', model: '' }]);
      render();
    });
    const ci = h('textarea', { class: 'field', placeholder: 'ör. Cevaplarını kısa tut. Kod yazarken TypeScript tercih et.' }); ci.value = m.customInstructions || '';
    const grow = () => { ci.style.height = 'auto'; ci.style.height = `${Math.max(90, ci.scrollHeight + 3)}px`; };
    ci.addEventListener('input', grow); requestAnimationFrame(grow);
    ci.addEventListener('change', () => setPath('model.customInstructions', ci.value));
    return [
      card('Sağlayıcılar', 'Pofuduk hangi yapay zekâ ile düşünsün? Claude, ChatGPT ya da Gemini aboneliğin varsa, bilgisayarındaki Claude Code, Codex ya da Gemini CLI üzerinden onu kullanabilir; API anahtarı gerekmez. Yerel modeller (Ollama, LM Studio) bilgisayarından dışarı veri göndermez. OpenAI uyumlu her sunucu eklenebilir (OpenRouter, vLLM, llama.cpp…).', list, h('div', { class: 'buttons' }, add)),
      card('Gelişmiş', null,
        row('Adım sınırı', 'Bir görevde en fazla kaç araç turu atabilir.', number('model.maxSteps', 1, 60)),
        h('div', { class: 'row' }, h('div', { class: 'lab' }, h('div', { class: 'lt' }, 'Özel talimatlar'), h('div', { class: 'lh' }, 'Her sohbette pandaya hatırlatılır.'), h('div', { style: 'margin-top:8px' }, ci))),
      ),
    ];
  },

  perm() {
    const P = S.permissions;
    const tools = [
      ['run_command', 'Komut çalıştırma', 'Terminal komutları. <b>Otomatik</b> yapmak, pandaya hesabındaki her şeye erişim vermek demektir.'],
      ['write_file', 'Dosya yazma', 'Dosya oluşturma/değiştirme. Üzerine yazmadan önce yedek alınır.'],
      ['read_file', 'Dosya okuma', 'İzin verilen klasörlerde sormadan okur; dışında ya da hassas yerlerde sorar.'],
      ['list_dir', 'Klasör listeleme', null], ['find_files', 'Dosya arama', null],
      ['open_target', 'Dosya/adres açma', 'Tarayıcıda adres ya da varsayılan uygulamada dosya açar.'],
      ['web_fetch', 'Web sayfası okuma', 'İnternetten sayfa indirir.'],
      ['clipboard_read', 'Panoyu okuma', 'Kopyaladığın metni görür.'], ['clipboard_write', 'Panoya yazma', null],
      ['system_info', 'Sistem bilgisi', 'Saat, bellek, disk durumu.'], ['notify', 'Bildirim gönderme', null], ['set_timer', 'Hatırlatıcı kurma', null],
      ['panda_action', 'Panda hareketleri', 'Dans, el sallama gibi şeyler.'],
    ];
    const rows = tools.map(([id, label, hint]) => {
      const warn = h('div', { class: 'lh warn' });
      const setWarn = (v) => { warn.textContent = v === 'auto' && ['run_command', 'write_file'].includes(id) ? 'Dikkat: tehlikeli görünen işlemler yine de sorulur ama her şeyi yakalayamaz.' : ''; };
      setWarn(P.tools[id]);
      const r = h('div', { class: 'row tool-row' },
        h('div', { class: 'lab' }, h('div', { class: 'lt' }, label, ' ', h('span', { class: 'tn' }, id)), hint ? h('div', { class: 'lh', html: hint }) : null, warn),
        h('div', { class: 'ctl' }, seg(P.tools[id] || 'ask', [['auto', 'Otomatik', 'auto'], ['ask', 'Sor'], ['off', 'Kapalı', 'off']], (v) => { setWarn(v); setPath(`permissions.tools.${id}`, v); })));
      return r;
    });
    const folders = h('div', { class: 'folders' });
    const drawFolders = () => {
      folders.innerHTML = '';
      for (const f of S.permissions.allowedFolders) {
        const x = h('button', { title: 'Kaldır' }, '×');
        x.addEventListener('click', async () => { await setPath('permissions.allowedFolders', S.permissions.allowedFolders.filter(y => y !== f)); drawFolders(); });
        folders.append(h('span', { class: 'folder' }, f.replace(S._meta.home, '~'), x));
      }
      if (!S.permissions.allowedFolders.length) folders.append(h('span', { class: 'lh' }, 'Hiç klasör yok — dosya araçları her seferinde soracak.'));
    };
    drawFolders();
    const addF = btn('+ Klasör ekle', async () => {
      const f = await api.invoke('settings:pick-folder');
      if (f && !f.error && !S.permissions.allowedFolders.includes(f)) { await setPath('permissions.allowedFolders', [...S.permissions.allowedFolders, f]); drawFolders(); }
    });
    return [
      card('Araçlar', 'Pofuduk\'un bilgisayarında neleri yapabileceğini seç. <b>Sor</b>: her seferinde onay kartı çıkar. Silme, sudo, paket kurma gibi riskli komutlar <b>her zaman</b> sorulur. Tüm işlemler "İşlem kaydı"na yazılır.', ...rows),
      card('Klasörler', 'Dosya araçları bu klasörlerde serbestçe okuyabilir. Anahtarlar (.ssh), parolalar, tarayıcı profilleri ve .env dosyaları her zaman sorulur.', folders, h('div', { class: 'buttons' }, addF),
        row('Klasör dışı erişim', null, select('permissions.outsideFolders', [['ask', 'Sor'], ['deny', 'Engelle']])),
      ),
      card('Güvenlik', null,
        row('Yerel ağı engelle', 'Web aracı modem, NAS ya da yerel sunuculara erişemez.', toggle('permissions.blockPrivateNetwork')),
        row('Yazmadan önce yedekle', 'Üzerine yazılan dosyaların eski hali veri klasöründe saklanır.', toggle('permissions.backupBeforeWrite')),
        row('Komut zaman aşımı', 'Saniye. Uzun süren komut durdurulur.', number('permissions.commandTimeoutSec', 5, 600, 5, 'sn')),
      ),
    ];
  },

  notify() {
    const test = (n) => playBtn(() => api.invoke('settings:test-sound', n));
    const ev = [['click', 'Tıklama'], ['pet', 'Sevme'], ['dizzy', 'Baş dönmesi'], ['sleep', 'Uyku'], ['taskDone', 'Görev bitti'], ['error', 'Hata'], ['approval', 'İzin isteği']];
    const events = h('div', { class: 'events' }, ...ev.map(([k, l]) => h('label', {}, l, toggle(`sounds.events.${k}`))));
    const fileName = h('span', { class: 'lh' }, S.sounds.customTaskDoneFile ? S.sounds.customTaskDoneFile.split('/').pop() : 'seçilmedi');
    const pick = btn('Dosya seç', async () => {
      const f = await api.invoke('settings:pick-file', 'sound');
      if (f && !f.error) { await setPath('sounds.customTaskDoneFile', f); await setPath('sounds.taskDone', 'custom'); fileName.textContent = f.split('/').pop(); render(); }
    });
    return [
      card('Görev bitince', 'Bir görev verip başka işe döndüğünde Pofuduk nasıl haber versin?',
        row('Tabela kaldırsın', 'Elinde "Bitti!" tabelasıyla zıplar, konfeti atar.', toggle('notifications.sign')),
        row('Üstten afiş', 'Ekranın üstünden sevimli bir afiş sarkar.', toggle('notifications.banner')),
        row('Sistem bildirimi', 'Bilgisayarın kendi bildirimi olarak da gelir.', toggle('notifications.system')),
        row('Ses çalsın', null, toggle('notifications.sound')),
        row('Sadece başka işteyken', 'Sohbet penceresi açık ve öndeyse sadece gülümser.', toggle('notifications.onlyWhenAway')),
        row('İzin isterken haber ver', 'Onay bekleyen bir işlem olunca "?" tabelası kaldırır.', toggle('notifications.approvalAlert')),
      ),
      card('Sesler', null,
        row('Sesler açık', null, toggle('sounds.enabled')),
        row('Ses seviyesi', null, ...range('sounds.volume', 0, 1, 0.05, v => `${Math.round(v * 100)}%`)),
        row('Görev bitti sesi', null, select('sounds.taskDone', [['tada', 'Ta-da!'], ['chime', 'Çan'], ['bell', 'Zil'], ['custom', 'Kendi sesim']], () => render()), test('taskDone')),
        S.sounds.taskDone === 'custom' ? row('Kendi ses dosyan', 'wav, mp3, ogg ya da flac (en fazla 5 MB).', fileName, pick) : null,
        row('Panda dili', 'Konuşurken minik "hayvan dili" sesleri çıkarır.', toggle('sounds.babble')),
        row('Ses inceliği', null, ...range('sounds.babblePitch', 0.6, 1.6, 0.05, v => `×${v.toFixed(2)}`)),
        h('div', { class: 'row' }, h('div', { class: 'lab' }, h('div', { class: 'lt' }, 'Hangi anlarda ses çıksın?'), events)),
        row('Sessiz saatler', 'Bu saatlerde hiç ses çıkmaz.', toggle('sounds.quietHours.enabled'), timeInput('sounds.quietHours.from'), '–', timeInput('sounds.quietHours.to')),
        h('div', { class: 'buttons' }, ...['boop', 'giggle', 'squeak', 'purr', 'yawn', 'dizzy', 'error', 'approval', 'reminder'].map(n => playBtn(() => api.invoke('settings:test-sound', n), n))),
      ),
    ];
  },

  watch() {
    const badge = h('span', { class: 'badge off' }, 'bakılıyor…');
    const usage = h('div', { class: 'info' });
    const agentsLine = h('div', { class: 'info' });
    const rebootLine = h('div', { class: 'info warn' });
    const testOut = h('span', { class: 'lh' });
    const refresh = async () => {
      const r = await api.invoke('awareness:status').catch(() => null); if (!r) return;
      const okFrom = { dbus: 'ai-usage servisinden ✓', file: 'ai-usage uygulamasından ✓', codex: 'Codex kayıtlarından ✓' }[r.aiusageSource] || 'bağlı ✓';
      const [label, cls] = { ok: [okFrom, ''], none: ['veri yok', 'warn'], error: ['okunamadı', 'warn'], off: ['kapalı', 'off'], starting: ['bakılıyor…', 'off'] }[r.aiusage] || [String(r.aiusage), 'off'];
      badge.textContent = label; badge.className = `badge ${cls}`;
      usage.textContent = r.usage || '';
      const a = r.agents;
      const o = r.others;
      const found = [...(a?.claude ? ['Claude Code'] : []), ...(a?.codex ? ['Codex'] : []), ...(o?.found || [])];
      const last = [a?.lastDone && { name: a.lastDone.agent === 'codex' ? 'Codex' : 'Claude Code', ...a.lastDone }, o?.lastDone].filter(Boolean).sort((x, y) => y.at - x.at)[0];
      agentsLine.textContent = a || o ? `${found.length ? `Kayıtları bulunan araçlar: ${found.join(', ')}` : 'Henüz hiçbir aracın kaydı bulunamadı'}${last ? ` · son haber: ${last.name} ${last.project ? `(${last.project}) ` : ''}${new Date(last.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : ''}` : '';
      rebootLine.textContent = r.reboot?.length ? `Şu an: ${r.reboot.join('; ')}.` : '';
    };
    refresh(); setTimeout(refresh, 5000);
    const test = (what, label) => btn(label, async () => { const r = await api.invoke('awareness:test', what); testOut.textContent = r?.error || ''; });
    const caps = STATE.caps || {};
    const sysAbout = { linux: 'Dakikada bir /proc ve /sys’ten okur, ek program çalıştırmaz.', win32: 'Dakikada bir işlemci, bellek ve disk durumuna bakar; uygulama listesini yalnızca işlemci ya da bellek sıkışınca alır.', darwin: 'Dakikada bir işlemci, bellek ve disk durumuna bakar; uygulama listesini yalnızca işlemci ya da bellek sıkışınca alır.' }[STATE.platform] || '';
    const upd = {
      'windows-update': ['Windows Update yeniden başlatma bekleyince', 'Güncellemeler kuruldu ama bilgisayar henüz yeniden başlatılmadıysa.'],
      'macos-updates': ['Sistem güncellemesi bekleyince', 'macOS’un arka planda bulduğu güncellemeler (ağa çıkmadan, sistemin kendi listesinden).'],
    }[caps.updatesKind] || ['Yeniden başlatma gerekince', 'Çekirdek ya da NVIDIA sürücüsü güncellendi ama yenisi henüz yüklenmediyse.'];
    const tempAbout = caps.tempKind === 'throttle' ? 'macOS işlemciyi ısı yüzünden yavaşlatırsa.'
      : `İşlemci 90°C’yi geçerse.${STATE.platform === 'win32' ? ' (Anakartın bildirdiği ısı bölgelerinden; her bilgisayar bildirmez.)' : ''}`;
    return [
      card('Yapay zeka kullanımı', 'Abonelik limitlerin dolarken haber verir. ai-usage’de görünen bütün hesaplarına bakar (Claude, Codex, Gemini, OmniRoute…). Önce ai-usage uygulamasına bakar (Linux’ta servisi, Windows ve macOS’ta tepsi uygulamasının son ölçümü); o yoksa Codex’in kendi kayıtlarındaki limitleri okur. Claude limitleri için ai-usage gerekir. Yalnızca okur; hiçbir aracın oturum bilgisine dokunmaz.',
        row('Durum', null, badge), usage,
        row('Açık', null, toggle('awareness.aiUsage.enabled', () => setTimeout(refresh, 5000))),
        row('Uyarı eşikleri', 'Limit bu doluluklara gelince söyler; dolunca her zaman söyler.', nselect('awareness.aiUsage.levels', [['80,95', '%80 ve %95'], ['70,90', '%70 ve %90'], ['90', 'Sadece %90'], ['95', 'Sadece %95']], true)),
        row('Hız uyarısı', 'Bu hızla limit sıfırlanmadan önce dolacaksa haber verir.', toggle('awareness.aiUsage.pace')),
        row('Sıfırlanınca sevinsin', 'Epey kullanılmış bir limit sıfırlanınca müjdeyi verir.', toggle('awareness.aiUsage.resets')),
        row('Veri eskiyince söylesin', 'Bir hesabın verisi güncellenmez olursa (oturum düşmüş olabilir).', toggle('awareness.aiUsage.stale')),
        row('Yalnızca simgeye kattıkların', 'ai-usage’de simgenin toplamına katmadığın hesapları izlemez. Kapalıyken ai-usage’de görünen bütün hesaplara bakar.', toggle('awareness.aiUsage.onlyIncluded')),
        h('div', { class: 'buttons' }, test('usage', 'Kullanım durumunu söyle')),
      ),
      card('Yapay zeka işini bitirince', 'Bir kodlama aracı işini bitirince ya da senden bir şey bekleyince haber verir. Bunun için yalnızca araçların kendi kayıt dosyalarını okur; ayarlarına dokunmaz. Claude Code, Codex ve Pi’de bitiş anı kayıttan kesin okunur. Diğerlerinde kayıt bir süre durunca son satıra bakılır; anlaşılmazsa “durdu, işini bitirdi ya da seni bekliyor” der.',
        row('Açık', null, toggle('awareness.agents.enabled', () => setTimeout(refresh, 800))),
        row('Claude Code', null, toggle('awareness.agents.claude')),
        row('Codex', null, toggle('awareness.agents.codex')),
        row('Diğer araçlar', 'Antigravity, Cursor, Gemini CLI, Qwen Code, Pi, Factory Droid, Kimi CLI, Kimi Code, Copilot CLI, Amp, Codebuff, OpenCode, Kilo, Goose, Cursor Agent, Cline, Roo Code, Kilo Code, Zed, Xum (Mux), Kode.', toggle('awareness.agents.others', () => setTimeout(refresh, 800))),
        row('Soru sorunca ve plan onayı beklerken', 'Ajan sana soru sorduğunda ya da planını onaylamanı beklediğinde, 15 saniye içinde cevap vermezsen "?" tabelası kaldırır. İş ne kadar kısa sürmüş olursa olsun.', toggle('awareness.agents.asks')),
        row('En az süre', 'Bundan kısa süren işler için haber vermez, muhtemelen başındaydın.', nselect('awareness.agents.minSeconds', [[0, 'Her iş'], [30, '30 saniye'], [60, '1 dakika'], [120, '2 dakika'], [300, '5 dakika']])),
        row('Nasıl haber versin', null, select('awareness.agents.style', [['sign', 'Tabela ve konfeti'], ['bubble', 'Sadece konuşma balonu']])),
        row('Sistem bildirimi de gelsin', 'Panda gizliyken her zaman sistem bildirimi gelir.', toggle('awareness.agents.system')),
        agentsLine,
      ),
      card('Sistem sağlığı', `${sysAbout} Her uyarının bir bekleme süresi var, aynı şeyi tekrar tekrar söylemez.`,
        row('Açık', null, toggle('awareness.system.enabled')),
        row('İşlemci', 'Birkaç dakika %85’in üstünde kalırsa ya da bir uygulama uzun süre birkaç çekirdeği meşgul ederse.', toggle('awareness.system.cpu')),
        row('Bellek', caps.procfs ? 'Boş bellek %10’un altına inerse ya da takas alanı şişerse.' : 'Boş bellek %10’un altına inerse.', toggle('awareness.system.ram')),
        row('Disk', 'Boş yer %8’in ya da 15 GB’ın altına inerse.', toggle('awareness.system.disk')),
        row('Sıcaklık', tempAbout, toggle('awareness.system.temp')),
        row(upd[0], upd[1], toggle('awareness.system.updates')),
        rebootLine,
        row('Uzun süre kapanmayınca', null, toggle('awareness.system.uptime'), nselect('awareness.system.uptimeDays', [[3, '3 gün'], [7, '7 gün'], [14, '14 gün'], [30, '30 gün']])),
      ),
      card('Ara sıra laflasın', 'Kendiliğinden kısa bir şey söyler: kullanım durumu, sistemden bir bilgi ya da tatlı bir hatırlatma. Uyurken, iş yaparken ve sessiz saatlerde susar.',
        row('Açık', null, toggle('awareness.chatter.enabled')),
        row('Ne sıklıkla', null, select('awareness.chatter.every', [['rare', 'Nadiren (1,5–3 saatte bir)'], ['sometimes', 'Arada bir (40–90 dakikada bir)'], ['often', 'Sık (15–35 dakikada bir)']])),
        row('Kullanım bilgisi', null, toggle('awareness.chatter.usage')),
        row('Sistem bilgisi', null, toggle('awareness.chatter.system')),
        row('Tatlı hatırlatmalar', 'Su iç, göz molası, gerinme…', toggle('awareness.chatter.fun')),
        h('div', { class: 'buttons' }, test('chatter', 'Şimdi bir şey söylesin'), testOut),
      ),
      card('Sınırlar', null,
        row('Saatte en fazla', 'Önemsiz tepkiler için. Kritik uyarılar ve biten işler bu sınıra takılmaz. Sessiz saatler Bildirim ve sesler sekmesinde.', nselect('awareness.maxPerHour', [[3, '3 kez'], [6, '6 kez'], [10, '10 kez'], [20, '20 kez']])),
      ),
    ];
  },

  voice() {
    const v = S.voice;
    const custom = v.sttUrl !== 'auto';
    const sttMode = seg(custom ? 'custom' : 'auto', [['auto', 'Otomatik bul'], ['custom', 'Adres gir']], async (val) => {
      await setPath('voice.sttUrl', val === 'auto' ? 'auto' : 'http://127.0.0.1:8080/v1/audio/transcriptions'); render();
    });
    let found = null;
    if (!custom) {
      found = statusLine('wait', 'Sunucu aranıyor…');
      api.invoke('settings:whisper').then(u => {
        let host = u || ''; try { host = new URL(u).host; } catch {}
        found.replaceWith(u ? statusLine('ok', 'Sunucu bulundu', host, u) : statusLine('warn', 'Çalışan bir whisper sunucusu bulunamadı. Açıksa “Adres gir” ile adresini yazabilirsin.'));
      });
    }
    const keyFor = (id, label) => secretInput(id, label, S._meta[`${id}Key`]);
    return [
      card('Ses tanıma (konuşarak yazma)', 'Mikrofon tuşuna basılı tutarak ya da bir kez tıklayarak konuşabilirsin. Sesin, bilgisayarındaki bir whisper sunucusunda yazıya çevrilir.',
        row('Sunucu', custom ? 'OpenAI uyumlu bir <code>/v1/audio/transcriptions</code> adresi.' : 'Bilgisayarında çalışan bir whisper.cpp sunucusunu kendisi bulur.', sttMode),
        custom ? h('div', { class: 'row-under' }, text('voice.sttUrl', 'http://127.0.0.1:8080/v1/audio/transcriptions', 'wide')) : found,
        row('Konuşma dili', null, select('voice.sttLanguage', [['tr', 'Türkçe'], ['en', 'English'], ['auto', 'Otomatik']])),
        row('Konuşunca hemen gönder', 'Kapalıysa yazıya çevrilen metni önce düzenleyebilirsin.', toggle('voice.autoSend')),
        row('Sunucu anahtarı', 'Yalnızca uzak bir hizmet kullanıyorsan gerekir.', keyFor('stt')),
      ),
      card('Sesli cevap', 'Mikrofonla konuştuğunda Pofuduk cevabı sesli de söyleyebilir.',
        row('Ses', null, select('voice.tts', [['babble', 'Panda dili (sevimli sesler)'], ['off', 'Kapalı'], ['piper', 'Piper (yerel, gerçek ses)'], ['openai', 'OpenAI uyumlu sunucu']], () => render())),
        v.tts === 'piper' ? row('Piper programı', esc(v.piperBin || 'seçilmedi'), btn('Seç', async () => { const f = await api.invoke('settings:pick-file'); if (f && !f.error) { await setPath('voice.piperBin', f); render(); } })) : null,
        v.tts === 'piper' ? row('Piper ses modeli (.onnx)', esc(v.piperModel || 'seçilmedi') + '<br>Türkçe ses: <code>tr_TR-dfki-medium</code>', btn('Seç', async () => { const f = await api.invoke('settings:pick-file'); if (f && !f.error) { await setPath('voice.piperModel', f); render(); } })) : null,
        v.tts === 'openai' ? row('Adres', null, text('voice.ttsUrl', 'https://api.openai.com/v1/audio/speech')) : null,
        v.tts === 'openai' ? row('Model / ses', null, text('voice.ttsModel', 'tts-1'), text('voice.ttsVoice', 'nova')) : null,
        v.tts === 'openai' ? row('Anahtar', null, keyFor('tts')) : null,
      ),
    ];
  },

  log() {
    const wrap = h('div', {}, h('div', { class: 'lh' }, 'Yükleniyor…'));
    api.invoke('settings:audit').then(rows => {
      wrap.innerHTML = '';
      if (!rows?.length) { wrap.append(h('div', { class: 'lh', style: 'padding:12px 0' }, 'Henüz kayıt yok.')); return; }
      const dec = { auto: 'otomatik', allow: 'izin verildi', allow_task: 'görev boyu izin', 'user-deny': 'reddedildi', 'policy-deny': 'engellendi', error: 'hata' };
      const t = h('table', { class: 'log' }, h('tr', {}, h('th', {}, 'Zaman'), h('th', {}, 'Araç'), h('th', {}, 'Karar'), h('th', {}, 'Sonuç'), h('th', {}, 'Ayrıntı')));
      for (const r of rows) {
        t.append(h('tr', {},
          h('td', {}, new Date(r.ts).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })),
          h('td', {}, r.tool), h('td', {}, dec[r.decision] || r.decision),
          h('td', { class: r.ok ? 'ok' : 'bad' }, r.ok ? '✓' : '✗'),
          h('td', { class: 'code' }, JSON.stringify(r.input || {}).slice(0, 220) + (r.error ? `  → ${r.error}` : ''))));
      }
      wrap.append(t);
    });
    return [card('Pofuduk\'un yaptığı her işlem', 'Araç çağrıları burada saklanır (veri klasöründe <code>audit.jsonl</code>).', wrap, h('div', { class: 'buttons' }, btn('Yenile', () => render())))];
  },

  about() {
    return [h('div', { class: 'card about' },
      h('div', { class: 'big' }, '🐼'), h('h2', { style: 'text-transform:none;font-size:20px;color:var(--ink)' }, `${S.general.name} ${STATE.version || ''}`),
      h('p', { html: 'Masaüstünde yaşayan, sohbet edebilen ve iş yapabilen sevimli panda.<br>Bambu sever, uyur, dolaşır; sallarsan başı döner. 🎋' }),
      h('p', { html: '<b>Gizlilik:</b> Mesajların yalnızca seçtiğin model sağlayıcısına gider; yerel model kullanıyorsan bilgisayarından çıkmaz. Yeni sürüm denetimi açıksa GitHub’daki son sürümün bilgi dosyasını okur; bununla bir şey gönderilmez. İsimsiz kullanım sayımı açıksa günde bir kez rastgele bir kurulum numarası, sürüm, işletim sistemi ve işlemci türü gönderilir; aşağıdan kapatılabilir. Bunların dışında Pofuduk kendiliğinden internete veri göndermez. API anahtarları sistem anahtarlığıyla şifrelenir.' }),
      h('p', { html: 'Kısayollar: çift tıkla → sohbet · sağ tık → menü · sürükle → taşı · salla → başı döner · başını okşa → mutlu olur.' }),
    ), updatesCard(), usageCard()];
  },
};

// New versions (src/main/updater.js): the state comes with app:state and then as update:state.
function updatesCard() {
  const u = STATE.update || { status: 'idle', kind: 'manual' };
  // the Microsoft Store build: the Store brings new versions, there is nothing to check here
  if (u.kind === 'store') return card('Güncellemeler', null, row(`Sürüm ${esc(STATE.version || '')}`, 'Microsoft Store’dan kuruldu: yeni sürümleri Store getirir.'));
  const manual = u.kind === 'manual';
  const text = {
    idle: 'Henüz denetlenmedi.',
    checking: 'Denetleniyor…',
    none: 'Güncel.',
    available: `Yeni sürüm var: <b>${esc(u.version || '')}</b>.${manual ? ' Bu kurulum kendini güncelleyemiyor; düğme indirme sayfasını açar.' : ' İndirilip kurulur, ardından Pofuduk yeniden açılır.'}${u.kind === 'deb' || u.kind === 'rpm' ? ' Yönetici şifren sorulur.' : ''}`,
    downloading: `İndiriliyor… %${u.percent || 0}`,
    installing: 'Kuruluyor; Pofuduk birazdan yeniden açılacak.',
    error: esc(u.error || 'Olmadı.'),
  }[u.status] || '';
  const action = u.status === 'available' ? btn(manual ? 'İndirme sayfasını aç' : 'Güncelle', () => api.invoke('update:install'), 'primary')
    : ['checking', 'downloading', 'installing'].includes(u.status) ? null
      : btn('Şimdi denetle', () => api.invoke('update:check'));
  return card('Güncellemeler', null,
    (() => { const r = row(`Sürüm ${esc(STATE.version || '')}`, text, action); if (u.status === 'error' && u.detail) r.title = u.detail; return r; })(),
    row('Yeni sürümleri denetle', 'Açılıştan bir dakika sonra ve altı saatte bir GitHub’daki son sürümün bilgi dosyasını okur. Yeni sürüm varsa haber verir; sen istemeden indirmez.', toggle('updates.check')),
  );
}
// The anonymous usage count (src/main/usage.js); the Microsoft Store build sends nothing.
function usageCard() {
  if (STATE.update?.kind === 'store') return card('İsimsiz kullanım sayımı', null, row('Gönderilmez', 'Microsoft Store sürümü bu sayımı yapmaz; kurulumları Microsoft sayar.'));
  return card('İsimsiz kullanım sayımı', null,
    row('Kullanım sayımına katıl', 'Pofuduk’u kaç kişinin kullandığını görebilmemiz için günde bir kez pofuduk.kshup.com’a rastgele bir kurulum numarası, sürüm numarası, işletim sistemi ve işlemci türünü gönderir. Adın, ayarların ve mesajların gönderilmez; IP adresin veritabanına yazılmaz.', toggle('usage.count')));
}

api.on('update:state', (u) => { if (!STATE) return; STATE.update = u; if (tab === 'about' && !busyWithControl()) render(); });

function timeInput(p) {
  return timePicker({ value: getPath(p), onChange: (v) => setPath(p, v) });
}

function secretInput(id, placeholder, has, onSaved) {
  const i = h('input', { type: 'password', placeholder: has ? '•••••••• (kayıtlı)' : (placeholder || 'anahtar'), autocomplete: 'off' });
  const save = btn('Kaydet', async () => {
    const r = await api.invoke('settings:set-secret', id, i.value.trim());
    if (r && !r.error) { S = r; i.value = ''; flash(); onSaved?.(); render(); }
  }, 'primary');
  const del = has ? btn('Sil', async () => { const r = await api.invoke('settings:set-secret', id, ''); if (r && !r.error) { S = r; render(); } }, 'ghost') : null;
  return h('div', { class: 'keyrow' }, i, save, del);
}

const CLI_TYPES = ['claude-code', 'codex', 'gemini'];   // subscriptions, through the official command-line tools
function providerCard(p, idx) {
  const active = S.model.active === p.id;
  const isDefault = ['ollama', 'anthropic', 'claude-code', 'codex', 'gemini', 'omniroute', 'lmstudio', 'openai'].includes(p.id);
  const isCli = CLI_TYPES.includes(p.type);
  const update = async (field, value) => {
    const providers = S.model.providers.map((x, i) => i === idx ? { ...x, [field]: value } : x);
    await setPath('model.providers', providers);
  };
  const inp = (field, ph) => { const i = h('input', { type: 'text', placeholder: ph }); i.value = p[field] || ''; i.addEventListener('change', () => update(field, i.value.trim())); return i; };
  const modelIn = combobox({ value: p.model || '', placeholder: { anthropic: 'claude-opus-5-5', 'claude-code': 'haiku', codex: 'boş: en hızlı ve ucuz model', gemini: 'flash-lite' }[p.type] || 'model adı', className: 'wide', onChange: (v) => update('model', v) });
  const status = h('span', { class: 'lh' });
  const fetchModels = btn('Modelleri getir', async () => {
    status.textContent = 'soruluyor…';
    const r = await api.invoke('settings:models', p.id);
    if (r?.error) { status.textContent = r.error; return; }
    status.textContent = `${r.models.length} model bulundu, listeden seç.`;
    modelIn.input.focus(); modelIn.setSuggestions(r.models);
  }, 'ghost');
  const keyBadge = p.hasKey ? h('span', { class: 'badge' }, p.keyEncrypted ? 'anahtar kayıtlı 🔒' : 'anahtar kayıtlı') : null;
  const useBtn = active ? h('span', { class: 'badge' }, '✓ kullanılıyor') : btn('Bunu kullan', async () => { await setPath('model.active', p.id); render(); });
  const grid = h('div', { class: 'grid' },
    h('label', {}, 'Ad'), inp('name', 'Ad'),
    h('label', {}, 'Tür'), dropdown({ value: p.type, options: [['claude-code', 'Claude aboneliği (Claude Code)'], ['codex', 'ChatGPT aboneliği (Codex)'], ['gemini', 'Gemini aboneliği (Gemini CLI)'], ['ollama', 'Ollama'], ['openai', 'OpenAI uyumlu'], ['anthropic', 'Anthropic API (Claude)']], onChange: async (v) => { await update('type', v); render(); } }),
    p.type !== 'anthropic' && !isCli ? h('label', {}, 'Adres') : null, p.type !== 'anthropic' && !isCli ? inp('baseUrl', p.type === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:8080/v1') : null,
    h('label', {}, 'Model'), h('div', { class: 'keyrow' }, modelIn, fetchModels),
    h('label', {}, ''), status,
    isCli ? null : h('label', {}, 'API anahtarı'), isCli ? null : secretInput(p.id, p.type === 'anthropic' ? 'sk-ant-…' : 'gerekmiyorsa boş bırak', p.hasKey),
  );
  if (isCli) {
    const found = h('span', { class: 'lh' }, 'bakılıyor…');
    api.invoke('settings:cli-status', p.id).then((r) => {
      if (!r) return;
      found.textContent = !r.found ? `${r.error}` : `${r.version ? `${r.version} ` : ''}bulundu${r.ready ? ' ✓' : ''} · ${r.path}${r.defaultModel && !p.model ? ` · model boşken: ${r.defaultModel}` : ''}${r.error ? ` · ${r.error}` : ''}`;
    }).catch(() => { found.textContent = ''; });
    const bin = h('input', { type: 'text', placeholder: 'boş bırak: kendisi bulur' }); bin.value = p.binPath || '';
    bin.addEventListener('change', async () => { await update('binPath', bin.value.trim()); render(); });
    const levels = [['auto', 'Varsayılan'], ['low', 'Düşük (hızlı)'], ['medium', 'Orta'], ['high', 'Yüksek'], ['xhigh', 'Çok yüksek'], ...(p.type === 'claude-code' ? [['max', 'En yüksek']] : [])];
    const eff = dropdown({ value: p.effort || 'auto', options: levels, onChange: (v) => update('effort', v) });
    grid.append(h('label', {}, 'Program'), found, h('label', {}, 'Program yolu'), bin);
    if (p.type === 'claude-code') {
      // installs Claude Code if missing, then starts its browser sign-in, in a terminal window
      const said = h('span', { class: 'lh' }, '');
      const setup = btn('Claude Code’u kur / giriş yap', async () => {
        const r = await api.invoke('setup:claude', 'open').catch(() => null);
        said.textContent = !r ? '' : r.opened ? `Terminal açıldı: ${r.command.replace('\n', ' → ')}` : `Terminal açılamadı; bir terminalde çalıştır: ${r.command.replace('\n', ' → ')}`;
      }, 'ghost');
      grid.append(h('label', {}, 'Kurulum'), h('div', { class: 'keyrow' }, setup, said));
    }
    if (p.type !== 'gemini') grid.append(h('label', {}, 'Düşünme düzeyi'), eff);   // Gemini CLI has no such option
  }
  if (p.type === 'ollama') {
    const ctx = dropdown({ value: String(p.contextLength || 16384), options: [[4096, '4K (az bellek)'], [8192, '8K'], [16384, '16K (önerilen)'], [32768, '32K'], [65536, '64K']], onChange: (v) => update('contextLength', Number(v)) });
    const th = dropdown({ value: p.think || 'auto', options: [['auto', 'Model karar versin'], ['off', 'Kapalı (hızlı)'], ['on', 'Açık']], onChange: (v) => update('think', v) });
    grid.append(h('label', {}, 'Bağlam'), h('div', { class: 'keyrow' }, ctx, h('span', { class: 'lh' }, 'Uzun dosya ve klasör listeleri için büyük bağlam gerekir; ekran kartı belleği kullanır.')), h('label', {}, 'Düşünme'), th);
  }
  if (p.type === 'anthropic') {
    const eff = dropdown({ value: p.effort || 'medium', options: [['auto', 'Varsayılan'], ['low', 'Düşük (hızlı)'], ['medium', 'Orta'], ['high', 'Yüksek'], ['xhigh', 'Çok yüksek'], ['max', 'En yüksek']], onChange: (v) => update('effort', v) });
    const fb = h('input', { type: 'checkbox' }); fb.checked = p.fallbacks !== false; fb.addEventListener('change', () => update('fallbacks', fb.checked));
    grid.append(h('label', {}, 'Düşünme düzeyi'), eff, h('label', {}, 'Yedek model'), h('div', { class: 'keyrow' }, h('label', { class: 'switch' }, fb, h('span')), h('span', { class: 'lh' }, 'Model yoğunsa Anthropic aynı isteği otomatik olarak yedek modelle yanıtlar (önerilir).')));
  }
  const del = !isDefault ? btn('Sil', async () => {
    const providers = S.model.providers.filter((_, i) => i !== idx);
    await setPath('model.providers', providers);
    if (S.model.active === p.id) await setPath('model.active', providers[0].id);
    render();
  }, 'ghost') : null;
  const note = p.type === 'claude-code'
    ? h('div', { class: 'note', html: 'Bilgisayarındaki <b>Claude Code</b>’un kendi girişini (Claude Pro/Max aboneliği) kullanır; API anahtarı gerekmez. Claude’u yalnızca masaüstü uygulamasında ya da claude.ai’de kullanıyorsan aşağıdaki düğme Claude Code’u Anthropic’in resmi komutuyla kurar ve tarayıcıda girişi başlatır. Claude’un kendi araçları kapalı çalışır; işleri Pofuduk’un onaylı araçlarıyla yapar.' })
    : p.type === 'codex'
    ? h('div', { class: 'note', html: 'Bilgisayarındaki <b>Codex</b>’in kendi girişini (ChatGPT aboneliği) kullanır; giriş için terminalde <code>codex login</code>. Codex’in kendi araçları kapalı çalışır. Her adımda büyük bir istem gönderdiği için Claude’dan yavaş cevap verir ve limiti daha hızlı tüketir.' })
    : p.type === 'gemini'
    ? h('div', { class: 'note', html: 'Bilgisayarındaki <b>Gemini CLI</b>’ın kendi girişini kullanır: Google hesabı (ücretsiz kota) ya da Google AI Pro/Ultra aboneliği. Giriş için terminalde <code>gemini</code> çalıştır. Gemini’nin kendi araçları, eklentileri ve hook’ları kapalı çalışır. <code>flash-lite</code> en hızlı ve en ucuzudur.' })
    : p.type === 'anthropic'
    ? h('div', { class: 'note', html: 'Anahtar: <b>console.anthropic.com</b> → API Keys. Anahtar girmezsen sistemdeki <code>ANTHROPIC_API_KEY</code> ya da <code>ant auth login</code> girişi kullanılır.' })
    : p.id === 'ollama' ? h('div', { class: 'note', html: 'Araç kullanabilen bir model seç (ör. <code>qwen2.5-coder:14b</code>, <code>qwen3</code>, <code>llama3.1</code>).' }) : null;
  return h('div', { class: `prov${active ? ' active' : ''}` }, h('div', { class: 'ph' }, h('div', { class: 'pt' }, p.name), keyBadge, useBtn, del), grid, note);
}

// ---------------------------------------------------------------------------------------------
function render() {
  const nav = $('#nav'); nav.innerHTML = '';
  for (const [id, label] of TABS) {
    const b = h('button', { class: id === tab ? 'active' : '' }, h('span', { class: 'ni', html: svgIcon(id) }), label);
    b.addEventListener('click', () => { tab = id; location.hash = id; render(); });
    nav.append(b);
  }
  $('#tabTitle').textContent = TABS.find(t => t[0] === tab)[1];
  $('#brandName').textContent = S.general.name;
  const page = $('#page'); const y = page.scrollTop;
  page.innerHTML = '';
  for (const node of PAGES[tab]()) if (node) page.append(node);
  page.scrollTop = y;
}

// Changes made elsewhere (tray, pet menu, chat) show up here too. Skip the re-render while a
// field is being edited or the change came from this window, so typing never loses focus.
api.on('settings:changed', (s) => {
  const old = JSON.stringify(S); S = s; $('#brandName').textContent = s.general.name;
  if (Date.now() - lastLocalSet < 600 || busyWithControl() || old === JSON.stringify(s)) return;
  render();
});
api.on('settings:tab', (t) => { if (PAGES[t]) { tab = t; render(); } });
$('#closeBtn').addEventListener('click', () => api.invoke('win:close'));
$('#minBtn').addEventListener('click', () => api.invoke('win:minimize'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !e.target.closest('input, textarea, [data-control]')) api.invoke('win:close'); });
initTooltips();

(async () => {
  STATE = await api.invoke('app:state');
  S = STATE.settings;
  const h0 = location.hash.slice(1);
  if (PAGES[h0]) tab = h0;
  render();
})();
