# Backend geliştirme sırası ve koordinasyon

Bu dosya **sıra, bağımlı teslim paketleri ve kontrol noktalarının** sahibidir. Görevlerin kabul ölçütleri [remaining-work.md](remaining-work.md), kaynak/CI/development/hosted sonuçları [00 devir](00-FtkSaaS-yeni-sohbet-devir.md) sahibindedir. Ürün teslim hedefi [ana sözleşmeden](../../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#proje-teslim-hedefi), backend çalışma modeli [yol haritasından](remaining-work.md#backend-çalışma-modeli) okunur.

## Uygulama sırası

**18 Kasım Web1 v67:** PR #340’ın ilk on maddesi main’de. Onaylanan ilk kurulum, yoklama, etkinlik başvurusu, yayın adresi ve bildirim görünürlüğü (43/49/55–57) PR #341 ile main’e alındı. PR #342, denetim aktarımını (34), vergi profilini (58) ve platform konsolunu (59) main’e aldı. PR #343, manuel fatura ve sahip geçmişini (58) main’e aldı. Sıradaki platform konsolu dilimi ilk plan keşfi, ödeme dönemi ve ek süre, ardından operatör üyeliğidir (60–62). Ölçütler [backend backlog’undadır](remaining-work.md#web1-v67-backend).

**Web1 backend teslimi.** Kaynak ve development teslimi tamamlandı. Ek canlı tekrar takibi [backend devir kaydında](00-FtkSaaS-yeni-sohbet-devir.md#web1-backend-canli-takip-kapanisi) kapatıldı.

**13 Kasım statik SPA görevi:** Kullanıcının açık önceliğiyle [S18](remaining-work.md#s18) önce kayıt ön kontrolü, sonra public başvuru ve diğer transport kabulleriyle yürütüldü; ölçütler karşılandığından mevcut G03 sırasına dönülür. Kaynak/ortam kanıtının sahibi [devir kaydıdır](00-FtkSaaS-yeni-sohbet-devir.md#statik-spa).

**13 Kasım içerik kataloğu görevi:** [S17](remaining-work.md#s17) mevcut sıra içindeki backend teslimini tamamladı; kalan açık işlerin sırası aşağıdadır. Kaynak/CI/main/development kanıtı yalnız [devirde](00-FtkSaaS-yeni-sohbet-devir.md#icerik-katalogu), frontend çağrı/gösterim bağımlılığı [XREQ-045](../../../docs/requests.md#xreq-045) sahibindedir. Frontend kabulü backend işini yeniden açmaz.

[G02 Pro](remaining-work.md#g02), [G01 Starter](remaining-work.md#g01) ve [G03 Business](remaining-work.md#g03) backend kabul kapıları kapalıdır. Business ölçütlerinin kaynak ve gerçek ortam eşleştirmesi [G03 devrindedir](00-FtkSaaS-yeni-sohbet-devir.md#g03-business-kabulu).

**Aktif işletim paketi.** Business sonrası [O03–O10 altyapı projesi](remaining-work.md#business-sonrası-ayrı-altyapı-projesi) [ortak işletim sırasından](#ortak-işletim-hattı) yürür.

Teslim paketinde kullanıcının istediği genel backend belge tutarlılığı taraması tamamlanır: mevcut backlog/teslim kuyruğu/devir ile main'deki yayın farkları ve eski açık/kapalı anlatımlar aynı kaynak kanıtına göre uzlaştırılır. Bu teslim kontrolüdür; yeni roadmap veya ikinci durum listesi açılmaz.

Tamamlanmış bir S/P/B görevi sıra değişti diye yeniden açılmaz. Ortak kaynakta güvenlik veya veri tutarlılığı hatası bulunursa hangi plan testinde görüldüğüne bakılmadan düzeltilir ve etkilenen plan regresyonları çalışır. Starter veya Business testlerinin mevcut CI kapsamından çıkarılması bu sıralamanın sonucu değildir.

<a id="is-kurallarinin-bagimlilik-sirasi"></a>
### İş kurallarının bağımlılık sırası

| Sıra | Bulgular | Bağımlılık ve sonuç |
|---|---|---|
| 1 | B01, B02, B11 | Talep ve rezervasyon pencerelerinin yürürlük hesabı, pozitif teklif süresi ve kilitli seanstaki ortak doluluk sayımı diğer rezervasyon kurallarının temelidir. |
| 2 | B04, B17 | B04 kabul ve reddin pencere koşulunu ayırır. B17 geçerli süre yürürlüğe girince aynı sırayı uyandırır. Teklif üretilirken B11’deki kapasite sınırı uygulanır. |
| 3 | B06, B08, B03 | CRM kümesi makbuzdan önce tek sıraya alınır. İzin kümesi tek kişi sürümüne bağlanır. Yoklama okuması eksik satırları ve kapanış saatini verir. Bu üç değişiklik birbirinden bağımsızdır. |
| 4 | B12 | B03’te görülen eksik satırlar tek seansta açık sonuç ve satır sürümüyle topluca işaretlenebilir. Engelli sonuç ve kapanış kendi yetkilerini kullanır. |
| 5 | B16 | Açık seçimle yapılan tahsilat ve eğitmen ödemesi, tutarı dağıtmadan önce seçilen tüm satırları doğrular ve kilitler. |
| 6 | B09, B07, B10 | Rezervasyonda ortak etkin hak limiti kullanılır. Starter geçişi tek uygun kaynağı önerir. Satışta indirim sınırı ve engel nedeni mevcut yetkiden hesaplanır. |
| 7 | B05, B14 | B05 özgün satın alma üzerinden satış önizlemesini ve indirim denetimini tekrar çalıştırır. B14 yetkili paket envanterindeki hak tahsisinden etkinlik engelini çıkarır ve ayrı iptal gerektirir. |
| 8 | B15, B13, B20 | B15 ücretsiz pratikte paket geçerliliğini kullanır. B13 tek hazırlığı B16’daki ödeme yazımıyla tutarlı biçimde kapatır. B20 hazırlık ve ödeme okumasında koltuğun kesin kayıt aşamasını gösterir. |

<a id="backend-yapisal-refaktor-sirasi"></a>
### Backend yapısal refaktör sırası

Aynı aşamada bekleyen silme işi artık yeniden makbuz üretmiyor. CRM seçicileri ile ayar, rezervasyon, yer teklifi ve günlük yoklama yollarındaki ilk değişiklikler teslim edildi. Tahsilat dağıtımı, bağlı içe aktarma dosyasının silinmesi ve kapalı yoklamanın bağımlılık seçimi ana dala alındı. Finans dizini ve içe aktarma iş listesi SQL’de sayfalanıyor. Paket hak geçmişi, haftalık takvim ve kişi listesi de sayfayı yetkili satırlardan seçiyor. [Refaktör kabulleri](remaining-work.md#backend-yapisal-refaktor) · [Tahsilat, dosya ve yoklama teslimi](https://github.com/SXQHex/FtkSaaS/pull/497) · [Finans ve içe aktarma teslimi](https://github.com/SXQHex/FtkSaaS/pull/498) · [Hak geçmişi, takvim ve kişi listesi teslimi](https://github.com/SXQHex/FtkSaaS/pull/500).

[34 maddenin kapsam ve kabul ölçütleri](remaining-work.md#tablo-performansi) mevcut backend planındadır. Her dilimde maddeleri soldan sağa uygula. Bir sonraki maddeye geçmeden ilgili iş akışının doğruluk ve performans karşılaştırmasını tamamla.

| Dilim | Maddeler, uygulama sırasıyla | Bir sonraki dilime geçiş |
|---|---|---|
| 1. İlk erişim ve yazma düzeltmeleri | [1. davet](remaining-work.md#tablo-01) → [3. tahsilatta kişi ve borç seçimi](remaining-work.md#tablo-03) → [4. kalan borç](remaining-work.md#tablo-04) → [6. silme kanıtı](remaining-work.md#tablo-06) → [7. dört yinelenen indeks](remaining-work.md#tablo-07) | Beş değişiklik ana dalda ve development ortamında doğrulandı. [Teslim ve ölçümler](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-ilk-dilim). |
| 2. Kaynak, tarih ve kapasite | [2. kaynak çakışmaları](remaining-work.md#tablo-02) → [5. geçerli sürüm](remaining-work.md#tablo-05) → [10. toplu doluluk](remaining-work.md#tablo-10) → [12. kamuya açık adres](remaining-work.md#tablo-12) | Dört değişiklik ana dalda ve backend development ortamında doğrulandı. [Sorgu, yazma maliyeti ve on eşzamanlı kullanıcı ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-ikinci-dilim). |
| 3. Büyüyen dizinler | [8. kalan listelerde sayfalama](remaining-work.md#tablo-08) → [9. finans dönemi ve bakiye](remaining-work.md#tablo-09) → [11. bildirim kutusu](remaining-work.md#tablo-11) → [26. içe aktarma sonuç satırları](remaining-work.md#tablo-26) | Dört değişiklik ana dalda ve backend development ortamında doğrulandı. [Sayfa, yazma ve eşzamanlı yük ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-ucuncu-dilim). |
| 4. Kuyruklar ve kilitler | [14. rapor işinin sahibi](remaining-work.md#tablo-14) → [15. hazır iş ve lease](remaining-work.md#tablo-15) → [16. bildirim teslimatı](remaining-work.md#tablo-16) → [17. organizasyon seçimi](remaining-work.md#tablo-17) → [13. süre sonu temizliği](remaining-work.md#tablo-13) → [18. yazma ve saklama kilitleri](remaining-work.md#tablo-18) | Altı değişiklik ana dalda ve backend development ortamında doğrulandı. [Kuyruk, bakım ve eşzamanlılık ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-dorduncu-dilim). |
| 5. Ayarlar ve CRM | [24. ayar kapsamı](remaining-work.md#tablo-24) → [22. aşama ve etiket](remaining-work.md#tablo-22) → [23. metin araması](remaining-work.md#tablo-23) | Üç madde ve düzeltilen şema karşılaştırması backend development ortamında doğrulandı. [Dağıtım durumu ve yük ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-besinci-dilim). |
| 6. Yoklama ve hareket defterleri | [25. kapanış bağımlılıkları](remaining-work.md#tablo-25) → [19. dönemsel kota](remaining-work.md#tablo-19) → [20. hareketin net etkisi](remaining-work.md#tablo-20) → [21. hakediş ve mahsup](remaining-work.md#tablo-21) | Dört madde ana dal ve backend development ortamında doğrulandı. [Defter mutabakatı ve yük ölçümleri](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-altinci-dilim). |
| 7. Kimlik, bakiye, takvim ve rapor özetleri | [32. kök kişi ve merkez](remaining-work.md#tablo-32) → [27. işlem içi bakiye](remaining-work.md#tablo-27) → [28. haftalık takvim](remaining-work.md#tablo-28) → [29. günlük rapor](remaining-work.md#tablo-29) | Dört madde ana dalda ve backend development ortamında doğrulandı. [Dağıtım ve ölçümler](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-yedinci-dilim). |
| 8. Belge, dosya ve arşiv | [31. satın alma belge bağları](remaining-work.md#tablo-31) → [30. CSV ve medya içeriği](remaining-work.md#tablo-30) → [33. örtüşen indeksler](remaining-work.md#tablo-33) → [34. makbuz sonuçları ve arşiv](remaining-work.md#tablo-34) | Son dört madde aday CI, ana dal ve backend development ortamında doğrulandı. [Ölçümler ve geri yükleme](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim). |

[Kişi liste ve detay okumaları](00-FtkSaaS-yeni-sohbet-devir.md#kisi-okumalari-kapanisi), [rol dizini](00-FtkSaaS-yeni-sohbet-devir.md#rol-dizini-okuyucusu) ve [finans, ders hakkı ve yaşam döngüsü dilimi](00-FtkSaaS-yeni-sohbet-devir.md#finans-hak-yasam-dongusu) ana dal ve development ortamında doğrulandı. Kalan kişi ve ekip, CRM, ayarlar, ders planlama, rezervasyon ve satış yönlendirmelerinin [kabul kaydı](00-FtkSaaS-yeni-sohbet-devir.md#alan-islemleri-kapanisi) tek adayda tutulur. Tamamlanma sırası aday CI, ana dal kabulü ve development dağıtımıdır.

### CRM paketinin kalan gerçek kabulleri

Pro için [P05–P07](remaining-work.md#p05), [P10–P11](remaining-work.md#p10) ve ilgili bildirim/otomasyon akışlarının yürürlükteki backend kapsamı değerlendirilir. Mevcut kişi, başvuru, onay, lead ve finans kaynakları yeniden kurulmaz. Starter temel lead/not/takip aynı uygulamadaki dar yetki kapsamıdır; ayrı CRM motoru yapılmaz.

[S14](remaining-work.md#s14) uygulamanın kendi public backend kabulüdür; kapanan işi yeniden açmadan uygulama tüketici devri kendi alanında sürer. [P07](remaining-work.md#p07) dış site contact/kayit bağlantısı ve onun gerçek form kabulü son kullanıcı kararıyla V1 kapsamı dışındadır; mevcut adaptör kaynak teslimi korunur. Eksik bir backend girdisi somut olarak kaydedilir; site sahibinin geliştirme sırası veya son ekran onayı genel backend kapanış koşulu yapılmaz.

[P08](remaining-work.md#p08)/[P09](remaining-work.md#p09) sağlayıcı işleri yalnız [yürürlükteki kapsam](remaining-work.md#ertelenmiş-ve-kapsam-dışı) gerektiriyorsa aktif sıraya girer. İptal/erteli Meta/Google bağlantıları Pro tesliminin önüne yeniden alınmaz. Tarihsel kaynak, test ve açık sağlayıcı adımları korunur; kapsam dışı olmak başarı kanıtı değildir.

## CRM paketinin iç sırası

1. Mevcut P05/P06 ortak alım, inceleme/eşleme ve Starter temel alt kümesinin kaynağını koru.
2. Uygulama widget/gateway tüketici devrini [XREQ-042](../../../docs/requests.md#xreq-042) üzerinden bağımsız sürdür; frontend kuyruğu kapanmış S14 backend kabulünü yeniden açmaz. V1'den çıkarılmış P07 dış site bağlantısını yeniden etkinleştirme.
3. P10.3 sentetik hosted dosya/önizleme/seçim/aktarım/mutabakat ile P11 deneme/takip/segment için kalan uygulanabilir backend kabullerini doğrula. İşletmeye özel gerçek veri aktarımını Pro önkoşulu yapma.
4. P14 → P15 → P16 bağımlılıklarında gerçek teslim, zamanlama ve otomasyon sonuçlarını uzlaştır; sağlayıcı kabulü gelen kutusuna teslim veya ekran kabulü değildir.
5. P08/P09 ve genişletilmiş reklam/pazarlama işleri için yalnız normatif kapsamın verdiği sırayı uygula.

## Ortak işletim hattı

[O01](remaining-work.md#o01) → [O02](remaining-work.md#o02) asgari mevcut sağlık/gerçek uyarı kontrolü ile [O11](remaining-work.md#o11) asgari veri güvenliği kontrolü mevcut teslimde yürür. Planlar arasında aynı kaynak/ortam için ortak kanıt kullanılır; Starter ve Business adına ayrı işletim, yük veya tam restore kabulü üretilmez. İşlev/yetki/limit regresyonları korunur.

[O03](remaining-work.md#o03) envanterinden sonra [O04](remaining-work.md#o04) ve [O05](remaining-work.md#o05) aynı talebin imha kanıtını üretir. Aynı makbuz [O06](remaining-work.md#o06) siciline girer ve [O07](remaining-work.md#o07) restore doğrulamasında kullanılır. Dört iş tek kabul paketinde kapanır. [O08](remaining-work.md#o08) hedef ön kontrolü ve [O10](remaining-work.md#o10) pilot hazırlığı bu paketle paralel yürür. O08 tam restore’dan sonra aynı izole hedefte [O09](remaining-work.md#o09) tekrar imha ve O10 kurtarma ölçümü yürür. O10 yük profili koşudan önce kayda alınır. Sonuçların sahibi [işletim devridir](00-FtkSaaS-yeni-sohbet-devir.md#o03-o10-isletim-kaniti).

Aynı migration veya ortak sözleşmeye yazan işler seri yönetilir. Bağımsız kaynak ve kanıt işleri eşzamanlı ilerleyebilir; kesin bağımlılık görevin kendi kaydındadır. Her ilişkili pakette olumsuz senaryolar, açık ortam girdileri ve son kaynak incelemesi tamamlanır. PR bir anlamlı teslim paketidir; her fonksiyon için ayrı push veya full clean üretilmez.

## Plan bazlı kapanış

Kapanış ölçütleri [G02 Pro](remaining-work.md#g02), [G01 Starter](remaining-work.md#g01) ve [G03 Business](remaining-work.md#g03) görevlerinde tutulur. Her backend kapısı kendi gerekli kaynak/CI/development/hosted kanıtı tamamlanınca kapanır. Frontend'in ekranı veya onayı bu kapılara ek önkoşul değildir; bütünleşik ürün teslimi ve frontend kabulü kendi sahiplerinde ayrıca yürür.

Kaynak hazır, test geçti, main'e birleşti, development dağıtıldı ve hosted kabul edildi ayrı sonuçlardır. [AGENTS](../../../AGENTS.md) ve [CI politikası](../../../docs/ci-policy.md) kaynak/merge/full-clean kurallarının sahibidir; bu kuyruk yeni istisna veya kalite muafiyeti vermez.
