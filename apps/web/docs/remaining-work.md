# Frontend açık işler ve kabul ölçütleri

**Tek görev ve kabul sahibi.** Bu belge frontend açık işlerini ve kaynak bağlı kapanış ölçütlerini tutar. Birleşen uygulamalar için sayfa durumunda kaynak bağlantısı bulunur. [Yürütme sırası](production-queue.md) · [Mimari gerekçeler](development.md#router--query-birleşik-veri-yaşam-döngüsü) · [Kaynak, CI ve ortam devri](handover.md) · [Önceki teslim tarihçesi](https://github.com/SXQHex/FtkSaaS/blob/8a5efbb0c14ea259246ca9d07f1fb92948007557/apps/web/docs/todo.md)

**Kaynak denetimi.** Cache incelemesi 23 Kasım 2026'da `main` `823605a9c1d6b35c5ecc7a5dd1711da78fdbbf40` üzerinde başladı ve 24 Kasım 2026'da doğrulandı. Güncel kaynak kanıtı [devir kaydında](handover.md). **Sistem:** Native Supabase Auth + Edge; Vite/React + TanStack Router/Query. Eski “Aşama 1/2” bölünmesi kaldırıldı; tek uçtan uca veri yaşam döngüsü kabulü yapılacak.

**Kapanış kuralı:** Her `[ ]` ancak düzeltme + ilgili olumlu/olumsuz test + tam son kaynak ve zorunlu CI kanıtıyla `[x]` yapılır. Mock runtime/provider/hosted kabulünün yerine geçmez. `CONSTRAINTS.md`/CI politikası gevşetilemez. Başarılı önceki PR yeni davranış için otomatik kanıt değildir.

<a id="sayfa-akicilik-kontrolu"></a>

## Sayfa akıcılık kontrol listesi

Bu liste her sayfaya aynı sırayla, tek tek uygulanır. Amaç hantallık hissini gidermektir. Görsel ve işlevsel kabul [ortak sayfa kabul kontrolünde](#ortak-sayfa-kabul-kontrolu), veri okuma kuralları [geliştirme rehberinde](development.md#minimum-sorgu-ile-doğruluk-kabulü) kalır.

Önce [ortak işler](#ortak-acilis-isleri) bir kez yapılır, sonra maddeler sayfalara uygulanır.

**Nasıl uygulanır**

1. Sayfayı bütün sekmeleri, yan panelleri ve çekmeceleriyle aç. Kontrolleri her birinde yap.
2. Düzeltmeden önce ölç: ilk görünür tepki, son verinin gelişi, istek sayısı ve içeriğin kaybolduğu süre.
3. Kalan maddeleri düzelt, aynı koşulda yeniden ölç.
4. Bütün maddeler geçince [sayfa sırasındaki](#sayfa-akicilik-sirasi) kutuyu işaretle, yanına PR bağlantısını ekle. Sayfada karşılığı olmayan maddeyi gerekçesiyle "yok" yaz.

<a id="ortak-acilis-isleri"></a>

### Sayfalardan önce: ortak işler

Bu işler bütün korumalı ekranları etkiler ve bir kez yapılır. Talep, ekran başına hedef istek sayısı ve sınırlar [XREQ-114](../../../docs/requests.md#xreq-114), toplu okuma kuralları [WF00](../../../docs/workflows.md#wf00) sahibindedir.

- [ ] **G1 · Ortak açılış.** Hesap, organizasyon, merkez, kullanıcı ayarları ve abonelik okumaları art arda beklemez. Adreste organizasyon varsa tek istekte, yoksa en çok iki istekte gelir. Merkez listesinin ayrı Data API denemesi ve Edge'e ikinci isteği [taşıma katmanından](../src/lib/backend-read-transport.ts) kaldırılır ([karar](../../../docs/client-integration.md)). 28 Aralık 2026 canlı kaydında izinli site adresi tanımlı olmadığı için tarayıcıdan giden beş denemenin beşi 403 aldı. Kabul: normal açılışta merkez listesi için 403 oluşmaz ve aynı liste ikinci kez istenmez.
- [ ] **G2 · Hesap doğrulaması.** Aynı yanıttaki hesap beklenen hesap değilse veya hesap okuması herhangi bir nedenle başarısızsa diğer sonuçlar kullanılmaz, gösterilmez ve önbelleğe yazılmaz. Hesap ya da organizasyon değişince önceki kapsamın yanıtı atılır.
- [ ] **G3 · Saat dilimi.** Hesabın saat dilimi tercihi ortak açılışla birlikte gelir. Tarihli ekranlar bu tercih için ek bir adım beklemez.
- [ ] **G4 · Kısmi hata.** Toplu istekte bir okumanın reddi veya hatası yalnız kendi bölümünde görünür. Hesap okuması bu kuralın istisnasıdır, G2 uygulanır. Normal açılışta `TEMPORARY_FAILURE` görülürse istek bölünür.
- [ ] **G5 · Ölçüm.** Aynı gezinti önce ve sonra ölçülür. İstek sayısı, ilk içeriğin ve son verinin geliş süresi yan yana yazılır. Süresi uzayan ekranda birleştirme yeniden değerlendirilir.
- [ ] **G6 · Hata sonrası deneme.** Bütün ekran okumaları [geçici hata kuralını](development.md#minimum-sorgu-ile-doğruluk-kabulü) ortak bir tanımdan kullanır: bütün katmanların toplamında bir otomatik deneme, korunan içerik ve satır sonunda kırmızı yineleme ikonu. `readTogether` içindeki ayrı yineleme kaldırılır. Testler geçici hatada içeriğin kaldığını, aynı okumanın en çok iki kez istendiğini, güncel veri gerektiren işlemin kapalı kaldığını ve yetki reddinde içeriğin hemen gizlendiğini doğrular.
- [ ] **G7 · Bir kez oku.** Ortak açılış verisi [tazelik kuralına](development.md#minimum-sorgu-ile-doğruluk-kabulü) uyar. Kabul: ilk açılıştan sonraki 5 dakikada on sayfa arasında gezinince bu okumalar için yeni istek gitmez ve sayfa onları beklemez. Testler süre dolunca arka planda tek yenilemeyi, yetki reddi ve rol değişiminde hemen yeniden okumayı, hesap değişiminde eski verinin gizlendiğini doğrular.
- [ ] **G8 · Tarih, saat ve para.** Bütün ekranlar [ortak gösterim ve giriş kuralına](development.md#tarih-saat-ve-tutar-görünümü) geçer. Sayfalardaki doğrudan biçimleyiciler, elle yazılmış dil ve bölge kodları, ayrı "bugün" ve hafta hesapları kaldırılır. i18next dili Hesabım'daki İçerik dili tercihinden, tercih otomatikse tarayıcıdan alır. Kabul: ortak yardımcılar dışında doğrudan biçimleyici veya `tr-TR` gibi bir dil ve bölge kodu yazılınca lint hata verir. Testlerde dil, tarayıcı ayarından gelir, her teste ayrıca yazılmaz.
  - Saat dilimi: gösterim yapan bileşenlere ayrıca verilmez, ortak yardımcı kendisi bilir. Sayfalardaki "kullanıcınınki yoksa merkezinki" seçimleri kalkar. Merkez saat dilimi yalnız tekrarlayan ders ve kapanış günü gibi merkez kurallarında kullanılır.
  - Girilen saat: UTC'ye çeviren dört ayrı kod (Ders Programı, Etkinlikler, Stüdyo kapanışı, ortak yardımcı) teke iner. Saatin ileri veya geri alındığı günlerin denetimi korunur.
  - Sayı ve yüzde: ortak yardımcıdan gelir. Stüdyo'daki `12%` gösterimi Türkçede `%12` olur.
  - Ham tarih: İşletme mahsup listesindeki UTC'den kesilen tarih, kullanıcının saat diliminde gösterilir.
  - Para: Finans listesindeki `,00` gizleme ve hakediş ortalamasındaki tam liraya yuvarlama kalkar.
  - Sıralama ve arama: Türkçe harf kuralı korunur, dili elle yazılmaz, i18next'ten gelir.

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
- **C7 · Toplu okuma.** Aynı anda başlayan izinli okumalar [tek istekte](../src/lib/page-reads.ts) gider ve istek sayısı [ekranın hedefini](../../../docs/requests.md#xreq-114) aşmaz. Yavaş bir okuma ilk görünümü ayrı isteklere göre geciktiriyorsa toplu istekten ayrılır. İstek sayısı hedefi bu ayrımı engellemez, aşan ekranın ölçümü ve gerekçesi yazılır.

### Zayıf koşulda da akıcı

- **D1 · Yoğun veri.** Gerçekçi en kalabalık veride yazma, kaydırma ve sürükleme takılmaz. Etkileşim sırasında 50 ms'yi aşan işlemci işi oluşmaz.
- **D2 · Telefon ve yavaş ağ.** 390 px genişlik, Chrome "Slow 4G" ve 4 kat işlemci yavaşlatmasıyla A ve B maddeleri yeniden geçer. Süre sınırı yalnız B1 için aranır.

### Güvenlik korunuyor

- **E1 · Erişim kaybı.** Yetki reddi, çıkış, hesap değişimi ve merkez değişiminde eski içerik hemen gizlenir. A maddeleri bu kuralı gevşetmez.
- **E2 · Eski veriyle işlem.** Yenileme sürerken veya başarısızken başlatılan işlem kaynağı yeniden okur ya da başarılı yeniden okumaya kadar kapalı kalır. Eski içerik görünmeye devam eder.

### Kanıt

- **F1 · Test.** A1 ve E1 için yanıtı bekletilen tarayıcı testi bulunur. Düzeltilen diğer maddeler, eski kodda düşen bir testle korunur.
- **F2 · Ölçüm.** PR açıklamasında önceki ve sonraki dört ölçüm yan yana yazılır.

<a id="sayfa-akicilik-sirasi"></a>

### Sayfa sırası

Kutu, yukarıdaki bütün maddeler sayfanın her görünümünde geçince işaretlenir.

**Yönetim ve stüdyo**

- [ ] Ders Programı · `schedule`
- [ ] Üyeler · `people`
- [ ] Genel Bakış · `overview`
- [ ] Üye Profili · `people/$personId`
- [ ] Seans Detayı · `sessions/$sessionId`
- [ ] Adaylar · `leads`
- [ ] Finans · `finance`
- [ ] Hakediş · `earnings`
- [ ] Paketler · `products`
- [ ] Etkinlikler · `events`
- [ ] Etkinlik Detayı · `events/$eventId`
- [ ] Gelen kutusu · `/inbox`
- [ ] Özel ders talepleri · `requests`
- [ ] Otomasyon · `automation`
- [ ] Davetler ve Hesap Bağlantıları · `access`
- [ ] Kişileri birleştir · `people/merge`
- [ ] Raporlar · `reports`
- [ ] Stüdyo · `studio`
- [ ] Merkezler · `centers`
- [ ] Belgeler · `documents`
- [ ] Denetim · `audit`
- [ ] Ayarlar · `settings`
- [ ] Hesabım · `/account`
- [ ] Yardım · `/help`
- [ ] Platform · `/platform`

**Eğitmen**

- [ ] Bugün · `/instructor/today`
- [ ] Programım · `/instructor/schedule`
- [ ] Seans yoklaması · `/instructor/sessions/$sessionId`
- [ ] Hakedişim · `/instructor/earnings`

**Üye**

- [ ] Dersler · `/member/classes`
- [ ] Rezervasyonlarım · `/member/reservations`
- [ ] Haklarım · `/member/entitlements`
- [ ] Özel ders · `/member/private-lessons`
- [ ] Bildirimler · `/inbox?view=member`
- [ ] Hesabım · `/member/account`

**Giriş ve hesap**

- [ ] Giriş · `/login`
- [ ] Kayıt · `/signup`
- [ ] E-posta doğrulama · `/verify-email`
- [ ] Parola kurtarma · `/forgot-password`
- [ ] Yeni parola · `/reset-password`
- [ ] İki adımlı doğrulama · `/mfa`
- [ ] Davet kabulü · `/invite`
- [ ] Süresi dolan davet · `/invite/expired`
- [ ] Stüdyo ve merkez seçimi · `/account/workspace`
- [ ] Hesap silme sonucu · `/account/deletion`

**Herkese açık**

- [ ] Ders programı · `/public/$slug/calendar`
- [ ] Başvuru · `/public/$slug/apply`
- [ ] Yayında olmayan sayfa · `/public/$slug/unavailable`

<a id="test-katmani-ayrimi"></a>

## Test katmanı ayrımı ve CI süresi

- [ ] **Kapsamı koruyarak tarayıcı tekrarını azalt.** 11 Aralık 2026 başlangıç envanteri: profil başına 815 Playwright senaryosu, dört profilde 3.260 çalıştırma. [PR #592 ölçüm koşusu](https://github.com/SXQHex/FtkSaaS/actions/runs/48587938463) tarayıcı shard'larında ortalama 32,6 dk; lint, tip, coverage ve build işinde 2,3 dk. Hedef 10–15 dk aday geri bildirimi; gerçekleşen süre aynı kapsamlı koşuyla ölçülür.
- [x] **Otomasyon pilotu.** Aşağıdaki iş kuralları Vitest’te doğrulandı. Kritik akışlar, klavye ve dokunma, responsive yerleşim ile erişilebilirlik kontrolleri tarayıcı paketinde geçti. [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)

| Davranış                                                             | Tarayıcıdan bağımsız kanıt                                                                                                                                                                        | Tarayıcı kabulü                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| B01/B07 dizin, sayaç, saat, eksik/çok sayfalı veri                   | [Sunum](../src/features/automation/automation-presentation.test.ts), [Query](../src/features/automation/automation-query.test.ts), [bileşen](../src/features/automation/automation-view.test.tsx) | Gerçek tablo/sekme, taşma, görünür uyarı ve erişim                     |
| B02/B03 sürüm, yeni işlem anahtarı, ACK/readback, tek yazma ve kilit | [Komut ve readback](../src/features/automation/automation-toggle.test.ts), [bileşen kilidi](../src/features/automation/automation-view.test.tsx)                                                  | Anahtara klavye/dokunma ile erişim, görünür sonuç ve kurtarma denetimi |
| B04 yükleme, boş, hata ve rol/plan reddi                             | [Query](../src/features/automation/automation-query.test.ts), [bileşen](../src/features/automation/automation-view.test.tsx)                                                                      | Gerçek durum ekranları, odak ve erişilebilirlik                        |
| B05/B06, segment ve Son işler                                        | [Komut](../src/features/automation/automation.test.ts), [keşif](../src/features/automation/automation-discovery.test.ts), [bileşen](../src/features/automation/automation-view.test.tsx)          | Çekmece/önizleme, oluşturma, silme, navigasyon ve kritik akışlar       |

- [x] **Genel Bakış:** [gün ve oturum seçimi](../src/features/overview/overview-read.test.ts) merkez saatini, boş/reddedilen kaynak ayrımını ve native yaşam döngüsünü; [bekleyen iş komutu](../src/features/overview/overview-work.test.ts) sürüm, aynı anahtar, makbuz ve ACK sonrası readback'i; [Query/bileşen](../src/features/overview/overview-work-view.test.tsx) kapsam toplamı, cursor dönüşü, reddedilen eski verinin gizlenmesi ve gerçek boş durumu doğrular. [Tarayıcı akışları](../e2e/auth-overview.spec.ts), [iş akışları](../e2e/auth-overview-work.spec.ts) ve [görsel kilit](../e2e/lock-genel-bakis.spec.ts) giriş yerine izole oturumla başlar; gerçek gezinme, diyalog, dört tema/ekran varyantı ve erişilebilirlik kontrolleri korunur. [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)

- [x] **Ders Programı:** [native okuma](../src/features/schedule/schedule-read.test.ts) aralık/filtre, etkinlik-seans ayrımı, kapsam ve future-scope cursor keşfini; [komut](../src/features/schedule/schedule-command.test.ts) onaylı preview, değişmez kapsam/sürüm, her etkilenen seansın readback'ini; [komut yaşam döngüsü](../src/features/schedule/use-schedule-command.test.ts) kayıp ACK, makbuz ve tek yazma ile readback kurtarmasını doğrular. [Saat](../src/features/schedule/schedule-time.test.ts) ve [sabit grup](../src/features/schedule/group-students.test.ts) testleri korunur. [Tarayıcı akışları](../e2e/auth-schedule.spec.ts) bir temsilî native giriş geçişini korur; diğerleri ve [görsel kilit](../e2e/lock-ders-programi.spec.ts) izole oturumla başlar. FullCalendar klavye/dokunma, kaydırma, gerçek drag/önizleme, farklı rol görünümü ve dört tema/ekran varyantı korunur. [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)

- [ ] Kalan özelliklerde aynı bağları çıkar: her taşınacak assertion, olumlu/olumsuz/kurtarma kanıtı ve artık hangi katmanda çalıştığı incelenir. Oturum açma akışını test etmeyen senaryolarda izole sentetik oturum kurulabilir; gerçek Auth giriş ve oturum regresyonları korunur.
- [ ] **Yeni PR matrisinin ilk bitiş süresini ölç.** [CI politikasındaki](../../../docs/ci-policy.md#ci-split--frontendbackend-kaynak-sınırı) iki tam profilli düzeni, ilk denemede geçen önceki koşularla kuyruk ve en uzun shard süreleri dahil karşılaştır. Gecelik beş profilin tam envanterini ilk zamanlanmış koşuda doğrula. [Önceki profil kapsamı ve ölçümler](handover.md#frontend-12-aralik-kaynak-kaniti)
- [x] **Adaylar, Etkinlikler, Hakediş, Finans, Üye yaşam döngüsü ve satış.** Bu genişletme partisi, giriş davranışını sınamayan senaryolarda izole oturum kullanıyor. Temsilî giriş ve erişim iptali kapsamı korundu. Ortak komut testleri kayıp yanıt ve doğrulanmış yazımdan sonra yalnız okuma ile kurtarmayı doğruladı. [Komut regresyonu](../src/features/member-profile/use-member-command.test.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
- [x] **Statik build ve tek giriş.** Standart E2E akışları kaynak bağlı statik test build’inde koşuya özel `storageState` kullanıyor. Dört profilde cihaz emülasyonu, gerçek Auth ve güvenlik regresyonları korundu. İlk WebKit zamanlama hataları için düzeltilen senaryolar, 13 tarayıcı shard’ının tamamının ilk denemede geçtiği koşuda doğrulandı. Süre ölçümleri devir kaydında. [Geliştirme rehberi](development.md#tarayıcı-ci-profilleri) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)

<a id="hedef-cizim-uyumu"></a>

## Frontend hedef çizim uyumu

### Sayfa durumu

[Hedef HTML](../design-reference/index.html) 48 ürün sayfası ve üç ortak durum görünümü içerir. Genel Bakış, Ders Programı, Seans Detayı, Etkinlikler listesi ve Etkinlik Detayı’nın önizlemeleri onaylandı. Tablo #529 öncesinde main’e alınan sekiz sayfayı gösterir.

#529 ile Belgeler, Denetim, Yardım, Hesabım, dört eğitmen sayfası, altı üye sayfası, Ayarlar’daki Ekip sekmesi ve üç ortak durum görünümündeki uygulama değişiklikleri main’e alındı. Giriş, kayıt, e-posta doğrulama, parola, iki adımlı doğrulama, davet, stüdyo kurulumu ve kapsam seçimi akışları da aynı PR’da güncellendi. Açık görsel ve işlevsel kabul koşulları sayfa maddelerinde izlenir. [#529 kaynak, CI ve dağıtım kaydı](handover.md#pr-529-kaynak-ve-dagitim)

Yönetim rotaları `/o/$orgId/c/$centerId` altında gösterilir. Sayımda sekmeler, özet panelleri ve çekmeceler ana sayfalarına bağlıdır.

| Main’e alınan sayfa           | Uygulama rotası       | Birleşen kaynak                                       |
| ----------------------------- | --------------------- | ----------------------------------------------------- |
| Genel Bakış                   | `overview`            | [PR #516](https://github.com/SXQHex/FtkSaaS/pull/516) |
| Ders Programı                 | `schedule`            | [PR #517](https://github.com/SXQHex/FtkSaaS/pull/517) |
| Seans Detayı                  | `sessions/$sessionId` | [PR #518](https://github.com/SXQHex/FtkSaaS/pull/518) |
| Etkinlikler listesi           | `events`              | [PR #521](https://github.com/SXQHex/FtkSaaS/pull/521) |
| Etkinlik Detayı               | `events/$eventId`     | [PR #522](https://github.com/SXQHex/FtkSaaS/pull/522) |
| Üyeler listesi ve özet paneli | `people`              | [PR #522](https://github.com/SXQHex/FtkSaaS/pull/522) |
| Kişileri birleştir            | `people/merge`        | [PR #522](https://github.com/SXQHex/FtkSaaS/pull/522) |
| Üye Profili                   | `people/$personId`    | [PR #523](https://github.com/SXQHex/FtkSaaS/pull/523) |

<a id="ortak-sayfa-kabul-kontrolu"></a>

### Ortak sayfa kabul kontrolü

- [ ] **Ekran ve durum envanteri.** [Hedef HTML, CSS ve JS](development.md#hedef-çizimler) üzerinden her sayfanın ortak kabuğunu, alt rotalarını, sekmelerini, yan panellerini, diyaloglarını, çekmecelerini ve görünürlük koşullarını çıkar. Kullanıcı rolünü, planı ve veri durumunu ürün rotasına bağla. Farkları [sayfa maddelerinde](#kalan-sayfalar) yürüt.

Her sayfa maddesi bu ortak kontrolleri ve kendi alt kontrollerini kapsar.

1. **Öğe ve içerik eşitliği.** Hedef ve uygulama için bölüm, kart, kontrol, sütun, satır türü ve satır içi alan sayılarını çıkar. Etiket, ikon, sıra, ikinci satır bilgisi, tarih ve tutar biçimi ile satır sonu eylemini karşılaştır. Her görünüm ve durumda eksik, fazla ve farklı öğeyi ayrı adetle ve adıyla kaydet.
2. **Dört görsel karşılaştırma.** Aynı tarayıcı, CSS piksel genişliği, rol, dil, saat dilimi, eşdeğer veri ve etkileşim durumunda hedef ile uygulamayı yan yana aç. Masaüstü açık, masaüstü koyu, mobil açık ve mobil koyu görünümlerini karşılaştır. Sayfa ve öğelerin konumunu, genişlik ve yüksekliğini, satır yüksekliğini, boşluk, yazı, renk, buton çerçevesi, köşe yarıçapı ve ikon hizasını ölç. Mobilde gizlenen alanı, metin sarımını, taşmayı ve kaydırmayı doğrula. Çizimdeki sekme, panel ve çekmeceleri de karşılaştır.
3. **Etkileşim ve durumlar.** Gezinme, derin bağlantı, geri/ileri, açma ve kapatma, arama, filtre, sıralama, sayfalama, form doğrulama, kaydetme ve vazgeçmeyi uygula. Her sayfada geçerli olan yükleme, ilk kullanım, filtre sonucu yok, yetki/plan reddi, hata, bekleyen işlem, başarı ve kurtarma durumlarını test et.
4. **Veri ve yetki.** Sütun, alt bilgi, sayaç ve toplamı ilgili [iş akışı](../../../docs/workflows.md) ve [API eşlemesi](../../../docs/functions.md) ile doğrula. Kişi, merkez, organizasyon, rol ve plan sınırlarında izinli ve reddedilen örnekleri çalıştır. Yazma sonrasında yetkili güncel sonucu oku. Belirsiz sonuçta geçerli makbuz veya işlem anahtarıyla tek yazma etkisini doğrula. Sözleşmede karşılığı bulunmayan hedef alan veya eylemi karar bekleyen fark olarak kaydet.
5. **Erişilebilirlik.** Klavye ve dokunma ile çalışma, odak sırası ve görünürlüğü, panel kapanınca odağın dönüşü, erişilebilir ad, alan ve hata ilişkisi, tablo/sekme rolleri ve tema kontrastını kontrol et. Açılan panel ve hata gibi ilgili durumlarda mevcut Axe taramasını çalıştır.
6. **Uygulama sınırları.** Kurulu shadcn/ui React Aria bileşenlerini önceliklendir. Eksikleri shadcn CLI ile ekle. Türetilmiş bileşenler `apps/web/src/components` altında tanımlanır. Sayfa dosyaları bileşenleri yerleştirir. Renkler semantik tema tokenlarından gelir. Gezinme TanStack Router, sunucu durumu Query, formlar TanStack Form ve Zod ile yürür. Sayfalama, mevcut URL veya sunucu cursor kapsamını koruyarak React Aria Pagination bileşenlerini kullanır. Ders Programı takvimi FullCalendar’dır. [Geliştirme rehberi](development.md#ortak-kaynaklar)
7. **Test ve kabul kanıtı.** İlgili birim ve Playwright senaryolarını, `pnpm check:frontend` ve `pnpm check:quality` kontrollerini doğrula. Dört hedef/uygulama önizlemesini, fark kaydını ve test kanıtını aday kaynağa bağla. Önizleme onayını push öncesinde al. Son kaynak için zorunlu CI kanıtını [CI politikasına](../../../docs/ci-policy.md) göre doğrula.

Fark kaydında sayfa, sekme veya panel, durum, tema, genişlik, öğe, hedef değer, uygulama değeri ve kanıt bulunur. Kapanış için eksik ve fazla öğe sayısı sıfır olmalı. Farklı kalan her öğe kullanıcının kabul ettiği açık bir karara ve kanıta bağlanır.

<a id="urun-yazi-tipi"></a>

- [x] **Ürün yazı tipi Geist.** Paketli Geist Variable, dört tarayıcı profilinde statik üretim build’inin giriş ekranında doğrulandı. Yükleme testi Türkçe glifleri ve yalnız `latin` ile `latin-ext` dosyalarının istendiğini denetliyor. Kullanıcı 7 Aralık’ta font sonrası 15 kabul edilmiş görünümü onayladı. Hedef karşılaştırmasında aynı font yüklenir. [Yükleme regresyonu](../e2e/static-build.spec.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)

<a id="kabul-kilit-testleri"></a>

- [x] **Ekran kilit testleri.** Kabulü kapanmış 19 ekran ve durum görünümü ile [Finans](#finans-kabulu), [Raporlar](#raporlar-kabulu), [Denetim](#denetim-kabulu) ve [Belgeler](#belgeler-kabulu) korunur. Sentetik veriyle çalışan kilitler, ilgili sayfa maddesindeki canlı kabul ölçütleriyle birlikte izlenir. [İlk kilitlerin kaynak kanıtı](handover.md#pr-580-kabul-kilitleri)

  | Kapsam                                                                                                                                                                                                                                                                                                                    | Doğrulama                                   |
  | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
  | [Genel Bakış](../e2e/lock-genel-bakis.spec.ts), [Ders Programı](../e2e/lock-ders-programi.spec.ts)                                                                                                                                                                                                                        | [Ölçüm tabanlı kilitler](../e2e/lock.ts)    |
  | [Seans Detayı](../e2e/lock-seans-detayi.spec.ts), [Üyeler listesi ve özet paneli](../e2e/lock-uyeler.spec.ts), [Adaylar](../e2e/lock-adaylar.spec.ts)                                                                                                                                                                     | Açık ve koyu tema                           |
  | [Etkinlikler listesi](../e2e/lock-etkinlikler.spec.ts), [Etkinlik Detayı](../e2e/lock-etkinlik-detayi.spec.ts), [Üye Profili](../e2e/auth-member-profile.spec.ts), [Kişileri birleştir](../e2e/auth-merge.spec.ts), [Yardım](../e2e/lock-yardim.spec.ts), [Davetler ve Hesap Bağlantıları](../e2e/auth-access.spec.ts)    | Açık tema                                   |
  | [Gelen kutusu](../e2e/auth-inbox.spec.ts), [Özel ders talepleri](../e2e/auth-lesson-requests.spec.ts), [Yayında olmayan sayfa](../e2e/lock-yayinda-olmayan.spec.ts), [Durum](../e2e/lock-durum.spec.ts), [Durum ekranları](../e2e/lock-durum-ekranlari.spec.ts), [Genel yer tutucu](../e2e/lock-genel-yer-tutucu.spec.ts) | Açık tema                                   |
  | [Otomasyon](#otomasyon-kabulu), [Paketler](#paketler-kabulu), [Finans](#finans-kabulu), [Raporlar](#raporlar-kabulu), [Denetim](#denetim-kabulu), [Belgeler](#belgeler-kabulu)                                                                                                                                            | Liste ve işlem durumları, açık ve koyu tema |

  [Görüntü kilitleri](../e2e/lock-shot.ts), 8 Aralık 2026 kullanıcı kararıyla masaüstü Chromium (1440×900) ve mobil WebKit profillerinde çalışır. Üye Profili fixture’ı özet kartlarında “Bilgi henüz alınmadı” ve hak hareketlerinde okuma hatası gösterir. Dolu görünümün kilidi açık. Sonraki işlerde `packages/ui` değişikliği bir kilidi kırarsa kullanıcı kararı gerekir. [Linux referans üretimi](development.md#linux-gorsel-kilitleri)

### Önceki sayfa teslimlerinin kabulü

<a id="ilk-uc-sayfa-kaynak-kabulu"></a>

[İlk üç sayfanın ek regresyon ve birleşim kanıtı](handover.md#pr-543-kaynak-kabulu)

<a id="genel-bakis-cizim-uyumu"></a>

- [x] **Genel Bakış · Bugünün programı.** Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. Sayfa kabulü kaynak ve dağıtım kanıtıyla kapandı. [Kapanış kanıtı](handover.md#genel-bakis-seans-detayi-kapanisi) · [Tarayıcı regresyonu](../e2e/auth-overview.spec.ts)

<a id="ders-programi-cizim-uyumu"></a>

- [x] **Ders Programı.** Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. XREQ-082 için tekil ve seri seans değişikliklerinde bildirim tercihi, önizleme, onay ve yeniden okuma akışları doğrulandı. [Kapanış kanıtı](handover.md#pr-547-ders-programi-kabulu) · [XREQ-082](../../../docs/requests.md#xreq-082) · [Tarayıcı regresyonu](../e2e/auth-schedule.spec.ts)

- [ ] **Ders Programı · Partnerli seans kontenjanı.** Yönetici partnerli disipline bağlı ders türünü seçtiğinde **Seans kontenjanı** altında Lider ve Takipçi alanları gösterilir. Tek seans ve haftalık seri ayrı toplam ve rol sınırlarını API'ye gönderir. Seri, önizleme ve açık onaydan sonra uygulanır. Başarı için oluşturulan seansın toplamı ve iki rol sınırı yeniden okunur. [WF03](../../../docs/workflows.md#wf03) · [Tarayıcı regresyonu](../e2e/auth-schedule.spec.ts)

- [ ] **Ders Programı · Hesap saat diliminde haftalık seri.** Farklı hesap ve merkez saat dilimleri için program önizlemesi, kaydetme ve yeniden okumayı [XREQ-113](../../../docs/requests.md#xreq-113) üzerinden doğrula.

- [ ] **Ders Programı · Geçmiş seans.** Bitiş saati geçen seans hedefteki soluk kart ve salt okunur özetle açılır. Program değişiklikleri başlangıçtan itibaren kapanır. Bekleme listesi ve katılımcılar eski kayıtta okunabilir. Özetteki **Yoklamayı aç** geçişi, gerçek yoklama sonuçları ve yetkili düzeltme için mevcut seans sayfasını açar. Yoklama satırları yetkili adları kendi kaynağından alır, böylece katılımcı filtresi ve sayfası listeyi etkilemez. Saatin geçmesi yoklamanın kapandığı anlamına gelmez. Canlı yoklama penceresi, yetkili kapanış ve gerekçeli düzeltme akışı korunur. Seri rozeti ve ayrıntısı [XREQ-090](../../../docs/requests.md#xreq-090) kapsamındaki yetkili seans okumasından gelir. [WF03](../../../docs/workflows.md#wf03) · [WF07](../../../docs/workflows.md#wf07) · [Tarayıcı regresyonu](../e2e/auth-schedule.spec.ts) · [Yoklama geçişi](../e2e/auth-session-detail.spec.ts)

- [ ] **Ders Programı · Yaklaşan seans.** Başlangıçtan önce kart hedefteki taşıma imlecini ve kısa seans görünümünü kullanır. Enter özeti açar. Shift+ok, kaydetmeden önce takvim taslağını taşır. Özet yerel tarih/saat, kontenjan, eğitmen ve salonu gösterir. İptal, eğitmen değişikliği ve Düzenle hedef sırasındadır. Sabit grubun özetinde üyeler ve **Üye ekle** eylemi görünür. Üye düzenleme paneli gerçek rezervasyon için üyeyi, satış kaynağını ve oluşmuş dersi seçtirir. Sayfa geçişi varsa ortak Pagination kullanılabilir yönleri ok simgesiyle gösterir. Seans düzenlemede gün ve hazır süre seçimi kullanılır. Başka tarih veya süre gerektiğinde ilgili alan açılır. İptal kapsamı seçili seanstır. Alan hataları ilgili girdiye bağlıdır. Geçersiz taslak ve devam eden gönderim düğmeyi pasif tutar. Gerekçe, telafi için ayrı onay ve gerçek işlem etkisi mevcut sözleşmeye bağlıdır. Katılımcı, bekleme listesi ve seans ayrıntısı için mevcut sayfa bağlantısı özet gövdesinde kalır. Yazma işlemleri yetkili önizleme, onay ve yeniden okumayı kullanır. Tekil seans ve sonlu haftalık seri [XREQ-090](../../../docs/requests.md#xreq-090) okumasıyla ayrılır. [WF03](../../../docs/workflows.md#wf03) · [Tarayıcı regresyonu](../e2e/auth-schedule.spec.ts)

Geçmiş ve yaklaşan seansların güncellenen kartları, sekmeleri ve panelleri main’e alındı ve Cloudflare’da yayımlandı. #620 adayında masaüstü Chromium ve mobil WebKit ile hedef karşılaştırması, odaklı tarayıcı senaryoları ve Axe WCAG 2.2 AA taraması geçti. Canlı hedef karşılaştırması ve iş akışlarının kabulü yukarıdaki maddelerde açık. [İlk panel teslimi #603](https://github.com/SXQHex/FtkSaaS/pull/603) · [Güncel panel teslimi #620](https://github.com/SXQHex/FtkSaaS/pull/620) · [Cloudflare yayını](https://github.com/SXQHex/FtkSaaS/actions/runs/50331629730)

<a id="seans-detayi-cizim-uyumu"></a>

- [x] **Seans Detayı.** Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. Bekleme listesi yayımlanan XREQ-080 alanlarını kullanır. Sayfa kabulü kaynak ve dağıtım kanıtıyla kapandı. [Kapanış kanıtı](handover.md#genel-bakis-seans-detayi-kapanisi) · [Karşılaştırma ve fark kaydı](https://github.com/SXQHex/FtkSaaS/blob/cc75f2b2e940d0bf9ca5b803ee5f6f5d3ebef032/apps/web/docs/remaining-work.md#seans-detayi-cizim-uyumu) · [XREQ-080](../../../docs/requests.md#xreq-080)

<a id="etkinlikler-cizim-uyumu"></a>

- [x] **Etkinlikler listesi.** Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. Yetkili liste, filtreler, sayfalama ve mobil tablo yerleşimi son kaynakta doğrulandı. [Kapanış kanıtı](handover.md#pr-546-etkinlikler-kabulu) · [Tarayıcı regresyonu](../e2e/auth-events.spec.ts)

<a id="etkinlik-detayi-cizim-uyumu"></a>

- [x] **Etkinlik Detayı.** Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. Masaüstü tablosunun toplam yüksekliğindeki 1 CSS piksel fark ve yayımlanmış uygunluk durumunu gösteren uyarı kabul edildi. Katılımcı ve yoklama akışları son kaynakta doğrulandı. [Kapanış kanıtı](handover.md#pr-546-etkinlikler-kabulu) · [Detay regresyonu](../e2e/auth-event-detail.spec.ts) · [Tahsilat regresyonu](../e2e/auth-existing-event-payments.spec.ts)

<a id="uyeler-cizim-uyumu"></a>

- [x] **Üyeler listesi ve özet paneli.** Açık ve koyu temada masaüstü ve mobil kabul tamamlandı. [Teslim](https://github.com/SXQHex/FtkSaaS/pull/547) · [Liste regresyonu](../e2e/auth-people-summary.spec.ts)

<a id="uye-profili-cizim-uyumu"></a>

- [x] **Üye Profili.** Haklar, Rezervasyon ve yoklama ile Ödemeler sekmelerinin açık ve koyu temada masaüstü ve mobil önizlemeleri onaylandı. Ödeme tablosu, mobil kaydırma ve tahsilat eylemi son kaynakta doğrulandı. [Kapanış kanıtı](handover.md#pr-555-uye-profili-kabulu) · [Tarayıcı regresyonu](../e2e/auth-member-profile.spec.ts)

<a id="kisileri-birlestir-cizim-uyumu"></a>

- [x] **Kişileri birleştir.** Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. On bir karşılaştırma alanı, paket ve aktarım bilgileri, merkez onayı ve güncel etki önizlemesiyle birleştirme doğrulandı. [Kapanış kanıtı](handover.md#pr-553-uye-birlestirme-kabulu) · [Tarayıcı regresyonu](../e2e/auth-merge.spec.ts)

<a id="yardim-cizim-uyumu"></a>

- [x] **[Yardım](../design-reference/index.html#yardim)** · `/help`. Açık ve koyu temada masaüstü ve mobil önizlemeler onaylandı. [Kapanış kanıtı](handover.md#pr-559-yardim-kabulu)
  - [x] Altı grup ve 27 soruda arama, eşleşen ve boş sonuç, destek kartı ve dört kısayol hedefle karşılaştırıldı. Kart, onaylı destek adresini, çalışma saatlerini ve **1 iş günü içinde** yanıt süresini gösterir. Kısayollar Windows ve Mac sütunlarındadır.
  - [x] Destek adresinin kopyalanması, panoya yazılamadığında adresin seçilmesi ve geri bildirim doğrulandı. Yanıt bağlantıları doğrulanmış merkezin rotalarını açar. Bağlantılar klavye ve dokunmayla çalışır. [Yardım regresyonu](../e2e/auth-help.spec.ts)
  - Durum ekranları bağlantısı `/help?view=states` yolunu açar. [Bağlantının kapanış kaydı](#durum-ekranlari-uretim-kabulu)
  - Shift+ok seans taşıma kısayolunun kabulü [Ders Programı kapsamında](#ders-programi-cizim-uyumu) izlenir.

<a id="kalan-sayfalar"></a>

### Sayfa bazında kabul

Her sayfanın kontrol listesi [ortak kabul ölçütleriyle](#ortak-sayfa-kabul-kontrolu) birlikte uygulanır. Rota eşlemesi açık olan hedeflerde mevcut ürün karşılığı ve karar ihtiyacı sayfa maddesine yazılır.

#### Yönetim ve stüdyo (15)

<a id="davetler-ve-hesaplar-cizim-uyumu"></a>

- [x] **[Davetler ve Hesap Bağlantıları](../design-reference/index.html#uye-hesaplar)** · `access`. Dört önizleme ve işlemlerin kendiliğinden kapanması onaylandı. WF04 dizin, yetki ve kurtarma kontrolleri son kaynakta geçti. [Kapanış kanıtı](handover.md#pr-558-davetler-ve-hesap-baglantilari-kabulu) · [Önizleme farkları ve önceki kabul ölçütleri](https://github.com/SXQHex/FtkSaaS/blob/fb88b798855bc59179b64c643d64c7b507f81d00/apps/web/docs/remaining-work.md#davetler-ve-hesaplar-cizim-uyumu) · [Dizin regresyonu](../e2e/auth-access.spec.ts)

<a id="adaylar-cizim-uyumu"></a>

- [x] **[Adaylar](../design-reference/index.html#adaylar)** · `leads`. Açık ve koyu temadaki masaüstü ve mobil önizlemeler, belgelenen hedef farklarıyla birlikte onaylandı. WF16 pano, liste, takip, başvuru ve yetki senaryoları yayımlanan kaynakta geçti. [Kapanış kanıtı](handover.md#pr-565-adaylar-kabulu) · [Önizleme farkları ve önceki kabul ölçütleri](https://github.com/SXQHex/FtkSaaS/blob/59cf75ba953ecc1bba5a97805ac79008e8c359d8/apps/web/docs/remaining-work.md#adaylar-cizim-uyumu) · [WF16](../../../docs/workflows.md#wf16) · [Aday regresyonu](../e2e/auth-leads.spec.ts) · [Dizin ve çekmece regresyonu](../e2e/auth-leads-discovery.spec.ts)

- [ ] **[Ayarlar](../design-reference/index.html#ayarlar)** · `settings`. [Yayın, politika ve yetki regresyonu](../e2e/auth-settings-native.spec.ts)
  - [ ] Genel, Rezervasyon, Politikalar, Salonlar, Bildirimler, Şablonlar, Yayın, Ekip, Plan, Organizasyon ve Geçmiş sekmelerini karşılaştır. Stüdyo bilgileri, marka önizlemesi, kurallar, etkin politika sürümleri ve salon sınırı alanlarını doğrula.
  - [ ] Bildirim seçenekleri, hatırlatma/sessiz saatler, şablon durumları, yayın bağlantısı ve başvuru onayı ayarlarında form durumlarını, plan sınırlarını, Kaydet/Vazgeç ve yetkili yeniden okumayı test et. [WF03](../../../docs/workflows.md#wf03) · [WF09](../../../docs/workflows.md#wf09) · [WF12](../../../docs/workflows.md#wf12)
  - [ ] Plan ve kullanım göstergeleri, fatura/ödeme, organizasyon ve değişiklik geçmişinde görünen yetkili alanları ve eylemleri doğrula. Ekip alt görünümünde [Kişiler, İzinler ve çekmece kabulünü](#ekip-görsel-ve-native-kabulü) tamamla. [WF02](../../../docs/workflows.md#wf02) · [WF13](../../../docs/workflows.md#wf13)

<a id="gelen-kutusu-cizim-uyumu"></a>

- [x] **[Gelen kutusu](../design-reference/index.html#gelen-kutusu)** · `/inbox`. Açık ve koyu temada masaüstü ve mobil önizlemeler 6 Aralık 2026’da onaylandı. Aday CI, main kabulü ve Cloudflare yayını doğrulandı. [Kapanış kanıtı](handover.md#pr-570-gelen-kutusu-ve-talepler)
  - [x] Tümü, Okunmamış, İşlem bekleyen ve Arşiv filtreleri, arama, satırdaki iş durumu ve sayaçlar ile ileti ayrıntısındaki eylemleri karşılaştır.
  - [x] Tekli ve toplu seçimde okundu/okunmadı, arşiv, sil ve geri al akışlarını desteklenen kapsamda test et. Okunma durumu ile işin tamamlanma durumunu ayrı doğrula. [WF11](../../../docs/workflows.md#wf11)
  - Karşılaştırma 1440 ve 390 CSS pikselde liste, toplu seçim ve ileti ayrıntısını kapsar. Liste genişliği, filtre boyutu ve 69 CSS piksel satır yüksekliği hedefle eşleşir. İlk ileti masaüstünde sağ panelde gösterilir. Mobilde ayrıntı ileti seçilince açılır. Arama Enter veya arama simgesiyle uygulanır. Arşiv görünümünden Silinenler açılabilir. Tekli taşıma liste sürümünü ve önceki klasörü birlikte doğrular. Okundu durumu açık eylemle değişir. Kaynak işi, yetkili ayrıntı okumasından sonra kendi ekranında yürür. Hedefteki genel yanıt ve bağımsız iş tamamlama eylemleri için WF11 desteği gerekir. [Tarayıcı regresyonu](../e2e/auth-inbox.spec.ts)

<a id="ozel-ders-talepleri-cizim-uyumu"></a>

- [x] **[Özel ders talepleri](../design-reference/index.html#talepler)** · `requests`. Açık ve koyu temada masaüstü ve mobil önizlemeler 6 Aralık 2026’da onaylandı. Aday CI, main kabulü ve Cloudflare yayını doğrulandı. [Kapanış kanıtı](handover.md#pr-570-gelen-kutusu-ve-talepler)
  - [x] Bekleyen, Alternatif önerildi, Sonuçlanan ve Tümü filtrelerini, sayaçları, Üye, İstenen zaman, Eğitmen, Talep ve Durum alanlarını ve talep detayını karşılaştır.
  - [x] Onay, gerekçeli ret ve alternatif öneride tarih/salon/eğitmen, gerekli belge ve izin sınırlarını doğrula. Kabul edilen alternatifle yeni seans açarken onay özetindeki saat ve eğitmeni gönderilen seansla karşılaştır. Talep ve alternatif adımında hak ve kontenjan durumunu, kesin onayda güncel rezervasyon sonucunu test et. [WF06](../../../docs/workflows.md#wf06)
  - Karşılaştırma 1440 ve 390 CSS pikselde liste, talep ayrıntısı, ret, alternatif önerme ve onay çekmecelerini kapsar. Sayaç kartlarının ölçüleri eşleşir. Mobil filtre çubuğu 316 CSS piksel genişliğinde ve dört filtre kartın içinde kalır. Örnek tablo satırı hedefte 64, uygulamada 63,5 CSS pikseldir. Hak satırı yayımlanan kredi ve süreli paket toplamlarını kullanır. Kesin onay mevcut uygun seansı seçme veya yeni seans oluşturma adımını içerir. Uygulama, kesin rezervasyonu ve hak sonucunu yetkili yeniden okumada gösterir. Hedefin bağımsız alternatif notu için WF06 desteği gerekir. [Tarayıcı regresyonu](../e2e/auth-lesson-requests.spec.ts)

<a id="otomasyon-kabulu"></a>

- [x] **[Otomasyon](../design-reference/index.html#otomasyon)** · `automation`. Kullanıcı 13 Aralık 2026’da sayfa kabulünün kapatılmasını onayladı. Üç sekme, ekleme ve düzenleme çekmeceleri, çalıştırma önizlemesi ve iş ayrıntısı masaüstü ve mobilde iki temada karşılaştırıldı. [Görsel karşılaştırma](#otomasyon-karsilastirmasi) · [Görsel kilit](#kabul-kilit-testleri)
  - [x] [WF16](../../../docs/workflows.md#wf16) akışları, yetki ve Starter reddi, kayıp yazım yanıtının kurtarılması ve yazma sonrası okuma doğrulandı. Sürümlü segment silme, çalışma bazında toplu yeniden deneme ve e-posta etkisi [XREQ-089](../../../docs/requests.md#xreq-089) kapsamında yayımlandı. [Aday, main ve Cloudflare kanıtı](handover.md#pr-599-otomasyon-kapanisi)
  - [x] Geliştirmede tek izinli sentetik alıcı için çalışma, sağlayıcı kabulü ve teslim doğrulandı. [Geliştirme kanıtı](handover.md#otomasyon-gelistirme-gonderimi)
  - [x] Üç sekme, dört ekle/düzenle çekmecesi, çalıştırma önizlemesi ve iş ayrıntısı açık ve koyu temada 36 Linux referansıyla korunur. [Tarayıcı regresyonu](../e2e/auth-automation.spec.ts) · [Görsel kilit](../e2e/lock-otomasyon.spec.ts) · [Kilit teslimi #602](https://github.com/SXQHex/FtkSaaS/pull/602) · [Linux referans koşusu](https://github.com/SXQHex/FtkSaaS/actions/runs/49046818913)

<a id="otomasyon-karsilastirmasi"></a>

[1.440 ve 390 CSS pikselde hedef karşılaştırması ve onaylı davranış kararları](https://github.com/SXQHex/FtkSaaS/blob/ce2e7f7f96bf3049d48f77ab4636a7cb3ac3eef3/apps/web/docs/remaining-work.md#otomasyon-karsilastirmasi).

<a id="paketler-kabulu"></a>

- [x] **[Paketler](../design-reference/index.html#paketler)** · `products`. Kullanıcı 14 Aralık 2026’da sayfa kabulünün kapatılmasını onayladı. [Görsel kilit](#kabul-kilit-testleri) Aynı gün main `8695c70` kaynağıyla development backend'inde Pro merkez sahibinin native oturumuyla gerçek kabul yapıldı: yeni paketin `suggested_validity_days`, tek biçim `session_formats` ve sürüm notu exact readback ile okundu; taslak saklandı ve silindi, yayımlı sürüm değişmedi; taslak tüketilerek v2 yayımlandı, geçmiş en yeni önce geldi; v2 satışı sonraki v3 yayınından sonra da `product_version_number=2` ve aynı hak sahibi sayısıyla kaldı; öğrenci rolü yönetim listesi ve taslak okumasında `FORBIDDEN` aldı ve katalogda yeni alanları görmedi. Sentetik paketler sonunda satışa kapatıldı.
  - [x] Liste, ders sayılı/süreli ekleme, düzenleme ve sürüm/satış ayrıntısı hedefle karşılaştırıldı. Kullanıcı net ciro ve tekilleştirilmiş hak sahibi göstergesini, native filtreyi, gerekçeli durum değişimini, rezervasyon/iade ve yayın onayını, mevcut kapsamın korunmasını onayladı.
  - [x] [WF05](../../../docs/workflows.md#wf05) ile satışa açma/kapama, arşiv ve arşivden satışa kapalı çıkarma, yeni sürüm ve yazma sonrası okuma. Önceki satışın kayıtlı sürümü ve yetkili aktif hak sahibi sayısı korunur. [Tarayıcı regresyonu](../e2e/auth-products.spec.ts)
  - [x] [XREQ-091](../../../docs/requests.md#xreq-091) tüketicisi [PR 612](https://github.com/SXQHex/FtkSaaS/pull/612) ile main'e girdi ve development'a teslim edildi. Satırda ve yayın başlığında `version_number`, satış geçmişinde `product_version_number`; Tümü `not_archived`; Sürümler ve Son satışlar `newest_first`; `product_publish_v1.draft` ile taslak saklama, yükleme, silme ve incelenen taslağı tüketerek yayın; yayın adımında `version_note`; `terms.suggested_validity_days` ile Geçerlilik günü; Grup/Özel/Atölye seçimi `usage_targets` ve tek biçimde `session_formats` olarak yazılır. [Tarayıcı regresyonu](../e2e/auth-products.spec.ts)
  - [x] Paket formunda alan bazlı hata, ilk hataya odak ve erişilebilir hata ilişkisi doğrulanır. Yeni paket TRY kullanır, mevcut paket para birimini korur. Kullanım sınırı süreli pakette gösterilir. Dondurma açıldığında süre dondurulan gün kadar uzar. Doğrulanmış yayın paneli kapatır ve sonucu sayfada gösterir. [Form ve yayın regresyonu](../e2e/auth-products.spec.ts)
  - [x] Liste, ekleme, düzenleme, taslak ve yayın inceleme durumları açık ve koyu temada 20 Linux referansıyla korunur. [Görsel kilit](../e2e/auth-products.spec.ts) · [Kilit teslimi #617](https://github.com/SXQHex/FtkSaaS/pull/617) · [İlk main doğrulaması](https://github.com/SXQHex/FtkSaaS/actions/runs/49504374773) · [Güncel referans karşılaştırması](https://github.com/SXQHex/FtkSaaS/actions/runs/50468923607)
  - Hedefle kalan onaylı farklar: Paket bazlı negatif ders değeri kullanıcı kararıyla yoktur, merkez değeri geçerlidir. Geçerlilik günü satış tarihini yalnız önerir. Sınıf veya etkinlikle sınırlı yayımlanmış kapsam yeni sürümde aynen korunur. Kapsam native merkez ve disiplin seçimiyle tanımlanır. Para birimi, rezervasyon biçimi, iade hesabı ve dondurmanın geçerliliği uzatması zorunlu paket koşullarıdır. Yeni paket ve ad değişikliği de yayından önce etki onayından geçer; taslak yalnız mevcut paketin yeni sürümü için saklanır. Sürüm geçmişinde değişiklik listesi yerine yayımlanan sürüm notu gösterilir. Geçmiş sayfalanır. Varsayılan dondurma kapalıdır, politika değeri uydurulmaz.

<a id="finans-kabulu"></a>

- [ ] **[Finans](../design-reference/index.html#finans)** · `finance`. Canlı sayfa kabulü açık.
  - [x] **Görsel regresyon kilidi.** [Kilit kapsamı](#kabul-kilit-testleri) GitHub Linux tarayıcılarında doğrulandı ve main’e girdi. Üç sekme, İade ve düzeltme filtresi, borçtan tahsilat, iptal penceresi, etki onayı, sonuç uyarısı ve yöntem değişikliğinin form ve onayı için 40 referans masaüstü Chromium ve mobil WebKit’te açık ve koyu temada karşılaştırılıyor. [Liste ve filtre kilitleri](../e2e/lock-finans.spec.ts) · [Tahsilat kilitleri](../e2e/auth-finance.spec.ts) · [Kaynak, CI ve dağıtım kanıtı](handover.md#pr-623-finans-kilitleri)
  - [ ] Hareketler, Açık borçlar ve Alacaklar sekmelerini, sayaçları, hareket filtrelerini, üye aramayı ve her tablonun tutar, yöntem ve durum alanlarını karşılaştır. Dizin ay başından bugüne merkez saat dilimini kullanır. Tarih seçimi ve üye bazlı finans düğmesi kaldırıldı. Üye adına tıklanınca seçili kişi ve para birimi için finans açılır.
  - [ ] Tahsilat, iade ve düzeltmede tutar, yöntem, para birimi, gerekçe, etki ve yeniden okumayı test et. Açık borç satırından başlatılan tahsilat seçili borca uygulanır. Önceden oluşmuş alacak için üye finansındaki “Üye alacağını kullan” ayrı yetkili işlemdir. [WF08](../../../docs/workflows.md#wf08)
  - Yerel önizlemede Hareketler, Açık borçlar, Alacaklar ve Tahsilat al panelleri 1440×930 ve 390×930 CSS pikselde iki temada karşılaştırıldı. İlk özet kartı masaüstünde 95, mobilde 113 piksel, ilk tahsilat satırı masaüstünde 57, mobilde 67 piksel ve tabloların başlangıç konumu aynı ölçüldü. Tahsilat ve düzeltme, listeyi arkada koruyan sağ paneli açar. Tahsilat seçili borcun gerçek tutarıyla başlar, ekranda ana para birimiyle gösterilir ve gönderimde alt birime tam olarak çevrilir. Tarih, yetki, etki onayı ve kaynak yeniden okuması korunur. Devam cursor'ı veya geri gidilecek sayfa olduğunda ortak [Pagination](../../../packages/ui/src/components/pagination.tsx) kullanılır.
  - TRY tutarlarında yalnız lira simgesi gösterilir. Diğer para birimleri ayrı gösterilir. İade ve düzeltme seçeneği mobilde diğer işlem türleriyle tek sırada kalır ve aynı sunucu cursor’ını kullanır. Tahsilat iptali ortalanmış gerekçe penceresinde güncel sunucu etkisini ve açık onayı gösterir. Kesin sonuçta pencere kapanır ve Finans içeriğinde standart sonuç uyarısı görünür. Borç yeniden açıldıysa uyarıda üye adı ve sunucunun hesapladığı borç tutarı gösterilir. İşlem sonucu belirsizken aynı işlem anahtarıyla sonuç doğrulanabilir. Düzelt içindeki yöntem değişikliği de sunucu etkisini onaydan önce gösterir. Başarıda bağlı hareket, güncel yöntem ve merkez dizini yeniden okunur. Merkez dizininde ve üye finansında sunucunun iptal edildiğini bildirdiği tahsilat “İptal edildi” etiketi ve üstü çizili tutarla kalır. İptal ve düzeltme eylemleri tekrar sunulmaz. [XREQ-092](../../../docs/requests.md#xreq-092)

- [ ] **[Hakediş](../design-reference/index.html#hakedis)** · `earnings`. [Dizin, ödeme ve düzeltme regresyonu](../e2e/auth-earnings.spec.ts)
  - [ ] Dönem düğmeleri, Eğitmenler/Satırlar/Ödemeler sekmeleri, göstergeler ve her satırdaki hesap veya anlaşma, ödenen, kalan, durum ve not alanlarını karşılaştır.
  - [ ] Aynı eğitmen için yeni anlaşma yürürlüğe girdiğinde sayfayı yenilemeden güncel ücreti ve sürümü, geçmiş hakedişte ise özgün sürümü doğrula. Birden fazla hakediş seçildiğinde önizlemedeki tam ve kısmi ödeme sayıları, seçim sırasından bağımsız olarak en eski hakedişten başlayan dağıtımla eşleşmeli.
  - [ ] Ödeme kaydı, varsa fazla ödeme onayı ve yetkili düzeltmede güncel bakiye etkisini, sayfalama ve işlem sonrası satırları doğrula. [WF14](../../../docs/workflows.md#wf14)
  - **Görsel kabul · 19 Aralık 2026.** Kullanıcı 1440×930 ve 390×930 boyutlarında açık ve koyu temada Eğitmenler, Satırlar ve Ödemeler sekmelerinin (7/8/6 sütun) ve iki ödeme çekmecesinin 20 hedef/uygulama karşılaştırmasını onayladı. Eğitmenler tablosunun ilk satırı masaüstünde 345 px, mobilde 648 px konumunda başlıyor. Satır yükseklikleri 64 ve 82 px. Satırlar sekmesi 15 kayıtla açılır. Devam sayfası varsa sunucu cursor’ı ve ortak sayfalama kullanılır.
  - **[XREQ-093](../../../docs/requests.md#xreq-093) · Yerel uygulama.** Üç sekme filtreli toplamı gösterir. Satırlarda süre, katılım ve hesap dökümü kapanış revizyonundan gelir. Ödemelerde güncel net tutar, bağlı hakediş bakiyeleri, kullanılmamış avans ve yönetim notu ayrı gösterilir. Tam avans ve bakiye üstü tutar için tam fark onaylanır. Değişken ücretlerde asgari hakediş tanımlanabilir. Yeni alanların görsel kabulü, aday CI ve gerçek ortam doğrulaması açık.
  - **[WF14](../../../docs/workflows.md#wf14) · [Seans teklifleri](../e2e/auth-instructor-offers.spec.ts).** Merkez yöneticisi Seans Detayı’ndan bir veya birden çok uyumlu seansı ücret koşullarıyla teklif edebilir ve bekleyen teklifi geri çekebilir. Seans başına tutar doğrudan girilebilir veya sabit ücretli anlaşmadan yalnız o teklif için değiştirilebilir. Eğitmen Programım’da kendi teklifinin tüm seansları için kabul veya ret verir. Görev kabul ile kesinleşir. Ücretli seanslarda onaylı eğitmen olmadan yoklama kapanmaz. [Takvim doğrulaması](../src/features/schedule/schedule-command.test.ts)

<a id="raporlar-kabulu"></a>

- [ ] **[Raporlar](../design-reference/index.html#raporlar)** · `reports`. [WF10](../../../docs/workflows.md#wf10) · [XREQ-094](../../../docs/requests.md#xreq-094) · [Kaynak ve yayın kanıtı](handover.md#pr-630-raporlar)
  - [x] **Görsel kabul · 21 Aralık 2026.** Kullanıcı 1440×930 ve 390×930 boyutlarında açık ve koyu temadaki 32 hedef/uygulama karşılaştırmasını onayladı. Kapsam Özet, özel aralık, Dışa aktar, Tahsilat ve borç sekmesindeki Üye, Eğitmen ve Paket kırılımları, Eğitmen ve adaylar ile Dosyalar görünümleridir.
  - [x] **Veri ve işlem regresyonu.** [Hesap testleri](../src/features/reports/report-groups.test.ts) aynı dersin açık ve kapalı seanslarını dolulukta birlikte sayar, katılım oranına yalnız kapanan yoklamaları alır. [Seans](../src/features/session-detail/session-detail-query.test.ts) ve [finans](../src/features/finance/finance-query.test.ts) işlemlerinden sonra ilgili raporlar merkez kapsamında yenilenir. [Tarayıcı testleri](../e2e/auth-reports-native.spec.ts) dönem, para birimi, etkinlik geliri, son ödeme, kullanılabilir hak, eğitmen cirosu, içe aktarma, CSV kurtarma ve indirme süresini kapsar.
  - [ ] **Görsel kilit.** [Sekiz görünüm](../e2e/auth-raporlar.spec.ts) için [32 Linux referansı](../e2e/auth-raporlar.spec.ts-snapshots/) üretildi. [Adayın](handover.md#raporlar-gorsel-kilitleri) masaüstü Chromium ve mobil WebKit karşılaştırmalarıyla ana dal kanıtını doğrula.
  - [ ] **Gerçek ortam.** Yetkili merkezde dönem ve para birimi bazında paket satışlarıyla etkinlik kayıtlarını, ders katılımını ve eğitmen payını kaynak işlemlerle karşılaştır. Tahsilat sonrasında son ödeme ve açık borcu yeniden oku. Yetkili CSV’nin dönemini, satır sayısını, indirme ve erişim süresini doğrula.

<a id="studyo-kabulu"></a>

- [ ] **[Stüdyo](../design-reference/index.html#studyo)** · `studio`. [Sekmeler ve form regresyonu](../e2e/auth-studio.spec.ts)
  - [x] **Yerel karşılaştırma.** Kurulum kartı ve beş sekme ile eğitmen, ders türü, salon ve tatil için ekleme ve ayrıntı panelleri, ayrıca anlaşma sürümü paneli 1440×930 ve 390×930 boyutlarında açık ve koyu temada karşılaştırıldı. [Haftalık sayılar](../src/features/studio/studio-week.ts) merkez saatinde o hafta başlayan seanslardan gelir. İptal, etkinlik ve önceki haftadan taşan seans sayılmaz. Seans görevi ders yetkisi vermez.
  - [ ] **Görsel onay.** Eğitmen eklerken zorunlu ad soyad, e-posta ve dersler ilk ekrandadır. [Davet akışında](../e2e/auth-studio-enrollment.spec.ts) ders seçimleri davetle sunucuya kaydedilir. [Tek adımlı davet ve otomatik ders ataması](../../../docs/requests.md#xreq-112) kabul ve başka oturum senaryolarıyla doğrulanır. Eğitmen düzenlemede e-posta salt okunur. Ders türü formunda disiplin seçilir. Süre, kontenjan ve salon programdan okunur. Program kaydı yoksa süre ve salon için disiplin önerileri gösterilir. Yeni tek seans veya haftalık seri için ders seçildiğinde, yayımlanmış süre ve salon önerileri mevcut alanları önceden doldurur. [Program testleri](../e2e/auth-studio-resources.spec.ts) ön doldurmayı ve elle girilen değerleri kapsar. Ders–salon uyum matrisi ve salon formları ile listesindeki Kullanım alanı kaldırıldı. Disiplin, uygunluk dönemi ve ücret sözleşmesi alanları korunur. [Stüdyo verisi ve işlem sınırlarının](../../../docs/requests.md#xreq-111) gerçek ortam kabulü açık. Kullanıcı onayından sonra görsel kilitleri oluştur.
  - Eğitmen listesi ders atamalarını toplu disiplin okumasından ve haftalık seans görevlerinden gösterir. Ders türünde ve Program’daki seansta disiplin adı görünür. Sıfır seans ile okunamayan takvim ayrı gösterilir. Haftalık uygunlukta salon ve birden fazla saat aralığı desteklenir. Dönem seçimi ve yeni dönem işlemi tek satırdadır. Haftalık kartta tarih seçicisi bulunmaz ve mevcut dönem tarihleri korunur. Saatsiz açık gün 00:00–24:00 sayılır. Haftalık uygunluk kaydı bulunmayan eğitmen için tüm günler 00:00–24:00 uygundur. [WF03](../../../docs/workflows.md#wf03)
  - [ ] **Tatiller** sekmesinin başlığı **Tatil ve İzinler**. Tatili kaydetmeden önce etkilenen seans ve rezervasyon sayıları gösterilir. Seans iptali güncel önizlemeye bağlıdır ve üye bildirimi seçilebilir. Yönetici bekleyen eğitmen izinlerini gerekçe girerek onaylar veya reddeder. Gerçek ortamda izin kararını, haftalık uygunluğu, hak iadesini, bildirim seçimini, anlaşma yürürlük tarihini, haftalık tahmini ve belge kabul durumunu doğrula. [WF02](../../../docs/workflows.md#wf02) · [WF03](../../../docs/workflows.md#wf03) · [WF14](../../../docs/workflows.md#wf14)

- [ ] **[Merkezler](../design-reference/index.html#merkezler)** · `centers`. [Merkez, hesaplaşma ve rapor regresyonu](../e2e/auth-business-centers.spec.ts)
  - [ ] Merkezler, Yöneticiler, Politikalar, Disiplinler, Kişiler, Başvurular, Hesaplaşma ve Birleşik rapor sekmelerini karşılaştır. Merkez ekle formunda zorunlu/isteğe bağlı alanları ve ilk yönetici seçimini doğrula.
  - [ ] Organizasyon ile merkez yetkisini, politika mirası ve disiplin durumunu, kişi dizini ve başvurunun merkez kapsamını test et. [WF02](../../../docs/workflows.md#wf02)
  - [ ] Hesaplaşmanın hareket, talep, yetki ve kararlarını, birleşik raporda kapsam ve toplamı yayımlanmış Business yetkilerine göre doğrula. [WF18](../../../docs/workflows.md#wf18)

<a id="belgeler-kabulu"></a>

- [ ] **[Belgeler](../design-reference/index.html#belgeler)** · `documents`. [Hedef görünüm ve yayın regresyonu](../e2e/auth-belgeler.spec.ts) · [Yükleme, belirsiz sonuç ve katalog regresyonu](../e2e/auth-documents.spec.ts) · [Dizin regresyonu](../e2e/auth-documents-directory.spec.ts)
  - [x] **Görsel kabul · 24 Aralık 2026.** Kullanıcı üç sekmeyi, içerik penceresini ve belge çekmecesini hedefle eşit kabul etti. Karşılaştırma 1440×930 ve 390×930 boyutlarında, açık ve koyu temada yapıldı.
  - [ ] **Görsel kilit.** [Altı görünüm](../e2e/auth-belgeler.spec.ts) açık ve koyu temada kilitlenir: belge listesi, kabul durumu, içerik kataloğu, içerik penceresi, sürüm çekmecesi ve yayın etkisi. Masaüstü Chromium ve mobil WebKit referanslarıyla ana dal kanıtını doğrula.
  - [ ] Dosya ve dijital metin yayınını, yeniden kabul kararını, eski sürüm kabulünü ve katalogdan yeni sürüm açmayı gerçek ortamda doğrula. [WF11](../../../docs/workflows.md#wf11)
  - Açık karşılaştırma farkları: Katalogda Eğitmen anlaşması satırı yok; koşullar her seans teklifinde onaylanır ([WF14](../../../docs/workflows.md#wf14)). Katalog yalnız yayımlanmış dijital belgeleri ve varsa çevirilerini listeler, kod belge kimliğinin kısa halidir. Yayındaki ana metin taslağa değil yeni sürüm çekmecesine açılır, çünkü kabul belge sürümüne bağlıdır. İngilizce çeviri ekleme eylemi hedefte yok, yayımlanmış çeviri işlemi için korunur. Taslak satırı gereken işlemi göstermez ve yüklenmiş dosyanın adı değişmez. Yayın etkisinde seans sayısı yok. Sürüm etiketi ekranda sorulmaz, sıradaki sürüm numarasından üretilir. Tarihsel kabul kayıtları ayrı satır olarak gösterilmez. Belge başına ayrı okuma [XREQ-101](../../../docs/requests.md#xreq-101) kapsamındadır.

<a id="denetim-kabulu"></a>

- [ ] **[Denetim](../design-reference/index.html#denetim)** · `audit`. [Denetim ve iş takibi regresyonu](../e2e/auth-audit-native.spec.ts)
  - [ ] Denetim kaydı ve İşlemler sekmelerini, arama/dönem filtrelerini, Zaman, Kişi, İşlem, Nesne, Sonuç sütunlarını ve kayıt ayrıntısını karşılaştır.
  - [x] **Görsel kabul · 22 Aralık 2026.** Kullanıcı Denetim kaydı ve İşlemler sekmelerini hedefle eşit kabul etti.
  - [ ] **Görsel kilit.** [Beş görünüm](../e2e/auth-denetim.spec.ts) açık ve koyu temada kilitlenir: kayıt listesi, kayıt ayrıntısı, reddedilen deneme, işlem listesi ve Dikkat gerektiren süzgeci. Kabulden sonra eklenen İşlemler araması, dışa aktarma kapsamı, Gerekçe satırı ve yeni iş türleri kullanıcının görsel kabulünü bekler. Masaüstü Chromium ve mobil WebKit referanslarıyla ana dal kanıtını doğrula.
  - [ ] Arka planda dışa aktarma ve indirme, seans ve etkinlik bildiriminin yeniden gönderilmesi, hesap ve organizasyon silmenin izlenmesi, kısmi sonuç ve tekrar deneme durumlarını yalnız yayımlanmış işlem kapsamında doğrula. [WF00](../../../docs/workflows.md#wf00) · [WF10](../../../docs/workflows.md#wf10)
  - Karşılaştırılan görünümler: Denetim kaydı, kayıt ayrıntısı ve İşlemler, 1440×930 ve 390×930 boyutlarında açık ve koyu temada. İşlem, nesne, durum ve hata kodları [yayımlanmış sözleşmeden](../src/features/audit/audit-labels.test.ts) Türkçe adlandırılır, bilinmeyen kod olduğu gibi görünür. En yeni kayıt ve işlem önce gelir. Türkçe işlem adı ve kısa kayıt numarası [yayımlanmış işlem listesiyle](../src/features/audit/audit-operations.ts) aranır. Nesne adı, gerekçe, eski ve yeni değer, cihaz, yaklaşık konum ve saklama süresi kaydın kendisinden okunur, tutar ve seans saati gibi ek bilgi [kendi yetkili okumasından](../src/features/audit/audit-subject.ts) gelir. Başarısız ve reddedilen denemeler sonuç filtresiyle birlikte gösterilir. Biten işlemin adı, değişen değerleri ve gerekçesi denetim kaydından okunur. Dikkat gerektiren, Çalışıyor ve Yeniden denenecek kartları listeyi süzer. Otomasyon çalışmaları İşlemler listesinde yer alır, başarısız satırları buradan yeniden denenir. Kaydın ayrıntısı gerekçeyi ayrı satırda, [bildirimin sonucunu ve ulaşmayan üyeleri](../src/features/audit/audit-dispatch.ts) Ayrıntı bölümünde gösterir; İşlemler bağlantısı yalnız kaynağın o kayda bağladığı iş için açılır. Yeniden başlatılabilen rapor özgün kapsamıyla burada tekrar başlatılır. İş satırı dosya adını, deneme sayısını ve hata nedenini gösterir. Başarısız içe aktarma kayıtlı dosyasıyla burada yeniden önizlenir, dosyası kullanılamıyorsa içe aktarma ekranına götürür. Otomasyon çalışmaları başladığı anda tek satırla görünür ve bitince aynı satır sonucu yazar. Merkezdeki kişilerin [giriş ve güvenlik olayları](../src/features/audit/audit-log.ts), okuyanın kapsamı kadar, Denetim kaydındadır. Belge ve paket kayıtları sürüm numarasını taşır.
  - Açık karşılaştırma farkları: IP adresi yerine yaklaşık şehir, sabit süre yerine kaynağın saklama kuralı gösterilir. Denemede yalnız kaynağın sakladığı tutar, adet ve tarihler görünür. İade hatasında kart sağlayıcısının ret nedeni, rol satırında hedefteki Resepsiyon adı ve ayar satırında hedefteki Rezervasyon bölümü yayımlanmış kaynakta yok ([XREQ-095](../../../docs/requests.md#xreq-095)). Dışa aktarma ekrandaki süzgeçlere uyan kayıtların tümünü içerir, düğmenin yanında kapsam ve kayıt sayısı yazar; Başarısız süzgecinde dosya bütün sonuçları taşır. Menüdeki Denetim sayacı ve hedefin deneme amaçlı rol seçicisi yok. Giriş kaydında yaklaşık şehir gerçek ortamda kullanıcı tarafından görüldü. Kayıtlı dosyayla yeniden denemenin gerçek ortam kabulü açık. İşlemler sekmesi yalnız [başladıktan sonra kendi başına süren işleri](../../../docs/workflows.md#xreq-104) gösterir; hedefteki önizleme, hakediş, iade ve paket yayını satırları kullanıcı kararıyla yalnız Denetim kaydındadır. Başkasının başarısız içe veya dışa aktarmasını yetkili yönetici kendi adına yeniden başlatır, dosyayı yalnız başlatan indirir. Bu akışların gerçek ortam kabulü açık. Kaynak geçici olarak yanıt vermezse okuma bir kez yinelenir, okunmuş liste ekranda kalır; denetim kaydı okumasının kaynaktaki süresi ayrıca izlenir ([XREQ-100](../../../docs/requests.md#xreq-100)). İşlem satırı hedefin kalıbıyla yazılır: başlıkta işin ve konusunun adı, altında işlem numarası ve [sonuç cümlesi](../src/features/audit/audit-operation-rows.tsx). Eski ve yeni değer, tutar, etki sayısı ve başarısızlık nedeni kaynağın yayımladığı satırdan gelir, bunların gerçek ortam kabulü açık ([XREQ-098](../../../docs/requests.md#xreq-098)).

- [ ] **[Hesabım](../design-reference/index.html#hesap)** · `/account`. [Profil, güvenlik ve oturum regresyonu](../e2e/auth-flow.spec.ts)
  - [ ] Profil, Güvenlik ve Oturumlar sekmelerini, fotoğraf ve kişi alanları, takvim bağlantısı, görünüm tercihleri, doğrulama durumları, güvenlik geçmişi ve oturum satırlarıyla karşılaştır.
  - [ ] Profil kaydet/vazgeç, parola/MFA, bağlantı kaldırma, oturum kapatma ve silme akışlarını kendi hesap kapsamındaki gerçek sonuçlarla test et. [WF01](../../../docs/workflows.md#wf01) · [WF17](../../../docs/workflows.md#wf17)
  - [x] Eğitmen Bugün, Eğitmen Programım ve Üye Dersleri hafta başlangıcını etkin arayüz dilinden alıyor. Görünüm, kayıtlı eski hafta tercihiyle açılıyor ve bu alanı kullanıcıya sunmuyor. [Eğitmen hafta regresyonu](../e2e/auth-instructor-flows.spec.ts) · [Üye hafta regresyonu](../e2e/auth-member-classes.spec.ts) · [Görünüm regresyonu](../src/features/account/appearance-panel.test.tsx) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
  - Açık karşılaştırma farkları: Doğrulanmış adresin yanında native e-posta değiştirme eylemi var. Güvenlik geçmişi yayımlanmış olay türü ve zamanını gösterir. Parolanın son değişiklik tarihi, güvenlik olayı cihazı ve IP alanları yayımlanmış okumada yok. Oturum sütunundaki zaman native son yenileme zamanıdır. Hedefteki kurgusal giriş ekranları kartı ürün akışında yer almaz. Stüdyo ve eğitmen takvimleri güncel kapsam yetkileriyle açılır. Görünüm yayımlanmış kullanıcı tercihi seçeneklerini kullanır.

#### Eğitmen (4)

- [ ] **[Bugün](../design-reference/index.html#egt-bugun)** · `/instructor/today`.
  - [ ] Bugünkü seanslar ve haftanın sonraki seansları bölümlerini, seans satırı bilgilerini, durumları, boş listeleri ve Haftalık programım bağlantısını karşılaştır.
  - [ ] Stüdyo saatinde gün ayrımını, etkin dile göre hafta sınırını ve yalnız yetkili atamalara ait seansların doğru ayrıntıya açılmasını doğrula. [WF03](../../../docs/workflows.md#wf03)
  - **Fark kaydı.** Görünen gün, seans grupları ve takvim sorgusu [hesap saat dilimini](development.md#tarih-saat-ve-tutar-görünümü) kullanır. Hafta başlangıcı etkin arayüz diline bağlı. Durum ve seans eylemi merkezde yayımlanan yoklama penceresi ile canlı okumadan gelir. [Tarayıcı regresyonu](../e2e/auth-instructor-flows.spec.ts)

- [ ] **[Programım](../design-reference/index.html#egt-program)** · `/instructor/schedule`.
  - [ ] Hafta başlığı, gün sırası, önceki/sonraki ve Bu hafta eylemleri, seans kartları, boş gün ve mobil kaydırmayı karşılaştır.
  - [ ] Türkçede Pazartesi ve `en-US` dilinde Pazar başlangıcını, okunan tarih aralığını ve yetkili seans ayrıntısı geçişini test et. [WF03](../../../docs/workflows.md#wf03)
  - **Fark kaydı.** Program gün grupları, saat ve ayrılmış yer sayısı seçili merkezin atanmış seanslarından gelir. Ajanda hedef görünüm olarak açılır. Hafta görünümü aynı yetkili seansları gösterir. Seçilen hafta URL’de tutulur. Programdan açılan seansın geri eylemi aynı haftaya döner. [Tarayıcı regresyonu](../e2e/auth-instructor-flows.spec.ts)

- [ ] **[Seans yoklaması](../design-reference/index.html#egt-seans)** · `/instructor/sessions/$sessionId`.
  - [ ] Geri bağlantısı, seans özeti, durum rozetleri, fiilî başlangıç/gerekçe, yoklama satırları ve durumuna bağlı eylemleri karşılaştır.
  - [ ] Yetkili eğitmen/asistan için zaman penceresini, başlatma, işaretleme, kapatma ve düzeltme isteğini doğrula. Kapalı yoklama ve sonuçlanan düzeltme isteğindeki izinli görünümü test et. [WF07](../../../docs/workflows.md#wf07)
  - **Fark kaydı.** Başlatmada gün, fiilî saat ve gerçek gerekçe ayrı doğrulanır. İşaretler kullanıcı kaydedince yazılır. Atanmış asistan pencere içinde başlatır ve işaretler. Kapatma yetkisi atanmış eğitmendedir. Düzeltme isteği yalnız atanmış eğitmende ve kapanış revizyonu başına bir kez açıktır. Talep sonucu, yoklamaya uygulanmış bir düzeltmeden ayrı okunur. [Tarayıcı regresyonu](../e2e/auth-instructor-flows.spec.ts)

- [ ] **[Hakedişim](../design-reference/index.html#egt-hakedis)** · `/instructor/earnings`.
  - [ ] Dönem seçimi, hakediş/ödenen/kalan göstergeleri, Seans satırları ve Ödemeler sekmeleri ile tarih, hesap, durum, tutar ve not alanlarını karşılaştır.
  - [ ] Kendi kayıtlarıyla sınırlı dönem okumasını, kapatılmış seans ve ödeme/düzeltme bilgisini, boş dönem ve toplamları doğrula. [WF14](../../../docs/workflows.md#wf14)
  - **Fark kaydı.** Hakediş ve ödeme dönemleri ayrı okunur. Tutar ve kalan para birimine göre yayımlanmış toplamdan gelir. Güncel net ödeme ve kullanılmamış avans gösterilir. Yönetim notu eğitmenin kendi hesap okumasına dahil edilmez. Tarihsel seans başlığı, süre, katılan sayısı ve anlaşma sürümü yalnız dönen kayıttan gösterilir. [Tarayıcı regresyonu](../e2e/auth-instructor-earnings.spec.ts)

#### Üye (6)

- [ ] **[Dersler](../design-reference/index.html#m-dersler)** · `/member/classes`.
  - [ ] Hafta gezinmesi ve gün grupları, sıradaki ders, rezervasyon kuralı notu ve ders satırındaki saat, eğitmen, salon, durum ve eylemleri karşılaştır.
  - [ ] Türkçe ve `en-US` hafta sınırlarını, kayıt, bekleme sırası ve yer teklifi durumlarını test et. Hak, borç, belge, zaman ve kapasite engellerini güncel yetkili sonuçla doğrula. [WF06](../../../docs/workflows.md#wf06) · [WF19](../../../docs/workflows.md#wf19)
  - **Fark kaydı.** Hafta başlangıcı etkin arayüz dilinden, yerel sınırlar [hesap saat diliminden](development.md#tarih-saat-ve-tutar-görünümü) gelir. Sıradaki ders, yetkili üye özeti ve eşleşen takvim kaydıyla gösterilir. Sayfanın altındaki kural notu her dersin güncel veya rezervasyona sabitlenmiş koşullarına yönlendirir. Genel bir saat veya gün eşiği varsayılmaz. [Tarayıcı regresyonu](../e2e/auth-member-classes.spec.ts)

- [ ] **[Rezervasyonlarım](../design-reference/index.html#m-rez)** · `/member/reservations`.
  - [ ] Yaklaşan, Bekleme listesi ve Geçmiş bölümlerindeki satır sırasını, tarih ve durumları, sıra/teklif bilgisini ve boş bölüm bağlantılarını karşılaştır.
  - [ ] Kendi kayıtlarıyla sınırlı iptal, teklif kabul/ret ve sıradan ayrılma akışlarını, geç iptal etkisi, teklif süresi ve sonuç sonrası güncel hak/rezervasyon okumasıyla doğrula. [WF06](../../../docs/workflows.md#wf06) · [WF19](../../../docs/workflows.md#wf19)
  - **Fark kaydı.** Yaklaşan, Bekleme listesi ve Geçmiş ayrı yetkili kaynaklardan okunur. Yaklaşan boşsa Derslere göz at bağlantısı görünür. Hedefteki sıra numarası mevcut üye kaydında paylaşılmıyorsa bilinmiyor durumu gösterilir. Aktif teklifin süresi native zamanla değerlendirilir. [Tarayıcı regresyonu](../e2e/auth-own-reservations.spec.ts) · [Bekleme listesi](../e2e/auth-own-waitlist.spec.ts)

- [ ] **[Haklarım](../design-reference/index.html#m-haklarim)** · `/member/entitlements`.
  - [ ] Paket adı/sürümü, kullanılabilir ve toplam hak, süre, ayrılmış/kullanılmış hak ve ödeme satırlarının gösterimini karşılaştır. Süreli hak, biten hak ve boş paket durumlarını ayrı kontrol et.
  - [ ] Hak, ödeme ve varsa açık borcu kendi merkezindeki yetkili sonuçtan doğrula. Para birimini, tarih ve tutar biçimini ve sayfa geçişinde güncel toplamları test et. [WF05](../../../docs/workflows.md#wf05) · [WF08](../../../docs/workflows.md#wf08)
  - **Fark kaydı.** Paket etiketi satın alınan sürümün yerleşik adıdır. Kullanılabilir hakkın yanında yayımlanmış başlangıç kredisi gösterilir. Süreli hakta geçerlilik ve varsa kota görünür. Hedefteki ödeme yöntemi ve satış açıklaması için doğrulanabilir üye alanı eksik. Para birimi ve paket seçimleri yetkili kaynaktaki birden çok değer için açıktır. [Tarayıcı regresyonu](../e2e/auth-own-entitlements.spec.ts)

- [ ] **[Özel ders](../design-reference/index.html#m-ozel)** · `/member/private-lessons`.
  - [ ] Yeni talep, talep çekmecesindeki alanlar, istenen zaman ve yanıt satırları ile bekleyen, alternatif, onay, ret ve geri çekme durumlarını karşılaştır.
  - [ ] Talep oluşturma, alternatif yanıtlama ve geri çekmeyi kendi kayıtları, tarih/pencere ve belge sınırlarıyla test et. Kesin rezervasyon sonucunu merkez onayından sonra doğrula. [WF06](../../../docs/workflows.md#wf06)
  - **Fark kaydı.** Yeni talep mevcut disiplin ve isteğe bağlı eğitmen kataloğunu kullanır. Öğrenci alternatif kabul edebilir veya talebini geri çekebilir. Ayrı öğrenci ret işlemi yayımlanmamış. Nihai rezervasyon ve belge kapısı yetkili merkez onayıyla değerlendirilir. [Tarayıcı regresyonu](../e2e/auth-own-private-lessons.spec.ts)

- [ ] **[Bildirimler](../design-reference/index.html#m-bildirim)** · `/inbox?view=member`.
  - [ ] Üye kabuğu, liste boş durumu, okundu ve okunmadı satırları, zaman/özet, Tümünü okundu yap ve ilişkili eylem bağlantısını karşılaştır.
  - [ ] Bildirimin kendi alıcı kapsamını, açılan hedefin güncel durumunu ve okundu sonrası sayaç/listenin yenilenmesini doğrula. [WF11](../../../docs/workflows.md#wf11)
  - **Fark kaydı.** Üye listesi tarih, okunmamış işareti, özet ve varsa native e-posta teslimat durumunu gösterir. Satır sonundaki Aç eylemi önce yetkili ayrıntıyı, ilişkili eylem ise güncel native hedefi açar. Arama, süzgeç ve toplu seçim araçları listenin altında bulunur. [Tarayıcı regresyonu](../e2e/auth-inbox.spec.ts)

- [ ] **[Hesabım](../design-reference/index.html#m-hesap)** · `/member/account`.
  - [ ] Kişi bilgileri, Belgeler, Takvimime ekle, Bildirim tercihlerim ve Hesabı sil kartlarını ve görünen gezinme eylemlerini karşılaştır.
  - [ ] Kendi ad, telefon ve e-posta düzenlemesini, gerektiğinde yeni e-posta doğrulamasını, belge kabulü, takvim bağlantısı ve bildirim tercihlerini gerçek hesap/kapsam sonuçlarıyla doğrula. Silme ve çıkış koşullarını test et. [WF01](../../../docs/workflows.md#wf01) · [WF11](../../../docs/workflows.md#wf11) · [WF12](../../../docs/workflows.md#wf12) · [WF17](../../../docs/workflows.md#wf17)
  - **Fark kaydı.** Görünen ad ve doğrulanmamış telefon mevcut profil alanlarıdır. E-posta için ayrı değişiklik ve sağlayıcı onayı vardır. Takvim bağlantısı, tercih ve silme eylemleri mevcut yetki, önizleme ve yeniden okuma akışlarını kullanır. Birden çok kapsam varsa kapsam seçicileri açıktır. Çıkış mevcut native oturumu kapatır. [Tarayıcı regresyonu](../e2e/auth-member-account.spec.ts)

#### Giriş ve hesap yaşam döngüsü (11)

- [ ] **[Giriş](../design-reference/index.html#a-giris)** · `/login`.
  - [ ] Marka kabuğu, e-posta/parola alanları, parola kurtarma ve kayıt bağlantıları, Giriş yap ve Google eylemini karşılaştır.
  - [ ] Başarılı ve hatalı giriş, bekleyen e-posta doğrulaması, gerçek sağlayıcı dönüşü ve gerekiyorsa MFA yönlendirmesini test et. [WF01](../../../docs/workflows.md#wf01)
  - **Fark kaydı.** Örnek hesap ve kod notu çizimin önizlemesine aittir. Hatalı parola ve doğrulanmamış adres native sonuçla ayrılır. Bekleyen doğrulama hesap okuması, posta gönderimi veya oturum açma başlatmaz. Google ve gerekli TOTP mevcut native yollarını kullanır. [Tarayıcı regresyonu](../e2e/auth-flow.spec.ts)

- [ ] **[Kayıt](../design-reference/index.html#a-kayit)** · `/signup`.
  - [ ] Ad soyad, e-posta, parola gereksinimleri, kullanım şartları ve gizlilik onayı ile Hesap oluştur ve Giriş yap kontrollerini karşılaştır.
  - [ ] Uygun ve mevcut e-posta ön denetimini, form hatalarını ve native doğrulama adımına geçişi test et. Başarı ve hata metnini gerçek sonuçla doğrula. [WF01](../../../docs/workflows.md#wf01)
  - **Fark kaydı.** Başlık hesap açılmasını anlatır. Mevcut parola koşulu, parola tekrarı ve Google ile kayıt korunur. Çizimdeki kullanım şartları ve gizlilik onayı için hesap kaydı sırasında okunabilir sürüm ve kabul kaydı yayımlanmamıştır. Ön kontrol mevcut adres için kayıt oluşturmaz ve posta göndermez. [Kayıt sözleşmesi](../../../docs/settings.md#e-posta-parola-kayıt-tüketicisi)

- [ ] **[E-posta doğrulama](../design-reference/index.html#a-dogrula)** · `/verify-email`.
  - [ ] Bekleyen doğrulama ve E-postan doğrulandı görünümlerini, durum metnini, yeniden gönderme ve girişe dönüşü karşılaştır. Çizimdeki önizleme bağlantısının ürün karşılığını kaydet.
  - [ ] Native dönüş, geçersiz veya süresi dolmuş bağlantı ve yeniden gönderme sonucunda doğru hesap, durum ve sonraki rotayı doğrula. [WF01](../../../docs/workflows.md#wf01)
  - **Fark kaydı.** Native doğrulama e-postadaki bağlantıyla tamamlanır. Sağlayıcı yeniden gönderme sınırını uygular. Çizimdeki 20 saniyelik sayaç önizlemeye aittir. Callback başarıda izinli hesap rotasını açar. Doğrulama sayfası aynı native oturumun güncel hesabındaki doğrulanmış e-postayı okuyabildiğinde E-postan doğrulandı görünümünü gösterir. [Callback sözleşmesi](../../../docs/client-integration.md#statik-spa-transportu) · [Tarayıcı regresyonu](../e2e/auth-flow.spec.ts)

- [ ] **[Parola kurtarma](../design-reference/index.html#a-parola)** · `/forgot-password`.
  - [ ] E-posta girişini, Bağlantı gönder, E-postanı kontrol et ve Girişe dön durumlarını karşılaştır. Çizimdeki önizleme bağlantısının ürün karşılığını kaydet.
  - [ ] Sağlayıcı isteği, güvenli geri bildirim ve bağlantının izinli dönüş rotasını test et. Kayıtlı adres bilgisi için yayımlanan gizlilik davranışını koru. [WF01](../../../docs/workflows.md#wf01)
  - **Fark kaydı.** Ürün kayıtlı adresi açıklamayan yanıtı ve native 60 dakikalık bağlantı süresini gösterir. Yeni parola ekranı e-postadaki tek kullanımlık native bağlantıdan açılır. [Native kurtarma sözleşmesi](../../../docs/settings.md#parola-değişimi-ve-güvenlik-bildirimi) · [Tarayıcı regresyonu](../e2e/auth-recovery.spec.ts)

- [ ] **[Yeni parola](../design-reference/index.html#a-yeni-parola)** · `/reset-password`.
  - [ ] Yeni parola, tekrar, parola koşulları ve kaydetme durumlarını karşılaştır. Geçerli, uyuşmayan ve eksik alanlarda hata/odak davranışını test et.
  - [ ] Geçerli, süresi dolmuş ve eksik kurtarma bağlamında native parola değişimi ve sonraki oturum/rota davranışını doğrula. [WF01](../../../docs/workflows.md#wf01)
  - **Fark kaydı.** Çizimdeki iki parola koşulu üründe yazarken güncellenen önerilerdir. Geçerli parola koşullarını native Auth uygular. Native kaydetme mevcut kurtarma oturumunu korur ve hesap aynı kullanıcı kapsamından yeniden okunur. Kurtarma oturumu sona ererse yeni bağlantı istenir. [Native parola sözleşmesi](../../../docs/settings.md#parola-değişimi-ve-güvenlik-bildirimi) · [Tarayıcı regresyonu](../e2e/auth-reset.spec.ts)

- [ ] **[İki adımlı doğrulama](../design-reference/index.html#a-mfa)** · `/mfa`.
  - [ ] Kod alanını, Doğrula, Kurtarma kodu kullan ve Girişe dön eylemlerini karşılaştır. Kurtarma seçeneğinin yayımlanan karşılığını kaydet.
  - [ ] Eksik, yanlış ve geçerli kod, varsa kurtarma yolu ve gerekli oturum güvenlik düzeyine ulaşınca izinli hedefe geçişi doğrula. [WF01](../../../docs/workflows.md#wf01) · [WF12](../../../docs/workflows.md#wf12)
  - **Fark kaydı.** Çizimdeki kurtarma kodu eylemi ve ekranı için yayımlanmış ürün desteği yoktur. Birden fazla doğrulanmış uygulaması olan hesapta uygulama seçimi açılır. Native doğrulama AAL2 düzeyine ulaştıktan sonra hesap yeniden okunur. Hesap okuma hatasında yeniden deneme yalnız bu okumayı tekrarlar. [Native TOTP sözleşmesi](../../../docs/settings.md#hesap-oturum-ve-totp-api-devri) · [Tarayıcı regresyonu](../e2e/auth-mfa.spec.ts)

- [ ] **[Stüdyo kurulumu](../design-reference/index.html#a-kurulum)** · `/account` üzerindeki stüdyo talebi ve ilk merkez kurulumu.
  - [ ] Üç adımın başlığı ve ilerlemesi, stüdyo bilgileri, salon/kapasite/ders türü, son özet, Geri, Sonra yaparım ve Devam durumlarını karşılaştır.
  - [ ] İlk talep `studio_setup_open_v1` ile yalnız stüdyo adını gönderir. Aynı anahtarla kurtarma ve doğrulanmış talep sonucu korunur. Kuruluş ancak Platform onayı sonrası yetkili okumada görünür. İlk merkez adımları ad ve saat dilimini doğrular. Yazma sonrasında merkez gerçek kapsam sorgusuyla doğrulanınca ayarları açılır. Salon, kapasite ve disiplin için merkez yetkisi ayrıca gerekir. [WF02](../../../docs/workflows.md#wf02) · [WF17](../../../docs/workflows.md#wf17) · [Tarayıcı regresyonu](../e2e/auth-studio-setup.spec.ts)

- [ ] **[Davet kabulü](../design-reference/index.html#a-davet)** · `/invite`.
  - [ ] Davet eden stüdyo ve rol, salt okunur e-posta, ilk hesap alanları, parola koşulları, şart onayı ve kabul eylemini karşılaştır.
  - [ ] Alıcı kabul öncesinde stüdyoyu, merkezi, görevini ve davet adresini görür. Hesabı yoksa yalnız parola belirler, hesabı varsa giriş yapar. Başka hesapla açılan davet kabul edilmez. Aynı anahtarla kurtarma ve son kapsam okuması korunur. Gerçek davet e-postasıyla kabulü doğrula. [WF04](../../../docs/workflows.md#wf04) · [Parola belirleme regresyonu](../e2e/auth-invitation-password.spec.ts) · [Kabul regresyonu](../e2e/auth-invitation.spec.ts)
  - [ ] **Görsel kilit.** [Altı görünüm](../e2e/auth-invitation-password.spec.ts) açık ve koyu temada kilitlenir: parola belirleme, eksik gereklilikler, hesabı olan alıcı, başka hesap uyarısı, kapalı bağlantı ve kabul sonucu. Kullanıcının görsel kabulünü ve masaüstü Chromium ile mobil WebKit referanslarının ana dal kanıtını doğrula.

- [ ] **[Süresi dolan davet](../design-reference/index.html#a-davet-bitti)** · `/invite/expired`.
  - [ ] Süre durumu, açıklama, Stüdyoya haber ver ve Girişe dön eylemini karşılaştır. Geçerlilik bilgisinin ve stüdyoya ulaşma eyleminin yayımlanan karşılığını doğrula.
  - [ ] Süresi dolmuş, geri çekilmiş ve geçersiz bağlantı `INVITATION_UNAVAILABLE` sonucunu paylaşır. Alıcıya kesin süre veya stüdyo için doğrulanmış bir iletişim eylemi dönmez. Yardım ekranı genel sonucu, doğru hesabı kontrol etme ve girişe dönüş eylemlerini gösterir. [WF04](../../../docs/workflows.md#wf04) · [Tarayıcı regresyonu](../e2e/auth-invitation-unavailable.spec.ts)

- [ ] **[Stüdyo ve merkez seçimi](../design-reference/index.html#a-alan)** · `/account/workspace`.
  - [ ] Stüdyo seçimi, merkez seçimi ve Erişimin yok görünümlerini, seçeneklerin durumunu, Devam et/Geri/Merkezi aç eylemlerini ve girişe dönüşü karşılaştır.
  - [ ] Korumalı rota yetkili organizasyonları ve merkezleri mevcut kapsam sorgusundan alır. Uygulama açılışında ve giriş sonrasında tek açık merkez varsa rolün ilk sayfası açılır: yönetim için Genel Bakış, eğitmen için Bugün, üye için Dersler. Birden çok seçenek varsa seçici açılır ve seçilen merkez aynı sayfayla başlar. Stüdyosu olmayan, kurulumu süren veya aboneliği kapalı hesap Hesabım'da kalır. Canlı `platform_scope.organizations` yetkisi olan operatör stüdyo sayısından bağımsız seçiciyi görür ve Platform konsolunu buradan açar. Seçici yalnız yönlendirir, yetkiyi backend her istekte denetler. Doğrudan Hesabım bağlantısında kişisel ayarlar erişilebilir kalır. Merkez seçimi sonrası aynı organizasyon yeniden okunur. Seçili merkez artık erişilebilir değilse başka bir merkeze otomatik geçilmez. Tek ve birden çok kapsam, eski bağlantı ve güncel rol/merkez geçişini doğrula. [WF02](../../../docs/workflows.md#wf02) · [Tarayıcı regresyonu](../e2e/auth-workspace.spec.ts) · [Operatör regresyonu](../e2e/auth-platform.spec.ts)

<a id="hesap-silme-sonucu-cizim-uyumu"></a>

- [ ] **[Hesap silme sonucu](../design-reference/index.html#a-silindi)** · `/account/deletion`.
  - [x] Hesabın silindi başlığı, kişisel bilgiler ve saklanan kayıtlarla ilgili açıklama ile Girişe dön eylemi hedefle karşılaştırıldı. Tamamlanmış sonuç ve silme takibi önizlemeleri açık ve koyu temada, masaüstü ve mobilde 6 Aralık 2026’da onaylandı.
  - [ ] Gerçek ortamda ara durumları, kesin silme makbuzunu ve saklanan kayıtları doğrula. Girişe dönüşte eski oturumun reddini ve aynı e-postayla açılan yeni hesabın eski bağlantıları devralmadığını test et. [WF17](../../../docs/workflows.md#wf17)
  - Sonuç, aynı işe ait geçerli tamamlanma zamanı ve boş bekleyen kapsam listesiyle açılır. Girişe dön, giriş sayfasını açar. Stüdyonun mali kayıtları ve yeni hesabın eski bağlantıları devralmaması ayrı saklama ve erişim kurallarındadır. [Hesap silme sözleşmesi](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md#hesap-silme) · [Tarayıcı regresyonu](../e2e/auth-account-deletion-result.spec.ts)

#### Herkese açık (3)

<a id="herkese-acik-ders-programi-cizim-uyumu"></a>

- [ ] **[Ders programı](../design-reference/index.html#p-takvim)** · `/public/$slug/calendar`.
  - [x] Yayın başlığı ve gezinme, tarih grupları, Ders türü filtresi, ders/doluluk satırları ve etkinlik kartı hedefle karşılaştırıldı. Açık ve koyu temada masaüstü ve mobil önizlemeler, aşağıdaki yayın farkları kayıtlı olarak 5 Aralık 2026’da onaylandı.
  - [x] Sentetik yayın verisiyle kapsam, ders filtresi ve sayfalama, açık ve kapalı yayın, doluluk izinleri ve kart içi etkinlik başvurusu aday tarayıcı koşularında geçti. Main kabulü aynı kaynak ağacını doğruladı. [#567 kaynak ve CI kanıtı](handover.md#pr-567-public-wf09)
  - [ ] Yayın adresi ve kapsamı, açık/kapalı form veya program seçeneği, görünür doluluk biçimi ve izinli Başvur geçişini gerçek yayın verisiyle doğrula. [WF09](../../../docs/workflows.md#wf09)
  - Ders türü filtresi kendi sunucu sayfalamasını kullanır. Etkinlikler aynı yayın adresinin filtresiz okumasından gelir. Müsait ve Dolu etiketleri yayımlanan doluluktan hesaplanır. Kalan yer sayısı biçimi için yayımlanan ayrı bir gösterim tercihi bulunmuyor. [Tarayıcı regresyonu](../e2e/auth-public-calendar-details.spec.ts)
  - Çizim iptal durumunu ve iki haftalık program aralığının dışındaki etkinlikleri de gösterir. Yayımlanan satır iptal durumu taşımıyor. Program mevcut iki haftalık yayın aralığını kullanır. [WF09](../../../docs/workflows.md#wf09)
  - Etkinlik kartı seçili merkezde kayıt eylemini açar ve yayımlanan etkinliğin tam kimliğini yeniden okur. Mevcut başvuru komutu e-posta alır ve inceleme bekleyen başvuru döndürür. Çizimdeki ad soyad, telefon, sürümlü onay ve kesin kayıt sonucu bu komutun yayımlanan kapsamında yer almıyor. [WF09](../../../docs/workflows.md#wf09) · [Tarayıcı regresyonu](../e2e/auth-public-application-submit.spec.ts)

<a id="basvuru-cizim-uyumu"></a>

- [ ] **[Başvuru](../design-reference/index.html#p-basvuru)** · `/public/$slug/apply`.
  - [x] Ad soyad, iletişim, ilgi alanı, mesaj sayacı ve izin onayı ile doğrulama, bekleme, başarı ve Yeni başvuru eylemi hedefle karşılaştırıldı. Açık ve koyu temada masaüstü ve mobil önizlemeler 5 Aralık 2026’da onaylandı.
  - [x] Sentetik form ve sağlayıcı yanıtlarıyla izin sürümü, bot kanıtı, kapalı yayın ve aynı işlem anahtarıyla kurtarma aday tarayıcı koşularında geçti. Main kabulü aynı kaynak ağacını doğruladı. [#567 kaynak ve CI kanıtı](handover.md#pr-567-public-wf09)
  - [ ] Gerçek yayında form sürümü ve izin kaydını, gerçek sağlayıcıyla bot doğrulamasını, kapatılan yayını ve belirsiz gönderim sonrasında tek başvuru sonucunu doğrula. [WF09](../../../docs/workflows.md#wf09)
  - Form, aynı kapsamdaki yayımlanmış disiplinleri takvim okumasından alır. Katalog sunulmayan bağlamda ilgi alanı metinle girilebilir. Yayımlanan onay metni, şartlı zorunlu alanlar ve aynı işlem anahtarıyla kurtarma ürün akışının parçasıdır. Güvenlik doğrulaması gerektiğinde görünür. Doğrulama başarısız olursa gönderme eylemi, yeni doğrulama başlatır ve geçerli kanıt gelene kadar komutu göndermeyi engeller. [Tarayıcı regresyonu](../e2e/auth-public-application-submit.spec.ts)
  - Hedef, bekleyen mükerrer başvuru için ayrı başarı metni gösterir. Yayımlanmış komut sonucu ortak `accepted` değerini taşır. Uygulama doğrulanmış ortak başarı durumunu gösterir. [API eşlemesi](../../../docs/functions.md)

<a id="yayinda-olmayan-sayfa-kabulu"></a>

- [x] **[Yayında olmayan sayfa](../design-reference/index.html#p-kapali)** · `/public/$slug/unavailable`. [Kapanış kanıtı](handover.md#pr-566-kapali-yayin-kabulu)
  - [x] Kapalı yayın başlığı, açıklaması, izinli işletme bilgileri ve gezinme hedefle karşılaştırıldı. Açık ve koyu temada masaüstü ve mobil önizlemeler 5 Aralık 2026’da onaylandı.
  - [x] Doğrudan URL, aynı kapsamı taşıyan Program ve Başvur bağlantıları ile yeniden yayına açılan sayfanın güncel okuması tarayıcıda doğrulandı. [WF09](../../../docs/workflows.md#wf09)
  - [x] **XREQ-087.** Güncel kapalı adres üst bantta yayımlanan organizasyon ve merkez adını ve telefonu, açıklamada yayımlanan e-postayı gösterir. [XREQ-087](../../../docs/requests.md#xreq-087)
  - Masaüstü ve mobil üst bant aynı monogramı, izinli profil bilgilerini ve Program ile Başvur bağlantılarını gösterir. Dar ekranda iki bağlantı profilin sağında art arda iki kompakt satırda görünür. Eski, tanınmayan veya yayın izni bulunmayan adresler FtkSaaS markasını gösterir. [Anonim yayın regresyonu](../e2e/auth-public-publication.spec.ts)

### Ortak durum görünümleri (3)

Üç görünümün açık ve koyu tema önizlemeleri masaüstü ve mobilde 5 Aralık 2026’da onaylandı. Aday CI, main kabulü ve Cloudflare yayını doğrulandı. [Kapanış kanıtı](handover.md#pr-557-durum-ekranlari)

- [x] **[Durum](../design-reference/index.html#durum)**. Bulunamadı, kapsam reddi, planda bulunmayan özellik ve dolan kullanım limiti ayrı görünür. Ulaşılan sınır ve varsa ölçüleri yayımlanmış hata yanıtından gelir. Destek kimliği doğrulanmış biçimde gösterilir. Erişim doğrulanamadığında çıkış Hesabım’a gider. [XREQ-086](../../../docs/requests.md#xreq-086) · [Durum regresyonu](../e2e/auth-states.spec.ts) · [CSV sınırı regresyonu](../e2e/auth-reports-native.spec.ts)

<a id="durum-ekranlari-uretim-kabulu"></a>

- [x] **[Durum ekranları](../design-reference/index.html#durumlar)**. Yardım’dan açılan üretim rotası 12 durum kartını hedef sırasıyla gösterir. Üyeler listesinin 400 ms yükleme eşiği, boş ve hata durumları ve filtreyi koruyan yeniden deneme doğrulandı. Sekiz plan sınırı, doğrulanmış kapsamda ilgili yönetim ekranına yönlendirir. «Planı yükselt» bilgilendirme penceresi açar. Prototip kısayolları ürün kabulü dışında. [WF13](../../../docs/workflows.md#wf13) · [Durum regresyonu](../e2e/auth-states.spec.ts) · [Önizleme ve aynı işlem anahtarı regresyonu](../e2e/auth-finance.spec.ts)
- [x] **[Genel yer tutucu](../design-reference/index.html#taslak)**. Doğrulanmış yönetim merkezinde hedefteki «Sayfa» görünümü, aynı kapsamı koruyan tek «Genel bakışa dön» bağlantısını gösterir. Eğitmen ve üye dönüşleri rol kapsamındadır. Doğrulanamayan merkezde Hesabım çıkışı kullanılır. [Tarayıcı regresyonu](../e2e/auth-states.spec.ts)

## Ekip görsel ve native kabulü

- [x] **Ayarlar → Ekip davet ve rol düzenleme.** Kişi daveti ile seçilen roller aynı kişiye ve merkeze bağlı ayrı işlemler olarak kaydediliyor. Mevcut kişi yeniden doğrulanıyor. Eksik veya değişmiş iletişim bilgisi gönderimi durduruyor. Kayıp yanıtta aynı işlem anahtarı, başarıda yetkili yeniden okuma kullanılıyor. [XREQ-075](../../../docs/requests.md#xreq-075-ekip-davetinde-rol-atama) · [Tarayıcı regresyonu](../e2e/auth-settings-native.spec.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
  - [x] Kişiler, İzinler, Kişi davet et ve Rolleri düzenle için açık ve koyu temada masaüstü ve mobil önizlemeler 5 Aralık 2026’da onaylandı. Boş ad, geçersiz e-posta ve ekipteki e-posta uyarıları karşılaştırıldı. Organizasyonda kişi ara eylemi davet formunu 48 CSS piksel aşağı taşır. Görsel kabul mevcut API kapsamındadır. [Bu kişi olarak görüntüle kapsam kararı](../../../docs/requests.md#xreq-084)
  - [x] XREQ-084 iptalinden sonraki Kişiler önizlemeleri açık ve koyu temada, masaüstü ve mobilde 5 Aralık 2026’da onaylandı. Personel satırındaki Düzenle eylemi rol düzenleme çekmecesini açar. Kişiler tablosunun asgari genişliği 34 rem’dir. Sütunlar, güncel hedef önizlemesindeki eylem alanına göre oranlanır.
- [x] **Ekip İzinler matrisi.** Seçili merkezde sayfalı izin dizini, 12 izin, salt okunur roller ve düzenlenebilir Personel hücreleri doğrulandı. Test, Vazgeç’te yazma yapılmadığını, Kaydet’te yalnız değişikliklerin sıralı sürümlerle yazıldığını ve aynı anahtarla kurtarma sonrası güncel dizinin okunduğunu kapsıyor. [XREQ-077](../../../docs/requests.md#xreq-077) · [Tarayıcı regresyonu](../e2e/auth-settings-native.spec.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
- [x] **XREQ-079 · Personel rolü kaldırma.** Güncel atama, etki önizlemesi, gerekli devir, eski önizlemenin yeniden onaylanması ve pasif atamanın okunması doğrulandı. Yetki reddinde veya devir alıcısı bulunamadığında yazma yapılmıyor. [WF02](../../../docs/workflows.md#wf02) · [Tarayıcı regresyonu](../e2e/auth-settings-native.spec.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
- [ ] **Sahibin Merkez yöneticisi rolünü üstlenmesi.** Bekleyen makbuzdan erişilebilir merkez ve doğrulanmış yönetim kapsamına geçişi uçtan uca doğrula. [WF02](../../../docs/workflows.md#wf02)
  - [x] Kayıp yanıtta aynı hedef ve işlem anahtarıyla kurtarma, onaydan sonraki okuma hatasında yalnız okumanın tekrarı ve merkez doğrulanınca kilidin açılması bileşen testinde geçti. [Bileşen regresyonu](../src/features/settings/settings-center-assignment.test.tsx) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)

<a id="ekip-api-karsiliklari"></a>

- [x] **XREQ-083 · Bekleyen davetin rolleri.** Seçili merkezde ikinci davet sayfası dahil bekleyen Personel ve Merkez yöneticisi atamaları okundu. Yenileme sonrası salt okunur durum ve kabul sonrası aynı atama kimlikleriyle düzenlenebilir etkin satır doğrulandı. [İstek](../../../docs/requests.md#xreq-083) · [Tarayıcı regresyonu](../e2e/auth-settings-native.spec.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
- [x] **XREQ-085 · Merkez yöneticisi kaldırma.** Atama kimliği ve sürümü, izin kaybı, açık iş ve zorunlu devir alıcısı doğrulandı. Eski önizleme yeni onay istiyor. Açık işi olmayan durumda alıcı gönderilmiyor ve yazma sonrasında güncel rol dizini okunuyor. [İstek](../../../docs/requests.md#xreq-085) · [Tarayıcı regresyonu](../e2e/auth-settings-native.spec.ts) · [Son kaynak ve CI kanıtı](handover.md#frontend-12-aralik-kaynak-kaniti)
- [x] Bekleyen davet satırı ve Merkez yöneticisi kaldırma önizlemesi açık ve koyu temada, masaüstü ve mobilde 5 Aralık 2026’da onaylandı. [Frontend teslim durumu](handover.md#pr-549-ekip-ve-yer-tutucu)

## Panel geçişi kabulü

- [ ] **Yönetici, Eğitmen ve Üye paneli.** Aynı kapsamda sayfalar ve detaylar arası ileri/geri geçişte menü ve üst çubuk aynı DOM öğeleri olarak kalır. Yükleme ve hata içerik alanında gösterilir. Hesap, organizasyon ve merkez değişiminde erişim doğrulanır ve eski özel içerik gizlenir. Mobil menü gezinme başında kapanır ve hedef görünümün tıklama veya odağını engellemez. Oturum açılışında yükleme diyaloğu tek görünür durumdur. Komut paleti denetimi araç çubuğu hazır olduğunda açılır. [Panel düzeni](development.md#router-ve-query-veri-sahipliği) · [Tarayıcı regresyonu](../e2e/auth-spa-navigation.spec.ts)

<a id="router-query-birlesik"></a>

## Router + Query birleşik veri yaşam döngüsü (kapalı)

**Hedef:** Var olan Vite/React/TanStack mimarisini koruyarak güvenli, tenant kapsamlı, doğru, iptal edilebilir ve ölçülmüş en az API isteğiyle çalışan SPA. _Yeni state store, ikinci cache, genel event bus, bütün mutation'ları yeniden yazma veya ölçümsüz backend API tasarımı yapılmaz._

**İlk kaynak denetimi.** `8a5efbb0c14ea259246ca9d07f1fb92948007557` üzerindeki 50 route, 36 feature alanı ve ilgili Query/reader/mutation kodu; kod aramasında `queryKey` eşleşmeli 127 dosya ve `onRefresh` eşleşmeli 116 dosya. Bu statik tarama yeni bir CI/test veya canlı performans kanıtı değildir. Bulguların açıklama ve teknik tercih sahibi [geliştirme rehberidir](development.md#router--query-birleşik-veri-yaşam-döngüsü).

### A · Cache doğruluğu

**M01–M05 bağımsız tamamlandı:** Ortak cache/cursor sözleşmesi [PR #374](https://github.com/SXQHex/FtkSaaS/pull/374) ve [PR #375](https://github.com/SXQHex/FtkSaaS/pull/375), belge alanı [PR #377](https://github.com/SXQHex/FtkSaaS/pull/377) ve [PR #378](https://github.com/SXQHex/FtkSaaS/pull/378), davet/hesap dizinleri [PR #380](https://github.com/SXQHex/FtkSaaS/pull/380), hakediş listeleri [PR #382](https://github.com/SXQHex/FtkSaaS/pull/382), finans listeleri [PR #384](https://github.com/SXQHex/FtkSaaS/pull/384) ile doğrulandı. Kaynak ve CI kanıtı [devir kaydındadır](handover.md). **A-ortak** birleşik kabulü ayrıca [PR #387](https://github.com/SXQHex/FtkSaaS/pull/387) ile tamamlandı.

- [x] **M02 · P1 · Belge dizini cursor/filtreleri.** [PR #377](https://github.com/SXQHex/FtkSaaS/pull/377) ve [PR #378](https://github.com/SXQHex/FtkSaaS/pull/378) ile kapandı. Native dosya/yayın readback'i, eski cursor ve filtre, aktif/pasif sonsuz katalog, tenant izolasyonu, geç yanıt iptali ve tekil ilk sayfa okumasının kaynak/CI/merge/main kanıtı [devir kaydında](handover.md#22-kasım-2026--m02-bağımsız-kapanışı). A-ortak kabulü bundan bağımsızdır.
- [x] **M03 · P1 · Davet/hesap dizinleri.** [PR #380](https://github.com/SXQHex/FtkSaaS/pull/380) ile kapandı. İlgili merkez ve aktörde eski davet/hesap filtre-cursor kayıtları stale; geç yanıt iptali, bağımsız `FORBIDDEN` hataları, zorunlu ilk sayfa readback, eski sayfaya fresh dönüş ve tek native write/kurtarma kabulü [devir kaydında](handover.md#22-kasım-2026--m03-bağımsız-kapanışı). A-ortak kabulü ayrıdır.
- [x] **M04 · P1 · Hakediş listeleri.** [PR #382](https://github.com/SXQHex/FtkSaaS/pull/382) ile kapandı. Dönem/kişi/cursor ve bağlı eğitmen/ödeme katalogları, aynı aktör/organizasyon/merkezle sınırlı stale işaretlenir; in-flight eski okumalar iptal edilir, infinite continuation ilk sayfaya indirilir. Native ödeme/etkinlik yazması sonrası görünür ilk sayfa, katalog ve sayaç readback'i; geçmiş döneme/sayfa-2'ye güncel dönüş, yabancı tenant ve saved-unread regresyonları [devir kaydındaki](handover.md#23-kasım-2026--m04-bağımsız-kapanışı) CI/merge/main kanıtıyla doğrulandı. A-ortak kabulü ayrıdır.
- [x] **M05 · P1 · Finans dizini satış iadesi.** [PR #384](https://github.com/SXQHex/FtkSaaS/pull/384) ile kapandı. Etkilenen kişi/para birimi/merkez, parasal rapor, dizin filtre/cursor ve görünür alacak okumaları kapsamlı iptal + `refetchType: "none"` ile stale; doğrulanmış native finans sonucu yeniden kullanılıyor, yalnız görünür ilk sayfa okunuyor. Diğer tenant/para birimi korunuyor. [Frontend CI #45080914146](https://github.com/SXQHex/FtkSaaS/actions/runs/45080914146), [main #45082324949](https://github.com/SXQHex/FtkSaaS/actions/runs/45082324949) ve [merge #45082324985](https://github.com/SXQHex/FtkSaaS/actions/runs/45082324985) başarılı.
- [x] **A-ortak kabulü.** [PR #387](https://github.com/SXQHex/FtkSaaS/pull/387) ortak `QueryClient` üzerinde M01–M05 eski cursor/sayfa-2, etkilenen ilk sayfanın yeniden okunması, daha sonra eski sayfaya fresh dönüş, in-flight geç yanıt iptali, yabancı tenant/para birimi ve gereksiz `refetch` olmaması regresyonlarını tamamladı. Bağımsız native write/receipt/readback Playwright testleri aynı SHA'nın tam Chromium envanterinde koştu. [Frontend CI #45087934058](https://github.com/SXQHex/FtkSaaS/actions/runs/45087934058) 12/12 Desktop Chromium + unit/coverage/lint/Oxfmt/typecheck/build başarılı; merge `2cd773cd8ef11717f9ff750aa466e596d23351b2`, [main proof #45089006340](https://github.com/SXQHex/FtkSaaS/actions/runs/45089006340) ve [merge proof #45089006375](https://github.com/SXQHex/FtkSaaS/actions/runs/45089006375) başarılı. Bu kanıt dört tarayıcı ve hosted/provider kabulü değildir.

#### Bağımsız cache incelemesi sonrası kabul

- [x] **Önceki incelemenin sekiz akışı.** [PR #398](https://github.com/SXQHex/FtkSaaS/pull/398) aday CI ve aynı ağaçtaki main kabulüyle kapandı. [Kaynak ve ortam kanıtı](handover.md#kaynak-ve-kontrol-noktası).

<a id="overlay-cache-audit"></a>

#### Modal, dialog, çekmece ve yan sayfa cache doğruluğu

- [x] **Önceki incelemenin on akışı.** [PR #399](https://github.com/SXQHex/FtkSaaS/pull/399) 12/12 Chromium ve aynı ağaçtaki main kanıtıyla kapandı. [Kaynak ve ortam kanıtı](handover.md#kaynak-ve-kontrol-noktası).

<a id="final-cache-audit"></a>

#### Cache doğruluğu · Sayfa, modal, dialog, çekmece ve yan sayfa

- [x] **Tüm frontend cache taramasının kabulü.** Sayfa, modal, dialog, çekmece ve yan sayfaların oturum, yetki, tenant kapsamı, yazma sonrası okuma ve cursor regresyonları doğrulandı. [PR #401](https://github.com/SXQHex/FtkSaaS/pull/401) · [Sabit kabul ölçütleri](https://github.com/SXQHex/FtkSaaS/blob/d646cf52968996bb68efd3d0cbd6b826fcdbd259/apps/web/docs/remaining-work.md#L39-L48) · [CI, main ve ortam kanıtı](handover.md#kaynak-ve-kontrol-noktası).

### B · Kimlik, erişim ve veri sahibi

- [x] **M06–M07 · Erişim kaybı ve native oturum devri.** Korunan içeriğin sıcak history geçişi, bağımsız yetki reddi, geç yanıt, açık portal ve aynı kullanıcıda yeni oturum regresyonları [cache kabulüne](#final-cache-audit) dahil.
- [x] **M11–M12 · Ortak workspace ve organizasyon aboneliği.** Seans ayrıntısı ortak workspace okuyucusunu kullanır. Aynı organizasyonun iki merkezi tek doğrulanmış abonelik sorgusunu paylaşır. [Cache kabulü](#final-cache-audit) · [Abonelik regresyonu](../src/features/settings/settings-native.test.ts#L155).

### C · Hız ve ağ maliyeti — ölç, sonra sadeleştir

**Bulgu kapsamı.** 24 Kasım 2026 bağımsız kaynak taraması `41775df365af408ec5a43b891579310bb78d10d7` üzerinde 629 takipli dosyayı, 50 rotayı ve 36 özellik alanını kapsadı. Sayfa, modal, dialog, çekmece ve yan sayfa okumaları Query anahtarından native isteğe kadar izlendi. Kaynak ve kabul kayıtlarının sahibi [devir kaydıdır](handover.md#kaynak-ve-kontrol-noktası).

- [x] **M08 · P1 · Tekrarlanan `account_get_v1`.** Salt Query zincirlerinin doğrulanmış hesap paylaşımı ve Platform kurulumunda yazma öncesi taze native kontrol [PR #404](https://github.com/SXQHex/FtkSaaS/pull/404) ile kabul edildi. İstek sayıları, CI ve main kanıtı [devir kaydındadır](handover.md#kaynak-ve-kontrol-noktası).
- [x] **M09 · P1 performans · Tekrarlanan, N+1 ve gereksiz geniş okumalar.** [Son kaynak, istek ve satır ölçümü](handover.md#m09-kaynak-ve-olcum).
- [x] **M10 · P2 · İptal edilebilir salt okumalar.** PR #406 ile hesap, panel ve editör ilk okumalarının HTTP iptali kabul edildi. MSW gerçek isteğin durduğunu, tarayıcı regresyonları oturum ve kapsam geçişini doğruladı. Native yazma, receipt/status ve zorunlu taze readback kendi doğrulama zincirini sürdürür. [Kaynak ve CI kanıtı](handover.md#kaynak-ve-kontrol-noktası) · [MSW regresyonu](../src/lib/scoped-backend.test.ts)
- [x] **M13 · P3 · Sunum ve kaynak kimliği.** Etkinlik saatleri güncel kayıttan türetilir ve yetkili görevli adı aynı aktör, organizasyon, merkez ve kişi kapsamında paylaşılır. Açık takvim görünür sayfa projeksiyonunu tek kaynak sorgusunda tutar. [PR #414 ölçümü](https://github.com/SXQHex/FtkSaaS/pull/414) ve [kaynak bağlı CI ile dağıtım kanıtı](handover.md#kaynak-ve-kontrol-noktası).
- [x] **C-ortak kabulü.** İlk yükleme, SPA’da beş ekran, geri/ileri, panel ve cursor akışının önce/sonra sayım ve süre karşılaştırması aynı yetki ve fixture ile development’ta tamamlandı. Tek mutasyon ve taze readback yerel fixture’da doğrulandı. [Ölçüm ve 503 tanı kaydı](handover.md#c-ortak-ölçümü) · [History erişim kontrolü](../src/main.tsx#L27)
  - **Her değişikliğin kabul koşulu.** [Cache doğruluğu](#final-cache-audit) ve [kimlik, erişim ve veri sahibi](#b--kimlik-erişim-ve-veri-sahibi) regresyonları korunur. Paylaşılan sonuçlar native oturum, aktör, organizasyon, merkez, veri sahibi, yetki/plan, filtre, cursor ve sürüm bakımından eşdeğer olur. Geri/ileri canlı erişim kontrolü, kapsam değişiminde geç yanıtın reddi, mutasyon sonrası hedefli invalidation ve taze readback doğrulanır. `FORBIDDEN`, okunamamış veri, boş liste ve sıfır ayrı kalır. Native JWT denetimi, tek yazma, receipt/status ve belirsiz sonuç kurtarması test edilir. [İstemci sözleşmesi](../../../docs/client-integration.md#kimlik-kapsam-ve-sonuç) · [Tenant ve history regresyonu](../e2e/auth-scope-transition.spec.ts)

### D · Regresyon, güvenlik ve yayın kapanışı

- [x] **M14 · Test kararsızlığı.** [Devtools senaryosu](../e2e/devtools.spec.ts) girdiyi değiştirmeden önce iç Form panelinin hazır olduğunu doğrular. Gecikmeli ve normal tekrarların [PR #415](https://github.com/SXQHex/FtkSaaS/pull/415) kanıtı ve [kaynak bağlı CI kabulü](handover.md#kaynak-ve-kontrol-noktası) doğrulandı.
- [x] **D01.** Özel cache, oturum geçişi ve kapsam yalıtımı.
- [x] **D02.** Tek native yazma, makbuz ve taze sonuç doğrulaması.
- [x] **D03.** Aynı adayda unit/MSW, statik kalite kontrolleri ve 12 Desktop Chromium shard.
- [x] **D04.** Dört Ubuntu tarayıcı profilinin otomatik kabulü tamamlandı. [Kaynak, CI ve yayın kanıtı](handover.md#d-birlesik-kabul).
- [x] **D05.** Main kabulü, Cloudflare yayını ve ilgili gerçek sağlayıcı kontrolleri.

[Birleşik regresyon, kaynak ve yayın kanıtı](handover.md#d-birlesik-kabul).

<a id="frontend-tip-guvenligi"></a>

## Frontend TypeScript tip güvenliği (kapalı)

[Kaynak, teslim ve kapanış kanıtı](handover.md#ts02-ts03-kaynak-ve-ortam-kabulu).

- [x] **TS01 · Native API yanıt güven sınırı.** Zarf, aktör ve yetki projeksiyonu, finans okuması ve işlem makbuzu doğrulamaları tamamlandı.
- [x] **TS02 · Vite ortam tipleri.** Ortam bildirimi ve yapılandırma doğrulaması ortak tüketicide toplandı.
- [x] **TS03 · Rapor dosyası, yükleme ve public istekler.** Dosya ve public istekler doğrulanmış yapılandırmayı kullanıyor. Origin, yönlendirme, token ve dosya kontrolleri korundu.
- [x] **TS04 · Playwright E2E native istek sınırı.** Ortak fixture, kayıttan önce isteği yayımlanmış operasyon şemasıyla doğruluyor. Mevcut assertion'lar korundu.
- [x] **TS05 · Dinamik değer ve Promise hata tipleri.** Ayarlar, bildirim özeti, ders talebi ve müsaitlik değerleri tüketildikleri yerde daraltılıyor.
- [x] **TS06 · Betikler ve tip güvenliği kapısı.** Açık `any` Web lint'inde, güvensiz `any` yayılımı üretim kaynaklarında engelleniyor. İlk `checkJs` partisi tarayıcı profil matrisi ve bağımlılık denetimi betiklerini kapsıyor.

<a id="monorepo-geçişi"></a>

## Bağımsız eski teslim kontrolleri (kapalı)

- [x] **MONO-01 · Eski kabulün sonlandırılması.** Taşıma adayının ortak CI kabulü ve yayımlı sürümü aynı Git ağacına bağlandı. [Kaynak ve Cloudflare kanıtı](handover.md#monorepo-teslim-kabulu)
- [x] **MONO-02 · Kişisel ICS derin linkleri.** Yayımlı SPA’da gerçek ICS bağlantılarından giriş ve öğrenci ile eğitmen ekranlarında canlı merkez ve rol eşleşmesi doğrulandı. [Kaynak ve ortam](handover.md#mono-02-kaynak-ve-ortam) · [İstemci protokolü](../../../docs/client-integration.md#statik-spa-transportu)

<a id="ortak-talep-kabulleri"></a>

## Ortak talep kabulleri

<a id="ortak-izin-modeli-kabulu"></a>

- [ ] **XREQ-106, XREQ-107 ve XREQ-108 · Ortak izin modeli.** Menü, düğme ve formlar kişinin merkezdeki izinlerine uyarlandı. Sentetik veriyle personel menüsü ve yetki kaybı, bağlı ekip izinleri, aday üstlenme çakışması, tek ders taşıma, koşulsuz etkinlik taslağı ve süreli paket satışı doğrulandı. [WF02](../../../docs/workflows.md#wf02) · [Personel regresyonu](../e2e/auth-staff-permission.spec.ts) · [Ekip regresyonu](../e2e/auth-settings-native.spec.ts)
  - [ ] Geliştirme ortamında gerçek bir personel hesabıyla varsayılan bölümleri, izin kapatıldıktan sonraki yeniden okumayı ve iki personelin aynı adayı üstlenmesini doğrula. [XREQ-106](../../../docs/requests.md#xreq-106) · [XREQ-107](../../../docs/requests.md#xreq-107)
  - [ ] Personelin tek ders taşımasını, koşulsuz etkinlik taslağını ve yöneticinin koşulları girip yayımlamasını, süreli ve süresiz paket satışını doğrula. [XREQ-108](../../../docs/requests.md#xreq-108)

<a id="plan-satisi-ve-sahip-yetkisi-kabulu"></a>

- [ ] **XREQ-109 ve XREQ-110 · Sahibin merkez yetkisi ve plan satış durumu.** Ekip metinleri sahibin her merkezde yönetici yetkisi taşıdığını anlatır. Platform konsolundaki Plan satışı bölümü üç planı satışa açar ve kapatır. Sentetik veriyle kapatma, yanıt kaybından sonra aynı istekle kurtarma, kapalı planın yeni kuruluştan çıkması ve yeniden açma doğrulandı. Business'a özel ekranlar kullanıcı kararıyla kodda kalır. [WF17](../../../docs/workflows.md#wf17) · [Platform regresyonu](../e2e/auth-platform.spec.ts)
  - [ ] Platform konsolu stüdyo panelinden ayrı bir kabuk kullanır. Bölüm menüsü canlı `platform_scope` yetkisine göre açılır, Geçiş yap bağlantısı çalışma alanı seçicisine döner. Erişim reddinde bölümler gizlenir, geçiş ve hesap eylemleri kalır. Masaüstü ve telefonda gerçek operatör hesabıyla doğrula. [WF17](../../../docs/workflows.md#wf17) · [Platform regresyonu](../e2e/auth-platform.spec.ts)
  - [ ] Geliştirme ortamında kapalı planın kuruluş ve abonelik seçeneklerinde görünmediğini, atamasız sahibin üye ekleme, ders açma, satış ve ayar değişikliği yapabildiğini doğrula. [XREQ-109](../../../docs/requests.md#xreq-109) · [XREQ-110](../../../docs/requests.md#xreq-110)

<a id="xreq-078-istemci-uyumu"></a>

- [x] **XREQ-078 · İstemci uyumu.** [Ortak talep](../../../docs/requests.md#xreq-078) · [Kaynak ve CI kanıtı](handover.md#xreq-078-kaynak-kabulu)

- [x] **XREQ-071 · Platform ödeme onayı.** Yetkili sentetik operatörle eş koşullarda gerçek bekleyen test ödemeleri onaylandı. Son onaydan ACK ve doğrulanmış ekran sonucuna kadar geçen süre ve Edge istek sayısı önce ve sonra ölçüldü. [Kabul sözleşmesi](../../../docs/requests.md#xreq-071) · [Canlı ölçüm](handover.md#xreq-071-canli-kabul).
- [x] **XREQ-042 · Yayımlı public başvuru.** Sentetik formda gerçek Turnstile, Worker gönderimi ve yetkili merkez gelen kutusu doğrulandı. [Canlı kabul](handover.md#xreq-042-canli-kabul).
