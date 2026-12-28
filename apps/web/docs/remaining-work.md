# Frontend açık işleri

[İş sırası](production-queue.md) · [Kaynak, CI ve ortam](handover.md) · [Teknik kurallar](development.md)

| Ne arıyorum?                       | İlgili bölüm                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Tüm ekranları etkileyen işler      | [Ortak açılış ve biçimlendirme](#ortak-acilis-isleri) · [Panel geçişi](#panel-geçişi-kabulü)                     |
| Bir sayfanın hız ve ağ kontrolleri | [Sayfa listesi](#sayfa-akicilik-sirasi) · [Ölçüm ve testler](#sayfa-akicilik-kontrolu)                           |
| Görsel veya işlevsel kabul         | [Yönetim](#yonetim) · [Eğitmen](#egitmen) · [Üye](#uye) · [Giriş ve hesap](#giris) · [Ayarlar ve Ekip](#ayarlar) |
| Test tekrarı ve koşu süresi        | [Test katmanları ve CI](#test-katmani-ayrimi)                                                                    |

**Kapanış.** Uygulamayı, ilgili olumlu ve olumsuz testleri, son kaynak SHA’sını ve [zorunlu CI kanıtını](../../../docs/ci-policy.md) doğrula. Görsel onay, otomatik test ve gerçek ortam kabulünü ayrı değerlendir. Sentetik veri yalnız test ettiği davranışı kanıtlar.

Kapanan maddeyi kaldır. Son madde kapanınca başlığı da kaldır ve kanıtı [geçmiş dizinine](todo.md#kabul-gecmisi) sabit bağlantıyla ekle. Yeni sorunları gözlenen davranış, tekrar adımları ve beklenen sonuçla ayrı ayrı kaydet.

<a id="ortak-acilis-isleri"></a>

## Ortak açılış ve biçimlendirme

Korumalı ekranların ortak okumaları için [WF00](../../../docs/workflows.md#wf00) ve [XREQ-114](../../../docs/requests.md#xreq-114) geçerlidir. Ekran başına istek hedefleri talep kaydındadır.

- [ ] **G1 · Ortak açılış.** Hesap, organizasyon, merkez, kullanıcı ayarları ve gerekiyorsa aboneliği, adreste organizasyon varsa tek istekte, yoksa en çok iki istekte getir. [Taşıma katmanındaki](../src/lib/backend-read-transport.ts) ayrı Data API denemesini ve ardından aynı liste için ikinci Edge isteğini [istemci kararına](../../../docs/client-integration.md) göre kaldır. Normal açılışta merkez listesi bir kez istenir ve 403 oluşmaz.
- [ ] **G2 · Hesap doğrulaması.** Aynı yanıttaki hesap beklenen hesap değilse veya hesap okuması herhangi bir nedenle başarısızsa diğer sonuçlar kullanılmaz, gösterilmez ve önbelleğe yazılmaz. Hesap ya da organizasyon değişince önceki kapsamın yanıtı atılır.
- [ ] **G3 · Saat dilimi.** Hesabın saat dilimi tercihi ortak açılışla birlikte gelir. Tarihli ekranlar bu tercih için ek bir adım beklemez.
- [ ] **G4 · Kısmi hata.** Toplu istekte bir okumanın reddi veya hatası yalnız kendi bölümünde görünür. Hesap okuması bu kuralın istisnasıdır, G2 uygulanır. Normal açılışta `TEMPORARY_FAILURE` görülürse istek bölünür.
- [ ] **G5 · Ölçüm.** Aynı gezinti önce ve sonra ölçülür. İstek sayısı, ilk içeriğin ve son verinin geliş süresi yan yana yazılır. Süresi uzayan ekranda birleştirme yeniden değerlendirilir.
- [ ] **G6 · Hata sonrası deneme.** Bütün ekran okumaları [geçici hata kuralını](development.md#minimum-sorgu-ile-doğruluk-kabulü) ortak bir tanımdan kullanır. Kabul için bütün katmanların toplamında bir otomatik deneme, korunan içerik ve satır sonunda kırmızı yineleme ikonu gerekir. `readTogether` içindeki ayrı yineleme kaldırılır. Testler geçici hatada içeriğin kaldığını, aynı okumanın en çok iki kez istendiğini, güncel veri gerektiren işlemin kapalı kaldığını ve yetki reddinde içeriğin hemen gizlendiğini doğrular.
- [ ] **G7 · Bir kez oku.** Ortak açılış verisi [tazelik kuralına](development.md#minimum-sorgu-ile-doğruluk-kabulü) uyar. İlk açılıştan sonraki 5 dakikada on sayfa arasında gezinince bu okumalar için yeni istek gitmez ve sayfa onları beklemez. Testler süre dolunca arka planda tek yenilemeyi, yetki reddi ve rol değişiminde hemen yeniden okumayı, hesap değişiminde eski verinin gizlendiğini doğrular.
- [ ] **G8 · Tarih, saat ve para.** Bütün ekranlar [ortak gösterim ve giriş kuralına](development.md#tarih-saat-ve-tutar-görünümü) geçer. Sayfalardaki doğrudan biçimleyiciler, elle yazılmış dil ve bölge kodları, ayrı "bugün" ve hafta hesapları kaldırılır. i18next dili Hesabım'daki İçerik dili tercihinden, tercih otomatikse tarayıcıdan alır. Ortak yardımcılar dışında doğrudan biçimleyici veya `tr-TR` gibi bir dil ve bölge kodu yazılınca lint hata verir. Testlerde dil tarayıcı ayarından gelir, her teste ayrıca yazılmaz.
  - Saat dilimini ortak yardımcı belirler. Sayfalardaki merkez saatine dönüşleri kaldır. Merkez saati yalnız seri ve kapanış günü gibi merkez kurallarında kalır.
  - Ders Programı, Etkinlikler ve Stüdyo kapanışında UTC dönüşümünü ortak yardımcıda birleştir. İleri ve geri saat geçişlerini koru.
  - Sayı ve yüzdeyi ortak yardımcıyla biçimlendir. Stüdyo’da Türkçe oran `%12` görünmeli.
  - İşletme mahsup listesinde günü UTC metninden kesmeden hesap saat diliminde göster.
  - Finans’ta `,00` kısmını koru. Hakediş ortalamasını tam liraya yuvarlama.
  - Sıralama ve aramada Türkçe harf kurallarını koru, dili i18next’ten al.

### Panel geçişi kabulü

- [ ] **Yönetici, Eğitmen ve Üye paneli.** Aynı kapsamda sayfalar ve detaylar arası ileri/geri geçişte menü ve üst çubuk aynı DOM öğeleri olarak kalır. Yükleme ve hata içerik alanında gösterilir. Hesap, organizasyon ve merkez değişiminde erişim doğrulanır ve eski özel içerik gizlenir. Mobil menü gezinme başında kapanır ve hedef görünümün tıklama veya odağını engellemez. Oturum açılışında yükleme diyaloğu tek görünür durumdur. Komut paleti denetimi araç çubuğu hazır olduğunda açılır. [Panel düzeni](development.md#router-ve-query-veri-sahipliği) · [Tarayıcı regresyonu](../e2e/auth-spa-navigation.spec.ts)

<a id="sayfa-akicilik-sirasi"></a>

## Sayfa bazında akıcılık

Bu kutular yalnız [A–F kontrollerini](#sayfa-akicilik-kontrolu) izler. Bağlantılı sayfalarda ayrıca görsel veya işlevsel kabul bekleniyor.

Göreli yönetim yollarının başına `/o/$orgId/c/$centerId` gelir.

**Yönetim ve stüdyo**

- [ ] [Ders Programı](#ders-programi-cizim-uyumu) · `schedule`
- [ ] Üyeler · `people`
- [ ] Genel Bakış · `overview`
- [ ] [Üye Profili](#uye-profili-cizim-uyumu) · `people/$personId`
- [ ] Seans Detayı · `sessions/$sessionId`
- [ ] Adaylar · `leads`
- [ ] Finans · `finance`
- [ ] [Hakediş](#hakedis) · `earnings`
- [ ] Paketler · `products`
- [ ] Etkinlikler · `events`
- [ ] Etkinlik Detayı · `events/$eventId`
- [ ] Gelen kutusu · `/inbox`
- [ ] Özel ders talepleri · `requests`
- [ ] Otomasyon · `automation`
- [ ] Davetler ve Hesap Bağlantıları · `access`
- [ ] Kişileri birleştir · `people/merge`
- [ ] Raporlar · `reports`
- [ ] [Stüdyo](#studyo-kabulu) · `studio`
- [ ] [Merkezler](#merkezler) · `centers`
- [ ] [Belgeler](#belgeler-kabulu) · `documents`
- [ ] [Denetim](#denetim-kabulu) · `audit`
- [ ] [Ayarlar](#ayarlar) · `settings`
- [ ] [Hesabım](#hesabim) · `/account`
- [ ] Yardım · `/help`
- [ ] Platform · `/platform`

**Eğitmen**

- [ ] [Bugün](#egt-bugun) · `/instructor/today`
- [ ] [Programım](#egt-program) · `/instructor/schedule`
- [ ] [Seans yoklaması](#egt-seans) · `/instructor/sessions/$sessionId`
- [ ] [Hakedişim](#egt-hakedis) · `/instructor/earnings`

**Üye**

- [ ] [Dersler](#m-dersler) · `/member/classes`
- [ ] [Rezervasyonlarım](#m-rez) · `/member/reservations`
- [ ] [Haklarım](#m-haklarim) · `/member/entitlements`
- [ ] [Özel ders](#m-ozel) · `/member/private-lessons`
- [ ] [Bildirimler](#m-bildirim) · `/inbox?view=member`
- [ ] [Hesabım](#m-hesap) · `/member/account`

**Giriş ve hesap**

- [ ] [Giriş](#a-giris) · `/login`
- [ ] [Kayıt](#a-kayit) · `/signup`
- [ ] [E-posta doğrulama](#a-dogrula) · `/verify-email`
- [ ] [Parola kurtarma](#a-parola) · `/forgot-password`
- [ ] [Yeni parola](#a-yeni-parola) · `/reset-password`
- [ ] [İki adımlı doğrulama](#a-mfa) · `/mfa`
- [ ] [Davet kabulü](#a-davet) · `/invite`
- [ ] [Süresi dolan davet](#a-davet-bitti) · `/invite/expired`
- [ ] [Stüdyo ve merkez seçimi](#a-alan) · `/account/workspace`
- [ ] Hesap silme sonucu · `/account/deletion`

**Herkese açık**

- [ ] Ders programı · `/public/$slug/calendar`
- [ ] Başvuru · `/public/$slug/apply`
- [ ] Yayında olmayan sayfa · `/public/$slug/unavailable`

<a id="sayfa-akicilik-kontrolu"></a>

### Akıcılık ölçümü ve testler

Her sekme, panel ve çekmeceyi aynı koşullarda düzeltmeden önce ve sonra ölç. İlk görünür tepkiyi, son verinin gelişini, istek sayısını ve içeriğin kaybolduğu süreyi kaydet. Uygulanamayan kontrolün gerekçesini belirt. Tüm görünümler geçtiğinde PR bağlantısını kabul kaydına ekle.

#### İçerik kaybolmuyor

- **A1 · Sekmeye dönüş.** Sayfada 35 saniye bekle, başka sekmeye geçip dön. Mevcut içerik bir an bile silinmez. Kodda `isFetching` içerik gizlemek veya yükleniyor görünümü seçmek için kullanılmaz.
- **A2 · Filtre, arama, sayfa ve tarih değişimi.** Aynı kapsamda yeni sonuç gelene kadar eski satırlar soluk biçimde kalır. Tablo yüksekliği çökmez.
- **A3 · Kaydetme sonrası.** Liste boşalmaz. Kaydırma konumu, seçili satır, filtre ve açık sekme korunur.
- **A4 · Sayfaya geri dönüş.** Menüden daha önce açılmış sayfaya dönünce içerik 200 ms içinde görünür, yükleniyor görünümü çıkmaz. Tarayıcının geri ve ileri düğmelerindeki erişim denetimi bu maddenin dışındadır.

#### Her işlem hemen tepki veriyor

- **B1 · Tıklama.** Her düğme, sekme, satır ve filtre 100 ms içinde görünür tepki verir. Kaydetme sürerken düğme bunu gösterir ve ikinci kez basılamaz.
- **B2 · Kısa bekleme.** 400 ms'den kısa süren okumada yükleniyor görünümü yanıp sönmez.
- **B3 · Yerleşim.** Yükleniyor görünümü gerçek içerikle aynı yeri kaplar. Veri gelince başlık, düğme ve satırlar kaymaz.
- **B4 · Bağımsız bölümler.** Yavaş veya hatalı bir bölüm diğerlerini bekletmez. Hata [geçici hata kuralına](development.md#minimum-sorgu-ile-doğruluk-kabulü) göre yalnız kendi bölümünde ve yineleme ikonuyla görünür.

#### Yalnız gereken istek gidiyor

- **C1 · Tekrar.** Aynı işlem ve aynı parametreler tek açılışta bir kez istenir.
- **C2 · Bekleme zinciri.** Bir istek, yalnız öncekinin sonucuna ihtiyacı varsa bekler. Çalışma alanı hazır olduktan sonra art arda en çok iki adım olur. Fazlası sayfa kaydında gerekçelenir.
- **C3 · Açılmamış bölüm.** Açılmamış sekme, panel ve çekmece istek göndermez.
- **C4 · Tazelik.** `staleTime: 0`, `refetchOnMount: "always"` ve süreli yenileme yalnız gerekçesi varsa kalır. Salon, eğitmen, paket ve disiplin gibi seyrek değişen listeler sayfalar arasında aynı sorguyu paylaşır.
- **C5 · İptal.** Hızlı yazınca veya sayfadan çıkınca eski okuma iptal edilir. Geç gelen sonuç yenisinin üstüne yazmaz.
- **C6 · Reddedilen istek.** Normal açılışta 4xx veya 5xx dönen istek olmaz.
- **C7 · Toplu okuma.** Aynı anda başlayan izinli okumalar [tek istekte](../src/lib/page-reads.ts) gider ve istek sayısı [ekranın hedefini](../../../docs/requests.md#xreq-114) aşmaz. Yavaş bir okuma ilk görünümü ayrı isteklere göre geciktiriyorsa toplu istekten ayrılır. İstek sayısı hedefi bu ayrımı engellemez, aşan ekranın ölçümü ve gerekçesi yazılır.

#### Zayıf koşulda da akıcı

- **D1 · Yoğun veri.** Gerçekçi en kalabalık veride yazma, kaydırma ve sürükleme takılmaz. Etkileşim sırasında 50 ms'yi aşan işlemci işi oluşmaz.
- **D2 · Telefon ve yavaş ağ.** 390 px genişlik, Chrome "Slow 4G" ve 4 kat işlemci yavaşlatmasıyla A ve B maddeleri yeniden geçer. Süre sınırı yalnız B1 için aranır.

#### Güvenlik korunuyor

- **E1 · Erişim kaybı.** Yetki reddi, çıkış, hesap değişimi ve merkez değişiminde eski içerik hemen gizlenir. A maddeleri bu kuralı gevşetmez.
- **E2 · Eski veriyle işlem.** Yenileme sürerken veya başarısızken başlatılan işlem kaynağı yeniden okur ya da başarılı yeniden okumaya kadar kapalı kalır. Eski içerik görünmeye devam eder.

#### Kanıt

- **F1 · Test.** A1 ve E1 için yanıtı bekletilen tarayıcı testi bulunur. Düzeltilen diğer maddeler, eski kodda düşen bir testle korunur.
- **F2 · Ölçüm.** PR açıklamasında önceki ve sonraki dört ölçüm yan yana yazılır.

<a id="hedef-cizim-uyumu"></a>
<a id="kalan-sayfalar"></a>

## Sayfa kabulleri

[Ortak kabul ölçütlerini](#ortak-sayfa-kabul-kontrolu) yalnız değişen veya onay bekleyen kapsama uygula. Bir API alanı eksikse [talep kaydına](../../../docs/requests.md) bağla.

<a id="yonetim"></a>

### Yönetim ve stüdyo

<a id="studyo-kabulu"></a>

#### [Stüdyo](../design-reference/index.html#studyo)

- [ ] **Görsel onay.** Kurulum kartı, beş sekme, eğitmen, ders türü, salon ve tatil ekleme ve ayrıntı panelleri ile anlaşma sürümünü kullanıcıya göster. Onaydan sonra [görsel kilitleri](#kabul-kilit-testleri) oluştur. [Sekme ve form testleri](../e2e/auth-studio.spec.ts)
- [ ] **Eğitmen.** Ad soyad, e-posta ve dersler ilk adımda zorunlu. Düzenlemede e-posta salt okunur. [Davetle seçilen derslerin](../../../docs/requests.md#xreq-112) kabulden sonra başka oturumda da atandığını doğrula. Ders atamalarını ve haftalık seans görevlerini ayır. Görev tek başına ders yetkisi vermez. [Davet testi](../e2e/auth-studio-enrollment.spec.ts)
- [ ] **Ders türü ve salon.** Disiplin adını ders türünde ve seansta göster. Süre, kontenjan ve salonu programdan, program yoksa süre ve salon önerilerini disiplinden doğrula. Tek seans ve seride önerileri ve elle girilen değeri karşılaştır. Ders–salon matrisi ve salonun Kullanım alanı kaldırılmış olmalı. [Program testleri](../e2e/auth-studio-resources.spec.ts)
- [ ] **Haftalık görünüm.** [Merkez haftasında başlayan seansları](../src/features/studio/studio-week.ts) say. İptal, etkinlik ve önceki haftadan taşanları dışarıda tut. Boş takvimi okuma hatasından ayır. Dönem ve yeni dönem aynı satırda kalır. Haftalık kartta tarih seçicisi olmaz, dönem tarihleri korunur. Salon ve birden çok saat aralığını kontrol et. Saatsiz açık gün ve haftalık uygunluk kaydı olmayan eğitmenin tüm günleri 00:00–24:00 sayılır. [WF03](../../../docs/workflows.md#wf03)
- [ ] **Tatil ve İzinler.** Kayıttan önce etkilenen seans ve rezervasyon sayılarını, güncel önizlemeyle iptali ve bildirim seçimini kontrol et. İzin onayı ve reddi gerekçe ister. Uygunluk, ücret sözleşmesi, yürürlük tarihi, haftalık tahmin ve belge durumu için [XREQ-111](../../../docs/requests.md#xreq-111) sınırlarını kullan. [WF02](../../../docs/workflows.md#wf02) · [WF14](../../../docs/workflows.md#wf14)

<a id="ders-programi-cizim-uyumu"></a>

#### Ders Programı

- [ ] **Haftalık seri.** [XREQ-113](../../../docs/requests.md#xreq-113) için sözleşme kararı bekleniyor. Bugün [WF03](../../../docs/workflows.md#wf03) seri günlerini merkez saatinde yorumlar. Karardan sonra farklı hesap ve merkez dilimlerinde önizleme, kayıt, seri değişikliği ve yeniden okumayı karşılaştır. Yaz/kış geçişleri farklı günlerdeyse her oluşumun UTC anını doğrula.
- [ ] **Seans kartları.** [XREQ-090](../../../docs/requests.md#xreq-090) kapsamında geçmiş ve yaklaşan seansların güncellenen kart, özet ve panelleri için görsel onayı tamamla. Geçmişte soluk kart, salt okunur özet, seri bilgisi ve yoklama geçişini kontrol et. Yaklaşan seansta taşıma imlecini, Enter ve Shift+ok kısayollarını, sabit grup üye panelini, düzenleme ve iptal sırasını karşılaştır. [Program testi](../e2e/auth-schedule.spec.ts) · [Yoklama geçişi](../e2e/auth-session-detail.spec.ts)

<a id="hakedis"></a>

#### [Hakediş](../design-reference/index.html#hakedis)

- [ ] **Yeni alanların görsel onayı.** [XREQ-093](../../../docs/requests.md#xreq-093) ile eklenen filtreli toplamları, süre, katılım ve hesap dökümünü, net ödeme, bağlı bakiye, kullanılmamış avans ve yönetim notunu karşılaştır. Tam avans ve bakiye aşımında farkın tamamı onaylanır. Değişken ücrette asgari hakediş alanını kontrol et. [Hakediş testi](../e2e/auth-earnings.spec.ts)
- [ ] **Hesap ve ödeme.** [WF14](../../../docs/workflows.md#wf14) kapsamında sayfa yenilenmeden yeni anlaşma güncel ücreti, geçmiş hakediş özgün sürümü göstermeli. Çoklu seçimde tam ve kısmi ödemeler seçim sırasından bağımsız olarak en eski hakedişten başlamalı. Ödeme ve düzeltme sonrası bakiyeyi ve sayfalanan satırları karşılaştır. [Seans teklifleri](../e2e/auth-instructor-offers.spec.ts)

<a id="belgeler-kabulu"></a>

#### [Belgeler](../design-reference/index.html#belgeler)

- [ ] **Toplu okuma.** [XREQ-101](../../../docs/requests.md#xreq-101) kapsamında belge başına ayrı istekleri kaldır. Kabul durumu belge sayısından bağımsız istek sayısıyla açılmalı, sayfalar arasında kişi ve belge çifti tekrarlanmamalı. Katalog sayfasını tek okumayla getir. Sürüm, biçim ve taslak seçimlerini kaynaktan doğrula. Yayın önizlemesindeki üye sayısı yayın sonrası `pending_members` ile eşleşmeli. [WF11](../../../docs/workflows.md#wf11) · [Dizin testi](../e2e/auth-documents-directory.spec.ts) · [Yayın testi](../e2e/auth-belgeler.spec.ts)

<a id="denetim-kabulu"></a>

#### [Denetim](../design-reference/index.html#denetim)

- [ ] **Sonradan eklenen alanların görsel onayı.** İşlemler araması, dışa aktarma kapsamı ve kayıt sayısı, ayrı Gerekçe satırı ve yeni iş türlerini karşılaştır. İşlem satırında başlık, konu, işlem numarası ve [sonuç cümlesini](../src/features/audit/audit-operation-rows.tsx) kontrol et. [XREQ-098](../../../docs/requests.md#xreq-098) · [Görsel test](../e2e/auth-denetim.spec.ts)
- [ ] **İki sekmenin ayrımı.** [Son kapsam kararına](../../../docs/workflows.md#xreq-104) göre İşlemler yalnız başlatıldıktan sonra kendi başına süren işleri gösterir. Önizleme, hakediş, iade ve paket yayını yalnız Denetim kaydında kalır. İlişkili iş bağlantısını, arama, dönem ve sonuç filtrelerini, listeyle eşleşen kartları ve yetkili alanları karşılaştır. [XREQ-095](../../../docs/requests.md#xreq-095) · [İş takibi testi](../e2e/auth-audit-native.spec.ts)

<a id="merkezler"></a>

#### [Merkezler](../design-reference/index.html#merkezler) · `centers`

[Merkez, hesaplaşma ve rapor regresyonu](../e2e/auth-business-centers.spec.ts)

- [ ] Merkezler, Yöneticiler, Politikalar, Disiplinler, Kişiler, Başvurular, Hesaplaşma ve Birleşik rapor sekmelerini karşılaştır. Merkez ekle formunda zorunlu/isteğe bağlı alanları ve ilk yönetici seçimini doğrula.
- [ ] Organizasyon ile merkez yetkisini, politika mirası ve disiplin durumunu, kişi dizini ve başvurunun merkez kapsamını test et. [WF02](../../../docs/workflows.md#wf02)
- [ ] Hesaplaşmanın hareket, talep, yetki ve kararlarını, birleşik raporda kapsam ve toplamı yayımlanmış Business yetkilerine göre doğrula. [WF18](../../../docs/workflows.md#wf18)

<a id="uye-profili-cizim-uyumu"></a>

#### Üye Profili

- [ ] **Dolu görünümün kilidi.** [Haklar testinde](../e2e/auth-member-profile.spec.ts) özet kartlarının ve hak hareketlerinin dolu olduğu durumu [görsel kilitle](#kabul-kilit-testleri) koru. Mevcut hata örneğini de koru.

<a id="hesabim"></a>

#### [Hesabım](../design-reference/index.html#hesap) · `/account`

[Profil, güvenlik ve oturum regresyonu](../e2e/auth-flow.spec.ts)

- [ ] Profil, Güvenlik ve Oturumlar sekmelerini, fotoğraf ve kişi alanları, takvim bağlantısı, görünüm tercihleri, doğrulama durumları, güvenlik geçmişi ve oturum satırlarıyla karşılaştır.
- [ ] Profil kaydet/vazgeç, parola/MFA, bağlantı kaldırma, oturum kapatma ve silme akışlarını kendi hesap kapsamında test et. [WF01](../../../docs/workflows.md#wf01) · [WF17](../../../docs/workflows.md#wf17)
  - E-posta değişikliği ayrı bir işlemdir. Güvenlik geçmişi olay türü ve zamanını, oturum zamanı son yenilemeyi gösterir. Parola değişiklik tarihi, olay cihazı ve IP için yayımlanmış alan yoksa değer üretme. Çizimdeki örnek giriş kartı kapsam dışıdır. Takvimlerde güncel yetkiyi, görünümde yayımlanmış tercihleri kullan.

<a id="egitmen"></a>

### Eğitmen

<a id="egt-bugun"></a>

#### [Bugün](../design-reference/index.html#egt-bugun) · `/instructor/today`

- [ ] Bugünkü seanslar ve haftanın sonraki seansları bölümlerini, seans satırı bilgilerini, durumları, boş listeleri ve Haftalık programım bağlantısını karşılaştır.
- [ ] Hesap saat diliminde gün ayrımını, etkin dile göre hafta sınırını ve yalnız yetkili atamalara ait seansların doğru ayrıntıya açılmasını doğrula. [WF03](../../../docs/workflows.md#wf03)
  - Seans grupları ve takvim sorgusu [hesap saat dilimini](development.md#tarih-saat-ve-tutar-görünümü) kullanır. Durum ve eylemler merkezin yoklama penceresine ve güncel okumaya bağlıdır. [Tarayıcı regresyonu](../e2e/auth-instructor-flows.spec.ts)

<a id="egt-program"></a>

#### [Programım](../design-reference/index.html#egt-program) · `/instructor/schedule`

- [ ] Hafta başlığı, gün sırası, önceki/sonraki ve Bu hafta eylemleri, seans kartları, boş gün ve mobil kaydırmayı karşılaştır.
- [ ] Türkçede Pazartesi ve `en-US` dilinde Pazar başlangıcını, okunan tarih aralığını ve yetkili seans ayrıntısı geçişini test et. [WF03](../../../docs/workflows.md#wf03)
  - Program gün grupları, saat ve ayrılmış yer sayısı seçili merkezin atanmış seanslarından gelir. Ajanda hedef görünüm olarak açılır. Hafta görünümü aynı yetkili seansları gösterir. Seçilen hafta URL’de tutulur. Programdan açılan seansın geri eylemi aynı haftaya döner. [Tarayıcı regresyonu](../e2e/auth-instructor-flows.spec.ts)

<a id="egt-seans"></a>

#### [Seans yoklaması](../design-reference/index.html#egt-seans) · `/instructor/sessions/$sessionId`

- [ ] Geri bağlantısı, seans özeti, durum rozetleri, fiilî başlangıç/gerekçe, yoklama satırları ve durumuna bağlı eylemleri karşılaştır.
- [ ] Yetkili eğitmen/asistan için zaman penceresini, başlatma, işaretleme, kapatma ve düzeltme isteğini doğrula. Kapalı yoklama ve sonuçlanan düzeltme isteğindeki izinli görünümü test et. [WF07](../../../docs/workflows.md#wf07)
  - Başlatmada gün, fiilî saat ve gerçek gerekçe ayrı doğrulanır. İşaretler kullanıcı kaydedince yazılır. Atanmış asistan pencere içinde başlatır ve işaretler. Kapatma yetkisi atanmış eğitmendedir. Düzeltme isteği yalnız atanmış eğitmende ve kapanış revizyonu başına bir kez açıktır. Talep sonucu, yoklamaya uygulanmış bir düzeltmeden ayrı okunur. [Tarayıcı regresyonu](../e2e/auth-instructor-flows.spec.ts)

<a id="egt-hakedis"></a>

#### [Hakedişim](../design-reference/index.html#egt-hakedis) · `/instructor/earnings`

- [ ] Dönem seçimi, hakediş/ödenen/kalan göstergeleri, Seans satırları ve Ödemeler sekmeleri ile tarih, hesap, durum, tutar ve not alanlarını karşılaştır.
- [ ] Kendi kayıtlarıyla sınırlı dönem okumasını, kapatılmış seans ve ödeme/düzeltme bilgisini, boş dönem ve toplamları doğrula. [WF14](../../../docs/workflows.md#wf14)
  - Hakediş ve ödeme dönemleri ayrı okunur. Tutar ve kalan para birimine göre yayımlanmış toplamdan gelir. Güncel net ödeme ve kullanılmamış avans gösterilir. Yönetim notu eğitmenin kendi hesap okumasına dahil edilmez. Tarihsel seans başlığı, süre, katılan sayısı ve anlaşma sürümü yalnız dönen kayıttan gösterilir. [Tarayıcı regresyonu](../e2e/auth-instructor-earnings.spec.ts)

<a id="uye"></a>

### Üye

<a id="m-dersler"></a>

#### [Dersler](../design-reference/index.html#m-dersler) · `/member/classes`

- [ ] Hafta gezinmesi ve gün grupları, sıradaki ders, rezervasyon kuralı notu ve ders satırındaki saat, eğitmen, salon, durum ve eylemleri karşılaştır.
- [ ] Türkçe ve `en-US` hafta sınırlarını, kayıt, bekleme sırası ve yer teklifi durumlarını test et. Hak, borç, belge, zaman ve kapasite engellerini güncel yetkili sonuçla doğrula. [WF06](../../../docs/workflows.md#wf06) · [WF19](../../../docs/workflows.md#wf19)
  - Hafta başlangıcı etkin arayüz dilinden, yerel sınırlar [hesap saat diliminden](development.md#tarih-saat-ve-tutar-görünümü) gelir. Sıradaki ders, yetkili üye özeti ve eşleşen takvim kaydıyla gösterilir. Sayfanın altındaki kural notu her dersin güncel veya rezervasyona sabitlenmiş koşullarına yönlendirir. Genel bir saat veya gün eşiği varsayılmaz. [Tarayıcı regresyonu](../e2e/auth-member-classes.spec.ts)

<a id="m-rez"></a>

#### [Rezervasyonlarım](../design-reference/index.html#m-rez) · `/member/reservations`

- [ ] Yaklaşan, Bekleme listesi ve Geçmiş bölümlerindeki satır sırasını, tarih ve durumları, sıra/teklif bilgisini ve boş bölüm bağlantılarını karşılaştır.
- [ ] Kendi kayıtlarıyla sınırlı iptal, teklif kabul/ret ve sıradan ayrılma akışlarını, geç iptal etkisi, teklif süresi ve sonuç sonrası güncel hak/rezervasyon okumasıyla doğrula. [WF06](../../../docs/workflows.md#wf06) · [WF19](../../../docs/workflows.md#wf19)
  - Yaklaşan, Bekleme listesi ve Geçmiş ayrı yetkili kaynaklardan okunur. Yaklaşan boşsa Derslere göz at bağlantısı görünür. Hedefteki sıra numarası mevcut üye kaydında paylaşılmıyorsa bilinmiyor durumu gösterilir. Aktif teklifin süresi native zamanla değerlendirilir. [Tarayıcı regresyonu](../e2e/auth-own-reservations.spec.ts) · [Bekleme listesi](../e2e/auth-own-waitlist.spec.ts)

<a id="m-haklarim"></a>

#### [Haklarım](../design-reference/index.html#m-haklarim) · `/member/entitlements`

- [ ] Paket adı/sürümü, kullanılabilir ve toplam hak, süre, ayrılmış/kullanılmış hak ve ödeme satırlarının gösterimini karşılaştır. Süreli hak, biten hak ve boş paket durumlarını ayrı kontrol et.
- [ ] Hak, ödeme ve varsa açık borcu kendi merkezindeki yetkili sonuçtan doğrula. Para birimini, tarih ve tutar biçimini ve sayfa geçişinde güncel toplamları test et. [WF05](../../../docs/workflows.md#wf05) · [WF08](../../../docs/workflows.md#wf08)
  - Paket etiketi satın alınan sürümün yerleşik adıdır. Kullanılabilir hakkın yanında yayımlanmış başlangıç kredisi gösterilir. Süreli hakta geçerlilik ve varsa kota görünür. Hedefteki ödeme yöntemi ve satış açıklaması için doğrulanabilir üye alanı eksik. Para birimi ve paket seçimleri yetkili kaynaktaki birden çok değer için açıktır. [Tarayıcı regresyonu](../e2e/auth-own-entitlements.spec.ts)

<a id="m-ozel"></a>

#### [Özel ders](../design-reference/index.html#m-ozel) · `/member/private-lessons`

- [ ] Yeni talep, talep çekmecesindeki alanlar, istenen zaman ve yanıt satırları ile bekleyen, alternatif, onay, ret ve geri çekme durumlarını karşılaştır.
- [ ] Talep oluşturma, alternatif yanıtlama ve geri çekmeyi kendi kayıtları, tarih/pencere ve belge sınırlarıyla test et. Kesin rezervasyon sonucunu merkez onayından sonra doğrula. [WF06](../../../docs/workflows.md#wf06)
  - Yeni talep mevcut disiplin ve isteğe bağlı eğitmen kataloğunu kullanır. Öğrenci alternatif kabul edebilir veya talebini geri çekebilir. Ayrı öğrenci ret işlemi yayımlanmamış. Nihai rezervasyon ve belge kapısı yetkili merkez onayıyla değerlendirilir. [Tarayıcı regresyonu](../e2e/auth-own-private-lessons.spec.ts)

<a id="m-bildirim"></a>

#### [Bildirimler](../design-reference/index.html#m-bildirim) · `/inbox?view=member`

- [ ] Üye kabuğu, liste boş durumu, okundu ve okunmadı satırları, zaman/özet, Tümünü okundu yap ve ilişkili eylem bağlantısını karşılaştır.
- [ ] Bildirimin kendi alıcı kapsamını, açılan hedefin güncel durumunu ve okundu sonrası sayaç/listenin yenilenmesini doğrula. [WF11](../../../docs/workflows.md#wf11)
  - Üye listesi tarih, okunmamış işareti, özet ve varsa native e-posta teslimat durumunu gösterir. Satır sonundaki Aç eylemi önce yetkili ayrıntıyı, ilişkili eylem ise güncel native hedefi açar. Arama, süzgeç ve toplu seçim araçları listenin altında bulunur. [Tarayıcı regresyonu](../e2e/auth-inbox.spec.ts)

<a id="m-hesap"></a>

#### [Hesabım](../design-reference/index.html#m-hesap) · `/member/account`

- [ ] Kişi bilgileri, Belgeler, Takvimime ekle, Bildirim tercihlerim ve Hesabı sil kartlarını ve görünen gezinme eylemlerini karşılaştır.
- [ ] Ad, telefon ve e-posta düzenlemeyi, gerektiğinde yeni e-posta doğrulamasını, belge kabulü, takvim bağlantısı ve bildirim tercihlerini kendi hesap kapsamında doğrula. Silme ve çıkış koşullarını test et. [WF01](../../../docs/workflows.md#wf01) · [WF11](../../../docs/workflows.md#wf11) · [WF12](../../../docs/workflows.md#wf12) · [WF17](../../../docs/workflows.md#wf17)
  - Görünen ad ve doğrulanmamış telefon mevcut profil alanlarıdır. E-posta için ayrı değişiklik ve sağlayıcı onayı vardır. Takvim bağlantısı, tercih ve silme eylemleri mevcut yetki, önizleme ve yeniden okuma akışlarını kullanır. Birden çok kapsam varsa kapsam seçicileri açıktır. Çıkış mevcut native oturumu kapatır. [Tarayıcı regresyonu](../e2e/auth-member-account.spec.ts)

<a id="giris"></a>

### Giriş ve hesap

<a id="a-giris"></a>

#### [Giriş](../design-reference/index.html#a-giris) · `/login`

- [ ] Marka kabuğu, e-posta/parola alanları, parola kurtarma ve kayıt bağlantıları, Giriş yap ve Google eylemini karşılaştır.
- [ ] Başarılı ve hatalı giriş, bekleyen e-posta doğrulaması, sağlayıcı dönüşü ve gerekiyorsa MFA yönlendirmesini test et. [WF01](../../../docs/workflows.md#wf01)
  - Örnek hesap ve kod notu çizimin önizlemesine aittir. Hatalı parola ve doğrulanmamış adres native sonuçla ayrılır. Bekleyen doğrulama hesap okuması, posta gönderimi veya oturum açma başlatmaz. Google ve gerekli TOTP mevcut native yollarını kullanır. [Tarayıcı regresyonu](../e2e/auth-flow.spec.ts)

<a id="a-kayit"></a>

#### [Kayıt](../design-reference/index.html#a-kayit) · `/signup`

- [ ] Ad soyad, e-posta, parola gereksinimleri, kullanım şartları ve gizlilik onayı ile Hesap oluştur ve Giriş yap kontrollerini karşılaştır.
- [ ] Uygun ve mevcut e-posta ön denetimini, form hatalarını ve native doğrulama adımına geçişi test et. Başarı ve hata metnini dönen sonuçla doğrula. [WF01](../../../docs/workflows.md#wf01)
  - Başlık hesap açılmasını anlatır. Mevcut parola koşulu, parola tekrarı ve Google ile kayıt korunur. Çizimdeki kullanım şartları ve gizlilik onayı için hesap kaydı sırasında okunabilir sürüm ve kabul kaydı yayımlanmamıştır. Ön kontrol mevcut adres için kayıt oluşturmaz ve posta göndermez. [Kayıt sözleşmesi](../../../docs/settings.md#e-posta-parola-kayıt-tüketicisi)

<a id="a-dogrula"></a>

#### [E-posta doğrulama](../design-reference/index.html#a-dogrula) · `/verify-email`

- [ ] Bekleyen doğrulama ve E-postan doğrulandı görünümlerini, durum metnini, yeniden gönderme ve girişe dönüşü karşılaştır. Çizimdeki önizleme bağlantısının ürün karşılığını kaydet.
- [ ] Native dönüş, geçersiz veya süresi dolmuş bağlantı ve yeniden gönderme sonucunda doğru hesap, durum ve sonraki rotayı doğrula. [WF01](../../../docs/workflows.md#wf01)
  - Native doğrulama e-postadaki bağlantıyla tamamlanır. Sağlayıcı yeniden gönderme sınırını uygular. Çizimdeki 20 saniyelik sayaç önizlemeye aittir. Callback başarıda izinli hesap rotasını açar. Doğrulama sayfası aynı native oturumun güncel hesabındaki doğrulanmış e-postayı okuyabildiğinde E-postan doğrulandı görünümünü gösterir. [Callback sözleşmesi](../../../docs/client-integration.md#statik-spa-transportu) · [Tarayıcı regresyonu](../e2e/auth-flow.spec.ts)

<a id="a-parola"></a>

#### [Parola kurtarma](../design-reference/index.html#a-parola) · `/forgot-password`

- [ ] E-posta girişini, Bağlantı gönder, E-postanı kontrol et ve Girişe dön durumlarını karşılaştır. Çizimdeki önizleme bağlantısının ürün karşılığını kaydet.
- [ ] Sağlayıcı isteği, güvenli geri bildirim ve bağlantının izinli dönüş rotasını test et. Kayıtlı adres bilgisi için yayımlanan gizlilik davranışını koru. [WF01](../../../docs/workflows.md#wf01)
  - Ürün kayıtlı adresi açıklamayan yanıtı ve native 60 dakikalık bağlantı süresini gösterir. Yeni parola ekranı e-postadaki tek kullanımlık native bağlantıdan açılır. [Native kurtarma sözleşmesi](../../../docs/settings.md#parola-değişimi-ve-güvenlik-bildirimi) · [Tarayıcı regresyonu](../e2e/auth-recovery.spec.ts)

<a id="a-yeni-parola"></a>

#### [Yeni parola](../design-reference/index.html#a-yeni-parola) · `/reset-password`

- [ ] Yeni parola, tekrar, parola koşulları ve kaydetme durumlarını karşılaştır. Geçerli, uyuşmayan ve eksik alanlarda hata/odak davranışını test et.
- [ ] Geçerli, süresi dolmuş ve eksik kurtarma bağlamında native parola değişimi ve sonraki oturum/rota davranışını doğrula. [WF01](../../../docs/workflows.md#wf01)
  - Çizimdeki iki parola koşulu üründe yazarken güncellenen önerilerdir. Geçerli parola koşullarını native Auth uygular. Native kaydetme mevcut kurtarma oturumunu korur ve hesap aynı kullanıcı kapsamından yeniden okunur. Kurtarma oturumu sona ererse yeni bağlantı istenir. [Native parola sözleşmesi](../../../docs/settings.md#parola-değişimi-ve-güvenlik-bildirimi) · [Tarayıcı regresyonu](../e2e/auth-reset.spec.ts)

<a id="a-mfa"></a>

#### [İki adımlı doğrulama](../design-reference/index.html#a-mfa) · `/mfa`

- [ ] Kod alanını, Doğrula, Kurtarma kodu kullan ve Girişe dön eylemlerini karşılaştır. Kurtarma seçeneğinin yayımlanan karşılığını kaydet.
- [ ] Eksik, yanlış ve geçerli kod, varsa kurtarma yolu ve gerekli oturum güvenlik düzeyine ulaşınca izinli hedefe geçişi doğrula. [WF01](../../../docs/workflows.md#wf01) · [WF12](../../../docs/workflows.md#wf12)
  - Çizimdeki kurtarma kodu eylemi ve ekranı için yayımlanmış ürün desteği yoktur. Birden fazla doğrulanmış uygulaması olan hesapta uygulama seçimi açılır. Native doğrulama AAL2 düzeyine ulaştıktan sonra hesap yeniden okunur. Hesap okuma hatasında yeniden deneme yalnız bu okumayı tekrarlar. [Native TOTP sözleşmesi](../../../docs/settings.md#hesap-oturum-ve-totp-api-devri) · [Tarayıcı regresyonu](../e2e/auth-mfa.spec.ts)

#### [Stüdyo kurulumu](../design-reference/index.html#a-kurulum) · `/account`

- [ ] Üç adımın başlığı ve ilerlemesi, stüdyo bilgileri, salon/kapasite/ders türü, son özet, Geri, Sonra yaparım ve Devam durumlarını karşılaştır.
- [ ] İlk talep `studio_setup_open_v1` ile yalnız stüdyo adını gönderir. Aynı anahtarla kurtarma ve doğrulanmış talep sonucu korunur. Kuruluş ancak Platform onayı sonrası yetkili okumada görünür. İlk merkez adımları ad ve saat dilimini doğrular. Yazma sonrasında merkez gerçek kapsam sorgusuyla doğrulanınca ayarları açılır. Salon, kapasite ve disiplin için merkez yetkisi ayrıca gerekir. [WF02](../../../docs/workflows.md#wf02) · [WF17](../../../docs/workflows.md#wf17) · [Tarayıcı regresyonu](../e2e/auth-studio-setup.spec.ts)

<a id="a-davet"></a>

#### [Davet kabulü](../design-reference/index.html#a-davet) · `/invite`

- [ ] Davet eden stüdyo ve rol, salt okunur e-posta, ilk hesap alanları, parola koşulları, şart onayı ve kabul eylemini karşılaştır.
- [ ] Alıcı kabul öncesinde stüdyoyu, merkezi, görevini ve davet adresini görür. Hesabı yoksa yalnız parola belirler, hesabı varsa giriş yapar. Başka hesapla açılan davet kabul edilmez. Aynı anahtarla kurtarma ve son kapsam okuması korunur. [WF04](../../../docs/workflows.md#wf04) · [Parola belirleme regresyonu](../e2e/auth-invitation-password.spec.ts) · [Kabul regresyonu](../e2e/auth-invitation.spec.ts)
- [ ] **Görsel onay.** Parola belirleme, eksik gereklilikler, hesabı olan alıcı, başka hesap uyarısı, kapalı bağlantı ve kabul sonucu için [altı görünümü](../e2e/auth-invitation-password.spec.ts) kullanıcıya göster.

<a id="a-davet-bitti"></a>

#### [Süresi dolan davet](../design-reference/index.html#a-davet-bitti) · `/invite/expired`

- [ ] Süre durumu, açıklama, Stüdyoya haber ver ve Girişe dön eylemini karşılaştır. Geçerlilik bilgisinin ve stüdyoya ulaşma eyleminin yayımlanan karşılığını doğrula.
- [ ] Süresi dolmuş, geri çekilmiş ve geçersiz bağlantılar `INVITATION_UNAVAILABLE` sonucunu paylaşır. Alıcıya kesin süre veya stüdyo için doğrulanmış bir iletişim eylemi dönmez. Yardım ekranı genel sonucu, doğru hesabı kontrol etme ve girişe dönüş eylemlerini gösterir. [WF04](../../../docs/workflows.md#wf04) · [Tarayıcı regresyonu](../e2e/auth-invitation-unavailable.spec.ts)

<a id="a-alan"></a>

#### [Stüdyo ve merkez seçimi](../design-reference/index.html#a-alan) · `/account/workspace`

- [ ] Stüdyo seçimi, merkez seçimi ve Erişimin yok görünümlerini, seçeneklerin durumunu, Devam et/Geri/Merkezi aç eylemlerini ve girişe dönüşü karşılaştır.
- [ ] Tek açık merkezde yönetici Genel Bakış’a, eğitmen Bugün’e, üye Dersler’e gider. Birden çok seçenek varsa seçici açılır. Stüdyosuz, kurulumdaki veya aboneliği kapalı hesap Hesabım’da kalır. Canlı `platform_scope.organizations` yetkisi olan operatör her durumda seçiciden Platform’a erişir.
- [ ] Doğrudan Hesabım bağlantısını, eski bağlantıyı ve rol değişimini sınayarak seçimin yetki vermediğini doğrula. Seçimden sonra organizasyonu yeniden oku. Erişilemeyen merkezin yerine kendiliğinden başka merkez açılmamalı. [WF02](../../../docs/workflows.md#wf02) · [Kapsam testi](../e2e/auth-workspace.spec.ts) · [Operatör testi](../e2e/auth-platform.spec.ts)

#### Hesap silme talebi

- [ ] **Frontend değerlendirmesi.** [XREQ-097](../../../docs/requests.md#xreq-097) için 14 günlük bekleme süresinde yeniden giriş, vazgeçme ve üyeliğin geri gelmesi akışını değerlendir. Değerlendirmeyi talep kaydına işle. [WF17](../../../docs/workflows.md#hesap-silme-kapanisi)

<a id="ayarlar"></a>

### Ayarlar ve Ekip

<a id="ekip-görsel-ve-native-kabulü"></a>

[Hedef](../design-reference/index.html#ayarlar) · [Yayın, politika ve yetki testi](../e2e/auth-settings-native.spec.ts)

- [ ] Genel, Rezervasyon, Politikalar, Salonlar, Bildirimler, Şablonlar, Yayın, Ekip, Plan, Organizasyon ve Geçmiş sekmelerini karşılaştır. Stüdyo bilgileri, marka önizlemesi, kurallar, etkin politika sürümleri ve salon sınırı alanlarını doğrula.
- [ ] Bildirim seçenekleri, hatırlatma/sessiz saatler, şablon durumları, yayın bağlantısı ve başvuru onayı ayarlarında form durumlarını, plan sınırlarını, Kaydet/Vazgeç ve yetkili yeniden okumayı test et. [WF03](../../../docs/workflows.md#wf03) · [WF09](../../../docs/workflows.md#wf09) · [WF12](../../../docs/workflows.md#wf12)
- [ ] Plan ve kullanım göstergeleri, fatura/ödeme, organizasyon ve değişiklik geçmişinde görünen yetkili alanları ve eylemleri doğrula. Ekip için [ortak izinleri](../../../docs/requests.md#xreq-107) ve [sahibin atamasız yetkisini](../../../docs/requests.md#xreq-109) esas al. [WF02](../../../docs/workflows.md#wf02) · [WF13](../../../docs/workflows.md#wf13)

<a id="ortak-sayfa-kabul-kontrolu"></a>

## Sayfa kabul ölçütleri

- [ ] **Envanter.** [Hedef HTML, CSS ve JS](development.md#hedef-çizimler) için kabuk, alt rota, sekme, panel, diyalog, çekmece ve görünürlük koşullarını rol, plan ve veri durumuyla eşleştir. Eksik rota veya karar ihtiyacını ilgili sayfaya yaz.

1. **İçerik.** Bölüm, kart, kontrol, sütun, satır türü ve alanları say. Etiket, ikon, sıra, ikinci satır, tarih, tutar ve eylemleri karşılaştır. Eksik ve fazla öğe sayısı sıfır olmalı. Her farklı öğe için kullanıcı kararı gerekir.
2. **Görünüm.** Aynı tarayıcı, CSS genişliği, rol, dil, saat dilimi, eşdeğer veri ve etkileşim durumuyla masaüstü ve mobilde açık ve koyu temayı karşılaştır. Konum, boyut, satır yüksekliği, boşluk, yazı, renk, çerçeve, köşe ve ikon hizasını ölç. Mobilde gizlenme, sarım, taşma ve kaydırmayı denetle.
3. **Davranış.** Gezinme, derin bağlantı, geri/ileri, açma ve kapatma, arama, filtre, sıralama, sayfalama, form doğrulama, kaydetme ve vazgeçmeyi sına. Yükleme, ilk kullanım, sonuç yok, yetki veya plan reddi, hata, bekleme, başarı ve kurtarma durumlarını kapsa.
4. **Veri ve yetki.** Alanları, sayaçları ve toplamları [iş akışı](../../../docs/workflows.md) ve [API eşlemesiyle](../../../docs/functions.md) doğrula. Kişi, merkez, organizasyon, rol ve plan için izinli ve reddedilen örnekleri sına. Yazma sonrası güncel kaynağı oku. Belirsiz sonuçta makbuz veya aynı işlem anahtarıyla tek yazma etkisini doğrula.
5. **Erişilebilirlik.** Klavye, dokunma, odak sırası, görünürlüğü ve geri dönüşü, erişilebilir ad, alan ve hata ilişkisi, tablo ve sekme rolleri ile kontrastı denetle. Açılan paneller ve hata durumlarında Axe çalıştır.
6. **Uygulama.** [Ortak bileşenleri](development.md#ortak-kaynaklar), semantik renkleri, mevcut Router, Query, Form ve Zod altyapısını kullan. React Aria Pagination ile URL veya sunucu imlecini koru. Ders Programı takvimi FullCalendar’dır.
7. **Kanıt.** Dört hedef ve uygulama önizlemesini push öncesi kullanıcıya onaylat. Her fark için sayfa, sekme veya panel, durum, tema, genişlik, öğe, hedef ve uygulama değerini kanıta bağla. Birim, Playwright, `pnpm check:frontend` ve `pnpm check:quality` sonuçlarını aynı adayda doğrula.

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
