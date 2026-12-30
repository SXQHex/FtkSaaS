# Frontend açık işleri

[İş sırası](production-queue.md) · [Kaynak, CI ve ortam](handover.md) · [Teknik kurallar](development.md)

**Tek aktif panel Yönetici panelidir.** Üye ve eğitmen yönetimi bu panelin parçasıdır. Giriş, hesap, Platform ve herkese açık sayfalar kendi erişim sınırlarıyla izlenir.

[Sayfalar](#sayfa-akicilik-sirasi) · [G1–G8 ve XREQ-113](#ortak-acilis-isleri) · [Akıcılık ve güvenlik](#sayfa-akicilik-kontrolu) · [Görsel ve işlevsel kabul](#ortak-sayfa-kabul-kontrolu) · [CI süresi](#test-katmani-ayrimi)

## Her görünüm için çalışma döngüsü

**İlk okuma kuralı.** Tüm sayfaların ilk açılışında [WF00](../../../docs/workflows.md#wf00) kapsamında izinli tüm okumalar `page_reads_get_v1` üzerinden yapılır. Aynı kural her sekme, diyalog, çekmece, yan panel ve yan sayfa ilk açıldığında da geçerlidir. Ortak veriler ve görünüme özgü veriler bu kapsamdadır. Aynı anda hazır olanları [WF00 sınırları içinde](#toplu-okuma) tek istekte birleştir. Tek bir izinli okuma kaldığında da aynı API’yi kullan. Açılmamış görünüm için istek gönderme. Güncel ortak veriyi tekrar isteme.

1. **Kapsamı çıkar.** Sayfayı, her sekmeyi, diyaloğu, çekmeceyi, yan paneli ve yan sayfayı ayrı bir kontrol satırı olarak izle. Listeyi [hedef ve uygulamayla](#ortak-sayfa-kabul-kontrolu) karşılaştır. Rol, plan veya veri koşuluyla açılan ek görünümleri de ayrı satıra ekle. Listede görünen bir işlem ayrı ekran açmıyorsa ilgili görünümde sınandığını belirt. Birden fazla yerde kullanılan bileşeni her açıldığı bağlamda denetle.
2. **Ölç ve uygula.** Her satırda [G1–G8](#ortak-acilis-isleri), [XREQ-113](#saat-dilimi-kontrolu), [A–F](#sayfa-akicilik-kontrolu) ve o görünüme ait açık kabul koşullarını birlikte uygula. Ortak kod bir kez yazılır. Düzeltme ve doğrulama her görünümde ayrı yapılır. Bir ölçüt uygulanamıyorsa nedenini o satırın kanıtına yaz. Eksik uygulama veya sonuçlanmamış karar varsa satır açık kalır.
3. **Ayrı kapat.** PR’de her görünümün adını, önceki ve sonraki ölçümlerini, toplu ve ayrı isteklerini, XREQ-113 sonucunu, testlerini ve varsa engelini ayrı kaydet. Bir satırın başarısı diğerini kapatmaz. Ana görünüm geçse bile son alt görünüm ve sayfaya özgü son koşul kapanana kadar sayfa açık kalır.

**Kapanış.** Uygulamayı, ilgili olumlu ve olumsuz testleri, son kaynak SHA’sını ve [zorunlu CI kanıtını](../../../docs/ci-policy.md) doğrula. Görsel onay, otomatik test ve gerçek ortam kabulünü ayrı değerlendir. Sentetik veri yalnız test ettiği davranışı kanıtlar.

Kapanan maddeyi kaldır. Son madde kapanınca başlığı da kaldır ve kanıtı [geçmiş dizinine](todo.md#kabul-gecmisi) sabit bağlantıyla ekle. Yeni sorunları gözlenen davranış, tekrar adımları ve beklenen sonuçla ayrı ayrı kaydet.

<a id="ortak-acilis-isleri"></a>

<details>
<summary><strong>Her görünüm için kontrol şablonu · G1–G8 ve XREQ-113</strong></summary>

Aşağıdaki kutuları her görünüm için PR’de ayrı doldur. Bu şablonun kendisini işaretleme. Ortak altyapının teslimi tek başına hiçbir görünümü kapatmaz.

- [ ] **G1 · İlk okumalar.** Ortak ve görünüme özgü izinli ilk okumaları [`page_reads_get_v1`](../src/lib/page-reads.ts) üzerinden gönder. Korumalı açılışta hesap, organizasyon, merkez, kullanıcı ayarları ve gerekiyorsa abonelik, adreste organizasyon varsa tek, yoksa en çok iki istekte gelir. Merkez listesi için [ayrı Data API denemesi](../../../docs/client-integration.md), 403 ve yinelenen Edge isteği oluşmaz. Görünüme özgü okumaları ayrıca [C7](#toplu-okuma) ile doğrula.
- [ ] **G2 · Hesap doğrulaması.** Hesap beklenenden farklıysa veya okunamazsa aynı yanıttaki diğer sonuçları kullanma, gösterme veya önbelleğe yazma. Hesap ya da organizasyon değişince önceki kapsamın yanıtını at.
- [ ] **G3 · Saat dilimi.** Hesabın saat dilimi tercihi ortak açılışla gelir. Tarihli görünüm ek bir okuma beklemez. Her görünümde [XREQ-113 kontrolünü](#saat-dilimi-kontrolu) yap.
- [ ] **G4 · Kısmi hata.** Her okumanın kendi sonucunu denetle. Bir okuma reddedildiğinde veya hata verdiğinde yalnız ilgili bölüm etkilenir. Hesap okumasında G2 geçerlidir.

Korumalı ekranların ortak okumaları için [WF00](../../../docs/workflows.md#wf00) ve [XREQ-114](../../../docs/requests.md#xreq-114) geçerlidir. Ekran başına istek hedefleri talep kaydındadır.

- [ ] **G5 · Ölçüm.** Aynı gezinti önce ve sonra ölçülür. İstek sayısı, ilk içeriğin ve son verinin geliş süresi yan yana yazılır. Süresi uzayan ekranda birleştirme yeniden değerlendirilir. Normal açılışta `TEMPORARY_FAILURE` görülürse istek bölünür.
- [ ] **G6 · Hata sonrası deneme.** Bütün ekran okumaları [geçici hata kuralını](development.md#minimum-sorgu-ile-doğruluk-kabulü) ortak bir tanımdan kullanır. Kabul için bütün katmanların toplamında bir otomatik deneme, korunan içerik ve satır sonunda kırmızı yineleme ikonu gerekir. `readTogether` içindeki ayrı yineleme kaldırılır. Testler geçici hatada içeriğin kaldığını, aynı okumanın en çok iki kez istendiğini, güncel veri gerektiren işlemin kapalı kaldığını ve yetki reddinde içeriğin hemen gizlendiğini doğrular.
- [ ] **G7 · Güncel veriyi paylaşma.** [Tazelik kuralı](development.md#minimum-sorgu-ile-doğruluk-kabulü) uyarınca ilk 5 dakikada on sayfa arasında gezinirken ortak veriler için yeni istek ve bekleme olmaz. Her alt görünümde de aynı verinin tekrar istenmediğini doğrula. Süre dolunca arka planda tek yenilemeyi, yetki reddi ve rol değişiminde hemen yeniden okumayı, hesap değişiminde eski verinin gizlenmesini sına.
- [ ] **G8 · Tarih, saat ve para.** Her görünümde [ortak gösterim ve giriş kuralını](development.md#tarih-saat-ve-tutar-görünümü) ve [XREQ-113](#saat-dilimi-kontrolu) sonuçlarını doğrula. Sayfalardaki doğrudan biçimleyiciler, elle yazılmış dil ve bölge kodları, ayrı "bugün" ve hafta hesapları kaldırılır. i18next dili Hesabım'daki İçerik dili tercihinden, tercih otomatikse tarayıcıdan alır. Ortak yardımcılar dışında doğrudan biçimleyici veya `tr-TR` gibi bir dil ve bölge kodu yazılınca lint hata verir. Testlerde dil tarayıcı ayarından gelir, her teste ayrıca yazılmaz.
  - Saat dilimini ortak yardımcı belirler. Sayfalardaki merkez saatine dönüşleri kaldır. Seri ve merkez takvimi ayrımı aşağıdaki XREQ-113 kontrolüne tabidir.
  - Ders Programı, Etkinlikler ve Stüdyo kapanışında UTC dönüşümünü ortak yardımcıda birleştir. İleri ve geri saat geçişlerini koru.
  - Sayı ve yüzdeyi ortak yardımcıyla biçimlendir. Stüdyo’da Türkçe oran `%12` görünmeli.
  - İşletme mahsup listesinde günü UTC metninden kesmeden hesap saat diliminde göster.
  - Finans’ta `,00` kısmını koru. Hakediş ortalamasını tam liraya yuvarlama.
  - Sıralama ve aramada Türkçe harf kurallarını koru, dili i18next’ten al.

<a id="saat-dilimi-kontrolu"></a>

- [ ] **XREQ-113 · Saat dilimi.** Her görünümde aşağıdaki kontrollerin sonucunu veya uygulanamama gerekçesini kaydet.
  - **Gösterim ve giriş.** [Hesap saat dilimini](development.md#tarih-saat-ve-tutar-görünümü) merkezden farklı seç. Dil değiştiğinde anın kaymadığını, gün ve hafta sınırlarını, saatli girişin UTC karşılığını ve yeniden okunan değeri doğrula. Salt tarihi takvim günü olarak koru. Tarih veya saat kullanmayan satırda bunu açıkça belirt.
  - **Komutlar.** [XREQ-113](../../../docs/requests.md#backend-xreq-113) kapsamında tekil seans, takip ve yoklama kesin an alır. Etkinlikte ayrıca `timezone` gönder. Yeni haftalık seride hesap diliminin IANA adını `ProgramSpec.timezone` ile gönder. Alan yoksa merkez dilimi kullanılır. [Seri kabulünü](#ders-programi-cizim-uyumu) ayrıca doğrula.
  - **Merkez takvimi.** Tüm gün tatil, uygunluk ve çalışma takvimi merkez saat diliminde kalır. [WF03](../../../docs/workflows.md#xreq-113) uyarınca seri oluşumlarıyla eşleşmeyi UTC anları üzerinden doğrula.

</details>

<a id="hedef-cizim-uyumu"></a>
<a id="kalan-sayfalar"></a>
<a id="sayfa-akicilik-sirasi"></a>

## Sayfalar ve açık görünümler

Sayfa adını açarak o sayfanın kontrol satırlarına ve ek kabul koşullarına ulaşabilirsin. Her görünümün kutusu G1–G8, XREQ-113 ve A–F birlikte doğrulandığında kapanır. Ek kabul koşullarını ilgili görünümde denetle. Bir koşul birkaç görünümü kapsıyorsa her biri için ayrı sonuç kaydet. Göreli yönetim yollarının başına `/o/$orgId/c/$centerId` gelir.

<a id="yonetim"></a>

### Yönetici

<a id="panel-geçişi-kabulü"></a>

<details>
<summary><strong>Yönetici paneli · ortak görünümler</strong></summary>

- [ ] Menü ve üst çubuk
- [ ] Mobil menü
- [ ] Komut paleti
- [ ] Oturum yükleme diyaloğu
- [ ] Yetki ve kapsam hatası
- [ ] Bulunamayan sayfa

**Panel geçişi.** Aynı kapsamda sayfalar ve ayrıntılar arasında ileri veya geri giderken menü ve üst çubuk aynı DOM öğeleri olarak kalır. Yükleme ve hata içerik alanında gösterilir. Hesap, organizasyon ve merkez değişiminde erişim doğrulanır ve eski özel içerik gizlenir. Mobil menü gezinme başında kapanır ve hedef görünümün tıklama veya odağını engellemez. Oturum açılışında yükleme diyaloğu tek görünür durumdur. Komut paleti denetimi araç çubuğu hazır olduğunda açılır. [Panel düzeni](development.md#router-ve-query-veri-sahipliği) · [Tarayıcı regresyonu](../e2e/auth-spa-navigation.spec.ts)

</details>

<a id="ders-programi-cizim-uyumu"></a>

<details>
<summary><strong>Ders Programı</strong> · <code>schedule</code></summary>

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#program)

- [ ] **Yoğun haftada takvim hızı.** Haftada 98 seansla Hafta görünümüne geçiş, Seans ekle ve klavyeyle taşıma masaüstünde 62–75 ms işlemci işi oluşturuyor. 390 px genişlik ve 4 kat işlemci yavaşlatmasında ilk tepki 135–497 ms sürüyor. [D1 ve B1](#sayfa-akicilik-kontrolu) sınırlarını bu yoğunlukta sağla. Kullanıcı kararıyla bu aşım diğer görünüm satırlarını açık tutmaz. [Ölçüm](https://github.com/SXQHex/FtkSaaS/pull/733)

</details>

<details>
<summary><strong>Üyeler</strong> · <code>people</code></summary>

- [ ] Ana görünüm
- [ ] Üye özeti
- [ ] Üye davet et

</details>

<details>
<summary><strong>Genel Bakış</strong> · <code>overview</code></summary>

- [ ] Ana görünüm
- [ ] Bekleyen iş ayrıntısı
- [ ] İşlem onayı

</details>

<a id="uye-profili-cizim-uyumu"></a>

<details>
<summary><strong>Üye Profili</strong> · <code>people/$personId</code></summary>

- [ ] Ana görünüm
- [ ] Haklar
- [ ] Rezervasyon ve yoklama
- [ ] Ödemeler
- [ ] Kişi bilgilerini düzenle
- [ ] Disiplin düzenle
- [ ] Paket / hak tahsis et
- [ ] Paketi yenile
- [ ] Paketi değiştir
- [ ] Hakkı dondur
- [ ] Dondurmayı bitir
- [ ] Süreyi uzat
- [ ] Hakkı düzelt
- [ ] Negatif limit
- [ ] Hakkı sonlandır
- [ ] Üyeyi etkinleştir
- [ ] Üyeyi pasifleştir
- [ ] Rezervasyonu iptal et
- [ ] Planlanmış dondurmayı iptal et
- [ ] Tahsilat için kapsam seçimi
- [ ] Tahsilat al

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#uye)

- [ ] **Dolu görünümün kilidi.** [Haklar testinde](../e2e/auth-member-profile.spec.ts) özet kartlarının ve hak hareketlerinin dolu olduğu durumu [görsel kilitle](#kabul-kilit-testleri) koru. Mevcut hata örneğini de koru.

</details>

<details>
<summary><strong>Seans Detayı</strong> · <code>sessions/$sessionId</code></summary>

- [ ] Ana görünüm
- [ ] Katılımcılar
- [ ] Yoklama
- [ ] Bekleme listesi
- [ ] Katılımcı ayrıntısı diyaloğu
- [ ] Rezervasyon iptali
- [ ] Rezervasyon ekleme
- [ ] Bekleme listesine ekleme
- [ ] Bekleme listesi işlem onayı
- [ ] Seans teklifi
- [ ] Yoklama kapatma
- [ ] Düzeltme isteği
- [ ] Yoklama düzeltme onayı
- [ ] İşlem sonucunu kurtarma diyaloğu

</details>

<details>
<summary><strong>Adaylar</strong> · <code>leads</code></summary>

- [ ] Ana görünüm
- [ ] Pano
- [ ] Takipler
- [ ] Başvurular
- [ ] Liste
- [ ] Aday ekle
- [ ] Aday ayrıntısı
- [ ] Aday düzenle
- [ ] Kişi seçimi
- [ ] Deneme dersi
- [ ] Takip ekle
- [ ] Takibi tamamla
- [ ] Takibi ertele
- [ ] Başvuru incelemesi

</details>

<details>
<summary><strong>Finans</strong> · <code>finance</code></summary>

- [ ] Ana görünüm
- [ ] Hareketler
- [ ] Açık borçlar
- [ ] Alacaklar
- [ ] Üye finansı
- [ ] Tahsilat al
- [ ] Tahsilatı düzelt
- [ ] Ödeme yöntemini değiştir
- [ ] Satışı iade et
- [ ] Nakit iade
- [ ] Üye alacağını kullan
- [ ] Borcu düzelt
- [ ] Tahsilatı iptal et
- [ ] Etki onayı

</details>

<a id="hakedis"></a>

<details>
<summary><strong>Hakediş</strong> · <code>earnings</code></summary>

- [ ] Ana görünüm
- [ ] Eğitmenler
- [ ] Satırlar
- [ ] Ödemeler
- [ ] Ödeme kaydı
- [ ] Ödeme düzeltme

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#hakedis)

- [ ] **Yeni alanların görsel onayı.** [XREQ-093](../../../docs/requests.md#xreq-093) ile eklenen filtreli toplamları, süre, katılım ve hesap dökümünü, net ödeme, bağlı bakiye, kullanılmamış avans ve yönetim notunu karşılaştır. Tam avans ve bakiye aşımında farkın tamamı onaylanır. Değişken ücrette asgari hakediş alanını kontrol et. [Hakediş testi](../e2e/auth-earnings.spec.ts)
- [ ] **Hesap ve ödeme.** [WF14](../../../docs/workflows.md#wf14) kapsamında sayfa yenilenmeden yeni anlaşma güncel ücreti, geçmiş hakediş özgün sürümü göstermeli. Çoklu seçimde tam ve kısmi ödemeler seçim sırasından bağımsız olarak en eski hakedişten başlamalı. Ödeme ve düzeltme sonrası bakiyeyi ve sayfalanan satırları karşılaştır. [Seans teklifleri](../e2e/auth-instructor-offers.spec.ts)

</details>

<details>
<summary><strong>Paketler</strong> · <code>products</code></summary>

- [ ] Ana görünüm
- [ ] Ders sayılı paket ekle
- [ ] Süreli paket ekle
- [ ] Paket düzenle
- [ ] Sürüm geçmişi
- [ ] Satış ayrıntısı
- [ ] Taslak
- [ ] Yayın incelemesi
- [ ] Arşiv onayı

</details>

<details>
<summary><strong>Etkinlikler</strong> · <code>events</code></summary>

- [ ] Ana görünüm
- [ ] Etkinlik ekle

</details>

<details>
<summary><strong>Etkinlik Detayı</strong> · <code>events/$eventId</code></summary>

- [ ] Ana görünüm
- [ ] Katılımcılar
- [ ] Yoklama
- [ ] Düzenle
- [ ] Yayımla
- [ ] Yayından kaldır
- [ ] Etkinliği tamamla
- [ ] Etkinliği iptal et
- [ ] Katılımcı ekle
- [ ] Kaydı iptal et
- [ ] Ödemeyi incele
- [ ] Görev doğrulama
- [ ] İşlem sonucu diyaloğu
- [ ] Ödeme onayı

</details>

<details>
<summary><strong>Gelen kutusu</strong> · <code>/inbox</code></summary>

- [ ] Ana görünüm
- [ ] İleti ayrıntısı
- [ ] Toplu seçim
- [ ] Silme onayı

</details>

<details>
<summary><strong>Özel ders talepleri</strong> · <code>requests</code></summary>

- [ ] Ana görünüm
- [ ] Talep ayrıntısı
- [ ] Ret
- [ ] Alternatif önerisi
- [ ] Onay

</details>

<details>
<summary><strong>Otomasyon</strong> · <code>automation</code></summary>

- [ ] Ana görünüm
- [ ] Otomasyonlar
- [ ] Segmentler
- [ ] Son işler
- [ ] Otomasyon ekle
- [ ] Otomasyon düzenle
- [ ] Çalıştırma önizlemesi
- [ ] Segment ekle
- [ ] Segment düzenle
- [ ] Segment önizlemesi
- [ ] Segment silme onayı
- [ ] İş ayrıntısı
- [ ] Yeniden deneme onayı
- [ ] Otomasyon silme onayı
- [ ] Toplu yeniden deneme onayı

</details>

<details>
<summary><strong>Davetler ve Hesap Bağlantıları</strong> · <code>access</code></summary>

- [ ] Ana görünüm
- [ ] Davetler
- [ ] Hesap bağlantıları
- [ ] Daveti iptal et
- [ ] Hesap bağlantısını kaldır
- [ ] Daveti yeniden gönder
- [ ] Bağlama daveti gönder

</details>

<details>
<summary><strong>Kişileri birleştir</strong> · <code>people/merge</code></summary>

- [ ] Ana görünüm
- [ ] Kişi seçimi
- [ ] Birleştirme önizlemesi
- [ ] Farklı kişiler olarak işaretleme diyaloğu

</details>

<details>
<summary><strong>Raporlar</strong> · <code>reports</code></summary>

- [ ] Ana görünüm
- [ ] Özet
- [ ] Tahsilat ve borç
- [ ] Eğitmen ve adaylar
- [ ] Dosyalar
- [ ] Özel aralık
- [ ] Tahsilat ve borç → Üye
- [ ] Tahsilat ve borç → Eğitmen
- [ ] Tahsilat ve borç → Paket
- [ ] Dışa aktarma
- [ ] İçe aktarma
- [ ] İçe aktarma önizlemesi

</details>

<a id="studyo-dagilimi"></a>

<details>
<summary><strong>Stüdyo menüsünün yeni dağılımı</strong> · <code>instructors</code> · <code>rooms</code></summary>

30 Aralık 2026 kullanıcı kararı: Stüdyo ve Ayarlar sorumluluğa göre ayrılır, bu dağılım hedef çizimden bilerek farklıdır. Yeni sayfalar eskilerin yanında açılır. Eski sayfalar menüde 1Stüdyo, 1Belgeler ve 1Ayarlar adıyla kalır ve işlev karşılaştırması kabul edilmeden kaldırılmaz.

- [ ] Eğitmenler: liste, uygunluk, izinler, anlaşmalar
- [ ] Salonlar ve dersler: ders türleri, salonlar, salon uygunluğu, çalışma günleri ve tatiller
- [ ] Disiplinlerin Salonlar ve dersler sayfasına taşınması (organizasyon ve merkez yetkisi ayrılınca)
- [ ] Ekip, Organizasyon ve plan ile sadeleşen Ayarlar ([Ayarlar sırası](#ayarlar) gelince)
- [ ] **İşlev karşılaştırması.** Eski sayfalardaki her okuma, düğme, form ve hata durumunun yeni karşılığını kullanıcıyla doğrula. Eksik yoksa eski sayfaları kaldır, eski adresleri ve sayfa bağlantılarını yenilerine yönlendir. [Yeni sayfa testleri](../e2e/auth-studio-pages.spec.ts)

**30 Aralık karşılaştırması** (kod ve testler üzerinden, kullanıcı doğrulaması açık):

| Eski yer                                                                                        | Yeni yer                             | Sonuç                                                                                                           |
| ----------------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| 1Stüdyo · Eğitmenler, eğitmen ekleme, düzenleme ve yetki kaldırma, yarım kalan ekleme bildirimi | Eğitmenler                           | Aynı bileşen                                                                                                    |
| 1Stüdyo · Uygunluk                                                                              | Eğitmenler ve Salonlar ve dersler    | Aynı bileşen, kişi ve salon seçenekleri ayrıldı                                                                 |
| 1Stüdyo · Tatil ve İzinler                                                                      | İzinler, Çalışma günleri ve tatiller | Aynı bileşen, kişi izinleri ile merkez ve salon kapanışları ayrıldı                                             |
| 1Stüdyo · Anlaşmalar                                                                            | Eğitmenler                           | Aynı bileşen                                                                                                    |
| 1Stüdyo · Ders türleri, salonlar ve kurulum kartı                                               | Salonlar ve dersler                  | Aynı bileşen                                                                                                    |
| 1Ayarlar · Salonlar listesi ve planlı işlem sayısı                                              | Salonlar ve dersler                  | Var. Fark: yeni sayfada eğitmen, ders veya program okuması başarısızsa salonlar da açılmaz, Tekrar dene gerekir |
| 1Ayarlar · Merkez çalışma saatleri                                                              | Çalışma günleri ve tatiller          | Var. Merkez bilgisi okunamayınca düğmenin kaybolması düzeltildi                                                 |
| 1Ayarlar · Disiplinler                                                                          | Yok                                  | Ayarlar'da kalıyor, taşıma satırı açık                                                                          |
| 1Ayarlar · diğer sekmeler, 1Belgeler                                                            | Yok                                  | Eski sayfalarda kalıyor                                                                                         |

1Stüdyo kaldırılırken yenilenecek bağlantılar: yardım yanıtı, plan sınırı ekranındaki eğitmen, salon ve disiplin bağlantıları ile Ayarlar'daki iki “Stüdyo sayfasında yönetilir” metni.

</details>

<a id="studyo-kabulu"></a>

<details>
<summary><strong>Stüdyo</strong> · <code>studio</code></summary>

- [ ] Ana görünüm
- [ ] Eğitmenler
- [ ] Eğitmen ekle
- [ ] Eğitmen ayrıntısı
- [ ] Dersler ve salonlar
- [ ] Ders türü ekle
- [ ] Ders türü ayrıntısı
- [ ] Salon ekle
- [ ] Salon ayrıntısı
- [ ] Uygunluk
- [ ] Yeni dönem diyaloğu
- [ ] Tatil ve İzinler
- [ ] Tatil ekle
- [ ] Tatil ayrıntısı
- [ ] İzin kararı
- [ ] Anlaşmalar
- [ ] Anlaşma sürümü
- [ ] Kaynak durumu değişiklik onayı
- [ ] Yeni eğitmen için kişi oluşturma
- [ ] Eğitmen yetkisi kaldırma

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#studyo)

- [ ] **Görsel onay.** Kurulum kartı, beş sekme, eğitmen, ders türü, salon ve tatil ekleme ve ayrıntı panelleri ile anlaşma sürümünü kullanıcıya göster. Onaydan sonra [görsel kilitleri](#kabul-kilit-testleri) oluştur. [Sekme ve form testleri](../e2e/auth-studio.spec.ts)
- [ ] **Eğitmen.** Ad soyad, e-posta ve dersler ilk adımda zorunlu. Düzenlemede e-posta salt okunur. [Davetle seçilen derslerin](../../../docs/requests.md#xreq-112) kabulden sonra başka oturumda da atandığını doğrula. Ders atamalarını ve haftalık seans görevlerini ayır. Görev tek başına ders yetkisi vermez. [Davet testi](../e2e/auth-studio-enrollment.spec.ts)
- [ ] **Ders türü ve salon.** Disiplin adını ders türünde ve seansta göster. Süre, kontenjan ve salonu programdan, program yoksa süre ve salon önerilerini disiplinden doğrula. Tek seans ve seride önerileri ve elle girilen değeri karşılaştır. Ders–salon matrisi ve salonun Kullanım alanı kaldırılmış olmalı. [Program testleri](../e2e/auth-studio-resources.spec.ts)
- [ ] **Haftalık görünüm.** [Merkez haftasında başlayan seansları](../src/features/studio/studio-week.ts) say. İptal, etkinlik ve önceki haftadan taşanları dışarıda tut. Boş takvimi okuma hatasından ayır. Dönem ve yeni dönem aynı satırda kalır. Haftalık kartta tarih seçicisi olmaz, dönem tarihleri korunur. Salon ve birden çok saat aralığını kontrol et. Saatsiz açık gün ve haftalık uygunluk kaydı olmayan eğitmenin tüm günleri 00:00–24:00 sayılır. [WF03](../../../docs/workflows.md#wf03)
- [ ] **Tatil ve İzinler.** Kayıttan önce etkilenen seans ve rezervasyon sayılarını, güncel önizlemeyle iptali ve bildirim seçimini kontrol et. İzin onayı ve reddi gerekçe ister. Uygunluk, ücret sözleşmesi, yürürlük tarihi, haftalık tahmin ve belge durumu için [XREQ-111](../../../docs/requests.md#xreq-111) sınırlarını kullan. [WF02](../../../docs/workflows.md#wf02) · [WF14](../../../docs/workflows.md#wf14)

</details>

<a id="merkezler"></a>

<details>
<summary><strong>Merkezler</strong> · <code>centers</code></summary>

- [ ] Ana görünüm
- [ ] Merkezler
- [ ] Yöneticiler
- [ ] Politikalar
- [ ] Disiplinler
- [ ] Kişiler
- [ ] Başvurular
- [ ] Hesaplaşma
- [ ] Birleşik rapor
- [ ] Merkez ekle
- [ ] Birleştirme önerileri
- [ ] Hesaplaşma yetkisi
- [ ] Finans raporu
- [ ] Paket kapsamı
- [ ] Merkez ekleme onayı
- [ ] Hesaplaşma kararı
- [ ] Yetki değişikliği onayı

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#merkezler)

[Merkez, hesaplaşma ve rapor regresyonu](../e2e/auth-business-centers.spec.ts)

- [ ] Merkezler, Yöneticiler, Politikalar, Disiplinler, Kişiler, Başvurular, Hesaplaşma ve Birleşik rapor sekmelerini karşılaştır. Merkez ekle formunda zorunlu/isteğe bağlı alanları ve ilk yönetici seçimini doğrula.
- [ ] Organizasyon ile merkez yetkisini, politika mirası ve disiplin durumunu, kişi dizini ve başvurunun merkez kapsamını test et. [WF02](../../../docs/workflows.md#wf02)
- [ ] Hesaplaşmanın hareket, talep, yetki ve kararlarını, birleşik raporda kapsam ve toplamı yayımlanmış Business yetkilerine göre doğrula. [WF18](../../../docs/workflows.md#wf18)

</details>

<a id="belgeler-kabulu"></a>

<details>
<summary><strong>Belgeler</strong> · <code>documents</code></summary>

- [ ] Ana görünüm
- [ ] Belgeler
- [ ] Kabul durumu
- [ ] İçerik kataloğu
- [ ] İçerik penceresi
- [ ] Belge ayrıntısı
- [ ] Sürüm çekmecesi
- [ ] Yayın etkisi

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#belgeler)

- [ ] **Belge dizini.** [XREQ-101](../../../docs/requests.md#xreq-101) kapsamında belge başına ayrı istekleri kaldır. Kabul durumu belge sayısından bağımsız istek sayısıyla açılmalı, sayfalar arasında kişi ve belge çifti tekrarlanmamalı. Katalog sayfasını tek okumayla getir. WF00 dışında kalan dizin ve katalog çağrılarını `page_reads_get_v1` içine koyma. Sürüm, biçim ve taslak seçimlerini kaynaktan doğrula. Yayın önizlemesindeki üye sayısı yayın sonrası `pending_members` ile eşleşmeli. [WF11](../../../docs/workflows.md#wf11) · [Dizin testi](../e2e/auth-documents-directory.spec.ts) · [Yayın testi](../e2e/auth-belgeler.spec.ts)

</details>

<a id="denetim-kabulu"></a>

<details>
<summary><strong>Denetim</strong> · <code>audit</code></summary>

- [ ] Ana görünüm
- [ ] Denetim kaydı
- [ ] Kayıt ayrıntısı
- [ ] Reddedilen deneme
- [ ] İşlemler
- [ ] Dışa aktarma

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#denetim)

- [ ] **Sonradan eklenen alanların görsel onayı.** İşlemler araması, dışa aktarma kapsamı ve kayıt sayısı, ayrı Gerekçe satırı ve yeni iş türlerini karşılaştır. İşlem satırında başlık, konu, işlem numarası ve [sonuç cümlesini](../src/features/audit/audit-operation-rows.tsx) kontrol et. [XREQ-098](../../../docs/requests.md#xreq-098) · [Görsel test](../e2e/auth-denetim.spec.ts)
- [ ] **İki sekmenin ayrımı.** [Son kapsam kararına](../../../docs/workflows.md#xreq-104) göre İşlemler yalnız başlatıldıktan sonra kendi başına süren işleri gösterir. Önizleme, hakediş, iade ve paket yayını yalnız Denetim kaydında kalır. İlişkili iş bağlantısını, arama, dönem ve sonuç filtrelerini, listeyle eşleşen kartları ve yetkili alanları karşılaştır. [XREQ-095](../../../docs/requests.md#xreq-095) · [İş takibi testi](../e2e/auth-audit-native.spec.ts)

</details>

<a id="ayarlar"></a>
<a id="ekip-görsel-ve-native-kabulü"></a>

<details>
<summary><strong>Ayarlar</strong> · <code>settings</code></summary>

- [ ] Ana görünüm
- [ ] Genel
- [ ] Rezervasyon
- [ ] Politikalar
- [ ] Salonlar
- [ ] Bildirimler
- [ ] Şablonlar
- [ ] Yayın
- [ ] Ekip
- [ ] Plan
- [ ] Organizasyon
- [ ] Geçmiş
- [ ] Ekip → Kişiler
- [ ] Ekip → İzinler
- [ ] Kişi davet et
- [ ] Rolleri düzenle
- [ ] Rol kaldırma önizlemesi
- [ ] Stüdyo bilgileri
- [ ] Çalışma takvimi
- [ ] Politika düzenleme
- [ ] Disiplin düzenleme
- [ ] Şablon düzenleme
- [ ] Plan yükseltme
- [ ] Plan düşürme
- [ ] Dönem değişikliği
- [ ] Plan değişikliğini iptal etme
- [ ] Ödeme
- [ ] Fatura geçmişi
- [ ] Organizasyon işlemleri
- [ ] Değişiklik onayı
- [ ] Yayın ayarları
- [ ] Yayın onayı
- [ ] Takvim onayı
- [ ] Politika onayı
- [ ] Disiplin onayı
- [ ] Ödeme onayı
- [ ] Abonelik yenileme
- [ ] Vergi bilgisi onayı
- [ ] Organizasyon işlemi onayı

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#ayarlar) · [Yayın, politika ve yetki testi](../e2e/auth-settings-native.spec.ts)

- [ ] Genel, Rezervasyon, Politikalar, Salonlar, Bildirimler, Şablonlar, Yayın, Ekip, Plan, Organizasyon ve Geçmiş sekmelerini karşılaştır. Stüdyo bilgileri, marka önizlemesi, kurallar, etkin politika sürümleri ve salon sınırı alanlarını doğrula.
- [ ] **Eşli program şablonu.** Program hazırlık şablonu yalnız erkek ve kadın kontenjanını okuyup yazar. Lider ve takipçi kontenjanı taşıyan şablonu [ayar belgesi](../src/features/settings/settings-document.ts) kabul etmez. Şablonda iki kontenjanı ayrı göster, düzenle ve kaydederken koru.
- [ ] Bildirim seçenekleri, hatırlatma/sessiz saatler, şablon durumları, yayın bağlantısı ve başvuru onayı ayarlarında form durumlarını, plan sınırlarını, Kaydet/Vazgeç ve yetkili yeniden okumayı test et. [WF03](../../../docs/workflows.md#wf03) · [WF09](../../../docs/workflows.md#wf09) · [WF12](../../../docs/workflows.md#wf12)
- [ ] Plan ve kullanım göstergeleri, fatura/ödeme, organizasyon ve değişiklik geçmişinde görünen yetkili alanları ve eylemleri doğrula. Ekip için [ortak izinleri](../../../docs/requests.md#xreq-107) ve [sahibin atamasız yetkisini](../../../docs/requests.md#xreq-109) esas al. [WF02](../../../docs/workflows.md#wf02) · [WF13](../../../docs/workflows.md#wf13)

</details>

<a id="hesabim"></a>

<details>
<summary><strong>Hesabım</strong> · <code>/account</code></summary>

- [ ] Ana görünüm
- [ ] Profil
- [ ] Güvenlik
- [ ] Oturumlar
- [ ] E-posta değişikliği
- [ ] Parola değişikliği
- [ ] Google bağlantısı
- [ ] İki adımlı doğrulama kurulumu
- [ ] İki adımlı doğrulamayı kaldırma
- [ ] Oturum etiketi
- [ ] Diğer oturumları kapatma
- [ ] Hesap silme önizlemesi
- [ ] Silme onayı
- [ ] Stüdyo talebi
- [ ] Kuruluş onayı
- [ ] İlk merkez kurulumu

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#hesap)

[Profil, güvenlik ve oturum regresyonu](../e2e/auth-flow.spec.ts)

- [ ] Profil, Güvenlik ve Oturumlar sekmelerini, fotoğraf ve kişi alanları, takvim bağlantısı, görünüm tercihleri, doğrulama durumları, güvenlik geçmişi ve oturum satırlarıyla karşılaştır.
- [ ] Profil kaydet/vazgeç, parola/MFA, bağlantı kaldırma, oturum kapatma ve silme akışlarını kendi hesap kapsamında test et. [WF01](../../../docs/workflows.md#wf01) · [WF17](../../../docs/workflows.md#wf17)
  - E-posta değişikliği ayrı bir işlemdir. Güvenlik geçmişi olay türü ve zamanını, oturum zamanı son yenilemeyi gösterir. Parola değişiklik tarihi, olay cihazı ve IP için yayımlanmış alan yoksa değer üretme. Çizimdeki örnek giriş kartı kapsam dışıdır. Takvimlerde güncel yetkiyi, görünümde yayımlanmış tercihleri kullan.

[Stüdyo kurulumu](../design-reference/index.html#a-kurulum) · `/account`

- [ ] Üç adımın başlığı ve ilerlemesi, stüdyo bilgileri, salon/kapasite/ders türü, son özet, Geri, Sonra yaparım ve Devam durumlarını karşılaştır.
- [ ] İlk talep `studio_setup_open_v1` ile yalnız stüdyo adını gönderir. Aynı anahtarla kurtarma ve doğrulanmış talep sonucu korunur. Kuruluş ancak Platform onayı sonrası yetkili okumada görünür. İlk merkez adımları ad ve saat dilimini doğrular. Yazma sonrasında merkez gerçek kapsam sorgusuyla doğrulanınca ayarları açılır. Salon, kapasite ve disiplin için merkez yetkisi ayrıca gerekir. [WF02](../../../docs/workflows.md#wf02) · [WF17](../../../docs/workflows.md#wf17) · [Tarayıcı regresyonu](../e2e/auth-studio-setup.spec.ts)

</details>

<details>
<summary><strong>Yardım</strong> · <code>/help</code></summary>

- [ ] Ana görünüm
- [ ] Durum ekranları
- [ ] Plan sınırı diyaloğu

</details>

<a id="giris"></a>

### Platform, giriş ve hesap

<details>
<summary><strong>Platform</strong> · <code>/platform</code></summary>

- [ ] Ana görünüm
- [ ] Ödemeler
- [ ] Stüdyo talepleri
- [ ] Organizasyon oluştur
- [ ] Operatörler
- [ ] Plan satışı
- [ ] Organizasyon ayrıntısı
- [ ] Faturalar
- [ ] İşlem incelemesi
- [ ] Fatura onayı
- [ ] Organizasyon işlemi onayı

</details>

<a id="a-giris"></a>

<details>
<summary><strong>Giriş</strong> · <code>/login</code></summary>

- [ ] Ana görünüm

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-giris)

- [ ] Marka kabuğu, e-posta/parola alanları, parola kurtarma ve kayıt bağlantıları, Giriş yap ve Google eylemini karşılaştır.
- [ ] Başarılı ve hatalı giriş, bekleyen e-posta doğrulaması, sağlayıcı dönüşü ve gerekiyorsa MFA yönlendirmesini test et. [WF01](../../../docs/workflows.md#wf01)
  - Örnek hesap ve kod notu çizimin önizlemesine aittir. Hatalı parola ve doğrulanmamış adres native sonuçla ayrılır. Bekleyen doğrulama hesap okuması, posta gönderimi veya oturum açma başlatmaz. Google ve gerekli TOTP mevcut native yollarını kullanır. [Tarayıcı regresyonu](../e2e/auth-flow.spec.ts)

</details>

<a id="a-kayit"></a>

<details>
<summary><strong>Kayıt</strong> · <code>/signup</code></summary>

- [ ] Ana görünüm

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-kayit)

- [ ] Ad soyad, e-posta, parola gereksinimleri, kullanım şartları ve gizlilik onayı ile Hesap oluştur ve Giriş yap kontrollerini karşılaştır.
- [ ] Uygun ve mevcut e-posta ön denetimini, form hatalarını ve native doğrulama adımına geçişi test et. Başarı ve hata metnini dönen sonuçla doğrula. [WF01](../../../docs/workflows.md#wf01)
  - Başlık hesap açılmasını anlatır. Mevcut parola koşulu, parola tekrarı ve Google ile kayıt korunur. Çizimdeki kullanım şartları ve gizlilik onayı için hesap kaydı sırasında okunabilir sürüm ve kabul kaydı yayımlanmamıştır. Ön kontrol mevcut adres için kayıt oluşturmaz ve posta göndermez. [Kayıt sözleşmesi](../../../docs/settings.md#e-posta-parola-kayıt-tüketicisi)

</details>

<a id="a-dogrula"></a>

<details>
<summary><strong>E-posta doğrulama</strong> · <code>/verify-email</code></summary>

- [ ] Ana görünüm
- [ ] Doğrulama bekleniyor
- [ ] E-postan doğrulandı

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-dogrula)

- [ ] Bekleyen doğrulama ve E-postan doğrulandı görünümlerini, durum metnini, yeniden gönderme ve girişe dönüşü karşılaştır. Çizimdeki önizleme bağlantısının ürün karşılığını kaydet.
- [ ] Native dönüş, geçersiz veya süresi dolmuş bağlantı ve yeniden gönderme sonucunda doğru hesap, durum ve sonraki rotayı doğrula. [WF01](../../../docs/workflows.md#wf01)
  - Native doğrulama e-postadaki bağlantıyla tamamlanır. Sağlayıcı yeniden gönderme sınırını uygular. Çizimdeki 20 saniyelik sayaç önizlemeye aittir. Callback başarıda izinli hesap rotasını açar. Doğrulama sayfası aynı native oturumun güncel hesabındaki doğrulanmış e-postayı okuyabildiğinde E-postan doğrulandı görünümünü gösterir. [Callback sözleşmesi](../../../docs/client-integration.md#statik-spa-transportu) · [Tarayıcı regresyonu](../e2e/auth-flow.spec.ts)

</details>

<a id="a-parola"></a>

<details>
<summary><strong>Parola kurtarma</strong> · <code>/forgot-password</code></summary>

- [ ] Ana görünüm
- [ ] E-postanı kontrol et

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-parola)

- [ ] E-posta girişini, Bağlantı gönder, E-postanı kontrol et ve Girişe dön durumlarını karşılaştır. Çizimdeki önizleme bağlantısının ürün karşılığını kaydet.
- [ ] Sağlayıcı isteği, güvenli geri bildirim ve bağlantının izinli dönüş rotasını test et. Kayıtlı adres bilgisi için yayımlanan gizlilik davranışını koru. [WF01](../../../docs/workflows.md#wf01)
  - Ürün kayıtlı adresi açıklamayan yanıtı ve native 60 dakikalık bağlantı süresini gösterir. Yeni parola ekranı e-postadaki tek kullanımlık native bağlantıdan açılır. [Native kurtarma sözleşmesi](../../../docs/settings.md#parola-değişimi-ve-güvenlik-bildirimi) · [Tarayıcı regresyonu](../e2e/auth-recovery.spec.ts)

</details>

<a id="a-yeni-parola"></a>

<details>
<summary><strong>Yeni parola</strong> · <code>/reset-password</code></summary>

- [ ] Ana görünüm

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-yeni-parola)

- [ ] Yeni parola, tekrar, parola koşulları ve kaydetme durumlarını karşılaştır. Geçerli, uyuşmayan ve eksik alanlarda hata/odak davranışını test et.
- [ ] Geçerli, süresi dolmuş ve eksik kurtarma bağlamında native parola değişimi ve sonraki oturum/rota davranışını doğrula. [WF01](../../../docs/workflows.md#wf01)
  - Çizimdeki iki parola koşulu üründe yazarken güncellenen önerilerdir. Geçerli parola koşullarını native Auth uygular. Native kaydetme mevcut kurtarma oturumunu korur ve hesap aynı kullanıcı kapsamından yeniden okunur. Kurtarma oturumu sona ererse yeni bağlantı istenir. [Native parola sözleşmesi](../../../docs/settings.md#parola-değişimi-ve-güvenlik-bildirimi) · [Tarayıcı regresyonu](../e2e/auth-reset.spec.ts)

</details>

<a id="a-mfa"></a>

<details>
<summary><strong>İki adımlı doğrulama</strong> · <code>/mfa</code></summary>

- [ ] Ana görünüm

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-mfa)

- [ ] Kod alanını, Doğrula, Kurtarma kodu kullan ve Girişe dön eylemlerini karşılaştır. Kurtarma seçeneğinin yayımlanan karşılığını kaydet.
- [ ] Eksik, yanlış ve geçerli kod, varsa kurtarma yolu ve gerekli oturum güvenlik düzeyine ulaşınca izinli hedefe geçişi doğrula. [WF01](../../../docs/workflows.md#wf01) · [WF12](../../../docs/workflows.md#wf12)
  - Çizimdeki kurtarma kodu eylemi ve ekranı için yayımlanmış ürün desteği yoktur. Birden fazla doğrulanmış uygulaması olan hesapta uygulama seçimi açılır. Native doğrulama AAL2 düzeyine ulaştıktan sonra hesap yeniden okunur. Hesap okuma hatasında yeniden deneme yalnız bu okumayı tekrarlar. [Native TOTP sözleşmesi](../../../docs/settings.md#hesap-oturum-ve-totp-api-devri) · [Tarayıcı regresyonu](../e2e/auth-mfa.spec.ts)

</details>

<a id="a-davet"></a>

<details>
<summary><strong>Davet kabulü</strong> · <code>/invite</code></summary>

- [ ] Ana görünüm
- [ ] Parola belirleme
- [ ] Mevcut hesapla kabul
- [ ] Başka hesap uyarısı
- [ ] Kabul sonucu
- [ ] Eksik gereklilikler
- [ ] Kapalı davet bağlantısı

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-davet)

- [ ] Davet eden stüdyo ve rol, salt okunur e-posta, ilk hesap alanları, parola koşulları, şart onayı ve kabul eylemini karşılaştır.
- [ ] Alıcı kabul öncesinde stüdyoyu, merkezi, görevini ve davet adresini görür. Hesabı yoksa yalnız parola belirler, hesabı varsa giriş yapar. Başka hesapla açılan davet kabul edilmez. Aynı anahtarla kurtarma ve son kapsam okuması korunur. [WF04](../../../docs/workflows.md#wf04) · [Parola belirleme regresyonu](../e2e/auth-invitation-password.spec.ts) · [Kabul regresyonu](../e2e/auth-invitation.spec.ts)
- [ ] **Görsel onay.** Parola belirleme, eksik gereklilikler, hesabı olan alıcı, başka hesap uyarısı, kapalı bağlantı ve kabul sonucu için [altı görünümü](../e2e/auth-invitation-password.spec.ts) kullanıcıya göster.

</details>

<a id="a-davet-bitti"></a>

<details>
<summary><strong>Süresi dolan davet</strong> · <code>/invite/expired</code></summary>

- [ ] Ana görünüm

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-davet-bitti)

- [ ] Süre durumu, açıklama, Stüdyoya haber ver ve Girişe dön eylemini karşılaştır. Geçerlilik bilgisinin ve stüdyoya ulaşma eyleminin yayımlanan karşılığını doğrula.
- [ ] Süresi dolmuş, geri çekilmiş ve geçersiz bağlantılar `INVITATION_UNAVAILABLE` sonucunu paylaşır. Alıcıya kesin süre veya stüdyo için doğrulanmış bir iletişim eylemi dönmez. Yardım ekranı genel sonucu, doğru hesabı kontrol etme ve girişe dönüş eylemlerini gösterir. [WF04](../../../docs/workflows.md#wf04) · [Tarayıcı regresyonu](../e2e/auth-invitation-unavailable.spec.ts)

</details>

<a id="a-alan"></a>

<details>
<summary><strong>Stüdyo ve merkez seçimi</strong> · <code>/account/workspace</code></summary>

- [ ] Ana görünüm
- [ ] Stüdyo seçimi
- [ ] Merkez seçimi
- [ ] Erişimin yok

**Ek kabul koşulları** · [Hedef](../design-reference/index.html#a-alan)

- [ ] Stüdyo seçimi, merkez seçimi ve Erişimin yok görünümlerini, seçeneklerin durumunu, Devam et/Geri/Merkezi aç eylemlerini ve girişe dönüşü karşılaştır.
- [ ] Tek açık merkezde yönetici Genel Bakış’a gider. Birden çok seçenek varsa seçici açılır. Stüdyosuz, kurulumdaki veya aboneliği kapalı hesap Hesabım’da kalır. Canlı `platform_scope.organizations` yetkisi olan operatör her durumda seçiciden Platform’a erişir.
- [ ] Doğrudan Hesabım bağlantısını, eski bağlantıyı ve rol değişimini sınayarak seçimin yetki vermediğini doğrula. Seçimden sonra organizasyonu yeniden oku. Erişilemeyen merkezin yerine kendiliğinden başka merkez açılmamalı. [WF02](../../../docs/workflows.md#wf02) · [Kapsam testi](../e2e/auth-workspace.spec.ts) · [Operatör testi](../e2e/auth-platform.spec.ts)

</details>

<details>
<summary><strong>Hesap silme sonucu</strong> · <code>/account/deletion</code></summary>

- [ ] Ana görünüm
- [ ] Silme takibi
- [ ] Silme sonucu

**Ek kabul koşulları**

- [ ] **Frontend değerlendirmesi.** [XREQ-097](../../../docs/requests.md#xreq-097) için 14 günlük bekleme süresinde yeniden giriş, vazgeçme ve üyeliğin geri gelmesi akışını değerlendir. Değerlendirmeyi talep kaydına işle. [WF17](../../../docs/workflows.md#hesap-silme-kapanisi)

</details>

### Herkese açık sayfalar

<details>
<summary><strong>Ders programı</strong> · <code>/public/$slug/calendar</code></summary>

- [ ] Ana görünüm
- [ ] Etkinlik başvurusu

</details>

<details>
<summary><strong>Başvuru</strong> · <code>/public/$slug/apply</code></summary>

- [ ] Ana görünüm
- [ ] Güvenlik doğrulaması
- [ ] Başvuru sonucu

</details>

<details>
<summary><strong>Yayında olmayan sayfa</strong> · <code>/public/$slug/unavailable</code></summary>

- [ ] Ana görünüm

</details>

<a id="sayfa-akicilik-kontrolu"></a>

## Her görünümde A–F kontrolleri

Her görünümü aynı koşullarda düzeltmeden önce ve sonra ölç. İlk görünür tepkiyi, son verinin gelişini, istek sayısını ve içeriğin kaybolduğu süreyi kaydet. Uygulanamayan kontrolün gerekçesini belirt. Kapanan her görünüm için PR bağlantısını kabul kaydına ekle.

### İçerik kaybolmuyor

- **A1 · Sekmeye dönüş.** Sayfada 35 saniye bekle, başka sekmeye geçip dön. Mevcut içerik bir an bile silinmez. Kodda `isFetching` içerik gizlemek veya yükleniyor görünümü seçmek için kullanılmaz.
- **A2 · Filtre, arama, sayfa ve tarih değişimi.** Aynı kapsamda yeni sonuç gelene kadar eski satırlar soluk biçimde kalır. Tablo yüksekliği çökmez.
- **A3 · Kaydetme sonrası.** Liste boşalmaz. Kaydırma konumu, seçili satır, filtre ve açık sekme korunur.
- **A4 · Sayfaya geri dönüş.** Menüden daha önce açılmış sayfaya dönünce içerik 200 ms içinde görünür, yükleniyor görünümü çıkmaz. Tarayıcının geri ve ileri düğmelerindeki erişim denetimi bu maddenin dışındadır.

### Her işlem hemen tepki veriyor

- **B1 · Tıklama.** Her düğme, sekme, satır ve filtre 100 ms içinde görünür tepki verir. Kaydetme sürerken düğme bunu gösterir ve ikinci kez basılamaz.
- **B2 · Kısa bekleme.** 400 ms'den kısa süren okumada yükleniyor görünümü yanıp sönmez.
- **B3 · Yerleşim.** Yükleniyor görünümü gerçek içerikle aynı yeri kaplar. Veri gelince başlık, düğme ve satırlar kaymaz.
- **B4 · Bağımsız bölümler.** Yavaş veya hatalı bir bölüm diğerlerini bekletmez. Hata [geçici hata kuralına](development.md#minimum-sorgu-ile-doğruluk-kabulü) göre yalnız kendi bölümünde ve yineleme ikonuyla görünür.

### Yalnız gereken istek gidiyor

- **C1 · Tekrar.** Aynı işlem ve aynı parametreler tek açılışta bir kez istenir.
- **C2 · Bekleme zinciri.** Bir istek, yalnız öncekinin sonucuna ihtiyacı varsa bekler. Çalışma alanı hazır olduktan sonra art arda en çok iki adım olur. Fazlası sayfa kaydında gerekçelenir.
- **C3 · Açılmamış bölüm.** Açılmamış sekme, panel ve çekmece istek göndermez.
- **C4 · Tazelik.** `staleTime: 0`, `refetchOnMount: "always"` ve süreli yenileme yalnız gerekçesi varsa kalır. Salon, eğitmen, paket ve disiplin gibi seyrek değişen listeler sayfalar arasında aynı sorguyu paylaşır.
- **C5 · İptal.** Hızlı yazınca veya sayfadan çıkınca eski okuma iptal edilir. Geç gelen sonuç yenisinin üstüne yazmaz.
- **C6 · Reddedilen istek.** Normal açılışta 4xx veya 5xx dönen istek olmaz.

<a id="toplu-okuma"></a>

- **C7 · Toplu okuma.** Ağ kaydında ilk açılıştaki her izinli okumanın `page_reads_get_v1` içinde olduğunu doğrula. [WF00](../../../docs/workflows.md#wf00) gereği aynı anda hazır olan en çok 20 okumayı birleştir. Bağımlı okumaları sonuç geldikçe grupla. Yavaş okuma ilk görünümü geciktiriyorsa ayrı bir toplu isteğe taşı. [XREQ-114](../../../docs/requests.md#xreq-114) hedefi aşılırsa ölçümü ve gerekçeyi ekle. İzin listesi dışındaki işlemler, native Auth, yazmalar ve yazma sonrası zorunlu yeniden okuma bu kuralın dışındadır.

### Zayıf koşulda da akıcı

- **D1 · Yoğun veri.** Gerçekçi en kalabalık veride yazma, kaydırma ve sürükleme takılmaz. Etkileşim sırasında 50 ms'yi aşan işlemci işi oluşmaz.
- **D2 · Telefon ve yavaş ağ.** 390 px genişlik, Chrome "Slow 4G" ve 4 kat işlemci yavaşlatmasıyla A ve B maddeleri yeniden geçer. Süre sınırı yalnız B1 için aranır.

### Güvenlik korunuyor

- **E1 · Erişim kaybı.** Yetki reddi, çıkış, hesap değişimi ve merkez değişiminde eski içerik hemen gizlenir. A maddeleri bu kuralı gevşetmez.
- **E2 · Eski veriyle işlem.** Yenileme sürerken veya başarısızken başlatılan işlem kaynağı yeniden okur ya da başarılı yeniden okumaya kadar kapalı kalır. Eski içerik görünmeye devam eder.

### Kanıt

- **F1 · Test.** A1 ve E1 için yanıtı bekletilen tarayıcı testi bulunur. Düzeltilen diğer maddeler, eski kodda düşen bir testle korunur.
- **F2 · Ölçüm.** PR açıklamasında önceki ve sonraki dört ölçüm yan yana yazılır.

<a id="ortak-sayfa-kabul-kontrolu"></a>

## Görsel ve işlevsel kabul ölçütleri

**Envanter.** [Hedef HTML, CSS ve JS](development.md#hedef-çizimler) için kabuk, alt rota, sekme, panel, diyalog, çekmece ve görünürlük koşullarını rol, plan ve veri durumuyla eşleştir. Eksik rota veya karar ihtiyacını ilgili sayfaya yaz.

1. **İçerik.** Bölüm, kart, kontrol, sütun, satır türü ve alanları say. Etiket, ikon, sıra, ikinci satır, tarih, tutar ve eylemleri karşılaştır. Eksik ve fazla öğe sayısı sıfır olmalı. Her farklı öğe için kullanıcı kararı gerekir.
2. **Görünüm.** Aynı tarayıcı, CSS genişliği, rol, dil, saat dilimi, eşdeğer veri ve etkileşim durumuyla masaüstü ve mobilde açık ve koyu temayı karşılaştır. Konum, boyut, satır yüksekliği, boşluk, yazı, renk, çerçeve, köşe ve ikon hizasını ölç. Mobilde gizlenme, sarım, taşma ve kaydırmayı denetle.
3. **Davranış.** Gezinme, derin bağlantı, geri/ileri, açma ve kapatma, arama, filtre, sıralama, sayfalama, form doğrulama, kaydetme ve vazgeçmeyi sına. Yükleme, ilk kullanım, sonuç yok, yetki veya plan reddi, hata, bekleme, başarı ve kurtarma durumlarını kapsa.
4. **Veri ve yetki.** Alanları, sayaçları ve toplamları [iş akışı](../../../docs/workflows.md) ve [API eşlemesiyle](../../../docs/functions.md) doğrula. Kişi, merkez, organizasyon, rol ve plan için izinli ve reddedilen örnekleri sına. Yazma sonrası güncel kaynağı oku. Belirsiz sonuçta makbuz veya aynı işlem anahtarıyla tek yazma etkisini doğrula.
5. **Erişilebilirlik.** Klavye, dokunma, odak sırası, görünürlüğü ve geri dönüşü, erişilebilir ad, alan ve hata ilişkisi, tablo ve sekme rolleri ile kontrastı denetle. Açılan paneller ve hata durumlarında Axe çalıştır.
6. **Uygulama.** [Ortak bileşenleri](development.md#ortak-kaynaklar), semantik renkleri, mevcut Router, Query, Form ve Zod altyapısını kullan. React Aria Pagination ile URL veya sunucu imlecini koru. Ders Programı takvimi FullCalendar’dır.
7. **Kanıt.** Dört hedef ve uygulama önizlemesini push öncesi kullanıcıya onaylat. Her fark için görünüm, durum, tema, genişlik, öğe, hedef ve uygulama değerini kanıta bağla. Birim, Playwright, `pnpm check:frontend` ve `pnpm check:quality` sonuçlarını aynı adayda doğrula.

<a id="kabul-kilit-testleri"></a>
<a id="urun-yazi-tipi"></a>

**Görsel kilitler.** Karşılaştırmada aynı paketli Geist yazı tipini kullan. [Linux referanslarını](development.md#linux-gorsel-kilitleri) masaüstü Chromium (1440×900) ve mobil WebKit ile doğrula. `packages/ui` değişikliği [görsel kilidi](../e2e/lock-shot.ts) bozarsa kullanıcı kararı gerekir.

<a id="test-katmani-ayrimi"></a>

## Test katmanları ve CI süresi

- [ ] **Ölçüm.** [İki tam profilli PR matrisinin](../../../docs/ci-policy.md#ci-split--frontendbackend-kaynak-sınırı) ilk denemede bitişini aynı kapsamdaki [önceki başarılı koşularla](handover.md#frontend-12-aralik-kaynak-kaniti) karşılaştır. Kuyruk, en uzun tarayıcı işi ve toplam süreyi ayrı göster. Aday geri bildirimi hedefi 10–15 dakika.
- [ ] **Gecelik kapsam.** İlk zamanlanmış koşuda beş profilin tam test envanterini doğrula.
- [ ] **Kalan tekrarlar.** Taşınacak her doğrulamanın olumlu, olumsuz ve kurtarma senaryolarını ve hangi katmanda çalışacağını eşleştir. Giriş davranışını sınamayan senaryolarda izole oturum kullanılabilir. Gerçek giriş ve oturum regresyonlarını, cihaz, klavye, dokunma ve erişilebilirlik kapsamını koru.

---

<a id="router-query-birlesik"></a><a id="monorepo-geçişi"></a><a id="ortak-talep-kabulleri"></a><a id="xreq-078-istemci-uyumu"></a>
<a id="ekip-api-karsiliklari"></a><a id="ortak-durum-görünümleri-3"></a><a id="otomasyon-kabulu"></a><a id="otomasyon-karsilastirmasi"></a>
<a id="paketler-kabulu"></a><a id="seans-detayi-cizim-uyumu"></a><a id="yayinda-olmayan-sayfa-kabulu"></a>

[Geçmiş kabul kayıtları ve emekli ölçütler](todo.md#kabul-gecmisi)
