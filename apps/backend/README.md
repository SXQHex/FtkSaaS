# FtkSaaS backend

Supabase uygulaması, SQL kaynakları, Edge işlevleri, sunucu adapter’ı ve izole kabul testleri bu pakettedir. [Repo ve ortam düzeni](../../docs/monorepo.md), [kaynak indeksi](../../docs/source-index.md) ve [güncel kabul](docs/00-FtkSaaS-yeni-sohbet-devir.md) esas alınır.

## Uygulama ve kabul modeli

Planlar aynı backend kaynaklarını kullanır. Pro ortak iş akışlarının ana kabul kapsamıdır; Starter bu uygulamanın plan hakları ve limitlerle kısıtlanmış halidir. Business çok merkez ve merkezler arası ekleri kullanır. Geliştirme görevlerinin bu modele göre anlamı [backend yol haritasında](docs/remaining-work.md#backend-çalışma-modeli), kabul önceliği [üretim kuyruğunda](docs/production-queue.md) tutulur. Ortak özellik için ikinci bir Starter motoru geliştirilmez; izinli akış ve kapalı özellik/kota retleri gerçek API'de sınanır.

Backend kapıları gerekli kaynak/native CI/development/hosted ölçütleriyle kapanır; frontend ekranı veya onayı beklenmez. Frontend yayımlanmış backend akışına bağımlı kendi entegrasyon kabulünü yönetir. Ayrıntılı alan ve bütünleşik ürün teslim sınırı [proje teslim hedefindedir](../../docs/contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#proje-teslim-hedefi).

## Yerel geliştirme ve test

Repo kökünden:

```sh
pnpm dev:backend
pnpm --filter @ftksaas/backend dev:info
pnpm --filter @ftksaas/backend test:db
pnpm --filter @ftksaas/backend test:api
pnpm stop:backend
```

Bu paketin içinden aynı komutlar `pnpm dev:start`, `pnpm dev:info`, `pnpm test:db`, `pnpm test:api`, `pnpm dev:stop` olarak çalışır. Testlerden önce izole native servis hazır olmalıdır. Reset içeren tam kabul yalnız açık son adayda kullanılır; hosted ortam test hedefi değildir.

Yerel/CI Edge worker politikası [config.toml](supabase/config.toml) içindedir. İstekler arasında worker'ı kapatan `oneshot`, ölçülen bellek birikimine karşı seçildi; yeniden yükleme maliyeti ve [tanı/kabul sınırları](docs/00-FtkSaaS-yeni-sohbet-devir.md#yerelci-edge-bellek-düzeltmesi) dikkate alınır. Her istekte mevcut kimlik ve oturum kontrolleri çalışır. Core ve on iki API shard kendi izole runtime/DB'sini kullanır. Yerel kaynak değişikliği yansımıyorsa bundle'ı yeniden üretip `pnpm dev:stop` → `pnpm dev:start` ile runtime'ı yeniden başlat.

Normatif makine kaynağı [ortak şema](../../packages/api-contracts/schema/contract.json); TypeScript ve embedded Edge sözleşmesi `pnpm generate` ile üretilir. Uygulanmış migration dosyası değiştirilmez. Runtime çıktısı `.artifacts` ve private yerel durum `.dev` altında kalır; tarihsel raporlar yeniden yazılmaz.

Migration'ların çoğu canlı fonksiyonun metninde bul-değiştir yapar. Hiçbir migration'da tam hali bulunmayan fonksiyonların güncel metni [database/functions](database/functions/) altındadır. Kuralı oradan oku, değişikliği yeni migration ile yap. Migration'ı yerelde uyguladıktan sonra `node scripts/sql-functions.mjs` çalıştır ve oluşan farkı aynı PR'a ekle. Bu dosyalar üretilir, elle düzenlenmez ve dağıtımda çalıştırılmaz; saparsa `pnpm test:db` düşer.

Tahsilat dağıtımının güncel tanımı [collection-allocation.sql](database/collection-allocation.sql) içindedir. Kural değiştiğinde bu dosyayı düzenle, `supabase migration new collection_allocation` ile yeni migration oluştur ve kaynağı bu dosyaya kopyala. Sözleşme testi en son tahsilat migration’ını güncel kaynakla birebir karşılaştırır.

Proje iş akışları [ortak `/docs` rehberindedir](../../docs/workflows.md). Backend ajanının sorumlulukları [AGENTS](AGENTS.md), belge üretimi/kontrolü ve CD paketi [çalışma rehberindedir](docs/documentation-development.md). Backend geliştirme yol haritasının [görev/kabul listesi](docs/remaining-work.md) ve [uygulama sırası](docs/production-queue.md) bu paketin `docs` klasöründedir; kaynak kabulü yalnız devir dosyasındadır. Üç teknik referans ve API eşlemesi `pnpm --filter @ftksaas/backend docs:update` ile üretilir; değişen akış önce `docs:review` ile incelenir.

**Yetki sınırı:** Geliştirme durumu ve sohbet devri kendi `docs` dizinindedir; kök `/docs` yalnız görevde değişen ortak sözleşme için yazılır. Frontend belgeleri salt okunur; [ortak taleplerde](../../docs/requests.md) yalnız kendi alanını güncelle. Kapsam dışı veya belirsiz değişiklikte gerekçeyle kullanıcı onayı iste; mevcut açık yetkiyi tekrar sorma. [Ajan kuralları](AGENTS.md).

## CI kaynak bütçesi ve kurulum ölçümü

Bütün API shard’ları kendi gerçek full-clean yüklerinde `FTK_EDGE_MEMORY_GUARD=1` ile toplam Edge RSS bütçesini doğrular. Uygulanan bütçe 3 GiB'dir: başarılı oneshot koşusundaki yaklaşık 1,19 GiB tepenin iki katından fazla pay bırakır. En az iki geçerli Edge örneği gerekir; eksik/bozuk ölçüm veya bütçe aşımı kabulü kapatır. Aşım gözlenen komut grubunu durdurur; mevcut CI cleanup izole stack'i kapatır. Beş saniyelik örnekleme anlık tepeyi veya sızıntının yokluğunu kanıtlamaz. Politika `oneshot` kalır; yeni bir benchmark ortamı kurulmaz.

Clean hazırlık raporu native start, ilk readiness, reset/migration, reset sonrası readiness ve boş DB doğrulamasını ayrı ölçer. Temiz migration ve boş Auth/tenant/receipt kabulü korunur. Shard dağıtımı kaynak hash’i ve satır sahipliği doğrulanan ortak parça envanterini on iki runner’a dağıtır. Normal parçalar iki süreçte, global fixture yazan parçalar ayrı seri fazlarda yürür. Son başarılı uygun koşunun gövde hash’i eşleşen süreleri aday başında hash’li plana sabitlenir; rerun aynı planı korur. Her başarılı tam ölçüm sonraki aday için artifact üretir. Eksik ölçümde kaynak snapshot’ı/tahmini kullanılır; ayrıntılar CI politikasındadır.

Hosted CD smoke, olmayan finans kaynağını reddetmeyi, doğrudan RPC ve geçersiz/iptal edilmiş oturumu denetler. Olmayan kaynağın reddi hosted çapraz-tenant kabulü diye adlandırılmaz; gerçek iki tenant izolasyonu aday API testlerinde sınanır.

Dosyasız belge ve eğitmen onayının opt-in hosted API kabulü: `node scripts/acceptance/s10-hosted-digital.mjs`. Mevcut geliştirme projesine sabitlenmiştir. `FTK_ACCEPTANCE_EMAIL`, `FTK_ACCEPTANCE_PASSWORD`, `FTK_ACCEPTANCE_APIKEY`, `FTK_ACCEPTANCE_ORG`, `FTK_ACCEPTANCE_CENTER`, `FTK_ACCEPTANCE_PRODUCT`, `FTK_ACCEPTANCE_AGREEMENT`, `FTK_ACCEPTANCE_OUTSIDER_EMAIL` ve `FTK_ACCEPTANCE_OUTSIDER_PASSWORD` ortamdan verilir; değerler kaynak/rapora yazılmaz. Hesap merkezde CM ve kendi anlaşmasının aktif eğitmeni olmalıdır; outsider organizasyona bağlı olmamalıdır. Ürün yalnız bu kabul için ayrılmış, anlaşma aynı hesaba ait henüz onaylanmamış test kaydı olmalıdır. Çalıştırıcı bu ürüne sınırlı belge yayımlar ve iki değişmez onay kaydı bırakır; tekrar çalıştırmak yeni kabul değildir, kabul edilmiş anlaşmada durur. Mevcut ücret şartlarını, rolleri veya hakedişi değiştirmez. İki giriş oturumunu local scope ile kapatır. Hosted başarı, frontend ekran/dil/fallback kabulünün yerine geçmez; kaynak ve sonuç kaydı backend devrindedir.

İş takviminin opt-in hosted API kabulü: `node scripts/acceptance/s10-hosted-work-calendar.mjs`. Aynı development projesinde `FTK_ACCEPTANCE_EMAIL`, `FTK_ACCEPTANCE_PASSWORD`, `FTK_ACCEPTANCE_APIKEY`, `FTK_ACCEPTANCE_ORG`, `FTK_ACCEPTANCE_CENTER`, `FTK_ACCEPTANCE_DISCIPLINE` ve `FTK_ACCEPTANCE_START` gerekir. Aktif Pro planında CM yetkili test hesabı, ayrılmış test disiplini ve en az bir gün sonraki açık test saati seçilir. Çalıştırıcı katılımcısız/görevsiz bir saatlik seans oluşturur; kapanışın yalnız bu seansı etkilediğini doğrulamadan ayar yazmaz. Açık iptal, kapanış/replay ve sonraki seans reddini sınar; yalnız kendi seanslarını iptal edip takvimin özgün değer/kaynağını geri yükler. Değişmez test/ayar geçmişi kalır. Eşzamanlı takvim değişiminde zorla restore yapmaz; temizlik hatası başarı sayılmaz. Yalnız açtığı native oturumu local scope ile kapatır; kabul kapsamı [backend kaydındadır](docs/00-FtkSaaS-yeni-sohbet-devir.md#s10-is-takvimi-hosted-kabulu).

<a id="icerik-katalogu-yayin"></a>
## İçerik kataloğu ve yayın

Normatif kapsam/dil/onay [FD04/FD08](../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md#fd08--belge-onay-dış-görünürlük-kabul-edildi), tüketim [WF11](../../docs/workflows.md#wf11), kuyruk [WF20](../../docs/workflows.md#wf20) sahibindedir. Backend metin envanteri:

| Mevcut kaynak | Katalog tüketimi |
|---|---|
| `notification-language-rendering.sql` on iki TR/EN olay başlığı/gövdesi | `notification.*`, email ve in_app; olay kodu seçilir. Unknown in_app olayı kapalı genel bildirim metnini kullanır. |
| `invitation-delivery.ts` erişim daveti | `account.invitation`, email; mevcut token linki yalnız sınırlı `{{link}}` değişkenidir. |
| `reminder-scheduling.sql`, `reminder-email.sql` dört hatırlatma türü | Aynı notification kodları; zaman/tercih/plan hesabı mevcut kaynakta kalır. |
| `p06-workers.sql` CSV başlıkları | `report.headers`; subscriber_number dahil mevcut makine sütun kodları TR/EN'de aynıdır. Kullanıcı satırları/finans tutarları çevrilmez. |
| `digital-document-snapshots.sql`, `digital-agreement-acceptance.sql` | Organizasyonun onaylı kaynak/çevirileri DB'de; backend tamamlanmış belgeyi ve onay referansını üretir. Hazır hukuki metin eklenmez. |
| `settings-sharing-consent.sql` dört paylaşım bildirimi | `notice.sharing.<field>`; kanonik ayar/epoch, canlı bağ ve ayrı karar kapıları korunur. |

Native Auth sağlayıcısının postaları sağlayıcı konfigurasyonundadır; teknik hata kodları, operasyonel alarm/diagnostic ve CSV makine alanları UI çeviri kataloğu değildir. Menü/buton/form çevirileri frontend'de, serbest kişi/organizasyon/rapor satırları kendi verisinde kalır. Kapsamdaki runtime metinlerinin başlangıç dosyası [platform-v1.json](config/content/platform-v1.json) yalnız platform TR/EN verisidir. Diğer üç dil belirlenmemiştir; sentetik qaa ailesi yalnız testtir.

Mevcut native platform operatörünün canlı access token'ı, API key'i ve hedef origin'i `FTK_CONTENT_TOKEN`, `FTK_CONTENT_APIKEY`, `FTK_CONTENT_URL` ortam değişkenlerinden verilir; kaynağa/rapora yazılmaz. Repo kökünden:

```sh
node apps/backend/scripts/content-publish.mjs apps/backend/config/content/platform-v1.json
```

Denetim CSV metinleri ortak [i18n paketi](../../packages/i18n/locales/tr/common.json) içinde yönetilir. Yalnızca rapor üreticisinin tükettiği ortak etiketler bu dosyada tutulur; Web bunları kendi frontend kataloğuyla birleştirir. Sadece frontend’e ait metinler `apps/web/src/locales/tr/common.json` içindedir ve backend testlerini seçmez. Rapor sütunlarına özgü metinler aynı pakette [audit-export.json](../../packages/i18n/locales/tr/audit-export.json) içindedir. İlk `report.audit` yayını, ortak katalog migration’ı uygulandıktan sonra yapılır:

```sh
node apps/backend/scripts/content-publish.mjs --audit tr 1
```

Bu komut ortak katalogdan kapalı rapor sözlüğünü ve SHA-256 kaynak sürümünü üretir. Sonraki çeviri değişikliklerinde sürümü artırarak yeniden yayımla; eski sürüm değiştirilmez. Web ve rapor yayını aynı Git kaynağından yapılmalıdır. İlk yayın gerçekleşene kadar mevcut işlerin Türkçe üreticisi çalışmaya devam eder. İlk yayın, gerçek dosya kabulü ve eskimiş renderer’ın emekliye ayrılması ayrı teslim kanıtıdır.

Komut aynı native Auth/Edge `content_catalog_save_v1` yetkisini kullanır; service key veya DB bypass kullanmaz. Aynı sürüm/aynı veri yeniden yayımlanabilir; farklı veri VERSION_CONFLICT olur. Yeni dil dosyası aynı kapalı veri biçimiyle, yeni çeviri düzeltmesi yeni içerik sürümüyle yayımlanır; migration/deploy gerekmez. Organizasyonun gerçek metni repoya alınmaz; yetkili katalog API'si DB'de yönetir. Kanonik belge veya paylaşım kaynağı değişikliği mevcut yayın/epoch komutunu gerektirir. Taslak için okunan revision, yayın için izinli değişkenlerin tamamı gerekir. Bu komut sağlayıcıya e-posta göndermez ve runtime dağıtmaz.
