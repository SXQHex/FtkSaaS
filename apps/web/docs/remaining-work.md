# Frontend açık işler ve kabul ölçütleri

**Tek görev/kabul sahibi:** Bu belge yalnız tamamlanmamış frontend işlerini ve kaynak bağlı kapanış ölçütlerini tutar. **Yürütme sırası** [production-queue.md](production-queue.md), **koddan türetilmiş mimari gerekçeler** [development.md](development.md#router--query-birleşik-veri-yaşam-döngüsü), **en son gerçek kaynak/CI durumu** [handover.md](handover.md), **önceki teslim tarihçesi** [22 Kasım 2026 öncesi kayıt](https://github.com/SXQHex/FtkSaaS/blob/8a5efbb0c14ea259246ca9d07f1fb92948007557/apps/web/docs/todo.md) sahibindedir. Tamamlanmış iş burada tekrar listelenmez.

**Kaynak denetimi.** Cache incelemesi 23 Kasım 2026'da `main` `823605a9c1d6b35c5ecc7a5dd1711da78fdbbf40` üzerinde başladı ve 24 Kasım 2026'da doğrulandı. Güncel kaynak kanıtı [devir kaydında](handover.md). **Sistem:** Native Supabase Auth + Edge; Vite/React + TanStack Router/Query. Eski “Aşama 1/2” bölünmesi kaldırıldı; tek uçtan uca veri yaşam döngüsü kabulü yapılacak.

**Kapanış kuralı:** Her `[ ]` ancak düzeltme + ilgili olumlu/olumsuz test + tam son kaynak ve zorunlu CI kanıtıyla `[x]` yapılır. Mock runtime/provider/hosted kabulünün yerine geçmez. `CONSTRAINTS.md`/CI politikası gevşetilemez. Başarılı önceki PR yeni davranış için otomatik kanıt değildir.

<a id="hedef-cizim-uyumu"></a>

## Frontend hedef çizim uyumu

- [ ] **Ekran ve durum envanteri.** [Hedef çizimdeki](development.md#hedef-çizimler) görünümleri, sekmeleri ve panelleri ürün rotalarıyla eşleştir. Ortak kabuk, yönetim ekranları, hesap ve giriş, eğitmen, üye ve public görünümler için çizilen durumların karşılığı ve açık farkları bu bölümde izlenir.
- [ ] **Genel Bakış · Bugünün programı.** Sayfa başlığı ve eylemler, gün çizelgesi, saat imleci, kapasite ve durum göstergeleri, ders özeti ve katılımcı önizlemesi [hedef görünümle](../design-reference/index.html#genel-bakis) karşılaştırılır. Takvim, seans ve katılımcı eylemleri kendi [WF03](../../../docs/workflows.md#wf03) ve [WF06](../../../docs/workflows.md#wf06) sınırlarını korur. Mevcut yetkili bekleyen işler bölümü [WF16](../../../docs/workflows.md#wf16) kapsamında çizelgenin altında kalır. [Tarayıcı regresyonu](../e2e/auth-overview.spec.ts)

Görsel kabul her ekran için aynı viewport, tema, rol ve eşdeğer veri/etkileşim durumunda çizim ile uygulamanın yan yana karşılaştırılmasıyla yapılır. Masaüstü ve mobilde başlık, ölçü, boşluk, renk, ikon ve kontrol konumlarının yanı sıra çizilen sekme, panel ve çekmeceler incelenir. Açıklaması ve kullanıcı kararı olmayan farklar açık kalır. Eşleşen ekran görüntüleri ve ilgili etkileşim kanıtı aday kaynağa bağlanır.

- [ ] **Ders Programı.** [Hedef çizimle](../design-reference/index.html#program) karşılaştırmada FullCalendar'ın gün ve hafta görünümü, araç çubuğu, saat ızgarası, seans kartları ve taslak çubuğu açık ve koyu temada masaüstü ve mobilde incelenir. Etkin arayüz dili haftanın ilk sütununu ve `calendar_get_v1` aralığını belirler. Türkçede hafta Pazartesi, `en-US` dilinde Pazar başlar. Seans taşıma ve süre değişikliği mevcut önizleme, onay ve yeniden okuma akışını izler. Klavye ile düzenleme seans panelinden yapılır. [WF03](../../../docs/workflows.md#wf03) · [Tarayıcı regresyonu](../e2e/auth-schedule.spec.ts)

- [ ] **Seans Detayı.** Seans özeti, kontenjan, eğitmen kartı ve Katılımcılar, Yoklama, Bekleme Listesi sekmeleri [hedef çizimle](../design-reference/index.html#seans) açık ve koyu temada masaüstü ve mobilde karşılaştırılır. Katılımcı sayısı filtresiz ve tek sayfada tamamlanmış okumadan gösterilir. Bekleyenler için sıra ve sayaç yalnız görünür kayıtları ifade eder ve tek sayfada tamamlanmış okumada gösterilir. [XREQ-080](../../../docs/requests.md#xreq-080) kapsamında paket, kalan hak, teklif engeli ve sonuç zamanı sunucu verisinden gösterilir. Açık borç engelinde tutar belirtilmez. Gerçek zamanı bulunmayan eski sonuçlarda çizgi görünür. [Katılımcı ve yoklama regresyonu](../e2e/auth-session-detail.spec.ts) · [Bekleme listesi regresyonu](../e2e/auth-session-waitlist.spec.ts)

<a id="etkinlikler-cizim-uyumu"></a>

- [ ] **Etkinlikler listesi.** [Hedef HTML](../design-reference/index.html#etkinlikler) ile dört özet kartını, aramayı, beş durum seçeneğini, altı sütunu, satır ve alt bilgi içeriğini açık ve koyu temada masaüstü ve mobilde karşılaştır. Arama, durum, cursor ve yönetici özeti `event_list_v1` üzerinden okunur. Varsayılan liste tek aya sınırlandırılmaz. Arama sayaçtaki sonuç sayısını değiştirir, merkez özetini korur. Sayfalama yalnız gezilebilen yönde, yeniden okuma yalnız kaynak hatasında görünür. [WF15](../../../docs/workflows.md#wf15) · [Tarayıcı regresyonu](../e2e/auth-events.spec.ts)

<a id="etkinlik-detayi-cizim-uyumu"></a>

- [ ] **Etkinlik Detayı.** [Hedef HTML](../design-reference/index.html#etkinlik) ile başlık ve duruma bağlı eylemler, dört bilgi alanı, Katılımcılar ve Yoklama sekmeleri, Kontenjan, Görevliler ve Koşullar kartları aynı veriyle dört görünümde karşılaştırılır. Katılımcı tablosunun her satır yüksekliği ve başlangıç konumu ayrı ölçülür. Tahsilat ve kayıt iptali aynı satırda sunulduğunda aralarında en az 24 CSS pikseli boşluk kalır. [WF15](../../../docs/workflows.md#wf15) kapsamındaki kayıt, tahsilat, iptal, yoklama ve görev kararları yetkili sonuçtan yeniden okunur. Etkinlik tamamlandığında açık yoklama işaretlenebilir. Kapanıştan sonra tamamlanan kayıtlar ve toplamlar görünür, değişiklikler yoklama düzeltme akışından yapılır. Hak sütunu yetkili ayrıntı okumasının döndürdüğü kayıt paket adını gösterir. Paket bağı bulunmayan eski kayıtta mevcut uygunluk bilgisi korunur. Ödeme yöntemi, belge adı ve etkinlik iptal gerekçesi ayrıntı okumasında yayımlanmadığında çizimdeki örnek metinlerle doldurulmaz. [Detay regresyonu](../e2e/auth-event-detail.spec.ts) · [Tahsilat regresyonu](../e2e/auth-existing-event-payments.spec.ts)

<a id="uyeler-cizim-uyumu"></a>

- [ ] **Üyeler ve alt sayfaları.** [Üyeler](../design-reference/index.html#uyeler), [Üye Profili](../design-reference/index.html#uye), [Kişileri birleştir](../design-reference/index.html#uye-birlestir) ve [Davetler ve hesaplar](../design-reference/index.html#uye-hesaplar) hedeflerini iki temada masaüstü ve mobilde karşılaştır. Listede başlık eylemleri, arama/durum, beş sütun, satır içeriği, alt bilgi ve masaüstü özeti ayrı ölçülür. Dar ekranda satır profili açar. Hak, borç ve ders bilgisi [WF04](../../../docs/workflows.md#wf04) kapsamındaki yetkili sayfa özetinden gelir. Hak oranı ve ilerleme çubuğu liste yanıtındaki kalan ve toplam krediyi, süreli paket etiketi satışın kayıtlı yerel bitiş tarihini kullanır. Hak ayrıntısı mevcut yerel merkez ve plan yetkilerine tabidir. Seçili kişinin tek aktif satışının ürün sürümü yetkili katalogda görünüyorsa masaüstü özetinde gerçek paket adı kullanılır. Aktif üye kotası yetkili abonelik okumasından gelir. [Liste regresyonu](../e2e/auth-people-summary.spec.ts)
  - <a id="uye-profili-cizim-uyumu"></a>

    **Üye Profili.** [Hedef HTML](../design-reference/index.html#uye) ile geri bağlantısı, kimlik ve durum satırı, dört gösterge, üç sekme ve yan kartlar aynı veriyle karşılaştırılır. Koyu temada 1440 ve 390 CSS pikselde her sekmenin başlık ve eylem sayısı, satır içeriği ve yüksekliği, kart konumu ve tablo kaydırması ayrı ölçülür. Haklar sekmesinde kredi, süreli paket, dondurma, eksi hak, hareket ve geçmiş durumları incelenir. Tek yetkili paket için hareketler otomatik okunur. Birden fazla pakette seçim doğrudan okumayı başlatır. Sonraki hareket sayfası varsa mevcut satırlar korunarak yüklenir. Tek doğrulanmış öğrenci disiplini için negatif limit doğrudan gösterilir. Limit kaydedildiğinde güncel limit, kullanım ve ders değeri birlikte yeniden okunur. Öğrenci disiplini yönetimi tek etkin disiplin olduğunda da açılır. Belirsiz kapsamda disiplin seçimi düzenleme çekmecesinde yapılır. Rezervasyon ve ödemelerde bir sayfadan fazlası varsa shadcn/ui okları kullanılır. Profil dört gösterge için yetkili kişi ayrıntısını kullanır. Takvim kartı yetkili durum ve oluşturulma tarihini gösterir. Rezervasyonun hak hücresi kendi kredi tahsisini kullanır. Ödeme listesi gerçek satış, tahsilat ve etkinlik tahsislerini gösterir. Etkinliğe ayrılan tahsilat payı eksi işaretle gösterilir. Para birimi seçimi gerekli olduğunda tahsilat çekmecesinde açılır. Hesap tarafından yönetilen kişi bilgileri salt okunur. Rezervasyon ve yoklamada üç filtre ile izinli iptal, ödemelerde kayıtlar ve açık borç toplamı karşılaştırılır. Kişi ve rol [WF04](../../../docs/workflows.md#wf04), hak ve finans [WF05](../../../docs/workflows.md#wf05), rezervasyon ve yoklama [WF06](../../../docs/workflows.md#wf06) kapsamından okunur. Kısıtlı veya yayımlanmayan bilgi sentetik profil verisiyle doldurulmaz. Mevcut komut onayı, belirsiz sonuçta makbuz kurtarma ve başarı sonrası yetkili yeniden okuma korunur. [Profil göstergeleri ve takvim durumu talebi](../../../docs/requests.md#xreq-081) · [Profil regresyonu](../e2e/auth-member-profile.spec.ts)

  - **Kişileri birleştir.** Bekleyen öneriler ve tamamlanan kararlar [WF04](../../../docs/workflows.md#wf04) yetkisiyle okunur. İki kayıt dokuz alanla karşılaştırılır. Rezervasyon adedi yerel merkezdeki yetkili rezervasyon sayfalarından, belge kabulü aynı merkezin kişi kimliğiyle eşlenen güncel gereksinim ve kabul kayıtlarından okunur. Her iki okuma kendi yetkisini korur. Yetkili okumanın vermediği değerler boş gösterilir. Gerekçe değiştiğinde önceki etki onayı düşer. Uygulama yalnız güncel önizleme ve açık onayla yazılır. Kopya-değil ve merkez onayı ayrı native kararlar olarak korunur. Başarıdan sonra liste ve ilgili kişi yeniden okunur. [Birleştirme regresyonu](../e2e/auth-merge.spec.ts)

  - **Davetler ve hesaplar.** [Hedef HTML](../design-reference/index.html#uye-hesaplar) ile geri bağlantısı, başlık eylemi, dört gösterge, sekme sayaçları, iki tablonun sütun ve durum satırları, filtreler, arama ve alt bilgi koyu temada 1440 ve 390 CSS pikselde karşılaştırılır. Davet ve hesap sayaçları, filtreler ve imleçler [WF04](../../../docs/workflows.md#wf04) içindeki yetkili merkez dizininden gelir. Yeniden gönderme, iptal ve bağlantı kaldırma güncel izin ve sürümle yürür. Belirsiz sonuç aynı işlem anahtarıyla kurtarılır ve başarıda güncel dizin okunur. Dizinin yayımlamadığı e-posta veya son giriş bilgisi, davet token’ı ve yeniden gönderim sınırı örnek veriden türetilmez. [Dizin regresyonu](../e2e/auth-access.spec.ts)

- [ ] **Hesap → Görünüm.** Eğitmen Bugün, Eğitmen Programı ve Üye Dersleri hafta aralıkları da etkin arayüz diline bağlanıp doğrulandıktan sonra Hafta başlangıcı tercihini hesap ekranından kaldır.

### Çizim görünümlerinin ilk rota eşlemesi

Çizimde 51 `data-view` görünümü var. Yönetim rotaları `/o/$orgId/c/$centerId` altında. Aşağıdaki eşleme kaynak taramasına dayanır. Sekmelerin, çekmecelerin ve durumların görsel kabulü açık.

| Alan                         | Çizim → [uygulama rotası](../src/routes)                                                                                                                                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yönetim ve program           | `genel-bakis` → `overview`, `program` → `schedule`, `seans` → `sessions/$sessionId`, `etkinlikler` → `events`, `etkinlik` → `events/$eventId`, `talepler` → `requests`                                                                                            |
| Üyeler ve CRM                | `uyeler` → `people`, `uye` → `people/$personId`, `uye-birlestir` → `people/merge`, `uye-hesaplar` → `access`, `adaylar` → `leads`, `gelen-kutusu` → `/inbox`                                                                                                      |
| Satış ve stüdyo              | `paketler` → `products`, `finans` → `finance`, `hakedis` → `earnings`, `raporlar` → `reports`, `otomasyon` → `automation`, `studyo` → `studio`, `ayarlar` → `settings`, `belgeler` → `documents`, `denetim` → `audit`                                             |
| Hesap ve yardım              | `hesap` → `/account`, `yardim` → `/help`                                                                                                                                                                                                                          |
| Eğitmen                      | `egt-bugun` → `/instructor/today`, `egt-program` → `/instructor/schedule`, `egt-seans` → `/instructor/sessions/$sessionId`, `egt-hakedis` → `/instructor/earnings`                                                                                                |
| Üye                          | `m-dersler` → `/member/classes`, `m-rez` → `/member/reservations`, `m-haklarim` → `/member/entitlements`, `m-ozel` → `/member/private-lessons`, `m-hesap` → `/member/account`                                                                                     |
| Giriş ve hesap yaşam döngüsü | `a-giris` → `/login`, `a-kayit` → `/signup`, `a-dogrula` → `/verify-email`, `a-parola` → `/forgot-password`, `a-yeni-parola` → `/reset-password`, `a-mfa` → `/mfa`, `a-davet` → `/invite`, `a-davet-bitti` → `/invite/expired`, `a-silindi` → `/account/deletion` |
| Public                       | `p-takvim` → `/public/$slug/calendar`, `p-basvuru` → `/public/$slug/apply`, `p-kapali` → `/public/$slug/unavailable`                                                                                                                                              |
| Merkezler                    | `merkezler` → `centers`                                                                                                                                                                                                                                           |
| Üye bildirimleri             | `m-bildirim` → `/inbox?view=member`                                                                                                                                                                                                                               |
| Stüdyo seçimi ve kurulumu    | `a-alan` için mevcut kapsam seçicileri, `a-kurulum` için `/account` üzerindeki stüdyo kurulum talebi. Çizimdeki adımlarla eşleme açık.                                                                                                                            |
| Ortak durumlar               | `durum`, `durumlar` ve `taslak` → rota yükleme, hata, boş ve bulunamadı durumları                                                                                                                                                                                 |

## Ekip görsel ve native kabulü

- [ ] **Ayarlar → Ekip.** Görsel kaynak [yerel HTML](../design-reference/index.html) ve bağlı JS/CSS. Kişiler, İzinler ve Düzenle aynı viewport ve veri durumunda önce koyu temada karşılaştırılır. Kişi davet et ve Düzenle çekmecelerinde Merkez yöneticisi ve Personel doğrudan rol olarak seçilir. Personel türü alanı her iki çekmeceden kaldırılmıştır. Sahip, organizasyon sahibinde salt okunur görünür. Düzenle’de rol ekleme Kaydet ile uygulanır ve güncel okuma doğrulanınca çekmece kapanır. Kişi ve hesap daveti, rol atamasından bağımsızdır. Davet `person_create_v1`, `person_get_v1` ve `account_access_send_v1` ile oluşturulur. Seçilen roller daha sonra aynı kişi ve merkez için `center_manager_assign_v1` ve `role_assign_v1` ile ayrı anahtarlarla kaydedilir. Belirsiz yanıtta aynı anahtar kullanılır. `job_status_get_v1` gönderim işinin ilk sonucunu doğrular. Ekip listesi etkin atamaları mevcut rol dizininden okur. Kabul öncesi atamaların yeniden okunması için [ortak okuma ihtiyacı](../../../docs/requests.md#xreq-075-ekip-davetinde-rol-atama) açık. [XREQ-075](../../../docs/requests.md#xreq-075-ekip-davetinde-rol-atama)
- [ ] **Ekip İzinler matrisi.** Matris referanstaki tablo ve Kaydet/Vazgeç akışı içinde seçilen 12 tekil izni gösterir. [XREQ-077](../../../docs/requests.md#xreq-077) merkez dizini `management_state_get_v1` ile sayfa başına okunur. Merkez yöneticisi ve Sahip sütunları izinleri salt okunur tik ya da çizgiyle gösterir. Merkez yöneticisinin satış indirimi ayrı verilen izne göre işaretlenir. Aç/kapat anahtarı yalnız Personel sütununda, backend’in düzenlenebilir işaretlediği hücrelerde bulunur. Kaydet yalnız değişen hücreler için `permission_set_v1` çalıştırır. Aynı kişiye ait sonraki komut önceki komutun döndürdüğü kişi sürümünü kullanır. Belirsiz yanıtta aynı komut anahtarıyla devam edilir. Sonuç merkez dizini ilk sayfadan yeniden okunarak gösterilir. Dönen kişi sürümü komutun onayladığı sürüme ulaşmadıysa tekrar yalnız sonuç okunur. [WF02](../../../docs/workflows.md#wf02)
- [ ] **XREQ-079 · Personel rolü kaldırma.** Düzenle, seçilen Personel atamasının kimliğini önizleme boyunca korur ve güncel sürümüyle `role_revoke_preview_v1` okur. Kaybedilecek izinler ve açık CRM işleri gösterilir. İş devri gerekiyorsa uygun alıcı seçilir. Açık onaydan sonra `role_revoke_v1` önizleme onayını ve varsa alıcıyı gönderir. Eski önizleme yenilenir ve yeni onay alınır. Onaydan sonra önizleme okumaları durur ve rol eklemeyle aynı kayıt döngüsü sonucu takip eder. Başarıda rolün pasif durumu doğrulanır ve bu okuma editörde yeniden kullanılır. Ekip ve çalışma alanı yenilenir. Etkilenen CRM sorguları yenilenmek üzere işaretlenir. Doğrulama tamamlanınca önizleme ve Düzenle kapanır, «Roller kaydedildi» bildirimi gösterilir. [WF02](../../../docs/workflows.md#wf02) · [Backend teslimi](https://github.com/SXQHex/FtkSaaS/pull/485)
- [ ] **Sahibin Merkez yöneticisi rolünü üstlenmesi.** Seçili merkez için `manager_self_assign_center_v1` gönderilir. Belirsiz yazma sonucu aynı işlem anahtarı ve aynı hedefle tekrar denenebilir. Bekleyen işlem makbuzdan, onaylanmış işlem güncel çalışma alanından doğrulanır. Merkezin erişilebilir olduğu ve yönetime dahil olduğu okunduğunda kilit kalkar. [WF02](../../../docs/workflows.md#wf02) · [Regresyon](../src/features/settings/settings-center-assignment.test.tsx)
- [ ] **Ekip API karşılıkları.** Personel görünümü ve Merkez yöneticisi rolü kaldırmanın etki/iş devri için ürün kararı ve sözleşme beklenir. [WF02](../../../docs/workflows.md#wf02)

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

<a id="xreq-078-istemci-uyumu"></a>

- [ ] **XREQ-078 · İstemci uyumu.** Web komut hazırlıkları `request_id` eklenene kadar yayımlanmış istek biçiminin zorunlu alanlarını korur. Ekip izin fixture’ı tekli ve toplu yazmaları işler. Belge sonrasında satış önizlemesi aynı satın alma girdileriyle özgün belge satın alma kimliğini gönderir. Aynı adayda Web ve UI tip kontrolü, tarayıcı regresyonları ve SPA derlemesi geçer. [Ortak talep](../../../docs/requests.md#xreq-078) · [Aday](https://github.com/SXQHex/FtkSaaS/pull/479)

- [x] **XREQ-071 · Platform ödeme onayı.** Yetkili sentetik operatörle eş koşullarda gerçek bekleyen test ödemeleri onaylandı. Son onaydan ACK ve doğrulanmış ekran sonucuna kadar geçen süre ve Edge istek sayısı önce ve sonra ölçüldü. [Kabul sözleşmesi](../../../docs/requests.md#xreq-071) · [Canlı ölçüm](handover.md#xreq-071-canli-kabul).
- [x] **XREQ-042 · Yayımlı public başvuru.** Sentetik formda gerçek Turnstile, Worker gönderimi ve yetkili merkez gelen kutusu doğrulandı. [Canlı kabul](handover.md#xreq-042-canli-kabul).
