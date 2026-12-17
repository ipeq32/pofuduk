# 🐼 Pofuduk

Masaüstünde yaşayan, sohbet edebilen ve bilgisayarda iş yapabilen sevimli bir panda. Kısa adı **Pofi**.

<p align="center"><img src="docs/pofuduk.gif" alt="Pofi el sallayıp Merhaba! der, dans eder, sonra konfetiler arasında Bitti! tabelasını kaldırır" width="400"></p>

| Selam verirken | Bambu yerken | Sevinirken |
|---|---|---|
| ![Pofi konuşma balonuyla: Merhaba, ben Pofi!](docs/pofuduk-merhaba.png) | ![Pofi oturmuş bambu yiyor](docs/pofuduk-bambu.png) | ![Pofi konfetiler arasında Yaşasın! tabelası tutuyor](docs/pofuduk-yasasin.png) |

| Sohbet | Ayarlar |
|---|---|
| <img src="docs/sohbet.png" alt="Sohbet penceresi: Pofi'nin karşılaması ve örnek görev önerileri" width="280"> | <img src="docs/ayarlar.png" alt="Ayarlar penceresi: Genel bölümü" width="520"> |

*(Görüntüler ve hareketli görüntü 0.1.11'den, bir Linux bilgisayarında sanal ekranda, boş bir profille alındı. Panda saydam bir pencerede çizilir, masaüstünde arkasında ne varsa o görünür; burada düz bir arka planın üstüne kondu. Hareketli görüntüdeki el sallama, dans ve "Bitti!" tabelası çekim için art arda tetiklendi; panda bunları kendiliğinden, sohbette istenince ya da bir görev bitince yapar.)*

## Kurulum

Pofuduk Linux, Windows ve macOS için paketlenir. Kurulum dosyalarını `.github/workflows/paketler.yml` iş akışı (GitHub Actions) her sistemin kendi makinesinde derler. Ardından her paketi bir kez `--smoke` ile açar ve şunları denetler: pandanın modeli yüklenip çiziliyor mu, ayarlar ve sohbet açılıyor mu, komut çalışıyor mu, sistem bilgisi okunuyor mu, eksik dosya var mı.

> **Durum (0.1.11).** Linux (AppImage, deb, rpm), Windows (x64, ARM) ve macOS (Apple Silicon, Intel) paketleri GitHub Actions'ta derlendi. Denetim Linux'ta ve Windows'ta x64 uygulamasını, macOS'ta Apple Silicon uygulamasını açar; pandanın penceresinin saydam olduğuna da bakar. Üçünde de geçti. AppImage ayrıca bir Linux bilgisayarında sanal ekranda açılıp denendi. Windows x64 kurulum dosyası GitHub'ın Windows Server 2025 makinesinde kurulup açıldı: panda arka plansız göründü, panda penceresinin ve üstten afişin boş yerlerine yapılan tıklamalar arkadaki pencereye gitti. Uygulama içinden güncelleme de GitHub Actions'ta denendi: Windows x64 kurulumu, AppImage, deb ve macOS Apple Silicon uygulaması kendini 0.1.80'den 0.1.81'e güncelleyip yeniden açıldı, ayarlar korundu; deb'de yönetici izni reddedilince eski sürüm çalışmaya devam etti ve nedenini söyledi. Windows'ta panda penceresinin görev çubuğunun üstünde durduğu ölçüldü (0.1.2'de altındaydı). deb, rpm, Windows kurulum sihirbazı, Windows ARM ve macOS Intel gerçek bir bilgisayarda; rpm, Windows ARM ve macOS Intel'in kendini güncellemesi ve deb'deki gerçek şifre penceresi henüz denenmedi. 0.1.4'te gelen dokunma, tırmanma, ziyaretçiler ve oyunlar yalnızca bir Linux bilgisayarında sanal ekranda, uydurma bir pencere listesiyle denendi; gerçek bir masaüstünde, Windows'ta ve macOS'ta henüz denenmedi. 0.1.5'in güncellemeden sonra X11'de açılma düzeltmesi bir Linux bilgisayarında, ayrı bir iç içe KDE (KWin) oturumunda yayımlanmış 0.1.4'ten iki deneme sürümüne güncellenerek denendi; gerçek bir KDE masaüstünde de 0.1.4 kendini 0.1.5'e güncelledi ve yeni sürüm X11'de açıldı. Oyunların akıcılığı ve 0.1.6'nın oyunlardaki daha düşük işlemci kullanımı yalnızca 60 Hz'lik sanal ekranlarda ölçüldü. 0.1.7'nin macOS paketleri GitHub Actions'ın Apple Silicon ve Intel Mac'lerinde Developer ID ile imzalandı ve Apple onayından geçti; Gatekeeper iki uygulamayı da "Notarized Developer ID" olarak kabul etti ve Apple Silicon uygulaması sıkılaştırılmış çalışma ortamında (hardened runtime) açılıp denetimden geçti. Gerçek bir Mac'te tarayıcıdan indirilip açılması, bu ortamda mikrofonla konuşarak yazma ve imzalı sürümün kendini güncellemesi henüz denenmedi. 0.1.11'deki bambu çayı ve isimsiz kullanım sayımı yalnızca bir Linux bilgisayarında, depodan çalıştırılarak denendi; sayım bu bilgisayarda çalışan bir Worker'a gönderildi. Dosyalar [Sürümler](https://github.com/ipeq32/pofuduk/releases) sayfasında.

| Sistem | Dosya | Kurulum |
|---|---|---|
| **Windows 10/11** (x64, ARM) | `Pofuduk-<sürüm>-win-x64.exe` ya da `-win-arm64.exe` | Çift tıkla, sihirbazı izle. Başlat menüsüne ve masaüstüne kısayol ekler; yönetici yetkisi istemez. |
| **macOS** (Apple Silicon, Intel) | `Pofuduk-<sürüm>-mac-arm64.dmg` ya da `-mac-x64.dmg` | Aç, Pofuduk'u **Uygulamalar** klasörüne sürükle. |
| **Ubuntu / Debian** | `Pofuduk-<sürüm>-linux-amd64.deb` | `sudo apt install ./Pofuduk-*.deb` |
| **Fedora / openSUSE** | `Pofuduk-<sürüm>-linux-x86_64.rpm` | `sudo dnf install ./Pofuduk-*.rpm` |
| **Diğer Linux** (Arch, CachyOS…) | `Pofuduk-<sürüm>-linux-x86_64.AppImage` | `chmod +x Pofuduk-*.AppImage`, sonra çalıştır. Kurulum gerekmez. |

**Windows'ta tek satırla kurulum.** PowerShell'i açıp şunu yapıştır:

```powershell
irm https://raw.githubusercontent.com/ipeq32/pofuduk/main/kur.ps1 | iex
```

Betik ([`kur.ps1`](kur.ps1)) son sürümün bilgisayarına uyan kurulum dosyasını (x64 ya da ARM) GitHub'dan indirir, boyutunu ve SHA-512 özetini sürümün `latest.yml` dosyasıyla denetler, sihirbaz açmadan ve yönetici izni istemeden kullanıcı hesabına kurar, Pofuduk'u başlatır. Yeniden çalıştırılırsa son sürümü kurulu olanın üstüne kurar. PowerShell'in indirdiği dosyada tarayıcınınkindeki "internetten indirildi" işareti olmadığı için aşağıdaki Windows uyarısının bu yolda çıkmaması beklenir. GitHub Actions'ta Windows Server 2025'te Windows PowerShell 5.1 ve PowerShell 7 ile, Windows 11 ARM'de de denendi: hiçbir uyarı çıkmadan kurdu (ARM'de ARM sürümünü seçti) ve başlattı, uygulama açıkken yeniden kurdu, kaldırma kaydı sildi. Gerçek bir Windows 10/11 bilgisayarda ve Akıllı Uygulama Denetimi (Smart App Control) açıkken henüz denenmedi. winget paketi Microsoft'un incelemesinde; kabul edilince komutu buraya eklenecek.

**Microsoft Store.** Pofuduk, Microsoft Store'da *Pofuduk Panda* adıyla yayında: <https://apps.microsoft.com/detail/9N9LNWN95PN6>. Store'a her sürüm Microsoft'un sertifikasyonundan geçtikten sonra çıkar, bu yüzden Store'daki sürüm GitHub'dakinden biraz geride olabilir. Store'dan gerçek bir bilgisayara kurulması henüz denenmedi. Store sürümü Windows 10/11 için x64 ve ARM paketleridir ve yukarıdaki kurulumdan şu noktalarda ayrılır:

- Yeni sürümleri Store getirir. Pofuduk'un kendi güncelleme denetimi kapalıdır, GitHub'a yeni sürüm sorulmaz.
- Oturum açılınca başlatma varsayılan olarak kapalıdır; Windows'un **Ayarlar → Uygulamalar → Başlangıç** bölümünden açılıp kapatılır. **Ayarlar → Genel**'deki **Başlangıç ayarlarını aç** düğmesi o bölümü açar.
- Komut satırında `pofuduk --chat` gibi komutlar doğrudan çalışır.
- Windows, paketli uygulamaların AppData altında oluşturduğu dosyaları (ayarlar, şifreli anahtarlar, sohbet geçmişi) pakete ayrılmış `%LOCALAPPDATA%\Packages\TunahanPEK.PofudukPanda_…` klasöründe tutar.

x64 paketi GitHub Actions'ta Windows Server'da geçici bir sertifikayla imzalanıp kuruldu, `pofuduk` komutuyla paket içinde açılış denetiminden (`--smoke`) geçti; güncelleme denetiminin kapalı olduğu ve paket sürümünün doğru olduğu doğrulandı, sonra kaldırıldı. ARM paketi derlendi ama kurulmadı. Store'dan gerçek kurulum, oturum açılışında başlama, paket içinde mikrofonla konuşma ve gerçek bir Windows 10/11 bilgisayar henüz denenmedi.

**İlk açılışta güvenlik uyarısı.** Windows ve Linux paketleri bir geliştirici sertifikasıyla imzalı değil, bu yüzden sistem bir kez uyarabilir. macOS paketleri 0.1.7'den beri imzalı:

- **Windows:** "Windows bilgisayarınızı korudu" çıkarsa **Ek bilgi → Yine de çalıştır**.
- **macOS:** 0.1.7'den beri uygulama Apple'ın Developer ID sertifikasıyla imzalı ve Apple onaylı (notarized), "doğrulanamadı" uyarısı çıkmamalı; macOS yalnızca internetten indirilen her uygulamada sorduğu gibi açmak isteyip istemediğini sorar, **Aç** de. Mac'te daha önce imzasız bir Pofuduk kullandıysan ilk açılışta kayıtlı anahtarlar için bir kez Anahtar Zinciri izni sorulabilir; **Her Zaman İzin Ver** de. 0.1.6 ve öncesi imzasız: Pofuduk'a sağ tıklayıp **Aç** de, çıkan pencerede yine **Aç**. "Hasarlı" derse Terminal'de bir kez `xattr -dr com.apple.quarantine /Applications/Pofuduk.app` çalıştır.
- **Ubuntu 24.04 ve sonrası:** AppImage, Electron'un korumalı alanı (sandbox) yüzünden açılmayabilir. `.deb` paketini kullan; kurulum betiği gereken AppArmor profilini kendisi ekler.

İlk açılışta panda ekranın sağ altına, görev çubuğunun (macOS'ta Dock'un) üstüne oturur. Tepside (macOS'ta menü çubuğunda) simgesi çıkar. **Ayarlar → Genel** bölümünden oturum açılınca kendiliğinden başlatılabilir; varsayılan olarak kapalıdır.

**Güncelleme.** 0.1.3 ile birlikte Pofuduk yeni sürümü kendisi bulur. Panda yeni sürümü bir kez söyler, sağ tık menüsünde ve tepside **Güncelle** çıkar. Windows kurulumunda, Uygulamalar klasöründeki macOS uygulamasında, AppImage'da ve .deb paketinde dosyayı indirir, doğrular, kurar ve yeniden açılır; .deb'de yönetici şifresi sorulur. .rpm'de indirme sayfasını açar. Denetim **Ayarlar → Hakkında** bölümünden kapatılır. Microsoft Store sürümünü Store günceller. Açıkken günde birkaç kez GitHub'daki son sürümün bilgi dosyasını okur; bununla bir şey gönderilmez. 0.1.2 ve öncesinden bir kez elle güncellemek gerekir.

**İsimsiz kullanım sayımı.** Kaç kişinin Pofuduk kullandığını görebilmek için Pofuduk açıkken günde bir kez `pofuduk.kshup.com`'a küçük bir istek gönderir: ilk gönderimde oluşturulan rastgele bir kurulum numarası, sürüm numarası, işletim sistemi ve işlemci türü. Adın, ayarların, mesajların ve dosyaların gönderilmez; sunucu IP adresini veritabanına yazmaz, her kurulum için günde tek bir satır tutar ve bir yıldan eski satırları siler. İlk istek açılıştan beş dakika sonra gider. **Ayarlar → Hakkında → İsimsiz kullanım sayımı** bölümünden kapatılır. Microsoft Store sürümü bu sayımı yapmaz.

### Komut satırı

```bash
pofuduk --chat                          # sohbeti aç
pofuduk --settings                      # ayarları aç
pofuduk --toggle                        # pandayı gizle/göster
pofuduk --task "İndirilenler'i düzenle" # arka planda görev ver
```

Pofuduk zaten açıksa bu komutlar çalışan pandaya iletilir. Windows'ta kurulum klasöründeki `Pofuduk.exe --chat` (Microsoft Store sürümünde `pofuduk --chat`), macOS'ta `open -a Pofuduk --args --chat` biçiminde çağrılır.

### Sistemler arası farklar

| | Linux | Windows | macOS |
|---|---|---|---|
| Panda, sohbet, görevler, sesler | ✓ | ✓ | ✓ |
| Claude Code / Codex iş bitti haberi | ✓ | ✓ | ✓ |
| Ajan soru sorunca, plan onayı beklerken haber | ✓ | ✓ | ✓ |
| İşlemci, bellek, disk, uzun süre açık kalma uyarıları | ✓ | ✓ | ✓ |
| Bekleyen güncelleme | ✓ (çekirdek, NVIDIA: yeniden başlatma) | ✓ (Windows Update: yeniden başlatma) | ✓ (macOS'un bulduğu güncellemeler) |
| İşlemci ısınması | ✓ (°C, hwmon) | ✓ (°C, ACPI ısı bölgeleri; her anakart bildirmez) | ✓ (ısı yüzünden yavaşlama; °C root ister) |
| Yapay zeka limitleri | ✓ (ai-usage servisi, yoksa önbelleği ya da Codex kayıtları) | ✓ (ai-usage önbelleği ya da Codex kayıtları) | ✓ (ai-usage önbelleği ya da Codex kayıtları) |
| whisper sunucusunu kendiliğinden bulma | ✓ (`/proc`) | ✓ (süreç komut satırı) | ✓ (`ps`) |
| Uygulama menüsü kısayolu | ✓ (.desktop) | ✓ (Başlat menüsü; kurulumda zaten eklenir) | Uygulamalar klasörü (.dmg ile) |
| Görevlerdeki komutlar | bash | PowerShell | zsh |

Windows ve macOS sütunları kodun o sistemde ne yaptığını gösterir; ikisi de henüz gerçek bir Windows ya da Mac'te denenmedi. Bu sistemlerde pandanın boş alanlarından tıklama alttaki pencereye geçer. Linux'ta bu iş pencere şekliyle, Windows ve macOS'ta fare pandanın üstüne gelince tıklamayı açıp kapatarak yapılır.

### Kaynak koddan

```bash
npm install
npm start                 # Linux'ta bin/pofuduk da olur
```

Linux'ta Wayland oturumunda Pofuduk kendini bir kez XWayland ile yeniden başlatır (pandayı ekranda serbestçe konumlandırabilmek için). Dahili GPU seçiliyse Mesa ayarlarını da kendisi verir.

### Paketleri derlemek

```bash
npm run dist:linux        # AppImage, deb, rpm  (deb/rpm için fpm'in ihtiyaçları: libcrypt.so.1, rpmbuild)
npm run dist:win          # Windows'ta; Linux'ta Wine gerekir
npm run dist:mac          # yalnızca macOS'ta
```

Çıktılar `dist/` klasörüne yazılır. Türkçe dil ayarlı bir Linux'ta Windows paketi derlenecekse komutun başına `LC_ALL=C.UTF-8` ekle: NSIS, Türkçedeki noktalı/noktasız "i" yüzünden kendi komutlarını tanıyamıyor.

Sürüm çıkarmak için depoyu GitHub'a gönderip `v0.1.0` gibi bir etiket itmek yeter. İş akışı üç sistemde derler, sınar ve dosyaları **taslak** bir sürüme koyar. Sen yayınlayana kadar kimse göremez. Yayınlamadan önce `package.json` içindeki `homepage`, `author` ve `build.linux.maintainer` alanlarını kendi bilgilerinle değiştir; şu an yer tutucu değerler var.

## Neler yapabilir?

| | |
|---|---|
| **Sürükle bırak** | Pandayı tutup istediğin yere taşıyabilirsin. Yer çekimi açıksa bırakınca ekranın altına düşer. |
| **Salla** | Sürüklerken hızlı hızlı sallarsan başı döner: gözleri spiral olur, başının üstünde yıldızlar döner. |
| **Sev** | Fareyi başında gezdirince kalpler çıkar. |
| **Tıkla** | Nereye tıkladığına bakar: yanağına tıklayınca yanakları ezilir, basılı tutarsan sıkılır; göbeğine tıklayınca kıkırdar; ayağına tıklayınca ayaklarını kaldırıp tekmeler; kulağına tıklayınca kulağını oynatır; patisine tıklayınca beşlik çakar. Başına tıklayınca kıkırdar ya da el sallar. Şapkası ve atkısı başı ve gövdesi sayılır. Çok tıklarsan "Çok gıdıklandım!" der. Çift tık sohbeti, sağ tık menüyü açar. Tabelayı tutarken tıklarsan tabelayı indirir. |
| **Kendi hayatı** | Canı sıkılınca ekranın altında dolaşır, esner, gerinir, bambu yer (ısırır, çiğner, kırıntılar saçılır), bambu çayı içer (buharı tüten bardağı üfler, gözlerini kapatıp yudumlar), dans eder. Alttaki panelin ya da bir pencerenin üstündeyse ara sıra kenarına oturup ayaklarını sallar. Arada bir yakındaki bir pencerenin üstüne kendisi zıplar, bir süre sonra iner. Pencere yüksekse kenarına tutunur, debelenir, alnından ter damlar ve kendini yukarı çeker; arada bir kayıp düşer (menüden oturtursan kaymaz); onu bir pencerenin üst kenarına bırakırsan orada oturur. Pencere taşınınca onunla gider, kapanınca ya da önü kapanınca aşağı atlar. Sağ tık menüsündeki "Bir kenara otur" ile de oturtabilirsin. (Pencerelerin yeri KDE Plasma'da KWin'den, Windows'ta ve macOS'ta sistemin pencere listesinden okunur; yalnızca konum ve boyut, başlık ya da içerik değil. GNOME gibi bunu söylemeyen masaüstlerinde yalnızca panelin kenarına oturur.) Uzun süre ilgilenilmezse ya da gece olunca başına uyku şapkasını takıp uyur. |
| **Aksesuarlar** | Başına şapka, taç, kulaklık, çiçek, fiyonk ya da yaprak; yüzüne gözlük ya da güneş gözlüğü; boynuna atkı ya da papyon takılır (**Ayarlar → Görünüm ve davranış**). Atkıda ve şapkada "mozaik_panda" yazar: yazı kaldırılabilir, değiştirilemez. Uyumadan önce başındakini ve gözlüğünü patisiyle çıkarıp yanına koyar, uyanınca geri takar. Atkı herkeste takılı gelir; istersen kaldırırsın. |
| **Ziyaretçiler** | Arada bir bir kuş uçup geçer; panda başını çevirip bakar, çoğu zaman zıplayıp yakalamaya çalışır, yakalarsa göğsünde tutup bırakır. Baharla yazın burnuna kelebek konar ve hapşırır, kışın kar yağar. Hepsi saate ve rastlantıya göre uydurulur; bilgisayardan bir şey okunmaz. **Ayarlar → Görünüm ve davranış → Ziyaretçiler** ile kapatılır. |
| **Oyunlar** | Sağ tık → Oyna: **Top sektirme** (top başına düşerken pandaya tıklarsın, kafa atar; rekor tutulur), **Kuş avı** (30 saniye; kuş tepesinden geçerken tıklarsın), **Ce-ee** (gözlerini kapatınca tıklarsın; 5 tur). Bitirmek için pandayı tutup salla (tutup sürüklemek de yeter); panda oyunun bittiğini söyler. Oyunlar **Ayarlar → Görünüm ve davranış → Oyna** kartından da başlatılır, **Oyunlar** anahtarıyla kapatılır. |
| **Sohbet** | Yazarak ya da mikrofonla konuşabilirsin. Kısayolu `Ctrl+Alt+P`; aşağıdaki nota bak. Cevapları sesli de okuyabilir. |
| **Görevler** | Komut çalıştırır, dosya okur, yazar ve arar, klasör listeler. Web sayfası okur, pano kullanır, hatırlatıcı kurar, sistem durumunu söyler. |
| **Görev bitince** | Sen başka işle uğraşırken görevi bitirirse "Bitti!" tabelasıyla zıplar, konfeti atar ve ses çıkarır. İstersen ekranın üstünden ipli bir afiş sarkıtır ya da sistem bildirimi gönderir. Bunların hepsi ayarlanabilir. |
| **Takip** | Yapay zeka limitlerini (ai-usage), Claude Code, Codex ve başka kodlama araçlarının iş bitişlerini ve sistem sağlığını izler, gerektiğinde tepki verir. Ara sıra kendiliğinden laf atar. Ayrıntılar aşağıda. |

> **Kısayol notu (Wayland).** Pofuduk, pandayı ekranda serbestçe konumlandırabilmek için XWayland üzerinde çalışır. KDE varsayılan olarak XWayland uygulamalarına tuş birleşimlerini iletmez. Bu yüzden `Ctrl+Alt+P`, odak Wayland'a özgü bir pencerede iken çalışmayabilir. Her zaman çalışan yol bir KDE kısayolu tanımlamaktır:
>
> 1. **Sistem Ayarları → Klavye → Kısayollar** bölümünü aç.
> 2. **Yeni ekle → Komut ya da betik** seç.
> 3. Komut olarak `~/Projeler/pofuduk/bin/pofuduk --chat` yaz.
> 4. İstediğin tuşu ata.

## Model bağlama (Ayarlar → Model)

Birden fazla sağlayıcı ekleyebilirsin. Hangisinin kullanılacağını sohbet penceresinin altındaki model çipinden seçersin.

- **Abonelikler: Claude (Claude Code), ChatGPT (Codex), Gemini (Gemini CLI).** Bilgisayarda kurulu aracın kendi girişini kullanır, API anahtarı gerekmez. Pofuduk ilk açılışta bunlardan birini bulursa (bu sırayla) onu seçer. Hiçbirini bulamazsa ve Ollama da çalışmıyorsa Claude Code'la başlar; ilk mesajda aşağıdaki kurulum düğmesi çıkar.
  - Her biri en ucuz ve en hızlı modeliyle başlar: Claude `haiku`, Gemini `flash-lite`, Codex'te model boşsa listesindeki en yeni hızlı ve ucuz model (luna, mini, nano, lite). Kartta ya da sohbetin model çipinde değiştirilebilir.
  - Her adımda programı bir kez, başsız çalıştırır (`claude -p`, `codex exec`, `gemini -p`). Programın kendi araçları, MCP sunucuları, hook'ları, eklentileri ve skill'leri kapalıdır; işleri yalnızca Pofuduk'un onaylı araçlarıyla yapar. Program kendi aracını açmaya ya da kullanmaya kalkarsa adım durdurulur.
  - Gemini CLI'da araçlar, her aracı reddeden bir `--admin-policy` kuralıyla kapatılır; ayarlar Pofuduk'un kendi çalışma klasöründe durur. Yöneticinin sistem ayarlarına dokunulmaz.
  - **Claude'u yalnızca masaüstü uygulamasında ya da claude.ai'de kullanıyorsan:** Pofuduk Claude aboneliğini Claude Code üzerinden kullanır. Claude Code kurulu değilse ya da giriş yapılmamışsa sohbette (ve ayarlardaki Claude Code kartında) *Claude Code'u kur ve giriş yap* düğmesi çıkar. Düğme bir terminal penceresinde Anthropic'in resmi kurulum komutunu (`curl -fsSL https://claude.ai/install.sh | bash`, Windows'ta `irm https://claude.ai/install.ps1 | iex`; Claude Code zaten kuruluysa atlanır) ve ardından tarayıcıyla girişi başlatan `claude`'u çalıştırır. Claude Code için Claude Pro, Max ya da üstü bir plan gerekir. Düğmenin açtığı pencere GitHub Actions'ta Windows Server 2025'te (Windows Terminal), macOS'ta (Terminal) ve Linux'ta (xterm) bir deneme komutuyla açıldı; üçünde de komut klavye girişini aldı. Kurulum komutunun kendisi ve tarayıcıyla giriş bu denemede çalıştırılmadı.
  - Hiçbir aracın oturum bilgisi okunmaz. Giriş yoksa terminalde `claude`, `codex login` ya da `gemini` çalıştır. Ortamda `ANTHROPIC_API_KEY` varsa Claude Code aboneliği değil anahtarı kullanacağından, bu değişken Claude Code'a verilmez.
  - Masaüstünden açılan uygulama terminalin PATH'ini görmez. Programlar fnm, nvm, volta, asdf, mise ve npm'in olağan klasörlerinde de aranır; bulunamazsa kartta yolu elle verilebilir.
  - Codex her adımda büyük bir istem gönderir: Claude'dan yavaş cevap verir (adım başına 7-10 sn) ve limiti daha hızlı tüketir.
  - Claude Code ve Codex Linux'ta uçtan uca denendi. Gemini CLI girişe kadar ve taklit çıktılarla denendi; gerçek bir Gemini oturumuyla henüz denenmedi. Windows ve macOS'ta henüz denenmedi.
- **Ollama.** Bilgisayardan dışarı veri çıkmaz; varsayılan model `qwen2.5-coder:14b`.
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

## Takip (Ayarlar → Takip)

Her bölüm ayrı ayrı açılıp kapatılabilir. Önemsiz tepkiler saatte en fazla 6 kezle sınırlıdır (ayarlanabilir). İki tepki arasında en az 40 saniye geçer. Sessiz saatlerde yalnızca önemli uyarılar gelir, onlar da sessizce. Uyurken küçük şeyler için uyanmaz.

- **Yapay zeka kullanımı.** Dakikada bir, ilk cevap veren kaynaktan okur, hiçbir aracın oturum bilgisine dokunmaz:
  1. Linux'ta `ai-usage` uygulamasının oturum veriyolu (D-Bus) servisi. Yalnızca `Core` okuması yapar, hiçbir şeyi değiştirmez ve servis kapalıysa onu başlatmaz.
  2. Her sistemde `ai-usage` uygulamasının son ölçümü: veri klasöründeki `limits-cache.json` (Windows'ta `%LOCALAPPDATA%\ai-usage`, macOS'ta `~/Library/Application Support/ai-usage`). ai-usage'ın tepsi uygulaması Windows ve macOS'ta da çalışır.
  3. ai-usage yoksa Codex'in kendi oturum kayıtları: Codex her cevapta 5 saatlik ve haftalık limit yüzdesini oraya yazar. Claude Code böyle bir değer saklamadığı için Claude limitleri ai-usage ister.

  Şu anlarda tepki verir:
  - Bir limit %80'e, %95'e geldiğinde ya da dolduğunda. Eşikler ayarlanabilir.
  - Bu hızla limit, sıfırlanmadan önce dolacaksa.
  - Epey kullanılmış bir limit sıfırlandığında (müjde).
  - Bir hesabın verisi eskidiğinde.

  İlk açılışta mevcut durumu sessizce öğrenir, yani eski uyarıları tekrarlamaz. Sistem bildirimlerini ai-usage zaten gönderdiği için Pofuduk yalnızca kendisi tepki verir. Bir işin bitişini haber verirken limit ısınmışsa onu da ekler.
- **Yapay zeka işini bitirince.** Claude Code (`~/.claude/projects`) ve Codex (`~/.codex/sessions`) kayıt dosyalarının yalnızca sonuna eklenenleri okur; bu araçların ayarlarına dokunmaz. Terminaldeki Claude Code'u da, Claude masaüstü uygulamasının Code sekmesini de görür (ikisi de aynı klasöre yazar). Masaüstü uygulamasındaki sıradan sohbetleri görmez; onlar bu klasöre yazılmaz. Bir iş turu bittiğinde haber verir: "Claude bitti!" tabelası (altında oturum başlığı ya da proje), balonda ne kadar sürdüğü ve son cevabın ilk cümlesi. Varsayılan olarak 1 dakikadan kısa süren işler için haber vermez. Panda gizliyken sistem bildirimi gönderir.

  Başka kodlama araçlarının kayıtlarını da yalnızca okuyarak izler: Gemini CLI, Qwen Code, Pi, Factory Droid, Kimi CLI, Copilot CLI, Amp, Codebuff, OpenCode, Kilo CLI, Goose, Cline, Roo Code, Kilo Code, Cursor Agent, Cursor (editörün ajanı), Kimi Code, Antigravity, Zed, Xum (Mux) ve Kode. Bir kayıt dosyası yazılıp sustuğunda son kaydına bakar; biçimini tanımadığı bir kayıtta "durdu" der, işi sen durdurduysan bir şey söylemez. Bunların kuralları yalnızca Pi'de ve Cursor'da gerçek kayıtlarla karşılaştırıldı; ötekiler araçların kaynak kodundan ve örnek kayıtlardan yazıldı, gerçek bir oturumla denenmedi.
- **Yapay zeka sana soru sorunca ya da plan onayı beklerken.** Ajan seçenekli bir soru sorduğunda ya da planını onaylamanı beklediğinde, 15 saniye içinde cevap vermezsen "?" tabelası kaldırır ("Claude soruyor", "Codex: plan hazır"). Balonda sorunun ya da planın başlığı yazar. İş ne kadar kısa sürmüş olursa olsun haber verir; ayarlardan kapatılabilir. Araca göre neye bakıldığı:

  | Araç | Soru | Plan onayı | Nasıl doğrulandı |
  |---|---|---|---|
  | Claude Code (terminal ve masaüstü uygulamasının Code sekmesi) | `AskUserQuestion` | `ExitPlanMode` | Soru gerçek kayıtlarla; plan aynı yolla, adından |
  | Codex | `request_user_input` (eşzamansız olanı da) | Plan modunda `<proposed_plan>` ile biten tur | Soru gerçek kayıtlarla; plan Codex'in kaynak kodundan |
  | Cursor (editörün ajanı) | `AskQuestion` | `CreatePlan` | Gerçek kayıtlarla |
  | Antigravity | `ask_question` | `RequestFeedback` ile yazılan plan, eski sürümlerde `notify_user` | Başkalarının kayıt okuyucularından; Antigravity'yle denenmedi |
  | Gemini CLI, Qwen Code, Kimi CLI, Kimi Code | soru aracı | plan modundan çıkış aracı | Kaynak kodlarından |
  | Factory Droid, Copilot CLI, Amp | `AskUser`, `ask_user`, `ask_user_choice` | `ExitSpecMode`, `exit_plan_mode` | Araç adları yayımlanan SDK'lardan; kayıt biçimi doğrulanmadı |
  | Cline, Roo Code | `followup` | Cline'da `plan_mode_respond` | Kaynak kodlarından (Cline'ın yeni SDK çalışma biçimi hariç) |
  | OpenCode, Kilo CLI | `question` aracı (SQLite'tan, salt okunur) | Yok | Kaynak kodlarından |

  Pi'nin soru aracı yok. Goose, Cursor'ın komut satırı ajanı ve Codebuff soruyu diske okunabilir biçimde yazmıyor. Bunlarda yalnızca "durdu: işini bitirdi ya da senden bir şey bekliyor" haberi gelir. Windsurf ve Cline'ın yeni SDK çalışma biçimi hiç izlenmiyor. Cursor cevapları kaydetmediği için, hızlı cevaplanan bir sorudan sonra ajan 15 saniyeden uzun düşünürse yine haber gelebilir. Araçların izin isteklerini (bir komutu çalıştırmak için onay) soru saymaz. Cline, Roo Code, Kimi ve Copilot'unkiler eskisi gibi "seni bekliyor" diye gelir.
- **Sistem sağlığı.** Linux'ta dakikada bir `/proc` ve `/sys` okur, ek program çalıştırmaz. Windows ve macOS'ta genel değerleri işletim sisteminden alır; uygulama listesini (PowerShell / `ps`) yalnızca işlemci ya da bellek sıkışınca çıkarır. Şu durumlarda uyarır:
  - İşlemci birkaç dakika %85'in üstünde kalırsa ya da bir uygulama uzun süre birkaç çekirdeği meşgul ederse. Süreçler uygulama adına göre toplanır.
  - Boş bellek %10'un altına inerse ya da (Linux) takas alanı şişerse.
  - Disk dolmaya yaklaşırsa.
  - İşlemci 90°C'yi geçerse. Linux'ta `/sys/class/hwmon`, Windows'ta ACPI ısı bölgeleri (PowerShell; yalnızca işlemci meşgulken ya da 10 dakikada bir sorulur). macOS root olmadan sıcaklık vermez; orada macOS işlemciyi ısı yüzünden yavaşlattığında (`pmset -g therm`) uyarır.
  - Bir güncelleme bekliyorsa: Linux'ta çekirdek ya da NVIDIA sürücüsü güncellenip yenisi henüz yüklenmediyse, Windows'ta Windows Update yeniden başlatma istiyorsa, macOS'ta sistemin arka planda bulduğu güncellemeler varsa (ağa çıkmadan, `com.apple.SoftwareUpdate` listesinden).
  - Bilgisayar uzun süre kapanmadıysa (varsayılan 7 gün).

  Her uyarının bir bekleme süresi vardır.
- **Ara sıra laflama.** Seçtiğin sıklıkla kısa bir şey söyler: kullanım durumu, sistemden bir bilgi ya da tatlı bir hatırlatma (su iç, göz molası…). Bu cümleler şablondan gelir, model çağrılmaz.
- **Sohbette.** "Limitlerim ne durumda?" ya da "Bilgisayarı ne yavaşlatıyor?" diye sorabilirsin. Bu sorular için `ai_usage` ve `top_processes` adlı iki salt okunur araç vardır.

## Performans

Pofuduk, 3D sahneyi ekran kartını yormadan çizer:

- **Çizim.** Yalnızca 310×380 piksellik bir alanda çalışır. Varsayılan olarak tümleşik GPU (AMD) kullanılır; NVIDIA kartı oyunlara ve Ollama'ya kalır.
- **Kare hızı duruma göre iner.** Ekranda top ya da kuş uçarken ~60 fps (Tasarruf'ta ~30); bu sırada panda Dengeli'de 30 fps'te çizilir, aradaki karelerde yalnızca top ya da kuş kıpırdar (böyle bir kare, pandanın çizildiği karenin beşte biri kadar tutar). Ce-ee'de, kelebek gelince ve başka bir hareket varken 30 fps, kenarda ayak sallarken ~25 fps, boşta 15 fps, uyurken 8 fps. Boştayken yalnızca nefes alıyorsa 8 fps'e iner ve bir sonraki göz kırpmayı ya da bakışı tam zamanında çizer (ortalama ~10 fps). Tabelayı tutarken ilk 4 saniyeden sonra boşta hızına iner. Her kare ekranın bir yenilenme anında çizilir ve kareler arası süre hep aynı kalır. 60 fps istendiğinde bu 60, 120 ve 180 Hz ekranda 60, 144 Hz'de 72, 165 Hz'de 55, 75 Hz'de 75 kare eder (hesaplanan değerler; yalnızca 60 Hz'lik sanal ekranlarda ölçüldü).
- **Ses kartı uyur.** Son ses bittikten kısa süre sonra ses bağlamı askıya alınır.
- **Pencerelerin yeri yalnızca gerektiğinde sorulur.** Panda bir yere konacağı ya da zıplayacağı zaman ve bir pencerenin üstünde otururken 1,5 saniyede bir. Yerdeyken hiç sorulmaz. KDE'de bunun maliyeti otururken ~%0,6 tek çekirdektir.
- **Tıklamalar alttaki pencereye geçer.** Pandanın çizmediği her yere tıklayabilirsin: tıklamayı yalnızca pandanın, tabelanın ve konuşma balonunun kendisi yakalar. Linux'ta bunun için çizilen karenin pikselleri saniyede birkaç kez okunur ve X11'in giriş şekli (input shape) ona göre ayarlanır (Chromium bu şekli pencere her taşındığında sıfırlar; panda yürürken her adımdan hemen sonra yeniden kurulur); çizimi sınırlayan pencere şekli ise hiçbir hareket kesilmesin diye geniş bir kutu olarak kalır. Windows ve macOS'ta sayfa, imlecin pandanın üstünde olup olmadığına bakarak tıklamayı alır ya da geçirir.
- **Takip hafiftir.** ai-usage, değişiklik yoksa boş cevap döner. Kayıt dosyaları dosya sistemi olaylarıyla izlenir ve yalnızca yeni eklenen satırlar okunur. Sistem ölçümü dakikada bir yapılır ve ~10 ms sürer.
- **Gizlenince durur.** Panda gizlenince çizim tamamen durur. Gizlemek için tepsi menüsünü, sağ tıktaki "Bir süre gizle" seçeneğini ya da `--toggle` kullanabilirsin.
- **Dokunulmazsa uyur.** 10 dakika dokunulmazsa uyur ve kare hızı en alta iner.

Ölçülen değerler (Ryzen 9 9950X3D):

| Durum | CPU (tek çekirdek) | Bütün CPU'ya oranla |
|---|---|---|
| Top ya da kuş uçarken (top sektirme, kuş avı, kuş ziyareti; iç içe KWin'de, bütün süreçler) | ~%8.5–9 (0.1.5'te ~%11.5–12) | ~%0.28 |
| Ce-ee, kelebek ziyareti (30 fps; iç içe KWin'de, bütün süreçler) | ~%7–8.5 (0.1.5'te ~%11.5–13) | ~%0.25 |
| Hareket ederken (yürüme, dans, tabelanın ilk 4 saniyesi) | ~%6.5 (önceki ölçüm) | ~%0.2 |
| Kenarda ayak sallarken | ~%4.5 | ~%0.14 |
| Tabelayı tutarken (ilk 4 saniyeden sonra) | ~%3.5 | ~%0.1 |
| Boşta | ~%2.3 | ~%0.07 |
| Uyurken | ~%2.5 | ~%0.08 |
| Gizliyken | ~%0.3 (önceki ölçüm) | ~%0.01 |

Boştayken çoğu zaman yalnızca nefes aldığı için kare hızı uykudakine yakındır; bu yüzden ikisi aşağı yukarı aynı tutar.

Bellek bütün süreçlerin toplamında yaklaşık 380 MB'tır (PSS).

**Ayarlar → Görünüm ve davranış** bölümünde iki seçenek vardır: "Akıcılık" (Tasarruf / Dengeli / Akıcı) ve "Grafik işlemcisi" (Dahili / Sistem / Yazılım).

## Dosyalar

```
bin/pofuduk                 başlatıcı (XWayland + tümleşik GPU ortamı)
src/main/                   ana süreç: pencereler, ayarlar, IPC, ses, tepsi
src/main/agent/             görev ajanı, araçlar, izin politikası, işlem kaydı
src/main/llm/               model bağdaştırıcıları: anthropic, ollama, openai uyumlu, abonelikler (cli.js)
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
- **İlk anahtar kaydında KWallet ya da macOS Anahtar Zinciri şifre soruyor.** Bu normaldir: anahtarı şifreli saklamak için sistemin anahtarlığı açılır. Windows'ta anahtarlar kullanıcı hesabına bağlı olarak (DPAPI) şifrelenir, bir şey sorulmaz.
- **Model saçmalıyor ya da yanlış sayıyor.**
  - Ollama sağlayıcısında bağlamı 16K ya da üstüne çek.
  - Araç desteği olan bir model seç.
- **Geliştirici değişkenleri:**

  | Değişken | Ne yapar |
  |---|---|
  | `POFUDUK_PROFILE=<klasör>` | Ayrı bir veri klasörüyle çalışır |
  | `POFUDUK_DEBUG=1` | Arayüz konsolunu terminale yazar |
  | `POFUDUK_DEBUG_PORT=<port>` | Uzaktan hata ayıklamayı açar; yalnızca test için |
  | `POFUDUK_FAKE_PLATFORM=win32\|darwin` | Kaynak koddan çalışırken ayarlar ekranını başka bir sistemdeymiş gibi gösterir; yalnızca test için |
  | `--smoke` | Geçici bir profille açılır, pandanın çizildiğini denetler, sonucu yazıp kapanır |

## Lisans

Pofuduk, [Commons Clause koşuluyla MIT](LICENSE.md) lisanslıdır. İş dahil her amaçla ücretsiz kullanabilir, kodu inceleyip değiştirebilir ve paylaşabilirsin. Yasak olan tek şey satmak: Pofuduk'u ya da değerini tamamen veya büyük ölçüde ondan alan bir ürünü veya hizmeti (barındırma, kurulum ya da destek hizmeti dahil) para karşılığı sunmak. Paylaşılan her kopyada lisans metni ve telif satırı korunmalıdır.

Kullanılan açık kaynak kütüphaneler (Electron, three.js ve diğerleri) kendi lisanslarıyla gelir.
