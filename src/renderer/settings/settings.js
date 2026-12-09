import { esc } from '../shared/markdown.js';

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
  const s = h('select', {}, ...options.map(([v, l]) => { const o = h('option', { value: v }, l); if (String(getPath(p)) === String(v)) o.selected = true; return o; }));
  s.addEventListener('change', async () => { await setPath(p, s.value); onChange?.(s.value); });
  return s;
}
function text(p, placeholder = '', cls = '') {
  const i = h('input', { type: 'text', placeholder, class: cls }); i.value = getPath(p) ?? '';
  i.addEventListener('change', () => setPath(p, i.value.trim()));
  return i;
}
function number(p, min, max, step = 1) {
  const i = h('input', { type: 'number', min, max, step }); i.value = getPath(p);
  i.addEventListener('change', () => { let v = Number(i.value); if (!Number.isFinite(v)) return; v = Math.min(max, Math.max(min, v)); i.value = v; setPath(p, v); });
  return i;
}
function range(p, min, max, step, fmt = (v) => v) {
  const out = h('span', { class: 'rv' }, fmt(getPath(p)));
  const i = h('input', { type: 'range', min, max, step }); i.value = getPath(p);
  i.addEventListener('input', () => { out.textContent = fmt(Number(i.value)); });
  i.addEventListener('change', () => setPath(p, Number(i.value)));
  return [i, out];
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
const btn = (label, onclick, cls = '') => h('button', { class: `btn ${cls}`, onclick }, label);
const card = (title, desc, ...rows) => h('div', { class: 'card' }, title ? h('h2', {}, title) : null, desc ? h('div', { class: 'desc', html: desc }) : null, ...rows);

// ---- pages ----------------------------------------------------------------------------------------
const TABS = [
  ['general', '🐼', 'Genel'],
  ['look', '🎀', 'Görünüm ve davranış'],
  ['model', '🧠', 'Model'],
  ['perm', '🛡️', 'İzinler'],
  ['notify', '🔔', 'Bildirim ve sesler'],
  ['voice', '🎙️', 'Konuşma'],
  ['log', '📜', 'İşlem kaydı'],
  ['about', '💚', 'Hakkında'],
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
        row('Senin adın', 'İstersen sana adınla hitap eder.', text('general.userName', 'ör. Tunahan')),
        row('Dil', null, select('general.language', [['tr', 'Türkçe'], ['en', 'English']])),
      ),
      card('Masaüstü', null,
        row('Her zaman üstte', 'Panda diğer pencerelerin üstünde durur.', toggle('general.alwaysOnTop')),
        row('Boyut', 'Pandanın ekrandaki büyüklüğü.', ...range('general.scale', 0.6, 2, 0.05, v => `${Math.round(v * 100)}%`)),
        row('Sohbet kısayolu', 'Her yerden sohbeti açıp kapatır. Örn: <code>Control+Alt+P</code>', text('general.shortcutChat', 'Control+Alt+P')),
        row('Oturum açılınca başlat', 'Bilgisayar açılınca panda da gelsin. (~/.config/autostart içine bir kısayol ekler)', h('label', { class: 'switch' }, auto, h('span'))),
        row('Uygulama menüsüne ekle', 'Başlat menüsünde "Pofuduk" kısayolu oluşturur.', h('label', { class: 'switch' }, menu, h('span'))),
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
        row('Aksesuar', null, select('appearance.accessory', [['none', 'Yok'], ['bow', 'Fiyonk 🎀'], ['scarf', 'Atkı 🧣'], ['leaf', 'Yaprak 🍃']])),
        row('Pembe yanaklar', null, toggle('appearance.blush')),
        row('Kontur çizgisi', 'Çizgi film görünümü.', toggle('appearance.outline')),
        row('Akıcılık', 'Tasarruf: en az işlemci. Akıcı: daha yumuşak hareket.', select('appearance.quality', [['saver', 'Tasarruf'], ['balanced', 'Dengeli'], ['smooth', 'Akıcı']])),
        row('Grafik işlemcisi', 'Yeniden başlatınca geçerli olur. Dahili GPU en az güç harcar.', select('appearance.gpu', [['igpu', 'Dahili GPU (önerilen)'], ['system', 'Sistem varsayılanı'], ['software', 'Yazılım (GPU yoksa)']])),
      ),
      card('Davranış', null,
        row('Ekranda dolaşsın', 'Arada bir kendi kendine yürür.', toggle('behavior.wander')),
        row('Dolaşma alanı', null, select('behavior.wanderArea', [['bottom', 'Ekranın altında'], ['anywhere', 'Her yerde']])),
        row('Hareketlilik', null, select('behavior.activity', [['calm', 'Sakin'], ['normal', 'Normal'], ['playful', 'Oyuncu']])),
        row('Uykuya dalma', 'Bu kadar dakika ilgilenilmezse uyur (0 = hiç).', number('behavior.sleepAfterMin', 0, 240)),
        row('Gece erken uyusun', '23:00–07:00 arası çabuk uykusu gelir.', toggle('behavior.nightSleep')),
        row('Yerçekimi', 'Bırakınca ekranın altına düşer.', toggle('behavior.gravity')),
        row('Sallanma hassasiyeti', 'Ne kadar sallayınca başı dönsün?', select('behavior.shakeSensitivity', [['low', 'Az'], ['normal', 'Normal'], ['high', 'Çok']])),
      ),
      card('Dene', null, h('div', { class: 'buttons' }, act('dance', 'Dans 💃'), act('wave', 'El salla 👋'), act('jump', 'Zıpla'), act('eat', 'Bambu ye 🎋'), act('spin', 'Dön'), act('celebrate', 'Kutla 🎉'), act('sleep', 'Uyu 💤'), act('wake', 'Uyan'))),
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
    ci.addEventListener('change', () => setPath('model.customInstructions', ci.value));
    return [
      card('Sağlayıcılar', 'Pofuduk hangi yapay zekâ ile düşünsün? Yerel modeller (Ollama, LM Studio) bilgisayarından dışarı veri göndermez. OpenAI uyumlu her sunucu eklenebilir (OpenRouter, vLLM, llama.cpp…).', list, h('div', { class: 'buttons' }, add)),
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
        row('Komut zaman aşımı', 'Saniye. Uzun süren komut durdurulur.', number('permissions.commandTimeoutSec', 5, 600)),
      ),
    ];
  },

  notify() {
    const test = (n) => btn('▶', () => api.invoke('settings:test-sound', n), 'ghost');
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
        row('Sistem bildirimi', 'KDE bildirimi olarak da gelir.', toggle('notifications.system')),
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
        h('div', { class: 'buttons' }, ...['boop', 'giggle', 'squeak', 'purr', 'yawn', 'dizzy', 'error', 'approval', 'reminder'].map(n => btn(`▶ ${n}`, () => api.invoke('settings:test-sound', n)))),
      ),
    ];
  },

  voice() {
    const v = S.voice;
    const found = h('span', { class: 'badge' }, '…');
    api.invoke('settings:whisper').then(u => { found.textContent = u ? `bulundu: ${u}` : 'bulunamadı'; found.className = `badge ${u ? '' : 'warn'}`; });
    const custom = v.sttUrl !== 'auto';
    const sttMode = seg(custom ? 'custom' : 'auto', [['auto', 'Otomatik bul'], ['custom', 'Adres gir']], async (val) => {
      await setPath('voice.sttUrl', val === 'auto' ? 'auto' : 'http://127.0.0.1:8080/v1/audio/transcriptions'); render();
    });
    const urlIn = custom ? text('voice.sttUrl', 'http://127.0.0.1:8080/v1/audio/transcriptions', 'wide') : null;
    const keyFor = (id, label) => secretInput(id, label, S._meta[`${id}Key`]);
    return [
      card('Ses tanıma (konuşarak yazma)', 'Mikrofon tuşuna basılı tutarak ya da bir kez tıklayarak konuşabilirsin. Ses bilgisayarındaki bir whisper sunucusunda yazıya çevrilir.',
        row('Sunucu', custom ? 'OpenAI uyumlu <code>/v1/audio/transcriptions</code> adresi.' : 'Çalışan bir whisper.cpp sunucusunu (ör. dikte uygulamanınki) kendisi bulur.', sttMode, custom ? null : found),
        urlIn ? h('div', { class: 'row' }, urlIn) : null,
        row('Konuşma dili', null, select('voice.sttLanguage', [['tr', 'Türkçe'], ['en', 'English'], ['auto', 'Otomatik']])),
        row('Konuşunca hemen gönder', 'Kapalıysa yazıya çevrilen metni önce düzenleyebilirsin.', toggle('voice.autoSend')),
        row('Sunucu anahtarı', 'Sadece uzak bir hizmet kullanıyorsan.', keyFor('stt')),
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
      h('div', { class: 'big' }, '🐼'), h('h2', { style: 'text-transform:none;font-size:20px;color:var(--ink)' }, `${S.general.name} 0.1`),
      h('p', { html: 'Masaüstünde yaşayan, sohbet edebilen ve iş yapabilen sevimli panda.<br>Bambu sever, uyur, dolaşır; sallarsan başı döner. 🎋' }),
      h('p', { html: '<b>Gizlilik:</b> Pofuduk kendiliğinden internete veri göndermez. Mesajların yalnızca seçtiğin model sağlayıcısına gider; yerel model kullanıyorsan bilgisayarından çıkmaz. API anahtarları sistem anahtarlığıyla şifrelenir.' }),
      h('p', { html: 'Kısayollar: çift tıkla → sohbet · sağ tık → menü · sürükle → taşı · salla → başı döner · başını okşa → mutlu olur.' }),
    )];
  },
};

function timeInput(p) {
  const i = h('input', { type: 'time' }); i.value = getPath(p);
  i.addEventListener('change', () => setPath(p, i.value));
  return i;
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

function providerCard(p, idx) {
  const active = S.model.active === p.id;
  const isDefault = ['ollama', 'anthropic', 'omniroute', 'lmstudio', 'openai'].includes(p.id);
  const update = async (field, value) => {
    const providers = S.model.providers.map((x, i) => i === idx ? { ...x, [field]: value } : x);
    await setPath('model.providers', providers);
  };
  const inp = (field, ph) => { const i = h('input', { type: 'text', placeholder: ph }); i.value = p[field] || ''; i.addEventListener('change', () => update(field, i.value.trim())); return i; };
  const dl = h('datalist', { id: `models-${p.id}` });
  const modelIn = inp('model', p.type === 'anthropic' ? 'claude-opus-5-5' : 'model adı'); modelIn.setAttribute('list', `models-${p.id}`);
  const status = h('span', { class: 'lh' });
  const fetchModels = btn('Modelleri getir', async () => {
    status.textContent = 'soruluyor…';
    const r = await api.invoke('settings:models', p.id);
    if (r?.error) { status.textContent = r.error; return; }
    dl.innerHTML = ''; for (const m of r.models) dl.append(h('option', { value: m }));
    status.textContent = `${r.models.length} model bulundu — kutuya tıklayıp seç.`;
    modelIn.focus();
  }, 'ghost');
  const keyBadge = p.hasKey ? h('span', { class: 'badge' }, p.keyEncrypted ? 'anahtar kayıtlı 🔒' : 'anahtar kayıtlı') : null;
  const useBtn = active ? h('span', { class: 'badge' }, '✓ kullanılıyor') : btn('Bunu kullan', async () => { await setPath('model.active', p.id); render(); });
  const grid = h('div', { class: 'grid' },
    h('label', {}, 'Ad'), inp('name', 'Ad'),
    h('label', {}, 'Tür'), (() => { const s = h('select', {}, h('option', { value: 'ollama' }, 'Ollama'), h('option', { value: 'openai' }, 'OpenAI uyumlu'), h('option', { value: 'anthropic' }, 'Anthropic (Claude)')); s.value = p.type; s.addEventListener('change', async () => { await update('type', s.value); render(); }); return s; })(),
    p.type !== 'anthropic' ? h('label', {}, 'Adres') : null, p.type !== 'anthropic' ? inp('baseUrl', p.type === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:8080/v1') : null,
    h('label', {}, 'Model'), h('div', { class: 'keyrow' }, modelIn, fetchModels), dl,
    h('label', {}, ''), status,
    h('label', {}, 'API anahtarı'), secretInput(p.id, p.type === 'anthropic' ? 'sk-ant-…' : 'gerekmiyorsa boş bırak', p.hasKey),
  );
  if (p.type === 'ollama') {
    const ctx = h('select', {}, ...[[4096, '4K (az bellek)'], [8192, '8K'], [16384, '16K (önerilen)'], [32768, '32K'], [65536, '64K']].map(([v, l]) => { const o = h('option', { value: v }, l); if ((p.contextLength || 16384) === v) o.selected = true; return o; }));
    ctx.addEventListener('change', () => update('contextLength', Number(ctx.value)));
    const th = h('select', {}, ...[['auto', 'Model karar versin'], ['off', 'Kapalı (hızlı)'], ['on', 'Açık']].map(([v, l]) => { const o = h('option', { value: v }, l); if ((p.think || 'auto') === v) o.selected = true; return o; }));
    th.addEventListener('change', () => update('think', th.value));
    grid.append(h('label', {}, 'Bağlam'), h('div', { class: 'keyrow' }, ctx, h('span', { class: 'lh' }, 'Uzun dosya ve klasör listeleri için büyük bağlam gerekir; ekran kartı belleği kullanır.')), h('label', {}, 'Düşünme'), th);
  }
  if (p.type === 'anthropic') {
    const eff = h('select', {}, ...[['auto', 'Varsayılan'], ['low', 'Düşük (hızlı)'], ['medium', 'Orta'], ['high', 'Yüksek'], ['xhigh', 'Çok yüksek'], ['max', 'En yüksek']].map(([v, l]) => { const o = h('option', { value: v }, l); if ((p.effort || 'medium') === v) o.selected = true; return o; }));
    eff.addEventListener('change', () => update('effort', eff.value));
    const fb = h('input', { type: 'checkbox' }); fb.checked = p.fallbacks !== false; fb.addEventListener('change', () => update('fallbacks', fb.checked));
    grid.append(h('label', {}, 'Düşünme düzeyi'), eff, h('label', {}, 'Yedek model'), h('div', { class: 'keyrow' }, h('label', { class: 'switch' }, fb, h('span')), h('span', { class: 'lh' }, 'Model yoğunsa Anthropic aynı isteği otomatik olarak yedek modelle yanıtlar (önerilir).')));
  }
  const del = !isDefault ? btn('Sil', async () => {
    const providers = S.model.providers.filter((_, i) => i !== idx);
    await setPath('model.providers', providers);
    if (S.model.active === p.id) await setPath('model.active', providers[0].id);
    render();
  }, 'ghost') : null;
  const note = p.type === 'anthropic'
    ? h('div', { class: 'note', html: 'Anahtar: <b>console.anthropic.com</b> → API Keys. Anahtar girmezsen sistemdeki <code>ANTHROPIC_API_KEY</code> ya da <code>ant auth login</code> girişi kullanılır.' })
    : p.id === 'ollama' ? h('div', { class: 'note', html: 'Araç kullanabilen bir model seç (ör. <code>qwen2.5-coder:14b</code>, <code>qwen3</code>, <code>llama3.1</code>).' }) : null;
  return h('div', { class: `prov${active ? ' active' : ''}` }, h('div', { class: 'ph' }, h('div', { class: 'pt' }, p.name), keyBadge, useBtn, del), grid, note);
}

// ---------------------------------------------------------------------------------------------
function render() {
  const nav = $('#nav'); nav.innerHTML = '';
  for (const [id, icon, label] of TABS) {
    const b = h('button', { class: id === tab ? 'active' : '' }, h('span', { class: 'ni' }, icon), label);
    b.addEventListener('click', () => { tab = id; location.hash = id; render(); });
    nav.append(b);
  }
  $('#tabTitle').textContent = TABS.find(t => t[0] === tab)[2];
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
  const a = document.activeElement;
  if (Date.now() - lastLocalSet < 600 || (a && a.matches('input, select, textarea')) || old === JSON.stringify(s)) return;
  render();
});
api.on('settings:tab', (t) => { if (PAGES[t]) { tab = t; render(); } });
$('#closeBtn').addEventListener('click', () => api.invoke('win:close'));
$('#minBtn').addEventListener('click', () => api.invoke('win:minimize'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.target.matches('input, textarea, select')) api.invoke('win:close'); });

(async () => {
  STATE = await api.invoke('app:state');
  S = STATE.settings;
  const h0 = location.hash.slice(1);
  if (PAGES[h0]) tab = h0;
  render();
})();
