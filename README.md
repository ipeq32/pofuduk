# 🐼 Pofuduk

Masaüstünde yaşayan, sohbet edebilen ve bilgisayarda iş yapabilen sevimli bir panda. Kısa adı **Pofi**.

## Başlatma

```bash
~/Projeler/pofuduk/bin/pofuduk          # ya da: npm start
```

- İlk açılışta panda ekranın sağ altına oturur. Tepside (sistem çekmecesi) de simgesi çıkar.
- **Ayarlar → Genel** bölümünden uygulama menüsüne eklenebilir ve oturum açılınca kendiliğinden başlatılabilir. İkisi de varsayılan olarak kapalıdır.
- Komut satırından da kullanılabilir:

  ```bash
  bin/pofuduk --chat                       # sohbeti aç
  bin/pofuduk --settings                   # ayarları aç
  bin/pofuduk --toggle                     # pandayı gizle/göster
  bin/pofuduk --task "İndirilenler'i düzenle"   # arka planda görev ver
  ```

  Pofuduk zaten açıksa bu komutlar çalışan pandaya iletilir.

## Neler yapabilir?

| | |
|---|---|
| **Sürükle bırak** | Pandayı tutup istediğin yere taşıyabilirsin. Yer çekimi açıksa bırakınca ekranın altına düşer. |
| **Salla** | Sürüklerken hızlı hızlı sallarsan başı döner: gözleri spiral olur, başının üstünde yıldızlar döner. |
| **Sev** | Fareyi başında gezdirince kalpler çıkar. |
| **Tıkla** | Tıklayınca kıkırdar, kulaklarını oynatır ya da el sallar. Çok tıklarsan "Çok gıdıklandım!" der. Çift tık sohbeti, sağ tık menüyü açar. Tabelayı tutarken tıklarsan tabelayı indirir. |
| **Kendi hayatı** | Canı sıkılınca ekranın altında dolaşır, esner, gerinir, bambu yer, dans eder. Uzun süre ilgilenilmezse ya da gece olunca başına uyku şapkasını takıp uyur. |
| **Sohbet** | Yazarak ya da mikrofonla konuşabilirsin. Kısayolu `Ctrl+Alt+P`; aşağıdaki nota bak. Cevapları sesli de okuyabilir. |
| **Görevler** | Komut çalıştırır, dosya okur, yazar ve arar, klasör listeler. Web sayfası okur, pano kullanır, hatırlatıcı kurar, sistem durumunu söyler. |
| **Görev bitince** | Sen başka işle uğraşırken görevi bitirirse "Bitti!" tabelasıyla zıplar, konfeti atar ve ses çıkarır. İstersen ekranın üstünden ipli bir afiş sarkıtır ya da KDE bildirimi gönderir. Bunların hepsi ayarlanabilir. |

> **Kısayol notu (Wayland).** Pofuduk, pandayı ekranda serbestçe konumlandırabilmek için XWayland üzerinde çalışır. KDE varsayılan olarak XWayland uygulamalarına tuş birleşimlerini iletmez. Bu yüzden `Ctrl+Alt+P`, odak Wayland'a özgü bir pencerede iken çalışmayabilir. Her zaman çalışan yol bir KDE kısayolu tanımlamaktır:
>
> 1. **Sistem Ayarları → Klavye → Kısayollar** bölümünü aç.
> 2. **Yeni ekle → Komut ya da betik** seç.
> 3. Komut olarak `~/Projeler/pofuduk/bin/pofuduk --chat` yaz.
> 4. İstediğin tuşu ata.

## Model bağlama (Ayarlar → Model)

Birden fazla sağlayıcı ekleyebilirsin. Hangisinin kullanılacağını sohbet penceresinin altındaki model çipinden seçersin.

- **Ollama.** Varsayılandır ve `qwen2.5-coder:14b` modelini kullanır. Bilgisayardan dışarı veri çıkmaz.
  - Pofuduk, Ollama'nın kendi API'sini kullanır. Böylece bağlam penceresi ayarlanabilir; varsayılanı 16K'dır.
  - Ollama'nın kendi varsayılanı 4K'dır ve uzun klasör listelerini kesip yanlış cevaplara yol açar.
  - Araç kullanabilen bir model gerekir: qwen2.5-coder, qwen3, llama3.1 vb.
- **OpenAI uyumlu.** OmniRoute, LM Studio, vLLM, llama.cpp, OpenRouter, OpenAI gibi servislerle çalışır. Adres, model ve gerekirse anahtar girilir.
  - Bazı modeller araç çağrısını düz metin olarak yazar. Pofuduk bunu da tanır.
- **Claude (Anthropic).** Varsayılan model `claude-opus-5-5`, efor düzeyi ayarlanabilir.
  - Anahtar alanı boş bırakılırsa `ANTHROPIC_API_KEY` ortam değişkeni ya da `ant auth login` oturumu kullanılır.
  - "Yedek model" seçeneği varsayılan olarak açıktır. Anthropic tarafında model yoğunsa istek başka bir Claude modeline yönlendirilebilir. İstemiyorsan kapat.

API anahtarları sistemin anahtar zincirinde (KWallet) şifreli saklanır. Anahtar zinciri yoksa ayarlar bunu açıkça söyler.

## Güvenlik ve izinler (Ayarlar → İzinler)

- Her araç için ayrı ayrı **Otomatik / Sor / Kapalı** seçilebilir.
  - Okuma araçları varsayılan olarak otomatiktir.
  - Komut çalıştırma, dosya yazma, web, pano ve dosya açma her seferinde sorar.
  - Onay kartında üç seçenek vardır: "İzin ver", "Bu görev boyunca izin ver" ve "Reddet".
- **Tehlikeli komutlar her zaman sorulur**, "Otomatik" seçili olsa bile. Örnekler: `rm -r`, `sudo`, `dd`, `mkfs`, paket kurma ve kaldırma, `curl | sh`, `git push --force`.
- **İzin verilen klasörler** listesi vardır. Varsayılan liste: Projeler, Belgeler, Masaüstü, İndirilenler.
  - Bu klasörlerin dışına çıkmak sorulur ya da yasaklanır.
  - `.ssh`, `.gnupg`, tarayıcı profilleri, `.env` ve anahtar dosyaları gibi hassas yerler hep sorulur.
- **Yerel ağ engeli** açıktır: web aracı `localhost`, `192.168.x.x` gibi iç adreslere gidemez.
- **Ortam temizliği.** Komutlar, adında anahtar, şifre ya da token geçen ortam değişkenleri silinmiş olarak çalışır.
- **Zaman aşımı.** Komutlar zaman aşımında bütün süreç grubuyla birlikte durdurulur.
- **Yedek.** Bir dosyanın üzerine yazmadan önce yedeği alınır.
- **Güvenilmeyen içerik.** Web sayfası ve dosya içerikleri modele "güvenilmeyen veri" olarak işaretlenip verilir.
- **Kayıt.** Yapılan her işlem **İşlem kaydı** sekmesinde görünür. Kayıt `audit.jsonl` dosyasına yazılır.
- **Pencere güvenliği.** Arayüz pencereleri sandbox'lıdır, CSP uygulanır ve IPC izin listesiyle sınırlıdır. Dış bağlantılar yalnızca tarayıcıda açılır. Mikrofon izni yalnızca sohbet penceresine verilir.

## Ses ve konuşma (Ayarlar → Konuşma, Bildirim ve sesler)

- **Sesler.** Tıklama, sevme, baş dönmesi, uyuma ve görev bitişi için ayrı ayrı açılıp kapatılabilir.
  - Görev bitiş sesi için kendi ses dosyanı seçebilirsin.
  - Ses seviyesi ve sessiz saatler ayarlanabilir.
- **Mikrofon (ses → yazı).** Çalışan bir whisper.cpp sunucusunu kendisi bulur. İstenirse başka bir adres de verilebilir. Kayıt `ffmpeg` ile 16 kHz WAV'a çevrilir.
- **Sesli cevap.** Üç seçenek vardır:
  - "Panda sesi": kısa, sevimli mırıltılar.
  - Piper: yerel, gerçek ses.
  - OpenAI uyumlu bir TTS sunucusu.

## Performans

Pofuduk, 3D sahneyi ekran kartını yormadan çizer:

- **Çizim.** Yalnızca 270×380 piksellik bir pencerede çalışır. Varsayılan olarak tümleşik GPU (AMD) kullanılır; NVIDIA kartı oyunlara ve Ollama'ya kalır.
- **Kare hızı duruma göre iner.** Hareket varken 30 fps, boşta 15 fps, uyurken 8 fps.
- **Gizlenince durur.** Panda gizlenince çizim tamamen durur. Gizlemek için tepsi menüsünü, sağ tıktaki "Bir süre gizle" seçeneğini ya da `--toggle` kullanabilirsin.
- **Dokunulmazsa uyur.** 10 dakika dokunulmazsa uyur ve kare hızı en alta iner.

Ölçülen değerler (Ryzen 9 9950X3D):

| Durum | CPU (tek çekirdek) | Bütün CPU'ya oranla |
|---|---|---|
| Hareket ederken (tabela, yürüme, dans) | ~%6.5 | ~%0.2 |
| Boşta | ~%3.6 | ~%0.1 |
| Uyurken | ~%2.4 | ~%0.1 |
| Gizliyken | ~%0.3 | ~%0.01 |

Bellek bütün süreçlerin toplamında yaklaşık 380 MB'tır (PSS).

**Ayarlar → Görünüm ve davranış** bölümünde iki seçenek vardır: "Akıcılık" (Tasarruf / Dengeli / Akıcı) ve "Grafik işlemcisi" (Dahili / Sistem / Yazılım).

## Dosyalar

```
bin/pofuduk                 başlatıcı (XWayland + tümleşik GPU ortamı)
src/main/                   ana süreç: pencereler, ayarlar, IPC, ses, tepsi
src/main/agent/             görev ajanı, araçlar, izin politikası, işlem kaydı
src/main/llm/               model bağdaştırıcıları: anthropic, ollama, openai uyumlu
src/renderer/pet/           panda: three.js sahnesi, animasyon, davranışlar
src/renderer/chat|settings|banner/   sohbet, ayarlar ve afiş pencereleri
assets/model/panda.glb      Blender'da yapılmış panda modeli (+ önizlemeler)
assets/blender/build_panda.py   modeli baştan üreten Blender betiği
assets/MODEL_CONTRACT.md    modelin parça adları ve eksen sözleşmesi
```

Kullanıcı verileri `~/.config/pofuduk/` altında durur: ayarlar, şifreli anahtarlar, sohbet geçmişi, işlem kaydı ve üretilen simgeler.

### Modeli yeniden üretmek

```bash
blender -b --factory-startup --python assets/blender/build_panda.py -- \
    --out assets/model/panda.glb --previews assets/model --icons assets/icons
```

Model, `MODEL_CONTRACT.md` dosyasındaki parça adlarına uyduğu sürece başka bir panda (ya da başka bir hayvan) da konabilir. `panda.glb` yoksa uygulama kod içinde çizilen yedek pandayı kullanır.

## Sorun giderme

- **Panda siyah bir kutu olarak görünüyor ya da hiç görünmüyor.**
  - Ayarlar → Görünüm ve davranış → Grafik işlemcisi seçeneğini "Yazılım" yap ve yeniden başlat.
  - Yeniden başlatmak için tepsi menüsünden çıkıp tekrar aç.
- **İlk anahtar kaydında KWallet şifre soruyor.** Bu normaldir: anahtarı şifreli saklamak için cüzdan açılır.
- **Model saçmalıyor ya da yanlış sayıyor.**
  - Ollama sağlayıcısında bağlamı 16K ya da üstüne çek.
  - Araç desteği olan bir model seç.
- **Geliştirici değişkenleri:**

  | Değişken | Ne yapar |
  |---|---|
  | `POFUDUK_PROFILE=<klasör>` | Ayrı bir veri klasörüyle çalışır |
  | `POFUDUK_DEBUG=1` | Arayüz konsolunu terminale yazar |
  | `POFUDUK_DEBUG_PORT=<port>` | Uzaktan hata ayıklamayı açar; yalnızca test için |
