# Backend geliştirme yol haritası — görev ve kabul ölçütleri

Bu dosya **Starter, Pro ve Business’ın tamamı için backend görevlerinin tek sahibidir**. [Sıra ve kontrol noktaları](production-queue.md), [kaynak/test/hosted kabulü](00-FtkSaaS-yeni-sohbet-devir.md), [ürün kapsamı](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md), [domain davranışı](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md) ve [P08](../../../docs/decisions/P08-accepted-scope.md) kendi sahiplerinde tutulur. Buradaki ölçülebilir kabul senaryoları yeni ürün kuralı değildir. F01–F33/14 modül kapsamı korunur; mevcut sağlam kod yeniden yazılmaz.

<a id="xreq-079-backend"></a>
## XREQ-079 — Personel rolünü kaldırma

- [ ] Güncel Personel atamasıyla önizlemeyi, açık CRM işlerinin uygun alıcıya devrini, güncellik ve kapsam retlerini [WF02](../../../docs/workflows.md#wf02) üzerinden doğrula. Tam aday CI, main ve development kanıtı [backend devrindedir](00-FtkSaaS-yeni-sohbet-devir.md#xreq-079-backend-adayi). [Frontend talebi](https://github.com/SXQHex/FtkSaaS/pull/484).

<a id="xreq-095-backend"></a>
## XREQ-095 — Denetim araması, sıralama ve nesne adı

- [x] **Birinci dilim.** `audit_list_v1` ve `audit_center_export_v1` için `query_actions`; merkez denetimi ve `tracking_directory_get_v1` için `created_at_desc` ile filtreli `total_count`; denetim satırında bağlı paket, ders, etkinlik, belge ve üye adı; gerekçe satırı okuyabilene döner. Sözleşme ve tüketim [WF00](../../../docs/workflows.md#wf00) sahibindedir. [PR 635](https://github.com/SXQHex/FtkSaaS/pull/635) main'de; main ve development kanıtı bekleniyor.
- [x] **İkinci dilim: oturum bağı.** Denetim satırı işlemi yapan doğrulanmış native oturuma bağlanır; `actor_session` cihaz, etiket, başlangıç ve geçerliliği döner, IP saklanmaz. Güvenlik geçmişi minimizasyonu bağı temizler. [PR 636](https://github.com/SXQHex/FtkSaaS/pull/636) main'de; main ve development kanıtı bekleniyor.
- [ ] **Oturum konumu.** Kullanıcı kararı: kaynak Cloudflare ingress'in `request.cf` bilgisidir (ülke, yaklaşık şehir, ASN ve sağlayıcı); GeoLite veya dış IP sorgusu yoktur. `/api/account/session-location` imzalı gövdeyle `account_session_location_record_v1`'e iletir; ilk kayıt kalır, `country_changed` yalnız ülke değişimidir. Oturum listesi ve denetim `location` döner, IP saklanmaz. Sözleşme [WF01](../../../docs/workflows.md#wf01). Aday CI, frontend çağrısı ve hosted Cloudflare kabulü bekleniyor.
- [x] **Kayıt ayrıntısı, denemeler ve işlem alanları.** İşleme özgü eski/yeni farklar, ayar bölümü, `record_code`, 90 gün tutulan denemeler (`outcome`), saklama süresi, iş satırı alanları, otomasyon çalışmaları, `needs_attention`, `import_source`, `notify_member_count` ve katılımcıya "Ders değişikliği" e-postası. [PR 638](https://github.com/SXQHex/FtkSaaS/pull/638) main'de; main, development ve hosted e-posta teslim kabulü bekleniyor.
- [x] **Dosya hatası nedeni.** Okunamayan, biçimi bozuk, satır sınırını aşan veya eşlemesi uymayan içe aktarma dosyası ve depolama kesintisi ret kaydında `failure_reason` ile ayrılır; depolama kesintisi `SERVICE_UNAVAILABLE` döner. Sözleşme [WF00](../../../docs/workflows.md#wf00). [PR 639](https://github.com/SXQHex/FtkSaaS/pull/639) main'de.
- [x] **Denemede istek alanları.** Kullanıcı kararı: reddedilen ve başarısız denemede yalnız tutar, para birimi, adet ve tarih değerleri `request_fields` olarak tutulur; tam istek tutulmaz. Sözleşme [WF00](../../../docs/workflows.md#wf00). [PR 641](https://github.com/SXQHex/FtkSaaS/pull/641) main'de; development kanıtı bekleniyor.

<a id="xreq-096-backend"></a>
## XREQ-096 — İşlem dizini okuma maliyeti

- [ ] **Dizin maliyeti ve okuma kilidi.** Tür, dönem ve arama yetki denetiminden önce daralır; yetkisi hedeften bağımsız istekler tek kararı paylaşır; otomasyon çalışmasının özeti satır başına bir kez hesaplanır; `summary_scope: kind` eklenir; sık okumalar organizasyon satırını paylaşımlı kilitler. Yerelde 903 satırlık dizinde satırların yüzde 40'ı ayrı denetim istediğinde ilk sayfa yaklaşık 1,8 saniyeden 0,5 saniyeye indi. Sözleşme [WF00](../../../docs/workflows.md#wf00). Main kanıtı ve development dağıtımı tamamlandı (PR 644); gerçek hesapta süre ölçümü bekleniyor.
- [x] **Ayar değişikliği satırları.** Bölüm adları satır başına değil listede birlikte okunur. 22 Aralık 2026 development ölçümünde bu adım 3.000 ms'den yaklaşık 100 ms'ye indi; toplam okuma 3,5–4 saniyeydi. [PR 658](https://github.com/SXQHex/FtkSaaS/pull/658) aday CI, main ve development teslimiyle kapandı. Dağıtımdan sonra aynı merkezde 1.098 satırlık dizinden 200 satır ilk okumada 2,0, sonraki okumalarda 0,63 saniye sürdü (veritabanı ölçümü).
- [ ] **Sayfa açılışı.** 22 Aralık 2026 development kayıtlarında dokuz hafif okumanın PostgREST süresinin ortancası, aynı anda 1–2 RPC çalışırken 198 ms, 7 ve üzerinde 1.047 ms idi. Kullanıcı kararı: önce sayfanın hızlı okumalarını tek RPC'de toplayan, her okumanın kendi yetkisini ve sonucunu koruyan toplu okuma ucu yapılır. Ekrana özel okumalar frontend olgunlaştıktan sonra değerlendirilir. `page_reads_get_v1` 20'ye kadar izinli hızlı okumayı istek sırasıyla döndürür; sözleşme [WF00](../../../docs/workflows.md#wf00). Yerelde dokuz okumanın ortancası ayrı ayrı 1.817 ms, birlikte 291 ms ölçüldü. Aday CI, main, development kanıtı, [frontend kullanımı](../../../docs/requests.md#xreq-114) ve hosted sayfa açılışı ölçümü bekleniyor.
- [x] **Boş işçi turu.** 22 Aralık 2026 development ölçümünde P05 işçisi 951.427 turda 477 iş almıştı; tur ortancası 101 ms idi. Hatırlatma keşfi artık merkez ayarını bir kez okur ve yalnız vakti gelmiş, kuyruğa girmemiş kaynağın bağlamını hesaplar. İş alma adımı ihtiyaç kadar kimlik üretir. Yerelde vakti gelmemiş 1.000 rezervasyonda keşif yaklaşık 2 saniyeden 11 ms'ye indi. Zamanlama, lease ve yeniden deneme kuralları değişmez. Main ve development kabulü tamamlandı (PR 645). Hosted tur ortancası yaklaşık altı dakikalık pencerede P05 için 101 ms'den 54 ms'ye, P06 için 68 ms'den 38 ms'ye indi.
- [x] **İşçilere otomatik bağlama.** Yeni organizasyon dört olağan işçiye açılışta, silme talebi kesinleşen organizasyon silme işçisine aynı işlemde bağlanır ([WF20](../../../docs/workflows.md#wf20)). Yerelde yaklaşık 200 boş organizasyonla bir tur P01'de 0,6–0,7, P05'te 0,7–1,0, P06'da 0,5–0,6, P07'de 0,4 saniye sürdü. Süre organizasyon sayısıyla artar; P01 turunun bütçesi 3 saniyedir. [PR 647](https://github.com/SXQHex/FtkSaaS/pull/647) aday CI, main ve development teslimiyle kapandı.
- [x] **Teslim edilmiş bildirim ve canlı veritabanı imhası.** Operasyonel imha onayı artık P05 teslim bağlamını, işçi makbuzunu ve denetim satırını eşleşme, saklama blokajı ve lease denetimiyle kaldırır ([WF20](../../../docs/workflows.md#wf20)). Yerel kabulde teslim edilmiş ve yarım kalmış bildirimli organizasyonlar tam imha makbuzu üretti. [PR 648](https://github.com/SXQHex/FtkSaaS/pull/648) aday CI, main ve development teslimiyle kapandı.
- [x] **Silme süresi uyarısı.** Tamamlanmamış silme talebi için platform sahiplerine 30 günlük hedefe 7 gün kala ve hedef geçince birer e-posta gider ([WF20](../../../docs/workflows.md#wf20)). PR 648 aday CI, main ve development teslimini geçti; 22 Aralık 2026’da development’taki iki uyarı ilk denemede gönderildi ve sağlayıcı ikisini de teslim edildi olarak bildirdi.
- [ ] **Üye hesabı silmesinin otomatik tamamlanması.** Üyenin onayladığı talep 14 gün bekler, bu sürede iptal edilebilir, sonra kendiliğinden başlar, native Auth kaydını siler ve beş yüzey kanıtlanınca kapanır ([WF17](../../../docs/workflows.md#wf17), [WF20](../../../docs/workflows.md#wf20)). Yerel kabul gerçek native Auth ile bütün yolu kapsar. Kabul: aday CI, main ve development teslimi, [`managed_backup_days` kararı](remote-backend-setup.md#native-auth-principal-imhası-işletimi) günde iki pencerenin hosted’da çalışması ve kapanmış ilk gerçek talep. Vazgeçme ekranı [XREQ-097](../../../docs/requests.md#xreq-097) ile frontendden istendi. Otomatik başlangıçtan önceki iki test talebi ayrı onay bekler. Hesap kapanışlarının bağımsız imha siciline yazılması kapsam dışıdır.

<a id="xreq-098-backend"></a>
## XREQ-098 — Denetim ve işlem satırlarının bilgi ihtiyacı

[Frontend talebi](https://github.com/SXQHex/FtkSaaS/pull/649) üç dilimde karşılanır. Kullanıcı kararı: denetim merkezin kaydıdır; merkez yöneticisi, kim başlatmış olursa olsun merkezinin bütün işlemlerini görür. Görmek başkasının işini yürütme izni vermez.

- [ ] **Birinci dilim: kapsam, kişi ve konu.** [PR 652](https://github.com/SXQHex/FtkSaaS/pull/652) aday CI, [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51116859496) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51117013495) teslimini geçti. İki liste aynı satır kararını, yapan kişiyi, konuyu ve ayırt edici bağlamı kullanır; dizin `can_apply`, `can_retry`, `audit_event_id`, `recorded_state` ve ada, koda göre arama kazanır; reddedilen uygulama denemesi konusunu önizlemeden alır. Yeni yazma veya önizleme işlemi listelerde adlandırılmadan sözleşme testinden geçmez. Sözleşme [WF00](../../../docs/workflows.md#wf00). Yerelde yaklaşık 3.700 işlemli merkezde dizin ve denetimin ilk sayfası, aramalı okuma dahil 0,4 saniyenin altında ölçüldü. Kalan kabul: frontend kullanımı.
- [ ] **İkinci dilim: ne değişti.** [PR 655](https://github.com/SXQHex/FtkSaaS/pull/655) aday CI, [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51160520304) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51160647891) teslimini geçti. İşleme özgü eski ve yeni değerler, tutar, etki sayıları, bağlı adlar ve gerekçe satırda döner; tutar, finans yetkisi olmayan personelde null'dır. Kalan kabul: frontend kullanımı.
- [ ] **Üçüncü dilim: önizleme ayrıntısı, kart süzgeci ve dışa aktarma.** Önizleme her durumda ne değiştireceğini, engelleri, bildirim gidecek üye sayısını ve uygulayan işlemi token'sız söyler; `card` ile `summary.cards` aynı satırları sayar; otomasyon çalışması eylem türünü ve başarısızlık nedenlerini, CSV üyeyi, gerekçeyi, kayıt kodunu, değişiklikleri ve hata kodunu verir; dışa aktarma kendi kaydını bırakır. Yerelde 7.400 işlemli merkezde ilk sayfa ve kart süzgeci yaklaşık 1 saniye, bütün dönemin CSV'si 5,4 saniye ölçüldü; daha büyük merkez dönem seçerek dışa aktarır. [PR 656](https://github.com/SXQHex/FtkSaaS/pull/656) aday CI, [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51172789800) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51172932753) teslimini geçti. Kalan kabul: frontend kullanımı.
- [ ] **Adsız konu.** `audit_list_v1` adı bilinmeyen konuda tablo kodu yerine `subject_title` alanını atlar; yayımlanmış tip değişmez. [PR 657](https://github.com/SXQHex/FtkSaaS/pull/657) aday CI, [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51177473608) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51177582003) teslimini geçti. Kalan iş [frontend'dedir](../../../docs/requests.md#xreq-098-backend).
- [x] **Kayıt türü.** Paket taslağı ve içerik şablonu satırı kendi türü ve kimliğiyle döner, sayfayı düşürmez. [PR 658](https://github.com/SXQHex/FtkSaaS/pull/658) ile kapandı; development'ta 6 `product_drafts` ve 3 `content_templates` satırı kendi türü ve adıyla okundu.
- [x] **Tamamlanan sayısı.** Uygulanan önizleme, uygulayan işlemi de okunuyorsa `completed` kartında ikinci kez sayılmaz. [PR 658](https://github.com/SXQHex/FtkSaaS/pull/658) ile kapandı.
- [x] **İşlemler listesinin kümesi (XREQ-099).** `kind: tracked` işleri, otomasyon çalışmalarını, önizlemeleri, önizleme uygulayan işlemleri ve `product_publish_v1` kaydını tek küme olarak okur ([WF00](../../../docs/workflows.md#wf00)). [PR 660](https://github.com/SXQHex/FtkSaaS/pull/660) aday CI, main ve development teslimiyle kapandı; gerçek merkezde 235 satırda kart sayıları listelerle eşitti.
- [x] **Denetim listesinin okuma maliyeti (XREQ-100).** `audit_list_v1` ad, değişiklik ve oturum ayrıntısını yalnız dönen sayfa için okur ([WF00](../../../docs/workflows.md#wf00)). [PR 663](https://github.com/SXQHex/FtkSaaS/pull/663) aday CI, [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51304325426) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51304590466) teslimiyle kapandı. Development'ta ilk sayfa 473 ms yerine 393 ms, soğuk okumada 1.837 ms yerine 922 ms sürdü; 76 alıcılı otomasyon çalışması tamamlandı ve davet Cron'u zaman aşımı üretmedi.
- [x] **Denetim ve İşlemler ayrımı (XREQ-102).** İçe ve dışa aktarma denetimde tek satırdır, uygulanan anlık düzeltmeler İşlemler'den çıkar, takvim bağlantısı ve ad değişikliği denetimde görünür, komutun merkezi kalıcı tutulur ([WF00](../../../docs/workflows.md#wf00)). [PR 667](https://github.com/SXQHex/FtkSaaS/pull/667) aday CI, main ve development teslimiyle kapandı; gerçek merkezde 5 içe aktarma 5 satırdı, silinen kayıtların 265 satırı sahibe döndü ve `completed` kartı 43 satırlık listesine eşitti. O organizasyonda dışa aktarma kaydı bulunmadığından bu madde yalnız testle doğrulandı.
- [x] **Giriş ve güvenlik olayları, kalan anlık işlemler (XREQ-103).** Merkez yöneticisi merkezindeki, organizasyon okuyucusu organizasyondaki kişilerin giriş ve güvenlik olaylarını denetimde okur. Uygulanan içe aktarma ve belge yayını tek satırdır, kalan anlık işlemler bitince İşlemler'den çıkar. Yönetici başkasının başarısız içe veya dışa aktarmasını kendi adına yeniden başlatır ([WF00](../../../docs/workflows.md#wf00)). [PR 669](https://github.com/SXQHex/FtkSaaS/pull/669) ve [PR 670](https://github.com/SXQHex/FtkSaaS/pull/670), [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51336468772) teslimiyle kapandı; gerçek merkezde 25 giriş ve güvenlik satırı okundu, `completed` kartı 43 satırlık listesine eşitti.
- [ ] **Tek ve son Denetim talebi (XREQ-104).** İşlemler yalnız başlatıldıktan sonra süren işleri verir; seans ve etkinlik bildirimi, hesap ve organizasyon silme, organizasyon verisi ve denetim dışa aktarma bu kümeye girer; denetim satırı gerekçesini, bildirim tercihini, otomasyon çalışmasını ve İşlemler karşılığını taşır ([WF00](../../../docs/workflows.md#xreq-104)). Kabul: aday CI, main, development ve gerçek merkezde kart sayılarının listeye, denetim dosyasının ekrandaki satırlara eşitliği.
- [ ] **Hesap bağlantısı ve son kullanım tarihi (XREQ-105).** Hesap bağlantısı dizini bağlantının kurulduğu anı ve bu organizasyondaki son kullanım gününü verir ([WF04](../../../docs/workflows.md#xreq-105)). Kabul: aday CI, main, development ve gerçek merkezde tarihlerin okunması.

<a id="xreq-120-121-backend"></a>
## XREQ-120 ve XREQ-121 — Haftalık grup üyeliği ve tek teklife ait anlaşma

- [ ] **Haftalık grup üyeliği (XREQ-120).** Üye bir programın kalan bütün haftalarına tek onayla eklenir veya çıkarılır; engelli haftalar sonradan kendiliğinden denenir ([WF06](../../../docs/workflows.md#xreq-120)). Kabul: aday CI, main ve development.
- [ ] **Tek teklife ait anlaşma (XREQ-121).** Anlaşma listesi yalnız bir teklifin seanslarına ait kaydı `session_only` ile bildirir ([WF14](../../../docs/workflows.md#wf14)). Kabul: aday CI, main ve development.

<a id="xreq-118-119-backend"></a>
## XREQ-118 ve XREQ-119 — Takvimde seri türü ve seri iptali

- [ ] **Takvimde seri türü (XREQ-118).** Takvim satırı seans okumasıyla aynı seri kararını verir ([WF03](../../../docs/workflows.md#xreq-118)). Kabul: aday CI, main ve development.
- [ ] **Seri iptali (XREQ-119).** Seçilen seans ve serinin sonraki açık seansları tek önizleme ve onayla iptal edilir ([WF03](../../../docs/workflows.md#xreq-119)). Üye bildirimi kullanıcı kararıyla şimdilik seans başınadır. Kabul: aday CI, main ve development.

<a id="xreq-113-115-backend"></a>
## XREQ-113, XREQ-115 ve XREQ-116 — Program saat dilimi, Stüdyo açılışı ve güvenlik belgesi

- [x] **Program saat dilimi (XREQ-113).** Haftalık program isteğe bağlı IANA saat dilimi taşır ([WF03](../../../docs/workflows.md#xreq-113)). [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) aday CI, main ve development teslimiyle kapandı.
- [x] **Stüdyo açılış okumaları (XREQ-115).** Eğitmen atamaları kişi kaydıyla, uygunluk, kapanış, program ve anlaşmalar kimlik verilmeden okunur ([WF02](../../../docs/workflows.md#xreq-115)). [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) aday CI, main ve development teslimiyle kapandı.
- [x] **Güvenlik belgesi (XREQ-116).** Üretici, web istemcisinin merkez listesini Edge üzerinden okuduğunu ve Data API ucunun açık kaldığını yazar. [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) ve [PR 722](https://github.com/SXQHex/FtkSaaS/pull/722) main'dedir.

<a id="ortak-izin-modeli-backend"></a>
## Yönetici ve personel için ortak izin modeli

Karar [teknik sözleşmededir](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md#ortak-izin-modeli).

- [ ] **Kişinin kendi merkez izinleri (XREQ-106).** `organizations_list_v1` oturum sahibinin yönetici veya personel olduğu her merkezdeki geçerli izinlerini verir ([WF02](../../../docs/workflows.md#xreq-106)). Kabul: aday CI, main, development ve gerçek merkezde personel hesabıyla okuma.
- [x] **Varsayılan personel matrisi ve okuma izinleri.** İlk personel ataması sözleşmedeki varsayılan izinlerle açılır; dört alanda okuma yazmadan ayrıdır ([WF02](../../../docs/workflows.md#wf02)). Kabul: [aday CI](https://github.com/SXQHex/FtkSaaS/actions/runs/51613458399), [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51615901822) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51615982877) başarılıdır.
- [x] **Personelin CRM kapsamı.** Merkezin bütün adayları okunur, kendi ve sahipsiz adaylarda yazılır ([WF16](../../../docs/workflows.md#wf16)). Kabul: [aday CI](https://github.com/SXQHex/FtkSaaS/actions/runs/51613458399), [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51615901822) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51615982877) başarılıdır.
- [x] **Tahsilat yapan personelin borcu okuması.** `finance.collect` izni aynı merkezdeki kişinin borcunu, alacağını ve ödemelerini açar; merkez finansı kapalı kalır ([WF08](../../../docs/workflows.md#wf08)). Kabul: [aday CI](https://github.com/SXQHex/FtkSaaS/actions/runs/51613458399), [main](https://github.com/SXQHex/FtkSaaS/actions/runs/51615901822) ve [development](https://github.com/SXQHex/FtkSaaS/actions/runs/51615982877) başarılıdır.
- [ ] **Program ve etkinlik yönetiminin personele verilebilmesi.** Personel izinleri karar ve operasyon olarak ayrılır: `schedule.manage` tek seans işlerini, `event.manage` etkinlik taslağı ve yürütmesini açar; program kurma, kontenjan, etkinlik koşulları, yayın, iptal, indirim, kontenjan aşımı ve paket süresi yöneticidedir ([WF02](../../../docs/workflows.md#xreq-108)). Kabul: aday CI, main ve development; izinli personel, izinsiz personel, başka merkez ve izin geri alma; düzeltme, iade, ürün ve yetki dağıtma kapalı kalır.
- [ ] **Plan satış durumu (XREQ-110).** Platform yetkilisi her planı satışa açar veya kapatır ([ürün kuralı](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#plan-satış-durumu)). Kabul: aday CI, main ve development; kapalı planla kuruluş ve geçişin reddi, seçeneklerden çıkması, mevcut abonelik, teklif ve dönem değişikliğinin sürmesi, yetkisiz ve eski sürümlü yazmanın reddi.

<a id="backend-yapisal-refaktor"></a>
## Backend şema ve iş kurallarını sadeleştir

Amaç, iş kurallarının sahibi belli olan ve sorgu maliyeti ölçülebilen bir backend oluşturmak. [Teknik sözleşmedeki](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md) yetki, okuma ve yazma sınırları, yayımlanmış DTO/hata sözleşmesi ve plan davranışları kabul karşılaştırmasının temelidir. [Yürütme sırası](production-queue.md#backend-yapisal-refaktor-sirasi) ve [inceleme tabanı](00-FtkSaaS-yeni-sohbet-devir.md#backend-yapisal-refaktor-kaniti) kendi kayıtlarındadır.

- [x] **Tahsilat kırılımı.** Liste, toplam ve CSV filtreli tahsilat köklerini ortak kullanıyor. [Aday, main ve development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#backend-yapisal-refaktor-kaniti).
- [x] **Silme işinde gerçek ilerleme.** [WF17](../../../docs/workflows.md#wf17) ve [WF20](../../../docs/workflows.md#wf20) için aynı bekleme koşulunda yeni işlem makbuzu, yaşam döngüsü olayı veya talep sürümü üretilmez. Yeni alt aşama, kanıt ve fiili imha partisi atomik kaydedilir. Mevcut talepler, eşzamanlı tekrar, süresi dolan lease, saklama engeli, yeni kanıt ve geç hatada geri alma sınandı. [Kaynak, CI ve development kabulü](00-FtkSaaS-yeni-sohbet-devir.md#silme-makbuzu-kabulu).
- [ ] **İşlem yönlendirme ve kilitler.** `api_v1` çağrılarının kullandığı `private.execute_operation` içinden alan okumalarını ve komutlarını ayır. Canlı oturum, organizasyon, merkez ve eylem yetkisini bir kez çöz. Rezervasyonda seans ve hak hesabını, tahsilatta ilgili borç ve hesabı işlem boyunca koru. Yetki iptali ve organizasyon kapanışıyla yarış, son yer, merkezler arası hak tüketimi, makbuz, denetim, çapraz merkez/organizasyon reddi ve geç hata sınanır. [Ayar okumalarının teslimi](00-FtkSaaS-yeni-sohbet-devir.md#ayar-okuma-kilitleri). [Rezervasyon oluşturma ve kapasite aşımı teslimi](00-FtkSaaS-yeni-sohbet-devir.md#rezervasyon-yazma-kilitleri). [İptal ve yer tekliflerinde son yer, hak iadesi ve teklif süresi kabulü](00-FtkSaaS-yeni-sohbet-devir.md#rezervasyon-iptali-ve-yer-teklifleri). [Yoklama taslağı, kapanış ve ortak paket hesabı](00-FtkSaaS-yeni-sohbet-devir.md#yoklama-yazma-kilitleri).
- [x] **Tahsilat dağıtımı, import dosyası ve kapalı yoklama.** Seçili ve otomatik tahsilat aynı borç kaynağını kullanıyor. Dosya silme kilitleri ilgili içe aktarmaya, kapalı yoklama düzeltmesi ilgili bağımlılıklara daraltıldı. [Yerel kabul](00-FtkSaaS-yeni-sohbet-devir.md#tahsilat-import-yoklama) · [Main kabulü](https://github.com/SXQHex/FtkSaaS/actions/runs/46407981769) · [Development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/46408062529).
- [x] **Listelerde ilişkisel sayfalama.** Kişi listesi, takvim ve paket hak geçmişi yetkili satırlardan sayfayı seçiyor. Bakiye, alan görünürlüğü, eski sayfa belirteçleri ve son sayfa yerelde doğrulandı. [Aday kaynak ve ölçümler](00-FtkSaaS-yeni-sohbet-devir.md#hak-takvim-kisi-sayfalama) · [Finans ve içe aktarım kabulü](00-FtkSaaS-yeni-sohbet-devir.md#akislarda-veritabani-maliyeti)
- [x] **Para, borç ve ders hakkı hesapları.** Net tahsilat, açık borç, eğitmen hakedişi ve kullanılabilir ders hakkı kendi hareketlerinden hesaplanır. Kişi, kasa, rapor ve CSV aynı iş tanımını kullanır. Düzeltme geçmişi, para birimi, rezervasyon ve açık bakiye [WF05](../../../docs/workflows.md#wf05), [WF08](../../../docs/workflows.md#wf08), [WF10](../../../docs/workflows.md#wf10) ve [WF14](../../../docs/workflows.md#wf14) üzerinden mutabık kılındı. [Aday, ana dal ve development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#finans-hak-yasam-dongusu).
- [x] **WF02 rol bağı ve izin projeksiyonu.** Tek kişi ve ekip matrisi aktif doğrulanmış rol bağıyla ortak izin kuralını kullanıyor. [Aday, main ve development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#backend-yapisal-refaktor-kaniti).
- [x] **Kişi listesini ve detayı ortak yönlendiriciden ayır.** [Yerel eşitlik, main ve development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#kisi-okumalari-kapanisi).
- [ ] **Kişi, ekip, CRM ve ayarlar.** Kişi kimliği, hesap bağı, merkez ilişkisi, rol, izne bağlı alan görünürlüğü ve ayar önceliğinin kanonik kaynaklarını belirt. Aynı kararı tekrar eden tüketicileri bu kaynağa taşı. Birleşmiş kişi, devredilmiş CRM işi, kapsamlı ekip yetkisi, plan kısıtı ve ayar devralma senaryolarını gerçek API'de karşılaştır. [WF02](../../../docs/workflows.md#wf02), [WF12](../../../docs/workflows.md#wf12), [WF13](../../../docs/workflows.md#wf13), [WF16](../../../docs/workflows.md#wf16).
- [ ] **Ders, rezervasyon, satış ve haklar.** Sürüm, kaynak, kapasite ve kredi/bakiye kararlarının SQL ve Edge tüketicilerini çıkar. Aynı değişmezi uygulayan yolları birleştir. Rezervasyon yarışı, bekleme listesi, iptal/iade, eski satış ve merkezler arası hak tüketimi için plan bazında sonuç ve yan etki eşitliğini doğrula. [WF03](../../../docs/workflows.md#wf03), [WF04](../../../docs/workflows.md#wf04), [WF05](../../../docs/workflows.md#wf05), [WF06](../../../docs/workflows.md#wf06).
- [x] **Şema ve yaşam döngüsü.** İşlem durumu, worker, bildirim, denetim, belge, kopya ve saklama tabloları sahipleri ve tüketicileriyle eşlendi. Katalog doğrulamasına sahiplik, doğrulanmış yabancı anahtarlar ve görünüm bağımlılıkları eklendi. Uygulama kataloğu, izinler ve sentetik kayıtlar geri yüklemede eşleşti. [Tablo sahipliği ve geri yükleme bağları](remote-backend-setup.md#yasam-dongusu-kaynaklari) · [Aday, ana dal ve development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#finans-hak-yasam-dongusu).

İşlem yönlendirme, kişi ve ekip ile ders ve satış maddelerinin ortak kaynak ve kabul kaydı [alan işlemleri devrindedir](00-FtkSaaS-yeni-sohbet-devir.md#alan-islemleri-kapanisi). Her refaktör diliminde mevcut veriden yükseltme ve temiz kurulum aynı etkin tanımı vermeli. Aynı veriyle API çıktısını, hata türünü ve yetki kapsamını karşılaştır.

<a id="tablo-performansi"></a>
### Tablo düzeyinde performans

Madde numaraları tablo incelemesindeki önerilerle eşleşir. Önceliği iş akışının eriştiği satırlar, tekrar eden yazımlar ve aynı kaynağı bekleyen işlemler belirler. Bugüne kadarki okuma sayaçları yalnız test trafiğini yansıtır. Performans seçeneklerini mevcut yetkiler ve organizasyon ile merkez sınırları içinde ölç. Benzer hız sağlayan tasarımlarda daha az kilit, yazma ve kullanıcı adımı gerektiren yolu tercih et. [İncelenen şema](https://github.com/SXQHex/FtkSaaS/tree/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend) · [Uygulama sırası](production-queue.md#backend-yapisal-refaktor-sirasi).

Her dilimde aynı veri ve yetki kapsamıyla önce ve sonra sorgu planını, okunan satır ve tamponları, yazmada WAL hacmini ve kilit beklemelerini kaydet. Veri büyüklüğü ve eşzamanlılık arttığında p95, p99 ve saniyede tamamlanan işlem sayısını karşılaştır. O10 pilotunda her birinde 500 aktif öğrenci bulunan 10 organizasyondan birer kullanıcı eşzamanlı çalışır. Kapsamdaki **her işlem için backend p95 hedefi 1 saniyenin altıdır**. [Pilotun işlem kapsamı ve ölçüm koşulları](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md) · [O10 kabulü](#o10).

34 maddenin tamamı ana dalda ve backend development ortamında kabul edildi. Tam hosted yük pilotu [O10](#o10) kapsamında açık. [Belge, dosya, indeks ve arşiv sonuçları](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim) · [Kişi, bakiye, takvim ve rapor ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-yedinci-dilim) · [Yoklama, kota, kredi ve hakediş ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-altinci-dilim) · [Ayarlar ve CRM dağıtımı ve ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-besinci-dilim) · [Davet ve finans ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-ilk-dilim) · [Kaynak, sürüm, doluluk ve adres ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-ikinci-dilim) · [Dizin, finans, bildirim ve içe aktarma ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-ucuncu-dilim) · [Kuyruk ve kilit ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-dorduncu-dilim)

#### Sorgular, indeksler ve gereksiz yazımlar

- [x] <a id="tablo-01"></a> **1. Davet kabulünü ve teslimatını doğrudan anahtarla bul.** Davet kabulü `core.invitations(token_hash)`, teslimat ise `private.invitation_deliveries(job_id)` indeksini kullanıyor. Alıcı, süre, iptal ve aynı teslimatın yeniden alınması yerelde doğrulandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/registry-operations.sql#L33).
- [x] <a id="tablo-02"></a> **2. Oda ve eğitmenin zaman çakışmasını kaynak üzerinden ara.** Aktif rezervasyonlarda organizasyon, kaynak ve yarı açık zaman aralığı için GiST kullanılıyor. Uygunluk kuralı ve istisnası merkez ve kaynakla daralıyor. Aynı eğitmenin iki merkezdeki çakışması ve bitişik seanslar sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/program-session-lifecycle.sql#L197).
- [x] <a id="tablo-03"></a> **3. Tahsilatta birleştirilmiş kişinin borçlarını tek adımda seç.** `record_collection`, ödeme kilidini aldıktan sonra kişinin birleşmiş kayıtlarını bir kez buluyor. Seçili ve otomatik tahsilat bu üyelerle aynı vade, oluşturma zamanı ve kimlik sırasını kullanıyor. İki halkalı birleşme, eşzamanlı ödeme, iade ve artan kredi sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/collection-allocation.sql#L33).
- [x] <a id="tablo-04"></a> **4. Borç bakiyesini hareketlerden tek geçişte hesapla.** `private.debt_balance_facts`, düzeltme, tahsilat ve iade alacaklarını organizasyon, merkez ve borç anahtarında ayrı ayrı topluyor. Finans dizini merkezdeki bakiyeleri birlikte okuyor. `debt_remaining` tek borcun merkezini kullanıyor. Birden fazla hareket içeren borçta iki sonuç kaynak defterle eşleşti. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p03-finance-balances.sql#L3).
- [x] <a id="tablo-05"></a> **5. Tarihte geçerli politika, ürün, belge ve abonelik sürümünü indeksle.** Politika, ürün ve belge sürümleri kapsam ve yürürlük sırasıyla, abonelik organizasyon, oluşturma zamanı ve kimlikle seçiliyor. Zorunlu organizasyon politikası, merkez önceliği, aynı anda yürürlüğe giren sürümler ve geçmiş tarihli okuma doğrulandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/availability-policies.sql#L3).
- [x] <a id="tablo-06"></a> **6. Silme ve geri yüklemede kanıtı ilişkili kimliğe göre bul.** `private.p07_lifecycle_events(operation_id)` makbuzun olayına doğrudan erişiyor. Hesap olayları, oturum etiketleri, iletişim eşlemeleri ve yaşam döngüsü önizlemeleri `account_id` ile aranıyor. Saklama, yeniden çalışma ve geri yükleme yerelde doğrulandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/supabase/migrations/20261125050500_organization_erasure_intake.sql#L50).
- [x] <a id="tablo-07"></a> **7. Dört yinelenen indeks yazımını kaldır.** `ix_132_credit_deficits`, `ix_117_entitlement_accounts`, `ix_38_merge_requests` ve `ix_206_trial_usages` kaldırıldı. Migration, tutulan benzersiz indekslerin aynı anahtar ve karşılaştırma kurallarına sahip olduğunu denetliyor. Korunan bir kullanım varsa dört indeks de yerinde kalıyor. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/supabase/migrations/20261015152146_discipline_uuidv7_baseline.sql#L1674).
- [x] <a id="tablo-08"></a> **8. Büyüyen listeleri JSON oluşturmadan önce SQL’de sayfala.** Eğitmen finansı, belge, izleme ve denetim sayfaları görünür satırları SQL’de sıralıyor. Tüm kapsamın toplamı ve denetim dışa aktarımı korunuyor. Dört dizinde de önceki belirteçle aynı sonraki sayfa okundu. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p06-reports.sql#L4).
- [x] <a id="tablo-09"></a> **9. Finans dizininde hareket tarihini ve bakiye kapsamını ayır.** Merkezdeki satış ve nakit hareketleri işlem tarihiyle aranıyor. Mevcut iki merkez indeksinin yerini tarih içeren indeksler aldı. Tarihten bağımsız açık borç ve öğrenci kredisi iki para biriminde, geçmiş kişi eşlemeleri ve ad görünürlüğüyle sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/finance-directory.sql#L22).
- [x] <a id="tablo-10"></a> **10. Seans ve etkinlik doluluğunu toplu oku, süresi dolan teklifleri doğru say.** Takvim görünür seansların rezervasyon, deneme ve yer tekliflerini tek geçişte topluyor. Tek seansın kilitli hesabı aynı satırları karar anıyla okuyor. Etkinlik dizini görünür sayfanın kesin kayıtlarını topluyor. Tam süre sonu, bekleme sırası ve kategori kontenjanı sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/supabase/migrations/20261130012850_shared_session_occupancy_and_attendance.sql#L3).
- [x] <a id="tablo-11"></a> **11. Bildirim kutusunda yalnız gerekli satırların iş durumunu çöz.** Alıcının birleşmiş kayıtları bir kez bulunuyor. Normal sayfada yalnız görünen bildirimlerin metni ve kaynak durumu hazırlanıyor. Özet istendiğinde her farklı kaynağın güncel yetkisi ve durumu bir kez okunuyor. Okunmamış kutu kısmi indeks kullanabiliyor. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/notification-inbox-work.sql#L44).
- [x] <a id="tablo-12"></a> **12. Kamuya açık adresin organizasyon eşlemesini tek yerde tut.** Yönetilen adres ile eski yayın adresi aynı sahiplik anahtarını kullanıyor. Organizasyon kimliğiyle erişim birincil anahtarı, eski özel adresler ayrı bir kısmi indeksi kullanıyor. Eşzamanlı talep, adres değişimi, yayından kaldırma ve eski veriden yükseltme doğrulandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/public-page-event-applications.sql#L43).
- [x] <a id="tablo-13"></a> **13. Süresi dolan verinin bakımını kullanıcı ve iş alma yolundan çıkar.** Süresi dolan hız pencereleri, davet tekrar kayıtları ve P06 geçici kopyaları ayrı bakım işleminde sınırlı partilerle temizleniyor. Saklama emri, asıl işlem makbuzu, sonuç süresi ve organizasyon kapsamı doğrulandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/crm-application-intake.sql#L79).

#### İş akışları ve tablo ilişkileri

- [x] <a id="tablo-14"></a> **14. Rapor işinin teknik durumunu tek kayıtta tut.** Kuyruk raporun deneme, çalışma ve hata durumunu taşıyor. Rapor kaydında dosya, yayım ve süre bilgisi kalıyor. Eski raporla kuyruk ayrıştığında yetkili kullanıcı doğru durumu görüyor ve aynı raporu yeniden deneyebiliyor. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p06-workers.sql#L115).
- [x] <a id="tablo-15"></a> **15. İş kuyruğunda hazır olan işi ve süresi dolan lease’i doğrudan seç.** P01, P05, P06, P07 ve gizlilik işleri hazır bekleme zamanını veya dolan çalışma süresini kısmi indekslerle buluyor. Aynı öncelikteki teslim sırası, bekleyen iş, eski boş zaman alanı ve süresi dolan son deneme sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p05-workers.sql#L103).
- [x] <a id="tablo-16"></a> **16. Uygulama içi bildirimde teslimat kaydını bir kez oluştur.** Uygulama içi bildirimin teslimat bağlamı kuyruk kaydıyla aynı işlemde oluşuyor. Eski işler yükseltmede tamamlanıyor. Çalışmaya başlamış, ayrı bir kaynağa bağlı veya saklama emri almış teslimatın kanıtı korunuyor. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p05-workers.sql#L72).
- [x] <a id="tablo-17"></a> **17. Zamanlayıcının sıradaki yetkili organizasyonu indeks üzerinden seçmesini sağla.** Zamanlayıcı her hatta sıradaki yetkili organizasyonu mevcut bileşik indeksten seçiyor. Global gizlilik, boş yetki listesi, sıra sonu, yeniden başlatma ve yetki kaldırma sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/ops-hosted-workers.sql#L39).
- [x] <a id="tablo-18"></a> **18. Organizasyon ve saklama kilitlerini gerçek çakışmaya göre daralt.** Bağımsız iş teslimleri ve raporlar paylaşımlı organizasyon kilidi kullanıyor. Aynı iş, yetkiyi geri alma, kapanış, içe aktarma ve imha kendi yazma korumalarını kullanıyor. İki gerçek işçi aynı organizasyonda farklı raporları eşzamanlı yayımladı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p05-workers.sql#L69).
- [x] <a id="tablo-19"></a> **19. Dönemsel ders kotasında mevcut sayaç tablosunu kullan.** Rezervasyon, tüketim, iptal ve yeniden planlama aynı işlemde mevcut satış ve dönem satırına farkı yazıyor. Kayıtlı dönem yoksa hesap kaynak tahsislerden başlıyor. Son kontenjan için yarış, yaz saati sınırı ve uzatılıp kısaltılan dönemde sayaçlar kaynak defterle eşleşti. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-altinci-dilim).
- [x] <a id="tablo-20"></a> **20. Ders hakkı ve öğrenci kredisi hareketinin net etkisini bir kez belirle.** Ders ve öğrenci kredisi, hareketin işaretini okunan satırdan alıyor. Ters harekette yalnız önceki kayıtlar izleniyor. İki kez ters çevrilen tutar, ayrılmış hak ve öğrencinin yalnız istenen para birimindeki kullanılabilir alacağı doğrulandı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-altinci-dilim).
- [x] <a id="tablo-21"></a> **21. Hakediş düzeltme zincirini ve merkezler arası mahsup ilişkilerini doğrudan izle.** Ödeme ve rapor, seçili köklerin düzeltmelerini toplu okuyor. Mahsup tahsisleri kayıttan harekete ve hareketten tahsise doğrudan bulunuyor. Kısmi ödeme, dönem dışı düzeltme, merkezler arası ters hareket ve ekran/CSV mutabakatı sınandı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-altinci-dilim).
- [x] <a id="tablo-22"></a> **22. CRM aşamasını ve aranabilir etiket ilişkisini tipli hale getir.** Aday listesi ve özeti saklanan aşama anahtarını kullanıyor. Açık adayın etiket üyelikleri ilişki satırlarından doğrulanıyor. Etkinlik kendi adayına bağlı. Katalogda ad değişimi, emekli etiket, kapanmış aday ve denetim geçmişi sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/crm-discovery.sql#L5).
- [x] <a id="tablo-23"></a> **23. Kişi ve CRM metin aramasına uygun erişim yolu ver.** Kişi adı, CRM kaynağı ve ilgi alanı alt dize indeksleriyle aranabiliyor. İletişim eşleştirmeleri yetkili inceleme yolunda tam telefon ve e-posta değerini, abone araması tam numarayı kullanıyor. Türkçe, özel karakterler, gizli iletişim ve birleştirilmiş kimlikler sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/people-registry-scaling.sql).
- [x] <a id="tablo-24"></a> **24. Ayar kapsamını ve anahtarla aranan yapılandırmaları tiple.** Ayar sürümü aynı kimlikte yayımlanıyor. Organizasyon, merkez ve hesap UUID alanlarıyla seçiliyor. Form, başvuru kuralı ve şablon anahtarı aynı işlemde güncellenen ilişki üzerinden çözülüyor. Devralma, eski sürüm, izin iptali ve geri alma sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/supabase/migrations/20261108100733_account_privacy_execution.sql#L49).
- [x] <a id="tablo-25"></a> **25. Yoklama düzeltmesinin bağımlılıklarını seans ve revizyondan oku.** Düzeltme ve ücret kaydı seansı ve merkezi birlikte seçiyor. Aynı kapanıştaki katılımcıların son geçerli sonuçları geçmiş revizyonlardan bir kez okunuyor. Negatif hak hareketleri ve ortak paket mahsupları kendi kaynak ilişkileriyle bulunuyor. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-altinci-dilim).
- [x] <a id="tablo-26"></a> **26. İçe aktarmada onaylanan satırları ve sonuç sayfasını aynı sıra anahtarından işle.** Satır listesi iş sahibi, organizasyon ve satır numarasıyla okunuyor. Dosya geneline ait yinelenen kaynak uyarıları ve CRM eşleşmelerinin merkez yetkisi korunuyor. Onay tek iş kaydında tutuluyor. Büyük seçimlerde işçi bu numaraları toplu eşliyor. Parçalı uygulama, aynı isteğin tekrarı, satır hatası ve kanıt saklama sınandı. [İnceleme kaynağı](https://github.com/SXQHex/FtkSaaS/blob/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/database/p06-imports.sql#L2).

#### Ölçüme bağlı kalıcı modeller ve fiziksel tasarım

Bu sekiz maddede karar, önceki dilimler uygulandıktan sonra kalan maliyete bağlıdır. Her aday için temsili yükte okuma kazancını ek yazma, kilit, depolama, bakım ve geri yükleme maliyetiyle karşılaştır. Mevcut tasarım daha iyi sonuç verirse ölçümü ve koruma kararını aynı maddede kaydet.

- [x] <a id="tablo-27"></a> **27. Borç ve ders hakkı için işlem içinde güncellenen bakiye tut.** Borç tutarları aynı hareket gruplarından birlikte okunuyor. Normal ders ve para hareketleri türlerine göre toplanıyor, ters kayıtlar kendi önceki hareketlerinden çözülüyor. Aynı hesaba yazan iki işlemi karşılaştırdıktan sonra merkezi bakiye sayacı ekleme adayı kapatıldı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-yedinci-dilim).
- [x] <a id="tablo-28"></a> **28. Haftalık takvim ve doluluk için aktörden bağımsız hazır satırlar üret.** Aktif ve tamamlanan rezervasyonlar seans başına aynı işlemde sayılıyor. Takvim sayfası yetkiyi canlı merkez ve katılımcı kayıtlarından, geçerli teklifleri karar anından okuyor. Son yer, toplu taşıma, kategori değişimi, silme ve geri alma kaynak rezervasyonlarla sınandı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-yedinci-dilim).
- [x] <a id="tablo-29"></a> **29. Raporlar için gün ve merkez bazında yeniden üretilebilir özetler oluştur.** Haftalık satışlar merkezin güncel saat dilimindeki işletme gününe ve para birimine göre gruplanıyor. Dolulukta günlerin kayıt ve kapasite adetleri toplanıyor. Geçmiş tarihli düzeltme, kısmi gün ve saat dilimi değişikliği ekranda ve CSV dosyasında sınandı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-yedinci-dilim).
- [x] <a id="tablo-30"></a> **30. CSV ve büyük medya içeriklerini işlem veritabanından ayırmayı sına.** CSV dosyası bayt sınırı içinde bir kez birleştiriliyor. Yeni rapor ve medya içeriklerinde desteklenen veritabanlarında LZ4 kullanılıyor. Gerçek özel nesne deposu denemesinde doğrulama, kesinti, sahipsiz nesne temizliği ve dosya yedeği sınandı. Mevcut indirme yolunu ve saklama emrini atomik tutan tablo depolaması seçildi. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim).
- [x] <a id="tablo-31"></a> **31. Belge ve satın alma gereksinimlerini sorgulanan kimliklerinden bağla.** Satın alma önizlemesinde sabitlenen belge sürümleri ayrı arama anahtarlarından bulunuyor. Gösterilen içerik, dil, sıra ve özet eski kabul kaydından geri yüklenebiliyor. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim).
- [x] <a id="tablo-32"></a> **32. Kişinin kök kimliğini ve merkez ilişkisini büyüyen dizinler için hazırla.** Kişi dizininde görünür sayfanın kökleri ve geçmiş birleşme zincirleri toplu çözülüyor. Merkez ilişkileri ve doğrulanmış iletişim politikası aynı okumada uygulanıyor. Aynı kökün farklı kimliklerinde iletişimin görünürlüğü ayrı sınandı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-yedinci-dilim).
- [x] <a id="tablo-33"></a> **33. Daha uzun indekslerle örtüşen dar indeksleri tablo bazında gözden geçir.** İlk 149 düz önek güncel şemayla eşleştirildi. İki önek önceki dilimde değişmişti. Güncel 156 aday için koşul, tekillik, yabancı anahtar, sıralama ve fiziksel maliyet incelendi. Altı dar indeks kaldırıldı. [Tablo bazında kararlar](physical-invariants.md#ortusen-indeksler). [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim).
- [x] <a id="tablo-34"></a> **34. Uzun ömürlü geçmişte sıcak kayıt, büyük sonuç ve arşiv için fiziksel ayrımı sına.** İlk yazım yeni makbuzu doğrudan alıyor. Eski anahtar ve durum okuması yetkili organizasyon veya hesap kapsamına göre aranıyor. Geniş yanıtlar için ayrı tablo, geçmiş için BRIN ve tarih bölümleri karşılaştırıldı. Saklama emri, süresi dolan anahtar ve arşivden geri yükleme sınandı. [Dilim doğrulaması](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim).

<a id="hosted-api-gecikmesi"></a>
## Hosted API gecikmesi

- [x] Canlı RPC gecikmesini ve kişi listesi organizasyon kilidi bekleyişini ölç. İncelenen okumalarda paylaşımlı satır kilidini ve yazma/okuma çakışmasını izole PostgreSQL'de doğrula. [Ölçüm ve kaynak kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#hosted-api-gecikmesi).
**Backend takibi kapalı.** Development yeniden ölçümü ve istek bazında eşleştirme sınırı [gecikme kaydındadır](00-FtkSaaS-yeni-sohbet-devir.md#hosted-api-gecikmesi). Kullanıcı kararıyla ek tanı koşusu bu başlıktan çıkarıldı.

**Yeni development olayı.** Stüdyo ve Üyeler okumalarında Edge 503, iç RPC 500 ve PostgreSQL statement timeout kanıtı [24 Kasım olay kaydında](00-FtkSaaS-yeni-sohbet-devir.md#development-503-studyo). Süre sınırını tüketen neden ve sağlıklı hosted tekrar açık.

- [ ] `products_list_v1` paylaşımlı kilit düzeltmesi main ve development tesliminden geçti. Aynı organizasyondaki eşzamanlı canlı liste okumalarını ve süre sınırı kayıtlarını karşılaştır. [Ürün kataloğu olay ve yerel kabul kaydı](00-FtkSaaS-yeni-sohbet-devir.md#development-503-urun-katalogu).

<a id="xreq-073"></a>
## XREQ-073 — M09 native okuma kapsamı

**Kapalı — backend teslimi.** İlk paketler ve PR #439 takip paketi için kaynak, native CI, main ve development kabulü tamamlandı. [Backend takip kabulü](00-FtkSaaS-yeni-sohbet-devir.md#xreq-073-takip-kabulu).

<a id="xreq-073-takip"></a>
### XREQ-073 — Frontend tüketim takibi

Frontend ekran entegrasyonu, istek ve dönen satır sayısı ile gecikme karşılaştırması [M09 kabulünde](../../web/docs/remaining-work.md#router-query-birlesik) izlenir.

<a id="xreq-074"></a>
## XREQ-074 — Kişisel ICS bağlantısı için kesin seans merkezi

[Frontend talebi](../../../docs/requests.md#xreq-074) · [Native çağrı](../../../docs/workflows.md#wf03) · [Kaynak ve test kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#xreq-074-kaynak-ve-kabul).

- [ ] Aynı adayın zorunlu CI kabulü, main ve development teslimi doğrulanınca backend talebi kapanır. ICS bağlantısının rol bazlı ekran kabulü [MONO-02](../../web/docs/remaining-work.md#monorepo-geçişi) kapsamındadır.

<a id="ci503-native-baslangic"></a>
## CI503 — Native worker başlangıcı ve ödeme yanıtı teşhisi

**Durum.** API11 fixture zamanlaması düzeltildi. Native runtime düzeltmesinin [kurulum ve CI kabulü](00-FtkSaaS-yeni-sohbet-devir.md#xreq-072-runtime-adayi) tamamlandı ve [XREQ-072](../../../docs/requests.md#xreq-072) kapandı. Özgün 503’ün kesin tetikleyicisi açık. [XREQ-071 ödeme ekranı ölçümü](../../../docs/requests.md#xreq-071) frontend takibindedir.

- [x] Başarısız koşuyu kaynak ve test adımına bağla; test fixture hatası, uygulama JSON hatası ve runtime bağlantı iptalini ayır. Kanıtlanmayan son tetikleyiciyi açık bırak.
- [x] Aynı backend baytlarıyla `.ts`/`.js` native worker başlangıcını karşılaştır; CPU süresi ile toplam süreyi ve hosted hazır ESZIP yolunu ayır.
- [x] Saf JavaScript entrypoint üretimini ve deployment adayını hazırla; kaynak tip denetimi, bütün request/response validator'ları, hosted JWT ve mevcut kaynak bağlı kontroller aynı kalır. Aynı baytlı eski `.ts` dağıtımı yeni entrypoint teslimi sayılmaz; gerçek deploy ayrı açık kalır.
- [x] Boş/geçersiz JSON yanıtında güvenli servis kaynağı ve yakın native kapanma olaylarını sakla; secret/payload/URI kaydetmeden orijinal başarısızlık korunur. PR395 API8 artifact'ında base/server ve CONNECTION_ABORTED yakalandı; eksik user shutdown nedeni ayrıca açık tutulur.
- [x] Hızlı fixture'ın eski tarihli politikasını gerçek PostgreSQL seçimiyle yeniden üret; backend limit/hata beklentisini koruyarak DB saatine bağla ve etkin politika/sürüm assertion'larını ekle.
- [x] Aynı native binary ile normal EarlyDrop sonrası dış yanıt iptalini kontrollü deneyde göster; per_worker seçeneğini aynı 3 GiB sınırında ölç ve başarısız bellek sonucuyla ele.
- [x] Native CI adayı backend verify, kalite, core ve on iki API shard'ını geçti.
- [ ] Özgün 503'ün nedenini gerçek runtime kaydı veya aynı kaynağa bağlı tekrar üretimle belirle; yalnız başarılı tekrar/uzantı değişikliğiyle kök neden kapatılmaz.
- [x] XREQ-072 native adayında normal yanıtın aktarımı, iki istemci iptali, worker kapanışları ve kaynak limitleri gerçek binary ile doğrulandı.
- [x] XREQ-072 paketi kaynak ve ELF özeti doğrulanarak native kurulum hattına alındı. Paket yayını, tam CI ve `main` kabulü doğrulandı.
[XREQ-071 backend incelemesi](00-FtkSaaS-yeni-sohbet-devir.md#xreq-071-backend-kapanisi) kapalı. Son onaydan ACK’ye ve doğrulanmış ekran sonucuna kadar ölçüm [frontend talebinde](../../../docs/requests.md#xreq-071) izlenir.

Bu dar hata/gecikme incelemesi, ertelenmiş O10 yük/kapasite projesini veya ticari SLA'yı kendiliğinden etkinleştirmez. Merge, deployment ve canlı kabul ayrı kanıt ister.

<a id="bt01"></a>
## BT01 — Backend TypeScript ve Edge tip güvenliği

**Kapalı.** [Kaynak, zorunlu CI, main ve development kabulü](00-FtkSaaS-yeni-sohbet-devir.md#bt01-edge-tip-kabul-adayi) doğrulandı.

- [x] `backend-v1`, `resend-webhook`, `personal-calendar`, `.mjs` çağrı sınırları ve `packages/api-contracts` tipleri [kaynak taramasında](00-FtkSaaS-yeni-sohbet-devir.md#bt01-edge-kaynak-taramasi) incelendi.
- [x] Backend `typecheck` ve zorunlu CI `verify` komutu el yazımı Edge TypeScript kaynaklarını, Deno türlerini ve `.mjs` tip bildirimlerini sıfır tip hatasıyla denetledi.
- [x] İstek JSON’u, RPC, Auth ve sağlayıcı yanıtları tüketilmeden önce alan veya şema doğrulamasından geçiyor. Doğrulanmamış TypeScript değerleri `unknown` olarak taşınıyor.
- [x] İki negatif sözleşme tipi testi ile bozuk JSON, RPC claim, Auth/MFA ve sağlayıcı yanıtı regresyonları doğrulandı.
- [x] Üretilmiş AJV doğrulayıcıları ve Edge bundle eşitliği, kalite kontrolleri, kaynak bağlı full clean ve development doğrulamaları geçti.

<a id="web1-v67-backend"></a>
## Web1 v67 backend talepleri

Kapsam [PR #339 talep dosyasındaki](https://github.com/SXQHex/FtkSaaS/blob/abbb036786a5f9d0fd291ed0f161e9bafa34ee56/apps/web1/tasks/request.md) W1-BE-34 ile W1-BE-43–62 maddeleridir. Sıra [kuyrukta](production-queue.md), kaynak ve ortam kanıtı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-v67-platform-billing) kalır.

| Talep | Backend kabul ölçütü |
|---|---|
| W1-BE-34 | [WF00](../../../docs/workflows.md#wf00) merkez denetim dışa aktarımı ve kesin iş sonucu. Canlı satır/export yetkisi, filtre ve bütçe ile tamamlanmış import ve kaynak rapor tekrarı ayrımı doğrulanmalı. |
| W1-BE-43 | [WF02](../../../docs/workflows.md#wf02) platform sahibi, doğrulanmış hesap, organizasyon, merkez ve canlı CM sözleşmesine dayanır. Hazır organizasyonda mevcut `manager_self_assign_center_v1` veya yetkili `center_manager_assign_v1` ve ardından self yönetim kapsamı okuması kullanılır. Organizasyonsuz doğrulanmış hesabın talebi ve platform operatörünün mevcut kuruluş komutuyla tamamlaması aynı WF’de doğrulanmalı. |
| W1-BE-44 | [WF06](../../../docs/workflows.md#wf06) mevcut özel ders talebinde opsiyonel notu kaydetmeli. Eski kayıt, metin sınırı, öz/yetkili okuma, yabancı ret ve aynı-key davranışı doğrulanmalı. |
| W1-BE-45 | [WF14](../../../docs/workflows.md#wf14) kendi hakedişinde kapanış anındaki seans ve anlaşma bağını projekte etmeli. Düzeltme, önceki kayıt ve atama kaybında tarihsel bağ doğrulanmalı. |
| W1-BE-46 | [WF09](../../../docs/workflows.md#wf09) yönetilen program aboneliğinin rolü, planı, kapsamı ve dışarı açılacak alanları belirlenmeli. Oluşturma, yenileme ve yetki kaybı gerçek feed üzerinden sınanmalı. |
| W1-BE-47/48 | [WF11](../../../docs/workflows.md#wf11) organizasyon gelen kutusunun tamamında aynı-key okuma ve canlı rezervasyon doğrulanınca ders hedefi. Açık seçili komut, yabancı alıcı, sonradan gelen ileti, devredilen hesap bağı ve erişim kaybı regresyonları. |
| W1-BE-49 | [WF07](../../../docs/workflows.md#wf07) yayımlanmış zaman politikasını ve atanmış eğitmenin revizyona bağlı düzeltme isteğini doğrulamalı. Yönetici kararı yoklamadan ve finans etkilerinden ayrı izlenmeli. |
| W1-BE-50 | [WF10](../../../docs/workflows.md#wf10) uygulama sonucu satır sayısı ve atlanan satır CSV'si. Final satır durumları, canlı dosya erişimi ve ikinci apply oluşmaması doğrulanmalı. |
| W1-BE-51 | [WF10](../../../docs/workflows.md#wf10) kesin başarısız CSV işinin kayıtlı filtreleriyle yeniden başlatılması. İş sahibinin güncel export yetkisi, otomatik retry ayrımı ve aynı-key davranışı doğrulanmalı. |
| W1-BE-52 | [WF10](../../../docs/workflows.md#wf10) CRM dönem kohortu, ara aşama ölçümü ve kaynak kırılımı. Geçmiş aşama kanıtı ve mevcut rapor/export kapsamı birlikte değerlendirilmeli. |
| W1-BE-53 | [WF16](../../../docs/workflows.md#wf16) aday görünürlüğü, arama ve sorumlu filtresinde bütün aşamaları toplamalı. Teklif, kayıt ve katılım ayrı sayılmalı. |
| W1-BE-54 | [WF09/WF16](../../../docs/workflows.md#wf09) mevcut başvuru incelemesinde sayfalama öncesi durum filtresi. Gerçek durumlar, merkezsiz kapsam, iletişim görünürlüğü ve cursor bağlanması doğrulanmalı. |
| W1-BE-55 | [WF09](../../../docs/workflows.md#wf09) anonim ziyaretçi onay bekleyen etkinlik başvurusu bırakır. Geçerli adres ve yayın, bot kontrolü ve aynı niyet sınanmalı. Kontenjan, belge/onay ve ödeme mevcut yetkili kayıt işleminin şartlarıdır. |
| W1-BE-56 | [WF09](../../../docs/workflows.md#wf09) yönetilebilir yayın adresi ve toplu görünürlük için kanonik adres, önceki adresin kapanması ve toplu kapatmanın bağlı form ve program erişimine etkisi doğrulanmalı. Kaynak kayıtları korunmalı. |
| W1-BE-57 | [WF11](../../../docs/workflows.md#wf11) alıcı görünürlüğünde arşiv, silme ve geri alma. Canlı alıcı, seçili sürümler, atomik tekrar, mevcut saklama ve kaynak iş durumu doğrulanmalı. |
| W1-BE-58 | [WF17](../../../docs/workflows.md#wf17) sahip kapsamındaki sürümlü vergi dairesi ve kimliğini doğrulamalı. Yetkisiz erişim, temizleme, eski sürüm, replay ve takip kaydı sınanmalı. Platformun dışarıda düzenlediği faturada yetkili ZIP/PDF yükleme, doğrulanmadan görünmeme ve canlı sahip kapsamındaki geçmiş/orijinal indirme sınanmalı. |
| W1-BE-59 | [WF17](../../../docs/workflows.md#wf17) canlı platform kapsamı, organizasyon/sahip/ödeme dizini ve tam eşleşmeli doğrulanmış hesap keşfi. Gerekçeli askı, eski sürüm, tekrar, anonim yayın, olağan stüdyo erişimi ve yine açılan yollar sınanmalı. Abonelik, ödeme ve gizlilik yetkileri korunmalı. |
| W1-BE-60 | [WF02](../../../docs/workflows.md#wf02) canlı platform yetkisiyle etkin ilk plan sürümü keşfi. Gelecek ve eski sürüm ayrımı ile seçilen sürümle kuruluş sınanmalı. |
| W1-BE-61 | [WF17](../../../docs/workflows.md#wf17) ödeme satırında özgün teklif dönemi ve kuruluş adı. Ek süre okuyucusu yazma doğrulamasıyla aynı sınırı vermeli. |
| W1-BE-62 | [WF17](../../../docs/workflows.md#wf17) operatör dizini ve gerekçeli yetki değişikliği. Son uygun üye, eşzamanlı geri alma ve açık oturumun canlı yetkisi sınanmalı. |

<a id="s18"></a>
## S18 — Statik SPA backend transportu

**Durum:** Backend kaynak/CI/main/development/hosted ölçütleri karşılandı; kapanış belgesinin hafif kabulü ayrıca doğrulanır. Kullanıcının 13 Kasım görevi; kayıt ön kontrolü önce, ardından public başvuru. Cloudflare statik istemci ve küçük güvenilir Worker girişi kabul edildi; iş kuralları Supabase Edge'de kalır. Kaynak/ortam sonucu [devirde](00-FtkSaaS-yeni-sohbet-devir.md#statik-spa), tüketim sözleşmesi [istemci protokolündedir](../../../docs/client-integration.md#statik-spa-transportu).

- [x] Kaynak/native kayıt dilimi: güvenilir IP/HMAC, güvenli yanıt,30/5dk sınırı, native signup ve eski adapter uyumluluğu.
- [x] Kaynak/native public dilimi: anonim takvim, backend CAPTCHA/hostname/action/rate/replay/tenant kontrolleri ve tek başvuru; eski çağrılar korunur.
- [x] Kaynak/native güvenlik ve bağımlılık denetimi: explicit origin CORS, JWT/MFA/rol/plan/merkez retleri, personal-calendar GET/HEAD/revoke, Auth callback ve statik settings-shape devri.
- [x] Aday/main/development kaynak kabulü ve hosted origin/secret/Auth/provider config readback. Salt kaynak/native başarı hosted kabul değildir.
- [x] Gerçek Cloudflare IP/OPTIONS/yanlış origin/sahte başlık, gerçek widget submit/replay ve eski tüketici birlikte çalışma kabulü.
- [x] Backend tarafında native Google/doğrulama/kurtarma callback config readback, ICS URL hedefi ve seans API yetkisinin bağımsız test istemcisiyle doğrulanması; kesin kurulu URL/public env ile frontend coder devri. Frontend ekran/route geliştirmesi backend kapanış koşulu değildir; kaynak/ortam sonucu yalnız devir sahibindedir.

<a id="w1-be-1927--web1-backend-ihtiyaçları"></a>
## Web1 backend ihtiyaçları

Kullanıcı 16 Kasım’da talepleri sırayla değerlendirme, mevcut native eşlemeleri açıklama ve gerekli backend eksiklerini ayrı dal/Draft PR ile uygulayıp push etme yetkisi verdi. Talebin frontend metni `apps/web1/tasks/request.md` içindedir; frontend kodu/todo/kabulü salt okunur. Kendi değerlendirme/teslim devri ortak taleplerde, kaynak/ortam kanıtı 00 devir sahibindedir.

- [x] W1-BE-19 kaynak ve ilgili native test: aktif self geçerli anlaşma keşfi, ödeme tarihi cursor defteri, dönem/para birimi toplamları, kullanıcı onaylı yeni ödeme yöntemi desteği; kesin tüketim WF14.
- [x] W1-BE-20 kaynak ve native test: mevcut takvimde opt-in aktif öğrenci keşfi, kullanıcı onaylı grup/özel görünümü, native sınıf/Starter sınırı, güvenli etiket/kapasite ve gerçek politika/kendi kayıt bağları; kesin tüketim WF06.
- [x] W1-BE-19/20 PR318 aday full clean, aynı main kaynak kabulü ve development teslimi; kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-w19). Yeni hosted ve frontend kabulü ayrıdır.
- [x] W1-BE-26/27 kaynak/native test: aynı etkinlik okuyucusunda başlık/durum/cursor ve merkez özeti; görünür kayıt için gerçek borç/hazırlık ve değişmez bedel/canlı bakiye. Kesin tüketim WF15, değerlendirmeler XREQ-055/056.
- [x] W1-BE-26/27 PR319 aday full clean → main kaynak kabulü → development teslimi; hosted ve frontend kabulü ayrı. Kanıt yalnız [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-event-discovery-finance).
- [x] W1-BE-21/22/23 kaynak/native kabul: öz bekleme/teklif dizini, immutable satın alınan sürüm ve finans para birimi, kullanıcı onaylı aktif belge bağlamları. Kesin tüketim WF19/WF05/WF08/WF11, değerlendirme XREQ-057/058/059.
- [x] W1-BE-21/22/23 aday full clean → main kaynak kabulü → development teslimi; hosted ve frontend kabulü ayrı. Kanıt yalnız [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery).
- [x] W1-BE-19 ek tüm dönem hakediş satırları; W1-BE-28 inbox arama/gerçek kaynak durumu/sayaç ve atomik tersinir seçili okunma; W1-BE-29 native segment/iş keşfi ve özet kaynakları. Tüketim WF14/WF11/WF16, değerlendirme XREQ-053/060/061.
- [x] Bu üçlünün son kaynak native/statik testleri ve bağımsız incelemesi; platforma özgü yerel verify sınırı kanıt sahibinde açıklandı.
- [x] PR321 ilk üçlü kaynak/push ve ilk aday clean; merge öncesi talep ayrıntısı okuma senaryosu native/regresyon kabulü.
- [x] PR321 son aday full clean → kullanıcı yetkisiyle merge → aynı main kaynak kabulü → development teslimi. Kanıt yalnız [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation); yeni hosted ve frontend kabulü ayrı.
- [x] W1-BE-24/25/32 kaynak/native test: kullanıcı onaylı CRM, açık public form/program ve kaynak iş kuyruğu. Değerlendirmeler XREQ-062/063/064; kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work).
- [x] W1-BE-24/25/32 PR322 kaynak/push → aday/main kaynak kabulü → development teslimi; hosted ve frontend kabulü ayrı. Kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work).
- [x] W1-BE-30/33/34 kaynak/native: rapor/import, yönetici hakedişi ve native denetim/kendi işlem keşfi; desteklenmeyen native sınırlar açıklandı. Değerlendirmeler XREQ-065/066/067; kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking).
- [x] W1-BE-30/33/34 PR323 kaynak/main/development teslimi; kanıt devirde, hosted ve frontend kabulü ayrı.
- [x] W1-BE-31 kaynak/native: belge yönetimi, sürüm/kabul dizini ve gerçek hedef kişi özeti; [XREQ-068](../../../docs/requests.md#xreq-068), kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-document-management).
- [x] W1-BE-31 PR324 kaynak/push → aday full clean → merge/main kaynak kabulü → development teslimi. Kanıt yalnız [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-document-management); yeni hosted/provider ve frontend kabulü ayrı.

- [x] W1-BE-35 kaynak/native: roles_list_v1 üzerinde mevcut rol/durum filtresi, limit öncesi kapsam ve cursor/yetki korunumu; [XREQ-069](../../../docs/requests.md#xreq-069), kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-manager-role-discovery).
- [x] W1-BE-35 PR327 aday/main kaynak kabulü ve development teslimi; kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-manager-role-discovery), frontend kabulü ayrı.

- [x] W1-BE-36 kaynak/runner: zorunlu bağımsız callback pini, private stdin native/expired CLI ve yabancı callback/gizlilik/restore unit kabulü; [XREQ-070](../../../docs/requests.md#xreq-070), kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#web1-recovery-callback-acceptance).
- [x] W1-BE-36 PR #328 ile main’e alındı. [Main ve development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#web1-recovery-callback-acceptance) doğrulandı.
W1-BE-36 için ek canlı tekrar takibi [Web1 backend kapanışında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

## Web1 ek backend talepleri — 15 Kasım

Kullanıcı son `request(1).md` dosyasındaki backend açıklarının kapatılmasını istedi. İş bu görevde [G03 sırasından](production-queue.md) önce yürür; yeni ayrı yol haritası değildir. Kaynak/ortam kanıtının tek sahibi [devir kaydıdır](00-FtkSaaS-yeni-sohbet-devir.md#web1-talep-ekleri).

- [x] W1-BE-01/02: merkez öğrencilik filtresi ve yetkili sayfa özeti önceki kaynak/native CI/main/development teslimi.
- [x] W1-BE-03–05 önceki kaynak/full clean/main/development teslimi; [XREQ-049](../../../docs/requests.md#xreq-049), [XREQ-050](../../../docs/requests.md#xreq-050), [XREQ-051](../../../docs/requests.md#xreq-051). W1-BE-03'ün yeni hosted503 bulgusu aşağıdaki adayda ayrıca çözülür.
- [x] W1-BE-03 aday kaynak/SQL: aynı yetkili kişi, filtre/cursor/sayaç sonucunu koruyan sorgu; büyük unfiltered directory yolunun hosted karşılaştırması. Kalıcı yeni hosted kabul ayrı kapıdır.
- [x] W1-BE-06/07 aday kaynak/SQL: kabul edilmiş priority rezervasyon modelinde merkez/sınıf/program öğrenci keşfi; seansın kendi entity/sürüm/kaynak okuması ve kalıcı telafi bağı. Otomatik satış seçimi veya kalıcı ayrı üyelik kurulmaz.
- [x] W1-BE-08 aday kaynak/SQL: eski normalize kapasite context'i için canonical receipt/preview kurtarma; aynı key ve canlı yetki korunur, yeni yazı yoktur.
- [x] W1-BE-09 aday kaynak/SQL: typed yönetim katalog/durum/arama/cursor/KPI, sürüm ve satış geçmişi; sürümlü close/archive/open; bütün planlarda yeni published_name ve eski sürümün korunması.
- [x] W1-BE-10 aday kaynak/SQL: ayrı merkez finans keşfi; gerçek satış/nakit/borç/alacak ve para birimine ayrılmış dönem/current toplamlar; collection-only/self/report yetkilerinden genişleme yoktur.
- [x] W1-BE-11 aday kaynak/SQL: ilk kayıtlı merkez öğrencilik başlangıcı ve yalnız yetkili seçili satışın append-only hak defteri; audit yetkisi verilmez.
- [x] W1-BE-12 aday kaynak/SQL: kullanıcı onaylı ayrı sale.discount yetkisi ve org yüzdelik üst sınırı; preview/net satış/borç/iade uyumu; eksik ayar/grant kapalıdır. permission_set mevcut plan kapısı korunur.
- [x] Son aday statik verify/kalite ve bağımsız son kaynak incelemesi; kanıt devir sahibindedir.
- [x] PR313 kaynak full clean → aynı main kaynak kabulü → development dağıtım doğrulaması; kanıt devir sahibindedir.
W1-BE-03 ve W1-BE-07–12 ek canlı tekrar takibi [Web1 backend kapanışında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

Kesin akış/DTO sınırı WF03/WF04/WF05/WF08 sahibindedir. Frontend ekranı veya frontend kabulü backend kapanış kapısı değildir; yalnız kendi kanıtıyla kapanış yapılır.

## W1-BE-13/14 — Üye profili zaman filtresi ve planlı dondurma iptali

Kullanıcı 16 Kasım’da iki sözleşme önerisinin uygulanmasını onayladı. Kesin tüketim WF05/WF06, frontend devir ölçütleri [XREQ-052](../../../docs/requests.md#xreq-052), kaynak/ortam kanıtı [devir](00-FtkSaaS-yeni-sohbet-devir.md#uye-profili-zaman-iptal) sahibindedir. W1-BE-11 hak hareketi bu kapsamda yeniden açılmaz.

- [x] Geriye uyumlu typed zaman filtresi; sunucu başlangıç sınırı cursor’a bağlı, filtre limit öncesi ve canlı aktör/kişi/merkez sınırında.
- [x] Ayrı planlı iptal preview/apply; mevcut CM/F17/ürün, stale/aynı-key, yalnız ilgili geçerliliği geri alma ve kesin rezervasyon koruması.
- [x] Son kaynak statik/SQL doğrulama ve inceleme; kanıt devir sahibindedir.
- [x] PR #314 aday full clean, main kabulü ve development teslimi doğrulandı. [Kaynak ve teslim kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#uye-profili-zaman-iptal).
Ek canlı tekrar takibi [Web1 backend kapanışında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

## W1-BE-15/16 — Seans keşfi ve rezervasyonun gerçek kaynak hakkı

Kullanıcı gerekli backend açıklarını gidermeyi ve gereksiz geliştirme yerine mevcut doğru yolları talep dosyasına yazmayı, ayrı PR ile çalışmayı onayladı. Kesin tüketim WF19/WF06; frontend E18 kabulü kendi alanında kalır. Kaynak/ortam kanıtı [devir](00-FtkSaaS-yeni-sohbet-devir.md#seans-kesif-hak) sahibindedir.

- [x] Seans bekleme/teklif cursor keşfi; worker FIFO, güvenli ad, sürüm ve ayrı teklif geçmişi. Yeni komut/worker/endpoint açılmaz.
- [x] Görünür rezervasyon sayfasında opt-in gerçek kaynak/hak özeti; ayrı hak yetkisi, gizli/kapalı/atanmamış ayrımı ve immutable sürüm adı.
- [x] Son kaynak SQL/static test ve bağımsız inceleme; native Auth/Edge kabulü aşağıdaki aday CI aşamasındadır.
- [x] PR315 aday CI, main kaynak kanıtı ve development teslimi; kanıt devir sahibindedir.
Ek canlı tekrar takibi [Web1 backend kapanışında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

## W1-BE-17 — Özel ders talep durumları ve merkez özeti

Kullanıcının backend açıklarını giderme görevinin E21 ekidir; ayrı PR'da yürür. Kesin tüketim WF06, frontend kabulü kendi TODO/E21 alanındadır. Kaynak/ortam kanıtı [devir](00-FtkSaaS-yeni-sohbet-devir.md#ozel-ders-durum-ozet) sahibindedir.

- [x] Mevcut talep okuyucusunda opt-in durum/özet; terminal dört durum eşlemesi, native görünür kapsam ve cursor bağlama.
- [x] Son kaynak SQL, tip kontrolü ve bağımsız inceleme tamamlandı.
- [x] PR #317 ile kaynak, main ve development kabulü doğrulandı. [Ortak teslim kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#atanmis-seans-salon).
Ek canlı tekrar takibi [Web1 backend kapanışında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

## W1-BE-18 — Atanmış seansın salon etiketi

Kullanıcı ayrı PR ile gerekli backend desteğini ve talep dosyasındaki doğru tüketim yolunu istedi. Kesin sözleşme [WF03](../../../docs/workflows.md#wf03), kaynak/ortam kanıtı [devir](00-FtkSaaS-yeni-sohbet-devir.md#atanmis-seans-salon) sahibindedir. E24 frontend kabulü ayrı kalır.

- [x] Mevcut calendar/session okuyucusunda opt-in typed güncel salon etiketi; canlı atama/rol, organizasyon/merkez ve mevcut seans görünürlüğü korunur. Yönetim keşfi veya yeni endpoint açılmaz.
- [x] Son kaynak yerel doğrulama ve bağımsız inceleme tamamlandı.
- [x] PR #317 aday CI, main ve development teslimi doğrulandı. [Ortak teslim kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#atanmis-seans-salon).
Ek canlı tekrar takibi [Web1 backend kapanışında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

## Backend çalışma modeli

Tek backend uygulaması geliştirilir. Pro ortak işlevlerin tamamlandığı ana kabul kapsamıdır. Starter aynı uygulamanın plan hakları, limitler ve yetkilerle kısıtlanmış halidir; ortak ders, kişi, satış, ödeme, yoklama, rapor ve Auth akışları için ikinci implementasyon yapılmaz. Business aynı temele çok merkez ve merkezler arası işlevler ekler. Plan özellikleri ve sayısal limitlerin normatif sahibi [ürün sözleşmesidir](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md); uygulama/kabul sırası [üretim kuyruğunda](production-queue.md) tutulur.

| Görev ailesi | Backend sorumluluğu | Plan kabulündeki rolü |
|---|---|---|
| A01–A03 | Karar, kaynak ve kanıt eşlemesi | Bütün planların ortak izlenebilirliği |
| S01–S16 | Ortak uygulama temeli | Pro kabulüne dahildir; Starter aynı akışların izinli alt kümesini kullanır. |
| P01–P16 | Pro işlevleri ve ortak temelin geniş davranışları | Yalnız yürürlükteki, Pro'ya uygulanabilir işler G02'ye girer; iptal/erteli entegrasyonlar eklenmez. |
| B01–B04 | Çok merkez ve merkezler arası ekler | Business ek kabulü; Pro'da bu yeteneklerin kapalı kalması ayrıca doğrulanır. |
| O01/O02/O11 | Ortak worker/alarm ve asgari veri güvenliği | Tek ortak işletim kabulü; O03–O10 Business sonrası ayrı altyapı projesidir. |
| G02 / G01 / G03 | Plan bazlı backend kabul kapıları | Ortak Pro temeli, Starter kısıtları ve Business ekleri kendi ölçütleriyle kapanır. |

S/P/B kimlikleri tarihsel görev referanslarıdır; ayrı ürün veya kod tabanı anlamına gelmez. Önceden tamamlanan görevler korunur. Pro'dan sonra Starter için yapılacak iş, gerekli ortak akışların kendi plan bağlamında çalıştığını ve kapalı özellik/limitlerin backend tarafından uygulandığını kanıtlamaktır. İstemcide alan veya düğme gizlemek bu kabulü karşılamaz.

## Takip ve tamamlanma kuralı

- K: yeni/değişen backend işlevi. D: mevcut kaynak/kanıtı incele, yalnız gerçek boşluğu düzelt. H: gerçek ortam kabulü. D işinde eksik kanıt bütün modülün kodunun yok olduğu anlamına gelmez.
- Karar, kaynak uygulaması, test ve hosted kabul ayrı durumdur. Görev ancak kendisine uygulanabilir katmanlar kanıtlıysa kapanır. Kaynak/SHA/run/attempt bilgisi burada kopyalanmaz; devir kaydına bağlanır. Operasyon sayısı veya boş feature evidence listesi tamamlanma yüzdesi değildir. Tamamlanmış alt kaydın kanıtı belirtilen plan/config/ortamla sınırlıdır; görev ailesini ortak temel olarak sınıflamak Starter’da doğrulanmış bir senaryoyu kendiliğinden Pro veya Business kabulü yapmaz.
- Görev dosya alanları başlangıç incelemesi içindir. Her dilim bir kullanıcı/backend akışını doğrular; bağımsız alt sistemler tek uygulama oturumuna yığılmaz. Büyük çıkan iş aynı kimliğin alt adımlarına bölünür. PR sınırı tek fonksiyon değil tamamlanan anlamlı modüldür.
- Sorumlu backend’dir. Frontend ekran/tasarım/kabulü ve talep eden frontend onayı backend kapılarının önkoşulu değildir. Gerekli native/hosted davranış gerçek backend API, worker ve sağlayıcı yollarıyla kanıtlanır; eksik config veya sağlayıcı erişimi somut backend girdisi olarak kaydedilir. [Ortak talepler](../../../docs/requests.md) entegrasyon devrini izler; iki alan birbirinin adına kapanış vermez.
- Test/doğrulama yöntemi [aşağıda](#doğrulama-ve-kayıt); saf belge işi DB/API çalıştırmayı gerektirmez. Hosted reset/seed, yeni dış gönderim, production dağıtımı veya canlı veri aktarımı bu planın yazılmasıyla başlamaz.

Kaynak tabanı ve güncel PR/CI/development sonuçları [devirde](00-FtkSaaS-yeni-sohbet-devir.md), sıradaki çalışma [üretim kuyruğunda](production-queue.md) tutulur. Eski PR bekleme notları bu yol haritasının aktif görevi değildir.

## Eski iş kimliklerinin tek görev karşılığı

Bu tablo yalnız izdir; eski kabul metinleri ikinci kez tutulmaz.

| Önceki kayıt | Ayrıntı sahibi |
|---|---|
| XREQ-001 / XREQ-002 | [S08](#s08); ortak talebin teslim/kabul durumu yalnız docs/requests.md |
| XREQ-003 | [S06](#s06), [S07](#s07) |
| XREQ-007 / XREQ-008 | [S01](#s01) ek Starter yapılandırma okumaları; talep/teslim durumu yalnız [ortak kayıt](../../../docs/requests.md) |
| DOCS-01 | [A01](#a01), [A02](#a02), [A03](#a03); metadata kanıtı devirde |
| WEB-01 | S08/S14/S15 ve plan API’lerinin frontend entegrasyon devri; frontend kendi kabulünü yönetir, backend G kapıları frontend’i beklemez |
| PUBLIC-01 / ST-03 | [S14](#s14), [S15](#s15), [S10](#s10), [P15](#p15) |
| OPS-01 / REL-01 | [O01](#o01)–[O10](#o10) |
| FIN-01 | [P04](#p04) |
| CI-SPLIT / CI-SIGNAL | [A03](#a03); güncel CI kanıt kapsamını doğrula, yeni süreç kapanışında olay/PID/host kanıtı ara; kök neden uydurma, süre optimizasyonuyla ürün işini durdurma |


## Karar aktarımı ve kanıt uzlaştırması

<a id="a01"></a>
### A01 — Onayları tek sözleşme sahiplerine aktar

- [x] **Tür:** K · **Plan:** Tümü · **Özellik:** F01–F33
- **Bağımlılık:** —
- **Kabul:** Onaylı kararlar mevcut normatif sahiplerine aktarıldı; ayrı spec/roadmap ağacı kurulmadı.
- **Sınır/olumsuz durum:** Eski zıt hüküm kaldırılır; aynı kural iki yerde kopyalanmaz.
- **Doğrulama senaryosu:** Bu PR belge kontrolleri ve incelemesi; kaynak/merge kabulü yalnız devir kaydından okunur.
- **Kaynak alanı:** docs/contracts/01 ve 02; docs/decisions/P08-accepted-scope.md

<a id="a02"></a>
### A02 — Kaynak ve teslim kayıtlarını uzlaştır

- [x] **Tür:** D · **Plan:** Tümü · **Özellik:** F33
- **Bağımlılık:** A01
- **Kabul:** Başlangıç main kanıtı ve PR99 sonrası durum devirde uzlaştırıldı; XREQ-003 backend değerlendirmesi kaydedildi.
- **Sınır/olumsuz durum:** Frontend/hosted kabulü adına kapanış yok; CI-SIGNAL teşhisi fonksiyon teslimini sebepsiz bloke etmez.
- **Doğrulama senaryosu:** Başlangıç SHA/run ilişkisi devirde; hosted ve frontend kabulü ayrı açık tutulur.
- **Kaynak alanı:** apps/backend/docs: devir, remaining-work, production-queue; docs/requests.md backend alanı

<a id="a03"></a>
### A03 — 33 özellik için kanıt ve boşluk eşlemesi

- [x] **Tür:** D · **Plan:** Tümü · **Özellik:** F01–F33
- **Bağımlılık:** A02
- **Kabul:** Her özellik karar, kaynak, test, hosted ve plan erişimiyle eşleşir.
- **Sınır/olumsuz durum:** Boş evidence bütün özelliği yok saymaz; metadata düzeltmesi kod kabulü değildir.
- **Doğrulama senaryosu:** Her F kimliğine en az bir görev ve gerçek mevcut test/kanıt bağını denetle; sahipsiz operasyon bırakma.
- **Kaynak alanı:** contract.json x-contract; workflows.json; backend backlog

**Uygulama alt adımları:**

- [x] A03.1 — Her F01–F33 için normatif karar/plan kapsamını mevcut operasyon ve WF kaynaklarıyla eşleştir; metadata eksikliğini runtime eksikliğinden ayır.
- [x] A03.2 — Bağlı gerçek testler ve kaynak/run/ortam kanıtı33 özellik için incelendi; doğrulanmamış hosted/ekran/işletim katmanları ayrıldı. Sırf test dosyası bulunması başarı kanıtı sayılmadı.
- [x] A03.3 — Özellik boşlukları mevcut S/P/B/O/G görevlerine bağlandı;220 operasyonun WF sahipliği ve F referansı olmayan7 ortak işlemin görev sahipleri denetlendi. Genel feature/DS kabul metadata'sı pending korundu; alt teslim bütünü kapatmadı.

**Dilim kabulü:** 33 özelliğin her birinde karar→kaynak→test→ortam→plan izi ve açık boşluğun görev sahibi bulunur. İncelenmemiş katman tamamlandı gösterilmez; yeni bir kanıt/roadmap dosyası açılmaz.

**Kapanış:** [Özellik/gerçek test/ortam eşlemesi](00-FtkSaaS-yeni-sohbet-devir.md#a03-özellik-kanıt-eşlemesi--7-kasım-2026) mevcut devir sahibindedir. A03 denetimi kapalıdır; alan görevi, plan kapısı ve hosted/işletim kabulü kendi ölçütleriyle ayrıca değerlendirilir. Güncel açık/kapalı işaretleri bu dosyanın ilgili görevindedir; burada ikinci durum listesi tutulmaz.

- [x] A03.4 — Otomatik API süre referansı üretimi ve sonraki adayda 91/91 ölçümün otomatik kullanımı PR197/PR198 aday/main kabulüyle doğrulandı. Kaynak/run/inceleme kanıtı devir sahibindedir.

<a id="starter-ve-ortak-ürün-temeli"></a>
## Ortak uygulama temeli

<a id="s01"></a>
### S01 — Oda yönetim okumalarını tamamla

- [x] **Tür:** K/D · **Plan:** Tümü · **Özellik:** F01,F03
- **Bağımlılık:** A03.1; kullanıcının ayrı S01–S02 teslim önceliğiyle A03.2/A03.3 bağımsız açık
- **Kabul:** Mevcut odalar listelenir, ayrıntı ve düzenleme sürümü okunur.
- **Sınır/olumsuz durum:** Tenant/merkez scope ve Starter tek oda kuralı korunur.
- **Doğrulama senaryosu:** Oluştur→yeniden oku→sürümle güncelle; eski sürüm ve başka merkez reddi.
- **Kaynak alanı:** database oda/management kaynakları; room-role-registry.test.mjs; contract.json

**Tamamlanan alt adımlar:**

- [x] S01.1–S01.3 — Mevcut oda liste/ayrıntı/sürüm okuması, sözleşme devri ve gerçek Auth→Edge→RPC regresyonları tamamlandı. Kaynak/run/ortam kanıtı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#s01s02-backend-kabulü).

**Dilim kabulü:** Eski sürümle yazma, başka tenant/izinsiz merkez erişimi ve yetki kaybı reddedilir. Starter ikinci aktif oda açamaz; mevcut kapasite ve tek mantıksal oda kuralları korunur. Backend okuma teslimi frontend ekran kabulü diye kapatılmaz.

- [x] S01.4 — XREQ-007/008 ek yapılandırma okumalarının backend teslimi tamamlandı; kaynak/run/ortam kanıtı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#starter-yapılandırma-okumaları-kabulü). Frontend gerçek tüketici kabulü ortak talep sahibinde kalır.

- [x] S01.5 — XREQ-009 dar eğitmen yönetimi backend teslimi tamamlandı; [aday/main/development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#s015-eğitmen-yönetimi-kabulü). Frontend ekran kabulü ortak talepte kalır.
- [x] S01.6 — XREQ-011 tek rol kaynağına geçiş, offline keşif/kota/kaldırma, seans koruması ve merkez izolasyonu PR143 ile teslim edildi; [aday/main/development kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#merkez-eğitmen-yaşam-döngüsü-kabulü). Frontend işlevsel kabulü ortak talep sahibinde tamamdır; sonraki veri/kod temizliği S01.7’dir.

**S01.7 / XREQ-012 — veri ve legacy kod temizliği:** [Kullanıcının son talebi](../../../docs/requests.md#xreq-012) doğrultusunda kanonik rol aktarım kontrolü → eski instructor ilişki satırlarını yeni migration ile silme → tekrar yazımı fiziksel CHECK ile engelleme → çift kaynaklı kota/fallback dallarını kaldırma uygulandı. Diğer ilişki türleri, rol/seans/finans/audit geçmişi ve hesap erişim sınırları korunur. Yerel gerçek migration/API testlerinde eksik aktarımda atomik ret ve sıfır eski satır kabulü geçti. Kullanıcı talimatıyla [backend uygulama kapanış kaydı](../../../docs/requests.md#xreq-012) yazıldı ve dar kalite kaydı onaylandı; PR145 aday/main/development kabulüyle S01.7 backend teslimi kapandı; [tam kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#temizlik-ve-starter-kişi-projeksiyonları-kabulü). XREQ-011’in tamamlanmış frontend kabulü yeniden açılmaz.

<a id="s02"></a>
### S02 — Sınıf ve program yönetim okumaları

- [x] **Tür:** K/D · **Plan:** Tümü · **Özellik:** F08,F10
- **Bağımlılık:** S01
- **Kabul:** Mevcut sınıf/program düzenleme için gerekli selector, alan ve sürümü döndürür.
- **Sınır/olumsuz durum:** Yazma var diye okuma tamam sayılmaz; sayfalama ve yetki uygulanır.
- **Doğrulama senaryosu:** Kayıtlı programı yeni oturumdan bul/düzenle; çakışma ve stale sürüm; frontend B01 bağı kapanır.
- **Kaynak alanı:** database program/management; program-session-lifecycle.test.mjs; contract.json

**Tamamlanan alt adımlar:**

- [x] S02.1–S02.3 — Sınıf/program selector ve değer/sürüm okumaları, üretilmiş sözleşme/WF devri ve yeni oturumdan gerçek API kabulü tamamlandı. Kaynak/run/ortam kanıtı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#s01s02-backend-kabulü).

**Dilim kabulü:** İstemci önceki oluşturma yanıtını saklamadan düzenlenecek kaydı bulabilir. Yetkisiz kapsam ve eski sürüm reddedilir; oda/eğitmen çakışması ile Starter tek kaynak sınırları gevşemez. Frontend B01'in yalnız bu okumalarla ilgili backend bağımlılığı teslim edilir; ekran kabulü kendi sahibinde kalır.

<a id="s03"></a>
### S03 — Abone No tahsis ve arama

- [x] **Tür:** K · **Plan:** Tümü · **Özellik:** F07
- **Bağımlılık:** A01
- **Kabul:** İlk öğrencilikte org bazlı 1001+ numara tahsis edilir; No ile kişi bulunur.
- **Sınır/olumsuz durum:** Hesap gerektirmez; tekrar istek ve eşzamanlı aktivasyon yeni/çift numara yaratmaz; tenant sızmaz.
- **Doğrulama senaryosu:** Aynı kişiye paralel aktivasyon, iki org, pasifleştir/aktifleştir ve hesap bağlama testleri.
- **Kaynak alanı:** database kişi ilişkileri; yeni migration; person-registry.test.mjs; contract.json

**Uygulama alt adımları:**

- [x] S03.1 — [P08 kararına](../../../docs/decisions/P08-accepted-scope.md#organizasyon-bazında-sabit-abone-numarası) göre ilk öğrencilik/tahsis sınırını mevcut kişi yaşam döngüsüne bağla; hesap şartı koyma. Yalnız aday/eğitmen/personel olmanın numara üretmediğini doğrula.
- [x] S03.2 — Yeni migration ve domain işlemiyle org bazlı tekil tahsisi atomik kur; değişmezlik ve tekrar güvenliğini mevcut komut/replay mekanizmasına bağla. No araması mevcut yetkili kişi çözümlemesini kullanır.
- [x] S03.3 — Aynı kişiye paralel aktivasyon, farklı kişilere eşzamanlı tahsis, aynı komutun tekrarı ve iki organizasyonu gerçek kişi registry suite'inde sınayarak tahsis/arama sonucunu doğrula.

**Teslim durumu:** S03/S04 ve S05 kişi/rapor/CSV temeli PR135 ile kabul edildi; kaynak/run/ortam kanıtı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#abone-no-yeni-aday-kapsamı). Diğer operasyon projeksiyonları açık.

**Dilim kabulü:** İlk öğrencilikte 1001'den başlayan org numarası alınır; pasifleştir/aktifleştir, iletişim değişimi ve hesap bağlama yeni numara üretmez. Boşluksuz sıra vaadi verilmez; numara yeniden kullanılmaz veya yetki kanıtı sayılmaz. Tenant dışından No ile çözümleme reddedilir.

<a id="s04"></a>
### S04 — Abone No ilk aktarımı ve birleşim

- [x] **Tür:** K · **Plan:** Tümü · **Özellik:** F07,F31
- **Bağımlılık:** S03
- **Kabul:** Aktif/pasif öğrenciler ilk ilişki tarihi/UUID sırasıyla numaralanır; eski numarayla birleşik kişi bulunur.
- **Sınır/olumsuz durum:** Numara tekrar kullanılmaz; tekrar aktarım mevcut numarayı değiştirmez, aynı kişi farklı merkezde çoğalmaz.
- **Doğrulama senaryosu:** İki numaralı/tek numaralı merge, alias zinciri, paralel yeni öğrenci ve aktarımın yeniden çalışması.
- **Kaynak alanı:** kişi merge/aktarım kaynakları; yeni migration; ilgili acceptance testi

**Uygulama alt adımları:**

- [x] S04.1 — Mevcut aktif/pasif öğrencileri ilk öğrenci ilişkisi tarihi, eşitlikte kişi UUID'siyle sıralayan tekrar güvenli ilk aktarımı hazırla; çok merkez ilişkisini org içinde tek kişi olarak ele al.
- [x] S04.2 — Mevcut merge akışına P08 numara koruma ve alias davranışını bağla: iki numarada ilk tahsis edileni, tek numarada mevcut olanı koru; eski numaralar aynı canonical kişiye ulaşsın.
- [x] S04.3 — İlk aktarımı tekrar çalıştır; aktarım ile yeni öğrencilik yarışını, tek/iki numaralı birleşimi ve alias zincirini izole kabulde doğrula. Canlı veri aktarımı bu planın yetkisi değildir.

**Teslim durumu:** PR135 aday/main/development kabulü tamamlandı; kanıt [devirde](00-FtkSaaS-yeni-sohbet-devir.md#abone-no-yeni-aday-kapsamı). Hosted canlı veri aktarımı bu çalışma kapsamında çalıştırılmadı.

**Dilim kabulü:** Verilmiş numaralar yeniden numaralanmaz; alias başka kişiye tahsis edilmez. Birleşim hak/borç/satış geçmişini ve mevcut onay/yetki kapılarını korur. Geçmiş makbuz ve dış listeler yeniden yazılmaz; retry ve geç hata atomikliği mevcut akışla doğrulanır.

<a id="s05"></a>
### S05 — Abone No operasyon projeksiyonları

- [x] **Tür:** K · **Plan:** Tümü · **Özellik:** F07,F28,F31
- **Bağımlılık:** S04
- **Kabul:** Operasyonun kişi referansı gereken arama, liste ve raporlarında No bulunur.
- **Sınır/olumsuz durum:** UUID teknik ilişki olarak kalır; No ile yetkisiz çözümleme yok; geçmiş dış belgeler yeniden yazılmaz.
- **Doğrulama senaryosu:** No ile bul→UUID komut→raporda No; alias araması ve yetki kaybı; frontend sözleşme devri.
- **Kaynak alanı:** kişi/list/report/export projeksiyonları; contract.json; ilgili test

**Uygulama alt adımları:**

- [x] S05.1 — Kişi referansı kullanan mevcut arama/liste/rapor/export projeksiyonlarını envanterden tara; Abone No gereken yüzeyleri ve mevcut izin kapsamlarını belirle.
- [x] S05.2 — Gerekli DTO/projeksiyonlara No'yu taşı; komut ve ilişkilerde UUID'yi koru. Değişen makine sözleşmesinden tip/katalogları üret; ilgili WF/API eşlemesini incele.
- [x] S05.3 — No ile bul→UUID komut→yeniden oku→rapor/export zincirini doğrula; alias araması, scope ve yetki kaybını sınayarak frontend'e sözleşme devrini yap.

**İncelenen yüzeyler:** Starter ve üst-plan kişi/liste/rapor/export envanteri tarandı. Önceki PersonSummary/PersonView, ReportRow/CSV, ReservationView, AttendanceEntryView, EntitlementView, FinanceView, NegativeLimitsView, RoleView, ClassAssignmentView, ProtectedObligationView, LessonRequestView, SeatOfferView ve WaitlistEntryView teslimleri korunur. Kalan EarningView, LeadView, EventRegistrationView, EventDutyView, EventPaymentPreparationView, AgreementVersionView, SettlementAuthorityView ve CrmFollowupView için isteğe bağlı nullable Abone No eklendi; otomasyon takipleri ayrı kaynakta aynı alanı taşır. UUID girdileri, plan/izin filtreleri ve tahsis davranışı değişmez. Kaynak/ortam kanıtı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#a03s15-aktif-backend-kabul-paketi). PR231 aday/main/development doğrulaması tamamlandı; S05 backend teslimi kapalıdır. [Kabul uzlaştırması](00-FtkSaaS-yeni-sohbet-devir.md#pr231-kabul-uzlaştırması); frontend ekran kabulü ayrı kalır.

**Dilim kabulü:** Aynı kişi izinli operasyon yüzeylerinde tutarlı numarayla görünür. Numara kişisel/finans verisine ek erişim sağlamaz; yeni export mevcut yetkiyi uygular. Önceden üretilmiş dış belge değişmez; frontend'in ekran uyarlaması/kabulü backend adına kapatılmaz.

<a id="s06"></a>
### S06 — Davet işi takibindeki kopukluk

- [x] **Tür:** K/D · **Plan:** Tümü · **Özellik:** F04,F06,F26
- **Bağımlılık:** XREQ-003 önceki bağımsız teslimi; tamamlanan A03 kanıt eşlemesi
- **Kabul:** XREQ-003 dönen iş kimliği doğru yetkiyle okunur; attempts/sonuç tutarlı görünür.
- **Sınır/olumsuz durum:** Outbox/p06 ayrımı gerçek kaynakta teşhis edilir; NOT_FOUND’u gizleyen sahte başarı yok.
- **Doğrulama senaryosu:** Auth→Edge→komut→job okuma; başka hesap/tenant reddi, iş tekrarında tek sonuç.
- **Kaynak alanı:** account-access/job-status SQL; worker; ilgili API testi

**Teslim durumu:** XREQ-003 backend iş takibi kabulü tamamlandı; [kaynak/CI ve hosted kanıt](00-FtkSaaS-yeni-sohbet-devir.md#xreq-003-operasyonel-kabulü). Gönderenin aynı işi okuması ve hesap/tenant/merkez olumsuz kontrolleri doğrulandı. Frontend ekranından daveti kabul etme bu kapanışa dahil değildir.

<a id="s07"></a>
### S07 — Davet teslim yaşam döngüsü

- [x] **Tür:** K/D · **Plan:** Tümü · **Özellik:** F04,F26
- **Bağımlılık:** S06
- **Kabul:** Claim→geçerli davet→teslim sonucu→hesap kabulü izlenebilir.
- **Sınır/olumsuz durum:** İptal/eski/expired davet gönderilmez; belirsiz sağlayıcı sonucu kör tekrar edilmez.
- **Doğrulama senaryosu:** Kesinti/retry ve yanlış alıcı; yerel teslim testi ile yetkili gerçek alıcı kabulü ayrı kaydedilir.
- **Kaynak alanı:** davet worker/adaptör; ilgili teslim acceptance testi

**Tamamlanan dilim:** XREQ-003 backend worker/sağlayıcı teslimi, iş takibi ve yetkili gerçek alıcı kutusu kabulü tamamlandı; [kanıt](00-FtkSaaS-yeni-sohbet-devir.md#xreq-003-operasyonel-kabulü). Native hesap kabulü ve yanlış hesap/expired/revoked/link çakışması kaynak testleri gerçek frontend bağlantı kabulünden ayrıdır.

**Backend kapanışı:** Mevcut kaynak/native CI ve yetkili gerçek teslim kanıtı kendi kabul ölçütleriyle uzlaştırıldı; [S07 kanıtı ve yeni test kaynağının ayrı CI durumu](00-FtkSaaS-yeni-sohbet-devir.md#s07-backend-kapanisi). İptal/expiry öncesi ve claim sonrası son yetki denetimi, lease kaybı, belirsiz provider retry sınırı ve doğru/yanlış native hesap davranışları kanıtlıdır. Frontend'in gerçek parola/Google/MFA dönüşü ve davet ekranı kabulü kendi sahibindedir; kalan yanlış hesap/expiry/revoke/link ekranları [XREQ-004](../../../docs/requests.md#xreq-004-giriş-boyunca-davet-fragmentini-koruma) ile izlenir, S07 backend kapanışını bekletmez.

<a id="s08"></a>
### S08 — Native hesap ve güvenlik kapanışı

- [x] **Tür:** D/H · **Plan:** Tümü · **Özellik:** F04,F06
- **Bağımlılık:** A02
- **Kabul:** XREQ-001/002 backend kapsamındaki native hesap, Google, parola/nonce, recovery ve oturum davranışları gerçek sağlayıcı/API üzerinden kanıtlanır. Frontend ekranı veya son talep onayı ayrı devirdir.
- **Sınır/olumsuz durum:** Yeni özel Auth katmanı kurulmaz; ön kontrol hesap/e-posta üretmez; eski harness/secret temizliği ayrıca doğrulanır.
- **Doğrulama senaryosu:** Mevcut/yeni/doğrulanmamış/Google adresi; gerçek PKCE, nonce ve oturum ret/başarıları; doğal süre ve parola restore güvenliği. Frontend ekranı kendi sahibinde kalır; backend kanıtı onun hazır olmasını beklemez.
- **Kaynak alanı:** native Auth config/readback; mevcut hesap acceptance; runbook

**Tamamlanan native telefon backend dilimi:** PR183 ile iki izole yerel test numarası kullanılarak ilk doğrulama, yanlış kod, authenticated yeniden kod üretimi, tüketilmiş istek, doğrulanmış numara değişikliği, numara çakışmasında hesap izolasyonu ve güvenlik geçmişi kaynak/aday/main/development kabulü tamamlandı; [kanıt](00-FtkSaaS-yeni-sohbet-devir.md#native-telefon-test-numarası-dilimi). Descope köprüsü veya hosted sabit OTP kurulmadı. [XREQ-017](../../../docs/requests.md#xreq-017) consumer düzeltmesi PR184'te; frontend ekran kabulü kendi sahibinde açık kalır. Bu geçmiş test dilimi aktif SMS teslim desteği değildir; son kapsam kararından sonra gerçek +90/telefon doğrulaması S08 gereksinimi değildir. Bu geçmiş dilim tek başına genel S08 kabulü değildir; bütün backend kapanışı aşağıdaki kabul kaydına bağlıdır.

**Bu paketin backend dilimi:** Mevcut hesap-oturum harness’inde native parola değişimi sonrası işlem yapılan oturumun korunması, diğer native session’ın silinmesi, henüz süresi dolmamış JWT ve refresh isteğinin reddi eklendi. Bu kaynak testi hosted mevcut-parola/24 saat nonce, gerçek PKCE/recovery/posta veya eski ortamların fiziksel temizliği kabulü değildir; bu dış kabulün kanıtı aşağıdaki ayrı kayıttadır. Yeni sağlayıcı harness’i/özel Auth katmanı kurulmadı. Gerçek çalışma sonucu ve aday/main/ortam aşaması [devirde](00-FtkSaaS-yeni-sohbet-devir.md#s07s10-kabul-paketi).

**Doğal süre ve native recovery kabulü:**9Kasım gerçek,24saatten eski Pro test oturumu native refresh sonrasında nonce zorunluluğunu korudu; geçerli nonce/mevcut parola ile değişim, tüketilmiş nonce ret ve eski diğer oturum reddi doğrulandı. Gerçek recovery e-postası→izinli callback auth code→yanlış/doğru PKCE verifier→native yeni parola/oturum ve kullanılmış proof ret zinciri geçti; özgün test parolası geri yüklenip bağımsız login ile doğrulandı. Kaynak/son runner ve doğal recovery expiry sonucu [güncel kabulde](00-FtkSaaS-yeni-sohbet-devir.md#s10-crm-ve-s08-native-kabul-paketi) ayrıdır. Eski recovery projesi/deployment/Preview ortamının yokluğu ve emekli özel Auth yüzeylerinin kapanışı11 Kasım readback'iyle doğrulandı. Canonical Google→gerçek TOTP→hesap/oturum okuma→current revoke→korunan sayfaya yeniden giriş kapısı kabul edildi. Gerçek recovery yenilemesi eski proof'u iptal etti; yeni proof doğru PKCE ile çalıştı. [Doğal süre ve oturum temizliği kabulü](00-FtkSaaS-yeni-sohbet-devir.md#s08-dogal-sure-kabulu) ile kalan backend ölçütleri de karşılandı; S08 backend kabulü kapalıdır. XREQ-002 talep eden frontend onayı ayrı entegrasyon kaydıdır, backend kapanış koşulu değildir. Yan origin Google callback gözlemi için [XREQ-040 karar kaydına](../../../docs/requests.md#xreq-040-google-girişinde-origin-ve-pkce-dönüşü) bak.

**7 Kasım kapsam kararı:** Gerçek native yedek TOTP ile birincil cihaz kaybı kabulü ve sıfır test-factor kalıntısı doğrulandı; [kanıt ve kalan hosted sınırlar](00-FtkSaaS-yeni-sohbet-devir.md#hesap-ayar-ve-takvim-kabul-paketi). Kullanıcı telefon/SMS doğrulamasını V1'den çıkardı; gerçek SMS/testOTP kurulumu ve telefon doğrulama kabulü artık S08 kapanış gereksinimi değildir. Doğrulanmamış iletişim kaydı ve geriye uyumlu kimlik projeksiyonları korunur. Native TOTP ile gerçek browser girişi/hesap-oturum okuması/aynı parola reddi/çıkış ayrı konulardır; [son kabul ve frontend temizleme talebi](00-FtkSaaS-yeni-sohbet-devir.md#s07s15-eklentisiz-hosted-kabulü--7-kasım-2026) devirdedir. Bu yöntem dilimi genel kapanışın yerine geçmez; S08 kapanış kanıtı yukarıdaki doğal süre kaydındadır.

<a id="s09"></a>
### S09 — Ortak günlük ders/hak akışı ve Starter regresyonu

**Kanıt kapsamı:** Aşağıdaki tamamlanmış dilim Starter bağlamında kaydedilmiş günlük zinciri korur. Pro ortak zincirinin bütün kabulü G02, Starter kısıtlarının bütün kabulü G01 sahibindedir; bu sınıflandırma yeni bir plan kabulü değildir.

**Ek talep — XREQ-021:** Dar katalog main/development teslim edildi. Bağlı öğrencinin katalog öncesi people_list zaman aşımı, ölçülmüş alias/yetki taraması kaynağına bağlıdır. İndeksli self keşfi/alias bileşeni ve 10k kişi regresyonu PR221 native/main/development ve hosted tekrarında doğrulandı; bu backend düzeltmesi kapalıdır. [Tüketim devri](../../../docs/requests.md#xreq-021), [kaynak/ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md).

- [x] **Tür:** D · **Plan:** Pro ortak temeli; Starter izinli alt küme regresyonu · **Özellik:** F02,F08,F09,F10,F11,F13,F14,F15,F16,F19
- **Bağımlılık:** S02,S03
- **Kabul:** Program→paket→manuel tahsilat→self rezervasyon→yoklama→düzeltme zinciri çalışır.
- **Sınır/olumsuz durum:** Tek oda/disiplin/eğitmen, borç/hak/kapasite korunur; Starter hakediş üretmez.
- **Doğrulama senaryosu:** Son yer/son hak yarışı; iptal-telafi ve tekrar kapanış; mevcut güçlü testleri yeniden yazmadan eksik akışı tamamla.
- **Kaynak alanı:** mevcut Starter, schedule, reservation, attendance, entitlement testleri

**Ek kabul — XREQ-020:** Normal satışın typed borç/hak/deficit-rezervasyon projeksiyonu, geniş source snapshot ve apply stale/belge kapıları migration113 ile kaynakta uygulandı. Üç ürün biçimi, geçmiş/gelecek tarih, ilk yetersiz deficit, belge ve yetki/plan/policy değişimi native senaryoları PR210 aday/main/development kabulünü geçti. Tüketim devri [ortak talepte](../../../docs/requests.md#xreq-020); önceki günlük zincir kabulü veya backend kaynak teslimi frontend S05 kabulü değildir.

**Bu paketin backend dilimi:** Mevcut Starter harness’ine sonlu program→bir kredili paket→borca gerçek manuel tahsilat/replay→iki öğrencinin son yer yarışı→aynı öğrencinin son hak yarışı→atanmış eğitmenin taslağı→CM kapanışı/replay→gerekçeli düzeltme/replay→öğrencinin iptali zinciri eklendi. Kişisel sıfır negatif limit açık fixture seçimidir; merkez varsayımı veya mevcut iki kredili testin değişikliği değildir. Mali geçmişin korunması, negatif bakiye ve Starter hakedişi oluşmaması denetlenir. Mevcut iptal/telafi ve atomiklik testleri korunur; PR150 aday/main/development kabulüyle backend günlük zincir teslimi kapalıdır; [kaynak/ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#s07s10-kabul-paketi). Frontend ekran veya genel Starter kabulü değildir.

<a id="s10"></a>
### S10 — Ayar ve eylem yetkisi tüketicileri

- [x] **Tür:** D · **Plan:** Tümü; ilk kabul Pro · **Özellik:** F02,F03,F04,F06
- **Bağımlılık:** A03
- **Kabul:** Kabul edilmiş 69 davranış grubu, varsayılan/miras, yetki ve gerçek davranışla eşlenir; bu gruplar typed katalogdaki alan sayısı değildir.
- **Sınır/olumsuz durum:** Unsupported alan etkin gösterilmez; availability okuması zaten var; kalıcı yeni ayar uydurulmaz.
- **Doğrulama senaryosu:** Owner/merkez/personel/self ve plan kapıları; değişiklik→yeniden okuma→etkilenen işlem; Pro bildirim alanları P14/P15 ile kapanır. Hatırlatma/quiet-hours hedefi P15, mevcut availability okuması kaynakta mevcuttur.
- **Kaynak alanı:** docs/settings.md; typed settings/management SQL; ilgili test

**Backend kapanışı:** Kalan kaynak işi kullanıcının istediği tek PR289'da teslim edildi. Kaynak/native CI/main/development, gerçek ayar tüketicileri, paylaşım onayı ve ders/event medyası ile worker/teklif kabulü tamamlandı. Değişen davranışın varsayılan/miras/yetki/sürüm/reset/restore sınırları [ayar sözleşmesinde](../../../docs/settings.md); kaynak/ortam ve bütün69 grubun geçen native/hosted kanıtı ile başka görevlere ait kalan sınırları [tek kapanış envanterinde](00-FtkSaaS-yeni-sohbet-devir.md#s10-backend-kapanisi) tutulur.

**Kapsam ayrımı:** Katalog alan sayısı69 normatif grubun yerine geçmez. Kaynakta olmayan seçenek/generic motor uygulanmış sayılmaz; erteli teknik UI, genel FD12 veri talebi/kopyası, S08 güvenliği ve O03–O10 işletim/imha/restore/yük kendi sahiplerinde kalır. Frontend tüketici talepleri [ortak kayıtta](../../../docs/requests.md) izlenir; ekran kabulü S10 backend kapanışını bekletmez. S10.1–S10.8 ara teslimlerinin sürüm/sayım/bekleme anlatımları burada tekrar edilmez; eşsiz kabul kanıtları devirde, önceki iş durumu Git geçmişindedir.

<a id="s11"></a>

### S11 — Rapor ve güvenli indirme

- [x] **Tür:** D/H · **Plan:** Tümü · **Özellik:** F28
- **Bağımlılık:** S05
- **Kabul:** Yetkili kullanıcı rapor üretir, işi takip eder, gerçek dosyayı indirir.
- **Sınır/olumsuz durum:** Kaynak toplamlarıyla mutabakat, scope ve expiry; boş worker başarı sayılmaz.
- **Doğrulama senaryosu:** Gerçek payload/filtre/tarih/No, yetki kaybı/eski URL; PR83 değişmeyen kanıtı tekrar üretme.
- **Kaynak alanı:** p06 rapor worker/projeksiyon; mevcut p06 acceptance

**Backend dilimi:** Mevcut gerçek Starter worker→rapor→authenticated CSV ve No/filtre/toplam kabulü korunur. Süresi dolan descriptor’ın aynı gerçek HTTP download yolunda da ret verdiği eklendi; içerik dönmez. PR83’ün değişmeyen lease/retention kanıtı yeniden üretilmedi. Backend diliminin aday/main/development teslimi tamamlandı; [kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#s11s13-dosya-ve-belge-kabulü). B04 canlı kabulünde yetkili Owner ve sınırlı CM gerçek dolu raporu cron worker ile üretti, işi takip edip authenticated CSV baytlarını indirdi; kaynak/toplam/merkez mutabakatı ve yetki geri alındıktan sonra dosya, job-status ve aynı anahtarla export replay reddi doğrulandı. Böylece S11 backend hosted kabulü kapalıdır; ekran/tarayıcı kabulü bu işin kapanışına dahil değildir. [Canlı kanıt](00-FtkSaaS-yeni-sohbet-devir.md#b03b04-gerçek-hesaplaşma-ve-rapor-kapanışı--6-kasım-2026).

<a id="s12"></a>
### S12 — Öğrenci/kredi/borç importu

- [x] **Tür:** D/H · **Plan:** Tümü · **Özellik:** F31,F07,F19
- **Bağımlılık:** S04
- **Kabul:** Önizleme ve onayla kişi, kalan hak ve borç doğru içe alınır.
- **Sınır/olumsuz durum:** Retry çift öğrenci/hak/borç üretmez; Abone No ve Starter kotası uygulanır; Pro/Business yeni sınır kabulü P01’de tamamlanır.
- **Doğrulama senaryosu:** Kısmi hata, yinelenen dosya, kota sınırı ve kaynak-sonuç mutabakatı; gerçek iş çıktısı.
- **Kaynak alanı:** p06 import kaynakları; mevcut acceptance

**Backend dilimi:** Mevcut Starter private CSV→preview→açık apply→worker→kısmi sonuç, hak/borç ve 100 öğrenci sınırı korunur. Aynı kaynak tekrarı kişi/satış/borçla birlikte Abone No’yu da korur; son boş slot numara alır, taşan satırın kişi/borç/sayaç etkisi geri alınır. Yeni import motoru veya politika limiti eklenmedi. Backend diliminin aday/main/development teslimi tamamlandı; [kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#s11s13-dosya-ve-belge-kabulü). Pro/Business limit kabulü P01 ile tamamlandı. Gerçek hosted signed upload→checksum→preview→açık apply→normal Cron→kısmi sonuç ve aynı dosya/namespace tekrar kabulü tamamlandı. GUID/Abone No, hak/borç/cash mutabakatı ve yabancı org job/row retleri doğrulandı; S12 backend kabulü kapalıdır. Frontend ekran kabulü ayrı kalır. [Hosted kanıt](00-FtkSaaS-yeni-sohbet-devir.md#s12-gerçek-dosya-cron-ve-tekrar-kabulü).

<a id="s13"></a>
### S13 — Sürümlü belge ve onay akışı

- [x] **Tür:** D/H · **Plan:** Tümü · **Özellik:** F30
- **Bağımlılık:** A03
- **Kabul:** Dosya yüklenir, sürümlenir, işlem bağlamında gerekli onay alınır ve yetkili indirilir.
- **Sınır/olumsuz durum:** Hash/bayt/sürüm ve tenant korunur; bağlamsız kişi özeti otomatik gereksinim değildir.
- **Doğrulama senaryosu:** Yanlış sürüm, yetkisiz/eski download ve required belge eksikliği; gerçek Storage bayt kabulü.
- **Kaynak alanı:** p05 document/private Storage; mevcut acceptance

**Backend dilimi:** Mevcut registry harness’inde ayrı sınırlı Starter belge kökü eklendi. Gerçek native Auth ve private Storage baytları, iki farklı hash/sürüm, self onay olmadan ret, onay sonrası aynı komutla rezervasyon, eski rezervasyon/byte/onay geçmişinin korunması ve link kaybında içerik/replay reddi doğrulanır. Ürün davranışı, Storage grantları veya private dosya transport’u değişmedi. Backend diliminin aday/main/development teslimi tamamlandı; [kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#s11s13-dosya-ve-belge-kabulü). Gerçek hosted signed upload/checksum/publish ve contextual private bayt okuması iki sürümde doğrulandı. Self kabul olmadan gerçek satış apply reddi, onay sonrası yeni preview ile satış, yenilenen sürümde tekrar gate, eski sürüm/içerik ve yabancı org/on-behalf/direct Storage retleri geçti; ilk satış/hak ve iki onay geçmişi korundu. S13 backend hosted kabulü kapalıdır; tarayıcı/ekran kabulü karşı alanda kalır. [Hosted kanıt](00-FtkSaaS-yeni-sohbet-devir.md#s13-gerçek-private-belge-ve-yenilenmiş-onay).

<a id="s14"></a>
### S14 — Public başvurunun backend kabulü

- [x] **Tür:** D/H · **Plan:** Tümü; Starter dar kapsam · **Özellik:** F25
- **Bağımlılık:** S06
- **Kabul:** Backend'in oluşturduğu gerçek ders yayınına anonim HTTP başvurusu tek merkeze düşer ve yetkili API ile incelenir. Kabulü backend kendi fixture/transport'u ile yürütür; uygulama ekranının hazır olması veya frontend onayı önkoşul değildir.
- **Sınır/olumsuz durum:** Başvuru hesap/satış/rezervasyon/pazarlama izni yaratmaz; Starter'ın ayrı temel aday takibi P05 kapsamındadır, genel reklam/CRM yetkisi açılmaz.
- **Doğrulama senaryosu:** Native domain zinciri ve ingress/provider sözleşmesi ayrı kanıtlanır; hosted kabulde backend'in kontrol ettiği yayın, güvenilir imzalı HTTP transport'u ve gerçek sağlayıcı token/action/hostname ile inbox→yetkili inceleme, replay ve rate sınanır. Tarayıcı widget'ı, uygulamanın `/p/[slug]` ekranı ve frontend deployment'ı bu backend kapısının önkoşulu değildir. Geçerli sağlayıcı proof'u teknik bir girdidir; ekran tamamlanmasını beklemek yerine backend işletiminde temin edilir. Mock/Edge-owned sentetik bağlam hosted sağlayıcı başarısı sayılmaz.
- **Kaynak alanı:** public ingress/review; provider config; runbook

**Sorumluluk sınırı:** Public ingress/HMAC, Edge sağlayıcı config'i, gerçek sağlayıcı proof'unun hazırlanması, yayın/başvuru fixture'ı, inbox/review ve cleanup backend'in işidir. Uygulama widget/site key tüketimi ve canonical frontend gateway kurulumu [XREQ-042](../../../docs/requests.md#xreq-042) tüketici devridir; frontend kuyruğu S14 kapanış bağımlılığı değildir. Backend'in kendi sağlayıcı/HTTP kanıtı eksikse bunu frontend bekleyişi diye kaydetme. Doğrudan kabul yolu [backend işletim rehberindedir](remote-backend-setup.md#s14-bagimsiz-backend-kabulu); kaynak, canlı kurulum ve gerçek kabul sonucu [tek kabul kaydında](00-FtkSaaS-yeni-sohbet-devir.md#s14-backend-kabul-siniri) ayrı tutulur.

**Backend kapanışı:** Kabul edilmiş main/development runtime'ında gerçek normal Chrome Turnstile proof'u, canonical hostname/action, doğrudan imzalı Edge HTTP→tek merkez inbox→yetkili sürümlü inceleme ve aynı niyet replay'i geçti. Test yayını/dersi/ilişkileri güvenli biçimde kapandı; oturumlar ve geçici Chrome izni temizlendi, S08 eski oturumu korundu. Eksik uygulama hostname'inin eski recovery hostuna düşmesi backend config'inde dar olarak düzeltildi; frontend beklenmedi. [Kaynak, gerçek sonuç ve temizlik](00-FtkSaaS-yeni-sohbet-devir.md#s14-backend-kabul-siniri) tek kanıt sahibidir. Yerel sentetik verified context ve unit provider doubles bu gerçek kabulün yerine geçirilmedi. Yeni tekrar çalıştırıcısının yerel inceleme/testi ile yeni PR CI/merge teslimi ayrı kaydedilir.

<a id="s15"></a>
### S15 — Gerçek takvim aboneliği

- [x] **Tür:** D/H · **Plan:** Tümü · **Özellik:** F08,F25
- **Bağımlılık:** S02
- **Kabul:** Gerçek GET/HEAD host üzerinden ICS ve yetkili seans route çalışır.
- **Sınır/olumsuz durum:** Rotate/revoke ve erişim kaybında eski credential kapanır.
- **Doğrulama senaryosu:** Abonelik URL→ICS→gerçek seans ekranı; sentetik template/login yönlendirmesi yeterli değil; ST-03 bağı.
- **Kaynak alanı:** transports/calendar-proxy.mjs; calendar kaynak/test; config

**Backend kapanışı:** Gerçek hosted anonim GET/HEAD→ICS→yerel Chromium'da native oturumla gerçek seans route'u; create/rotate/revoke replay, eski URL404, stale sürüm reddi ve canlı erişim kaybı404/restore200 geçti. Oluşturulan abonelikler iptal edildi; test link kalıntısı0. Yönetici fixture access-loss sınırı, exact main/deploy/hosted kanıtı ve tekrar aracının coverage ayrımı [tek durum kaydındadır](00-FtkSaaS-yeni-sohbet-devir.md#s15-gerçek-hosted-kapanışı--7-kasım-2026). Backend S15 kapalı; karşı alanın bütün ürün/ekran kabulü değildir.

<a id="s16"></a>
### S16 — SaaS aylık-yıllık bekleyen talep

- [x] **Tür:** K · **Plan:** Tümü · **Özellik:** F32
- **Bağımlılık:** A01
- **Kabul:** Tek bekleyen talep dönem sonunda yürür; iptal/değişiklik ve kabul edilmiş fiyat/tarih görünür.
- **Sınır/olumsuz durum:** Talep ödeme değildir; mevcut ödenmiş dönem değişmez; öğrenci paketine veya plan değişimine karışmaz.
- **Doğrulama senaryosu:** Aylık→yıllık/yıllık→aylık, dönem sınırı yarışı, iptal/yenileme ve ödenmemiş yeni dönem; tekrar worker tek sonuç.
- **Kaynak alanı:** p07 subscription SQL; contract.json; subscription acceptance

**Uygulanan kaynak:** Tek `subscription_period_change_request_v1` owner komutu, `subscription_get_v1.billing` dönem/fiyat/seçenek/talep okuması ve gerçek abonelik sürümlü dar management selector eklendi. Mevcut `saas_change_requests` ve fon tahsis yolu kullanılır; aynı plan içinde geçiş ödenmiş dönem sonunda yeterli doğrulanmış fonla uygulanır. Yetersiz fonda normal grace, erken ödeme, iptal/değiştirme ve yarış/replay korumaları sürer. Güncel API sırası [WF13](../../../docs/workflows.md#wf13), yerel gerçek kaynak/test sonucu [devir](00-FtkSaaS-yeni-sohbet-devir.md#s14s16-kaynak-paketi) sahibindedir. PR156 aday/main/development kabulü doğrulandı; S16 backend teslimi kapalıdır. Genel Starter ve S14/S15 gerçek hosted/tüketici kabulü bundan çıkarılmaz.

**XREQ-027 ek backend keşif açığı:** CM olmayan Owner için mevcut abonelik selector'ında dört kaynak ailesi, aktif öğrenci sayfalama/Abone No ve aynı subscription sürümü ile dar keşif aday kaynakta tamamlandı. Genel CM writer kapıları korunur. Native aday CI, main/deploy ve gerçek hosted kabul açık kalır; [kaynak/doğrulama](00-FtkSaaS-yeni-sohbet-devir.md#xreq-027-owner-kaynak-keşfi) tek durum sahibidir. Önceki dönem değişimi teslimi geri açılmaz; [ortak talep](../../../docs/requests.md#xreq-027).

<a id="s17"></a>
### S17 — Sürümlü içerik ve sunucu belgesine bağlı onay

- [x] **Tür:** K · **Plan:** Mevcut plan/kanal/yetki sınırları · **Bağımlılık:** S10, P14–P16; yeni özellik veya kanal açmaz.
- **Kabul:** Tek küçük katalog, yetkili tekrar çalıştırılabilir yayın komutu ve TR/EN platform başlangıçları; diğer üç dili seçmeden sentetik içerikle beş dil kapasitesi. Yeni dil/çeviri deploy istemez.
- **Güvenlik:** Kapalı tür/değişkenler, aynı sürümde farklı içerik reddi, DB değişmezliği ve tam org/merkez yetkisi; kanonik kaynak/etki ve paylaşım epoch kapıları katalogla aşılamaz.
- **Akış:** Kullanıcı/auto/organizasyon/platform dil sırası; aynı kaynak sürümü belge fallback'i; mevcut kuyruk/lease/opt-out/sessiz saat/retry ve terminal temizleme. Sunucuda tamamlanan değişmez belge ve UUID onay ilişkileri, aynı satın alma parametrelerine bağlı tüketim, yanlış belge/işlem ve doğru hash'li istemci metni saldırısının reddi.
- **Koruma:** Eski onaylar/renewed_acceptance=false/hold ve paylaşım doğrulamaları korunur; yeni onay metin kopyalamaz. Kayıp çeviri olumlu kararı kapatır, geri çekmeyi kapatmaz. Eksik onaylı hukuki kaynak üretilmez.
- **Backend teslimi:** Tek uygulama PR296 kullanıcı merge yetkisiyle main ve development kabulünü aldı; backend işi kapalıdır. Kaynak/native/kalite/CI/development kanıtının sahibi [devir](00-FtkSaaS-yeni-sohbet-devir.md#icerik-katalogu); frontend çağrı/gösterim talebi [XREQ-045](../../../docs/requests.md#xreq-045) sahibindedir, frontend kabulü backend'i bekletmez.

## Pro işlevleri

<a id="p01"></a>
### P01 — Ticari limitleri atomik uygula

- [x] **Tür:** K · **Plan:** Pro/Business ve Starter regresyon · **Özellik:** F01,F07,F32
- **Bağımlılık:** A01,S12
- **Kabul:** Pro 250, Business org 1250; oda/eğitmen açık sınırsız modeliyle tutarlı okunur/uygulanır.
- **Sınır/olumsuz durum:** Business 5 merkez, Starter 100/1/1/1 korunur; aktif kişi org bazında bir sayılır.
- **Doğrulama senaryosu:** 249→250→251 ve 1249→1250→1251 paralel aktivasyon, import/merge/yeniden aktivasyon; 5→6 merkez reddi.
- **Kaynak alanı:** plan-limit/runtime gate; contract.json; yeni migration/test

**Backend teslimi:** PR164 aday/main/development kabulüyle tamamlandı; [tam kaynak/ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#p01-ticari-limit-kaynak-paketi) sahibindedir. Açık sınırsız DTO'nun frontend tüketici bağımlılığı [XREQ-014](../../../docs/requests.md#xreq-014) kendi sahibinde açık kalır.

<a id="p02"></a>
### P02 — Çoklu kaynak ve operasyon personeli

- [x] **Tür:** D · **Plan:** Pro/Business · **Özellik:** F01,F02,F03,F05,F08,F13
- **Bağımlılık:** P01,S10
- **Kabul:** Çok oda/disiplin/eğitmen programı ve izinli resepsiyon işlemleri çalışır.
- **Sınır/olumsuz durum:** Fiziksel oda ve eğitmen çakışması; izinli personel yönetici/indirim yetkisini kazanmaz.
- **Doğrulama senaryosu:** Eşzamanlı iki farklı oda ve aynı eğitmen; izin değişikliği sonrası capability/komut reddi.
- **Kaynak alanı:** room/role/availability/schedule SQL; ilgili testler

**Backend teslimi:** Mevcut çok kaynak/izin yollarının native regresyonu ve [XREQ-015](../../../docs/requests.md#xreq-015) tam class/person/duty yönetim okuması aynı pakette PR167 ile main'e alındı. Varsayılan sınıf görevi okuması yeni yetki veya anlaşma önkoşulu açmaz; kaynak/test/ortam durumu [devir](00-FtkSaaS-yeni-sohbet-devir.md#p02-native-kaynak-paketi) sahibindedir. Aday/main/development kabulü doğrulandı; P02 backend teslimi tamamlandı.

<a id="p03"></a>
### P03 — İleri rezervasyon ve paket yaşam döngüsü

**Ek kaynak keşfi — XREQ-029:** Kaynak satışla doğrulanmış aktif gelecek ders/etkinlik kayıtları mevcut management selector üzerinden sayfalı keşfedilir; reader sonucu eksiksiz açık keep/cancel ve ayrı etkinlik iptali sonrası yeni native preview/apply için kullanılır. Writer davranışı ve önceki P03 kabulü değişmez. Yeni kaynak/native/ortam aşaması [devir](00-FtkSaaS-yeni-sohbet-devir.md#xreq-029-kaynak-satış-envanteri), kesin tüketim [WF05](../../../docs/workflows.md#wf05) sahibindedir.

- [x] **Tür:** D · **Plan:** Pro/Business · **Özellik:** F09,F12,F17
- **Bağımlılık:** P02,S09
- **Kabul:** Bekleme teklifi ve kabul/ret; özel ders alternatifi; dondurma/değişim/sonlandırma çalışır.
- **Sınır/olumsuz durum:** Teklif zamanı/son hak yarışı; geçmiş hak ve kesin kayıt koruması.
- **Doğrulama senaryosu:** Expiry ile kabul yarışı, teklif reddi, paket değişimi sonrası uygunluk; kaynak boşluğu bulunursa ayrı dar düzeltme.
- **Kaynak alanı:** p01 lesson/waitlist; paket lifecycle; mevcut test

**Backend teslimi:** PR168 ile Pro/Business bağlı paket/teklif, alternatif/onay, canlı hak ve korunan kesin kayıt senaryoları aday/main/development kabulünü geçti. [Kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#p03p04-paralel-kaynak-paketi) sahibindedir.

<a id="p04"></a>
### P04 — Eğitmen anlaşma ve hakediş kapanışı

- [x] **Tür:** D · **Plan:** Pro/Business · **Özellik:** F13,F20,F19
- **Bağımlılık:** P02,S09
- **Kabul:** Geçerli anlaşma→görevlendirme→gerçek ders→hakediş→ödeme tutarlı.
- **Sınır/olumsuz durum:** İleri yürürlük geçmiş hakedişi değiştirmez; FIN-01 trailing earning_ids dar kontrolü.
- **Doğrulama senaryosu:** Sürüm/anlaşma değişimi, kapanmış ders düzeltmesi ve yanlış merkez/earning id; mevcut kabul korunur.
- **Kaynak alanı:** instructor-earnings SQL/test; ödeme okuması

**Backend teslimi:** PR168 ile Pro/Business bağlı tahsilat/rezervasyon/gerçek başlangıç/hakediş/ödeme ve gerekçeli düzeltme senaryoları aday/main/development kabulünü geçti. Mevcut FIN-01 ve finans fixture'ları korundu; [kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#p03p04-paralel-kaynak-paketi) sahibindedir.

**XREQ-013 backend düzeltmesi:** [Ortak talep](../../../docs/requests.md#xreq-013) için native anlaşma çözümlemesinden üretilen typed preview önkoşul tanısı PR159'da uygulandı; [yerel kaynak/gerçek test kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#xreq-013-backend-incelemesi) sahibindedir. Backend aday/main/development teslimi doğrulandı; özgün hosted Business/consumer tekrarı açık. Mevcut anlaşma okuma/yayımlama → yeni preview → açık onaylı apply kullanılır; ek kural/ücret varsayımı, istisna veya blocker bypass yoktur. Starter anlaşmasız kalır. Frontend yönlendirme/ekranının sahibi kendi alanıdır; bu dar düzeltme P04 genel kapanışı değildir.

<a id="p05"></a>
### P05 — Telefon temelli ortak başvuru modeli

**Backend teslimi:** Starter temel aday/not/takip PR177; telefon temelli ortak alım/geçmiş ve P06 inceleme/eşleme PR182 ile aday/main/development kabulünü geçti. [Kaynak/ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#p05p06-ortak-alım-ve-xreq-016-kaynak-paketi) sahibindedir. Gerçek web formu ve sağlayıcı kabulü P07–P09'da kalır; frontend ekran kabulü ayrı tutulur.

**Karar uyumu ve ilk teslim:** [CRM kararı](../../../docs/decisions/P08-accepted-scope.md) ile [plan kapsamını](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md) mevcut kişi/CRM/API kaynaklarına eşleştir; ayrı karar sprinti veya paralel backlog açma. Var olan kodu koru. Mevcut aşama/plan/kimlik kuralları yeniden sorulmaz; yalnız karşılığı olmayan ürün davranışı kullanıcıya getirilir. Fiziksel tablo/indeks/webhook teknik seçimlerini backend çözer. Ayrı fırsat nesnesini ilk teslim için varsayma.

- [x] **F21 makine aktarımı:** Yeni dar Starter hedefini makine metadata’sı, ürün matrisinin F21 hücresi, gerekli runtime/plan kapıları ve üretilmiş görünümle birlikte uzlaştır. Belge kararı nedeniyle genel CRM bayrağını koşulsuz açma; kabul edilmiş hedef ile gerçek desteği ayrı kanıtla.
- [x] **Starter temel dilimi (F21):** Elle aday kaydı, not, takip tarihi ve bunların liste/ayrıntı üzerinden yeniden okunması; yetki/plan ve tarih/saat anlamları açık sözleşme. P11'in ileri deneme/segment kapsamı bu dilime taşınmaz.
- [x] **Frontend sözleşme devri:** Mevcut makine kaynağından üretilmiş DTO/tip; gerekli okuma/yazma ve seçim verileri; WF sırası; yetki/plan, doğrulama/hata, başarı sonrası yeniden okuma ve belirsiz sonuç/replay davranışı. Desteklenmeyen yüzey hazır gösterilmez; frontend adına kabul verilmez.
- [x] **Temel kabul:** Yetkisiz tenant/merkez/aktör ve plan erişimi, not/takip kalıcılığı, aynı komutun tekrarında tek kayıt, farklı gerçek başvuruda geçmiş koruma, belirsiz telefon eşleşmesi ve otomatik hesap/öğrenci/satış/izin oluşmaması. Runtime, aday ve hosted kanıt ayrı tutulur.

Değişen dilimin sözleşme, üretilmiş tip/envanter, WF/F01–F33 izi ve alan devri aynı PR'da güncellenir. İş sırası [kuyruktadır](production-queue.md); bu görev aktif paketi değiştirmez. Sağlayıcı resmi erişim/izin/alan eşlemesi ve gerçek teslim/retry kabulü P08/P09'a aittir; Starter dilimini engellemez.

- [x] **Tür:** K · **Plan:** Starter temel dilim; Pro/Business ortak alım · **Özellik:** F07,F21,F25
- **Bağımlılık:** S03,A01
- **Kabul:** Telefon, form/kaynak/kampanya ve ayrı onay kanıtı tek ortak modelde tutulur.
- **Sınır/olumsuz durum:** İkinci paralel kişi/başvuru deposu yok; telefon doğrulanmış Auth iletişimi sayılmaz.
- **Doğrulama senaryosu:** Web iletişim/kayıt alanları kayıpsız eşlenir; aynı teslim dedupe, farklı gerçek başvurular ayrı kalır.
- **Kaynak alanı:** public_application/CRM SQL; contract.json; yeni migration/test

<a id="p06"></a>
### P06 — Başvuru inceleme ve kişi eşleme

- [x] **Tür:** K · **Plan:** Pro/Business · **Özellik:** F07,F21
- **Bağımlılık:** P05
- **Kabul:** Yetkili telefon eşleşme önerisini görüp mevcut kişiye bağlar veya yeni kişi oluşturur.
- **Sınır/olumsuz durum:** Otomatik merge yok; yeni öğrencilik yalnız açık dönüşümle, No ve kota denetimiyle oluşur.
- **Doğrulama senaryosu:** Ortak telefonlu iki kişi, kaynak geçmişi, tekrar inceleme ve sürüm çakışması.
- **Kaynak alanı:** CRM inbox/review/convert SQL; ilgili test

**P06 backend teslimi:** PR182 ile ortak telefon önerisi/açık eşleme, sürüm/replay/canlı yetki ve routing geçmişi teslim edildi; [kanıt](00-FtkSaaS-yeni-sohbet-devir.md#p05p06-ortak-alım-ve-xreq-016-kaynak-paketi). Gerçek site tüketicisi P07'de kalır.

<a id="p07"></a>
### P07 — Web formlarını ortak alıma bağla

- **Durum:** Dış site contact/kayit bağlantısı V1 kapsamı dışında; kaynak teslimi korunur. **Tür:** K/H · **Plan:** Pro/Business · **Özellik:** F21,F25
- **Bağımlılık:** P05,P06
- **Kabul sınırı:** [XREQ-018'deki 7 Kasım kullanıcı kararı](../../../docs/requests.md#xreq-018) dış site adaptörlerinin canlı handler/config/widget ve gerçek form kabulünü bu sürümden çıkardı. Aşağıdaki kaynak teslimi başarılı entegrasyon anlamına gelmez; kalan dış site kabulü G02 engeli değildir. Uygulamanın kendi public backend kabulü [S14](#s14) sahibindedir; dış site bağlantısından ayrıdır.
- **Sınır/olumsuz durum:** Mevcut site koruması korunur; istemci org/source beyanı yetki değildir; başka repo kendiliğinden değiştirilmez.
- **Doğrulama senaryosu:** Gerçek geçerli sağlayıcı token/action/hostname ve güvenilir form bağlamıyla HTTP→backend→inbox; partnerName/mode ve ayrı onayların korunması. Frontend form ekranının hazır olması backend kapısına eklenmez.
- **Kaynak alanı:** backend ingress/adapter config; docs/requests backend devri

**Alt adımlar:**

- [x] P07.1 — Backend adaptör kaynağı: mevcut contact/kayit alanlarını tek yayımlanmış CRM DTO'suna eşle; ayrı onay sürümleri, sabit gönderim anahtarı/zamanı, partner/mode ve istemci atfı korunsun. Bu işaret yerel kaynak dilimidir; aday teslimi [devirde](00-FtkSaaS-yeni-sohbet-devir.md#p07-web-formu-adaptörü).

**P07.2 — Siteye bağlama devri (frontend/site sahibi):** V1'den çıkarılan devir [XREQ-018](../../../docs/requests.md#xreq-018) sahibinde korunur; yeniden uygulama talimatı değildir. Başka repo/frontend bu dilimde değiştirilmez.

**P07.3 — Dış site backend kabulü:** İki dış formun gerçek HTTP→Turnstile→CRM inbox kabulü yapılmadı; V1 kapsamı dışındadır. Kaynak testleri gerçek token/action/hostname veya entegrasyon kabulüne çevrilmez. Yeniden kapsam kararı olmadan bu iş aktif sıraya alınmaz. Ortak ingress'in uygulama içi public başvuru kabulü S14'te ayrıca yürür.


<a id="p08"></a>
### P08 — Meta yerel reklam formu alımı

- [ ] **Durum:** Bu sürüm dışı; kabul edilmedi · **Tür:** K/H · **Plan:** Pro/Business · **Özellik:** F21,F25
- **Bağımlılık:** P05,P06
- **Kabul:** Instagram/Facebook yerel form başvurusu ortak inboxa alınır.
- **Sınır/olumsuz durum:** Sosyal login değildir; provider/form org eşlemesi güvenilir, tokenlar gizli.
- **Doğrulama senaryosu:** Resmi erişim/yöntem uygulama anında doğrulanır; imza/izin, replay/retry ve alan eşleme; gerçek provider kanıtı.
- **Kaynak alanı:** sağlayıcı adapter/credential eşleme; ilgili test

**Teslim sınırı:** [XREQ-018’deki7Kasım kullanıcı kararı](../../../docs/requests.md#xreq-018), gerçek Meta/Google form bağlantılarını bu sürümün Pro teslim koşulundan çıkardı. Aşağıdaki açık sağlayıcı adımları tamamlandı veya başarılı entegrasyon sayılmaz; G02’yi bekletmez. Mevcut kaynak/test/kanıt korunur; uygulamanın kendi public başvurusu S14 ve manuel/ortak CRM akışı ayrı yürür.

**Ortak veri hedefi:** Son kullanıcı talimatıyla Meta (öncelikle Instagram reklamları) ve Google Ads başvuruları mevcut `core.public_applications` tablosunda birleşir. Sağlayıcı başına başvuru/kişi tablosu kurulmaz; kaynak/form/dış başvuru kimliği ve provider atfı aynı başvurunun kanıtıdır. İmza/anahtar doğrulaması sağlayıcıya özel, kalıcı alım/inbox/eşleme/dönüşüm ortaktır. Mevcut web_form-only eşlemesinin provider desteğine genişletilmesi P08.2b/P09.2b kaynak işidir; bu ilk doğrulama katmanı henüz provider kayıtlarını yazmaz.

**Uygulama dilimleri (P08–P11 ortak PR):**

- [ ] P08.1 — Resmi güncel Meta yöntemi, uygulama/hesap/sayfa/form yetkileri ve örnek alan sözleşmesini doğrula. Token paylaşmadan erişim eksiklerini ayır; gerçek erişim yoksa canlı kabul kapalı kalsın. Kaynak alanı: sağlayıcı transport/config; doğrulama: resmi kaynak ve yetki/form readback'i.
- [ ] P08.2 — Doğrulanmış sağlayıcı bildirimi→güvenilir form/tenant eşlemesi→mevcut ortak başvuru zincirini uygula. Sağlayıcı başvuru kimliğinde tekillik, yeniden teslim, geç hata rollback'i, kaynak/onay kanıtı ve telefon önerisi korunsun; ikinci başvuru deposu kurulmasın. Küçük imza/eşleme testleri ve izole native alım suite'i kullan; invalid sender, yanlış form/tenant ve yarış negatif olsun.
- [ ] P08.2a — Instagram önceliğiyle Meta Page leadgen doğrulama kaynağının aday/main kabulü: exact challenge/token, ham gövde SHA256 imzası, tam dış kimlik ve batch/zaman ayrımı. Bu dilim endpoint/kalıcı alım değildir; [kaynak/kanıt](00-FtkSaaS-yeni-sohbet-devir.md#p08p09-sağlayıcı-doğrulama-kaynak-dilimi) sahibindedir.
- [ ] P08.2b.1 — Meta Graph sunucu okuma katmanının kaynak/native kabulü: sabit Graph hostu, açık sürüm/credential ve Page/form sınırı, lead/form/ad tutarlılığı, ayrı field_data/custom_disclaimer_responses kanıtı. HTTP/payload sınırları küçük unit suite ile doğrulanır; gerçek Page token/form erişimi ayrıca gerekir. Bu katman ortak inbox yazımı veya onay normalizasyonu değildir.
- [ ] P08.2b.2 — Ortak native kalıcı alımın kaynak/aday kabulü: güvenilir provider/form tek eşlemesi, gerçek receiver LOGIN/form scope’u, kilit altında canlı yetki/plan, aynı tabloya dış lead tekilliği ve kapalı kaynak/onay görünümü. Meta/Google aynı sınırı kullanır; iki küçük native kökte yarış/inbox ve iptal/plan/rollback doğrulanır. Kaynak hazırlanması gerçek CI/hosted/provider kabulü değildir.
- [ ] P08.2b — Güvenilir Page/form eşlemesiyle yetkili Graph lead verisini ve custom_disclaimer_responses yanıtlarını al; ardından aynı ortak başvuru modeline kalıcı dış kimlik tekilliğiyle yaz. Instagram platformunu Page nesnesinden tahmin etme; gerçek form/reklam kanıtıyla koru. Güvenilir token/yetki, native/gerçek sağlayıcı kabulü açık kalır.
- [ ] P08.2c — HTTP/mapping adapter aday kabulü: imza → gerçek native form admission → Graph → açık alan/checkbox eşlemesi → receipt → ACK; küçük unit ve ayrı native HTTP kökü. Bu kaynak handler’ı hosted mount değildir.
- [ ] P08.2d — Kalıcı minimal Meta bildirim batch’i → ACK ve tekil lease worker kaynak/native kabulü; commit prefix’ini yeniden okuyarak sonraki kayıtları host timeout’unda aç bırakma. Kaynak kuyruğu provider başvuru deposu değildir; tenant/form/merkez snapshot ve kalıcı nonce tekilliği korunur. Canlı mount için host/DB süre bütçesi, düzenli worker zamanlaması, biriken/yeniden denenemeyen kayıt gözlemi ve gerçek URL/credential/form/onay/tekrar kabulü ayrıca gerekir.
- [ ] P08.2e — Son kullanıcı kapsamıyla endpoint/süre sınırı/worker zamanlaması/izleme kaynak paketini tek push ile merge adayına getir. Backend Node host, gerçek HTTP/native LOGIN kabulü ve korumalı aggregate status aynı PR’dedir. Gerçek hosted yerleşim/TLS URL readback’i dağıtımda ayrıca doğrulanır; kaynak host implementasyonu yayında demek değildir.
- [ ] **Ertelenen sağlayıcı kabulü:** Kullanıcı kararıyla gerçek Meta/Google hesap/token/izin/form/alan-onay kurulumu ve gerçek teslim/tekrar testleri bu merge paketini bekletmez; tamamlandı işaretlenmez. Kuyruk metadata retention/temizleme ve gerçek yük/izleme alarmı eşikleri de kanıtsız kapatılmaz.
- [ ] P08.3 — Yetkili gerçek Meta formundan tek kayıt ve retry kabulünü doğrula; yetkili inbox yeniden okumasıyla bağla. Sentetik payload başarıları gerçek sağlayıcı erişimi/teslimi yerine geçmez. Hesap erişimi veya entegrasyon kurulumu gerektiğinde somut eksik üzerinden ilerle.

<a id="p09"></a>
### P09 — Google yerel reklam formu alımı

- [ ] **Durum:** Bu sürüm dışı; kabul edilmedi · **Tür:** K/H · **Plan:** Pro/Business · **Özellik:** F21,F25
- **Bağımlılık:** P05,P06
- **Kabul:** Google yerel reklam formu ortak kaynağa alınır.
- **Sınır/olumsuz durum:** Web forma yönlendirme ile native form ayrıdır; Meta kabulü Google kanıtı değildir.
- **Doğrulama senaryosu:** Güncel resmi erişim/yöntem incelemesi, gönderici doğrulama, dedupe/geri doldurma ve gerçek sağlayıcı kabulü.
- **Kaynak alanı:** Google adapter/config; ilgili test

**Teslim sınırı:** [XREQ-018’deki7Kasım kullanıcı kararı](../../../docs/requests.md#xreq-018), gerçek Meta/Google form bağlantılarını bu sürümün Pro teslim koşulundan çıkardı. Aşağıdaki açık sağlayıcı adımları tamamlandı veya başarılı entegrasyon sayılmaz; G02’yi bekletmez. Mevcut kaynak/test/kanıt korunur; uygulamanın kendi public başvurusu S14 ve manuel/ortak CRM akışı ayrı yürür.

**Uygulama dilimleri:**

- [ ] P09.1 — Güncel Google yerel lead formunun resmi teslim/yetkilendirme ve alan/kimlik sözleşmesini doğrula. Reklamdan web forma yönlendirmeyi bu yolla karıştırma; Meta token/yetki/alanlarını Google'a taşıma. Kaynak alanı: ayrı Google transport/config; doğrulama: resmi kaynak ve gerçek form erişimi.
- [ ] P09.2 — Doğrulanmış gönderici ve güvenilir form eşlemesiyle ortak alıma bağla; aynı dış kimlik retry tek kayıt, farklı gerçek başvurular ayrı geçmiş olsun. Sağlayıcı yeniden teslim/geri doldurma yolu varsa aynı tekillik kuralını uygula. Küçük doğrulama/alan testi ve izole native ortak alım kabulü; geçersiz kimlik, yanlış eşleme ve kısmi hata negatif olsun.
- [ ] P09.2a — Google anahtar/form doğrulama ve normalizasyon kaynağının aday/main kabulü: int64 hassasiyeti, column_id eşlemesi, test/zaman/atfın korunması. [Kaynak/kanıt](00-FtkSaaS-yeni-sohbet-devir.md#p08p09-sağlayıcı-doğrulama-kaynak-dilimi); endpoint veya inbox yazımı değildir.
- [ ] P09.2b.1 — P08.2b.2 ortak native alımını Google kaynak kimliği/test/zaman/atıf verisiyle doğrula; ayrı başvuru deposu kurulmaz. HTTP receiver/custom soru-onay eşlemesi ve gerçek Google teslimi ayrıca açık kalır.
- [ ] P09.2b — Güvenilir provider/form→tenant eşlemesi, kalıcı lead_id tekilliği, custom soru/onay alanları, test kayıtları ve HTTP retry/ack ile ortak alımı tamamla. Provider kaynağını web_form gibi gösterme; web CAPTCHA'yı sentetik proof/bot_verified ile aşma.
- [ ] P09.2c — Google HTTP200{} yalnız kalıcı receipt sonrası; kimlik/payload4xx ile geçici işlem5xx ayrımı, yalnız açık column_id alan/onay eşlemesi ve ortak native inbox readback kabulü. Gerçek form metni/sürümü/soru kimliği ve hosted URL doğrulanmadan live kapanış yoktur.
- [ ] P09.3 — Yetkili gerçek Google formu→inbox ve tekrar teslimini doğrula; Meta başarısını Google kabulü sayma. Gerçek erişim eksikse mevcut bağımsız kaynak/test dilimlerini durdurma, bu kabulü açık bırak.

<a id="p10"></a>
### P10 — Eski başvuru kontrollü aktarımı

- [x] **Tür:** K/H · **Plan:** Pro/Business · **Özellik:** F21,F31
- **Bağımlılık:** P05,P06
- **Kabul:** Alan/mükerrer/onay önizlemesinden seçilen kayıtlar yetkili onayıyla taşınır.
- **Sınır/olumsuz durum:** Kaynak silinmez; kanıtsız pazarlama izni üretilemez; gerçek veri fixture olmaz.
- **Doğrulama senaryosu:** Pro için gerçek hosted ortamda açık sentetik dosya→önizleme→seçim→atomik aktarım→kaynak satırlarıyla mutabakat; başarısız seçili setin sıfır kısmi kaydı ve tekrarın çoğalmaması. İşletmeye özel gerçek aktarım ayrı somut önizleme/seçim onayıyla operasyondur, Pro kapısı değildir.
- **Kaynak alanı:** import preview/CRM mapping; aktarım runbook/test

**Uygulama dilimleri:**

**Kaynak dilimi:** Mevcut CSV/Storage/import job/preview/apply/worker yeniden kullanılır; `mapping.kind=crm_applications` açık ayrımdır, kind yoksa öğrenci davranışı değişmez. CRM satırı yalnız ortak `public_applications` üretir; seçili set tek transaction, kalıcı source tür/kimliği ve canlı import+CRM scope’u korunur. P10.1/P10.2 kaynak/native aday, merge/main ve development teslimi doğrulandı; P10.3 sentetik hosted zincir kabulü tamamlandı; işletmeye özel gerçek aktarım Pro tesliminden bağımsız operasyondur. Teknik sınırlar ve API sırası WF10 sahibindedir.

- [x] P10.1 — Mevcut import preview/apply altyapısını ve eski başvuru alanlarını incele; yalnız eksik CRM eşlemesini ekle. Önizleme kaynak kimliği, alan hatası, olası mükerrerlik, kaynak/onay kanıtı ve seçilebilir satırları göstermeli. Eksik onay sürümü/zamanı uydurulmasın; gerçek kişisel veri test fixture'ı yapılmasın. Kaynak alanı: mevcut import/CRM kaynakları ve ayrı küçük parser/preview testi.
- [x] P10.2 — Onaylanmış sabit önizleme/kaynak üzerinden yalnız seçilen kayıtları uygula; scope/plan/rol değişimini yeniden denetle. Aynı aktarım replay tek kayıt; değiştirilmiş snapshot/seçim ve geç hata reddi atomik olsun. İzole native preview→apply→readback, yarış/rollback ve sayım mutabakatı kullan.
- [x] P10.3 — [Kabul edilmiş aktarım kararlarıyla](../../../docs/decisions/P08-accepted-scope.md#geçmiş-kayıtların-aktarımı) gerçek hosted sentetik dosya→önizleme→seçim→aktarım→mutabakat zincirini tamamla. Atomik hata sonrası kısmi kayıt kalmadığını, tekrarın yeni başvuru üretmediğini ve kaynak dosyanın korunduğunu doğrula. Karar belgesi, kaynak/test, CI/development ve hosted kabul ayrı kaydedilir; frontend ekranı/onayı beklenmez. İşletmeye özel gerçek eski veri aktarımı ayrıca yetkilendirilen operasyon olarak kalır; Pro teslimini bekletmez.

**Kapanış:** Karar, kaynak/native CI/main/development ve gerçek hosted sentetik aktarım/mutabakat kabulü [tek durum kaydında](00-FtkSaaS-yeni-sohbet-devir.md#p10-sentetik-hosted-kabul) doğrulandı. İşletmeye özel gerçek veri aktarımı bu kapanışın veya Pro tesliminin önkoşulu değildir.

<a id="p11"></a>
### P11 — Deneme, takip ve segment tam akışı

- [x] **Tür:** D/K · **Plan:** Pro/Business · **Özellik:** F22,F23,F24
- **Bağımlılık:** P06
- **Kabul:** Lead→deneme→takip→öğrenci dönüşümü; yenileme/hareketsizlik listesi ve segment yönetimi tamamdır.
- **Sınır/olumsuz durum:** Segment liste/detail kaynakta var; baştan icat edilmez; otomatik pazarlama gönderimi kapalı.
- **Doğrulama senaryosu:** Tenant config süre/tekrar, kontrollü indirim, segment sonucu ve tekrar çalışmada çift görev olmaması.
- **Kaynak alanı:** p04 CRM/p05 segment-automation; mevcut acceptance

**Uygulama dilimleri:**

**Kaynak incelemesi ve uygulama:** Mevcut P04 free/paid trial ve dönüşüm kaynakları korunur. Pro F24 worker plan uyumu migration110 ile düzeltilir; beş küçük bağımsız native kök; yetki/faaliyet, dönüşüm/kota/Abone No/rollback, yenileme/hareketsizlik projeksiyonu, canlı segment ve worker yetki/tekilliğini ayrı fixture ile sınar. P11.2/P11.3 aday/main kaynak kabulü ve PR204 sonrası gerçek development teslimi doğrulandı; backend P11 kapsamı tamamlandı. Kaynak/ortam kanıtı devir sahibindedir. Frontend ekran kabulü, gerçek Meta/Google ve P10.3 aktarımı bu kapanışa dahil değildir.

- [x] P11.1 — Mevcut lead/trial/activity/convert ve segment liste/detail/config/worker kodunu senaryo bazında eşle; kaynakta çalışan yolu yeniden yazma. Yalnız doğrulanmış sözleşme/runtime/kabul boşluklarını düzelt. Kaynak alanı: p04 CRM, p05 segment/automation ve mevcut kabul testleri; F22/F23/F24 izi aynı dilimde güncellensin.
- [x] P11.2 — Lead→deneme→sonuç/takip→açık öğrenci dönüşümü için tenant konfigürasyonu, süre/tekrar ve izinli indirim sınırlarını native testle doğrula. Başvuru tek başına öğrencilik/No/satış/rezervasyon açmasın; dönüşüm mevcut No/kota/kimlik kapılarını kullansın. Stale sürüm, canlı rol/plan kaybı, aynı komut replay ve geç hata negatif olsun.
- [x] P11.3 — Yenileme/hareketsizlik ve segment kapsamı ile tekrarlı çalışmada çift görev oluşmamasını doğrula. Var olan worker sınırını kullan; kampanya/pazarlama e-postası açma. P14–P16 bildirim teslimi/otomasyon genişletmesini bu kaynak kapanışına taşımadan bağımlılıklarını koru.

<a id="p12"></a>
### P12 — Etkinlik kapasitesi modeli

- [x] **Tür:** K · **Plan:** Pro/Business · **Özellik:** F29
- **Bağımlılık:** P02
- **Kabul:** Odaya bağlı etkinlik sonlu ve oda tavanı içinde; odasızda sonlu/sınırsız seçim.
- **Sınır/olumsuz durum:** 0/büyük sayı sentinel yok; sınırsıza oda bağlama ve kapasite düşürmede mevcut kesin kayıt korunur.
- **Doğrulama senaryosu:** Son yer yarışı; oda tavanı; uyumsuz oda bağlama açık ret/çözüm; mevcut iptal/iade regresyonu.
- **Kaynak alanı:** event/capacity SQL; contract.json; migration; event test

**Backend teslimi:** PR172 aday/main/development kabulüyle tamamlandı. Uygulama, kaynak/ortam kanıtı ve frontend kabul sınırı [P12/P13 devrindedir](00-FtkSaaS-yeni-sohbet-devir.md#p12p13-etkinlik-kaynak-paketi).

<a id="p13"></a>
### P13 — Kredi tüketmeyen paketli Pratik

- [x] **Tür:** K · **Plan:** Pro/Business · **Özellik:** F15,F16,F17,F29,F14
- **Bağımlılık:** P12,P03
- **Kabul:** Geçerli/pozitif kullanılabilir hakla kayıt; yalnız etkinlik yeri ayrılır, ders bakiyesi değişmez.
- **Sınır/olumsuz durum:** Sonradan uygunsuz kayıt silinmez; katılım tekrar kontrol, uygunsuz fiilî katılım gerçeği kaydedilir.
- **Doğrulama senaryosu:** Son ders tüketimiyle kayıt/katılım yarışı, dondurma/iade/yeni paket, borç; öncesi-sonrası kredi ledger eşitliği.
- **Kaynak alanı:** event eligibility/register/attendance SQL; contract.json; ilgili test

**Backend teslimi:** PR172 aday/main/development kabulüyle tamamlandı. Uygulama, kaynak/ortam kanıtı ve frontend kabul sınırı [P12/P13 devrindedir](00-FtkSaaS-yeni-sohbet-devir.md#p12p13-etkinlik-kaynak-paketi).

<a id="p14"></a>
### P14 — İşlemsel e-posta teslimi

- [x] **Tür:** K/H · **Plan:** Pro/Business · **Özellik:** F26,F24
- **Bağımlılık:** S07,P01
- **Kabul:** İşlemsel e-posta oluşturma, teslim sonucu ve hata gözlenir; in_app korunur.
- **Sınır/olumsuz durum:** Starter dış kanal kapalı; Native Auth ayrı; pazarlama/özet/SMS/push kapalı.
- **Doğrulama senaryosu:** Timeout/unknown, retry/bounce ve iptal edilen olay; provider dedupe sınırları açık; gerçek teslim ayrıca yetkili kanıt.
- **Kaynak alanı:** p05 notification/worker/adaptör; contract.json; teslim testleri

**Uygulama dilimleri:**

- [x] P14.1 — Mevcut Resend davet sağlayıcı çağrısını ortak tek-deneme transport'una taşı; accepted/rejected/retryable/unknown, aynı payload/idempotency ve sır sızdırmayan sonuçları doğrula. PR205 aday/main/development kabulüyle mevcut davet entegrasyonu ve ortak transport teslim edildi; genel email kuyruğu P14.2 sahibindedir.
- [x] P14.2 — Kalıcı genel email claim/authorize/finish, canlı plan/tercih/alıcı/kaynak, frozen payload/lease/retry ve terminal payload temizliği PR210 aday/main/development kabulüyle teslim edildi; gerçek alıcı kabulü P14.4'tedir.
- [x] P14.3 — İmzalı provider olayları, tekillik/sırasızlık, genel email ve davet teslim projeksiyonu ile bounded orphan temizliği PR210 kaynak/native/main/development kabulünü geçti. Canlı webhook kurulumu/gerçek teslim P14.4'tedir.
- [x] P14.4 — PR216 main/development sonrası gerçek Pro hesabında native Auth→tercih→rol işlemi→transactional_email kuyruğu→Resend→imzalı webhook→notifications_list teslim/hata görünürlüğü doğrulandı. Gerçek teslim, kalıcı sağlayıcı reddi, tekrar olay tekilliği, opt-out ve in_app korunması geçti; [kaynak/ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#p14-kaynak-ve-canlı-kabul-kapanışı). P15/P16 ayrı sıradadır.

<a id="p15"></a>
### P15 — Hatırlatma planlama ve sessiz saat

- [x] **Tür:** K · **Plan:** Pro/Business · **Özellik:** F27,F03,F24
- **Bağımlılık:** P14,S10
- **Kabul:** Ders/paket ayarları ve Business miras; merkez olay zamanı, kullanıcının sessiz saatine uygun gönderim.
- **Sınır/olumsuz durum:** Geçersiz hatırlatma atlanır; işlemsel/in_app/Auth ertelenmez; digest kullanılabilir değildir. Önceden kabul edilmiş seçenek/defaultlar FD04’ten alınır; bu plan yeni default seçmez.
- **Doğrulama senaryosu:** Geceyi aşan aralık, yaz/kış saati, ders değişimi/iptali, preference değişimi ve kuyruk gecikmesi; son anda tekrar uygunluk.
- **Kaynak alanı:** reminder-scheduling/workers/email SQL, settings catalog v11, contract.json ve reminder-scheduling/transactional-email acceptance.
- **Teslim durumu:** Kaynak/native/main/development ve gerçek Pro/Business kabulü tamamlandı. Business izin kapısı, merkez override, parent-version stale reset ve canlı miras; Pro sessiz saat/provider teslimi ile özgün ayar geri yüklemesi [devirde](00-FtkSaaS-yeni-sohbet-devir.md#p15-business-canlı-kabul-kapanışı--6-kasım-2026) kanıtlıdır. Frontend ekran kabulü kendi sahibindedir.

<a id="p16"></a>
### P16 — Otomasyon sonuç ve hata akışı

- [x] **Tür:** D/K · **Plan:** Pro/Business · **Özellik:** F23,F24,F26,F27
- **Bağımlılık:** P11,P15; backend kabulü tamamlandı.
- **Kabul:** Desteklenen trigger/action görev veya hizmet hatırlatması üretir; sonuç/hata ve disable/retry görünür.
- **Sınır/olumsuz durum:** Kampanya/indirim/geri kazanım maili açılmaz; tekrar iş aynı domain sonucu üretir.
- **Doğrulama senaryosu:** Segment değişimi, yetki/plan kaybı, worker kesintisi ve işlem öncesi koşul denetimi.
- **Kaynak alanı:** automation-results SQL, P05 worker/management ve automation-results acceptance.
- **Teslim durumu:** PR219 native/main/development teslimi tamamlandı. Son20 iş/güvenli hata/domain sonuç referansı, disable ve canlı denetimli sürümlü retry teslim edildi. Gerçek cron→API sonucu, tek takip, tamamlanmış işe retry reddi, sürüm çatışması ve disable sonrası yeni kaynakta çalışmama geçti. Native güvenli hata/lease/retry kanıtı korunur; gerçek kaynak/ortam sonuçları [devir kontrol noktasında](00-FtkSaaS-yeni-sohbet-devir.md#pr221-teslim-ve-6-kasım-canlı-kontrol-noktası) izlenir.

## Business işlevleri

<a id="b01"></a>
### B01 — Business merkez ve birleşik kişi yetkisi

- [x] **Tür:** D/K · **Plan:** Business · **Özellik:** F01,F03,F04,F05,F07
- **Bağımlılık:** P01,P02,S05
- **Kabul:** Beş merkeze kadar günlük yönetim; aynı öğrenci No ve org kotasında tek sayılır.
- **Sınır/olumsuz durum:** Merkez yöneticisi başka merkez kişisel/finans verisini göremez; org yetkisi ayrı.
- **Doğrulama senaryosu:** A/B merkez rollerini aynı kişiyle değiştir; birleşik okuma ve komut reddi; kapanan merkez eski kayıt koruması.
- **Kaynak alanı:** center lifecycle/role/person SQL; mevcut scope testleri

- **Teslim durumu:** Native standart kapasite/planla kapanan kapsam-geçmiş testleri ile gerçek iki merkez kota/Abone No ve sınırlı aktör okuma/yazma/yetki kaybı kabulü geçti; [kanıt](00-FtkSaaS-yeni-sohbet-devir.md#b01-gerçek-iki-merkez-ve-canlı-yetki). Hosted fiziksel merkez kapatma iddiası yoktur.

<a id="b02"></a>
### B02 — Başvuru yönlendirme ve ortak gelen kutusu

- [x] **Tür:** K · **Plan:** Business · **Özellik:** F21,F25
- **Bağımlılık:** P06,B01
- **Kabul:** Merkezli form ilgili merkeze, genel form org inboxa; yetkili atar/aktarır.
- **Sınır/olumsuz durum:** Aktarım kopya üretmez; merkez personeli atanmamışı/başka merkezdekini göremez.
- **Doğrulama senaryosu:** İki yöneticinin eşzamanlı ataması, geçmiş/onay korunumu, aktarım sonrası önceki scope erişimi.
- **Kaynak alanı:** CRM assignment/inbox SQL; contract.json; ilgili test

- **Teslim durumu:** Gerçek Auth native yarış/yönlendirme/aktarım ve önceki merkez görünürlük kaybı son aday/main/development ile doğrulandı; [kaynak/ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#b02-kaynak-kapanışı-ve-kapsam-kararı). Gerçek form sağlayıcısı ve bot uçtan uca kabulü P07'de açık kalır.

<a id="b03"></a>
### B03 — Merkezler arası kullanım ve hesaplaşma

- [x] **Tür:** D · **Plan:** Business · **Özellik:** F18,F19,F20
- **Bağımlılık:** B01,P04,P13
- **Kabul:** A talep→B onay/ret→kullanım→satış bedeli payı→mutabakat zinciri tamamdır.
- **Sınır/olumsuz durum:** Kaynak kabulü mevcut; finans yeniden tasarlanmaz, merkezler arası işlem tek yanlı kaçırılamaz.
- **Doğrulama senaryosu:** Onay/ret/iptal/düzeltme ve retry; iki tarafın yetkili tutarlarının aynı ledger ile mutabakatı.
- **Kaynak alanı:** cross-center-settlement kaynak/test; mevcut ledger

- **Teslim durumu:** Uygulanabilir native kaynak/main/development ve gerçek iki merkez kabulü tamamlandı; [tutar/rol/replay/rapor/CSV kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#b03b04-gerçek-hesaplaşma-ve-rapor-kapanışı--6-kasım-2026). Frontend ekranı ve gerçek sağlayıcı formu bu işin kapanışı değildir.

<a id="b04"></a>
### B04 — Birleşik rapor ve CRM kapsamı

- [x] **Tür:** D/K · **Plan:** Business · **Özellik:** F21,F23,F24,F28
- **Bağımlılık:** B02,B03,S11,P16
- **Kabul:** Org yöneticisi birleşik, merkez yöneticisi yetkili merkez raporunu görür.
- **Sınır/olumsuz durum:** Öğrenci toplamı mükerrer sayılmaz; finans tutarları kör toplanmaz; export aynı yetkiye bağlı.
- **Doğrulama senaryosu:** A/B/Org filtreleri, No, cross-center tutar ve yetki kaybı sonrası indirme; kaynakla mutabakat.
- **Kaynak alanı:** report/CRM scope projeksiyonları; ilgili test

- **Teslim durumu:** Uygulanabilir native kaynak/main/development ve gerçek iki merkez kabulü tamamlandı; [tutar/rol/replay/rapor/CSV kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#b03b04-gerçek-hesaplaşma-ve-rapor-kapanışı--6-kasım-2026). Frontend ekranı ve gerçek sağlayıcı formu bu işin kapanışı değildir.

## Ortak üretim işletimi

Bu teslimin ortak işletim işleri O01, O02 ve [O11 asgari veri güvenliği kontrolüdür](#o11). [Ürün teslim sınırı](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#bu-teslimin-veri-güvenliği-sınırı) uyarınca [O03–O10](#business-sonrası-ayrı-altyapı-projesi) Business sonrası ayrı altyapı projesinde, planlar için ortak yürütülür.

<a id="o01"></a>
### O01 — Gerçek worker işi ve tekrar güvenliği

- [x] **Tür:** D/H · **Plan:** Tümü; lane bazlı · **Özellik:** F12,F24,F26,F28,F31,F33
- **Bağımlılık:** A03
- **Kabul:** Her uygulanabilir lane en az bir gerçek iş ve sonuçla doğrulanır.
- **Sınır/olumsuz durum:** Report-worker kapanmış dilim yeniden yapılmaz; idle/claim0 tam kabul değildir.
- **Doğrulama senaryosu:** Lease kaybı, kesinti, retry, disable/rebind/restart; yanlış binding reddi. P14/P16 e-posta işlerinin mevcut gerçek teslim kanıtı kullanılır; ayrı plan yük kabulü eklenmez.
- **Kaynak alanı:** worker p01/p05/p06/p07/privacy; mevcut ops test/runbook

**Ortak/Pro kapanışı:** Lane başına gerçek hosted iş/sonuç ve mevcut native lease/kesinti/retry/disable/rebind/restart/yanlış scope kanıtları [tek kabul eşlemesinde](00-FtkSaaS-yeni-sohbet-devir.md#o01-worker-kapanisi) uzlaştırıldı. Yeni regresyon kaynağının CI teslimi bu kayıtta ayrıca ayrılır; G01/G03 işlev/kısıt kabulleri ve O02/O11 ayrıca izlenir; erteli O03–O10 bu kapanışla tamamlanmış sayılmaz.

<a id="o02"></a>
### O02 — Alarm ve müdahale kabulü

- [x] **Tür:** K/D/H · **Plan:** Tümü · **Özellik:** F33
- **Bağımlılık:** O01
- **Kabul:** Mevcut salt okunur worker/job sağlık kontrolü çalışır; tek kontrollü hata için seçilmiş mevcut e-posta kanalından gerçek alarm ve toparlanma bildirimi sorumluya ulaşır. Yeni daimi izleyici veya ayrı alarm servisi kurulmaz.
- **Sınır/olumsuz durum:** Logda secret/kişisel veri yok; kapalı worker ile sağlıksız worker ayrılır.
- **Doğrulama senaryosu:** İzole kontrollü hata→mevcut sağlık sorgusunda tespit→onaylı alıcıya gerçek test uyarısı→hata giderme/sağlık yeniden okuma→gerçek toparlanma bildirimi ve gelen kutusu doğrulaması. Mevcut araç ve sağlayıcı kullanılır.
- **Kaynak alanı:** mevcut diagnostics/monitoring/config; runbook

**Asgari kapsam:** Mevcut sorgu, araçlar, yazılmış kaynak ve testler korunur; yeni host/zamanlayıcı, kalıcı alarm platformu, kapsamlı teyit arayüzü veya otomatik yedek izleme bu teslimin şartı değildir. Gerçek kontrol/teslim sonucu [devirde](00-FtkSaaS-yeni-sohbet-devir.md#o02-alarm-cekirdegi) kayıtlıdır. O11'e düzenli yedekleme, RPO/RTO veya tam restore bağımlılığı taşınmaz.

**Asgari operasyonel kabul:** Gerçek native sağlık hatası/müdahale/toparlanma ve mevcut sağlayıcıdan iki bildirimin Gmail gelen kutusuna teslimi [kabul kaydında](00-FtkSaaS-yeni-sohbet-devir.md#o02-alarm-cekirdegi) doğrulandı. Yazılmış kaynak paketinin CI/merge/development teslimi ayrı izlenir.

<a id="o11"></a>
### O11 — Asgari veri güvenliği kontrolü

- [x] **Tür:** H · **Plan:** Ortak; bir kez · **Özellik:** F33
- **Bağımlılık:** Çalışan uygulama ve ondan alınmış gerçek yedek; O03–O10 önkoşulu yoktur.
- **Kabul:** [Ürün teslim sınırındaki](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#bu-teslimin-veri-güvenliği-sınırı) tek asgari kontrol gerçek sonuçla kanıtlanır.
- **Doğrulama senaryosu:** Bir yedek al → ayrı izole hedefe geri yükle → uygulamayı aç → temel veriyi uygulamanın mevcut okuma yolundan oku. Yalnız SQL sorgusu veya boş servis health sonucu uygulama kabulü değildir.
- **Sınır:** Kaynak ortama reset/seed/restore uygulanmaz; hedef izole kalır. Geniş imha/sicil/checkpoint, özel restore altyapısı, tam DB/Auth/Storage tatbikatı, RPO/RTO ve yük ölçümü bu işin şartı değildir. Mevcut testler değiştirilmez.
- **Kanıt sahibi:** Yedek, izole hedef ve uygulama/temel okuma sonucu [devirde](00-FtkSaaS-yeni-sohbet-devir.md) kaydedilir; veri veya secret rapora yazılmaz.

**Kapanış:** Standart yedek gerçek ayrı native stack’e geri yüklendi; aynı sentetik hesap/organizasyon/merkez uygulamanın Auth→Edge→RPC okumasıyla doğrulandı. Kaynak korundu, geçici hedef kaldırıldı; [asgari kabul ve sınırları](00-FtkSaaS-yeni-sohbet-devir.md#o11-asgari-restore-kabulu).

## Business sonrası ayrı altyapı projesi

G03 backend kabulünün ardından O03–O10 aktif işletim paketidir. [Kaynak ve ortam kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o03-o10-isletim-kaniti) ile [geliştirme sırası](production-queue.md#ortak-işletim-hattı) ayrı sahiplerinde tutulur.

<a id="o03"></a>
### O03 — Saklama ve imha kapsamı

- [x] **Durum:** Envanter kabulü tamamlandı · **Tür:** D/K · **Plan:** Tümü · **Özellik:** F33
- **Bağımlılık:** A03
- **Kabul:** DB/Auth/Storage/export/geçici kopya ve backup kapsamı, hold ve korunan iş kayıtları eşlenir.
- **Sınır/olumsuz durum:** Salt manifest fiziksel imha değildir; kabul edilmemiş süre/hukuki taahhüt uydurulmaz.
- **Doğrulama senaryosu:** Her veri yüzeyi için sahip/retention/hold/imha kanıtı; eksik config açık blocker kaydı.
- **Kaynak alanı:** privacy/retention/hold model; runbook; test
- **Kapanış kanıtı:** [İşletim envanteri](remote-backend-setup.md#o03-saklama-ve-imha-envanteri) her yüzeyi sahibi, mevcut saklama sınıfı, hold, yöntem ve doğrulamasıyla eşler. Eksik uygulama ve ortam kanıtları kendi O04–O09 kayıtlarındadır.

<a id="o04"></a>
### O04 — DB ve Auth fiziksel imha

- [x] **Durum:** Kapalı · **Tür:** K/D/H · **Plan:** Tümü · **Özellik:** F33 · [Toplu kabul kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o04-o07-kapanis-kaydi)
- **Bağımlılık:** O03
- **Kabul:** Yetkili imha FtkSaaS’ın yönettiği profil ve Auth yüzeylerini hedef sırada kaldırır. Karma uygulama geçmişinde gerekli kanıtlar korunarak imhaya tabi kişisel alanlar kaldırılır ve organizasyon kapsamı doğrulanır.
- **Sınır/olumsuz durum:** Hold/korunan finans verisi keyfî silinmez; yarım iş completed olmaz.
- **Doğrulama senaryosu:** Kesinti ve yeniden devam, kalan referans kontrolü, giriş/erişim reddi; yalnız izole/onaylı hedef.
- **Kaynak alanı:** privacy executor/DB/Auth; ilgili acceptance

**Dar profil aşaması:** Mevcut leased privacy worker için exact rol/hesap bağlantısı, global hesap ve somut kayıt hold'u, atomik profil/tercih/geçici kopya ve eski avatar baytı imhası hazırlanır. Migration hiçbir hosted hedefi bağlamaz. `job_status_get.privacy.profile_erasure` yalnız bu alt aşamanın güvenli ilerleme kanıtıdır; ana talep ve veritabanı/Auth/Storage/export/yedek yüzeyleri partial/pending kalır. Karma izin/güvenlik/işlem geçmişinin gerekli alanlara indirgenmesi, native Auth hard delete, organizasyon imhası ve tam işletim kabulü bu alt dilimle kapanmaz. [Kaynak ve gerçek doğrulama](00-FtkSaaS-yeni-sohbet-devir.md#hesap-profili-fiziksel-imha-aşaması).

**Hosted profil dilimi:** Gerçek native Cron, geçmiş review tarihli hold altında durma→hold kaldırma→normal retry ile profil satırı temizliğini doğruladı; hedefte avatar/export baytı yoktu. Bu sonuç Auth/Storage/organizasyon veya bütün DB imhasını kapatmaz. Public self status yeniden giriş kabulü yapılmadı; [kanıt ve sınır](00-FtkSaaS-yeni-sohbet-devir.md#pro-hosted-profil-ve-export-kabulü).

**Native principal alt aşaması:** Scoped worker hazırlığı, provider transaction'ında canlı hold/lease fence, official hard delete, cascade sonrası commit proof ve 404 readback PR267 aday/main/development ve native kabulüyle kaynak teslimini geçti. [Ayrı hosted hedefte sentetik principal imhası](00-FtkSaaS-yeni-sohbet-devir.md#o04-hosted-sentetik-auth-imhasi) da doğrulandı.

**Auth kalıntıları:** Mevcut imha yolu hedef flow/orphan refresh satırlarını ve native audit’te hedefe ait bilinen kişisel alanları işler. Karma hesap flow’u ve yanlış refresh/session sahipliği işlemi durdurur. [Kaynak ve kabul](00-FtkSaaS-yeni-sohbet-devir.md#auth-kalıntı-ve-yöntem-paketi).

**Tek kullanımlık Auth token’ları:** Hedef token için kayıt bazlı saklama blokajı ve silme sonrası yokluk kontrolünün [native Auth, main ve development teslimi](00-FtkSaaS-yeni-sohbet-devir.md#o04-auth-token-hold) tamamlandı.

**Uygulama güvenlik geçmişi:** Hedef hesabın geçmiş oturum kimliğini temizleme aşaması [native aday ve main kabulünü](00-FtkSaaS-yeni-sohbet-devir.md#o04-guvenlik-gecmisi) geçti.

**Organizasyon DB imhası:** Fatura, mutabakatlı SaaS tahsilatı, imzalı belge, sonlandırılmış bedelsiz satış, merkez ve üyelik bağları ile kritik işlem geçmişini içeren karma organizasyon [tam sentetik DB imha makbuzunu](00-FtkSaaS-yeni-sohbet-devir.md#o06-r2-pilot) üretti. Tek nakit tahsilatla kapanmış öğrenci satışının finans ve denetim kanıtı aynı pakette ayrı yerel senaryoda arşivlendi ve canlı kaynakları kaldırıldı. Silme gerekçesinin canlı kopyaları işlem ve saklama blokajı bağıyla temizlenir. Başka organizasyonlar ve ortak giriş hesapları korunur. Hizmet ifası, etkin belge bağı, karma finansman ve kaynağı belirsiz importlar [onaylı saklama kapsamına](remote-backend-setup.md#bagimsiz-arsiv-ve-sicil-taslagi) göre incelenir. [Kalıcı silme kapsamı](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md#kalıcı-silme-kapsamı).

**Bağımsız iletişim kayıtları:** Kuruluşa bağlı ayrı P07 yetkisi, ortak hesap veya birleştirilmiş kişiyle bağlı olmayan e-posta ve telefon kayıtlarını sınırlı gruplar halinde temizler. Kayıt, kişi, merkez veya organizasyon blokajı geçerlidir. [Native aday ve development teslimi](00-FtkSaaS-yeni-sohbet-devir.md#o04-o07-kapanis-tatbikati) doğrulandı.

**Davet ve CRM kişisel alanları:** Organizasyona bağlı P07 kapsamı terminal davet tesliminin alıcı ve şifreli gönderim alanlarını, CRM iletişim ve takip satırının serbest notunu temizler. Saklama blokajı, karma sahiplik, açık iş ve sonuç kayıtları korunur. Finans, belge ve denetim kanıtı [onaylı arşiv kapsamına](remote-backend-setup.md#bagimsiz-arsiv-ve-sicil-taslagi) göre işlenir.

**Hesaptan yansıtılmış iletişim:** Organizasyona bağlı P07 worker, doğrulanmış kişi ve hesap bağıyla eşleşen tenant e-posta ve telefon kopyasını sahiplik eşlemesiyle birlikte kaldırır. Diğer organizasyonların kopyaları, ortak Auth hesabı ve saklama blokajı korunur. Sahiplik kanıtı eksik kayıtlar imha öncesi incelemeye girer.

<a id="o05"></a>
### O05 — Storage ve export fiziksel imha

- [x] **Durum:** Kapalı · **Tür:** K/D/H · **Plan:** Tümü · **Özellik:** F30,F28,F33 · [Toplu kabul kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o04-o07-kapanis-kaydi)
- **Bağımlılık:** O03
- **Kabul:** Hedef baytlar ve geçici/export kopyaları gerçekten kaldırılır.
- **Sınır/olumsuz durum:** Metadata silmek bayt silmek değildir; izinli hold ve retry sınırları korunur.
- **Doğrulama senaryosu:** Dosya/download kalıntısı, kesinti/retry ve expiry; checksum/envanter ile kanıt.
- **Kaynak alanı:** Storage/export/temp executor; ilgili acceptance
- **İnceleme sınırı:** Kaynak veya satır eşliği doğrulanamayan, saklanması gereken kanıt taşıyan ya da aktif kullanıma bağlı dosyalar [onaylı saklama kuralına](remote-backend-setup.md#bagimsiz-arsiv-ve-sicil-taslagi) göre incelemeye alınır.

**DB export dilimi:** Hesap silme talebinde exact rol/hesap bağlantısı, tam report/job/file sahipliği, hold ve canlı lease kontrolüyle yalnız geçici DB export baytları kaldırılır. Olağan expiry de aynı hold/proof yolunu bounded100 dosyalık adımlarda kullanır; gerçek boyut/hash ve değişmez minimal kanıt atomiktir. Kaynak import dosyaları, tenant belge/kişi/finans ve rapor metadata'sı korunur. Bu alt aşama genel exports/Storage/backup veya privacy tamamlandı anlamına gelmez. Kaynak/native/CI/hosted ayrımı [devirde](00-FtkSaaS-yeni-sohbet-devir.md#pro-export-saklama-ve-imha-paketi) tutulur.

**Hosted expiry dilimi:** Gerçek API ile üretilip indirilen dolu CSV, test-owned erken expiry/hold enjeksiyonu sonrası native Cron ile fiziksel olarak temizlendi; ayrı kontrol dosyası korundu. Bu doğal yedi günlük süre veya dolu hesap-silme export kabulü değildir; [sonuç ve açık kapsam](00-FtkSaaS-yeni-sohbet-devir.md#pro-hosted-profil-ve-export-kabulü).

**Native Storage dilimi:** [Yerel disk baytı](00-FtkSaaS-yeni-sohbet-devir.md#o03-o10-guncel-isletim-kontrolleri) ve [ayrı hosted hedefte eski imzalı URL ile yönetici okumasının reddi](00-FtkSaaS-yeni-sohbet-devir.md#o08-hosted-sentetik-restore) doğrulandı. Hold ve geçici kopya kontrolleri [aynı paketin P07 kabulünde](00-FtkSaaS-yeni-sohbet-devir.md#o06-r2-pilot) doğrulandı.

**Geçici takip kopyaları:** Önizleme ve işlem bağlamı kopyalarının hold kontrollü expiry temizliği [aday, main ve development kabulünü](00-FtkSaaS-yeni-sohbet-devir.md#o05-gecici-takip-kopyalari) geçti. [CRM aktarım kopyalarındaki bağlı kayıt blokajları](00-FtkSaaS-yeni-sohbet-devir.md#o05-crm-import-kopyasi) izole native kabulü geçti. Bir sonraki Storage kabulünün [nesne envanteri](00-FtkSaaS-yeni-sohbet-devir.md#o05-storage-envanter-kabul) ve [doğrulama sınırı](remote-backend-setup.md#o05-storage-on-kontrolu) kayıtlıdır.

**Süresi dolmuş import yüklemeleri:** Bağlı P07 worker, tamamlanmamış import yüklemesinin bağımsız Storage bağını, güncel blokajı ve bayt özetini doğrular. Ayrı attestor, API ile silme ve yetkili nesne yokluğu doğrulandıktan sonra değişmez makbuzu yazar. [Native aday ve development teslimi](00-FtkSaaS-yeni-sohbet-devir.md#o04-o07-kapanis-tatbikati) doğrulandı.

**Organizasyon export ve bağlantısız hazır kaynakları:** Aynı P07 talebi kapsamında, doğrulanmış geçici DB rapor baytları ve bağlı kullanımı olmayan hazır import nesneleri ayrı değişmez makbuz üretir. İşe bağlı kaynaklar, işleme kopyaları, belge ve fatura baytları için sahiplik ve [saklama kapsamı](remote-backend-setup.md#bagimsiz-arsiv-ve-sicil-taslagi) denetlenir.

**Terminal import işleme kopyaları:** Aynı P07 talebi, kaynak ve sonuç eşliği kanıtlanmış terminal işlerin ham satır alanlarını ve geçici önizleme, doğrulama ve takip bağlamını temizler. Tamamlanmış öğrenci import işine bağlı özgün CSV, geçersiz veya başarısız satırlar için saklama blokajı kanıtı ve dosyaya özgü imha kararıyla native Storage makbuzu üretir. [İzole kaynak ve restore kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o06-r2-pilot).

<a id="o06"></a>
### O06 — Bağımsız imha sicili

- [x] **Durum:** Kapalı · **Tür:** K/D/H · **Plan:** Tümü · **Özellik:** F33 · [Toplu kabul kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o04-o07-kapanis-kaydi)
- **Bağımlılık:** O04,O05
- **Kabul:** İmzalı sicil gerçek imha sonucuna ve bağımsız güncel checkpoint/trust kaynağına bağlıdır.
- **Sınır/olumsuz durum:** Sicil ve trust aynı eski backup ile geriye alınamaz; tamamlanmamış imha başarı yazmaz.
- **Doğrulama senaryosu:** Eski/eksik/sahte kayıt ve replay; anahtar erişim/rotasyon/kalıcılık işletim kanıtı.
- **Kaynak alanı:** erasure-register/guard kaynakları; restore test
- **İşletim sınırı:** Gerçek kayıtların aktarımı ve saklanması [arşiv kurulumundaki](remote-backend-setup.md#bagimsiz-arsiv-ve-sicil-taslagi) yetkilere bağlıdır.

<a id="o07"></a>
### O07 — Guard ile gerçek restore yükleyicisi

- [x] **Durum:** Kapalı · **Tür:** K/D/H · **Plan:** Tümü · **Özellik:** F33 · [Toplu kabul kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o04-o07-kapanis-kaydi)
- **Bağımlılık:** O06
- **Kabul:** Guard reddi yüklemeyi, loader hatası hizmete erişim açılmasını engeller.
- **Sınır/olumsuz durum:** Kod rollback DB restore değildir; production reset/seed yok.
- **Doğrulama senaryosu:** Gerçek izole yükleyicide ret/yarım yük/başarı; erişim kapısı ve geri dönüş denemesi.
- **Kaynak alanı:** guarded-restore/loader/runbook; restore-guard.test.mjs

**İzole satır yükleyicisi:** `guarded-restore` ve `postgres-restore`, commit öncesi güncel sicili yeniden doğrular. Geç hata rollback sağlar, belirsiz COMMIT hata döndürür. Hedef kimliği önceden doğrulanır ve bağlantı kapalı kalır. Birebir tablo ve sütun, boş hedef, kayıpsız sayı, tipli geri okuma ve RLS ile gizlenen satır reddi denetlenir. Tam DB/Auth/Storage ve yapılandırma kurtarması [O08](#o08), kurtarma sonrası yeniden imha [O09](#o09) kabulündedir.


<a id="o08"></a>
### O08 — DB/Auth/Storage tam geri dönüş

- [x] **Durum:** İzole hosted kabul tamamlandı. [DB/Auth/Storage geri yüklemesi ve yapılandırma kanıtı](00-FtkSaaS-yeni-sohbet-devir.md#o08-hosted-auth-recovery) · **Tür:** H · **Plan:** Tümü · **Özellik:** F33,F30
- **Bağımlılık:** O07
- **Kabul:** DB/migration/ACL/RLS, Auth UUID/giriş ve Storage bayt/izinleri aynı snapshotla geri döner.
- **Sınır/olumsuz durum:** Tek SQL veya dosya restore bütün kabul değildir; kaynak hedef ayrıdır.
- **Doğrulama senaryosu:** DB mutabakatı, gerçek giriş, Storage checksum; Edge/config/secret envanteri ve worker binding doğrulaması.
- **Kaynak alanı:** restore runbook ve mevcut araçlar

<a id="o09"></a>
### O09 — Backup non-resurrection kabulü

- [x] **Durum:** [Bağımsız R2 siciliyle kapalı restore, yeniden imha ve hosted güvenli açılış doğrulandı](00-FtkSaaS-yeni-sohbet-devir.md#o09-gercek-r2-restore-reddi) · **Tür:** H · **Plan:** Tümü · **Özellik:** F33
- **Bağımlılık:** O08
- **Kabul:** Silme öncesi backup restore edilince silinmiş kişi/org erişime dönmez.
- **Sınır/olumsuz durum:** Eski trust+ledger veya eksik sicil erişim açamaz.
- **Doğrulama senaryosu:** Güncel bağımsız sicille olumlu/olumsuz restore; veri erişimi açılmadan imha tekrar uygulanır.
- **Kaynak alanı:** restore/erasure entegrasyon kabulü

<a id="o10"></a>
### O10 — Yük ve kurtarma hedeflerini ölç

- [ ] **Durum:** [Hosted RPO/RTO kabulü geçti](00-FtkSaaS-yeni-sohbet-devir.md#o10-hosted-kurtarma-olcumu). [Nano okuma kapasitesi deneyi tamamlandı](00-FtkSaaS-yeni-sohbet-devir.md#o10-nano-kapasite-deneyi). 10 kullanıcıyla işlem başına 1 saniye altı p95, tam 140 istek ve kuyruk/finans mutabakatı açık. [İzole hedef ve ölçüm sonuçları](00-FtkSaaS-yeni-sohbet-devir.md#o10-guncel-pilot) · **Tür:** D/H · **Plan:** Tümü · **Özellik:** F01,F08,F19,F28,F33
- **Bağımlılık:** O02,O08
- **Kabul:** Ayrı altyapı projesinde belirlenecek veri hacmi ve iş karışımıyla gecikme/queue/finans doğruluğu ve kurtarma hedefleri ölçülür. G02/G01/G03 için plan başına ayrı işletim kabulü oluşturmaz.
- **Sınır/olumsuz durum:** Öğrenci sayısı eşzamanlı kullanıcı sayısı değildir; onaylanmamış SLA/eşik uydurulmaz.
- **Doğrulama senaryosu:** Yük profili ve eşikler koşudan önce kaydedilir; pilot RPO≤24saat/RTO≤8saat hedefleri ölçülür, ticari SLA sayılmaz.
- **Kaynak alanı:** yük senaryoları; query/worker ölçümleri; runbook
- **Ölçüm tabanı** [Teknik sözleşmedeki güncel pilot profilini ve performans eşiğini](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md#performans--business-sonrası-ölçüm-hedefleri) uygula. [Ölçüm aracıyla](remote-backend-setup.md#o10-pilot-olcum) izole hosted pilotun test verisini ve sonuçlarını kaydet. Kuyruğu ve finansı mutabık kıl. Aynı kurtarma tatbikatından RPO/RTO çıkar.

## Plan bazlı son kabul

Bu kapılar backend teslimini değerlendirir. Kaynak, gerekli native CI, main/development ve görevde tanımlanan gerçek ortam kanıtı birlikte izlenir; frontend ekran kabulü veya frontend'in talebi kapatması ek önkoşul değildir. G kapısı yalnız ilgili planın gerekli ölçütleri kanıtlandığında işaretlenir. Mevcut ortak kanıtın tekrar kullanımı planın kendine özgü olumlu/olumsuz senaryolarını atlamaz.

<a id="g02"></a>
### G02 — Pro ortak uygulamasının backend kabulü

- [x] **Tür:** D/H · **Plan:** Pro · **Özellik:** Pro erişimli F01–F33
- **Bağımlılık:** S01–S16 ve P01–P16 içindeki yürürlükteki Pro kapsamı; ortak O01/O02 ve O11 asgari veri güvenliği kontrolü. O03–O10 bu kapının şartı değildir. İptal/erteli sağlayıcı işleri ve Business ek senaryoları bu kapıya taşınmaz.
- **Kabul:** Çok kaynaklı operasyon ve CRM/başvuru→inceleme/eşleme→öğrenci dönüşümü→ders/etkinlik/paketli Pratik→yoklama/hakediş→bildirim bağlı zinciri aynı uygulamada gerçek backend yollarıyla tamamdır. Ortak kişi/Abone No→paket/satış/tahsilat→program/rezervasyon/talep→yoklama/düzeltme→hakediş/ödeme→rapor/import/belge zinciri de aynı kaynaklarla uzlaştırılır; bağımsız endpoint başarıları bu uçtan uca kabulün yerine geçmez.
- **Sınır/olumsuz durum:** 250 öğrenci/tek merkez, merkezler arası kullanım kapalıdır. Canlı yetki, borç/hak/kapasite, tarihsel snapshot, sürüm/replay ve atomiklik denetlenir. Ortak işletim veya gerçek sağlayıcı kabulü, frontend beklenmiyor gerekçesiyle mock'a çevrilmez.
- **Doğrulama senaryosu:** Geçerli Pro akışları, başka tenant/merkez ve yetki kaybı retleri, son yer/son hak/finans yarışları; gerçek e-posta ve yürürlükteki sağlayıcı/config/worker kanıtı. Eksik girdi ve erteli kapsam açık ayrılır.
- **Kaynak alanı:** Ortak S/P/O kaynak/testleri; backend kabul matrisi ve devir. Frontend entegrasyon talepleri ayrı sahiplerindedir.

**Backend kapanışı:** Yürürlükteki ortak S/P, O01/O02/O11 ve S08 gerçek sağlayıcı kabulü, güncel main kaynak/native CI/development sonuçlarıyla [G02 kanıt uzlaştırmasında](00-FtkSaaS-yeni-sohbet-devir.md#g02-bagli-zincir-incelemesi) karşılandı. G01/G03 ve frontend entegrasyon kabulü ayrı kalır; kapsam dışı P07–P09 veya erteli O03–O10 tamamlandı gösterilmez.

<a id="g01"></a>
### G01 — Aynı uygulamanın Starter kısıt kabulü

- [x] **Tür:** D/H · **Plan:** Starter · **Özellik:** Starter erişimli F01–F33
- **Kapanış kanıtı:** [G01 kaynak/native CI/main/development ve gerçek Starter ortam kabulü](00-FtkSaaS-yeni-sohbet-devir.md#g01-starter-kisit-kabulu).
- **Bağımlılık:** G02’nin kabul edilmiş ortak uygulaması; Starter'a uygulanabilir S/P kanıtı ve plan kısıt regresyonları. Ortak O01/O02/O11 kanıtı kullanılır; plan başına ayrı işletim kabulü yoktur. Ortak özellikler ikinci kez geliştirilmez.
- **Kabul:** Hesapsız öğrenci/No→izinli paket/tahsilat→program/self rezervasyon→yoklama/düzeltme→izinli rapor/import/belge ve temel lead/not/takip aynı backend’de Starter yetki ve limitleriyle çalışır.
- **Sınır/olumsuz durum:** 100 aktif öğrenci ve tek merkez/oda/disiplin/eğitmen sınırları backend'de uygulanır. Yalnız üst plana ait personel, ileri CRM/deneme/segment/otomasyon, etkinlik, hakediş, dış bildirim ve merkezler arası yollar doğrudan API çağrısında da reddedilir; kesin kapsam normatif plan matrisinden alınır. Temel lead/not/takip ileri CRM reddiyle yanlışlıkla kapatılmaz.
- **Doğrulama senaryosu:** İzinli uçtan uca backend zinciri; her uygulanabilir kota sınırı ve eşzamanlı aşım; üst plan komut/selector/worker reddi, plan/rol kaybından sonra eski receipt ile yetki kazanılamaması; kapsam seçimi ve geçmişin korunması. Starter’a izinli public HTTP, gerçek takvim GET/HEAD/rotate/revoke ve native hesap/oturum gerçek ortam kanıtı ayrıca doğrulanır. Ortak başlangıç politikaları bir özellik kilidi değildir: yönetici izinli organizasyon sınırlarında bunları değiştirebilir.
- **Kaynak alanı:** Aynı S/P domain kaynakları, Starter plan/limit/retained-scope testleri ve uygulanabilir O kanıtı. Ekranda düğme gizlemek API kabulü değildir.

<a id="g03"></a>
### G03 — Business ekleri ve toplam backend kabulü

- [x] **Tür:** D/H · **Plan:** Business/Tümü · **Özellik:** F01–F33
- **Kapanış kanıtı:** [G03 kaynak ve gerçek ortam kabul eşleştirmesi](00-FtkSaaS-yeni-sohbet-devir.md#g03-business-kabulu).
- **Bağımlılık:** Kabul edilmiş ortak Pro temeli (G02), Starter kısıt kabulü (G01), B01–B04 ve ortak O01/O02/O11 kanıtı. Ayrı Business işletim/yük/restore kabulü eklenmez; O03–O10 bu teslimin sonrasındadır. Business temel ders/finans/Auth motorunu yeniden geliştirmez.
- **Kabul:** Beş merkeze/1250 aktif öğrenciye kadar aynı uygulama; orgda tek kişi/Abone No ve kota sayımı, merkez izolasyonu, ortak inbox/rapor, merkezler arası hak kullanımı, satış bedeli payı ve karşı merkez onaylı hesaplaşma birlikte doğrulanır.
- **Sınır/olumsuz durum:** Org yetkisi merkez operasyon yetkisi sayılmaz; her A/B adımında canlı kapsam doğrulanır. Geçmiş finans/ödeme/hakediş yeniden yazılmaz; tek taraflı hesaplaşma, mükerrer kişi sayımı ve scope sızıntısı reddedilir.
- **Doğrulama senaryosu:** A/B/Org olumlu/olumsuz akışlar, aynı aktörün ayrı merkez yetkileri, yarış/replay/düzeltme ve rapor tutar mutabakatı; Business işlev/yetki ekleri ve ortak Pro/Starter regresyonu. 33 özellik ilgili planlarda izlenebilir kalır.
- **Kaynak alanı:** B01–B04, ortak S/P/O, mevcut settlement/report/CRM testleri ve backend devir kaydı.

## F01–F33 kapsama izi

A03.1 operasyonları tek WF sahibine ve F01–F33 normatif plan izine bağladı; güncel eşleme ve operasyon envanteri [üretilmiş API haritasından](../../../docs/functions.md) okunur. `features=[]` olan ortak ayar/medya operasyonları WF12 üzerinden S10 kapsamındadır. Ortak altyapıya yapay F etiketi atanmadı. Aşağıdaki akışların kaynak/test bağları `docs/workflows.json`, okunabilir görünümü [API haritası](../../../docs/functions.md) sahibindedir. Eksik WF test bağları mevcut gerçek test/SQL fixture kaynaklarıyla tamamlandı; yeni runtime başarısı iddia edilmez. Abonelik yükseltme/iptal testlerinin SQL dispatcher kabulü gerçek HTTP kabulünden ayrılır; grace uzatmanın negatif yetki kontrolü olumlu uzatma kabulü değildir. Bu eksikler S16 ve O10 kapsamında kalır. Özelliklerin hosted ve plan bütünlüğü kabulü ilgili S/P/B/O ve G görevlerinde izlenir. Kaynak ve ortam kanıtı devir kaydındadır.

A03 ve G03 genel iz/kabul kapılarıdır. Aşağıdaki tablo görev navigasyonudur; ikinci durum veya plan erişimi matrisi değildir. Plan erişimi yalnız ürün sözleşmesinden alınır.

| Özellik | Ad | Görevler | Kaynak/test akışı |
|---|---|---|---|
| F01 | İşletme, merkez, oda ve kaynak tanımı | S01, P01, P02, B01 | [WF02](../../../docs/workflows.md#wf02), [WF17](../../../docs/workflows.md#wf17) |
| F02 | Çalışma saatleri, izin ve uygunluk | S09, S10, P02 | [WF03](../../../docs/workflows.md#wf03), [WF12](../../../docs/workflows.md#wf12) |
| F03 | İşletme kuralları ve merkez istisnaları | S01, S10, P15, B01 | [WF03](../../../docs/workflows.md#wf03) |
| F04 | Hesap eşleştirme, çoklu rol, kapsamlı yetkilendirme | S06–S08, S10, B01 | [WF00](../../../docs/workflows.md#wf00), [WF02](../../../docs/workflows.md#wf02), [WF04](../../../docs/workflows.md#wf04), [WF17](../../../docs/workflows.md#wf17), [WF18](../../../docs/workflows.md#wf18) |
| F05 | Resepsiyon/operasyon personeli izinleri | P02, B01 | [WF02](../../../docs/workflows.md#wf02) |
| F06 | Öğrenci/eğitmen panelleri, profil ve şifre işlemleri | S06–S08, S10 | [WF00](../../../docs/workflows.md#wf00), [WF01](../../../docs/workflows.md#wf01), [WF04](../../../docs/workflows.md#wf04), [WF05](../../../docs/workflows.md#wf05), [WF06](../../../docs/workflows.md#wf06), [WF08](../../../docs/workflows.md#wf08), [WF10](../../../docs/workflows.md#wf10), [WF17](../../../docs/workflows.md#wf17), [WF20](../../../docs/workflows.md#wf20) |
| F07 | Tek kişi kaydı, adaydan öğrenciye dönüşüm | S03–S05, S12, P01, P05, P06, B01 | [WF04](../../../docs/workflows.md#wf04), [WF10](../../../docs/workflows.md#wf10), [WF16](../../../docs/workflows.md#wf16), [WF20](../../../docs/workflows.md#wf20) |
| F08 | Birleşik takvim ve kaynak çakışma kontrolü | S02, S09, S15, P02 | [WF00](../../../docs/workflows.md#wf00), [WF03](../../../docs/workflows.md#wf03), [WF09](../../../docs/workflows.md#wf09) |
| F09 | Özel ders talep, onay, ret ve alternatif saat | S09, P03 | [WF00](../../../docs/workflows.md#wf00), [WF03](../../../docs/workflows.md#wf03), [WF06](../../../docs/workflows.md#wf06), [WF20](../../../docs/workflows.md#wf20) |
| F10 | Tekrarlayan grup programı ve sabit gruba kayıt | S02, S09 | [WF00](../../../docs/workflows.md#wf00), [WF03](../../../docs/workflows.md#wf03), [WF05](../../../docs/workflows.md#wf05), [WF06](../../../docs/workflows.md#wf06) |
| F11 | Kontenjanlı açık grup dersine öğrencinin kaydolması | S09 | [WF03](../../../docs/workflows.md#wf03), [WF06](../../../docs/workflows.md#wf06) |
| F12 | Bekleme listesi ve süreli yer teklifi | P03, O01 | [WF00](../../../docs/workflows.md#wf00), [WF19](../../../docs/workflows.md#wf19), [WF20](../../../docs/workflows.md#wf20) |
| F13 | Eğitmen değişikliği | S09, P02, P04 | [WF03](../../../docs/workflows.md#wf03) |
| F14 | Yoklama, gelmeme, iptal, erteleme ve yerine seans düzenleme | S09, P13 | [WF03](../../../docs/workflows.md#wf03), [WF06](../../../docs/workflows.md#wf06), [WF07](../../../docs/workflows.md#wf07) |
| F15 | Ders sayılı paket, geçerlilik ve kredi hareketleri | S09, P13 | [WF05](../../../docs/workflows.md#wf05), [WF06](../../../docs/workflows.md#wf06), [WF10](../../../docs/workflows.md#wf10), [WF12](../../../docs/workflows.md#wf12), [WF14](../../../docs/workflows.md#wf14), [WF20](../../../docs/workflows.md#wf20) |
| F16 | Süreli/sınırsız üyelik, dönemsel kullanım sınırı | S09, P13 | [WF05](../../../docs/workflows.md#wf05), [WF12](../../../docs/workflows.md#wf12) |
| F17 | Üyelik/paket dondurma ve plan değişimi | P03, P13 | [WF05](../../../docs/workflows.md#wf05) |
| F18 | Merkezler arasında kullanım hakkı ve onaylı hesaplaşma | B03 | [WF05](../../../docs/workflows.md#wf05), [WF10](../../../docs/workflows.md#wf10), [WF18](../../../docs/workflows.md#wf18), [WF20](../../../docs/workflows.md#wf20) |
| F19 | Manuel tahsilat, kısmi ödeme, iade/düzeltme ve alacak | S09, S12, P04, B03 | [WF05](../../../docs/workflows.md#wf05), [WF08](../../../docs/workflows.md#wf08), [WF10](../../../docs/workflows.md#wf10), [WF20](../../../docs/workflows.md#wf20) |
| F20 | Eğitmen hakedişi ve ödeme takibi | P04, B03 | [WF07](../../../docs/workflows.md#wf07), [WF10](../../../docs/workflows.md#wf10), [WF14](../../../docs/workflows.md#wf14), [WF15](../../../docs/workflows.md#wf15), [WF20](../../../docs/workflows.md#wf20) |
| F21 | Aday, kaynak, ilgi, takip ve dönüşüm | P05 Starter temel; P05–P11, B02, B04 üst-plan | [WF09](../../../docs/workflows.md#wf09), [WF10](../../../docs/workflows.md#wf10), [WF16](../../../docs/workflows.md#wf16), [WF20](../../../docs/workflows.md#wf20) |
| F22 | Deneme teklifi ve kontrollü indirim | P11 | [WF16](../../../docs/workflows.md#wf16) |
| F23 | Yenileme ve hareketsiz öğrenci takip listeleri | P11, P16, B04 | [WF16](../../../docs/workflows.md#wf16) |
| F24 | Davranışa dayalı segmentler ve takip otomasyonu | P11, P14–P16, B04 | [WF16](../../../docs/workflows.md#wf16), [WF20](../../../docs/workflows.md#wf20) |
| F25 | Paylaşılabilir işletme takvimi ve başvuru/kayıt sayfası | S14, S15, P05, P07–P09, B02 | [WF09](../../../docs/workflows.md#wf09), [WF15](../../../docs/workflows.md#wf15) |
| F26 | Talep sonucu, ders değişikliği ve benzeri işlemsel bildirimler | S06, S07, P14, P16 | [WF11](../../../docs/workflows.md#wf11), [WF12](../../../docs/workflows.md#wf12), [WF20](../../../docs/workflows.md#wf20) |
| F27 | Otomatik yaklaşan ders/paket bitiş hatırlatmaları | P15, P16 | [WF12](../../../docs/workflows.md#wf12), [WF20](../../../docs/workflows.md#wf20) |
| F28 | Operasyon ve finans raporları, tarih filtresi, dışa aktarım | S05, S11, B04, O05 | [WF00](../../../docs/workflows.md#wf00), [WF10](../../../docs/workflows.md#wf10), [WF12](../../../docs/workflows.md#wf12), [WF20](../../../docs/workflows.md#wf20) |
| F29 | Atölye/etkinlik, kontenjan, kayıt ve katılım | P12, P13 | [WF15](../../../docs/workflows.md#wf15) |
| F30 | Temel form ve sürümlü belge onayı | S13, O05, O08 | [WF10](../../../docs/workflows.md#wf10), [WF11](../../../docs/workflows.md#wf11) |
| F31 | Öğrenci, kalan kredi ve borç için veri içe aktarma | S04, S12, P10 | [WF00](../../../docs/workflows.md#wf00), [WF10](../../../docs/workflows.md#wf10), [WF12](../../../docs/workflows.md#wf12), [WF20](../../../docs/workflows.md#wf20) |
| F32 | İşletme aboneliği, erişim ve kullanım limitleri | S16, P01 | [WF02](../../../docs/workflows.md#wf02), [WF04](../../../docs/workflows.md#wf04), [WF13](../../../docs/workflows.md#wf13), [WF17](../../../docs/workflows.md#wf17), [WF20](../../../docs/workflows.md#wf20) |
| F33 | Denetlenebilir geçmiş ve yinelenen işlem koruması | A02, O01–O10 | [WF00](../../../docs/workflows.md#wf00), [WF05](../../../docs/workflows.md#wf05), [WF08](../../../docs/workflows.md#wf08), [WF14](../../../docs/workflows.md#wf14), [WF17](../../../docs/workflows.md#wf17), [WF20](../../../docs/workflows.md#wf20) |

## Doğrulama ve kayıt

Repo kökünden `pnpm --filter @ftksaas/backend verify`; dar belge kontrolü için `node apps/backend/scripts/ci/docs-check.mjs apps/backend/docs/remaining-work.md`. İkinci komut yaşayan bütün Markdown bağlantılarını ve generated drift’i de kontrol eder. Komutların ayrıntılı tek sahibi [dokümantasyon rehberidir](documentation-development.md); kaynak değişimi varsa uygun test envanteri ve gerçek akış ayrıca incelenir.

Backend dizininden mevcut örnek odak testleri: `node --test tests/room-role-registry.test.mjs tests/program-session-lifecycle.test.mjs`, `node --test tests/person-registry.test.mjs`, `node --test tests/p01-lesson-requests.test.mjs tests/p01-waitlist-workers.test.mjs`, `node --test tests/event-payment.test.mjs tests/event-cancellation.test.mjs`, `node --test tests/instructor-earnings.test.mjs tests/cross-center-settlement.test.mjs`, `node --test tests/restore-guard.test.mjs`. Bunlar ilgili izole servis önkoşullarıyla, yalnız değişen davranışa uygun seçilir. `*-acceptance.mjs` yardımcıları standalone test gibi çağrılmaz; mevcut harness/suite sahibi kullanılır. Yeni testler mevcut suite/shard envanterinde eksiksiz yer alır.

Her görev için karar bağlantısı, kaynak uygulaması, test senaryosu/sonucu, gerçek ortam bağımlılığı ve açık blocker izlenir. Tam SHA/run/attempt ve ortam sonuçlarının tek kaydı [devir](00-FtkSaaS-yeni-sohbet-devir.md); frontend entegrasyon/kabul durumu [ortak talep](../../../docs/requests.md) sahibindedir ve backend kapanışının önkoşulu değildir. CI, rerun, kaynak kanıtı ve full-clean sırasında turu bitirme kuralları [CI politikası](../../../docs/ci-policy.md) ve [AGENTS](../../../AGENTS.md) üzerinden uygulanır; burada ikinci politika kurulmaz.

## Uygulama sırasında tamamlanacak ortam girdileri

İlk sürüm ürün tercihleri kapatılmıştır; bütün teknik/operasyonel girdilerin hazır olduğu iddia edilmez. Sağlayıcı erişimi/form kimliği, hostname/config, gerçek alıcı yetkisi ve eski veri içeriği ilgili dilimde doğrulanır. Provider resmi belgeleri uygulama anında okunur; genel teslim veya Resend kurulum yetkisi varsayılmaz. Eksik erişim ilgili hosted kabulü bekletir, bağımsız kaynak işini değil.

Hatırlatma seçenek/defaultları FD04 sahibinden alınır. Alarm alıcısı/kanalı, yük profili/eşikleri ve production işletim sorumlusu ortam kabulünden önce kaydedilir. Öğrenci kotası eşzamanlı kullanıcı sayısı değildir. Pilot RPO/RTO ticari SLA yapılmaz. Saklama/hold değerleri sözleşmeden doğrulanır; belirsiz hukuk/config değeri uydurulmaz. Teknik incelemede yeni gerçek ürün çelişkisi bulunursa yalnız o karar sorulur.

<a id="ertelenmiş-ve-kapsam-dışı"></a>
## Ertelenmiş ve kapsam dışı işleri ele alma

İlk sürüm/sonraki aşama özellik listesi burada tekrar edilmez; tek sahibi [ürün kapsamının ilgili bölümü](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#ilk-tam-sürüm-ve-sonraki-aşama-sınırı) ve [kapsam dışı tablosudur](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#sonraki-aşama-ve-kapsam-dışı). Rol dengesi/kombine bilet için P03/P12/P13, pazarlama/kanal/özet genişlemeleri için P11/P14–P16 temel olur; ayrı spec olmadan ilk sürüme eklenmez.

Eski özel recovery harness/deployment/Preview secret/share-link temizliği S08 kapsamındadır; native Auth kabulü kendiliğinden temizlik kanıtı değildir. Kalıcı dummy/pilot kurulum görevi iptaldir; mevcut sentetik veri tekrar kullanılabilir. SQL/Cron/DB teknik yönetim ekranı ertelidir. Free-plan parola koruması uyarısı ve belgeli ops_run search_path istisnası tekrar açık hata ilan edilmez. Tenant kurulum değerleri ve eski site girdileri yalnız [işletim kaydında](remote-backend-setup.md#p08-kurulum-kaydı) tutulur.
