# Backend–frontend talepleri

Bu dosya alanlar arası talep ve teslim kabulünün tek kaydıdır. Sohbet devri, uygulamanın iş listesi, test günlüğü veya ikinci ürün sözleşmesi değildir. Backend kendi geliştirmesini `apps/backend/docs`, frontend kendi geliştirmesini `apps/web/docs` altında yürütür. Ortak ürün/makine kuralları kendi sözleşmelerinde kalır.

## Talep tablosu

| Kimlik | Talep eden | Karşılayan | Talep ve sözleşme/WF/API kaynağı | Kabul ölçütü | Talep durumu | Onay ve teslim kanıtı |
|---|---|---|---|---|---|---|
| XREQ-001 | Kullanıcı; frontend kayıt akışı ihtiyacı | Backend | [WF01 kayıt](workflows.md#wf01), [typed kayıt tüketicisi](settings.md#e-posta-parola-kayıt-tüketicisi) ve [dört kabul senaryosu](#xreq-001-kayıtta-mevcut-hesap-bildirimi). | Mevcut ana adres, farklı adresli bağlı Google kimliği, doğrulanmamış kayıt ve tamamen yeni adres gerçek Auth akışında doğrulanır; mevcut kayıtta yeni hesap ve doğrulama e-postası oluşmaz. | Kapandı | Kullanıcının 30 Ekim 2026 ürün kararı ve “tamamla” uygulama talebi. Backend değerlendirmesi (son native-sadeleştirme kararı): service-only, e-posta alanlı `account_signup_check_v1`; kapalı `account_exists` / `available` sonucu. Signup, Google, MFA ve kurtarma native SDK’da kalır; kullanıcı son kararıyla eski uygulama endpointleri/uyumluluk adaptörleri kaldırılır, frontend adaptasyonunu kendi alanında yapar. Ön kontrol adres rezervasyonu/atomik yarış garantisi vermez. **Backend teslim kapanışı:** [PR99](https://github.com/SXQHex/FtkSaaS/pull/99), main `2cad812fe476d0dd00315fbe1afab7b59c450b36` ile kaynak/sözleşme teslimi tamamlandı; `account_signup_check_v1` frontend tüketimine hazırdır. **Gerçek tüketici kabulü:** Backend kaynak tesliminden ayrı olan dört Auth/posta senaryosu ve talep edenin kapanış kanıtı aşağıdaki frontend kabulünde kayıtlıdır. Frontend kabulü (1 Kasım): mevcut ana adres ve Google hesabı adresiyle gerçek signup ekranı account_exists mesajı verdi; Auth kullanıcı sayısı 4 kaldı ve Resend yeni ileti üretmedi. Canlı kabul çifti 06: kullanıcının yeni parola girişiyle tamamen yeni adreste tek doğrulanmamış native hesap oluştu ve doğrulama postası delivered oldu. Aynı doğrulanmamış adresle UI tekrar kaydı account_exists verdi; toplam hesap 5, bu adreste 1 ve doğrulanmamış hesap 1 kaldı. Resend son iletisi değişmedi, ikinci posta yok. Bu iki senaryo kabul edildi. Canlı kabul çifti 13: native çift onayla ana adres geçici alias’a taşındı, bağlı Google kimliği eski adresiyle kaldı. Hiçbir hesabın ana adresi olmayan bu Google adresiyle gerçek signup account_exists verdi; toplam kullanıcı 5 ve ilgili Google kimliği 1 kaldı, Resend son iletisi değişmedi. Sonra aynı native çift onayla özgün ana adrese dönüldü; pending boş, ana adres doğrulanmış ve Google kimliği korunmuştu. Dört senaryonun frontend gerçek kabulü tamamlandı; kullanıcının XREQ-001 kapatma talimatıyla talep kapandı. |
| XREQ-002 | Kullanıcı; frontend hesap güvenliği ihtiyacı | Backend | [WF01 native Auth](workflows.md#wf01): hesap içi mevcut + yeni + tekrar parola değişiminden sonra kayıtlı e-postaya otomatik güvenlik bildirimi ve “Bu işlemi ben yapmadım” kurtarma yolu. | Geçerli mevcut parola olmadan değişim olmaz; bildirim yalnız kayıtlı adrese gider; e-postadaki eylem ve süresi/geçersiz/tekrar kullanım davranışı tanımlanıp gerçek Auth/posta ile denenir. | Teslim edildi | Kullanıcının 30 Ekim 2026 “aynı PR içinde çöz” yetkisi ve ardından süresiz bildirim girişi → kullanıcı isteğiyle yeni kurtarma e-postası akışına açık ürün onayı. Backend değerlendirmesi: native mevcut parola ve eski oturum için reauthentication ayarları + bilgilendirme şablonu; tokensız /forgot-password girişi ve ardından 3600 sn/tek kullanımlık native recovery. Eski parola geri yüklenmez; recovery/ilk parola istisnaları korunur. Development ayar/readback aracı ve bildirim şablonu sunulur; ayrı native Auth süreç harness’i kaldırılır, uygulama oturum/MFA entegrasyon testleri korunur. Kullanıcının panelde açtığı mevcut parola ve reauthentication ayarları açık olarak görüldü; bu readback gerçek Auth/SMTP, bildirim şablonu veya frontend teslim kabulü değildir. **Backend teslim kapanışı:** [PR99](https://github.com/SXQHex/FtkSaaS/pull/99), main `2cad812fe476d0dd00315fbe1afab7b59c450b36` ile native ayar/readback aracı, bildirim şablonu ve tüketici sözleşmesi teslim edildi. Mevcut parola/reauthentication ayar readback’i, parola değişimi ve bildirim/recovery kabulü aşağıdaki kanıt sınırlarıyla ayrıdır. **Açık son kabul:** tokensız giriş hedefi, recovery süresi/geçersiz/tekrar kullanım, yeni parolayla giriş, gerekli diğer oturum iptali ve eski oturum/nonce negatifleri. Talep edenin son kabulü tamamlanmadığından talep `Kapandı` değildir. Frontend kabulü (1 Kasım): kullanıcı mevcut parola değişimini tamamladığını teyit etti; son bildirim delivered olsa da varsayılan metinde kurtarma bağlantısı yoktu. Repodaki onaylı şablon development Auth paneline birebir uygulandı. Yeni native recovery postası delivered ve aynı tarayıcıda yeni parola formu açıldı. Kullanıcı yeni parolayı kaydettiğini teyit etti; 1 Kasım 04:05 UTC bildirimi Türkçe onaylı içerik ve tokensız kurtarma bağlantısıyla delivered. 1 Kasım canlı kabul çifti 01: teslim edilmiş bildirimdeki tokensız bağlantının çift slash içeren yolu tarayıcıda /forgot-password olarak normalize oldu; doğru kurtarma formu açıldı ve GET işlemi parola değiştirmedi. Bu hedef kontrolü tamamlandı. Canlı kabul çifti 09: kullanıcı ana hesaba giriş yaptığını teyit etti; korumalı /account ekranında doğru hesap okundu. Kullanıcının parolayı geri alma işleminden sonra 1 Kasım 21:30 Türkiye saati güvenlik bildirimi kayıtlı adrese delivered oldu. Bu kanıt kullanıcı teyidi/korumalı hesap ve son parola değişimi bildirimi içindir; önceki recovery işleminde belirlenen parolayla bağımsız giriş testi olarak sunulmaz. Sonraki native recovery kanıtının 3600 sn süresi ve geçersiz/tekrar kullanım kabulü ayrı açık kalır. |
| XREQ-003 | Frontend; kullanıcının gerçek test hesabına davet kabulü talebi | Backend | [WF04](workflows.md#wf04): `account_access_send_v1` → gerçek dış teslim → `job_status_get_v1` → doğru doğrulanmış hesabın `account_access_accept_v1`. [Somut ihtiyaç ve kabul](#xreq-003-gerçek-davet-teslimi-ve-iş-takibi). | Gerçek davet postası teslim edilir; aynı gönderen mevcut işi okuyabilir; tenant/hesap/yetki sınırları ve iptal/tekrar davranışı korunur. | Kapandı | Kullanıcı 31 Ekim 2026 tarihinde test hesabına gerçek davet gönderimini istedi. Frontend canlı denemede komutun başarılı olup işin `pending`/0 denemede kaldığını, takip çağrısının `NOT_FOUND` döndüğünü ve Resend'de yeni gönderim olmadığını doğruladı. **Backend teslim kapanışı — 1 Kasım 2026:** [PR115](https://github.com/SXQHex/FtkSaaS/pull/115) ve [PR118](https://github.com/SXQHex/FtkSaaS/pull/118), main `3065e3a75958b25ae9e95b691c8e14df4cddc93b`. [Son aday full clean](https://github.com/SXQHex/FtkSaaS/actions/runs/41325500610), [main proof](https://github.com/SXQHex/FtkSaaS/actions/runs/41327917060) ve [development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/41327953400) başarılıdır. Development ortamında yalnız yetkili tenant'ın gönderici/Vault kurulumu ve 30 saniyelik kısıtlı Cron etkin; scoped Edge/Vault imza sırrı eşleşir, native Auth/JWT korunur. Geçerli gerçek davet tek denemede `succeeded`, sağlayıcı referansı mevcut ve Resend `delivered` oldu (19:49 Türkiye saati). Kullanıcı Gmail ekran görüntüsüyle postanın gerçek alıcı kutusuna ulaştığını doğruladı; posta kutusu ayrıca okunmadı. İptal edilmiş eski iş `cancelled`/0 denemedir; sonraki ticklerde yeniden gönderim oluşmadı. Hosted DB'de özgün gönderen kapsamıyla iş projeksiyonu `succeeded`, ilerleme 1/1 ve hata boş; yanlış hesap/tenant/merkez `NOT_FOUND` verdi. Bu DB kontrolü frontend ekranından HTTP okuması olarak sunulmaz; native Auth/RPC senaryoları son aday CI kapsamında geçti. Kullanıcının “XREQ-003 kapat” talimatı ve gerçek teslim kanıtıyla backend talebi kapandı. Kullanıcının sonraki giriş ekranı görüntüsünde belirlenen token dönüş eksikliği XREQ-004 olarak frontend’e iletildi. Frontend ekranından gerçek bağlantıyı kabul etme/yanlış hesap/expiry/revoke/link çakışması kabulü kendi S01 kaydında kalır; burada frontend adına tamamlandı denmez. |
| XREQ-004 | Backend; kullanıcının gerçek davet bağlantısı gözlemi | Frontend | [WF01](workflows.md#wf01), [WF04](workflows.md#wf04), [somut gözlem ve kabul](#xreq-004-giriş-boyunca-davet-fragmentini-koruma). | Oturumsuz davet bağlantısı → parola/Google ve gerekiyorsa MFA → aynı davetin kabul ekranı; token query/loga taşınmaz, native Auth korunur. | Kapandı | Backend gözlemi: kullanıcı gerçek posta bağlantısının `/login?next=/invite#token=…` adresini açtığını gösterdi. LoginPage yalnız next değerini verir; AuthFields parola girişinde bu hedefe gider, Google girişinde yalnız bu hedefi saklar. Fragment hedefe eklenmez. Davet gönderimi ve backend token kabul API'si yerine frontend dönüş sürekliliği eksiktir. Frontend değerlendirmesi: kullanıcı S01 kapanış talimatıyla düzeltme yetkili kapsamda kabul edildi. Parola/Google/MFA geçişinde yalnız sekme içi geçici aktarım, davet ekranında tüketim ve hesap değişiminde temizleme uygulandı. Token query veya native dönüş çerezine konmaz; başarısız depolamada davet akışı anlamlı hatayla durur. Frontend teslimi PR120, main 87c9526eb85b3d90a39c49b291fc86ab4fe9c98d; dört tarayıcı CI, main proof ve development teslimi başarılıdır. Canlı çift04: native çıkış sonrası gerçek davet login kapısına geldi; Google ile doğru hesap seçildikten sonra /invite kodu dolu açıldı, adres çubuğunda token yoktu. Önceki doğru hesap kabulü ve replay canlıda geçti. Canlı çift08: yeni doğrulanmış test hesabı native parola girişiyle /invite kodu dolu ekranına döndü ve kendi kimliği gösterildi; bu farklı hesapta kabul komutu gönderilmedi. Parolalı ve Google dönüşü gerçek kabulü tamamlandı. Canlı çift11: yeni native parolalı girişten /mfa kapısına gelindi; kullanıcı Authenticator koduyla doğrulayınca /invite doğru hesap ve dolu kodla açıldı. Adreste token yoktu; tam sayfa yenilemesinde kod boş kaldı ve hesap korundu. Parola/Google/MFA dönüşleri için frontend gerçek kabulü tamamlandı. Talep eden backend’in son kabulü aşağıdaki kendi değerlendirmesinde kayıtlıdır. |
| XREQ-040 | Backend; S08 gerçek Google kabulü | Frontend | [WF01](workflows.md#wf01), native OAuth/PKCE callback ve appOrigin | Önceki ölçüt, desteklenen giriş origin’inde PKCE verifier ve callback’in aynı origin’de tamamlanması veya desteklenmeyen yan origin’den OAuth başlamadan canonical girişe yönlendirilmesiydi. | İptal | Kullanıcı kararıyla emekliye ayrıldı. [Karar ve tarihsel gözlem](#xreq-040-google-girişinde-origin-ve-pkce-dönüşü). |

| XREQ-005 | Frontend; S04 kişi hesap erişimi yönetimi | Backend | [WF04](workflows.md#wf04): kişi bağlamında davet ve hesap bağlantılarını keşfetme. | Yetkili kişi/merkez bağlamında güncel davet ve bağlantı kimliği/durumu/version okunur; yenilemeden sonra izinli revoke/remove seçilebilir; yabancı tenant/hesap verisi görünmez. | Backend teslimi kapalı · frontend kabulü açık | Frontend incelemesi: PersonView davet/link kimliği içermez. Mevcut management snapshot yalnız önceden bilinen invitation_id/link_id ile çalışır. Kendi gönderiminin job sonucu genel keşif sağlamaz. Backend değerlendirmesi: kullanıcının “Frontend taleplerini karşıla” talimatıyla XREQ-005 Starter uygulama kapsamına alındı. Mevcut management_state_get_v1 kişi selector’ı genişletiliyor; davet/bağlantı kimlik, durum, sürüm ve izinli eylem keşfi sunulacak. Backend teslimi [PR125](https://github.com/SXQHex/FtkSaaS/pull/125) ile 1 Kasım 2026'da main'e girdi; frontend kabulü bu kayıtta verilmez. |
| XREQ-006 | Frontend; S04 çok yöneticili kişi birleştirme | Backend | [WF04](workflows.md#wf04): gereken merkez onaylarını keşfetme ve güncel onay durumunu okuma. | İlgili merkez yöneticisi izinli bekleyen birleştirmeyi, etkilerini ve güncel onayları okuyup onaylayabilir; hazırlayan kişi tamamlanan/süresi dolan onayları yeniden okur. | Backend teslimi kapalı · frontend kabulü açık | Frontend incelemesi: preview_get hazırlayan hesapla sınırlı; approval selector önceden bilinen preview_id + approval_center_id ister, token/etki ve toplanan onay durumunu vermez. Tek yönetici preview→apply desteklenir; Backend değerlendirmesi: kullanıcı Pro kapsamı için talebi tekrar açtı; ayrı onay keşfi, güvenli etkiler, güncel onay durumu ve apply yetkisi taşımayan hesap/merkez bağlı onay token’ı mevcut management okuyucusuna eklenir. Kaynak ve kabul aşamaları [backend devirde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-006-ve-o04-kaynak-paketi), kesin tüketim [WF04](workflows.md#wf04) sahibindedir. Backend teslimi [PR259](https://github.com/SXQHex/FtkSaaS/pull/259) ile 8 Kasım 2026'da main'e girdi. Frontend adına kapanış verilmez. |
| XREQ-007 | Frontend; S02 merkez–disiplin yönetimi | Backend | [WF02](workflows.md#wf02): `management_state_get_v1(operation: center_discipline_set_v1, selector.key: {discipline_id})` ile ilişki keşfi. | Yetkili merkezde ilişkinin varlığı/yokluğu, durumu, kendi entity kimliği ve `expected_version` kaynağı okunur; yeni ilişki ve mevcut ilişki ayrılır; yanlış org/merkez/rol reddedilir. Yazma sonrası aynı selector güncel sürümü verir. | Kapandı | Frontend kaynak incelemesi (main `73700e37c3403dc309a5df61989837edbca24b96`): `disciplines_list_v1` yalnız org disiplinini verir; merkez ilişkisi sürümü içermez. Oda/sınıf/program/availability özel okuyucuları bu ilişkiyi kapsamıyor. `center_discipline_set_v1` mevcut ilişki için kendi sürümünü zorunlu tutuyor. Frontend başka varlık sürümünü kullanmıyor ve bu adımı kapalı tutuyor. Backend değerlendirmesi: kullanıcının 2 Kasım Starter taleplerini giderme talimatıyla mevcut management okuyucusunda uygulandı. İlişkinin kendi kimliği/sürümü ve açık yokluk sonucu; canlı merkez yöneticiliği, F01 ve tenant sınırları korunur. Backend teslimi [PR134](https://github.com/SXQHex/FtkSaaS/pull/134) ile main `61137c86c9ae015e2fc8f9dfef250a372bc1211d` üzerinde aday/main/development kanıtlarıyla doğrulandı; [kaynak/ortam kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#starter-yapılandırma-okumaları-kabulü).   Frontend kabulü (2 Kasım): PR136 main/yayın doğrulamasından sonra gerçek Starter CM ekranında ilişki okundu, pasifleştirme ve yeniden etkinleştirme sonrası güncel durum yeniden okundu; son ilişki aktiftir. Kendi sürümü/stale ret gerçek API kontrolü önceki kabulde doğrulanmıştı. XREQ-007 frontend consumer kabulü tamamlandı. |
| XREQ-008 | Frontend; S02 mevcut kapanışları görme | Backend | [WF02](workflows.md#wf02), [availability sınırları](settings.md#kesintisiz-günlük-availability-sınırları): `availability_exception_save_v1` kaynağı için mevcut istisnaların yetkili okuması. | Oda/eğitmen ve merkez kapsamındaki kapanışların aralığı ve kimliği cursor ile okunur; yabancı kapsam reddedilir; append komutu sonrası kapanış yeniden görülebilir. Gerekçe gizliliği backend tarafından belirlenir. | Kapandı | Frontend kaynak incelemesi: append komutu gerçek merkez aggregate sürümünü kullanır; bu sürüm `centers_list_v1` üzerinden okunabiliyor. Ancak mevcut kapanışları listeleyen selector/DTO runtime desteği bulunamadı. Haftalık uygunluk okuması istisna listesi yerine kullanılmıyor. Backend değerlendirmesi: aynı kullanıcı talimatıyla mevcut management okuyucusunda uygulandı. Kaynak bazlı cursor listesi kapanış kimliği/aralığı ve güncel merkez aggregate sürümü verir; gerekçe paylaşılmaz. CM/F02 ve kaynak/tenant sınırları korunur; append-only davranış değişmez. Backend teslimi [PR134](https://github.com/SXQHex/FtkSaaS/pull/134) ile main `61137c86c9ae015e2fc8f9dfef250a372bc1211d` üzerinde aday/main/development kanıtlarıyla doğrulandı; [kaynak/ortam kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#starter-yapılandırma-okumaları-kabulü).   Frontend kabulü (2 Kasım): PR136 yayımlanmış Starter CM ekranında mevcut kapanış keşfi, UTC farkı eksik girdinin reddi, açık offset ile geçmiş tarihli append ve otomatik yeniden listeleme geçti; kişisel gerekçe paylaşılmadı. XREQ-008 frontend consumer kabulü tamamlandı. |

| XREQ-009 | Frontend; Starter S02 tek eğitmen yönetimi | Backend | [WF02](workflows.md#wf02), [WF04](workflows.md#wf04); mevcut tek eğitmeni keşfetme, atamasını kaldırma ve başka eğitmenle değiştirme için [ihtiyaç ve kabul](#xreq-009-starter-rol-listesi). | Yetkili CM, kendi merkezindeki aktif eğitmeni ve atama kimliği/sürümünü okuyabilmeli; gerekçeli kaldırma ve başka eğitmen atama yapılabilmeli. İkinci aktif eğitmen yasağı, mevcut program/rezervasyon korumaları ve tenant/rol sınırları korunmalı. Genel rol/personel listesi veya F05 açılması şart değildir. | Kapandı | Backend: PR137 aday/main ve development attempt2 kabulü tamamlandı. Dar atama keşfi, etki önizlemesi ve onayı, atomik kaldırma, yönetici iş listesi ve manuel seans ataması teslim edildi; normal seans yaşam döngüsü korunur. Kaynak/ortam kanıtı backend devrindedir. Frontend gerçek tüketici ve ekran kabulü [kendi kabul kaydında](#xreq-009-frontend-kabul) tamamlandı. Frontend consumer kabulü tamamlandı; [güncel frontend kabulü](#xreq-009-frontend-kabul) aşağıdadır. Yeni frontend PR/main/production teslimi ayrıca beklenir. |
| XREQ-010 | Frontend; S02 kalite bulgularının değerlendirilmesi | Backend / ortak kalite sahibi | [Dar kapsam ve gerekçeler](#xreq-010-s02-assertion-değişiklikleri); `apps/web/tests/studio-setup.test.tsx` içinde iki `assertion-changed` bulgusu. | Backend iki değişikliği ve bağımsız incelemeyi değerlendirir; uygun görürse yalnız kesin path/fingerprint için kendi yetkisinde istisna kaydeder veya alternatif çözümü bildirir. Genel muafiyet/checker gevşetme istenmez. | Teslim edildi | Kullanıcı 2 Kasım 2026 tarihinde gerekçeli talebin backende iletilmesini ve kararı backendin vermesini istedi. Backend, PR136 kaynak farkını ve iki kesin parmak izini bağımsız incelemeyle doğruladı; değişiklikler assertion zayıflatması değil yeni ilişki kontrolünün davranış güncellemesidir. Yalnız bu iki path/kural/parmak izi için 30 Kasım 2026 bitişli kayıt PR135 ile main `0ade1417d5c24383d086496fcab47b7fb17f5873` kaynağına kullanıcının kontrollü izniyle kuruldu; main ve development kabulü başarılı. Checker/eşik değişmedi. Frontend kendi kaynağını güncel main ile eşitleyip kalite/CI kabulünü yeniden doğrular. |
| XREQ-013 | Frontend; kullanıcının S03 canlı bulgusunu backend incelemesine iletme talebi | Backend | [WF03](workflows.md#wf03), `program_preview_v1`; [gözlem ve inceleme ölçütleri](#xreq-013). | Gerçek önizlemedeki `POLICY_NOT_CONFIGURED` nedeninin, ilgili plan/kapsam/konfigürasyon ve consumer girdisiyle açıklanması; yapılandırma eksikliği ile backend veya frontend hatasının kanıtla ayrılması. | Backend teslim edildi; frontend kabulü açık | Frontend ilk gözlemi 3 Kasım 2026; kullanıcı bulgunun raporlanmasını istedi. Backend değerlendirmesi ve PR159 kaynak teslimi aşağıdaki kendi bölümündedir; tam talep ve frontend kabulü açık kalır. |
| XREQ-014 | Backend | Frontend | [Açık sınırsız ticari limit tüketimi](#xreq-014), [WF13](workflows.md#wf13), `subscription_get_v1` / `PlanLimit` / `PlanUsage`. | Sonlu/sınırsız tip ayrımı, sonlu kullanım ve Starter/üst-plan gösterimi frontend typecheck ve gerçek typed yanıtla doğrulanır. | Kapandı | PR170 main/development/web teslimi ve gerçek Starter/Pro/Business TR/EN gösterim kabulü tamamlandı; frontend kanıtı aşağıdadır. |

| XREQ-015 | Frontend; S03 sınıf varsayılan görevi canlı kabulü | Backend | [WF03](workflows.md#wf03), `management_state_get_v1` / `class_assignment_set_v1`; [gözlem ve kabul](#xreq-015). | Yetkili Starter CM, seçilen sınıf/kişi/duty atamasının varlığını, durumunu ve kendi sürümünü desteklenen normal okuyucudan alabilir; güvenli ekleme/kaldırma consumer girdisi belirlenir. | Kapandı | Frontend 4 Kasım: PR167 aynı-main/development teslimi doğrulandı; gerçek Starter ekranında mevcut durumu okuma, açık onayla etkinleştirme ve güncel etkin durumu okuma, açık onayla kaldırma ve güncel etkin değil durumu okuma geçti. Kanıt/sınırlar aşağıdaki frontend kabulündedir. |

| XREQ-016 | Frontend; S11 bağlamsal belge kabulü | Backend | [WF11](workflows.md#wf11), `document_requirements_get_v1` / `document_accept_v1`; [somut sınır ve kabul](#xreq-016). | Native oturumun gerçek organizasyon kişisi backend tarafından çözülerek kendi işlem bağlamındaki gerekli sürüm/özel dosya okunabilir; frontend kişi kimliği tahmin etmeden aynı bağlamda yalnız kendi kabulünü sunabilir. | Backend teslim edildi; frontend tüketici kabulü açık | Frontend 5 Kasım: yayımlanan kişi belirtilmeyen self okuma yolu ayrı tüketilir; kendi adına okuma/kabul kaynağı ve açık native ekran kabulü frontend S11 sahibinde izlenir. Backend adına ek onay veya talep kapanışı verilmez. |
| XREQ-017 | Backend | Frontend | [WF01](workflows.md#wf01), [native telefon tüketicisi](settings.md#native-telefon-doğrulama-tüketicisi) | Telefon kodunu yeniden isteme, pending numaraya authenticated updateUser ile yeni istek üretir; yeni telefon doğrulanana kadar mevcut telefon korunur. | V1 akışı sonlandırıldı | Frontend değerlendirmesi: [XREQ-031](#xreq-031-telefon-sms-doğrulamasının-v1-arayüzünden-kaldırılması) kararıyla V1'de SMS kodu isteme ve doğrulama kaldırıldı. Backend native dilimi PR183 aday/main/development kabulüyle teslim edildi; [kaynak/kanıt](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#native-telefon-test-numarası-dilimi). Dönemin frontend tüketici kaynağı PR184. |
| XREQ-018 | Backend; P07 site bağlantısı | Site sunucu handler sahibi | [WF09](workflows.md#wf09), [adaptör sınırı](#xreq-018) ve [sunucu yapılandırması](../apps/backend/docs/remote-backend-setup.md#p07-site-sunucusu-adaptörü). | Güncel contact/kayit handler/DTO, gerçek form/onay sürümleri ve sabit retry kimliğiyle korunan ortak CRM inbox kabulü. | Backend adaptör kaynağı hazır; site tüketici doğrulaması açık | Başka repo/frontend veya canlı form config'i değiştirilmedi; backend kabulü site kabulü yerine geçmez. |
| XREQ-020 | Frontend; S05 satış inceleme akışı | Backend | [WF05](workflows.md#wf05), `sale_preview_v1` / `sale_apply_v1` | Satış onayından önce gerçek hak/borç ve mevcut eksik hak/rezervasyon etkileri, engeller ve belge gerekliliği normal typed önizlemede görünür. | Frontend kaynak ve temel canlı zincir doğrulandı; tam kabul açık | Frontend 5 Kasım: PR214 main/development/web ve Pro üç tür satış + Starter kredili/stale dilimi geçti; kalan gerçek kabul matrisi S05 kaydındadır. |
| XREQ-021 | Frontend; S06 self özel ders talebi | Backend | [WF06](workflows.md#wf06), `lesson_request_create_v1` tüketicisi | Kendi adına talep yazabilen aktör için etkin merkez disiplinleri ve izinli tercih eğitmenleri salt okunur keşfedilir; yönetici/abonelik yetkisi gerekmez. | Kapandı | Frontend6 Kasım: dağıtılmış native User1 kişi keşfi/dar katalog, kendi talep create/withdraw ve alternatif kabulü geçti; kapsamı ve kanıtı S06 kaydındadır. |

| XREQ-023 | Frontend; S06 yönetici kapasite istisnası | Backend | [WF06](workflows.md#wf06), `management_state_get_v1` / `reservation_capacity_override_v1`; [somut gözlem](#xreq-023) | Yetkili yönetici mevcut kişi/seans bağlamında override yetkisini desteklenen normal okuyucudan keşfeder; self/yanlış merkez yetkisi açılmaz. | Backend teslim kanıtı doğrulandı; frontend Chrome/canlı kabul açık | Frontend6 Kasım R00: PR234 aday/main/development kanıtı ve aynı selector tüketimi incelendi; exact kaynak/sürüm uyumu frontend adayında. Ekran kabulü kapanmadı. |

| XREQ-024 | Frontend; S08 manuel tahsilat yetki keşfi | Backend | [WF08](workflows.md#wf08), `management_state_get_v1` / `collection_record_v1`; [gözlem](#xreq-024) | Finans okuması tahsilat izni sayılmaz; gerçek kişi/merkezde collector yetkisi desteklenen normal reader ile keşfedilir. | Backend teslim kanıtı doğrulandı; frontend Chrome/canlı kabul açık | Frontend6 Kasım R00: PR234 aday/main/development kanıtı ve aynı selector tüketimi incelendi; exact kaynak/sürüm uyumu frontend adayında. Ekran kabulü kapanmadı. |

| XREQ-026 | Frontend; R02 personel işlem izinleri | Backend | [WF02](workflows.md#wf02), `permission_set_v1` ve typed management selector | Gerçek kişi/merkez/izin için mevcut override durumu ile writer'ın kullanacağı gerçek kişi sürümü normal yetkili okuyucudan keşfedilsin; rol varsayılanından izin uydurulmasın. | Backend normal okuyucu kaynağı main’de; frontend tüketimi/kabulü açık | PR242 kaynak teslimi senkronizasyona alındı; grant/revoke ve gerçek ekran kabulü açık. Aşağıdaki frontend takibi ve backend kaynak değerlendirmesine bakın. |
| XREQ-027 | Frontend; R01 plan daralması ve tutulacak kaynaklar | Backend | [WF13](workflows.md#wf13), `subscription_get_v1` / `subscription_downgrade_request_v1` | Normal aktör, downgrade hedefinin gerçek plan sürüm kimliğini ve izinli seçeneklerini keşfedebilsin; korunan kaynak seçimi gerçek hedefle gönderilsin. | Backend kaynak ve hosted kabulü tamam; frontend tüketimi adayda, gerçek ekran kabulü açık | PR256 dar Owner kaynakları bu frontend paketinde tüketildi. Frontend kaynak değerlendirmesi aşağıdadır; aday CI/main ve canlı kabul ayrı kalır. Gerçek CM olmayan Owner kaynak keşfi→açık kept_scope geçişi/replay→iptal→CM geri yükleme tamamlandı; [backend kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#pr256-gerçek-owner-kabulü--8-kasım-2026). |
| XREQ-029 | Frontend; R05 paket değişimi | Backend | [WF05](workflows.md#wf05), `sale_change_preview_v1`, `reservation_list_v1` / `entitlements_get_v1` | Seçilen satışın tüm aktif gelecek rezervasyonları ve bağlı etkinlik kayıtları normal yetkili okumayla kaynak satışı doğrulanarak keşfedilsin; keep/cancel listeleri eksiksiz kurulabilsin. | Backend kaynağı main’de; tüketici kabulü ayrı | XREQ-029 mevcut kaynak teslimi aşağıdaki backend değerlendirmesi ve backend devir sahibindedir. |
| XREQ-034 | Frontend; R14 abonelik yükseltme | Backend | [WF13](workflows.md#wf13), `subscription_get_v1` / `subscription_upgrade_quote_v1` | Owner normal okuyucudan gerçek izinli üst plan sürümlerini keşfeder; seçili hedef için native quote alır. | Backend teslimi doğrulandı · frontend kabulü açık | Frontend kaynak incelemesi aşağıda; hedef UUID/fiyatı türetilmez. |
| XREQ-035 | Frontend; S12 FD02 marka görünümü | Backend | [FD02 renk sınırı](settings.md), normal org/merkez/public okuyucuları | Genel üyeye ve açık profile yalnız izinli üç marka rengi sunulur; org settings yetkisi genişlemez. | Backend teslimi doğrulandı · frontend kabulü açık | Frontend kaynak incelemesi aşağıda; Owner/OM ayar okuyucusu genel üye adına kullanılmaz. |
| XREQ-042 | Backend; public uygulama tüketicisi devri | Frontend/deployment yapılandırma sahibi | [WF09](workflows.md#wf09), [gateway config](../apps/backend/docs/remote-backend-setup.md#kimlik-bilgileri-ve-sağlayıcı-ayarları), [dar devir](#xreq-042). | Uygulama gateway/widget action/hostname eşliği ve ekran tüketimi; backend kabulünden bağımsızdır. | Frontend yayımlı tüketici kabulü tamamlandı | [Frontend canlı kabulü](../apps/web/docs/handover.md#xreq-042-canli-kabul) · [Backend S14 kabul sınırı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#s14-backend-kabul-siniri). |

| XREQ-033 | Backend; açık kullanıcı kararı | Frontend | [FD04](contracts/02-FtkSaaS-teknik-sozlesme.md#fd04--bildirim-hatırlatma-ve-pazarlama-kabul-edildi), [bildirim tüketicisi](settings.md#bildirim-kullanılabilirliği), [WF11](workflows.md#wf11) / [WF20](workflows.md#wf20) | Backend olay/şablon kimliği ve temel şablonundan kullanıcının tercih ettiği dilde içerik; açık tarayıcı gerektirmeyen e-posta entegrasyonu; retry/erişim/tercih kapılarının korunması. | Sonraki ürün kararıyla devredildi | Frontend değerlendirmesi: [XREQ-045](#xreq-045) güncel içerik sahipliği ve tüketim ölçütünü taşır. [8 Kasım kaynak değerlendirmesi](#xreq-033) tarihsel kanıttır. |

| XREQ-053 | Backend değerlendirmesi; Web1 W1-BE-19 / E27 | Backend; tüketici frontend | [WF14](workflows.md#wf14) | Native self anlaşma/ödeme ve aralıksız hakediş keşfi; dönem/para birimi toplamları ve yeni ödeme yöntemi kaydı. | [Backend kaynak/ortam kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation) | Backend kapsam kararı 16 Kasım kullanıcı yetkisi; frontend kabulü verilmedi. [Değerlendirme](#xreq-053). |

| XREQ-054 | Backend değerlendirmesi; Web1 W1-BE-20 / E28 | Backend; tüketici frontend | [WF06](workflows.md#wf06) | Henüz kaydolunmamış derslerin native self keşfi, güvenli etiketler ve gerçek politikalar. | [Backend kaynak/ortam kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-w19) | Kullanıcı grup ve özel dersleri birlikte seçti. [Backend değerlendirmesi](#xreq-054); frontend adına kabul verilmedi. |
| XREQ-055 | Backend değerlendirmesi; Web1 W1-BE-26 / E37 | Backend; tüketici frontend | [WF15](workflows.md#wf15) | Etkinlik başlık/durum filtresi ve yetkili sayfadan bağımsız merkez özeti. | [Backend kaynak/ortam kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-event-discovery-finance) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-055). |
| XREQ-056 | Backend değerlendirmesi; Web1 W1-BE-27 / E38 | Backend; tüketici frontend | [WF15](workflows.md#wf15) | Görünür etkinlik kaydının gerçek borç/hazırlık bağı ve değişmez bedel/canlı bakiye projeksiyonu. | [Backend kaynak/ortam kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-event-discovery-finance) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-056). |
| XREQ-057 | Backend değerlendirmesi; Web1 W1-BE-21 | Backend; tüketici frontend | [WF19](workflows.md#wf19) | Öğrencinin merkez geneli kendi bekleme/teklif keşfi. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-057). |
| XREQ-058 | Backend değerlendirmesi; Web1 W1-BE-22 | Backend; tüketici frontend | [WF05](workflows.md#wf05) | Satın alınan immutable sürüm ve gerçek finans para birimi keşfi. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-058). |
| XREQ-059 | Backend değerlendirmesi; Web1 W1-BE-23 | Backend; tüketici frontend | [WF11](workflows.md#wf11) | Aktif gerçek işlem ve açık satın alma belge bağlamı keşfi. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-059). |

| XREQ-060 | Backend değerlendirmesi; Web1 W1-BE-28 | Backend; tüketici frontend | [WF11](workflows.md#wf11) | Inbox araması, gerçek kaynak durumu, kapsam özeti ve atomik tersinir seçili okuma. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-060). |
| XREQ-061 | Backend değerlendirmesi; Web1 W1-BE-29 | Backend; tüketici frontend | [WF16](workflows.md#wf16) | Native segment eşleşme/kullanım ve gerçek iş keşfi/özetleri. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation) | Kullanıcının dar native kapsam kararı; frontend adına kabul verilmedi. [Değerlendirme](#xreq-061). |

| XREQ-062 | Backend değerlendirmesi; W1-BE-24 CRM keşfi | Backend; tüketici frontend | [WF16](workflows.md#wf16) | Native kaynak/rol/plan sınırında typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-062). |
| XREQ-063 | Backend değerlendirmesi; W1-BE-25 public program/form keşfi | Backend; tüketici frontend | [WF09](workflows.md#wf09) | Native kaynak/rol/plan sınırında typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-063). |
| XREQ-064 | Backend değerlendirmesi; W1-BE-32 bekleyen yönetim işleri | Backend; tüketici frontend | [WF16](workflows.md#wf16) | Native kaynak/rol/plan sınırında typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-064). |

| XREQ-065 | Backend değerlendirmesi; W1-BE-30 rapor/import native keşfi | Backend; tüketici frontend | [WF10](workflows.md#wf10) | Mevcut native yetki/plan ve gerçek kaynaklar korunarak typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-065). |
| XREQ-066 | Backend değerlendirmesi; W1-BE-33 yönetici hakediş/ödeme keşfi | Backend; tüketici frontend | [WF14](workflows.md#wf14) | Mevcut native yetki/plan ve gerçek kaynaklar korunarak typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-066). |
| XREQ-067 | Backend değerlendirmesi; W1-BE-34 denetim ve kendi işlem keşfi | Backend; tüketici frontend | [WF00](workflows.md#wf00) | Mevcut native yetki/plan ve gerçek kaynaklar korunarak typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-067). |

| XREQ-068 | Backend değerlendirmesi; W1-BE-31 belge yönetimi dizini ve kabul özeti | Backend; tüketici frontend | [WF11](workflows.md#wf11) | Native belge/yetki/yenileme ve gerçek işlem kapsamıyla typed keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-document-management) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-068). |

| XREQ-069 | Backend değerlendirmesi; W1-BE-35 Ekip yönetici rolü keşfi | Backend; tüketici frontend | [WF02](workflows.md#wf02) | Mevcut rol/durum enumları, native görünürlük ve cursor kapsamında filtreli keşif. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-manager-role-discovery) | Frontend adına kabul verilmedi. [Değerlendirme](#xreq-069). |

| XREQ-070 | Backend değerlendirmesi; W1-BE-36 recovery kabul callback kaynağı | Backend; tüketici frontend | [WF01](workflows.md#wf01) | Zorunlu bağımsız callback pini ve mevcut development runner CLI girişi; gerçek sağlayıcı kanıtı ayrı. | [Backend kaynak/ortam](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-recovery-callback-acceptance) | Frontend veya hosted kabulü verilmedi. [Değerlendirme](#xreq-070). |

| XREQ-071 | Backend; kullanıcının ödeme onayı gecikmesi itirazı | Frontend | [WF17](workflows.md#wf17), [WF13](workflows.md#wf13); [talep ve kabul](#xreq-071) | Son onay → komut ACK → doğrulanmış görünür sonuç ayrı ölçülür; gereksiz ağ beklemeleri azaltılırken hesap/oturum, güncel kaynak, aynı-key ve readback garantileri korunur. | Backend incelemesi kapalı | Onaydan ACK’ye ve doğrulanmış sonuca kadar ölçüm frontend kabulünde. [Backend kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-071-backend-kapanisi). |
| XREQ-072 | Backend · native CI boş 503 kanıtı | Yönetim | [WF00](workflows.md#wf00) · [Runtime kusuru ve kabul](#xreq-072) | Dış yanıtın ömrü, `oneshot` ve mevcut kaynak sınırları korunarak düzeltilir. | Kapalı · native CI ve paket yayını doğrulandı | [Kaynak, paket ve CI kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-072-runtime-adayi). Hosted ödeme ölçümü [XREQ-071](#xreq-071) kapsamında izleniyor. |
| XREQ-073 | Frontend · M09 okuma maliyeti | Backend | [Frontend M09](../apps/web/docs/remaining-work.md#router-query-birlesik) · [İstek ve kabul](#xreq-073) | Mevcut kaynak ve alan yetkileriyle sınırlı typed sayfa projeksiyonları, toplamlar ve kesin seçiciler. | Backend teslimi kapalı | [Uygulanan okumalar](#xreq-073-backend-uygulamasi) · [CI ve teslim kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-073-backend-kabulu) · [Backend kapanışı](../apps/backend/docs/remaining-work.md#xreq-073) · [Takip teslimi](#xreq-073-backend-takip). |
| XREQ-074 | Frontend · kişisel ICS seans bağlantısı | Backend | [WF03](workflows.md#wf03) · [WF09](workflows.md#wf09) · [Kesin merkez keşfi](#xreq-074) | Eski org + seans kimliğinden tek yetkili native okumayla seansın gerçek merkezini çöz. | Kapandı | [Backend uygulaması](#xreq-074-backend) · [Frontend canlı kabulü](#xreq-074-frontend). |
| XREQ-075 | Backend, kullanıcı kararı | Frontend | [Ekip davetinde aynı kişi kimliğine önceden rol atama](#xreq-075-ekip-davetinde-rol-atama) | Ekip sayfası mevcut davet ve rol komutlarını sırayla kullanır. | Backend teslimi kapalı · Frontend kabulü kapalı | [Backend kabulü](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-075-backend-kabulu) · [WF04](workflows.md#wf04) |
| XREQ-077 | Frontend · Ekip izin matrisi | Backend | [Ekip izinlerinin sayfalı okuması](#xreq-077) · [WF02](workflows.md#wf02) | Seçili merkezdeki yetkili kişilerin izin özetleri bir sayfa isteğinde okunur. | Backend teslimi doğrulandı · Frontend kabulü kapalı | [Backend adayı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-077-backend-adayi) · [Frontend kabulü](../apps/web/docs/remaining-work.md) |
| XREQ-078 | Backend | Frontend | [İzin, yoklama, satış ve etkinlik komutlarının istemci tipleri](#xreq-078) | Web ve UI tip kontrolü, yayımlanan istek tipleriyle geçer. | Frontend uyarlaması kapalı | [Frontend kabulü](../apps/web/docs/remaining-work.md#xreq-078-istemci-uyumu) · [PR #492 uyumluluk koşusu](https://github.com/SXQHex/FtkSaaS/actions/runs/46270135666/job/141369033802) |
| XREQ-079 | Frontend · Ekip Personel rolü | Backend | [Rol kaldırma önizlemesi ve açık iş devri](#xreq-079) · [WF02](workflows.md#wf02) | Personel rolü kaldırılmadan önce yetki kaybı ve etkilenen işler gösterilir. Gereken devir kararıyla rol kaldırma uygulanır. | Backend teslimi doğrulandı · Frontend kabulü kapalı | [Backend teslimi](https://github.com/SXQHex/FtkSaaS/pull/485) · [Frontend kabulü](../apps/web/docs/remaining-work.md) |
| XREQ-080 | Frontend · Seans Detayı bekleme listesi | Backend | [Paket özeti ve teklif sonuç zamanı](#xreq-080) · [WF19](workflows.md#wf19) | Yetkili bekleme satırında gerçek paket adı ve kalan hak, sonuç satırında gerçek sonuç zamanı görülebilir. | Backend alanları yayımlandı · Frontend ekran kabulü tamamlandı | [Backend teslimi](https://github.com/SXQHex/FtkSaaS/pull/520) · [Frontend kabulü](../apps/web/docs/remaining-work.md#seans-detayi-cizim-uyumu) |
| XREQ-081 | Frontend · Üye Profili | Backend | [Profil göstergeleri ve takvim bağlantısı durumu](#xreq-081) · [WF04](workflows.md#wf04) · [WF06](workflows.md#wf06) · [WF09](workflows.md#wf09) | Yetkili profil, seçili kişi ve merkez için gerçek özetleri ve gösterilebilir bağlantı durumunu okur. | Kaynakta uygulandı, tasarım kabulü açık | [Frontend kabulü](../apps/web/docs/remaining-work.md#uye-profili-cizim-uyumu) |
| XREQ-082 | Frontend · Ders Programı | Backend | [Seans değişikliği bildirim tercihi](#xreq-082) · [WF03](workflows.md#wf03) · [WF11](workflows.md#wf11) | Tek seans ve seri değişikliği için onaylanan tercih, uygulama sonrası üye bildirimini belirler. | Backend teslimi doğrulandı · Frontend kabulü kapalı | [Backend sözleşmesi](workflows.md#wf03) · [Frontend kabulü](../apps/web/docs/remaining-work.md#ders-programi-cizim-uyumu) |
| XREQ-083 | Frontend · Ayarlar Ekip | Backend | [Bekleyen davetin rollerini yeniden okuma](#xreq-083) · [WF04](workflows.md#wf04) | Davet kabul edilmeden önce seçilen roller kişi ve merkez kapsamında yeniden okunabilir. | Backend teslimi doğrulandı · Frontend kabulü kapalı | [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-api-karsiliklari) |
| XREQ-084 | Frontend · Ayarlar Ekip | Backend | [Bu kişi olarak görüntüle](#xreq-084) | Kullanıcı, Ekip’teki Personel görünümü önizlemesini iptal etti. | İptal · Kullanıcı kararı | [Ekip kabulü](../apps/web/docs/remaining-work.md#ekip-görsel-ve-native-kabulü) |
| XREQ-085 | Frontend · Ayarlar Ekip | Backend | [Merkez yöneticisi rolünü kaldırma önizlemesi ve iş devri](#xreq-085) · [WF02](workflows.md#wf02) | Kaldırma öncesi yetki kaybı ve açık işler görülür. Gereken devir açık onayla uygulanır. | Backend teslimi doğrulandı · Frontend kabulü kapalı | [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-api-karsiliklari) |
| XREQ-086 | Frontend · Durum ekranları | Backend | [Plan sınırı hata ayrıntısı](#xreq-086) · [WF13](workflows.md#wf13) | Reddedilen istek için ulaşılan sınır yayımlanmış hata sözleşmesinden tanınabilir. | Backend teslimi doğrulandı · Frontend kabulü kapalı | [Frontend kabulü](../apps/web/docs/remaining-work.md#ortak-durum-görünümleri-3) |
| XREQ-087 | Frontend · Herkese açık üst bant | Backend | [Organizasyon, merkez ve yayımlanan telefon](#xreq-087) · [WF09](workflows.md#wf09) | Anonim üst bant, izin verilen adı ve kapsamın açıkça yayımlanan işletme telefonunu güncel kaynaktan okur. | Backend kaynakta uygulandı · Frontend kabulü tamamlandı | [Frontend kapanışı](../apps/web/docs/remaining-work.md#yayinda-olmayan-sayfa-kabulu) |
| XREQ-088 | Frontend · Claude Code ajan araçları | Backend | [Ajan araçlarının CI kapsamı](#xreq-088) · [CI kaynak sınırı](ci-policy.md#ci-split--frontendbackend-kaynak-sınırı) | Kök `CLAUDE.md` ve `.claude/` altındaki izlenen dosyalar `agents` kapsamına sınıflanır; `.claude/settings.json` ve `.claude/hooks/**` trusted inceleme kapısından geçer; `.claude/settings.local.json` izlenirse sınıflandırma hata verir; `CLAUDE.md` yalnız içe aktarım satırı taşır. | Backend teslimi doğrulandı · frontend kabulü açık | [Backend değerlendirmesi](#xreq-088) |
| XREQ-089 | Frontend · Otomasyon sayfası hedef eşitliği | Backend | [Otomasyon sayfası toplu talebi](#xreq-089) · [WF16](workflows.md#wf16) | Hedefteki Şimdi çalıştır, Otomasyonu sil, haftalık ve segmente giriş tetikleyicileri, e-posta eylemi ve görev sorumlusu native yazma/okuma yoluyla desteklenir. | Kapalı · Backend #588 ve #600, frontend #599 main’de | [Frontend kabulü](../apps/web/docs/remaining-work.md#otomasyon-kabulu) |
| XREQ-090 | Frontend · Ders Programı geçmiş seans özeti | Backend | [WF03](workflows.md#wf03) · [Geçmiş seansın seri bilgisi](#xreq-090) | Yetkili seans okuması tekil seansı ve programa bağlı seansı ayırt etmeye, bağlı serinin doğru sıra/toplam ve takvim bilgisini göstermeye yeterli olmalı. | Frontend tüketimi adayda · görsel kabul açık | [Frontend kabulü](../apps/web/docs/remaining-work.md#ders-programi-cizim-uyumu) |
| XREQ-091 | Frontend · Paketler sayfası | Backend | [Paket tanımı ve geçmişi için native destek](#xreq-091) · [WF05](workflows.md#wf05) | Paket koşulları, taslaklar, gerçek yayımlanan ve satın alınan sürüm ile arşivsiz liste aynı yetki ve cursor sınırlarında okunur. | Kapalı · Backend [PR 611](https://github.com/SXQHex/FtkSaaS/pull/611) ve frontend [PR 612](https://github.com/SXQHex/FtkSaaS/pull/612) main'de, kullanıcı kabulü 14 Aralık 2026 | [Paketler kabulü](../apps/web/docs/remaining-work.md#paketler-kabulu) |
| XREQ-092 | Frontend · Finans | Backend | [Tahsilat düzeltmesi](#xreq-092) · [WF08](workflows.md#wf08) | Ortak sayfalama, iptal, yöntem aktarımı ve kalıcı iptal bilgisi | Backend main’de | [PR 621](https://github.com/SXQHex/FtkSaaS/pull/621) ve [PR 627](https://github.com/SXQHex/FtkSaaS/pull/627) · Frontend uygulaması [PR 628](https://github.com/SXQHex/FtkSaaS/pull/628) |
| XREQ-093 | Frontend · Hakediş | Backend | [Yönetici hakediş satırları ve ödeme](#xreq-093) · [WF14](workflows.md#wf14) | Kapanış bağlamı, sayım, güncel zincir, ödeme notu ve avans | Backend main’de | [PR 627](https://github.com/SXQHex/FtkSaaS/pull/627) · Frontend uygulaması [PR 628](https://github.com/SXQHex/FtkSaaS/pull/628) |
| XREQ-094 | Frontend · Raporlar | Backend | [Rapor kırılımları ve dosya kapsamı](#xreq-094) · [WF10](workflows.md#wf10) | Gerçek katılım, etkinlik cirosu, son ödeme ve dosya bilgileri | Backend kapalı · Frontend kabulü açık | [Okuma, CSV, yetki ve saklama sözleşmesi](workflows.md#wf10) |
| XREQ-095 | Frontend · Denetim | Backend | [Denetimde arama, nesne adı ve işlem alanları](#xreq-095) · [WF00](workflows.md#wf00) | Cihaz, maskeli IP ve yaklaşık konum, en yeniden eskiye sıralama, görünen adla arama, kayıt ayrıntısı ve hedefteki eksik alan ve eylemler | Kayıt ayrıntısı, denemeler, işlem alanları ve dosya hatası nedeni ve denemede tutar ile tarih alanları main'de | [Backend değerlendirmesi](#xreq-095-backend) · [PR 635](https://github.com/SXQHex/FtkSaaS/pull/635) · [PR 636](https://github.com/SXQHex/FtkSaaS/pull/636) · [PR 637](https://github.com/SXQHex/FtkSaaS/pull/637) · [PR 638](https://github.com/SXQHex/FtkSaaS/pull/638) · [PR 639](https://github.com/SXQHex/FtkSaaS/pull/639) · [PR 641](https://github.com/SXQHex/FtkSaaS/pull/641) |
| XREQ-096 | Frontend · Denetim | Backend | [İşlem dizininin süre sınırını aşması](#xreq-096) · [WF00](workflows.md#wf00) | Gerçek kayıt sayısında dizin okuması süre sınırının güvenle altında kalır, eş zamanlı okumalar hata vermez | Backend main'de · ayar satırı maliyeti düzeltmesi aday · gerçek ortam kabulü açık | [PR 644](https://github.com/SXQHex/FtkSaaS/pull/644) · Frontend uygulaması [PR 643](https://github.com/SXQHex/FtkSaaS/pull/643) |
| XREQ-097 | Backend · Hesap silme | Frontend | [Silme talebinden vazgeçme ekranı](#xreq-097) · [WF17](workflows.md#hesap-silme-kapanisi) | Silinmeyi bekleyen hesapla giriş yapan üye süreyi görür ve talebini iptal edebilir | Backend kaynağı hazır · frontend değerlendirmesi bekleniyor | [Kapsam ve kabul](#xreq-097) |
| XREQ-098 | Frontend · Denetim | Backend | [Denetim ve işlem satırlarının bütün bilgi ihtiyacı](#xreq-098) · [WF00](workflows.md#wf00) | Merkez yöneticisi, kim yapmış olursa olsun merkezin bütün işlemlerini iki sekmede kişi, konu ve değişiklikle görür ve arar | Backend birinci dilimi [PR 652](https://github.com/SXQHex/FtkSaaS/pull/652) ile teslim edildi · ikinci dilim [PR 655](https://github.com/SXQHex/FtkSaaS/pull/655) ile teslim edildi · üçüncü dilim [PR 656](https://github.com/SXQHex/FtkSaaS/pull/656) ile teslim edildi · adsız konu [PR 657](https://github.com/SXQHex/FtkSaaS/pull/657) ile teslim edildi · Tamamlanan sayısı ve kayıt türü düzeltmesi adayda · [frontend işi](#xreq-098-backend) hazır | Frontend tarafı [PR 649](https://github.com/SXQHex/FtkSaaS/pull/649) · [Backend değerlendirmesi](#xreq-098-backend) |
| XREQ-099 | Frontend · Denetim | Backend | [İşlemler listesini önizlemeli ve uzun süren işlerle sınırlama](#xreq-099) · [WF00](workflows.md#wf00) | İşlemler sekmesi yalnız önizlemeden geçen, onay bekleyen ve arka planda süren işleri, bitenleriyle birlikte listeler ve sayar | Backend [PR 660](https://github.com/SXQHex/FtkSaaS/pull/660) ile teslim edildi · frontend uygulaması [PR 659](https://github.com/SXQHex/FtkSaaS/pull/659) · kullanıcı 23 Aralık 2026'da gerçek ekranda kabul etti | [Kapsam ve kabul](#xreq-099) |
| XREQ-100 | Frontend · Denetim | Backend | [Denetim kaydı okumasını yalnız istenen sayfayla sınırlama](#xreq-100) · [WF00](workflows.md#wf00) | Denetim kaydının ilk sayfası, kayıt sayısı artsa da aynı sürede gelir ve süre sınırına takılmaz | Backend [PR 663](https://github.com/SXQHex/FtkSaaS/pull/663) ile teslim edildi · frontend tarafı hazır | [Kapsam ve kabul](#xreq-100) |
| XREQ-101 | Frontend · Belgeler | Backend | [Belgeler ekranının toplu okumaları](#xreq-101) · [WF11](workflows.md#wf11) · `document_directory_get_v1`, `document_publication_preview_v1`, `content_catalog_get_v1` | Kabul durumu ve İçerik kataloğu merkez genelinde sayfalı okunur; önizleme, kabul etmesi gereken üye sayısını verir | Backend [PR 708](https://github.com/SXQHex/FtkSaaS/pull/708) ile main'de ve geliştirme ortamında · Frontend kabulü açık | [Backend değerlendirmesi](#backend-xreq-101) |
| XREQ-102 | Frontend · Denetim | Backend | [Denetim kaydı ile İşlemler ayrımı](#xreq-102) · [WF00](workflows.md#wf00) · [WF10](workflows.md#wf10) | Her iş denetim kaydında tek satırla görünür; İşlemler yalnız yaşam döngüsü olan işleri gösterir | Backend [PR 667](https://github.com/SXQHex/FtkSaaS/pull/667) ile tamamlandı · frontend tüketimi hazır, kullanıcı kabulü bekleniyor | [Kapsam ve kabul](#xreq-102) · [Backend değerlendirmesi](#xreq-102-backend) |
| XREQ-103 | Frontend · Denetim | Backend | [Ayrım kuralının kalanı ve yönetici görünümü](#xreq-103) · [WF00](workflows.md#wf00) · [WF10](workflows.md#wf10) | İçe aktarma İşlemler'de, belge yayını denetimde tek satırdır; kalan anlık işlemler bitince yalnız denetimde görünür; yönetici merkezinin giriş ve güvenlik olaylarını görür ve başarısız işi yeniden başlatır | Backend [PR 669](https://github.com/SXQHex/FtkSaaS/pull/669) ile teslim edildi · frontend tüketimi hazır, kullanıcı kabulü bekleniyor | [Kapsam ve kabul](#xreq-103) |
| XREQ-104 | Frontend · Denetim | Backend | [Denetim ve İşlemler, tek ve son talep](#xreq-104) · [WF00](workflows.md#xreq-104) | İşlemler yalnız başlatıldıktan sonra süren işleri gösterir; bildirim, hesap ve organizasyon silme, veri dışa aktarma aynı kümededir; denetim satırı gerekçesini ve İşlemler karşılığını taşır | Backend main'de · frontend adayı PR 671'dedir, gerçek ortam kabulü açık | [Kapsam ve kabul](#xreq-104) · [Backend değerlendirmesi](#xreq-104-backend) |
| XREQ-105 | Backend · Hesap bağlantıları | Frontend | [Bağlantı ve son kullanım tarihini gösterme](#xreq-105) · [WF04](workflows.md#xreq-105) · `management_state_get_v1` | Hesap bağlantıları sekmesi bağlı üyenin bağlantı tarihini ve bu organizasyondaki son kullanım gününü gösterir | Backend [PR 685](https://github.com/SXQHex/FtkSaaS/pull/685) ile main'de · frontend adayı hazır, gerçek ortam kabulü açık | [Kapsam ve kabul](#xreq-105) |
| XREQ-106 | Backend · Ortak izin modeli | Frontend | [Menü ve düğmeleri kişinin kendi izinleriyle açma](#xreq-106) · [WF02](workflows.md#xreq-106) · `organizations_list_v1` | Yalnız personel rolü olan kişi yönetim panelini açar ve yalnız izinli bölümleri görür; yönetici görünümü değişmez | Backend [PR 687](https://github.com/SXQHex/FtkSaaS/pull/687) ile main'de · frontend adayı hazır, gerçek ortam kabulü açık | [Kapsam ve kabul](#xreq-106) |
| XREQ-107 | Backend · Varsayılan personel izinleri | Frontend | [Ekipte okuma izinleri, aday üstlenme ve tahsilatta borç](#xreq-107) · [WF02](workflows.md#wf02) · [WF16](workflows.md#wf16) | Ekip ekranı dört okuma iznini gösterir ve bağlı değişiklikleri yeniden okur; CRM'de yazılabilir adaylar ayrılır; tahsilat yapan personel borcu görür | Backend [PR 688](https://github.com/SXQHex/FtkSaaS/pull/688) ile main'de · frontend adayı hazır, gerçek ortam kabulü açık | [Kapsam ve kabul](#xreq-107) |
| XREQ-109 | Backend · Sahibin merkez yetkisi | Frontend | [Sahibi her merkezde yönetici olarak gösterme](#xreq-109) · [WF02](workflows.md#wf02) · `organizations_list_v1` | Sahip, kendisini merkez yöneticisi atamadan merkezin bütün ekranlarını kullanır; organizasyon yöneticisi görünümü değişmez | Backend tamamlandı (PR 691) · frontend adayı hazır, gerçek ortam kabulü açık | [Kapsam ve kabul](#xreq-109) |
| XREQ-110 | Backend · Plan satış durumu | Frontend | [Planları satışa açma ve kapatma](#xreq-110) · [WF17](workflows.md#wf17) · `platform_plan_sale_set_v1` · `platform_directory_get_v1(view:plan_sales)` | Platform yetkilisi her planın satış durumunu görür ve değiştirir; kapalı plan yeni kuruluşta ve plan geçişinde sunulmaz | Backend adayı hazır · frontend adayı hazır, gerçek ortam kabulü açık | [Kapsam ve kabul](#xreq-110) |
| XREQ-111 | Frontend · Stüdyo | Backend | [Stüdyo kaynakları, kapanış etkisi ve anlaşma tahmini](#xreq-111) · [WF02](workflows.md#wf02) · [WF03](workflows.md#wf03) · [WF14](workflows.md#wf14) | Yetkili kullanıcının hangi değerleri okuyup değiştirebileceği ve sonuçları nasıl doğrulayacağı belirlenir | Backend [PR 708](https://github.com/SXQHex/FtkSaaS/pull/708) ile main'de ve geliştirme ortamında · Frontend kabulü açık | [Backend değerlendirmesi](#backend-xreq-111) |
| XREQ-112 | Frontend · Stüdyo | Backend | [Eğitmen davetinde ders atama](#xreq-112) · [WF04](workflows.md#wf04) · [WF03](workflows.md#wf03) | Yetkili yönetici dersleri davetle kaydeder. Eğitmen daveti kabul ettiğinde dersler otomatik atanır | Backend [PR 708](https://github.com/SXQHex/FtkSaaS/pull/708) ile main'de ve geliştirme ortamında · Frontend kabulü açık | [Backend değerlendirmesi](#backend-xreq-112) |
| XREQ-113 | Frontend · Hesap saat dilimi | Backend | [Yerel saat ve yinelenen program sözleşmesi](#xreq-113) · [WF02](workflows.md#wf02) · [WF03](workflows.md#wf03) | Hesabım saat diliminden girilen yerel saat için IANA değeri ve yaz/kış saati dönüşümü açıkça taşınmalı. | Backend [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) ile main'de ve geliştirme ortamında · Frontend kabulü açık | [Backend değerlendirmesi](#backend-xreq-113) |
| XREQ-114 | Backend · Sayfa açılışı | Frontend | [Açılış okumalarını tek istekte toplama](#xreq-114) · [WF00](workflows.md#wf00) · `page_reads_get_v1` | Ekran açılışında aynı anda başlayan izinli okumalar tek istekte gider; veri, yetki ve hata davranışı değişmez | Açık | [Ekran listesi ve kabul](#xreq-114) · [Frontend değerlendirmesi](#frontend-xreq-114) |
| XREQ-115 | Frontend · Stüdyo | Backend | [Stüdyo açılışını daha az okumayla tamamlama](#xreq-115) · [WF02](workflows.md#wf02) · [WF03](workflows.md#wf03) | Eğitmen sayısı arttıkça açılıştaki kişi okuması artmaz; veri ve yetki sınırı değişmez | Backend [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) ile main'de · frontend adayı hazır, gerçek ortam kabulü açık | [İhtiyaç ve kabul](#xreq-115) |
| XREQ-116 | Frontend · Merkez listesi taşıması | Backend | [`security.md` içindeki eski Data API anlatımını düzeltme](#xreq-116) · [İstemci protokolü](client-integration.md#gerçek-sözleşme) | Üretilen belge web istemcisinin merkez listesini Edge üzerinden okuduğunu söyler | Backend [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) ile main'de | [İhtiyaç ve kabul](#xreq-116) |
| XREQ-117 | Backend · Etkinlik görevinde izin | Frontend | [İzin önizlemesinde etkinlikleri gösterme](#xreq-117) · [WF02](workflows.md#wf02) · `management_state_get_v1` | Yönetici izni kaydetmeden önce etkilenen etkinlikleri görür | İzin ve kapanış önizlemesinin frontend adayı hazır · etkinlik kaydındaki çakışma metni açık | [İhtiyaç ve kabul](#xreq-117) |
| XREQ-118 | Frontend · Ders Programı | Backend | [Takvim satırında seri bilgisi](#xreq-118) · [WF03](workflows.md#wf03) · `calendar_get_v1` | Haftalık seriye bağlı seans takvimde seri simgesiyle görünür; seans başına ek okuma yapılmaz | Backend [PR 746](https://github.com/SXQHex/FtkSaaS/pull/746) ile main'de · frontend adayı hazır, gerçek ortam kabulü açık | [İhtiyaç ve kabul](#xreq-118) · [Backend değerlendirmesi](#backend-xreq-118) |
| XREQ-119 | Frontend · Ders Programı | Backend | [Bir seriyi seçilen seanstan itibaren iptal etme](#xreq-119) · [WF03](workflows.md#wf03) · `session_cancel_preview_v1` | Yönetici seçilen seansı ve serinin sonraki seanslarını tek önizleme ve tek onayla iptal eder | Backend [PR 746](https://github.com/SXQHex/FtkSaaS/pull/746) ile main'de · frontend kabulü açık | [İhtiyaç ve kabul](#xreq-119) · [Backend değerlendirmesi](#backend-xreq-119) |
| XREQ-120 | Frontend · Ders Programı | Backend | [Sabit gruba her hafta için üye ekleme](#xreq-120) · [WF03](workflows.md#wf03) · [WF06](workflows.md#wf06) · `reservation_create_v1` | Yönetici üyeyi bir kez ekler ve üyeye haftalık serinin sonraki seanslarında da yer ayrılır | Backend main'de · frontend adayı hazır, gerçek ortam kabulü açık | [İhtiyaç ve kabul](#xreq-120) · [Backend değerlendirmesi](#backend-xreq-120) |
| XREQ-121 | Frontend · Stüdyo | Backend | [Tek teklife ait anlaşmayı listede ayırt etme](#xreq-121) · [WF14](workflows.md#wf14) · `instructor_agreements_list_v1` | Yönetici, yeni sürümü yayımlanabilen anlaşmayı yalnız bir teklifin seansları için oluşan ücret kaydından ayırt eder | Backend adayı hazır · frontend [PR 769](https://github.com/SXQHex/FtkSaaS/pull/769) ile main'de | [İhtiyaç ve kabul](#xreq-121) · [Backend değerlendirmesi](#backend-xreq-121) |
| XREQ-122 | Backend · Hesap tercihleri | Frontend | [Yalnız etkin arayüz dillerini seçebilme](#xreq-122) · [Ayarlar](settings.md) · `settings_get_v1`, `settings_update_v1` | Hesabım’da yalnız Otomatik ve Türkçe seçilebilir. Etkin olmayan diller kaydedilemez, mevcut tercihler kendiliğinden değişmez. | Açık | [Kapsam ve kabul](#xreq-122) |
| XREQ-123 | Frontend · Belgeler | Backend | [Belge yöneticisinin yayındaki dosyayı açması](#xreq-123) · [WF11](workflows.md#wf11) · `document_directory_get_v1`, `document_requirements_get_v1` | Belgeyi yöneten kişi güncel ve eski sürümün dosyasını, bir üyenin işlemine bağlı olmadan okur | Backend [PR 783](https://github.com/SXQHex/FtkSaaS/pull/783) ile main'de ve geliştirme ortamında · frontend adayı hazır, gerçek ortam kabulü açık | [İhtiyaç ve kabul](#xreq-123) |
| XREQ-124 | Frontend · Ortak belgeler | Backend | [Ortak belgenin merkezde okunması ve tek sürüm kuralı](#xreq-124) · [WF11](workflows.md#wf11) · `document_directory_get_v1`, `document_version_publish_v1` | Merkez yöneticisi ortak belgeleri okur, onların yerine geçen merkez belgesi yayınlayamaz | Backend [PR 783](https://github.com/SXQHex/FtkSaaS/pull/783) ile main'de ve geliştirme ortamında · frontend adayı hazır, gerçek ortam kabulü açık | [İhtiyaç ve kabul](#xreq-124) |
| XREQ-125 | Frontend · Üyeler | Backend | [Davet kabulünde üyeliği başlatma](#xreq-125) · [WF04](workflows.md#wf04) · `account_access_send_v1` | Yönetici isterse davet kabul edilince üyelik kendiliğinden başlar | Geri çekildi · üyelik kabulü beklemeden davetle başlar | [İhtiyaç ve kabul](#xreq-125) |

Alanların kendi planlarındaki bağımlılık gözlemleri otomatik olarak talep, onay veya işe başlama yetkisi sayılmaz; somut talep bu tabloya kaydedildiğinde `XREQ-001` biçiminde sabit bir kimlik alır.

## XREQ-001 kayıtta mevcut hesap bildirimi

**İstenen davranış:** Kayıtta kullanılan e-posta, ana hesap e-postası veya bağlı Google kimliği üzerinden zaten mevcutsa frontend'e açık, makinece ayırt edilebilir bir “hesap mevcut” sonucu dönülsün. Yeni hesap oluşturulmasın, doğrulama e-postası gönderilmesin. Backend teknik değerlendirmesi sonuç/hata sözleşmesini ve native Auth ile uygulanacak yolu belirler; bu talep yeni bir endpoint veya hata kodu tanımlamaz.

Frontend'in göstereceği mesaj:

> Bu e-posta adresiyle ilişkili bir hesap zaten var. Giriş yapın, Google ile devam edin veya parolanızı yenileyin.

**Kullanıcının açık ürün kararı:** Adresin kayıtlı olduğunu açıklamak bilinçli tercihtir. Hangi hesaba bağlı olduğu, ana e-posta ve rol bilgileri anonim kullanıcıya açıklanmaz. Genel yönlendirme metni o hesabın hangi giriş yöntemini kullandığını ifşa etmez. Mevcut hesabın varlığı, oturum veya e-posta sahipliği doğrulaması sayılmaz.

| Kabul senaryosu | Beklenen sonuç |
|---|---|
| Mevcut ana hesap e-postasıyla kayıt | “Hesap mevcut” sonucu; yeni hesap ve doğrulama e-postası yok. |
| Ana e-postadan farklı adres taşıyan bağlı Google kimliğiyle kayıt | Google kimliğinin e-postası da mevcut kabul edilir; aynı genel sonuç döner. Ana hesap adresi, hesap bağlantısı ve rol bilgileri açıklanmaz; yeni hesap ve doğrulama e-postası yok. |
| Daha önce oluşturulmuş, doğrulanmamış kayıtla tekrar kayıt | “Hesap mevcut” sonucu; ikinci hesap veya kayıt denemesi nedeniyle yeni doğrulama e-postası yok. Bu talep ayrı doğrulama yeniden gönderme akışını değiştirmez. |
| Tamamen yeni adresle kayıt | Mevcut native kayıt ve e-posta doğrulama akışı çalışır; yanlış “hesap mevcut” sonucu üretilmez. |

**Teslim kabulü:** Dört senaryoda yanıt, Auth hesap/kimlik durumu ve e-posta gönderim etkisi birlikte doğrulanır; yalnız HTTP 200, UI metni veya mock testi yeterli değildir. Uygulama tesliminde backend ilgili ortak sözleşmeyi ve kendi iş/devrini; frontend kendi tüketicisini ve kabulünü yetkili kapsamlarında günceller. Bu kayıt teknik kabul veya tamamlanmış uygulama kanıtı değildir.

## XREQ-002 parola değişimi güvenlik e-postası

**İstenen davranış:** Hesap içindeki form mevcut parola, yeni parola ve yeni parola tekrarından oluşur. Native Auth mevcut parolayı doğrulayıp değişimi yapar; mevcut oturum 24 saatten eskiyse native reauthentication kodu da zorunludur. Kullanıcıdan yeni bir e-posta adresi seçmesi istenmez. Kayıtlı adrese otomatik güvenlik bildirimi gelir. Kullanıcının istediği confirm/undo için backend değişim sonrası bilgilendirme/onay ile “Bu işlemi ben yapmadım” kurtarma eyleminin kesin davranışını ve güvenlik sınırını değerlendirir. Bu talep eski parolanın saklanmasını veya geri yüklenmesini tarif etmez.

**Teslim kabulü:** Eksik/yanlış mevcut parola; 24 saatten yeni/eski oturum, token yenilemesi, eksik/yanlış/süresi dolmuş/tüketilmiş nonce; eşleşmeyen yeni parolalar, başarılı değişim ve kayıtlı adrese dış teslim; ardından e-postadaki kurtarma eylemi, süresi dolmuş/tekrar kullanılmış bağlantı ve gerekli oturum iptali gerçek sağlayıcıda doğrulanır. Frontend form testi veya native bildirim ayarının açık olması bu e-posta eyleminin kabulünü kapatmaz. Yeni endpoint, token veya hata kodu frontend tarafından icat edilmez.

**Onaylanan ürün davranışı:** Mevcut parola kontrolü ve 24 saatten eski mevcut oturum için native nonce doğrulaması birlikte açılır. Kullanıcının son talimatıyla backend yalnız sağlayıcı ayarlarını ve native yanıt sözleşmesini sunar; frontend native hata koduna göre hareket eder, bu görev frontend kodu değiştirmez. Güvenlik bildirimindeki bağlantı yalnız kurtarma ekranını açar. Kullanıcı kurtarma istediğinde kayıtlı adrese yeni Supabase kurtarma e-postası gider; bir saatlik süre bu yeni kanıt üretilince başlar. Bildirimi altı saat sonra görmek kurtarma girişini engellemez. Yeni e-postadaki geçerli bağlantı doğrudan parola belirleme ekranına götürür; yeni parola kaydedilince diğer oturumlar kapanır, current recovery session korunur. Kullanıcı bu akışı açıkça onayladı; bu onay CI/hosted teslim veya merge kabulü değildir.

**Backend değerlendirmesi:** [Native parola tüketicisi](settings.md#parola-değişimi-ve-güvenlik-bildirimi) eylem/istisna/süre ve iptal sınırını tanımlar. Bildirimdeki bağlantı işlem yapmayan, süresiz bir kurtarma ekranı girişidir; süre/tek kullanımlılık sonraki native recovery kanıtına aittir. Native posta hatası başarılı parola değişimini geri almaz. Frontend tekrar alanı ve gerçek ekran/PKCE kabulü frontend sahibinde; hosted config readback ve dış teslim ayrı backend kabulüdür.

## XREQ-003 gerçek davet teslimi ve iş takibi

**İstenen davranış:** Yetkili kullanıcının oluşturduğu hesap erişimi daveti, kullanıcının belirlediği gerçek test adresine teslim edilsin. Gönderen, dönen job referansıyla güncel iş durumunu okuyabilsin. Davetin oluşturulması, posta teslimi ve hesap bağı kurulması ayrı sonuçlar olarak kalsın; native Auth SMTP kurulumu uygulama davet göndericisinin yerine geçmesin.

**Frontend gözlemi:** Hosted main `fd410ba8224983b47fe62db67639750063ec6d0a` üzerinde kişi kaydı ve iletişim düzeltmesi UI'dan yapıldı. İlk davet UI'dan oluşturuldu; kullanıcının alıcı düzeltmesinden sonra ekran bekleyen iş için yeni gönderim sunmadığından aynı yetkili native hesabın Edge `account_access_send_v1` çağrısı kullanıldı. Yeni komut HTTP200/`ok:true` ve `pending` job döndürdü, önceki davet `revoked` oldu. Yeni iş için `job_status_get_v1` HTTP200/`ok:false`/`NOT_FOUND` döndü. Salt okunur DB kontrolünde outbox işi mevcut, `attempts=0`, ilgili `private.p06_jobs` kaydı yoktu. Resend'de yeni davet gönderimi bulunmadı. [Mevcut işletim rehberi](../apps/backend/docs/remote-backend-setup.md#kimlik-bilgileri-ve-sağlayıcı-ayarları) dev davet aracını yalnız loopback Mailpit ile sınırlar; bu araç hosted'da çalıştırılmadı. Bu gözlem sağlayıcı tarafından reddedilmiş bir e-posta olduğunu göstermez.

**Kabul ölçütleri:**

- Yetkili gönderimden sonra dış sağlayıcı referansı ve gerçek alıcı kutusunda davet postası doğrulanır; token/kişisel veri kaynak veya rapora yazılmaz.
- Dönen iş aynı yetkili hesap ve doğru merkez/organizasyon kapsamında okunur. Başka hesap/tenant veya yetkisi kaldırılmış göndericiye iş/alıcının verisi açılmaz; takip düzeltmesi genel job erişimi açarak yapılmaz.
- İptal edilmiş veya yerini yeni davet almış eski iş gönderilmez; başarısızlık/yeniden deneme ve mükerrer gönderim davranışı gerçek teslim hattında doğrulanır.
- Doğru doğrulanmış hesap kabul eder; yanlış hesap, expired/revoked token ve mevcut bağlantı çakışması reddedilir. Bağlantı yalnız kabulde oluşur, otomatik rol/satış yaratılmaz.

**Kapanış sınırı:** Kullanıcının açık kapanış talimatı ve gerçek alıcı kutusu kanıtı backend kurulum, dış teslim ve iş takibi talebini kapatır. Frontend kendi ekran/akış kabulünü [S01 kaydında](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#11-web-s01-güncel-kabul-durumu) tamamlar; bu kayıt gerçek frontend davet kabulü yapıldığını göstermez. Frontend doğrudan tablo yazımı, token çözme veya elle Resend postasıyla teslim hattını atlamaz.


## XREQ-004 giriş boyunca davet fragmentini koruma

**Gözlem:** Kullanıcının 1 Kasım gerçek posta ve giriş ekranı görüntüleri, teslim edilen `/invite#token=…` bağlantısının oturum yokken `/login?next=/invite#token=…` adresine yönlendiğini gösterir. Oturumsuz giriş kapısı beklenendir; token'ın giriş sonrasına aktarılması ayrıca gerekir. Gerçek token, ekran görüntüsü veya kişisel adres bu kayda kopyalanmaz.

**İlk hata kaynağının incelemesi:** [InvitePage](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/src/app/invite/page.tsx) login/MFA için yalnız `/invite` dönüş hedefini kullanır. [LoginPage](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/src/app/%28auth%29/login/page.tsx) yalnız `searchParams.next` değerini iletir. [AuthFields](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/src/components/auth/auth-fields.tsx) parola girişinde `router.replace(destination)`, Google girişinde `rememberAuthReturn(destination)` kullanır; login URL fragment'ini bu hedefe taşımaz. [InvitationAccept](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/src/components/account/invitation-accept.tsx) token'ı yalnız kendi sayfasının fragment'inden alır. Bu kaynak incelemesi gerçek giriş/kabul testinin yerine geçmez.

**İstenen sonuç ve kabul:** Parola, Google/PKCE ve gerekiyorsa MFA geçişi tamamlandığında aynı tarayıcıdaki davet token'ı güvenli biçimde davet ekranına ulaşsın. Token query parametresine, sunucu loguna veya başka hesabın akışına taşınmasın; native Auth ve backend'in doğrulanmış e-posta/tenant/yetki/expiry/revoke denetimleri korunsun. Kayıp, geçersiz ve kullanılmış davet anlaşılır sonuç versin. Frontend kendi uygulama ve gerçek ekran kabulünü yapar; yeni backend endpoint veya geçici uyumluluk yolu istenmez.

**Backend talep eden kabulü — 3 Kasım 2026:** Güncel kaynakta sekme içi fragment aktarımı, parola/Google/MFA dönüşü, davet ekranında tüketim ve hesap değişiminde temizleme incelendi; frontendin PR120 kaynak teslimi ve kaydettiği gerçek dönüş kabulleriyle XREQ-004’ün özgün dönüş sürekliliği gereksinimi kabul edildi. Bu, yeni bir tarayıcı/posta testi yapıldığı iddiası değildir. Yanlış hesap, gerçek expiry/revoke ve link çakışması genişletilmiş kabulü kendi frontend kaydında açık kalır; genel S07 bu taleple kapatılmaz. Yeni backend endpoint veya özel Auth yolu gerekmiyor.

## Alan sahipliği ve onay

- Talep eden kendi satırındaki ihtiyacı, etkilenen WF/API kaynağını, gerekçeyi ve ölçülebilir kabul koşulunu yazar. Kapsam değişirse karşılayanın önceki onayı yeni kapsam için geçerli gösterilmez.
- Karşılayan kendi değerlendirmesini, teknik kabul/ret/erteleme gerekçesini, teslim durumunu ve kaynak kanıtını yazar. Talep eden karşı taraf adına onay veya teslim sonucu giremez; karşılayan da talep eden adına son kabulü veremez.
- `Onay ve teslim kanıtı` hücresi karar sahibini ve gerekçeyi açıkça belirtir: karşılayan teknik değerlendirmesi, gerekiyorsa kullanıcının ürün/kapsam kararı, teslim SHA/PR/test kanıtı ve talep edenin doğrulaması ayrı kaydedilir. Verilmeyen onay `bekliyor` olarak kalır.
- Talep açmak yetki vermez. Ürün/iş/makine kuralı değişikliği kullanıcı kararına ve ilgili SSoT sözleşmesinin güncellenmesine bağlıdır. Mevcut görev yetkisini aşan uygulama, dış gönderim, dağıtım veya merge kendiliğinden başlamaz. Zaten verilmiş aynı kapsam yetkisi tekrar istenmez.
- Her alan kendi planında yalnız talep kimliğine bağlantı, kendi yapacağı iş ve kendi engelini tutar. Talep metni, karşı tarafın onayı ve ortak durum ikinci bir tabloda kopyalanmaz. Bir alan diğerinin todo veya sohbet devrini düzenlemez.

## Durum geçişleri

`Taslak` → `Değerlendirmede` → `Kabul edildi`, `Ertelendi` veya `Reddedildi`. Yetkili uygulama başladıysa `Uygulanıyor`; kaynak ve teslim kanıtı hazırsa `Teslim edildi`; talep eden kendi kabul ölçütünü gerçek kanıtla doğruladıysa `Kapandı`. Kabul ölçütü sağlanmayan teslim gerekçeyle `Değerlendirmede` durumuna döner. Talep eden vazgeçerse `İptal` kullanılır; karşı taraf adına ret yazılmaz.

Onaylanmış talep bitmiş iş değildir; başarılı CI da gerçek tüketici kabulünün yerine geçmez. Koşu/kanıt yalnız ait olduğu tam kaynak için geçerlidir. Güncel satır güncellenir, zıt tarihli ikinci karar satırı eklenmez; geçmiş Git'te kalır. Kapalı talep güncel ürün kuralının kaynağı değildir; bağlı sözleşme esas alınır.

<a id="xreq-009-starter-rol-listesi"></a>
## XREQ-009 Starter tek eğitmeni keşfetme, kaldırma ve değiştirme

**İhtiyaç:** Yetkili merkez yöneticisi Starter merkezindeki mevcut tek aktif eğitmeni keşfedebilmeli, eğitmenin uygunluğunu yönetebilmeli, atamasını gerekçeyle kaldırabilmeli ve başka bir kişiyi eğitmen atayabilmeli. Genel rol/personel yönetimi veya özellikle `roles_list_v1` açılması istenmiyor. Backend mevcut desteklenen bir okumayı daraltabilir veya uygun typed keşif yolu sunabilir; teknik yol backend değerlendirmesine aittir. Frontend'in ihtiyacı güncel eğitmen kişi kimliği, merkez kapsamı, atama kimliği, durumu ve kaldırma komutunun kullandığı gerçek atama sürümüdür; kişi/merkez sürümü bunun yerine geçmez.

**Frontend gözlemi:** PR134 main `61137c86c9ae015e2fc8f9dfef250a372bc1211d` development tesliminden sonra gerçek Starter native oturumuyla merkez oluşturma, self CM ve `role_assign_v1(role=instructor)` başarılıdır. Farklı ikinci kişinin eğitmen ataması `PLAN_LIMIT_REACHED` verir. Merkez yöneticiliği eğitmenliğe otomatik dönüşmez; aynı kişiye iki rol ayrı atanabilir. Salt okunur incelemede `roles_list_v1` F04+F05 zorunluluğu nedeniyle `PLAN_FEATURE_UNAVAILABLE` verir. `person_get_v1` / `people_list_v1` ilişkileri `center_relationships` kaynağından okur; gerçek testte yalnız rol ataması bulunan eğitmenin ilişkileri boş, instructor filtreli liste sıfırdır. `management_state_get_v1(operation=role_assign_v1)` selector'ı şemada bulunsa da çalışan runtime desteği yoktur; gerçek okumada `POLICY_NOT_CONFIGURED` döndü. Dolayısıyla sorun ilk atamanın yapılamaması değil, mevcut atamanın güncel kimlik/durum/sürümüyle keşfedilememesidir. Gerçek hesap/token/iletişim bilgileri rapora alınmadı.

**İstenen sonuç ve kabul:**

- Yeni oturum/sayfa yenilemesinde, önceden kaydedilmiş işlem anahtarı veya istemci belleği olmadan mevcut tek eğitmen ve kaldırma için gereken atama kimliği/sürümü okunur. Boş, aktif ve kaldırılmış atama durumları ayırt edilir; eğitmen uygunluğu gerçek kişi kimliğiyle yönetilir.
- Yetkili CM, güncel atamayı gerekçeyle kaldırabilir. Mevcut `role_revoke_v1` veya backend'in desteklediği sözleşmeli yol kullanılır; kaldırma sonrası atama durumu, eğitmen keşfi ve plan kullanımı yeniden okunur. Eski sürümle veya yetki kaybından sonra kaldırma reddedilir; hesap bağı kaldırma, Auth hesabı silme veya kişiyi silme bu işlemin yerine geçmez.
- Kaldırma/değiştirme için backend'in desteklediği akışla başka kişi tek aktif eğitmen olarak atanabilir. Gerekli doğrulanmış hesap bağı ve canlı CM yetkisi korunur. Hiçbir adımda iki farklı aktif eğitmene izin verilmez; yarışan atamalar aynı Starter slotunu aşamaz. Akış kısmen tamamlanırsa güncel durum açık okunur, değişim bitmiş gibi gösterilmez.
- Mevcut program, gelecek seans ve kesin rezervasyon etkileri backend'in mevcut koruma/etki kurallarına göre ele alınır. Engel veya gereken ayrı işlem açık döner; bu talep otomatik rezervasyon iptali, sessiz seans değişikliği veya koruma bypass'ı istemez.
- Kayıp yanıtta aynı komut payload/key ile status/replay güvenli kalır; kaldırma veya atama mükerrer uygulanmaz. Başarı ve ret sonrası ilgili güncel kayıtlar yeniden okunur.
- Gerçek Starter native Auth→Edge→DB kabulü ilk atama, yeni oturumdan keşif, gerekçeli kaldırma, başka eğitmenle değiştirme, stale sürüm, yetki kaybı, yabancı merkez/tenant ve ikinci aktif eğitmen/race reddini kapsar. F05 bağımsız personel/çoklu eğitmen yetkileri açılmaz; frontend doğrudan tablo, sentetik liste veya Business planıyla kabul ikamesi kullanmaz.

**Sahiplik:** Bu kayıt frontend ihtiyacı ve kullanıcının kaldırma/değiştirme kapsam kararıdır. Backend kodu, ortak API sözleşmesi ve kalite politikası bu güncellemede değiştirilmedi; backend adına teknik onay/teslim yazılmadı.


**Backend tüketici devri — güncel kullanıcı kararı:** Eğitmen kaldırmada [teknik sözleşmedeki seans koruma kuralı](contracts/02-FtkSaaS-teknik-sozlesme.md#eğitmen-rolünü-kaldırma-ve-seansın-korunması) uygulanır. Teslim edilen backend `role_revoke_preview_v1` ile tam etki listesini, `role_revoke_v1.impact_approval` ile açık onayı, `management_state_get_v1(operation=session_assignment_set_v1)` tarih aralıksız iş listesi ve manager-only `management_attention` ile ilgilenilecek seansları, mevcut `session_assignment_set_v1` ile manuel onarımı sunar. Frontend sahibinin etki listesini onaydan önce göstermesi ve onaydan sonra eğitmen atanmalı kayıtları yönetici işlerinin başında sunması gerekir. Eğitmen eksikliği normal seans yaşam döngüsüne ek kısıtlama getirmez; mevcut yetki/plan/hak/kapasite/zaman kuralları korunur ve eğitmeni sağlamak atamayı kaldıran yöneticinin sorumluluğundadır. Bu backend devridir; frontend ekran kabulünün ayrı kanıtı [frontend kabul kaydındadır](#xreq-009-frontend-kabul). API sırası [WF02–WF03](workflows.md#wf02), typed alanlar makine sözleşmesindedir.
<a id="xreq-009-frontend-kabul"></a>

**Frontend consumer kabulü — 2 Kasım 2026:** Starter dar atama keşfi ve checklist, tam etki listesini gösterme→gerekçeli impact_approval ile kaldırma, tarih kesmeyen yönetici işleri ve session_get güncel sürümü/uyarısıyla manuel atama `feat/web-starter-instructor` dalında bağlıdır. Gerçek native Starter oturumuyla Vercel preview'da kaldırma→planlı seansın eğitmen ihtiyacı→başka doğrulanmış kişi atama→manuel seans onarımı→ikinci aktif kişi reddi→özgün eğitmene dönüş kabulü geçti; altı kurulum ön kontrolü başarılıdır. Kayıp gerçek yanıtın aynı komut sonucu üzerinden UI kurtarılması ve çalışan native arayüzün yüzde200/Axe kabulü de doğrulandı; ortam ve kanıtın tek ayrıntı sahibi [frontend todo](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s02) kaydıdır. Bu frontend/API consumer kabulüdür; PR141 main'e alındı ve aday/main/development ile hosted teslim kontrolleri başarılıdır. Yayın kanıtları ve kalan bölüm kapanışının tek sahibi [frontend todo](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s02) kaydıdır. Aktif eski instructor ilişkisi rol kaldırma sonrası slot tutabilir; böyle bir ilişkiyi doğrudan SQL ile kapatma yolu eklenmedi. Mevcut Starter1 fixture eğitmeninin person_get ilişkileri boştur; bu kabul eski ilişki durumunu çözülmüş göstermez.


## XREQ-010 S02 assertion değişiklikleri

**Talep:** Ortak kalite guard iki eski assertion değişimini işaretliyor. Frontend kapsamı dışındaki `apps/backend/scripts/ci/floor-exceptions.json` değiştirilmedi. Backend/kalite sahibi gerekçeleri inceleyip istisna gerekip gerekmediğine ve uygulanacak çözüme karar versin; bu talep backend adına onay veya otomatik istisna uygulaması değildir.

| Dosya | Kural / kesin parmak izi | Değişiklik ve gerekçe |
|---|---|---|
| `apps/web/tests/studio-setup.test.tsx` | `assertion-changed` / `be8a56f13727b1a28c24d63e5c630ea30bfc0d7c1b401ad279b962aba4c98f25` | PR134 gerçek ilişki okuması sağladığı için eski sabit ilişki okunamıyor mesajı beklentisi gerçek “Merkeze bağlı aktif disiplin” etiketiyle değişti. `exists=false` fixture'ı, kurulum tamamlanmadı assertion'ı ve gerçek selector çağrısı kontrolü korunuyor; desteklenmeyen API varsayımı kaldırılıyor. |
| `apps/web/tests/studio-setup.test.tsx` | `assertion-changed` / `db1f1d35216032910c519950c78ddee23fd37881f99c30f31c0ca8542c731d8a` | Disiplin bağlantısı altıncı gerçek kontrol oldu; katı `toHaveLength(5)` beklentisi `toHaveLength(6)` yapıldı. Boş kurulumda altı gereksinimin tamamının eksik olması zorunlu; bir kontrol kaldırılmadı. |

**İnceleme/kanıt:** Bağımsız son kaynak incelemesi iki değişikliği de gerekçeli, zayıflatma içermeyen davranış güncellemesi olarak değerlendirdi. Hedefli 38 test ve tüm 346 web + 1 UI testi geçti; lint/typecheck/build başarılı. Kapasite `>0` koşulu `>=0` yapıldığında regresyon testi kırıldı; kaynak birebir geri alındı ve hedefli testler geçti. Kalite guard ise bu iki bulguyla başarısızdır; başarılı diye gösterilmiyor.

**Dar sınır:** İstisna seçilirse yalnız yukarıdaki iki dosya/kural/parmak izi için gerekçe, sorumlu ve süreyle uygulanması önerilir (önerilen bitiş 30 Kasım 2026). Genel dosya/kategori muafiyeti, test atlama, assertion azaltma veya checker değişikliği istenmez. Backend başka çözüm seçebilir; karar ve uygulama backend alanında kalır.

**Backend değerlendirmesi:** XREQ-009 teknik kabulü ve sonraki runtime kapsamı, XREQ-010 kaynak incelemesi ve dar istisna kararı yukarıdaki güncel satırlardadır. PR136 frontend talep/kanıt anlatımı korunur; bu kayıt frontend CI veya hosted ekran kabulü vermez.

<a id="xreq-011"></a>

## XREQ-011 Starter eski aktif eğitmen ilişkisini normal akışla sonlandırma

**Durum / sahiplik:** Frontend talebi; PR143 sonrası işlevsel frontend kabulü tamamlandı. Eski ilişki bulunan Business kaydı ve ayrı Starter slot/değiştirme kabulünün ortam/sınır ayrıntıları [WEB-S02](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s02) sahibindedir. Backend adına teknik onay verilmez. Kullanıcının eski ilişki satırları ve gereksiz legacy kodunu kaldırma yönündeki yeni talebi XREQ-012 altında ayrıca izlenir.

**Sorun ve kaynak kanıtı:** Main `eb0f1df91deeb031d890f8b0b2978d6f8a617317` incelemesinde `starter-plan-gates.sql` içindeki `starter_claim_instructor`, rol guard'ı ve kullanım okuması aktif eğitmen rollerinin yanında aktif `center_relationships(kind=instructor)` kayıtlarını da sayıyor. `role_revoke_v1` ve `instructor_revoke_effect` rol/gelecek seans görevlerini kaldırıyor; merkez ilişkisini sonlandırmıyor. Dar management keşfi rol tablosunu okuduğu için yalnız eski ilişkiden kaynaklanan doluluk görünmeyebilir. [Backend kabul testi](../apps/backend/tests/starter-instructor-acceptance.mjs) içindeki “active relationship keeps the slot occupied after role revoke” senaryosu, ilişki aktifken rolü API'den kaldırdıktan sonra başka eğitmen atamasının `PLAN_LIMIT_REACHED` vermesini bekliyor; devam etmek için ilişkiyi SQL ile pasifleştiriyor. Bu test `room-role-registry.test.mjs` tarafından içe alınıyor. PR137 migration'ı ile ilgili SQL kaynak dosyası birebir aynı. Bu incelemede canlı veritabanında yeni yazma/test yapılmadı.

**İstenen sonuç:** Yetkili CM, eski aktif merkez eğitmen ilişkisi bulunan kişiyi de desteklenen, gerekçeli ve sürüm kontrollü normal API akışıyla eğitmenlikten çıkarıp başka doğrulanmış kişiyi tek aktif eğitmen olarak atayabilsin. Slotu tutan kaydın güncel kimlik/durum/sürümü gerektiğinde typed okumayla keşfedilebilsin. Kullanıcının son kararıyla mevcut rol tek aktiflik kaynağıdır; ayrı ilişşik kesme API'si eklenmez. Frontend mevcut keşif/önizleme/kaldırma consumer'ını kullanır.

**Kabul ölçütleri:**

- Aktif eski ilişki + aktif rol ve yalnız aktif eski ilişki durumları kapsanır. Yetkili kullanıcı SQL, seed, service-only RPC, hesap/kişi silme veya plan yükseltme kullanmadan kaldırma/değiştirmeyi bitirir.
- Sonlandırma sonrası ilgili rol/ilişki, dar keşif ve plan kullanımı yeniden okunur; slot gerçekten boşalır. Başka doğrulanmış kişi atanır, kullanım tek eğitmen olur. Öğrencilik, hesap bağı ve ilgisiz merkez/roller korunur.
- Mevcut XREQ-009 etki önizlemesi/açık onay, gelecek seans görevlerini kaldırma ve manuel onarım kuralları korunur. Geçmiş/başlamış seanslar, kesin rezervasyonlar, haklar ve finans kayıtları korunur; otomatik iptal/yeniden atama veya normal yaşam döngüsüne ek kısıtlama getirilmez.
- İki farklı aktif eğitmene hiçbir anda izin verilmez; eşzamanlı slot alma ve kaldırma/değiştirme yarışları atomik kalır. Eski sürüm, yetki kaybı, yabancı tenant/merkez ve stale etki onayı güvenli reddedilir.
- Kayıp yanıt aynı approved payload/operation key ile status/replay üzerinden kurtarılır; ikinci etki oluşmaz. Başarı ve ret sonrası güncel gerçek durum okunur.
- Backend native Auth→Edge→DB regresyonu, eski ilişki fixture'ını hazırladıktan sonra iş akışında doğrudan SQL temizliği kullanmadan sonlandırma→başka eğitmen atama→yeniden okuma zincirini kanıtlar. Mevcut testteki ret beklentisi yeni desteklenen davranışla uyumlu güncellenir; tek aktif eğitmen ve koruma assertion'ları azaltılmaz.
- Backend tesliminden sonra frontend gerçek Starter ekranında bu veri durumuyla kabul yapar. Mevcut ilişkisiz Starter1 kabulü bunun yerine sayılmaz.

**Frontend etkisi:** PR143 sonrası işlevsel frontend kabulü tamamdır; geçmiş ilişki bulunan Business kaydı ile Starter slot senaryosu ayrı ortam/fixture olarak raporlanmıştır. Tamamlanmış XREQ-009/011 kabulü tekrar açık iş yapılmaz. İlave temizlik XREQ-012'dir; bölüm takibinin tek sahibi [WEB-S02](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s02). Backend backlog/devir belgeleri frontend tarafından değiştirilmez.

**XREQ-011 backend değerlendirmesi — kullanıcı kararı:** Ayrı ilişşik kesme API’si eklenmez. Merkez eğitmenliği tek rol yaşam döngüsüne taşınır; ayrı ilişki aktiflik/kota kaynağı olamaz. Eski fiziksel ilişki satırları hakkındaki sonraki kullanıcı kararı [XREQ-012](#xreq-012) sahibindedir. Mevcut dar keşif, etki önizlemesi ve rol kaldırma kullanılır. Uygulama/kaynak/gerçek kabul durumu [backend devrindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md); frontend kabulü kendi sahibindedir.

<a id="xreq-012"></a>

## XREQ-012 Kullanılmayan instructor ilişki verisi ve legacy kodunu temizleme

**Talep / kullanıcı kararı — 2 Kasım 2026:** Kullanıcı, eski `center_relationships(kind=instructor)` satırlarının pasif tarihçe olarak bile tutulmasını istemiyor; yinelenen ilişki verisinin silinmesini ve temiz codebase kalmasını istiyor. PR143'teki rolün tek aktiflik kaynağı olması korunur. Bu yeni talep, PR143 backend değerlendirmesinin eski satırları tarihçe olarak koruma seçimini veri/kod temizliği bakımından değiştirir; önceki teknik değerlendirme frontend tarafından yeniden yazılmaz.

**Kapsam / beklenen sonuç:** Backend, kanonik role aktarım ve bağımlılık kontrolünden sonra eski instructor ilişki satırlarını yeni migration ile kaldırır. Diğer ilişki türleri ve mevcut rol/seans/finans/audit geçmişi korunur. Yalnız bu eski veriyi yaşatmak için kalan kullanılmayan legacy dalları, çift yazım/senkronizasyon veya fallback kodu kaldırılır; rol kaynağından türetilen gerekli güncel projeksiyon sırf görünüm olduğu için ikinci kaynak sayılmaz. Uygulanmış migration geçmişi değiştirilmez; yeni kalıcı legacy kayıt veya temizlik endpoint'i eklenmez.

**Kabul:** Eski instructor ilişki satırı sayısı sıfır; yeni normal işlemler bu tür satır üretmiyor. Eğitmen keşfi/rol kaldırma/yeniden atama ve Starter slot/yarış kontrolleri tek rol kaynağıyla çalışıyor. Kişi birleşimi kaldırılmış rolü canlandırmıyor; hesap bağı, merkez/tenant izolasyonu, geçmiş seans ve finans/audit bağları korunuyor. Backend ilgili migration ve davranış regresyonlarını doğrular; assertion/kalite kapıları gevşetilmez. Backend veri hazırlığı/temizliği frontend tarafından hosted SQL ile yapılmaz.

**Durum / sahiplik:** Backend teslimi PR145 ile kapandı; aday CI, aynı main ve development kabulü doğrulandı. Kaynak/ortam kanıtının tek sahibi [backend devridir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#temizlik-ve-starter-kişi-projeksiyonları-kabulü). Kullanıcı 2 Kasım 2026 tarihinde kapanış kaydını istedi. XREQ-011'in tamamlanan işlevsel frontend kabulünü geri almaz. Temizliğin frontend tüketimine etkisi ve S02 son kapanışı [WEB-S02](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s02) sahibindedir.

**XREQ-012 backend kapanış kaydı — 2 Kasım 2026:** Kullanıcının açık uygulama ve kapanış kaydı talimatıyla kaynak uygulaması ve yerel doğrulama tamamlandı. Yeni migration kanonik rol aktarımını ve canonical alias’ı denetleyerek eski instructor ilişki satırlarını siler; fiziksel CHECK yeni yazımı engeller. Çift kaynaklı kota/fallback dalları kaldırıldı; diğer ilişki türleri, rol/seans/finans/audit geçmişi ve hesap erişim sınırları korundu. Yeni endpoint veya kalıcı legacy depo eklenmedi. Eksik aktarımda atomik ret, sıfır eski satır, yeniden yazım reddi ve geçmiş koruması gerçek yerel DB/API testleriyle doğrulandı. Kullanıcı, yeni fiziksel ret beklentisinin tek parmak izine bağlı dar kalite kaydını ayrıca onayladı. Yerel kanıtların ve aday/main/development aşamalarının tek sahibi [backend devridir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md); bu kayıt kanıtın kendisi yerine geçmez. PR145 aday/main/development kabulü doğrulandı ve backend teslim kapanışı tamamlandı; frontend bölüm kapanışı kendi sahibinde kalır.

**XREQ-012 frontend teslim kabulü — 2 Kasım 2026:** PR145 aynı-main/development teslimi ve kaynak/sözleşme farkı incelendi. S02 mevcut eğitmen rol consumer'ında uyarlama gerekmiyor; temizlik bağımlılığı karşılandı. Kaynak/ortam kanıtı, önceki canlı kabulün korunması ve S02 kapanışının tek sahibi [WEB-S02](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s02). Backend adına yeni teknik kabul verilmedi; yeni canlı test yapılmış sayılmaz.

<a id="xreq-013"></a>

## XREQ-013 Program önizlemesinde POLICY_NOT_CONFIGURED belirsizliği

**Talep eden / durum — 3 Kasım 2026:** Frontend, kullanıcının açık raporlama talebiyle backend incelemesi ister. Bu bir kesin bug veya doğrulanmış eksik yapılandırma ilanı değildir. Backend değerlendirmesi ve karşılayan onayı henüz yoktur; önceki WF03 API kabulü geri alınmaz.

**Gözlem ve kaynak:** PR157 sonrası main `1146e60d61061fde98f156e0bf27878ba9b80d87` yayımlanmış `uye.fethiyetango.com` arayüzünde mevcut native oturumla Fethiye Tango Kulübü / FTK merkezinde gerçek katalog okundu. Plan ve kullanım ekranı **Business** gösterdi. `S03 UI Kabul 2026-11-03` adlı Tango/sabit grup sınıfı normal UI komutuyla oluşturuldu ve sınıf listesinde yeniden okundu. Bu bulgu Starter planında yeniden üretilmiş değildir.

**Yeniden üretme girdileri:** Test sınıfında program paneli açıldı; 10 Kasım 2026 başlangıç, 18 Kasım 2026 bitiş (hariç), salı tekrarları, `Europe/Istanbul` 14:00 başlangıç, 60 dakika süre ve 4 toplam kontenjan seçildi. Mevcut katalogdan `FTK Çok Amaçlı Salon` ve mevcut tek merkez eğitmeni açık seçildi; varsayılan sınıf görevlerini devralma ve kategori kontenjanı seçilmedi. UI'nın gerçek `program_preview_v1` sonucu 10 ve 17 Kasım 14:00–15:00 oluşumlarını ve `POLICY_NOT_CONFIGURED` blocker'ını gösterdi. Etki onayı ve oluştur düğmesi disabled doğrulandı; `program_apply_v1` gönderilmedi. Bu deneme seans, rezervasyon, hak veya ödeme üretmedi; yalnız işaretli test sınıfı kayıtlı kaldı. Gerçek hesap bilgileri, token veya parola bu kayda konmaz.

**Kesinlik sınırı:** Doğrulanan davranış, UI'nın backend blocker'ı varken apply göndermemesidir. Blocker'ın iş kuralı bakımından haklı olduğu doğrulanmadı. Eksik politikanın/anlaşmanın adı ve canlı verisi tespit edilmedi; ham preview yanıtı, `trace_id`, preview ve entity UUID'leri bu denemede kaydedilmedi. Backend kaynak incelemesindeki `schedule_resolve_agreements` Business eğitmen anlaşması çözümlemesini olası neden yapar; bu canlı kök neden kanıtı değildir. Hesap/plan değiştirmek bu bulgunun açıklaması veya kapanışı sayılmaz.

**Backendden istenen inceleme ve kabul ölçütleri:**

- Aynı plan, merkez, disiplin, eğitmen ve tarih aralığında, mevcut normal Auth/Edge/API yolu üzerinden kontrollü yeniden üretim yapılıp hangi koşulun `POLICY_NOT_CONFIGURED` ürettiği gösterilsin. Eksikse gerekli yapılandırmanın türü/kapsamı ve desteklenen tamamlama yolu açıklansın; mevcut ayarlar kullanıcı adına tahmin edilip değiştirilmesin.
- Konfigürasyon tam olduğu hâlde ret varsa backend hatası; typed consumer girdisi eksik/yanlışsa frontend uyarlama ihtiyacı, somut sözleşme ve giriş/çıktı kanıtıyla ayrı bildirilsin. Desteklenmeyen plana ait önkoşul Starter'a taşınmasın; Business'taki ret de sırf plan farkı nedeniyle doğru kabul edilmesin.
- Doğru yapılandırılmış durumda izinli önizleme ve onaylı apply, eksik durumda güvenli blocker regresyonu ilgili plan sınırlarıyla doğrulansın. Tenant/yetki, kaynak çakışması, preview tazeliği ve rezervasyon/hak korumaları gevşetilmesin. Gerekiyorsa hata açıklaması/typed ayrıntı iyileştirmesini backend kendi kapsamında değerlendirsin; bu talep yeni endpoint veya ürün kuralı kararı değildir.
- Backend açıklama veya tesliminden sonra frontend yayımlanmış arayüzden aynı bulguyu yeniden değerlendirir; gerçek Starter program/seri/iptal/telafi kabulü ayrı tamamlanır. Frontend ilerleme ve kabulünün tek sahibi [WEB-S03](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s03) kaydıdır.


### XREQ-013 backend değerlendirmesi — 3 Kasım 2026

**Karşılayan / durum:** PR159 backend kaynak düzeltmesi aday/main/development kabulüyle teslim edildi; tam talep ve frontend kabulü açık. Özgün preview/trace ve aynı kaynak bağlı aday/main/development kanıtının tek sahibi [backend inceleme kaydıdır](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-013-backend-incelemesi). Talep edenin yukarıdaki metni değiştirilmedi.

**Bulgular:** Gerçek Business merkezinde eğitmen anlaşması sayısı sıfır; özgün iki oluşum için canonical anlaşma seçimi boş ve aynı girdili canlı resolver salt okunur çağrısı aynı blocker'ı anlaşma koşulunda üretiyor. Özgün typed program girdisinde hatalı alan veya ayrıca zorunlu bir agreement_id eksikliği gösterilmedi. İlk inceleme kaynağında anlaşma listeleme/yayımlama tüketimi yoktu; genel SafeError yapılandırma türünü ayırmıyordu. Bu iki native tüketici boşluğu, backend komutlarının varlığıyla tamamlanmış sayılmaz.

**Backend consumer devri:** Kullanıcının mevcut PR159 içinde uygulama talimatıyla native resolver kaynaklı `Preview.configuration_requirement` eklendi; alan ve yorum sınırlarının tek sahibi [WF03](workflows.md#wf03) ve makine sözleşmesidir. Mevcut `instructor_agreements_list_v1` / `instructor_agreement_publish_v1` → yeni preview → açık onaylı apply hattı [WF14](workflows.md#wf14) içinde korunur. Consumer genel POLICY_NOT_CONFIGURED kodundan belirli eksiklik çıkarmamalı; typed alan varsa ilgili görevlendirme/oluşumu göstermeli, anlaşma yönetimini yalnız mevcut earnings.manage yetkisine sunmalıdır. Başka eksik/çakışma varsa fresh preview gösterir; ilk tanı bütün engeller listesi değildir. Ücret/yürürlük varsayımı, otomatik anlaşma, yeni endpoint, blocker bypass, hosted SQL yazımı, kalite/izin gevşetmesi veya istisna yoktur.

**Kalan kabul:** Business native Auth→Edge yeni tekrar, yetkilinin belirlediği gerçek anlaşma şartlarıyla izinli tamamlama ve frontend yayımlanmış arayüz tekrarı açık. Mevcut tarayıcı Starter1 oturumu Business bulgusunun yerine kullanılmadı. Geçerli/eksik/expired anlaşma ve Starter anlaşmasız program için aynı kaynak bağlı aday testleri başarılı; bunlar yeni hosted tekrar değildir. Frontend ilerleme/kapanışını yalnız WEB-S03 sahibi verir; P04 geniş kapsamı ayrıca açık kalır.

<a id="xreq-014"></a>
## XREQ-014 Açık sınırsız ticari limit tüketimi

**Talep eden / durum — Backend, 3 Kasım 2026:** P01 kaynak paketinin typed consumer bağımlılığıdır. Backend kaynak/CI teslimi henüz tamamlanmadı; frontend değerlendirmesi ve kabulü beklenir. Önceki frontend kabulü geri alınmaz.

**Somut sözleşme:** `subscription_get_v1.limits.entries` içindeki `PlanLimit`, `{key,value}` sonlu limit veya yalnız `rooms`/`instructors` için `{key,unlimited:true}` dalıdır. `usage.entries` sonlu `{key,value}` kalır. Üst-plan disiplinleri için onaylı sayısal kota yoktur; eksik key'den yeni sayısal değer üretilmez. Semantik ve çağrı sırasının tek sahibi [WF13](workflows.md#wf13), tipin sahibi makine sözleşmesidir. Büyük sayı/0 sentinel veya `unlimited:false` fallback kullanılmaz.

**Gözlenen bağımlılık:** İncelenen main `6151041b92557422dac6e5c9fa6d68cf21d55fb6` kaynağındaki `apps/web/src/components/setup/studio-setup.tsx` limit gösteriminde doğrudan `limit.value` okuyor. Yeni generated union'da bu alan unlimited dalında yoktur; tüketici dal ayrımı yapmalıdır. Backend bu dosyayı değiştirmez. Bütün repo tüketici uyumu bu backend tesliminden çıkarılmaz.

**Frontendden istenen dar uyarlama:** Yayımlanan ortak tipi tüketerek sonlu/sınırsız dalları ayır; kullanım sayısını ayrıca koru. Starter sonlu limit, Pro/Business oda/eğitmen sınırsız gösterimi ve eksik disiplin key'i için gerçek typed yanıtla typecheck/gösterim kabulü yap. Sayısal kota veya politika varsayma. Frontend kendi plan/test/kabul kaydını yönetir; backend adayının hazır olması frontend kabulü değildir.

**Frontend değerlendirmesi — 4 Kasım 2026:** Kabul edilmiş main `faf447f56ff4a736562576abc1c9c6e8f203a000` ortak tipiyle tüketici uyarlandı. Sonlu limit value ile, açık sınırsız dal TR/EN Sınırsız/Unlimited metniyle gösterilir; kullanım sayısı ayrı ve sonlu kalır. Limiti olmayan kullanım satırı yalnız gerçek sayımı gösterir, kota veya sınırsızlık varsayılmaz. Dört Pro/Business TR/EN gösterimi ve sıfır/eksik kullanım regresyonu, yeni generated union ile typecheck ve production build geçti. Bunlar typed sentetik consumer kontrolleridir. PR170 main/development/web teslimi sonrasında gerçek native Starter sonlu limit ve Pro/Business TR/EN oda/eğitmen Sınırsız/Unlimited gösterimi, sonlu kullanım sayımı ve kota eklenmeyen disiplin satırı kabulü tamamlandı. Her iki üst-planda ekranın Güncelle eylemi aynı değerleri yeniden okudu; Pro sıfır kullanımları korundu. Abonelik/plan veya kota tüketen kayıt değiştirilmedi. Bu dar frontend tüketici kabulüyle XREQ-014 kapandı; bütün abonelik yönetimi veya S03 kabulü verilmez. Kaynak/test/teslim takibinin tek sahibi [frontend kabul kaydıdır](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s03).

<a id="xreq-015"></a>

## XREQ-015 Starter sınıf varsayılan görevinin mevcut durumunu okuma

**Talep eden / durum — 3 Kasım 2026:** Frontend S03 canlı kabulünde mevcut typed okuyucunun değerlendirilmesini ister. Backend adına kök neden, uygulama veya kabul onayı verilmez. Bu gözlem XREQ-013 Business program anlaşma tanısından ayrı, Starter sınıf görevi okumasıdır. XREQ-014 kimliği [PR164](https://github.com/SXQHex/FtkSaaS/pull/164) taslağındaki backend→frontend limit tüketimi talebine ayrıldığı için bu yeni talep XREQ-015 olarak kaydedilir.

**Gözlem:** Main `2da1ef2d3be46d07e6824fd682ac919502fed60d` yayımlanmış arayüzünde native Starter1 / Starter1 Merkez oturumunda yalnız kendi `S03 Starter UI Kabul 2026-11-03` test sınıfı açıldı. Aynı sınıfı açık gruba çevirme ve sabit gruba geri kaydetme normal UI’dan başarıyla yeniden okundu. Varsayılan görev panelinde gerçek katalogdaki tek merkez eğitmeni seçilince “Gerekli işletim politikası henüz yapılandırılmadı” hatası görüldü; aynı panelin Yenile eylemiyle bir tekrar aynı sonucu verdi. Ekle/kaldır ve etki onayı yüzeyi oluşmadı; `class_assignment_set_v1` gönderilmedi. Sınıf sabit grupta kaldı; yeni öğrenci/rol, atama, seans, rezervasyon, hak veya finans kaydı oluşturulmadı.

**Kaynak / yeniden üretim:** [ClassDuty consumer](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/src/components/programs/class-duty.tsx), `management_state_get_v1` için seçili native `org_id/center_id`, `operation=class_assignment_set_v1`, `selector={operation: class_assignment_set_v1, key:{class_id,person_id,duty:instructor}}` ve `page={limit:1,sort:created_at_asc}` gönderiyor. Test sınıfı `01a1a12b-a79d-73a7-91eb-1b4b7aba406c`, seçilen kişi `01a19b1e-11eb-76e1-97e2-426f9779a15c`; native organizasyon `01a19b15-5f5a-7fd5-97ce-ab3c791068c1` olarak önceki gerçek seans bağlantısından doğrulanmıştır. Merkez UUID’si ve ham HTTP yanıtı/trace_id bu denemede kaydedilmedi; seçili merkez adı yukarıdadır. Kimlik bilgileri/token/parola kaydedilmez.

Makine sözleşmesindeki `ManagementSelector_class_assignment_set_v1` aynı class/person/duty anahtarlarını tanımlar; mevcut atamada `expected_version`, sınıfın veya seansın sürümü değildir. [Program yaşam döngüsü](../apps/backend/database/program-session-lifecycle.sql) mevcut atamada assignment sürümünü ister; [stüdyo yönetim okuması](../apps/backend/database/studio-management-reads.sql) yalnız class/program dispatch’ini ekler. Kaynakta bu selector’ün son hosted runtime’da hangi dispatch’e gittiği/eksik politikayı hangi koşulun ürettiği doğrulanmadı. Genel hata kodundan eksik ücret anlaşması veya kesin backend bug çıkarılmaz; yanlış consumer girdisi veya başka desteklenen okuyucu varsa backend somut sözleşmeyle bildirebilir.

**İstenen sonuç / kabul:**

- Yetkili CM seçili sınıf/kişi/duty için mevcut satırın kimliğini, aktif/pasif durumunu ve kendi entity sürümünü; yoksa açık yokluk sonucunu mevcut normal Auth/Edge/typed API yoluyla okuyabilsin. Yeni endpoint zorunlu tutulmaz; varsa desteklenen mevcut okuma ve doğru consumer girdisi açıklansın.
- Starter tek eğitmen/izinli disiplin, canlı rol ve CM yetkisi, org/merkez izolasyonu korunur. Genel management yetkisi veya yeni plan/ücret/anlaşma önkoşulu varsayılmaz. Başka sınıf/merkez/kişiden sürüm alınmaz; okuma başarısızken sürümsüz atama/kaldırma denemesi yapılmaz.
- Mevcut komutla açık etki onaylı ekleme/kaldırma ve başarı sonrası aynı selector’den güncel okuma mümkün olsun; eski assignment sürümü/yetki kaybı reddedilsin. Uygun gelecek seans etkileri ve açık pasif/explicit seans override korumaları mevcut native iş akışında kalsın. SQL düzeltmesi, service-only yazma, kalite istisnası veya güvenlik gevşetmesi istenmez.
- Backend açıklama/tesliminden sonra frontend kendi işaretli Starter sınıfında okuma→gerekli onay→komut→yeniden okuma kabulünü yapar. Kaynak, canlı kanıt ve bölüm kapanışının tek sahibi [WEB-S03](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s03) kaydıdır.

**Backend değerlendirmesi / uygulama — 3 Kasım 2026:** Main `30eb3287e69d247b3dc70198405ffabd12bc55cd` tabanında aynı typed istek, loopback izole native Auth→Edge→RPC yolunda Starter fixture ile `POLICY_NOT_CONFIGURED` üretti. Kaynakta class-assignment selector'ü mevcut olmasına rağmen management dispatch'i özgün sınıf/program okuyucusuna bağlanmamış ve genel fallback'e düşmüştür; canlı merkezin politika/anlaşma verisi hakkında sonuç çıkarılmaz. Mevcut `management_state_get_v1` içinde tam class/person/duty okuyucusu bu kaynak branch’inde uygulandı; aday/main/development kabulü henüz verilmez. Canlı CM/merkez/özellik/kaynak ve Starter sınırları korunur; yanıt yokluk veya gerçek class_assignments kimliği/durumu/kendi sürümüdür. Sözleşme ve tam çağrı sırası [WF03](workflows.md#wf03) sahibindedir. Yeni endpoint, ücret/anlaşma önkoşulu veya yetki genişlemesi yoktur. Backend kaynak/aday/main/development durumu [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#p02-native-kaynak-paketi) sahibindedir. Bu kayıt frontend/hosted kabulü değildir; WEB-S03 kapanışı frontend tarafından yapılır.

**Backend native ek bulgu:** İzole Starter senaryosunda varsayılan görev, gelecekte miras alan seanslar oluşturulduktan sonra kaldırılınca merkezi Starter program doğrulaması `PLAN_FEATURE_UNAVAILABLE` üretti. Kontrol yalnız zaten eğitmensiz seansın boş kalmasını kabul ediyordu. Mevcut seansın açık CM komutuyla eğitmensiz kalabilmesi, normal yaşam döngüsü kararıyla merkezi doğrulamada bu kaynak branch’inde düzeltildi; yeni Starter oluşumda seçili tek eğitmen, kaynak/rol/tenant ve rezervasyon korumaları korunuyor. Mevcut seansa özel komutun aynı canlı kaynak/yetki kontrolleri de korunuyor; platform otomatik davranış eklemiyor. Bu kaynak bulgusu özgün hosted ekran tekrarının yerine geçmez.

**XREQ-015 frontend kapanış kabulü — 4 Kasım 2026:** Kullanıcının açık işleri kapatma talimatıyla PR167 main `faf447f56ff4a736562576abc1c9c6e8f203a000`, main proof ve development teslimi doğrulandı. Aynı Starter test sınıfı/kişi/duty ile mevcut panel artık hata yerine “Varsayılan görev etkin değil” gösterdi. Açık sınıf/gelecek seans etki onayıyla etkinleştirme sonrası panel kapandı ve liste yenilendi; panel yeniden açılıp aynı kişi seçilince “Varsayılan görev etkin” okundu. Yeni açık onayla kaldırma sonrası panel yeniden açıldığında “Varsayılan görev etkin değil” okundu. Başlangıçtaki etkin olmama durumu korundu; fiziksel atama satırı silindiği veya ilk yokluk kimliği varsayılmaz. Consumer, varsa aynı assignment okumasının kendi sürümünü gönderir; yoklukta expected_version eklemez. Bu UI denemesinde ham UUID/version/trace ayrıca yakalanmadı. 11/12 Kasım test seansları takvimde 8/5 boş yerle kaldı; bu okuma miras/override veya rezervasyon/hak korunmasının yeni hosted negatif testi diye sunulmaz. Bu negatiflerin backend kaynak/native kabulü kendi sahibindedir. Gerçek native okuma→açık onay→komut→yeniden okuma frontend zinciri tamamlandığından XREQ-015 kapatıldı; WEB-S03 diğer kabul maddeleriyle açık kalır. İlgili yayın kaynakları ve kanıt bağlantıları [frontend kabul kaydındadır](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s03).


<a id="xreq-016"></a>

## XREQ-016 Belge gerekliliğini oturumun kendi kişisi için okuma

### Frontend talebi — 4 Kasım 2026

**Somut kaynak sınırı:** `Request_document_requirements_get` hem `person_id` hem gerçek `AcceptanceContext` ister. `AccountView` / `account_get_v1` yalnız hesap kimliği ve hesap bilgilerini verir; organizasyondaki `person_id` yoktur. Native Auth kimliği, `core.accounts.id` ve organizasyon kişisi birbirinin yerine kullanılamaz. `PersonView` ve `ReservationView` üzerinde bu kişinin mevcut native hesaba ait olduğunu ispatlayan self işareti yoktur. `people_list_v1` veya `reservation_list_v1` yetkili yönetici/eğitmen için birden çok kişiyi döndürebildiğinden ilk/tek satır, ad/e-posta eşleşmesi veya rol listesinden kişinin kendi kimliği çıkarılamaz. İlgili makine kaynağı [api-contracts](../packages/api-contracts/schema/contract.json), runtime örnekleri `dispatch.sql` account_get ve `schedule-reads.sql` reservation sayfasıdır.

`document_accept_v1` ise hedef kişiyi kullanıcı girdisinden almaz; oturumun gerçek organizasyon kişisi için çalışır ve vekaleten onayı reddeder. Frontend başka bir kişinin gerekliliğini okuyup onu kendi gerekliliği diye sunamaz; yöneticinin başka kişi adına onay vermesine yönelik yeni yetki istenmez.

**İstenen dar yetenek:** Gerçek rezervasyon/satış/katılım bağlamında kendi belge gerekliliğini backend tarafından çözülen aktör kişisiyle okumaya izin veren normal typed tüketim yolu. Tercih, mevcut `document_requirements_get_v1` üzerinde açık ve belgelenmiş self selector/kişi belirtilmeyen self kullanımının değerlendirilmesidir; yeni endpoint veya genel hesap–kişi dizini şart değildir. Kesin API/DTO ve uyumluluk tercihi backend'e aittir. Halen izinli açık `person_id` okumaları korunur. `content_file_id` aynı self bağlam ve sürüm yetkisini yeniden denetlemelidir; public dosya URL'si, service key veya core/private tablo erişimi istenmez.

**Kabul ölçütleri:**

1. Aktif native oturum + gerçek organizasyon bağıyla, manager olmayan öğrenci mevcut kendi işlem bağlamının gerekliliklerini ve özel byte'larını açabilir; frontend hesap/kişi eşleştirmesi yapmaz.
2. Owner/OM/CM/eğitmen de self okumada yalnız kendi kişisinin gerekliliklerini alır; yönetim yetkisi self selector'ü başka kişiye çeviremez. Başka organizasyonun veya yanlış kişinin işlem bağlamı erişimi reddedilir.
3. Yeni sürüm/yeniden kabul ve mevcut kesin rezervasyon koruması korunur. Gereklilik okuma, dosya okuma ve `document_accept_v1` aynı kişi/bağlam/sürümü kullanır; eski kabul yeni zorunlu sürüm için başarı diye sunulmaz.
4. Revoked hesap bağı, person/state/merkez/yetki/plan kaybı ve MFA/native oturum kapıları yeniden denetlenir; eksik self kişi bağı boş gereklilik başarısı değildir. Vekalet alanı açılmaz.
5. Normal generated kontrat/runtime/types ve mevcut negatif/yarış testleri kaynakla teslim edilir. Yeni frontend consumer'ın native/hosted kabulü frontend'in kendi teslim kaydında kalır.

Frontend, açık hedefi gerçek rezervasyondan gelen yetkili okuyucuyu salt okunur tutar. Yayımlanan self selector ayrı kendi belge görünümünde kişi kimliği gönderilmeden tüketilir; doğrulanmış özel dosya ve açık sürüm onayı sonrası kendi kabul komutu uygulanır. Kaynak/test/CI ve henüz açık native ekran kabulünün tek sahibi [frontend S11](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s11) kaydıdır. Backend değerlendirme/onay alanı frontend tarafından doldurulmamıştır; talep kapanışı verilmemiştir.


### Backend değerlendirmesi — XREQ-016

Kişi belirtilmeyen `document_requirements_get_v1` isteği yalnız canlı native oturumun mevcut organizasyon kişisini seçer; `context` zorunludur. Açık `person_id` ile mevcut yetkili okuma geriye uyumlu kalır; explicit null self seçimi değildir. Backend aynı aktör çözümünü gereklilik ve özel byte okumasında kullanır; `content_file_id` yalnız bu kişinin bu bağlamda dönen güncel gereklilik sürümünde bulunursa açılır. Owner/OM/CM/eğitmen olmak self hedefini başka kişiye çeviremez. Kabul komutu yine yalnız kendi kişisi için, mevcut bağlam/sürüm ve canlı yetki kapılarıyla çalışır; vekalet eklenmez.

Frontend compatibility tanısında `apps/web/src/lib/document-requirements.ts:63`, opsiyonel person_id değerini zorunlu string kabul eden yardımcıya aktarıyor. Consumer açık hedef helper'ında person_id varlığını daraltmalı veya yayımlanan self okuma yolunu ayrı tüketmelidir; hesap/kişi tahminiyle doldurulmaz. Bu XREQ-016 tüketici uyumudur, backend native kabulü veya frontend ekran kapanışı değildir.

Backend kaynak/sözleşme ve native aday/main/development teslimi PR182 ile tamamlandı; [kanıt](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#p05p06-ortak-alım-ve-xreq-016-kaynak-paketi). Self DTO tüketimine hazırdır; frontend native/hosted kabulü kendi alanında açık kalır. Ayrı endpoint veya genel hesap–kişi dizini gerekmedi.

<a id="xreq-017"></a>
## XREQ-017 Native telefon kodunu yeniden isteme

**Talep eden — Backend, 4 Kasım 2026.** Native telefon test numarası diliminde frontend tüketici uyumsuzluğu bulundu. **Güncel frontend kapsamı.** [XREQ-031](#xreq-031-telefon-sms-doğrulamasının-v1-arayüzünden-kaldırılması) ile SMS doğrulaması ve yeniden gönderim V1'den çıkarıldı. Aşağıdaki ölçütler önceki telefon akışının kaydıdır.

**Somut kaynak:** Main `1df2fe5b13368286162f7d738db88fb84c0fc1d9` içindeki `apps/web/src/components/account/identity-form.tsx`, telefon kodunu yeniden istemede pending_phone ile `auth.resend({type:'phone_change',phone})` kullanıyor. Sabitlenmiş Supabase Auth v2.197.0 `resend.go` telefon sağlayıcısını açık ister ve mevcut phone üzerinden kullanıcı arar; pending numarayla istek ya reddedilir ya da kullanıcı bulunmadığı için HTTP200 ile gönderimsiz dönebilir. Telefonla kayıt/giriş açmak bu uyumsuzluğun çözümü değildir.

**İstenen dar uyarlama:** [Native tüketici rehberindeki](settings.md#native-telefon-doğrulama-tüketicisi) authenticated updateUser ile pending numaraya yeniden kod isteme yolunu kullan. Native bekleme/hata davranışını ve doğrulama tamamlanana kadar mevcut verified telefonu koru. Tamamlanınca SDK oturumu korunup hesap ve güvenlik geçmişi yeniden okunsun. E-posta resend yolu, tasarım ve diğer kimlik akışları bu talebin dışında kalır. Backend frontend dosyasını değiştirmez.

**Kabul:** İzole test numarasıyla ilk istek→yanlış kod→yeniden istek→doğru kod→hesap yeniden okuma ve mevcut verified telefondan yeni telefona geçiş gerçek native akışta doğrulansın. HTTP200 tek başına yeniden kod üretimi kanıtı sayılmasın; backend testindeki phone_change_sent_at ilerlemesiyle ayrım doğrulanır. Sabit OTP gerçek SMS/expiry/rotasyon kabulü değildir. Kaynak/CI kanıtı [backend telefon devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#native-telefon-test-numarası-dilimi), frontend ekran kabulü kendi sahibinde kalır.


### XREQ-017 backend teslim değerlendirmesi — 4 Kasım 2026

PR183'ün native telefon backend dilimi aday/main/development kabulüyle teslim edildi; tam kaynak/run/attempt ve gerçek native test kanıtı [backend kabul kaydındadır](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#native-telefon-test-numarası-dilimi). Yeniden kod istemede authenticated updateUser sonrası phone_change_sent_at ilerlemesi, yanlış kodda mevcut iletişimin korunması, doğrulanmış numara değişikliği, çakışmada hesap izolasyonu ve güvenlik geçmişi gerçek Auth→Edge→DB testinde geçti. Bu değerlendirme frontend adına kabul vermez.

[PR184](https://github.com/SXQHex/FtkSaaS/pull/184) kaynak incelemesinde pending numarayla authenticated updateUser düzeltmesi ve yanlış kod/native ret/e-posta yolunun korunması regresyonları görüldü; backend talebinin teknik yolu ile uyumludur. Frontend kaynak CI/main/development ve gerçek ekran kabulü kendi sahibinde tamamlanır; backend bu PR'ı değiştirmez veya talebi kapatmaz. Hosted sabit OTP, gerçek SMS/+90 teslimatı, expiry ve kod rotasyonu ayrıca doğrulanmadan kabul edilmiş sayılmaz.

<a id="xreq-018"></a>
## XREQ-018 P07 contact/kayit sunucu adaptörü sınır devri

### Backend talebi ve kaynak devri — 4 Kasım 2026

Mevcut ortak başvuru API'si üzerinden contact/kayit sunucu adaptörü hazırlanır. [Alan/config devri](../apps/backend/docs/remote-backend-setup.md#p07-site-sunucusu-adaptörü), [typed DTO](../packages/api-contracts/schema/contract.json) ve [WF09](workflows.md#wf09) esas alınır. Sunucu createCrmWebFormHandler kullanır; yeni endpoint/tablo/hesap veya marketing izni oluşturulmaz. Bu kaynak başka site reposunda değişiklik yetkisi değildir.

**Site sahibinin tamamlayacağı kabul:**

1. Güncel `/api/contact` ve `/api/kayit` handler/DTO'sunu doğrula; tarihsel alanların bugün aynı olduğunu varsayma. Gerçek form_id ve her onayın purpose/metin version değerini sunucuda açık belirle; sahte/varsayılan değer yoktur.
2. Mevcut Upstash ve site validasyonunu koruyarak adaptörü çağır. Sabit client_request_key, beyan edilmiş submitted_at, request_id ve gerçek public_application Turnstile token'ını sağla; hostname/action ve doğrulanmış bağlantı IP yolu açık olsun. Belirsiz teslimde yeni key/zaman üretme; yeni gerçek başvuruyu önceki telefon nedeniyle yutma.
3. İki gerçek formdan başvur; yetkili CRM görünümünden ad/telefon/level, kayit mode/partnerName, ayrı olumlu/olumsuz onay ve varsa atfı yeniden oku. Aynı teslimde tek kayıt, farklı gerçek başvuruda ayrı geçmiş, başka tenant/merkez okumasında ret kanıtlanmalı.
4. Timeout/ok:false hatadır; eski depoya fallback ile sahte başarı üretilmez. Geçmiş aktarımı P10'un ayrı önizleme/onay işidir; kaynak silinmez veya otomatik taşınmaz.

**Backend durumu:** Adaptör kaynağı ve küçük hedefli eşleme/gateway testleri hazır; aday kanıtı [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#p07-web-formu-adaptörü). Canlı handler/config/widget ve inbox kabulü doğrulanmış değildir. Site/frontend kendi kabul alanını ayrıca doldurur; backend karşı alan adına kapanış vermez.

### Frontend kapsam değerlendirmesi — 7 Kasım 2026

Kullanıcı dış site adaptörlerinin tamamlanmasını bu sürüm için iptal etti. XREQ-018 contact/kayit site adaptörlerinin canlı handler/config/widget ve gerçek form kabulü bu sürümün frontend/Pro teslim koşulu olmaktan çıkarıldı. Mevcut backend kaynak teslimi veya tarihsel kanıt silinmez; iptal, yapılmış entegrasyon ya da başarılı kabul değildir. Gelecek sürüme otomatik taahhüt verilmez. Manuel aday, ortak CRM kutusu ve uygulamanın kendi public başvuru akışları kapsamda kalır.

Frontend plan/kabul sahibi güncellendi. Backend/site sahipleri kendi yaşayan kapsam ve teslim koşullarını bu açık kullanıcı kararına göre uzlaştırmalıdır; frontend karşı alanın belgelerini veya ortak ürün sözleşmesini kendi adına değiştirmedi.

<a id="xreq-019"></a>
## XREQ-019 Davet gönderiminden gerçek teslim durumunu ayırma

### Backend talebi ve kaynak devri — 5 Kasım 2026

PR205, mevcut yetkili `job_status_get_v1` davet yanıtına opsiyonel/nullable `email_delivery:{state,occurred_at}` ekler; [typed sözleşme](../packages/api-contracts/schema/contract.json) ve [WF20](workflows.md#wf20) esastır. Eski alanlar ve izinler korunur. `state=succeeded` sağlayıcının gönderimi kabul ettiğini belirtir; tek başına alıcı teslimi değildir. Email_delivery accepted/delayed/delivered/bounced/complained/failed olabilir. Delivered alıcı mail sunucusu kabulüdür; inbox/okunma değildir. Alan yok/null ise teslim kanıtı uydurulmaz. Sağlayıcı kimliği, alıcı ve ham hata UI'ye eklenmez.

**Beklenen tüketici/kabul:** Davet işini gösteren ekran mevcut iş takibini korur, ek teslim kanıtını ayrı gösterir; bounce/şikâyeti başarılı teslim diye sunmaz ve otomatik yeniden davet göndermez. Pending/running, eski yanıt, accepted ve terminal hata durumları; başka hesap/tenant/merkez erişim reddi sınanır. Bu kaynak devridir; backend aday/main/development ve gerçek webhook kabulü henüz açık, frontend değerlendirme/ekran kabulü kendi alanında beklenir. Backend karşı alan adına onay/kapanış vermez.


<a id="xreq-020"></a>
## XREQ-020 Satış onayından önce gerçek etkiyi okuyabilme

### Frontend talebi — 5 Kasım 2026

**Kaynak gözlemi:** `RequestSalePreview` kişi, ürün sürümü, başlangıç/bitiş ve isteğe bağlı net tutarı alır; `SuccessSalePreview.data` normal `Preview` tipidir. [dispatch kaynağındaki](../apps/backend/database/dispatch.sql) `sale_preview_v1` dalı `effects:[]` ve `blockers:[]` oluştururken, `sale_apply_v1` gerçek satış/hak/borç oluşturur ve geçmiş tüketilmiş/gelecek ayrılmış eksik hakları uzlaştırabilir. Sonraki [Starter koruma yaması](../apps/backend/database/starter-attendance-protection.sql) bu dala süreli ürün plan kontrolü ekler; [sale lifecycle](../apps/backend/database/p02-sale-lifecycle.sql) yenilemede kendi etki projeksiyonunu kullanır. Bu kayıt kaynak gözlemidir; canlı DB davranışı veya backend onayı iddiası değildir. Backend güncel zincirde başka bir authoritative projeksiyon varsa normal typed tüketim yolunu bildirsin.

**İhtiyaç:** WF05 kapsam/tarih/hak/borç/varsa rezervasyon etkisinin ayrı açık onaydan önce gösterilmesini ister. Frontend ürün fiyatını gerçek borç, katalog kredisini kesin verilecek serbest hak veya boş effects dizisini “etki yok” diye sunamaz. Geri/ileri tarih ve bağlı eksik hak uzlaştırması ürün adı veya endpoint adından türetilmez.

**İstenen dar teslim:** Mevcut preview/typed DTO içinde aynı actor/org/merkez/kişi/ürün sürümü/tarih snapshot'ına bağlı gerçek satış, borç ve hak etkileri; mevcut rezervasyon/eksik hak etkisi ve desteklenen bloklayıcılar. Gerekli belge kapısının kişi/ürün/bağlam kullanım sırası ve yeniden kabul davranışı açık olsun. Ayrı endpoint veya yeni istemci hesap motoru şart değildir; kesin DTO/runtime tercihi backend'e aittir. Tahsilat veya başkası adına hukuki kabul istenmez.

**Kabul ölçütleri:** Üç ürün türünde normal, geçmiş/gelecek tarih ve mevcut eksik hak senaryoları; onaydan önce etki okuması; uygulama sonrası hak/finans ile tutarlılık; stale bağımlılık/plan/yetki/belge kaybı reddi ve aynı key kurtarması. Önizleme kendi başına satış/borç/hak bırakmamalı. Frontend katalog/yayın ve mevcut hak okuyucusunu bağımsız tamamlar; bu taleple S05 satış/yenileme kapanışı verilmez.

### Backend teslimi — XREQ-020, 5 Kasım 2026

Normal `sale_preview_v1` mevcut Preview alanlarını korur ve typed `SalePreview.sale` ekler: kesin borç/para birimi, yerel tarih-zaman dilimi ve UTC geçerlilik, ürün türü/booking mode/kota, verilecek/ayrılacak/tüketilmiş/serbest hak, eksik hak ve bağlı rezervasyon/seans kimlik-sürümleri ile `settles` kararı. Writer ile aynı consumed-first, seans zamanı/kimlik ve ilk yetersiz miktarda durma kuralı kullanılır. Süreli/kotalı/sınırsız ürün sayısal kredi üretmez; mevcut ürün ve tarih kuralları değiştirilmez. `effects` mevcut deficit değişiklikleridir; yeni satış/borç/hak `sale` alanından gösterilir.

Apply actor/org/merkez/kişi/ürün/tarih ve canlı plan/yetki/belge kapıları yanında ürün kapsamı, politika, deficit/rezervasyon/seans, ilişkiler ve belge gereklilik snapshot'ını yeniden denetler; değişiklik `PREVIEW_STALE` olur (canlı erişim kapısı daha önce kendi ret kodunu verebilir). Preview kendi teknik kaydı dışında satış/borç/hak/receipt/bildirim/gönderim bırakmaz. Alıcı belgeyi `{gate:'sale',subject:{type:'product_versions',id:product_version_id}}` ile okur/kabul eder, ardından yeni preview alınır. Başkası adına kabul ve tahsilat eklenmedi. Ayrıntılı typed tüketim sırası [WF05](workflows.md#wf05) sahibindedir.

Kaynak uygulaması ve native kabul senaryoları aynı PR210 içindedir; aday/main/development ve frontend tüketici kabulü ayrı doğrulanır. Frontend kendi talep alanında kanıtla kapatmadan XREQ kaydı veya S05 kapanışı verilmez. Backend kabul izi [S09](../apps/backend/docs/remaining-work.md#s09) sahibindedir.


### Frontend PR210 değerlendirmesi — 5 Kasım 2026

PR210 main teslimi normal satışın typed projeksiyonunu içerir. PR212 sonrası frontend kaynak dilimi `SalePreview.sale` üzerinden kesin borç/para birimi, geçerlilik, kredili/kotalı/sınırsız hak ve mevcut eksik hak/rezervasyon kararlarını gösterir; açık onayla normal `sale_apply_v1` ve aynı proof/key kurtarmasını kullanır. Yenileme ayrı preview/apply olarak korunur. PR214 main/development/web teslimi ve normal native UI’de üç ürün türünün borç/hak eşleşmesi, yenileme ve Starter stale reddi doğrulandı. 6 Kasımda Starter üç tür satış/yenileme, eski ürün sürümü koşullarının korunması ve gerçek frontend preview expiry/yeni inceleme kabulü tamamlandı. Belge, plan/yetki kaybı ve native belirsiz yanıt matrisi açık olduğundan XREQ-020 kapanışı verilmez; frontend kaynak/test/aday ve canlı kanıtın sahibi [S05](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s05) kaydıdır.

<a id="xreq-021"></a>
## XREQ-021 Self özel ders talebi için dar merkez kataloğu

### Frontend talebi — 5 Kasım 2026

**Kaynak gözlemi:** WF06 ve `p01-lesson-requests.sql` kendi kişisi için request.write talebine izin verir. Ancak `disciplines_list_v1` organizasyon disiplinidir; etkin merkez ilişkisini göstermez. Mevcut center_discipline_set management okuyucusu canlı CM yetkisine, Starter eğitmen keşfi de rol yönetimi/abonelik okumalarına bağlıdır. Bunlar self veya yalnız request.write yetkili personel için genel katalog değildir. Frontend hesap kimliğinden kişi tahmin etmez; `people_list_v1` mevcut aktörün izinli gerçek kişi görünümünü tüketebilir. Sorun yeni self talep formunun etkin merkez/disiplin ve opsiyonel tercih eğitmeni seçimidir.

**İstenen dar teslim:** Erişilebilir etkin org/merkezde self talep oluşturabilen kullanıcıya, yazım kurallarıyla uyumlu etkin disiplin ve varsa seçilebilir eğitmen kimliği/görünen adı için salt okunur typed keşif. Kişisel iletişim, finans, role assign veya abonelik yönetim alanları gerekmez. Var olan okuma genişletmesi veya başka authoritative tüketim yolunu backend belirlesin; frontend yeni endpoint/izin icat etmez. Oda/seans oluşturma yetkisi istenmez.

**Kabul ölçütleri:** Native öğrenci kendi adına ilk talebi yazmadan önce seçim yapabilir; kapalı erişim, yanlış tenant/merkez, pasif disiplin/ilişki/eğitmen ve değişen yetki korunur. Salt katalog talep, seans, rezervasyon, hak veya hesap oluşturmaz. Manager talep kaynağı bağımsız ilerler; frontend self create ve S06 kapanışını bu teslim olmadan vermez.


### Frontend PR213 değerlendirmesi — 5 Kasım 2026

PR213 typed dar katalog PR215 ile seçili gerçek kişi/merkez, sayfalama ve kapalı hata davranışıyla frontend'e bağlandı. Önceki self kişi keşfi timeout engeli backend PR221 ile çözüldü. Frontend6 Kasım dağıtılmış native User1 ekranında kişi seçimi/dar katalog, kendi talebini açık inceleme/onayla oluşturma ve geri çekmeyi; ek tekrarda alternatif kabulünü doğruladı. Dar katalog veya kişi okumasından yeni yönetici yetkisi türetilmedi. Bu talebin self keşif/katalog/create tüketici kabulü tamamlandı; XREQ-021 kapandı. S06'nın ayrı override/kurtarma/plan matrisi bu dar talep kapsamına katılmaz; kendi [S06 kaydında](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s06) izlenir.

### Backend teslimi — XREQ-021, 5 Kasım 2026

Mevcut management okuyucusunda `lesson_request_create_v1` selector anahtarına opsiyonel `catalog:disciplines|instructors` eklendi; yeni endpoint veya izin yoktur. Self kullanıcı gerçek person_id ile, request.write yetkili personel mevcut hedef/yetki kurallarıyla okur. Aynı sayfalı typed yanıt yalnız etkin merkez disiplinleri veya writer'ın kabul ettiği aktif eğitmenin kimliği/görünen adını taşır. Mevcut liste yolu korunur. Create pasif organizasyon disiplini için artık merkez ilişkisi aktif kalsa da NOT_FOUND verir; diğer plan/window/yetki/resource kontrolleri korunur. Katalog kayıt/seans/rezervasyon/hak/hesap oluşturmaz; cursor aktör/selector/merkez/katalogla bağlıdır. Kapsam ve tam tüketim [WF06](workflows.md#wf06) sahibindedir.

Kaynak, negatif sözleşme ve ayrı native katalog kökü hazırlanmıştır; yeni aday/main/development sonucu backend devir kaydında tutulur. Frontend ekran veya S06 kabulü verilmez.


### Backend self okuyucu değerlendirmesi — XREQ-021, 6 Kasım 2026

Gerçek tenant verisindeki118 aktif kişide görünürlük SQL'i18,4s sürüyor;17,6s operational helper'da, assigned helper8,6ms. Native Auth veya DB parolası reddi değildir. Alias ilişkilerini her hedef için bütün tenant üzerinde yeniden hesaplayan yol daraltılır: aynı yetki/kapsam/alias semantiğiyle root-once indexed bileşen; projeksiyonda tek üyelik çözümü; operasyon yetkisi ve olası ataması olmayan self aktöründe doğrudan kendi kişi indeksi. Eğitmen/assistant atanmış kişi erişimi, iletişim gizliliği, cursor ve canlı merkez/plan kapıları korunur. Yeni endpoint/izin/timeout artışı veya frontend değişikliği yoktur.

PR221 ile 10k bağımsız kişi/alias native regresyonu, main ve development teslimi geçti. Gerçek User1 native Auth→self kişi keşfi→disiplin/eğitmen kataloğu→talep create→ayrıntı→withdraw zinciri başarılıdır; son talep withdrawn/version2 doğrulandı. Kaynak/run/ortam ve kalıcı talep kimliğinin tek sahibi [backend devridir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#pr221-teslim-ve-6-kasım-canlı-kontrol-noktası). Backend self okuyucu engeli çözüldü; frontend ekran kabulü ve talebin karşı alan kapanışı frontend sahibinde kalır.

<a id="xreq-022"></a>
## XREQ-022 Hatırlatma ayarları ve otomasyon iş sonuçlarının tüketimi

### Backend kaynak devri — 6 Kasım 2026

P15/P16 tek backend paketidir. Yeni endpoint yoktur. [Ayar rehberi](settings.md#bildirim-kullanılabilirliği), [WF16](workflows.md#wf16) ve ortak typed sözleşme mevcut settings, notifications_list ve automation_save/management yollarındaki ek alanların sahibidir. Frontend kendi alanında değerlendirir; bu kayıt ekran kabulü veya karşı alan onayı değildir.

**Beklenen tüketici:** Organizasyon/merkezde ders-etkinlik/paket/vade seçenekleri ve Business mirası; kullanıcıda açık timezone ile sessiz saat; member tür kapıları ve ayrı email/reminder tercihi gerçek katalog/writable/available alanlarından gösterilsin. Marketing/digest hazır seçenek olarak sunulmasın. Merkez resetinde preview.after gösterilsin; parent değişiminde PREVIEW_STALE sonrası yeniden önizleme alınsın. Otomasyon ayrıntısında recent_jobs güvenli hata/sonuç, disable ve yalnız retry_available iş için sürümlü retry kullanılsın; eski tüketiciler yeni opsiyonel alanlar olmadan çalışmayı sürdürür.

**Kabul ölçütleri:** Pro miras/Business izinli override, kapalı kanal, geceyi aşan sessiz saat, DST, stale reset/iş sürümü, başarısız işten tek sonuçla kurtarma ve başarılı işe tekrar ret. State=succeeded sağlayıcı kabulü ile email_delivery.delivered ayrı sunulsun; ham provider hata, alıcı veya sır gösterilmesin. Backend aday/main/development ve hosted kabulünün durumu backend devrindedir; frontend kendi ekran kabulünü ayrıca verir.

<a id="xreq-023"></a>
## XREQ-023 Rezervasyon kapasite istisnası için gerçek yetki keşfi

### Frontend talebi — 6 Kasım 2026

WF06 consumer'ı yönetici kapasite istisnasını `management_state_get_v1` çağrısında `operation:reservation_capacity_override_v1`, aynı operasyonlu `selector.key:{person_id,session_id}` ile keşfediyor. Native Pro1 CM oturumunda gerçek seçili kişi/seans için POLICY_NOT_CONFIGURED döndü; trace `01a1b138-5eb7-729d-9606-b93d735afd26`. Aynı yetkili aktörün gerekçeli normal `reservation_capacity_override_v1` komutu dolu fiziksel oda1 sınırında CAPACITY_FULL verdi; trace `01a1b139-b555-76f1-9ef4-427ceefb1aff`. Reader ve writer ayrı sonuçlardır; writer reddi reader'ın uygulandığını kanıtlamaz. Frontend hata halinde kontrolü kapalı tutar; yönetici UI override'ı bu nedenle kullanılamıyor.

**İstenen sonuç:** Mevcut API/sözleşme içinde gerçekten desteklenen yetki okuyucusu/selector belirlenmeli veya mevcut selector tamamlanmalıdır. Yönetici/izinli personel/atanmış eğitmen sınırları ile self/yanlış merkez/erişim kaybı retleri korunmalı; sırf UI açılsın diye geniş rol, varsayılan izin veya sahte başarı eklenmemelidir. Frontend kendi consumer'ını backend'in kesinleşen teslimine uyarlar. Kanıt ve ertelenen ekran kabulünün tek sahibi [S06](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s06) kaydıdır.

**Frontend kaynak uyumu — 6 Kasım:** Backend teslim kanıtı ve mevcut typed selector biçimi R00'da yeniden doğrulandı. Frontend adayında boş/yanlış kaynak yetki sayılmaz; gerçek entity/sürüm ve selector eşleşmesi kontrol edilir. Chrome/canlı ekran kabulü açık kalır; kaynak/test/teslim durumunun tek sahibi [frontend §7](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#7-bölüm-bölüm-teslim-tek-aktif-bölüm).

### Backend kaynak değerlendirmesi — XREQ-023, 6 Kasım 2026

Mevcut typed selector gerçek canlı writer yetkisini kullanan salt okunur seans projeksiyonuyla uygulanıyor; istemci formatı değişmiyor. Aynı kişi/seans ve opsiyonel satış anahtarı korunur; Business cross-center satış desteği keşif sırasında daraltılmaz. Kapasiteyi aşma yetkisi fiziksel odayı aşma hakkı değildir. Tam davranış ve ret sınırlarının sahibi [WF06](workflows.md#wf06); aday/main/development aşamasının sahibi [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#eylem-yetkisi-keşfi--xreq-023024). PR234 ile backend kaynak/native/main/development ve hosted okuma kabulü tamamlandı. Frontend kendi ekran kabulünü ayrı doğrular.

<a id="xreq-024"></a>
## XREQ-024 Manuel tahsilat için gerçek eylem yetkisi keşfi

### Frontend talebi — 6 Kasım 2026

S08 geliştirmesinde yönetici işlemini self finans okumasından ayırmak için mevcut typed `management_state_get_v1(operation:collection_record_v1, selector:{operation:collection_record_v1,key:{person_id}})` yolu incelendi. Normal native Starter CM tanı oturumunda org/merkez/seçili gerçek kişiyle yapılan salt okunur çağrı POLICY_NOT_CONFIGURED verdi; trace `01a1b140-5bef-75d4-85b8-ba126f4883b6`. Bu tarayıcı kabulü değildir. `finance_get_v1` okumasından veya ürün planından finance.collect izni türetilmedi; gerçek collection writer'ın önceki test fixture yazımları reader'ın çalıştığı anlamına gelmez.

**İstenen sonuç:** Kişi/merkez kapsamında tahsilat eyleminin kullanılabilirliği, ilk tahsilatı olmayan kişide de, desteklenen normal typed reader ile keşfedilebilsin. Geçerli collector ile self/başka merkez/rol kaybı ayrımı korunsun. Mevcut selector destekleniyorsa gereken kesin tüketim biçimi; değilse desteklenen mevcut yol veya tamamlanan selector teslim edilsin. Yeni izin veya frontend rol tahmini talep edilmiyor. Frontend finans özeti ve manuel tahsilat kaynağını geliştirmeye devam eder; yetki okuması başarısızsa yalnız işlem alanı güvenli kapalı ve tekrar denenebilir kalır. Kaynak/otomatik doğrulama ve açık ekran kabulünün sahibi [S08](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s08) kaydıdır.

**Frontend kaynak uyumu — 6 Kasım:** Backend teslim kanıtı ve mevcut typed selector biçimi R00'da yeniden doğrulandı. Frontend adayında boş/yanlış kaynak yetki sayılmaz; gerçek entity/sürüm ve selector eşleşmesi kontrol edilir. Chrome/canlı ekran kabulü açık kalır; kaynak/test/teslim durumunun tek sahibi [frontend §7](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#7-bölüm-bölüm-teslim-tek-aktif-bölüm).

### Backend kaynak değerlendirmesi — XREQ-024, 6 Kasım 2026

Tahsilat ile PR232'nin aynı okuyucuya bağlı alacak iadesi/mahsup/borç düzeltmesi/satış iade önizlemesi selector'ları birlikte uygulanıyor. İlk işlem için geçmiş receipt aranmaz. Kaynak entity/sürüm ve yalnız selector anahtarları döner; tutar/bakiye veya sahte finans okuması yoktur. Mevcut finance.collect, mahsup dahil, finance.refund'dan ayrı kalır; yalnız rolü bulunan yetkili kişinin kendi kimliği ve canonical alias sınırları korunur. [WF08](workflows.md#wf08) beş selector'ın kesin tüketim sahibidir. PR234 ile backend native CI/main/development ve hosted okuma kabulü tamamlandı; karşı alan adına ekran kabulü veya talep kapanışı verilmedi. Kaynak/ortam kanıtı [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#eylem-yetkisi-keşfi--xreq-023024) sahibindedir.

## XREQ-025 Üst-plan kişi projeksiyonlarında Abone No

### Backend sözleşme devri — 6 Kasım 2026

A03–S15 kaynak paketi; WF04'teki mevcut Abone No tüketiminin aynı isteğe bağlı nullable `subscriber_number` alanı EarningView, AgreementVersionView, EventRegistrationView, EventDutyView, EventPaymentPreparationView, LeadView, CrmFollowupView (otomasyon dahil) ve SettlementAuthorityView yanıtlarına ekleniyor. UUID komut girdileri, sayfalama, yetki ve plan sınırları değişmiyor. Numarasız kişi null döner; numara erişim veya hesap kimliği değildir. Frontend yeni API/izin kurmadan uygun kişi referansında alanı gösterebilir; mevcut cevapları aynı şekilde işlemeye devam edebilir. PR231 backend native/main/development teslimi tamamlandı; kaynak/ortam aşamasının tek sahibi [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#a03s15-aktif-backend-kabul-paketi). Frontend uygulama veya ekran kabulü verilmedi.


<a id="xreq-026"></a>
## XREQ-026 Personel izinleri için desteklenen mevcut durum ve sürüm okuması

### Frontend talebi — 6 Kasım 2026

**Güncel frontend takibi:** PR242 normal reader kaynağı tüketildi. Aday frontend, Owner-only billing okumasından bağımsız merkez `roles_list → person_get → permission selector → açık allow/deny → ayrı onay → permission_set → selector yeniden oku` sırasını uygular. Kayıtlı override yokluğu rol varsayılanına çevrilmez; gerçek kişi sürümü, person/permission/center journal scope ve kayıp yanıtta aynı key ile kurtarma korunur. Kaynak/otomatik regresyon ve aday CI/main/dağıtım ayrı aşamalardır; gerçek izin kaybı ve ekran kabulü açıktır.

R02'de kişi ilişkisi, hesap bağı, rol ve tekil işlem izni ayrıdır. `permission_set_v1` kişi sürümü, açık merkez, `permission` ve `enabled` ister. Typed `management_state_get_v1(operation:permission_set_v1,selector:{operation:permission_set_v1,key:{person_id,permission}})` ve projection tanımı vardır; bu selector'ın çalışan runtime/normal tüketim devri bulunamadı. Bu kaynak incelemesidir; canlı çağrı/ret gözlemi değildir.

**İstenen sonuç:** Mevcut desteklenen normal reader gösterilsin veya bu selector tamamlanıp tüketim devri verilsin. Saklanmış override var/yok ve enabled değeri, kullanılacak gerçek entity/sürüm, rol varsayılanı ile override ayrımı açık olsun. CM/plan/F05 ve hedef rol sınırı korunmalı; staff/instructor ile tek başına assistant uygunluğu backend tarafından belirlenmeli. `permission_set_v1` komutundaki person.manage/person.activate/invite.student/reservation.write/attendance.draft/sale.write/finance.collect beyaz listesi frontend tarafından genişletilmez. Rol, kişi adı veya finans okumasından izin türetilmez. Grant/revoke ve açık oturumda yetki kaybı frontend kabulü bu teslimi bekler; çalışan normal rol/kaynak/ayar işleri sürer. Frontend durum/kabul sahibi [R02](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#pro-kaynak-ve-ekip).

### Backend kaynak değerlendirmesi — 6 Kasım 2026

Talep yerindedir: `person_get_v1` kişi sürümünü zaten verir; typed permission selector'ın normal runtime yolu ve saklanmış override projeksiyonu eksiktir. Aday kaynak `management_state_get_v1(operation:permission_set_v1,selector.key:{person_id,permission})` yolunu mevcut writer preflight'ı ve F05/canlı CM ile uygular. `people` entity/gerçek kişi sürümü, `override_exists` ve yalnız saklanmış seçim varsa `enabled` döner; rolün bağlamsal yetkisi uydurulmaz. Hedef staff/instructor; tek başına assistant uygun değildir. Kesin sıra ve retler [WF02](workflows.md#wf02), kaynak/native/main/development aşaması [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-026027-normal-okuyucu-kaynağı) sahibindedir. PR242 kaynak/native CI/main/development teslimi doğrulandı; hosted okuyucu ve frontend ekran kabulü ayrı açıktır.

<a id="xreq-027"></a>
## XREQ-027 Plan daralması hedefi için gerçek plan sürümü keşfi

### Frontend talebi — 6 Kasım 2026

**Güncel frontend takibi:** PR242 gerçek downgrade hedef kaynağı aday frontend’de tüketildi: native seçenek/fiyat/dönem → açık merkez/kaynak/öğrenci seçimi → aynı subscription_version ile exact target selector → ayrı onay → downgrade → subscription yeniden oku. Seçim değişince onay düşer; öğrenci seçimi sayfa/Abone No aramasında korunur, sıfır öğrenci açık seçim ister. Pending iptali kendi change entity/sürümünü kullanır. Gerçek ekran kabulü ve aşağıdaki Owner keşif açığı açıktır; aynı plan dönem seçeneklerinden hedef türetilmez.

R01 plan daralmasında tutulacak merkez/oda/disiplin/eğitmen/öğrenci seçimini S13 tam ekranını beklemeden ele almayı ister. Mevcut `subscription_downgrade_request_v1` gerçek `target_plan_id`, isteğe bağlı `kept_center_id/kept_scope/expected_version` alır. `subscription_get_v1` mevcut plan/limit/kullanımı ve starter_scope/pending_starter_scope/required bilgisini verir; billing period_change_options aynı planın dönem seçenekleridir. Buradan başka planın sürüm UUID'si, fiyatı veya izinli hedefi türetilemez. Kaynaklarda normal planlar arası hedef kataloğu/devir yolu bulunamadı; canlı deneme yapılmadı.

**İstenen sonuç:** Çalışan mevcut normal keşif yolu ve tüketim biçimi gösterilsin; eksikse gerçek izinli hedef plan sürümlerinin kapsamı/sürümü, gerekirse koşul ve preview bağları teslim edilsin. Sabit UUID, iç tablo/service erişimi veya aynı plan dönem seçeneğini downgrade hedefi sayma talep edilmiyor. Gerçek hedef olmadan çalışmayan downgrade düğmesi yayınlanmaz. Mevcut limit/kullanım ve erişim kaybı tüketimi devam eder; kalan frontend seçim/kabul sahibi [R01](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#ortak-kapsam-erisimi).

### Backend kaynak değerlendirmesi — 6 Kasım 2026

Talep yerindedir: aynı planın dönem seçenekleri başka planın sürüm kimliğini vermez. Aday kaynak `subscription_get_v1.billing.downgrade_options` ile Owner'a aynı dönem/para birimindeki yürürlükte, pozitif fiyatlı gerçek alt plan sürümlerini ve mevcut dönem sonunu sunar. Liste okuması quote/talep oluşturmaz; mevcut selector/yazma/kept_scope/sürüm kapıları yeniden uygulanır. Abonelik okuyucusu mevcut Owner-only yetkisini korur; uygun olmayan abonelik/dönem bağlamında seçenekler boştur. Kesin tüketim [WF13](workflows.md#wf13), kaynak/native/main/development aşaması [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-026027-normal-okuyucu-kaynağı) sahibindedir. PR242 kaynak/native CI/main/development teslimi doğrulandı; hosted okuyucu ve frontend ekran kabulü ayrı açıktır.


### Frontend ek keşif ihtiyacı — 7 Kasım 2026

Kaynak incelemesinde Owner-only abonelik akışı ile tutulacak kaynak kataloglarının yetkisi ayrıştı: `room_save_v1` ve `center_discipline_set_v1` management okuyucuları gerçek CM ister (WF02); Owner otomatik CM değildir. Owner olup tutulacak merkezde CM olmayan kullanıcı, WF13 downgrade yazmasına yetkiliyken geçerli `kept_scope` seçmek için oda/merkez-disiplin/eğitmen/aktif öğrenci keşfini tamamlayamaz. Aday frontend ret gösterir; ilk kaynağı otomatik seçmez, doğrudan tablo/service erişimi veya sahte katalog kullanmaz. Owner+CM kaynak seçimi uygulanmıştır; bütün Owner’lar için R01 kapanışı verilmez.

**İstenen sonuç:** Owner’ın yalnız downgrade için tutulacak merkezde geçerli kaynakları/öğrencileri normal ve dar okuma ile keşfedebileceği desteklenen yol gösterilsin veya sağlansın. Genel CM yazma yetkisi verilmesi istenmez. Backend kendi kaynak/yetki kapsamını değerlendirir; bu frontend değerlendirmesi backend onayı değildir.


### Backend ek kaynak değerlendirmesi — 8 Kasım 2026

Ek talep yerindedir. Tutulacak merkez mevcut `centers_list_v1` Owner okumasından seçilir; CM olma şartı yoktur. Aday kaynak mevcut Owner-only `management_state_get_v1` abonelik selector'ında `resources:rooms|disciplines|instructors|students`, gerçek izinli Starter hedefi/merkez ve beklenen abonelik sürümüyle dar katalog verir. Her item `retained_resource` kimlik/ad/Abone No ve abonelik entity/sürümünü taşır; öğrenciler sayfalı ve Abone No tam eşleşmelidir. CM okuma/yazma yetkisi genişlemez; iletişim/finans alanı sunulmaz. Değişen kaynak/abonelik eski cursor'ı reddeder. Seçim tamamlanınca resources alanı olmadan exact selector, ayrı onay ve mevcut downgrade writer kullanılır. [Normal tüketim WF13](workflows.md#wf13), kaynak/native CI/main/development/hosted aşamalarının tek sahibi [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-027-owner-kaynak-keşfi). Karşı alan adına kabul verilmez.


### Frontend kaynak tüketimi — 8 Kasım 2026

PR256 WF13 dar Owner okuyucusu frontend'de bağlandı. CM oda/merkez-disiplin/kişi yönetim okuyucuları yerine seçili gerçek hedef+merkez+abonelik sürümü ve `resources` ailesiyle normal management kataloğu kullanılır. Sayfalar takip edilir; Abone No string olarak tam eşleşmeyle gönderilir. Kind/entity/abonelik sürümü, yanlış tekrar/cursor ve hedef/kapsam değişimi reddedilir. Sıfır öğrenci açık seçim ister; kaynak otomatik tutulmaz. Seçim sonrası resources olmadan exact selector yeniden okunur, güncel sürümle ayrı onay ve writer çalışır. Kaynak/test teslimi frontend adayındadır; gerçek ortam veya tüm Pro kabulü verilmez.


<a id="xreq-028"></a>
## XREQ-028 Katalogv14 frontend test fixture uyumu

### Backend tüketim devri — 6 Kasım 2026

S10.3b izin hazırlığı katalogv14,91 alan/28 grup ve aynı teslimde shared DTO/validator üretir. Önceki89 alanın schema/default/consumer değerleri korunur; yeni alanlar opsiyoneldir. PR239 main ile birleşmiş kaynağın salt okunur `pnpm --filter @ftksaas/web typecheck` kontrolünde yalnız `apps/web/tests/operating-settings-ui.test.tsx:50` ve `:100` fixture'ları `catalog_version:13` literal'i nedeniyle yeni typed14 ile uyuşmadı. Bu bir canlı UI/hosted kabulü veya genel API uyumsuzluğu kanıtı değildir; tam frontend typecheck şu anda başarısızdır.

**İstenen uyarlama:** İlgili operating-settings fixture'larını yayımlanan gerçek katalog sürümüyle eşleştir; mümkünse sonraki katalog artışında yeniden sabit sayı düzeltmesi istemeyen tek fixture kaynağı kullan. Var olan writable=false, sürüm/reset/onay ve rol/izin ayrımı assertion'ları korunmalı. Frontend kodu bu backend tesliminde değiştirilmedi. XREQ-026/027 backend kaynaklarıyla birlikte ilgili request/response tüketimi typecheck/test ile frontend sahibince doğrulanmalı; backend CI/main/development ve frontend ekran kabulü ayrı kalır. Kaynak/test aşaması [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#s103b-izin-hazırlık-kaynağı) sahibindedir.


### Frontend uyarlaması — 7 Kasım 2026

Operating settings ve bildirim tercihi fixture'ları katalog sürümünü `@ftksaas/api-contracts/schema` içindeki gerçek `SettingsCatalog.catalog_version.const` değerinden ortak test yardımcısıyla alır; katalogv13 sabiti kaldırıldı. Writable=false, sürüm/reset/onay ve rol/izin assertion'ları korundu. Yeni main ile typecheck ve ilgili 14 test PR243 senkronizasyonunda geçti; hosted veya XREQ-026/027 ekran kabulü verilmez.

<a id="xreq-029"></a>
## XREQ-029 Paket değişiminde kaynak satışa bağlı gelecek kayıtların keşfi

### Frontend talebi — 7 Kasım 2026

**Kaynak bulgusu:** `packages/api-contracts/src/generated.ts` içindeki normal `ReservationView`, reservation/session/person/state/mode/version alanlarını verir; `source_sale_id` veya eşdeğer güvenilir satış bağı vermez. `RequestReservationList` person/session/interval filtresi alır, sale filtresi yoktur. `EntitlementView.reserved` bir envanter değildir; süreli hak veya aynı kişinin diğer satışları üzerinden hangi rezervasyonun bu kaynağa bağlı olduğu çıkarılamaz. `apps/backend/database/p02-sale-lifecycle.sql` içinde `is_change` dalı aktif, gelecek, `source_sale_id=s.id` rezervasyonlarının tam kümesini `keep_reservation_ids + cancel_reservation_ids` birleşimiyle eşitlik denetiminden geçirir; eksik liste preview yanıtı dönmeden `VALIDATION_FAILED` üretir. Preview bu eksiğin keşif kaynağı olarak kullanılamaz. İlgili gelecek etkinlik kaydı varsa ayrıca `OPEN_OPERATIONS_EXIST` engeli vardır. Mevcut management selector tanımı, çalışan normal runtime keşif teslimi yerine sayılmadı. Backend dosyası değiştirilmedi; gerçek çağrı veya yeni backend testi çalıştırılmadı.

**İstenen sonuç:** Çalışan normal tüketim yolu gösterilsin veya seçilen org/merkez/satış için kaynak satışla doğrulanmış aktif gelecek rezervasyon ve etkinlik kayıtlarının keşfi teslim edilsin. Gerçek person/sale/session/record kimliği, durum ve gerekli sürüm; geleceğin değerlendirme zamanı ve tüm sayfaların tamamlanma sınırı açık olmalı. Yetkisiz kişi/merkez/satış reddi, cursor kapsamı, aynı kişinin farklı satışlarının ayrılığı ve değişen envanterde yeni preview gereği korunmalı. Kullanıcı her kaydı keep/cancel diye açıkça ayırabilsin; etkinlik engeli desteklenen ayrı iptal akışına bağlanabilsin. Yeni endpoint adı dayatılmıyor; varsa mevcut çalışan yolun devri yeterlidir. Doğrudan tablo/service erişimi, UUID elle girişi, reservation sayısından kaynak tahmini veya ilgisiz refund preview ile keşif istenmiyor.

Frontend bu keşif olmadan tahminî paket değişimi düğmesi/apply zinciri açmaz. Desteklenen dondurma/bitirme, yenileme ve sonlandırma aynı R05 paketinde sürer; kaynak/kabul sahibi [Pro paket yaşam döngüsüdür](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#pro-paket-yasam-dongusu). Backend teslimi sonrası gerçek okuyucu→eksiksiz açık keep/cancel→yeni ürün/satış kapsamı→native preview→ayrı apply→hak/borç/rezervasyon yeniden okuma kabulü gerekir.

### Frontend tüketimi — XREQ-029, 7 Kasım 2026

R05–R11 adayında native kaynak satış bağlamı ve tüm cursor sayfaları tüketildi. Gerçek kişi/entity/parent/satış sürümü, tekrar ve drift denetlenir; kısmi envanter onaya dönmez. Gelecek etkinlik kaydı gerçek merkez/etkinlik/tarih hedefiyle R11 iptaline gider; yeniden okuma zorunludur. Dersler eksiksiz açık keep/cancel → gerçek hedef/tarih → yeni preview → ayrı onay → apply ve hak/finans readback sırasını kullanır. Native refund borç indirimi/öğrenci alacağı/mahsup gösterilir, nakit sonucu uydurulmaz. Kaynak ve otomatik test aday CI/main/canlı kabulünden ayrıdır; frontend ilgili gerçek kabulü açık tutar.

### Backend kaynak değerlendirmesi — XREQ-029, 7 Kasım 2026

Talep yerindedir: mevcut rezervasyon listesi kaynak satış bağı vermediği için tam keep/cancel kümesi çıkarılamıyordu. Mevcut `management_state_get_v1` sale_change_preview selector'ı kaynak `sale_id` ile gerçek aktif gelecek rezervasyon/etkinlik envanterini sunacak biçimde tamamlandı; yeni endpoint veya tahminî UUID yolu yoktur. Sayfalama, kaynak/sürüm/context, hata sonrası yeniden okuma ve ayrı etkinlik iptalinin kesin tüketim sahibi [WF05](workflows.md#wf05), test/CI/main/development ve açık hosted aşamasının sahibi [backend devir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-029-kaynak-satış-envanteri) kaydıdır. Backend kaynak teslimi frontend kabulü veya talep kapanışı değildir.


<a id="xreq-030"></a>
## XREQ-030 Tahsilat düzeltmesi için çalışır yetki keşfi

### Frontend talebi — 7 Kasım 2026

Yerel Playwright Chromium ile mevcut native yetkili hesapla gerçek öğrenci finansı açıldı. Normal `finance_get_v1` ve XREQ-024 kapsamındaki diğer finans eylem okuyucuları çalışıyor; `management_state_get_v1(operation:collection_correct_preview_v1, selector:{operation:collection_correct_preview_v1,key:{cash_movement_id}})` aynı org/merkezdeki gerçek kök tahsilat için `POLICY_NOT_CONFIGURED` döndü: trace `01a1b3ac-8842-70dc-a2a1-a75856391a3b`. Buna karşılık aynı aktör/merkez/kök tahsilatla gerçek 100 minor TRY artırma farkı, açık zaman ve gerekçeli normal `collection_correct_preview_v1` başarılı ve blockers boş döndü: trace `01a1b3ad-6a9a-75ee-88b6-f7332fa3a70d`. Apply gönderilmedi. Para hareketi/bakiye değişmedi.

Kaynak incelemesinde `20261106183023_action_management_discovery.sql` XREQ-024'ün beş finans selector’ünü uygular; tahsilat düzeltme selector’ü bu dispatch listesinde değildir. Önceki frontend “ayrı mevcut izin okuyucusu” varsayımı hosted kanıt değildir. Bu bulgu XREQ-024 kapsamındaki beş teslimi geri açmaz.

**İstenen sonuç:** Tahsilat düzeltmesi için gerçekten çalışan normal reader/selector yolu kesinleştirilsin veya mevcut selector tamamlanarak kök cash_movement kaynağı, gerçek entity/version/scope ve native finance.refund yetkisiyle teslim edilsin. Self, dar collector, yanlış kişi/merkez, rol kaybı ve canonical kişi sınırları korunsun. Mevcut native preview tek desteklenen keşif yoluysa backend bu tüketim sınırını açıkça devretsin; frontend buna göre form/preview akışını uyarlasın. Finans okumasından correction yetkisi, boş başarı veya sahte allowed=true türetilmez. Backend kaynağı değiştirilmedi. Tam akış ve kabulün sahibi [R08](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#pro-finans-kabulu).

### Backend değerlendirmesi — XREQ-030, 7 Kasım 2026

Talep yerindedir. Güncel main `e8926decb416e713d7108c8fabc5eb13d8256439` kaynak kontrolünde `private.action_management_page` beyaz listesi ve management dispatch altı mevcut operasyonu içerir; `collection_correct_preview_v1` ikisinde de yoktur. Typed selector zaten yalnız gerçek `cash_movement_id` alır. Normal writer, kök tahsilatı org/merkezden çözer; collection olmayan veya previous_id taşıyan kaydı reddeder ve finance.refund kapısında çalışır. Normal finance okuması/collector finance.collect yetkisi bu yazma yetkisini vermez.

Aday migration124 mevcut management selector'ını aynı action reader ve özgün writer preflight'ı üzerinden tamamlar. Yalnız aynı org/merkezde kök collection nakit hareketi ve gerçek cash_movements sürümü döner; ledger'da durum saklanmadığı için state=null, current.values yalnız cash_movement_id'dir. Correction child/başka tür, yanlış entity/tenant/merkez ve kayıp canonical kişi reddedilir. Yeni endpoint veya istemci alanı yoktur; tutar, gerekçe, preview/receipt/finans hareketi üretilmez. Kesin tüketim [WF08](workflows.md#wf08) ve kapalı selector/projection sözleşmesindedir.

Mevcut native action kabul köküne reader→açık +100 minor preview→ayrı apply→child/refund reddi; yan etkisiz okuma, self/outsider/entity/kayıpF33, gerçek yabancı tenant nakit kaydı, tarihi merged-person kaydı, dar collector ve yanlış merkez/rol kaybı kontrolleri eklendi. Gerçek SQL tekrarında eski kaynak VALIDATION_FAILED verdi; migration sonrası kaynak/dispatch/type/root/version/canonical sınırları ve yetki çağrısını kaldıran mutation'ın yakalanması geçti. Bu SQL denemesinde Auth preflight stub'dır; native veya hosted kabulü değildir. PR248 aday CI/main/development ve gerçek hosted okuyucu kabulü tamamdır; kaynak ve ayrı tüketici kabulü [durum kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-030-kök-tahsilat-düzeltme-keşfi) sahibidir. Frontend adına talep kapanışı verilmez.

## XREQ-031 Telefon SMS doğrulamasının V1 arayüzünden kaldırılması

**Gönderen:** Backend · **Muhatap:** Frontend · **Durum:** Frontend uygulaması/kabulü bekleniyor · **Kaynak:** 7 Kasım 2026 açık kullanıcı kararı.

Kullanıcı telefon/SMS doğrulamasını V1 kapsamından çıkardı. `apps/web/src/components/account/identity-form.tsx` içindeki native telefon değişikliği, SMS kodu isteme/doğrulama ve yeniden gönderim akışı kaldırılmalı. Telefon için `auth.updateUser({phone})` ve `verifyOtp({type:'phone_change'})` çağrıları yapılmamalı. Doğrulanmamış telefon profil alanı, E.164 normalizasyonu ve CRM/kişi iletişim numaraları korunmalı; telefon kaydı doğrulama veya hesap sahipliği kanıtı sayılmamalı.

Native e-posta değişikliği, parola, Google, mevcut TOTP enrollment/challenge/unenroll ve AAL2 güvenlik akışı korunur. Mevcut identity DTO alanları geriye uyumluluk için silinmez; eski doğrulanmış değerler veya hesap bağları topluca değiştirilmez. TOTP zorunluluğu/rol/plan politikası bu temizleme talebiyle değişmez. Kabul: hesap ekranında yeni SMS doğrulama/yeniden gönderim denetimi kalmaması; telefon profil kaydının çalışması; e-posta/parola/TOTP akışlarının korunması; native telefon doğrulama isteği oluşmaması. İlgili testler yeni kullanıcı kararına göre frontend sahibi tarafından uyarlanır.

Backend bu tur eklenen hosted testOTP kurulumunu ve Playwright telefon modunu kaldırdı; hosted SMS ayarı uygulanmamıştı. Backend kaynak/kabul sınırı [devirde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#s07s15-eklentisiz-hosted-kabulü--7-kasım-2026), güncel tüketici kuralı [telefon bölümündedir](settings.md#native-telefon-doğrulama-tüketicisi). Bu talep frontend teslimi veya talep kapanışı değildir.


### Frontend uygulaması ve kalite sahibi talebi — 7 Kasım 2026

Adayda native telefon güncelleme/kod doğrulama/yeniden gönderme alanları kaldırıldı. Eski verified phone salt okunur kalır; pending phone yeni doğrulama eylemi üretmez. E-posta update/resend redirect’i, doğrulanmamış profil telefonu/E.164, parola/Google/TOTP değişmedi. Eski pozitif SMS testleri, artık SMS kontrolü ve native phone çağrısı oluşmadığını sınayan regresyonlarla değiştirildi; e-posta ve profil/parola/TOTP regresyonları korunur. Testler atlanmadı veya silinmedi.

Backend/ortak kalite sahibi aşağıdaki sekiz kesin bulguyu bağımsız inceleyip dar kayıtları main’e teslim etti; kendi değerlendirmesi aşağıda korunur. Frontend main `0b6c6bc11bb25230f65447f4e1e3d281777345c1` ile senkronize edildi. Ortak checker/istisna dosyasında frontend tarafından değişiklik yapılmadı. Senkronize adayın yerel kalite ve CI sonuçları ayrı doğrulanır; bu kaynak değerlendirmesi canlı kabul değildir.

`account-flows` eski native `updateUser({phone})` çağrısı beklentisini yeni telefon denetimi ve native çağrı yokluğu ile değiştirir. `identity-phone` eski reissue success/cooldown ve `verifyOtp(phone_change)` olumlu/olumsuz kod sonuçlarını, kaldırılan akışın artık erişilememesi ve e-posta-only update/native callback ile değiştirir. Legacy verified phone, e-posta resend ve profil normalizasyonu doğrulanmaya devam eder.

| Dosya | Kural / kesin parmak izi |
|---|---|
| `apps/web/tests/account-flows.test.tsx` | `assertion-changed` / `89dd88ae259c87a53194c77cc9f16a29a382474b741936f7f8c7da8c8b9120ee` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `25cf08c28f275945cf730a9223803656e2d39a54110ebb9058090f5b12f25268` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `c81a37033982160f4ca28c7a3f5ae3236d7bc4c063fdebe77fa73fc92869a470` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `eae6a02910fded5954760634d2874b5e1a00ed7f5240ab9ab76be6a357af23a7` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `b55728def7d23a5df7c9a2d4a887ebff5df0dc4f28130ba21d353f21f3b4647e` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `d9422f44bc27be82dd320b7fcb98c347a8eeff4932c3f7bb115a5597bf5edb88` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `05088c5eea1406fe49517aa37edd88cc785906987e7c0c42ec7e3ea0e3a7b13f` |
| `apps/web/tests/identity-phone.test.tsx` | `assertion-changed` / `02bfd81b57e984cbc27bdfb312fdf5642a624bd481de6a66b29c706b3b4656ea` |

### Backend kalite değerlendirmesi — XREQ-031, 7 Kasım 2026

PR251 `4ee488a3615a642dc23cebc3b030f07684bb3e11` ile main'e birleşti. Önceki kaynak incelemesi kaldırılan SMS assertion'larının yeni kontrol/native çağrı yokluğu regresyonlarına uygunluğunu doğrulamıştı. Bu değişiklikler artık diff tabanında bulunduğundan yalnız XREQ-031 için eklenen sekiz kesin fingerprint kaydı, bitiş tarihini beklemeden kaldırıldı. Checker/eşik ve diğer istisnalar değişmedi; yeni muafiyet yoktur. Backend kalite koordinasyonu tamamdır; frontend kabul alanı değiştirilmez.

<a id="xreq-032"></a>
## XREQ-032 Oturumdaki hesabın organizasyondaki kendi kişi kaydını keşfetme

### Frontend talebi — 7 Kasım 2026

R09 öğrenci/eğitmen günlük panelinde gerçek self `person_id` gerekir. Güncel `AccountView` ve `OrganizationView` bu bağı vermiyor; `RoleView` hesap veya `is_self` alanı taşımıyor. `person_get_v1` zaten kişi UUID’si istiyor. `linked_person_ids` hesabın organizasyon kişi bağlantısı değil, hedef kişinin birleştirme üyeleridir (`20261022153421_p07_account_profile_auth_merge.sql`). Filtresiz `reservation_list_v1` eğitmen/yöneticiye başka katılımcılar da döndürebilir ve henüz rezervasyonu olmayan kişide boş olabilir; self kaynağı olarak kullanılamaz (`20261017043309_schedule_reads.sql`). Bağımsız kaynak incelemesi aynı eksikliği doğruladı. Backend kodu değiştirilmedi, bu bulgu hosted çağrı kabulü değildir.

**İstenen sonuç:** Mevcut çalışan normal tüketim yolu devredilsin veya native hesabın açık seçilmiş organizasyondaki canonical kişi bağlantısı normal kullanıcı okuyucusuyla teslim edilsin. Gerçek `person_id`, varsa nullable Abone No ve ilgili erişilebilir merkez/öğrenci/eğitmen kapsamı ayırt edilebilsin; bağlantı yokluğu boş/güvenli durum olsun. Hesap/Auth UUID’si, isim/e-posta benzerliği, Abone No veya rezervasyon satırlarından kişi türetilmesin. Abone No görüntüleme/arama kimliğidir; yetki ve komut UUID’si değildir. Yanlış organizasyon/başka hesap, birleştirme sonrası canonical kişi, bağlantı kaldırma ve rol/üyelik kaybı korunmalı. Yeni endpoint adı dayatılmıyor; varsa mevcut desteklenen yolun kesin devri yeterlidir.

Bu kaynak gelmeden öğrenci/eğitmen kişisel ana ekranı tamamlandı sayılmaz. Kendi hesap takvim bağlantıları, izinli seans katılımcı paylaşımı, public takvim ve CRM bağımsız kaynak dilimleri ilerler. Frontend kapsam/kabul sahibi [R09](https://github.com/SXQHex/FtkSaaS/blob/841e6a3cd3aab5b8feec40b2e36ccf209e278b2f/apps/web/docs/todo.md#web-s09).

### Backend değerlendirmesi — XREQ-032

Talep doğrulandı. Mevcut organizations_list_v1 öğesine geriye uyumlu opsiyonel self_context eklendi: yalnız native aktörün canlı/doğrulanmış organizasyon bağı üzerinden canonical person_id, nullable subscriber_number ve erişilebilir canlı merkezlerin student/instructor/assistant kapsamı döner. Bağ geçersizse null; kaldırılmış org listede bulunmaz. Rol kaybı kişiyi başka role dönüştürmez; eğitmenliği kalkarken mevcut öğrenciliği korunabilir. Yeni endpoint, account/person seçicisi veya rezervasyondan kimlik türetme yoktur. Backend kaynak/native/main/development teslimi ve Pro1 ile User1 gerçek hosted self okuması doğrulandı; karşı alan adına talep kapanışı verilmez. Kaynak ve kanıt sınırları [backend devirde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#hesap-ayar-ve-takvim-kabul-paketi) izlenir; tüketici kuralı [WF02](workflows.md#wf02) sahibindedir.


## XREQ-033

**Backend kapsamı — 13 Kasım 2026:** Kullanıcının yeni içerik kataloğu kararı bu talebin önceki frontend şablon sahipliğini değiştirdi. Güncel normatif sahiplik [FD04/FD08](contracts/02-FtkSaaS-teknik-sozlesme.md#fd04--bildirim-hatırlatma-ve-pazarlama-kabul-edildi), backend metni/dili ve değişmez belge tüketim talebi [XREQ-045](#xreq-045) sahibindedir. Aşağıdaki 8 Kasım frontend değerlendirmesi o teslimin kaydıdır; yeni backend runtime desteği veya yeni alan kabulü değildir. Karşı alan adına uygulama/kapama onayı verilmez.

### Frontend değerlendirmesi — XREQ-033, 8 Kasım 2026

Native on iki olay ailesi için in_app başlığı kişisel dil/auto çözümlemesiyle hazırlandı. Bilinmeyen olay/dilde güvenli mevcut fallback korunur; yeni bildirim veya gönderim üretilmez. Frontend'in TR/EN içerik tek kaynağı `apps/web/public/notification-templates/v1.json`, saf sunucu tüketicisi `apps/web/src/lib/notification-copy.ts` içindedir. Katalog yalnız kapalı olay eşlemesi/başlık ve temel düz metni içerir; credential, gerçek alıcı veya özel veri taşımaz. Sunucu işlevi açık tarayıcı gerektirmez; güvenli HTTPS uygulama origin'i ve bounded kuruluş adından metin üretir, gönderim yapmaz.

**8 Kasım'daki entegrasyon ihtiyacı.** O tarihte yayımlanan renderer ilk claim'de yalnız kuruluş notification_language'ını kullanıyordu; frontend içerik/locale alan normal writer yoktur. Backend'in mevcut claim hattı, native alıcının kişisel `language` tercihini ve bu sürümlü frontend kataloğunu frozen payload üretilmeden önce tüketebilecek biçimde bağlanmalıdır. Backend'den yeni çeviri üretimi veya dil matrisi geliştirmesi istenmiyor; frontend içeriğinin mevcut sunucu hattına güvenli bağlantısı gerekiyor. Worker alıcı/yetki/opt-in/kanal/plan, sabit retry payload/idempotency ve terminal temizleme kuralları korunmalıdır. Bu paket backend runtime'ını değiştirmez; kişisel dilde arka plan e-postası çalışır veya kabul edilmiş sayılmaz.

## XREQ-034 Abonelik yükseltmesi için gerçek hedef plan sürümü keşfi

### Frontend talebi — 8 Kasım 2026

R14 kaynak incelemesinde `SubscriptionBillingView` yalnız current, period_change_options, pending_period_change ve downgrade_options verir. Dönem seçenekleri aynı plan içindir (`20261103101412_subscription_period_change.sql`, t.name=p.name); üst plan kataloğu değildir. `subscription_upgrade_quote_v1` ve kendi management selector'ı zaten gerçek `target_plan_id` ister. Yayımlanan normal endpoint/DTO'larda Owner'ın izinli üst plan sürümlerini keşfetme yolu bulunamadı. Sabit UUID, private tablo, service key veya dönem/daralma hedefinden üst plan türetme kullanılmadı.

**İstenen sonuç:** Mevcut desteklenen normal keşif yolu devredilsin; eksikse gerçek izinli/yürürlükte üst plan sürümleri, dönem/para birimi/bedel ve gereken bağlam normal Owner okuyucusunda sağlansın. UI bu kaynaktan açık seçimin ardından native quote alır, quote tutarı/expiry'sini ayrı gösterir; ödeme bildirimi doğrulama sayılmaz. Yeni endpoint adı dayatılmıyor. Pro→Business ticari kapsamı ve abonelik/rol kapıları backend tarafından korunmalıdır. R14'ün diğer dönem/yenileme/daralma/ödeme/lifecycle akışları bağımsız ilerler. Bu frontend kaynak bulgusudur; backend onayı veya hosted kabulü değildir.

### Backend değerlendirmesi — XREQ-034, 8 Kasım 2026

Talep doğrulandı. Kaynak `subscription_get_v1.billing.upgrade_options` ile mevcut Owner kapısı altında gerçek izinli üst plan sürümlerini sunar. Açık seçimden sonra mevcut quote komutu kullanılmalıdır; katalog okuması quote veya ödeme üretmez. Kesin tüketim [WF13](workflows.md#wf13) sahibindedir. Backend teslimi: [#263](https://github.com/SXQHex/FtkSaaS/pull/263) main `bc4b128e0500bf331965a40f21106aeb36733481` üzerinde birleşti; [aday](https://github.com/SXQHex/FtkSaaS/actions/runs/42440952424), [main kanıtı](https://github.com/SXQHex/FtkSaaS/actions/runs/42442201827) ve [development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/42442234413) başarılı. Frontend kapanışı ayrı kalır.

## XREQ-035 Genel üye ve açık profil için dar marka rengi projeksiyonu

### Frontend talebi — 8 Kasım 2026

S12 FD02 kaynak incelemesinde üç renk yalnız OrganizationSettingsValues'ta bulunuyor. OrganizationView, CenterView ve PublicBusinessProfile renk taşımaz. Organization settings okuması `frontend_settings_access`/`is_org_reader` ile Owner veya org_manager'a sınırlı; CM/öğrenci/eğitmen bu okuyucuyu kullanamaz. `20261028203952_organization_brand_colors.sql` aynı yetkiyi korur. Frontend Owner/OM için renk kaydetme/reset/geçmişini bağladı; genel üye için fatura/özel ayar okuyucusunu açmadı.

**İstenen sonuç:** Mevcut normal org/merkez/izinli açık profil projection'ında veya mevcut başka desteklenen dar yolda primary_color/secondary_color/accent_color değerlerinin null/default anlamıyla tüketimi devredilsin. Genel org settings yetkisi genişlemesin; başka kuruluş/kapalı yayın sızmasın. Logo özel dosya yetkisi, kişisel tema/kontrast ve işlevsel durum renkleri korunur. Backend kesin projeksiyon/alan yerini değerlendirir; frontend endpoint veya sahte renk kaynağı icat etmez. Bu kaynak talebi frontend veya backend gerçek kabulünü kapatmaz.

### Backend değerlendirmesi — XREQ-035, 8 Kasım 2026

Kaynak mevcut `organizations_list_v1`/yetkili `organization_get_v1` ve yayın kapıları açık public profil içinde yalnız üç renkli `brand_colors` projeksiyonu sağlar. Genel üye özel org settings okumaz; null sistem/kişisel tema fallback anlamındadır. Kesin tüketim [ayar rehberinde](settings.md) açıklanır. Backend teslimi: [#263](https://github.com/SXQHex/FtkSaaS/pull/263) main `bc4b128e0500bf331965a40f21106aeb36733481` üzerinde birleşti; [aday](https://github.com/SXQHex/FtkSaaS/actions/runs/42440952424), [main kanıtı](https://github.com/SXQHex/FtkSaaS/actions/runs/42442201827) ve [development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/42442234413) başarılı. Frontend kapanışı ayrı kalır.

## XREQ-036 Dosyasız dijital içerik/onay ve Pro hazırlık tüketimi

### Backend talebi ve devri — 8 Kasım 2026

13 Kasım içerik kataloğu kararıyla dosyasız belge ve eğitmen onayının güncel tüketimi [XREQ-045](#xreq-045), [WF11](workflows.md#wf11) ve [WF14](workflows.md#wf14) sahibindedir. Frontend backend'in kayıtlı belgesini gösterir ve rendered_document_id ile kabul eder; browser text/hash gönderimi kaldırılmıştır. Eski dosya yolu ve tarihsel onay kanıtı korunur. Bu talebin Pro hazırlık bölümü aşağıda kendi kapsamıyla sürer.

Pro/Business için beş yeni preparation ailesi katalogda sunulur: programs/events/collections/crm/automations. Gerçek source/version ile resolve edilen defaults, eksik hedef/tarih/kişi ve gerekiyorsa banka referansı açık seçildikten sonra mevcut writer'a gider; şablon otomatik işlem/enable üretmez. Program yeni merkeze başlangıç kopyası, diğer dört aile açık org mirasıdır; [ayar rehberi](settings.md#pro-iş-akışı-hazırlıkları).

Backend’in normal hosted API akışı kendi belge/eğitmen onayı, exact metin/hash, replay/geçmiş ve başka tenant retleriyle doğrulandı; kaynak/ortam kanıtının sahibi [backend devridir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#pro-dijital-kabul-paketi). Bu sonuç frontend ekran kabulü değildir.

**Backend'in tüketici ölçütü:** Belge gösterim/onayı [XREQ-045](#xreq-045) sırasına uyar; geçmiş kayıtlı içerikten gösterilir ve rol/bağ kaybı erişimi kapatır. Pro hazırlık şablonları yalnız desteklenen writable alan ve canlı kaynaklarla tüketilir. Önceki hosted metin/hash kabulü kendi eski kaynağına aittir; yeni katalog backend/CI/hosted veya frontend ekran kabulü sayılmaz.

## XREQ-037 Hesap silme işinde dar profil imha ilerlemesi

### Backend devri — 8 Kasım 2026

Mevcut `job_status_get_v1` çağrısı/yetkisi değişmez. Opsiyonel `privacy.profile_erasure` kapalı `AccountProfileErasureProgress` DTO'sudur: `unbound`, `held`, `completed`; `policy_version:1`. Yalnız completed durumda `completed_at`, `removed_rows`, `removed_bytes` zorunludur. Alan yok/null ise önceki tüketim korunur. Genel worker kimliği, hukuki gerekçe veya başka hesap bilgisi verilmez.

Frontend bu alt ilerlemeyi gösterirse “uygulama profili ve avatar kopyaları kaldırıldı” ifadesini kullanmalı; ana `privacy.request_state/completed_at/pending_scopes` tamamlanmadan hesabın bütün verilerinin silindiğini söylememelidir. Auth, karma geçmiş, tenant işletme kayıtları, Storage/export/yedek ve bağımsız sicil bu dar aşamadan tamamlanmış sayılamaz. Yeni endpoint, frontend hold düzenleme veya otomatik worker/hedef bağlama yoktur. Kabul: held/unbound/alt aşama completed ve bütün talep partial birlikte doğru gösterilir; eski yanıt uyumu korunur. Kaynak/native/merge/deploy kabulünün tek sahibi backend devridir; frontend adına kapanış verilmez.

## XREQ-038 Disiplin sunumu ve merkez yerel açıklama tüketimi

### Backend devri — 8 Kasım 2026

Kabul edilmiş O05/M04 için mevcut disiplin save/set ve list/public okuyucularına additive presentation desteği hazırlanır. Yeni endpoint veya frontend kod değişikliği yoktur. Tam alanlar, default/patch/null, opt-in eski yanıt uyumu, gerçek discipline/merkez ilişki sürümleri ve public taşıma sınırı [ayar rehberinin](settings.md#disiplin-sunumu-ve-yerel-açıklama) sahibindedir; işlem sırası [WF02](workflows.md#wf02).

Frontend kabul ölçütü: Organizasyon ve merkez sunumunu doğru scope/yetkiyle düzenleme; merkez açıklamasını yalnız org izniyle açma; metadata yazısında kayıt sürümü ve aynı operation_key ile retry; stale kaynakta yeniden okuma; listede sunum opt-in kullanımı; public listede org+merkez kapılarının birlikte korunması. Kapalı/yabancı merkez veya yetki kaybında düzenleme kapanır. Renk tek anlam olmaz, simge key'i URL/HTML olarak çalıştırılmaz; bilinmeyen asset metinli fallback kullanır. Sunum aktiflik, program/paket/katılım veya iş snapshot'ı değildir. Kaynak/native/main/deploy/hosted ve frontend ekran kabulü [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#pro-disiplin-sunumu-paketi) ayrı tutulur; karşı alan adına kapanış verilmez.

## XREQ-039 CRM aşama/etiket ve işletme konum bağlantısı tüketimi

### Backend kaynak devri — 9 Kasım 2026

S10 aday kaynağı, kabul edilmiş FD09/M21/O09 için organization crm_pipeline ve yalnız org izniyle center crm_local_tags sunar. Yetkili merkezli leads_list_v1(include_pipeline:true) gerçek aşama/etiket kataloğunu ve nullable lead pipeline'ını verir; legacy istek aynı biçimde kalır. Mevcut lead_save_v1 opsiyonel pipeline girdisi gerçek lead sürümüyle yazılır. Kazanıldı öğrenci/satış/ödeme/izin değildir; loss_reason ve kaldırma/yeniden eşleme kuralları [ayar tüketicisindedir](settings.md#crm-aşama-etiket-ve-takip-hazırlığı). Gün önerisi otomatik takip oluşturmaz; açık crm_activity_save_v1 komutu ayrıca gerekir. Kaynak yeni endpoint veya genel merkez/org yetkisi açmaz.

Aynı katalogda organization/center map_url/directions/website_url gerçek private değerlerdir; public_fields.location/website seçimi ve iki yayın kapısı olmadan yayımlanmaz. [Kesin bağlantı ve reset davranışı](settings.md#işletme-harita-ulaşım-ve-web-bağlantısı).

**Frontend kabul ölçütü:** Destek/writable ve canlı kaynak sürümü kullanılsın; aşama adı/sırası katalogdan, geçmiş sonuç gerçek snapshot'tan okunsun. Keyfî enum veya otomatik öğrenci/satış üretimi olmasın. Kayıp katalog/yetki/stale sürümde yeniden okunsun; aynı işlem anahtarı belirsiz sonucu kurtarsın. Yerel etiket yalnız açık org izniyle, kaldırma açık yeniden eşlemeyle yürüsün. Directions metin, URL yalnız güvenli bağlantı olarak gösterilsin; private alan public'e taşınmasın. Backend native/aday/main/hosted ve frontend ekran kabulü ayrı; bu kaynak devri karşı alanın teslim/kapanış onayı değildir.

## XREQ-040 Google girişinde origin ve PKCE dönüşü

**24 Kasım 2026 kullanıcı kararı.** Yan origin üzerinden Google girişine ilişkin frontend talebi kapsamdan çıkarıldı. Önceki uygulama ve kabul ölçütleri emekliye ayrıldı. Kapanış türü iptaldir.

**11 Kasım 2026 backend gözlemi.** Eski Vercel uygulamasında `ftksaas-web.vercel.app/login` üzerinden başlatılan Google girişi `uye.fethiyetango.com/login?error=callback` adresine döndü. Başlangıç origin’ine ait PKCE verifier çerezi callback origin’inde bulunamadı. Aynı Google kimliğiyle canonical girişte yapılan ayrı deneme gerçek TOTP ve korumalı hesap ekranıyla tamamlandı.


<a id="xreq-041-iş-takvimi-başvuru-gereksinimleri-ve-disiplin-etki-tüketimi"></a>
## XREQ-041 İş takvimi, başvuru gereksinimleri ve disiplin etki tüketimi

### Backend tüketici eki — 12 Kasım 2026

Katalogv22 ve mevcut domain komutlarına additive oda detay/aktiflik, sınıf bekleme listesi seçimi, izinli web form keşfi ve gerekçeli iş takvimi istisnası desteği hazırlanır. Tam wire/scope/sürüm ve geçmiş davranışı [ayar rehberinde](settings.md#iş-takvimi-disiplin-etkisi-ve-iş-uyarıları) tutulur. Oda ve sınıf yönetim selector'ları opt-in detay ister; eski yanıt biçimi korunur. Form kimliği keşfinden özel URL/anahtar okunmaz. İstisna UI'si yalnız açık organizasyon izni ve canlı merkez yetkisiyle gerekçe/güncel ayar sürümlerini gönderir; kapasite veya kaynak çatışmasını atlatma seçeneği değildir. Başarılı apply replay'i izin kapatıldıysa FORBIDDEN verir; kayıtlı seansın geçmiş onayı değişmez. Frontend kabulü: oda kapatmada açık işleri çözme, bekleme/teklifleri sonuçlandırmadan liste kapatmama, form sayfa/scope ve stale sürümde yeniden okuma; timeout'ta aynı operation_key ile kurtarma. Bu ek frontend uygulaması veya kabul onayı değildir.

Teklif üretiminde etkili pozitif süre politikası zorunludur; listeye giriş bir süre seçmez. Yönetici mevcut policy okuyucu/yazıcısını kullanır; tanımsız süreyi istemci30 dakika varsaymaz. Politika yapılandırıldıktan sonra aynı bekleyen intent yeniden işlenir; eski failed job kalıcı engel değildir. Kesin [süre/kurtarma davranışı](settings.md#iş-takvimi-disiplin-etkisi-ve-iş-uyarıları) ve [WF19](workflows.md#wf19) kullanılır. Bu ek worker API çağırma veya frontend adına kabul yetkisi vermez.

### Backend devri — 12 Kasım 2026

PR278 adayı katalogv20 ve güncel typed sözleşmeyle dört yeni ayar alanı, disiplin etki/proof okuması, iki iş uyarısı ve esnek iletişim başvurusu sunar. Kesin alan/izin/default/miras ve eski DTO uyumluluğu [ayar rehberinde](settings.md#iş-takvimi-disiplin-etkisi-ve-iş-uyarıları), başvuru opt-in'i [iletişim gereksinimlerinde](settings.md#başvuru-formunun-iletişim-gereksinimleri) açıklanır. Native backend kabulü frontend ekranı beklemeden yapılır; aday/merge/deploy/hosted durumu [backend devrinden](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#s10-ayar-davranışlarını-tamamlama) okunur.

**Frontend kabul ölçütü:** Katalogdan yalnız desteklenen writable alanları tüket; iş takvimi değişiminde güncel etki/sürümü göster, açık işleri otomatik iptal etme. Disiplin kapatmada gerçek referansları ve güncel proof'u kullan; stale/engelde yeniden oku. Kişisel negatif hak seçiminde include_delegation okuyucusunu kullan; org izni yokken yazma sunma. Eski intake yolu korunur; e-posta/either başvurusunda contact_intake ve inbox include_contact_intake kullan, telefon uydurma. Uyarı yalnız açık yetkili alıcıyla yapılandırılır; kullanıcıya otomatik talep/yoklama tamamlanması gösterilmez. Belirsiz mutasyonda aynı işlem anahtarıyla kurtar ve gerçek sonucu yeniden oku. Bu devir frontend uygulama veya kapanış onayı değildir.

<a id="xreq-042"></a>
## XREQ-042 Uygulama içi public gateway yapılandırması

### Backend talebi ve teknik devir — 12 Kasım 2026

[S14](../apps/backend/docs/remaining-work.md#s14) uygulamanın kendi ders yayını/başvuru yoludur; V1'den çıkarılan dış site contact/kayit adaptörünün [XREQ-018](#xreq-018) kabulü değildir. API ve olumsuz davranış [WF09](workflows.md#wf09), sunucu sınırı [gateway kaynağında](../apps/backend/scripts/public-application-gateway.mjs) tanımlıdır. Güncel gözlem ve kaynak/ortam kanıtı [backend kabul kaydında](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#guncel-backend-durumu) tutulur.

**İstenen karşı alan değerlendirmesi:** ftksaas-web canonical sunucu ortamında `FTK_PUBLIC_APPLICATION_HOSTNAME`, mevcut `FTK_PUBLIC_INGRESS_SECRET` ve development Supabase'e ait legacy anon JWT biçimindeki `FTK_PUBLIC_ANON_KEY` eşliğini doğrula. `sb_publishable_` değerini Bearer JWT yerine koyma; bilinmeyen key veya hostname varsayma. Mevcut sağlayıcı/secret'ı kopyalayıp istemciye açma. Gerekli canlı config/deployment değişikliğini kendi alan yetkinle yönet; bu talep tek başına production dağıtım yetkisi değildir.

**Tüketici kurulumu ve kabul sınırı:** Secret değerleri olmadan canonical hostname/gateway kaynak/deployment bilgisi, widget site key/domain ve `public_application` action eşliği ile uygulama başvuru yolu tüketici entegrasyonunda doğrulanır. Bu istek S14 backend kapanışının frontend bağımlılığı değildir. Backend kendi yayın fixture'ı, imzalı HTTP transport'u ve gerçek sağlayıcı proof'uyla HTTP→RPC→yetkili inbox/review, retry/rate/izolasyon kabulünü frontend ekranını beklemeden yapar. Config öncesi503 veya invalid-token denemesi olumlu sağlayıcı kabulü değildir. Kullanıcının dar canlı kurulum yetkisiyle yapılan işlemin sonucu ve backend'in kalan gerçek ortam kanıtı yalnız [S14 kabul kaydında](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#s14-backend-kabul-siniri) tutulur; bu backend alanı frontend adına kabul vermez.

### Frontend tüketici doğrulaması

Frontend tüketici kabulü 25 Kasım 2026'da tamamlandı. Yayımlı uygulama, gerçek Turnstile ve yetkili merkez gelen kutusu kanıtı [frontend devir kaydındadır](../apps/web/docs/handover.md#xreq-042-canli-kabul).

<a id="xreq-043"></a>
## XREQ-043 Katılımcı paylaşımında güncel metne bağlı ayrı açık karar

### Backend tüketici devri — 12 Kasım 2026

S10 paketinde katalogv22 ve typed ayar/medya sözleşmesi güncellenir. [WF12](workflows.md#wf12) ve [kesin tüketim protokolü](settings.md#katılımcı-paylaşımı-ve-açık-karar-kanıtı) tek davranış kaynağıdır. Organizasyonun gerçek metni ve kişinin dört ayrı paylaşım kararı kullanılır; istemci bildirimi gösterir, kişi adına onay veya varsayılan hukuki metin üretmez. Eski boolean true tek başına geçerli onay değildir; `sharing_approved_fields` ile güncel kanıt ayrılır. Notice değişiminde yeni açık karar, false geri çekmede mevcut ayar sürümü yeterlidir. Başarılı yazıdan sonra yeniden oku; history/reset ile yeniden onay verme. Ders/event fotoğraf çağrısı ilgili scope ve gerçek kaynak kimliğini kullanır; plan/yetki/katılım/bitim reddi sahte görsel başarıyla kapatılmaz.

**Frontend kabul ölçütü:** Her alanın güncel metnini göster, seçimleri ayrı al ve hash/sürümünü gönder; eksik/eski metinde yeniden okuma ve yeni açık karar al. Org izin verirse merkez yalnız daraltma sunar; personel kullanıcı adına onay veremez. Bu kayıt frontend dosyası değişikliği veya karşı alan adına kabul onayı değildir. Kaynak/native/CI/development/hosted durumunun sahibi [backend kabul kaydıdır](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#guncel-backend-durumu).


<a id="xreq-044"></a>
## XREQ-044 CRM aktarımında mükerrer uyarısı ve açık satır seçimi

### Backend tüketici devri — 13 Kasım 2026

[WF10](workflows.md#wf10) dosya→önizleme→satır listesi→seçim→asenkron apply→job/satır yeniden okuma sırasının sahibidir. `ImportRow.application` içindeki `CrmImportRowPreview` mevcut telefon uyarılarına ek opsiyonel `email_matches` ve `email_matches_truncated` alanları sunar; öğe şekli mevcut `CrmPhoneMatch` (`person_id`, `display_name`) ile aynıdır. Bu alanlar yalnız görünür org/merkez kapsamındaki mevcut kişi adaylarıdır, iletişim doğrulaması veya birleştirme talimatı değildir. Yeni kaynak/CI/development/hosted aşamaları [backend durum sahibinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#p10-sentetik-hosted-kabul) ayrı tutulur.

**Frontend kabul ölçütü:** Telefon/e-posta uyarısını göster; yönetici satırı dışarıda bırakabilsin veya ayrı başvuru olarak seçebilsin. Hatalı satırı seçme; `selected_row_numbers` sıralı/benzersiz ve valid satırlardan oluşsun. `consents: []` kanıtsızlığı gösterir, izin veya tarih doldurulmaz. Mevcut kişi/başvuru otomatik güncellenmez veya birleştirilmez. API belirsizliğinde aynı operation_key/payload korunur; PREVIEW_STALE durumunda yeni önizleme ve yeniden seçim alınır. selected_rows_count yalnız asenkron kabul sayısıdır; başarı için job ve satır sonuçları yeniden okunup seçili kaynak satırlarıyla karşılaştırılır. Başarı ekranı kaynak dosyanın silindiğini söylemez. Bu backend devri karşı alan adına uygulama veya kabul onayı değildir.


<a id="xreq-045"></a>
## XREQ-045 Backend içerik dili ve değişmez belge onayı

### Backend tüketici devri — 13 Kasım 2026

[WF11](workflows.md#wf11), [WF14](workflows.md#wf14) ve [ayar tüketimi](settings.md#katılımcı-paylaşımı-ve-açık-karar-kanıtı) çağrı/gösterim sahibidir. Frontend statik SPA kalır. `notifications_list_v1.payload.title/body/language` ve kayıtlı `rendered_document.content/language` tekrar çevrilmeden gösterilir; menü/buton/form çevirileri kendi alanında kalır. Aynı mevcut user.language alanı içerik dil tercihinin sahibidir; ikinci tercih açılmaz. Yeni dijital onay `rendered_document_id` ile verilir, browser text/hash gönderilmez. Eksik onaylı kaynakta POLICY_NOT_CONFIGURED gösterilir; platform hukuki metni veya tahmini metinle doldurulmaz.

**Frontend entegrasyon talebi:** Dijital belgeli satışta ilk sale_preview.id değerini `context.purchase_preview_id` olarak belge okuma/onayına taşı; son sale_preview çağrısında aynı satın alma parametreleri ve `document_purchase_id` ile devam et. Yanlış/stale/invalid kaynakta ilgili belge/preview yeniden okunur; farklı işlem onayı veya sahte başarı kullanılamaz. Onay sonrası gereksinim/anlaşma/işlem yeniden okunur. Abone No onay isteğine kopyalanmaz; kullanıcıya göstermek için mevcut yetkili person/finance/report okumasından alınır. Paylaşım bildiriminin gerçek dili/kimliği mevcut ayrı alan kararlarında gösterilir; hash/revision kanıtı backend'in seçtiği bildirime aittir.

Backend kaynak/native/CI durumu [tek durum kaydındadır](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#icerik-katalogu). Bu kayıt frontend uygulaması/kabulü veya karşı alan adına onay değildir; backend işi frontend ekranını beklemez.


<a id="xreq-046"></a>
## XREQ-046 E12 merkez kurulumu ve doğrulanmış eğitmen bağı

### Backend tüketici devri — 14 Kasım 2026

[WF02](workflows.md#wf02) typed çağrı ve sınırların sahibidir. Kurulum kartı `centers_list_v1` isteğine açık `org_id`, `center_id`, `include_setup_status:true`, `page:{}` gönderir; tek merkezde `setup_status.document_published/member_invitation_sent/as_of` okur. Kişi/dosya/davet kimliği keşfetmesi veya kişi listesi taraması gerekmez. Canlı CM gerekir; bayrak yoksa eski merkez listesi korunur. Gönderim sağlayıcı onayıdır; sıraya alınmış davet tamamlandı sayılmaz.

Eğitmen için mevcut F04 `management_state_get_v1` role_assign selector'ının öğe üstü `account_access_granted` alanı kullanılır; F05 sahibi `roles_list_v1` aynı alanı verir. Aktif görev tek başına hesap yetkisi değildir. True ise aynı aktif rolü yeniden atama; false ise normal hesap daveti/bağlama ve `role_assign_v1` yolunu tamamlayıp tekrar oku. False tek başına bir hata nedeni veya yeniden davet gerekliliği değildir. Hesap/MFA/oturum kimliği/token açılmaz; komut mevcut canlı kontrollerini yeniden uygular.

**Frontend kabul ölçütü:** Boş/eski kurulum verisini başarıya çevirmeden gerçek özeti göster; yetki/kapsam reddini tamamlandı sayma. Aktif offline görev ile bağlı aktif rolü ayır; bağlı rol için duplicate komut üretme. İşlem sonrası fresh read yap. Bu kayıt frontend kod değişikliği/onayı değildir. Kaynak/CI/deploy/kabul aşamaları [backend durum sahibindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#e12-guvenli-okuma).


<a id="xreq-047"></a>
## XREQ-047 Kişi alanları için güvenli kaynak ve yazılabilirlik

### Backend tüketici devri — 14 Kasım 2026

[WF04](workflows.md#wf04) typed alan ve çağrı kurallarının sahibidir. `PersonView`/`PersonSummary.field_policy` ad alanlarını, görünür `contacts[].field_policy` satır düzeyini ayırır: `{source:person|account_profile|native_auth,person_update_writable:boolean}`. Native/hesap kaynakları false; yerel ayrı given_name/family_name mevcut yazma sözleşmesinde desteklenmediğinden false kalır. Kaynak, aktif alan kontrolünü anlatır; yalnız doğrulama tarihinden veya hesap kimliğinden tahmin edilmez.

**Frontend kabul ölçütü:** Hesap adı/native iletişimi salt okunur göster; mevcut yazma yetkisi de varsa yerel yazılabilir alanları aç. Metadata yoksa yazılabilir varsayma. Tam contacts patch'inde salt okunur kind/value satırlarını koru; yanıt metadata'sını veya verified_at alanını komuta gönderme. Ad, iletişim veya hesap bağı işleminden sonra yeniden oku. Hesap kimliği/token açılması veya frontend kod değişikliği bu teslimin parçası değildir. Kaynak/CI/deploy/kabul aşamaları [backend durum sahibindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#kisi-alan-kaynagi).


<a id="xreq-048"></a>
## XREQ-048 Üyeler listesi durum filtresi ve sayfa özeti

**Backend teslimi:** PR311 main ve development üzerinde yayımlandı; W1-BE-01/02 karşılığıdır. Kaynak/CI/ortam kanıtı backend devrinde; frontend kabulü bu kayıtla kapatılmaz.

### Backend tüketici devri — 15 Kasım 2026

[WF04](workflows.md#wf04) filtresi `people_list_v1(student_status:active|inactive,center_id)` ile typed sunulur. Opsiyonel relationship yalnız student/null/atlanmış olabilir. Aktif ilişki eski pasif tarihçeye üstün gelir; hiç öğrenciliği olmayan kişi pasif sayılmaz. Merkezdeki canonical kişi/alias öğrenciliği sayfalama öncesi değerlendirilir; ad/ilişki filtreleriyle birlikte cursor kapsamındadır.

Üye tablosu sütunları için aynı isteğe `include_member_summary:true` eklenir. Dönen sayfanın görünür satırlarında `member_summary.as_of`, `rights`, `debt`, `next_lesson` vardır. Native hak kullanılabilirliği kredi string toplamı ve ayrı süreli paket sayısıdır; borç gerçek currency başına tam remaining_minor string'dir; sıradaki görünür aktif rezervasyon seansının kimliği ve UTC saatleri sunulur. `restricted/not_enabled` sıfır/boş başarı değildir; available sıfır/[]/null gerçek izinli boşluğu anlatır. Ayrı native hak/finans/seans izinleri ve Starter kapsamları korunur; kişinin listede görünmesi ek finans yetkisi vermez. Hesap kimliği/token veya bütün kişi/rezervasyon geçmişlerini tarama gerekmez. Alan ve sınırların ayrıntısı WF04 sahibindedir.

**Frontend kabul ölçütü:** Üyeler ekranında Aktif/Pasif değişince cursor ve birikmiş sayfaları sıfırla, açık merkezle yeni ilk sayfayı al. Aynı filtreyle next_cursor zincirini tüket; yalnız mevcut sayfayı istemcide süzme. Öğrencilik filtresi kişi veya paket dondurma durumu diye gösterilmez. Geçersiz/eski cursor veya yetki reddi eksik başarıya çevrilmez. Kaynak/CI/deploy/kabul aşamaları [backend durum sahibindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#ogrencilik-durum-filtresi).


<a id="xreq-049"></a>
## XREQ-049 Merkez geneli davet ve hesap bağlantısı keşfi

### Backend tüketici devri — 15 Kasım 2026

Bu, XREQ-048'deki iki üye listesi desteğine ek üçüncü istektir. W1-BE-03 dosyasının sonraki hiç-linki-olmayan kişi ve açık/kapanan davet grubu ayrıntısı PR312 ile aynı WF04 içinde main/development'a teslim edildi; PR311 tek başına bu iki ayrıntının teslimi değildir. Yeni hosted503 bulgusu için sorgu düzeltmesi ve kabul durumu [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-talep-ekleri) izlenir. [WF04](workflows.md#wf04) sahibi olan mevcut `management_state_get_v1` içinde account_access_revoke_v1 ve account_link_remove_v1 selector.key.directory=center, opsiyonel query/status, açık merkez ve page ile iki bağımsız typed liste sunulur. Önceden person_id/invitation_id/link_id bilinmez. Dönen entity/versions/current.values komutlar için gerçek kimlik/sürümü sağlar; access_detail gösterim, access_summary yetkili arama kümesinin toplam/durum/filtre sayaçlarıdır.

**Frontend kabul ölçütü:** Her liste kendi arama/durum/cursor state'ini taşır; değişimde birikmiş sayfa sıfırlanır. Kişileri veya rezervasyon geçmişini tarama. Native account/Auth kimliği, e-posta/token isteme. display_name=null ve delivery.restricted bilinmeyendir; created_at gönderim tarihi değildir, sent_at null ise tarih uydurma. can_resend yalnız fresh komut ön kontrolüdür; açık yeniden gönderim niyetiyle mevcut account_access_send çağrısı ve yeniden okuma kullanılır. Mevcut native yetki/merkez/Starter sınırları korunur; bağlantı kaldırmada ek merkez reddi aşılmaz. Frontend yerelde çalışabilir; bu backend okuması Vercel yayını gerektirmez. Kaynak/CI/deploy/kabul aşamaları [backend durum kaydındadır](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#ogrencilik-durum-filtresi).

<a id="xreq-050"></a>
## XREQ-050 Web1 kişi birleştirme incelemesi

**Backend teslimi (15 Kasım):** W1-BE-04 PR312 ile main/development üzerinde yayımlandı; kaynak/ortam kanıtı [backend devrindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-talep-ekleri). Kullanıcı öneri ölçütünü mevcut görünür normalize telefon/e-postanın kesin eşleşmesi olarak seçti; otomatik birleşim yoktur. Mevcut preview/approval/apply güvenlik akışı genişletildi. Gerekçe preview'a sabitlenir; mevcut tüketiciler korunur. Yetkili merkezde kalıcı kopya-değil kararı ve tamamlanmış birleşim keşfi ayrı durumlar olarak typed okunur. Kesin çağrı/sınır sahibi [WF04](workflows.md#wf04); kaynak/ortam kabulünün sahibi backend devridir. Frontend uygulama/kabulü adına kapanış verilmez.

<a id="xreq-051"></a>
## XREQ-051 Web1 uygunluk ve kapanış yaşam döngüsü

**Backend teslimi (15 Kasım):** W1-BE-05 PR312 ile main/development üzerinde yayımlandı; kaynak/ortam kanıtı [backend devrindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-talep-ekleri). Mevcut `availability_save_v1` explicit retire ve `availability_exception_save_v1` explicit cancel dallarıyla genişletildi; sahte tarih/boş weekdays veya fiziksel silme kullanılmaz. Kaynak ve yetkili sürüm ile ayrı gerekçeli kullanıcı niyeti gerekir; yalnız seçili kayıt etkilenir. Eski save çağrıları, merkez/feature/yetki/idempotency kapıları ve mevcut seanslar korunur. Kesin tüketim [WF02](workflows.md#wf02), backend kaynak/ortam kanıtı kendi devrindedir. Frontend ekran kabulü ayrıdır.


<a id="xreq-052"></a>
## XREQ-052 Üye profili rezervasyon zamanı ve planlanmış dondurma iptali

### Backend tüketici devri — 16 Kasım 2026

W1-BE-13/14 için kullanıcı onaylı destek kaynak adayındadır; yayımlanmış kabulü değildir. `reservation_list_v1` zaman filtresinin kesin çağrı/cursor sınırı [WF06](workflows.md#wf06), `freeze_cancel_preview_v1` / `freeze_cancel_apply_v1` etkisi ve yeniden okuma sırası [WF05](workflows.md#wf05) sahibindedir. W1-BE-11 hak hareketi talebi bu kayıtla genişletilmez.

**Frontend kabul ölçütü:** Filtre değişiminde cursor ve birikmiş sayfaları bırak; zaman ayrımını ders başlangıcı ve backend’in sabit sınırıyla tüket, görünür sayfayı süzme veya bütün geçmişi tarama. Dondurma iptalinde backend preview’ının geçerlilik ve korunmuş rezervasyon etkisini gösterip açık onay al; aynı intent’in key/payload’ını yeniden denemede koru. Stale, rol/plan reddi veya destek henüz yayımlanmamışsa sahte başarı/erken bitiş üretme. ACK sonrası native hak/satış ve rezervasyon okumalarını yenile. Frontend adına uygulama veya kabul kapanışı verilmez; backend kaynak/CI/dağıtım/hosted sonuçları [devirde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#uye-profili-zaman-iptal) izlenir.

<a id="xreq-053"></a>
## XREQ-053 Web1 eğitmenin kendi anlaşma ve ödeme keşfi

### Backend değerlendirmesi — 16 Kasım 2026

Frontend talebi [entegrasyon kaydı](../apps/web/docs/request.md#w1-be-19--eğitmenin-kendi-hakediş-özeti-ve-ödeme-keşfi) W1-BE-19 sahibindedir. Native `earnings_list_v1` mevcut hakediş satırları/düzeltmeleri ve bunlara bağlı ödeme özetlerini verir; bir ödeme başka dönemde oluşturulmuş hakedişe bağlı olduğunda ödeme dönemi geçmişini keşfetmez. `instructor_agreement_get_v1` bilinen kimlik için uygundur; `instructor_agreements_list_v1` yönetim yetkisi genel eğitmene açılmaz. Bu nedenle bağımsız özne keşfi gerçek backend eksiğidir; mevcut ödeme/düzeltme writer'ları yeniden kurulmaz.

Kullanıcı mevcut yöntemsiz kayda yalnız etiket koymayı yeterli bulmadı; yeni ödemelerde yöntem kaydetmeyi de açıkça istedi. Aday kaynak mevcut manuel yöntem sözleşmesini ödeme/düzeltme komutlarına ekler, geçmişe yöntem atamaz. Yeni ek talepte eski earnings_list_v1 aralık zorunluluğu tüm dönem seans satırı keşfini karşılamıyordu; self okuyucuya earnings görünümü eklenir, yapay dönem veya ay taraması kullanılmaz. Native self okuyucunun çağrısı, cursor/dönem/toplam/yöntem ve alias sınırı yalnız [WF14](workflows.md#wf14) sahibindedir. Değişmez anlaşma gerçeklerini ve mevcut get/accept akışını korur; canonical özne geçmiş alias anlaşmasını tüketebilir.

Kaynak/test/aday CI/main/development/hosted sonuçları [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation) tutulur. Frontend kodu/todo/kabul değiştirilmedi ve karşı alan adına onay verilmedi.

<a id="xreq-054"></a>
## XREQ-054 Web1 öğrencinin yeni ders keşfi

### Backend değerlendirmesi — 16 Kasım 2026

Mevcut calendar_get_v1 → session_readable henüz rezervasyonu olmayan öğrenciye genel ders keşfi sağlamaz. Public calendar ayrı anonim yayın sözleşmesidir; üyeye yönetim veya public fallback verilmez. Mevcut entitlements_get_v1(session_id,booking_mode), reservation_create_v1 ve kendi rezervasyon okuyucusu kullanılmaya devam eder; bunların yeniden geliştirilmesi gereksizdir. Eksik olan yalnız güvenli özne keşfi ve izinli ders/politika projeksiyonudur.

Kullanıcı grup ve özel derslerin mevcut native erişim sınırlarıyla birlikte görünmesini seçti. Kararın sahibi ürün/teknik sözleşmenin sınıf/paket/seans bölümüdür; gerçek çağrı/sürüm/cursor/politika/yeniden okuma yalnız [WF06](workflows.md#wf06) sahibindedir. Aday mevcut takvim okuyucusuna opt-in mod ekler; mevcut yönetim/roster/finans yetkisini açmaz. W1-BE-21’in ayrı merkez geneli özne keşfi bu dar seans bağlarıyla kapanmış sayılmaz.

Kaynak/CI/main/development/hosted sonuçları [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-w19) tutulur. Frontend kodu/todo/kabulü değişmedi. Kullanıcının en az iki ihtiyaçla PR kuralı gereği W1-BE-19 ve20 aynı PR318 teslim dilimidir.


<a id="xreq-055"></a>
## XREQ-055 Web1 etkinlik dizini ve merkez özeti

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-26 için mevcut event_list_v1 aralık/disiplin/cursor ve native görünürlük sağlar; başlık/durum filtresi ve sayfadan bağımsız toplam sağlamaz. Sayfadaki satırları saymak veya saati geçti diye occurred üretmek doğru native yol değildir. Yeni endpoint/yetki yerine aynı okuyucuya opt-in typed filtre/özet eklenir. Kesin çağrı, kapsam, para birimi ve pending kayıt borcu ayrımı yalnız [WF15](workflows.md#wf15) sahibindedir. Kesin kayda dönüşmemiş ödeme hazırlığı bu kayıt özeti dışında kalır; toplam nakit akışı diye sunulmaz. Kaynak/ortam sonucu [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-event-discovery-finance); frontend kabulü ayrı kalır.

<a id="xreq-056"></a>
## XREQ-056 Web1 etkinlik kaydının ödeme kaynağı

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-27 için event_payment_get_v1 yalnız bilinen hazırlığı okumaya uygundur; event_payment_prepare_v1 mevcut aktif kaydın borcunu keşfetmek için kullanılamaz. Mevcut debt_ids ile tahsilat ve native iptal/öğrenci alacağı writer'ları yeterlidir, yeniden kurulmaz. Eksik olan görünür kayda ait gerçek borç/hazırlık bağı ve kaydın immutable bedeli ile güncel bakiye projeksiyonudur. Aynı event_get_v1 içinde opt-in destek eklenir; yetkisiz eğitmene finans veya salt tahsilatçının tam finance_get erişimi açılmaz. Statüler, tutar anlamları, hata ve yeniden okuma yalnız [WF15](workflows.md#wf15) sahibindedir. Kaynak/ortam sonucu [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-event-discovery-finance); karşı alan adına onay verilmez.


<a id="xreq-057"></a>
## XREQ-057 Web1 öğrencinin kendi bekleme/teklif keşfi

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-21 gerçek keşif açığıdır: bilinen person/session selector'ü ve CM seans dizini, rezervasyonu olmayan öğrencinin henüz bilmediği seanslarını bulmaz. Aynı management_state okuyucusuna self directory seçeneği eklenir; bütün takvim/bildirim taranmaz. Mevcut leave/accept/reject, worker ve receipt akışları yeniden kurulmaz. Güvenli etiket, cursor ve native rol/plan/kabul sınırı [WF19](workflows.md#wf19), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery) sahibindedir.

<a id="xreq-058"></a>
## XREQ-058 Web1 satın alınan sürüm ve para birimleri

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-22 için mevcut hak/ledger ve currency seçilmiş finance_get yeterlidir; yeniden kurulmaz. Güncel ürün kataloğu geçmiş şart değildir, pozitif borç özeti de sıfırlanmış ödeme/alacak para birimi keşfi değildir. Mevcut entitlements_get self opt-in immutable sürüm özetiyle, para birimleri member_finance_currencies_get_v1 self okuyucusuyla keşfedilir. İlk kredi sürüm şartıdır; süreli hakta null kalır. Kesin tüketim [WF05](workflows.md#wf05)/[WF08](workflows.md#wf08), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery) sahibindedir. Frontend kabulü verilmez.

<a id="xreq-059"></a>
## XREQ-059 Web1 aktif belge bağlamı keşfi

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-23 için doğrudan requirements/render/accept ve snapshot/purchase bağları yeterlidir; eksik olan öğrencinin gerçek gerekli işlem bağlamlarının keşfidir. Kullanıcı aktif işlemler ve süresi dolmamış satın alma önizlemelerini seçti; geçmiş işlemler kapsam dışında kalır. Karar FD08, kesin çağrı ve sınırlı kaynak kümesi [WF11](workflows.md#wf11) sahibindedir. Ayrı member_document_contexts_get_v1 self okuyucusu kullanılır; genel kişi subject'i veya başka bağlama kabul kopyası oluşturulmaz. Canonical kişi sahipliği eski değişmez işlem/kabul kanıtını korur. Kaynak/ortam [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-member-self-discovery); frontend ekranı/kabulü değiştirilmez.

<a id="xreq-060"></a>
## XREQ-060 Web1 inbox ve gerçek kaynak işi

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-28 için native liste/tekil mark-read ve kaynak komutları korunur. Eksik arama, gerçek kaynak durumu ve sayfadan bağımsız sayılar mevcut listeyi opt-in genişletir; seçili1–100 bildirim için atomik/sürümlü okunma ve geri alma komutu eklenir. Ürün kararı FD04, kesin DTO/selector/yeniden okuma ve güvenli kaynak sınırı [WF11](workflows.md#wf11) sahibindedir. Okundu işi tamamlamaz; serbest yanıt veya bağımsız görev motoru kurulmaz. Kaynak/ortam yalnız [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation); frontend kabulü ayrı kalır.

<a id="xreq-061"></a>
## XREQ-061 Web1 segment ve otomasyon keşfi

### Backend değerlendirmesi — 17 Kasım 2026

W1-BE-29 mevcut segment/automation management okuyucusu ve sürümlü save/disable/başarısız iş retry yollarıyla kısmen karşılanır. Haftalık/segmente giriş tetikleme, elle çalıştırma, silme ve yeni segment koşulları native destek değildir; kullanıcı mevcut sınırın açıklanmasını ve eksik keşif/özetlerin tamamlanmasını seçti. Bu teslim yalnız mevcut management selector’üne kayıtlı segment eşleşmeleri, yetkili kullanım bağları ve gerçek scope-wide iş geçmişi/özeti ekler. Hedef kitle kararı FD10, native çağrı/rol/plan/cursor/sonuç ve teslim ayrımı [WF16](workflows.md#wf16) sahibindedir. Worker tetikleme/kilit/tek sonuç/lease ve retry kuralları yeniden kurulmaz. Kaynak/ortam yalnız [backend devrinde](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-ledger-inbox-automation); frontend kabulü ayrı kalır.

<a id="xreq-062"></a>
## XREQ-062 Web1 CRM aday/takip keşfi

### Backend değerlendirmesi — 17 Kasım 2026

Eski lead/faaliyet/deneme writer’ları native yolu karşılar; eksik filtre, bütün kapsam özeti, sorumlu, takip ve konfigürasyonlu deneme/geçmiş keşfi mevcut okuyucularda tamamlanır. Dönüşüm kararı FD09 sahibindedir; Kazanıldı öğrencilik değildir. Kesin çağrı/DTO/yetki/hata ve yeniden okuma [WF16](workflows.md#wf16), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work) sahibindedir. Frontend kaynak/todo/kabulüne yazılmadı; karşı alan adına kabul verilmedi.

<a id="xreq-063"></a>
## XREQ-063 Web1 public program ve açık form bağı

### Backend değerlendirmesi — 17 Kasım 2026

Eski anonim Worker/public takvim/başvuru hattı korunur. Gerçek tür/disiplin filtresi/saat dilimi ve kapalı varsayılan iki yayın izniyle güvenli sunum; explicit etkin form ve gerçek onay kaynağı keşfi eklenir. Kullanıcı kararı FD08 sahibindedir; otomatik yayın veya onay metni üretilmez. Kesin çağrı/DTO/yetki/hata ve yeniden okuma [WF09](workflows.md#wf09), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work) sahibindedir. Frontend kaynak/todo/kabulüne yazılmadı; karşı alan adına kabul verilmedi.

<a id="xreq-064"></a>
## XREQ-064 Web1 bekleyen yönetim işi keşfi

### Backend değerlendirmesi — 17 Kasım 2026

Dar native kaynak okuyucuları ayrıntı/işlemi karşılar; seçili merkezin yetkili gerçek pending kaynaklarını tek cursor ve güvenli ayrıntı hedefiyle keşfetmek eksikti. Salt okuyucu gerçek kaynak durumlarından oluşur; bağımsız task/yanıt/tamamlama veya generic yeniden çalıştırma kurulmaz. Kesin çağrı/DTO/yetki/hata ve yeniden okuma [WF16](workflows.md#wf16), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-intake-crm-work) sahibindedir. Frontend kaynak/todo/kabulüne yazılmadı; karşı alan adına kabul verilmedi.

<a id="xreq-065"></a>
## XREQ-065 Web1 rapor/import native keşfi

### Backend değerlendirmesi — 17 Kasım 2026

Mevcut native çekirdek ve kaynak komutları korunur; eksik kapsam keşfi/filtre/özet okuyucularla tamamlanır. Kesin tüketim ve açık destek sınırları [WF10](workflows.md#wf10), kaynak/ortam kanıtı [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking) sahibindedir. Frontend dosyası/kabulü değiştirilmedi; karşı alan adına kabul verilmedi.

<a id="xreq-066"></a>
## XREQ-066 Web1 yönetici hakediş/ödeme keşfi

### Backend değerlendirmesi — 17 Kasım 2026

Mevcut native çekirdek ve kaynak komutları korunur; eksik kapsam keşfi/filtre/özet okuyucularla tamamlanır. Kesin tüketim ve açık destek sınırları [WF14](workflows.md#wf14), kaynak/ortam kanıtı [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking) sahibindedir. Frontend dosyası/kabulü değiştirilmedi; karşı alan adına kabul verilmedi.

<a id="xreq-067"></a>
## XREQ-067 Web1 denetim ve kendi işlem keşfi

### Backend değerlendirmesi — 17 Kasım 2026

Mevcut native çekirdek ve kaynak komutları korunur; eksik kapsam keşfi/filtre/özet okuyucularla tamamlanır. Kesin tüketim ve açık destek sınırları [WF00](workflows.md#wf00), kaynak/ortam kanıtı [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-report-finance-tracking) sahibindedir. Frontend dosyası/kabulü değiştirilmedi; karşı alan adına kabul verilmedi.

<a id="xreq-068"></a>
## XREQ-068 Web1 belge yönetimi dizini ve kabul özeti

**Backend değerlendirmesi — 17 Kasım 2026:** W1-BE-31 için mevcut native upload/complete/publication preview/publish, context requirements ve kendi açık kabul yolları korunur. Eksik yönetim belge/sürüm/kabul dizini ve sayfadan bağımsız kişi özeti document_directory_get_v1 ile tamamlanır. Kullanıcı aktif işlem/unexpired preview kişilerini sayaç kitlesi, tarihsel kabulleri yalnız “Tümü” gerçek kayıtları olarak seçti; normatif karar FD08 sahibindedir. Kesin native yetki/plan, org salt okunur sınırı, taslak uploader yetkisi, DTO/cursor/yenileme [WF11](workflows.md#wf11), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-document-management) sahibindedir. Frontend kaynak/request/todo değiştirilmedi; karşı alan adına kabul verilmedi.

<a id="xreq-069"></a>
## XREQ-069 Web1 Ekip yönetici rolü keşfi

**Backend değerlendirmesi — 17 Kasım2026:** W1-BE-35 için mevcut roles_list_v1 okuyucusunda role/state filtresi eksikliği doğrulandı. Ayrı endpoint veya tüm kişi/öğrenci taraması gerekmez; mevcut Role/RecordState alanları opsiyonel typed filtre olur ve native sorguda limitten önce uygulanır. Mevcut istek/aktör cursor bağı yeni alanları da kapsar. Native org-reader/CM/erişilebilir merkez, plan ve yazar yetkileri korunur; center_id atlanmış OM keşfi CM’ye organizasyon yetkisi vermez. Kesin tüketim ve destek sınırları [WF02](workflows.md#wf02), kaynak/ortam [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-manager-role-discovery) sahibindedir. Frontend dosyaları/kabulü değiştirilmedi; karşı alan adına kabul verilmedi.

<a id="xreq-070"></a>
## XREQ-070 Web1 native recovery kabul aracının callback kaynağı

**Backend değerlendirmesi — 17 Kasım2026:** W1-BE-36 bulgusu mevcut recovery helper’ında doğrulandı. Eski hedef varsayımı kaldırılır; native/expired kabulü güvenilir private girdiden zorunlu origin/path/next pini alır, link/provider cevabından hedef türetmez. Mevcut development runner’ına native|expired stdin JSON CLI girişi eklenir; yeni Auth/RPC, proof üretimi, TTL/saat değişikliği veya hosted reset/seed yoktur. Yan callback reddi ve özgün parola/oturum temizliği korunur. Kesin native akış [WF01](workflows.md#wf01), operatör girişleri [backend çalışma rehberi](../apps/backend/docs/remote-backend-setup.md#pinlenmiş-callback-ile-native-recovery-kabulü), güncel kaynak/run/ortam ve eski kanıt ayrımı [backend devri](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#web1-recovery-callback-acceptance) sahibindedir. Unit fixture yeni app/loopback gerçek sağlayıcı kabulü değildir; P01/G-PRO alt kontrolü yeni gerçek kanıt olmadan kapatılmaz. Frontend sayfa kabulü yeniden açılmadı ve karşı alan adına kabul verilmedi.

<a id="xreq-071"></a>
## XREQ-071 Platform ödeme onayının uçtan uca gecikmesi

### Backend talebi — 23 Kasım 2026

**İhtiyaç:** Kullanıcı, ödeme onayında 2–3 saniyelik rutin beklemeye itiraz etti. [Backend incelemesi](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#ci503-native-baslangic) yerel native başlangıç maliyeti ile hosted gecikmeyi ayırır; birinin düzelmesi diğerinin kabulü değildir. Bu talep frontend komut akışındaki seri beklemelerin ölçülmesini ve aynı güvenlik/doğruluk garantileriyle azaltılmasını ister. Yeni ürün/API kuralı veya onaylanmış sayısal SLA tanımlamaz.

**Kaynak bulgusu:** İncelenen `main b79d25f129700d20b2eeb16676b72e344c1bd727` üzerinde `platform-payment.ts`, `scoped-backend.ts` ve komut yaşam döngüsü, son onaydan doğrulanmış sonuca kadar yedi Edge çağrısını altı seri aşamada çalıştırır: hesap → ödeme kaynağı → hesap → `saas_payment_verify_v1` → hesap → paralel ödeme/organizasyon okuması. Her `scopedBackend` mevcut native bearer'ı sabitleyip domain hesabını doğrular. Başlangıç detay yükleme, token yenileme, kurtarma ve aktif query invalidation beklemeleri bu sayıya dahil değildir. Bu statik çağrı sayısı ölçülmüş ekran süresi değildir; tek başına kontrollerin silinmesini haklı çıkarmaz. Mevcut M08 salt Query okuma iyileştirmesi, komut/receipt güvenliğini değiştirme kabulü sayılmaz.

**Beklenen davranış ve kabul:**

1. Aynı sentetik fixture, cihaz/ağ ve soğuk/ılık koşullarında önce/sonra örnek sayısı, medyan/p95, endpoint sayısı ve ağ zaman çizelgesi kaydedilir. Son onay → ACK ile son onay → typed readback/görünür başarı ayrı ölçülür; tek RPC veya önbellek başarısı bütün akışın süresi diye sunulmaz.
2. Daha az seri ağ işi, mevcut hesabın domain kimliği ve sabitlenmiş native oturum/bearer bağıyla eşdeğer doğrulama sağlar. Farklı hesaba geçiş, aynı kullanıcıda yeni oturum, normal token yenileme, iptal edilmiş oturum, platform yetkisi kaybı ve geç dönen yanıt olumsuzları korunur.
3. İlk yazıdan önce incelenen ödeme sürümü/pending durumu doğrulanır. Tek atomik backend komutu, dondurulmuş payload/operation key ve kayıp ACK sonrası aynı-key kurtarma korunur; ACK sonrasında ikinci yazı yapılmaz. Finans/abonelik yan etkileri istemcide ayrı adımlara bölünmez.
4. Ödeme/organizasyon typed readback'i, tam ID/org eşleşmesi, ilerleyen sürüm ve seçilen kabul/ret durumu korunur. Okuma başarısızsa `saved-unread`, ACK bilinmiyorsa mevcut belirsiz sonuç/kurtarma durumu kalır; iyimser başarı veya otomatik yeni-key/503 retry eklenmez.
5. Çift tıklama/yön değiştirme kilitleri, hesap/org kapsamlı invalidation ve geç yanıt kontrolü korunur. Var olan negatif assertion'lar ve frontend kontrolleri eksiksiz geçer. Backend sözleşmesi ihtiyacı ortaya çıkarsa bu kayıt üzerinden backend değerlendirmesine döner.

Frontend uygulama, onay ve gerçek ekran kabulü bu backend talebiyle verilmiş değildir.

### Frontend uygulaması ve kabul

İlk ödeme yazması, aynı doğrulanmış native oturumda yapılan güncel kaynak kontrolünün bearer'ını kullanır. Token yenilemesi ve kullanıcı tarafından başlatılan aynı-key tekrar, hesabı tekrar doğrular. ACK sonrasında gerçek ödeme ve organizasyon yeniden okunur. [Kontrollü tarayıcı ölçümü](../apps/web/docs/handover.md#xreq-071-olcumu) ve [canlı kabul koşulu](../apps/web/docs/remaining-work.md#ortak-talep-kabulleri) frontend kayıtlarındadır.

<a id="xreq-072"></a>
## XREQ-072 Native Edge yanıt ömrü ve boş 503

### Backend → Yönetim — 23 Kasım 2026

**İstenen karar/teslim:** Ortak native runtime kurulumunda normal worker tamamlanmasının dış HTTP yanıtını iptal etmesini gideren, kaynağı ve binary hash'i doğrulanmış bir düzeltme adayı değerlendirilip mevcut kurulum yetkisiyle kabul edilmelidir. Backend burada yeni runtime fork'u, desteklenmeyen politika, ortak workflow değişikliği veya sınır istisnası uygulamadı. Adayın tam kaynak incelemesi ve native kabulü gerekir; sürüm numarasını yükseltmek tek başına çözüm kanıtı değildir.

**Gerçek hata:** [PR395 / run45161230234 / api-8](https://github.com/SXQHex/FtkSaaS/actions/runs/45161230234/job/137647048862), head `51a01473c99003681137f57f392d08bfb6b48ad8`, tested merge `f9091e8f58e9298605c284d10c439ccc4cb2fcb4`. `calendar_get_v1` yaklaşık 232 ms'de `HTTP503 / content-type:null / 0 byte / x-served-by:base/server` aldı. Güvenli artifact aynı anda `CONNECTION_ABORTED` kaydetti; CPU/bellek/wall-clock uyarısı yok, host bellek koruması geçti. CLI logs penceresi eksiksiz alındı fakat CLI bu akışa user worker Shutdown olayını yazmıyor. Bu yüzden bu CI çağrısının kesin kapanma nedeni kanıtlanmış sayılmaz. İlk ödeme 503'ü de yalnız başarılı bir sonraki koşuyla kapatılmaz. Ayrıntı ve ayrı API11 fixture düzeltmesinin sahibi [backend devridir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#ci503-native-baslangic).

**Bağımsız yeniden üretim:** CLI 3.0.0'ın resmi Edge Runtime 1.77.9 binary'si; kaynak `0dd15ef2281b60ea03413ef5d2a60ebb25b0e21d`, native ELF SHA256 `76954e8efdda8262238f75fe91d9436c9f2df4905f0105669d8bb1175050dbf7`. DB'siz user handler POST gövdesini okuyup `Response.json({ok:true,value:42})` döndürür. Native main, `forceCreate:true`, 256 MB, CPU soft 1000/hard 2000 ms, wall 400000 ms, `noModuleCache:false` ile worker oluşturur. `oneshot` ve gerçek event worker altında şu aktarım sırası yarış penceresini deterministik büyütür:

```js
const response = await worker.fetch(request); // Gerçek user yanıtı 200.
const bytes = await response.arrayBuffer();
await new Promise(resolve => setTimeout(resolve, 15)); // Yalnız teşhis deneyi.
return new Response(bytes, {
  status: response.status,
  headers: response.headers,
});
```

On denemenin tamamı dışarıda boş 503/base/server verdi; native user kapanışları `EarlyDrop`, CPU 7–31 ms. Doğrudan yanıt geçişinde 130 ve ek 500 deneme 200 verdi; doğal CI interleaving'i bu deneyde yakalanmadı. Bu karşılaştırma normal iş tamamlandıktan sonra yanıtın kaybedilebildiğini kanıtlar; 15 ms gecikme bir uygulama çözümü olarak önerilmez. Native `per_request` kontrolü aynı pencerede 10/10 yanıtı korudu; CLI config bu politikayı desteklemediğinden repoya alınmadı.

**Kaynak bulgusu:** [Response resource close](https://github.com/supabase/edge-runtime/blob/0dd15ef2281b60ea03413ef5d2a60ebb25b0e21d/ext/workers/lib.rs#L463-L475), mevcut dış bağlantı token'ını beklemeden request-end sinyali gönderir. `oneshot` supervisor normal `EarlyDrop` ile worker'ı sonlandırır ve runtime drop aynı bağlantı token'ını iptal eder. [Dış sunucu](https://github.com/supabase/edge-runtime/blob/0dd15ef2281b60ea03413ef5d2a60ebb25b0e21d/crates/base/src/server.rs#L238-L247) henüz yanıtı aktarmadıysa geçerli yanıtı 503'e çevirir. Yama, normal worker kapanışını dış yanıtın tamamlanmasına veya gerçek istemci iptaline bağlar.

**Elenen seçenekler:** Mevcut gerçek backend.js, `per_worker`, concurrency 2 ve aynı sınırlarla 148 başarılı GET doğrulamasından sonra 11,36 saniyede RSS 3.164.792 KiB'ye çıktı; mevcut 3 GiB koruması deneyi durdurdu. JS başlangıç düzeltmesi bu worker birikimini çözmüyor. CLI 3.3.0/Edge 1.79.3 ve incelenen upstream main'de kusurun giderildiğine dair kanıt bulunmadı; yeni CLI'nin Kong bağlantı kapasitesi düzeltmesi bu oneshot yaşam döngüsü kusurunun kabulü sayılamaz.

**Kabul ölçütleri:**

1. Düzeltme adayı yukarıdaki deterministik başarılı yanıt senaryosunu, küçük/boş/stream yanıtları ve gerçek istemci iptalini doğru yönetir; worker veya bağlantı sızıntısı oluşturmaz. CPU/bellek/wall-clock ihlalleri başarısız kalır.
2. Desteklenen native kurulum, sabit sürüm ve binary kaynağı doğrulanır. `oneshot`, worker sınırları, mevcut 3 GiB host koruması, concurrency ve test gövdeleri korunur. Farklı bir resmi çalışma modeli önerilirse bellek ve davranış eşdeğerliği ayrıca kanıtlanır.
3. Güncel main üzerinde tam backend core/API/quality kabulü ve kaynak/run/attempt bağları geçer. HTTP 503 veya bozuk JSON için otomatik tekrar, beklenen hata kodunu değiştirme, test atlama veya rastlantısal yeşil koşu kapanış olamaz.
4. Aday kurulum yetkisi, PR birleşmesi ve development teslimi ayrı doğrulanır. Bu yerel runtime bulgusu hosted ödeme gecikmesinin veya hosted Edge sürümünün çözüldüğünü göstermez.

**Kapanış — 24 Kasım 2026.** [PR #413](https://github.com/SXQHex/FtkSaaS/pull/413) paket seçimini `main`e aldı. Sabitlenmiş Edge Runtime paketiyle tam backend CI ve `main` kaynak kabulü doğrulandı. Paket yayımlandı ve sonraki tam CI paketi doğrudan yayından kullandı. [Kurulum ve kabul kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-072-runtime-adayi). Özgün 503 çağrısının kesin kapanma nedeni ve [XREQ-071 hosted ödeme ölçümü](#xreq-071) açık kalır.

## XREQ-073

Frontend [M09 taraması](../apps/web/docs/remaining-work.md#router-query-birlesik) aynı sonuç ve yetkiyle tekil native doğrulama gerektiren okumaları belirledi. Aşağıdaki ihtiyaçlar mevcut istemciyle karşılanamayan kısmı kapsar. Teknik biçimi ve uygulanabilirliği backend değerlendirir.

| Tüketici | Native okumadan gereken çıktı |
|---|---|
| [WF02](workflows.md#wf02) merkez ve Ekip | Erişilebilir tek merkezin saat dilimi ve sürümü. Seçili ekip üyesinin canonical kimliğine ve merkeze bağlı, izin başına etkin değer ve sürüm. |
| [WF03](workflows.md#wf03) Takvim, Genel Bakış, Eğitmen, CRM deneme dersi ve ders talebi | Takvim sorgusunun kendi merkezi, aralığı, kaynağı ve cursor'ı içinde seans durumu, yoklama durumu, sürüm ve görünür görev/etiketler. Yeni seanslı onay için sonuç rezervasyonuna bağlanmış seans kimliği. |
| [WF04](workflows.md#wf04) üye rezervasyonu, seans katılımcıları, CRM kişileri ve Ekip | Üyenin kendi rezervasyon sürümüne bağlı seans başlığı, kendi yoklaması ve geçerli iptal kaynakları. Yönetim sayfalarında mevcut bağımsız kişi okuma yetkisinin izin verdiği canonical ad alanları. |
| [WF02](workflows.md#wf02), [WF03](workflows.md#wf03) ve [WF14](workflows.md#wf14) Stüdyo | Görünen kaynaklar için program, kapanış, müsaitlik, sınıf ataması ve anlaşma özetleri. Aktif sınıflar ve yalnız seçilen eğitmenle sınırlı atama durumu ve yazma sürümleri. |
| [WF08](workflows.md#wf08), [WF10](workflows.md#wf10) ve [WF14](workflows.md#wf14) finans | Kişi ve para birimi başına borç özeti, görünür eğitmen başına kapalı seans sayısı, self aylık hakediş toplamı ve Business raporlarında yetkili merkez toplamları ile birleşik toplam. Dönem, düzeltmeler, sıfır tutar ve para birimi semantiği tekil okumalarla eşleşir. |
| [WF09](workflows.md#wf09) public keşif | Anonim durum/form bağını takvim satırı ayrıntısından bağımsız alabilme. Slug ve center altında kesin yayın kimliğiyle güncel, ziyaretçiye açık etkinliği ve bağlı onay/form sürümünü okuyabilme. |
| [WF15](workflows.md#wf15) Etkinlik ve [WF17](workflows.md#wf17) Platform | Etkinlikte görünür mekân/görevli etiketi ve seçilen kişi/etkinlik/kayıt için geçerli ödeme hazırlığı; Platform'da başvuru kimliğiyle mevcut yetki kapsamındaki kesin kuyruk kaydı ve sürümü. |

**Kabul.** Aynı aktör, native oturum, organizasyon, merkez, plan, canonical veri sahibi ve alan görünürlüğü korunur. Sonuç kümesi görünür kayıt ve seçili dönemle sınırlanır. İzin reddi, kaynak yokluğu, boş sonuç ve sıfır ayrı kalır. Cursor tüm seçicilere bağlanır. İlgili pozitif ve negatif native testler, önce/sonra istek ve satır sayısı, aynı fixture'da gecikme ve ayrı hosted ölçümle doğrulanır. Komut hazırlığı, idempotent yazma ve taze sonuç okuması kendi native kontrolünde kalır.

**Frontend ortam gözlemi · C-ortak.** Development Edge, Stüdyo ve Üyeler’in salt okumalarında HTTP 503 / `TEMPORARY_FAILURE` döndürdü. Backend log korelasyonu için UTC, seçici, API trace, Supabase istek ve Edge yürütme kimlikleri [frontend tanı kaydında](../apps/web/docs/handover.md#c-common-development-503).

<a id="m09-kalan-native-destek"></a>

### Frontend tüketim doğrulaması · 24 Kasım 2026

| Tüketici | Aynı yetki ve çıktıyla ayrı okumayı kaldırmak için gereken destek |
| --- | --- |
| Genel Bakış | Görünür takvim seansıyla aynı sürüme bağlı, mevcut kişi ve aktif oda okumasının izin verdiği eğitmen ve oda adları. |
| Takvim ve Eğitmen Takvimi | Tek cursor içinde oda ve eğitmen koşullarının kesişimi. Eğitmen öznesinin aynı seans sürümündeki aktif sınıf görevinin görünür kanıtı. |
| Eğitmen seans ayrıntısı | Kesin seans başlığı ve yalnız ilgili `person_get_v1` yetkisiyle görünür yoklama ve eğitmen adları. Kişi ayrıntısına izin yoksa ad gizli kalır. |
| Üye rezervasyonları ve üye profili | Self özette aynı seansın görünür sürümü, türü, disiplini ve izinli oda/eğitmen etiketleri. Yönetici profilindeki yoklama görünürlüğü kendi yetkisine bağlı kalır. |
| Etkinlik iç mekânı | Yetkili etkinlik mekân etiketi ile aynı merkezdeki aktif oda kaydının eşdeğerliği. Oda devre dışıysa aktif oda etiketi dönmez. |
| Stüdyo ve çekmeceleri | Görünür kaynak/dönemde kişi-anlaşma, sınıf-program, kaynak-kapanış ve eğitmen-müsaitlik ilişkileri. Yetki, sayfa kapsamı ve komutun beklediği güncel kaynak sürümleri korunur. |
| Public yayın durumu ve başvuru | Development Worker’da `context`, kesin `event` ve ayrıntılı takvim kiplerinin yayımlanmış şema ile eşliği. Görünür etkinlik, bağlı güncel form/onay ve anonim erişim aynı kalır. |

İlk anonim development Worker denemesinde yerel `spa-validators` şemasının kabul ettiği aynı sentetik slug ve merkezle klasik takvim `200`, `context`, `event` ve `include_details:true` takvim isteği `400 VALIDATION_FAILED` döndürdü. Sırasıyla Cloudflare `cf-ray` değerleri `a5f945116896810f-MXP`, `a5f9450efaa6810f-MXP`, `a5f945109fe95230-MXP` ve `a5f945144897810f-MXP`. İstek gövdeleri [backend gateway kabulündeki](../apps/backend/tests/public-program-discovery-acceptance.mjs) kiplerle yapısal olarak eşleşiyor. [Development gateway sözleşmesi](client-integration.md)

Backend takip tesliminden sonra frontend yedi tüketiciyi yeni native alanlara bağladı. Anonim development Worker tekrarında klasik takvim, `context` ve `event` `200` ve `no-store` döndürdü. [Frontend kaynak ve ölçüm kaydı](../apps/web/docs/handover.md#m09-kaynak-ve-olcum).

<a id="xreq-073-backend-degerlendirmesi"></a>
### Uygulama öncesi backend değerlendirmesi · 24 Kasım 2026

**Karar önerisi.** Talep kısmen karşılanıyor. Önce mevcut işlem sonucu ve yetkili projeksiyonlar tüketilebilir. Kalan okumalar mevcut okuyuculara dar seçiciler veya isteğe bağlı alanlar olarak eklenmeli. Kaynak incelemesi `eda71119a383214c7052c01dfe8d94437158aff4` üzerinde yapıldı. Son birleşimin [kaynak doğrulaması](https://github.com/SXQHex/FtkSaaS/actions/runs/45289635510) başarılı.

| Alan | Mevcut durum ve önerilen backend işi |
|---|---|
| Merkez ve Ekip | `CenterView` saat dilimi/sürüm taşıyor. Düz `centers_list_v1` istek kapsamındaki `center_id` değerini doğrulasa da [ortak SQL okuyucusu](../apps/backend/supabase/migrations/20261119150000_centers_list_rls.sql) görünür merkezleri bu kimlikle süzmüyor. Seçici verilince tek merkezi döndürme aynı RPC'de Edge/Data API eşliğiyle sağlanmalı. `include_setup_status:true` tek merkeze iner fakat canlı CM kapısı ister. [İzin okuyucusu](../apps/backend/database/permission-and-plan-discovery.sql) her kişi/merkez/izin için kayıtlı override ve yazıcının kişi sürümünü veriyor. Aynı yetkiyle seçili canonical kişi için desteklenen izinler tek okumada döndürülebilir. Override varlığı, yazma sürümü ve etkin izin ayrı alanlardır. Etkin değer yalnız ilgili native yetki koşuluyla belirlenmeli. |
| Takvim ve özel ders | `calendar_get_v1` zaman, kaynak ve mevcut etiket projeksiyonunu taşıyor. Seans yaşam döngüsü, yoklama durumu ve sürüm için ek `session_get_v1` gerekiyor. Görünür sayfaya isteğe bağlı dar seans özeti eklenmeli. Görev/etiket alanı eklenirken detay okuyucusuyla alan yetkisi eşlenmeli. [Özel ders onayı](../apps/backend/database/p01-lesson-requests.sql) yeni veya mevcut seansla onayda `Mutation.related` içinde kesin seans ve rezervasyon kimliklerini zaten döndürüyor. Normal ACK bu iki kimliği kullanabilir. Canlı okuma korunur. ACK kayıpsa ve mevcut receipt/readback iki kimliği sağlamıyorsa kesin rezervasyon seçicisi veya yetkili talep detayındaki sonuç bağı ele alınır. |
| Üye rezervasyonu ve kişi adları | `include_source_summary` rezervasyonun atanmış satışını anlatır. Seans başlığı, kişinin kendi yoklaması ve iptal bağlamı mevcut `ReservationView` içinde yok. Görünür rezervasyonun kendisine bağlı, kapsamı sınırlı bir self özeti eklenmeli. Yoklama/iptal kuralı, yoklama sonucu yokluğu ve erişim reddi ayrılmalı. Yönetim satırlarına canonical ad yalnız aynı aktör `person_get_v1` üzerinden o alanı okuyabiliyorsa eklenmeli. Bir atama veya CRM kaydının görünür olması kişi detay yetkisi vermez. [Mevcut kaynak özeti](../apps/backend/database/reservation-source-summary.sql) |
| Stüdyo | Program, kaynak kapanışı, müsaitlik, anlaşma ve sınıf ataması ayrı native okuyucularda var. [Sınıf ataması okuyucusu](../apps/backend/database/class-duty-management.sql) etkin sınıf, seçili kişi ve görev için kesin atama durumu ile satır sürümünü veriyor. Önce seçili eğitmenin görünür aktif sınıf sayfasına bu dar atama projeksiyonu eklenmeli. Kaynak özetleri ancak aynı görünür kaynak ve tarih kapsamındaki ölçüm gerekçelendirirse eklenmeli. Yazma için kullanılan gerçek sürüm ve taze doğrulama korunur. |
| Finans ve rapor | Üye dizininde `include_member_summary` zaten görünür sayfada kişi başına ve para birimine göre açık borcu veriyor. Bu, tarih filtreli rapor veya hareket dökümüyle aynı ölçüm değildir. [Üye özeti](../apps/backend/database/member-page-summary.sql) · [Eğitmen dizini](../apps/backend/database/instructor-finance-directory.sql) üst düzeyde kişi seçicili kapanmış seans sayısını veriyor. Liste satırına aynı `distinct session_id`, asıl hakediş ve dönem koşullarıyla sayaç eklenebilir. Self aylık özet için `earnings_list_v1` yetkisi altında mevcut hareketlerin işaretli neti para birimi başına hesaplanmalı. Yönetici toplamı farklı bir yetki ve ölçüme sahip. `report_get_v1` seçili yetkili merkez kümesinin sayfadan bağımsız birleşik toplamını zaten veriyor. Gerekirse aynı fact kümesine merkez kırılımı eklenmeli. Farklı para birimleri veya oranlar doğrudan toplanmamalı. [Rapor SQL'i](../apps/backend/supabase/migrations/20261119170003_sql_report_pagination.sql) |
| Public keşif | `include_details:true` mevcut [public program okuyucusunda](../apps/backend/database/public-program-discovery.sql) durum/form bağını takvim satırlarıyla birlikte getiriyor. Ayrı satır taraması yapmayan bağlam modu ve slug/center/yayın kimliğiyle sınırlandırılmış görünür etkinlik modu gerçek açıklar. Her ikisi mevcut public yayın/form çözümleyicisini paylaşmalı. Yanlış veya kapalı slug/yayın özel tenant varlığını açmamalı. |
| Etkinlik ve Platform | Etkinlikte venue ve görev kimliği var. Görünür oda ve görevli adı ancak ilgili okuma yetkisiyle projekte edilmeli. Etkinlik detayındaki ödeme özeti, görünür kayıttan mevcut borç ve hazırlık kimliğini gösterebiliyor. Kimlik varsa `event_payment_get_v1` kullanılabilir. Kayıt oluşmadan kesin hazırlık keşfi gerekiyorsa etkinlik + canonical kişi, kayıt varsa buna ek olarak kayıt kimliğiyle salt okunur seçici gerekir. Hazırlık oluşturma ayrı komut olarak kalır. [Etkinlik finansı](../apps/backend/database/event-directory-finance.sql) · [Kurulum kuyruğu](../apps/backend/database/studio-setup-requests.sql) başvuru kimliğiyle daralmıyor ve sürüm taşımıyor. Önce mevcut platform kuyruğuna kimlik seçicisi eklenmeli. Sürüm ancak hangi komutun hangi değişikliği algılaması gerektiği belirlenirse sözleşmeye alınmalı. |

**Önerilen sıra.** İlk dilim tek merkez, seçili Ekip üyesi ve takvim sayfası. Sonraki dilim rezervasyon/kişi ve seçili eğitmen okumaları. Finans, public, etkinlik ve Platform projeksiyonları kendi eşdeğerlik kanıtlarıyla ilerler. Sayfa zenginleştirmelerinde önce yetkili sayfa seçilir, ardından yalnız o satırlar zenginleştirilir. Aynı sonucu üreten eski/yeni çağrılar aynı sentetik fixture'da karşılaştırılır. Karşılaştırma istek ve sonuç satırı sayısı, süre, farklı tenant/rol/plan retleri, sürüm ve cursor değişimini kapsar. İstek sayısından gecikme kazanımı çıkarılmaz. Hosted ölçüm ve frontend kabulü açık.


<a id="xreq-073-backend-uygulamasi"></a>
### Backend uygulaması

[PR #412](https://github.com/SXQHex/FtkSaaS/pull/412) ile main’e alınan okumalar aşağıdadır. [Kaynak bağlı kabul ve development teslimi](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-073-backend-kabulu) ile [kalan işler](../apps/backend/docs/remaining-work.md#xreq-073) backend kayıtlarında izlenir.

| Alan | Native sözleşme |
|---|---|
| Merkez ve Ekip | Kesin `centers_list_v1.center_id` ve seçili canonical kişi için `permission_summary:true`. Kişi yazma sürümü, override sürümü ve canlı personel grant sonucu ayrı. |
| Takvim, rezervasyon ve Stüdyo | Sayfa kapsamlı `include_session_summary`, rezervasyon sahibine `include_self_summary`, aktif sınıf sayfasında seçili eğitmen için `class_assignment_instructor_id`. |
| Finans | Öznenin sınırlı döneminde işaretli net toplam `summary_only:true`, eğitmen dizini satırında `include_closed_session_count:true`. Tahsilat/borç ve yoklama Business raporlarında mevcut `group_by:center` ile birleşik `totals` birlikte kullanılabilir. |
| Public ve Platform | `public_calendar_get_v1` için bağımsız `context` ve kesin `event` modu. `studio_setup_list_v1.setup_request_id` ile mevcut yetki içinde tam kimlik seçimi. |

[PR #419](https://github.com/SXQHex/FtkSaaS/pull/419) ile Ekip, CRM takip ve rezervasyon satırlarına yetkili canonical ad, etkinlik detayına yetkili oda ve görevli etiketleri, etkinlik ödemesine kesin hazırlık seçicisi eklendi. Kayıp özel ders onayı, mevcut makbuz ve talep okumasından kesin rezervasyon ve seans kimliğiyle doğrulanabilir. Platform kuyruğunda mevcut yazma önkoşulu açık durumun satır kilidi altında denetlenmesidir. Public etkinlik modu mevcut slug ve merkez form bağını kullanır.

24 Kasım 2026 kullanıcı kararıyla backend teslim takibi kapatıldı. [Kaynak, CI, development ve ölçüm kapsamı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-073-backend-kabulu). İstemci kabulü [M09 kaydındadır](../apps/web/docs/remaining-work.md#router-query-birlesik).

Yerel PostgreSQL 17 üzerinde aynı sentetik sayfada üç seans ve bir etkinlikle 30 karşılaştırma yapıldı. Takvim + seans ayrıntıları 4 RPC ve 7 satırdan 1 RPC ve 4 satıra indi. p50 36,95 ms → 15,42 ms, p95 43,63 ms → 22,50 ms. Ölçüm native RPC ve SQL süresini kapsar. Edge ve ağ bu ölçüme dahil değildir.

<a id="xreq-073-backend-takip"></a>
### Backend takip teslimi · 24 Kasım 2026

Takip maddelerindeki yerel okuma boşlukları mevcut [takvim ve seans](workflows.md#wf03), [üye rezervasyonu](workflows.md#wf04), [yoklama](workflows.md#wf07), [Stüdyo kaynakları](workflows.md#wf02), [anlaşma](workflows.md#wf14) ve [etkinlik](workflows.md#wf15) okuyucularına eklendi. Yetkili satırlar ve gerçek kaynak sürümleri korunur. Takip paketi [backend kabulüyle](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-073-takip-kabulu) teslim edildi. Ekran entegrasyonu ve ölçümleri [Frontend M09](../apps/web/docs/remaining-work.md#router-query-birlesik) izler.

Public okuma kipleri daha önce yayımlanmış sözleşmeyi kullanır. Ayrı development Worker kurulumunun kaynak ve karşılaştırma kanıtı [backend devrindedir](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-073-development-worker).


## XREQ-074

[MONO-02](../apps/web/docs/remaining-work.md#monorepo-geçişi) eski `/organizasyon/{org_id}/seans/{session_id}` bağlantısının oturum sonrası seansın gerçek merkezinde açılmasını gerektirir. Talep açıldığında [kesin seans okuyucusu](functions.md) org ve seans kimliğinden yetkili kaydı çözüyordu. O sırada yayımlanan [`SessionView`](../packages/api-contracts/src/generated.ts) bu kaydın `center_id` alanını taşımıyordu. [Yönetim](../apps/web/src/routes/o.$orgId.c.$centerId.sessions.$sessionId.tsx), [eğitmen](../apps/web/src/routes/instructor.sessions.$sessionId.tsx) ve [öğrenci](../apps/web/src/routes/member.reservations.tsx) hedefleri merkez kapsamıyla çalışıyor.

**Frontend ihtiyacı.** Mevcut `session_get_v1` veya eşdeğer dar native okumada, `org_id` ve `session_id` ile okunan kaydın gerçek merkezi aynı yetki ve sürüm bağlamında dönmeli. İstemci bu alanı kullanarak merkezleri tek tek sorgulamadan ve takvim sayfalarını taramadan hedefi çözebilmeli. İstek veya yanıtın teknik biçimini backend sahibi belirler.

**Kabul.** Birden fazla erişilebilir merkezi olan yetkili kişide okuma doğru seansı ve gerçek merkezi döndürür. Öğrenci yalnız kendi yetkili seansına, eğitmen yalnız canlı görevinin izin verdiği seansa ulaşır. Başka organizasyon, yanlış merkez, ilgisiz kişi ve erişim kaybı mevcut native retleri korur. Ek alan mevcut rol, plan ve alan görünürlüğünü genişletmez. Yayımlanan tip ve development kaynağı doğrulanınca frontend giriş dönüşünü ve rol bazlı hedefleri gerçek ICS bağlantısıyla sınar. [Yayımlama sırası](client-integration.md#statik-spa-transportu) sürer.

<a id="xreq-074-backend"></a>
### Backend uygulaması

Kesin merkez `session_get_v1` çağrısındaki `include_center_id:true` seçeneğiyle alınır. [İstek, yanıt ve yetki sınırı](workflows.md#wf03) · [Backend teslim ölçütleri](../apps/backend/docs/remaining-work.md#xreq-074).

<a id="xreq-074-frontend"></a>

### Frontend talep eden kabulü

25 Kasım 2026'da [PR #451](https://github.com/SXQHex/FtkSaaS/pull/451) ile [development'a yayımlanan](https://github.com/SXQHex/FtkSaaS/actions/runs/45500395186) kesin merkez alanının gerçek ICS tüketimi öğrenci ve eğitmenle kabul edildi. [MONO-02 kapanışı](../apps/web/docs/handover.md#mono-02-kaynak-ve-ortam) kaynak, rol, merkez ve istek kanıtının sahibidir.

## XREQ-075 Ekip davetinde rol atama

Ekip daveti sayfası aynı kişi ve merkez için mevcut davet ile rol atama komutlarını kullanabilir. Davet oluşturulduğunda rol atama düğmesi hesap bağlantısı beklemez. Davet kabulüne kadar atama bekler. Kabulden sonra ekip listesi mevcut okuyucusuyla etkin rolü aynı atama ID’siyle gösterir. Davet yenilenirse seçilen roller yeni davet için yeniden atanır. [Komut sırası ve kabul](workflows.md#wf04).

**Backend teslimi.** Rol ataması isteğe bağlıdır. Önceden rol atanmadan davet kabul edilebilir. Hesabı bağlı kişiye mevcut komutlarla doğrudan rol atanabilir. [Kaynak, native CI ve development kanıtı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-075-backend-kabulu).

**Frontend değerlendirmesi.** Davet ve aynı kişiye rol atama kabulü kapandı. Bekleyen rollerin okuması [XREQ-083](#xreq-083) kapsamında doğrulandı. [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-görsel-ve-native-kabulü).

## XREQ-077

**Frontend talebi · Ekip izin matrisi.** İzinler sekmesi birden fazla kişinin izinini yan yana gösterir. [WF02](workflows.md#wf02) içindeki `management_state_get_v1` izin özeti tek `person_id` kabul eder. İzin matrisi bu okuyucuyla kişi başına ayrı istek gerektirir.

**Kabul.** Seçili merkezde matrise uygun ve çağırana görünür kişilerin güncel izin özetlerini aynı yetkili, sayfalı okumada döndür. Kayıtlı seçim, etkili izin ve düzenlenebilirlik ayırt edilebilsin. Mevcut canlı yetki, plan ve yazma sürümü sınırları korunsun. Yanlış organizasyon, merkez veya sayfa imleci yetkisiz sonuç döndürmesin. Backend sahibi okuma biçimini belirler. [Frontend kabulü](../apps/web/docs/remaining-work.md).

**Backend uygulaması.** `management_state_get_v1` üzerindeki `permission_set_v1` seçicisi `key:{directory:'center'}` ile mevcut kişi özetlerini seçili merkezde sayfalar. Çağrı, alanlar ve yazma sonrası yeniden okuma [WF02](workflows.md#wf02) kapsamındadır. Backend teslimi: [#482](https://github.com/SXQHex/FtkSaaS/pull/482) main `622be97ce65732ade4c91611fae3f4898dc2c544` üzerinde birleşti; [aday](https://github.com/SXQHex/FtkSaaS/actions/runs/45915936914), [main kanıtı](https://github.com/SXQHex/FtkSaaS/actions/runs/45916650851) ve [development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/45916715605) başarılı.

## XREQ-078

Web istemcisi komutu hazırlayıp `request_id` eklerken seçilen istek biçiminin zorunlu alanlarını korumalı. Dört çağrı etkileniyor. `permission_set_v1` tek izin veya `grants` listesi, `attendance_mark_v1` tek rezervasyon veya aynı seansın `entries` listesi alır. `sale_preview_v1` ilk satış girdilerini veya belge kabulünden sonra özgün `document_purchase_id` değerini alır. `event_registration_cancel_v1` kesin kayıt veya ödeme hazırlığı kimliğinden birini alır. Ekip izinlerinin test verisi de tekli ve toplu biçimleri ayırt etmeli. [Yetki](workflows.md#wf02) · [Yoklama](workflows.md#wf07) · [Satış](workflows.md#wf05) · [Etkinlik](workflows.md#wf15)

**Frontend değerlendirmesi.** [PR #479](https://github.com/SXQHex/FtkSaaS/pull/479) hazırlanan isteğin seçili biçimini `request_id` eklenene kadar korur. Ekip fixture’ı iki izin biçimini de işler. [Frontend kabulü](../apps/web/docs/remaining-work.md#xreq-078-istemci-uyumu) kapandı.

## XREQ-079

**Frontend talebi · Personel rolü kaldırma önizlemesi.** Ayarlar → Ekip, seçili merkezde Personel rolü kaldırılmadan önce kaybedilecek yetkileri, açık işleri ve gerekirse devir seçimini gösterebilmeli. `role_revoke_v1` aktif Personel atamasını kaldırabilir. Personel önizlemesi ve devir için [WF02’deki](workflows.md#wf02) aynı merkez sözleşmesi kullanılır. [Referans](../apps/web/design-reference/index.html) · [WF02](workflows.md#wf02).

**Kabul.** Yetkili önizleme seçili merkezin gerçek Personel atamasını ve sürümünü kullanır. Diğer aktif roller hesaba katılarak kaybedilecek etkin yetkiler, kaldırmadan etkilenen açık işler ve gerekiyorsa uygun devir alıcıları döner. Yetki kaybı veya açık iş bulunmayan durumlar açıkça ayırt edilir. Gerekli devir ile rol kaldırma tutarlı biçimde uygulanır. Uygulama güncel atama, iş, alıcı ve yetki durumunu yeniden denetler. Değişen önizleme, uygunsuz alıcı veya başka merkez ve organizasyon kapsamı reddedilir. Başarı sonrası ilgili rol ve iş kaynakları yeniden okunabilir. Güncel istek ve yanıt biçiminin sahibi [WF02](workflows.md#wf02) ve makine sözleşmesidir. [Frontend kabulü](../apps/web/docs/remaining-work.md).

## XREQ-080

**Frontend talebi · Bekleme listesi satırları.** [Seans Detayı hedef çizimi](../apps/web/design-reference/index.html#seans) bekleyen üyenin adı altında kategoriyi, gerçek paket adını ve varsa kalan hakkı gösterir. Teklif verilemiyorsa satırda gerekçesi, sonuçlananlarda işlemin gerçekleştiği zaman görülür. Bu bilgileri sağlayan [WF19 seans dizini](workflows.md#wf19) #520 ile yayımlandı. Borç engelinde dizin engel kodunu verir. Çizimdeki borç tutarını göstermek için ek yetkili veri gerekir.

**Kabul.** Yetkili seans sayfasında sunucunun ilgili gördüğü gerçek paket sürümü ve adı, varsa kalan kredi ve gösterilebilir teklif engeli okunabilmeli. Birden fazla paket varsa seçim ve uygunluk sunucunun iş kuralına dayanmalı. Paket yokluğu ile paket bilgisine erişim yokluğu ayırt edilebilmeli. Sonuçlanan teklif ve teklifsiz ayrılış için gerçek sonuç zamanı, teklifin bitiş zamanından bağımsız okunabilmeli. Mevcut kişi, seans, merkez, plan ve hak okuma yetkileri korunmalı. Alanların teknik biçimini backend sahibi belirler. [Frontend kabulü](../apps/web/docs/remaining-work.md).

## XREQ-081

**Frontend talebi · Üye Profili.** [Hedef çizim](../apps/web/design-reference/index.html#uye) kullanılabilir ve toplam krediyi, yaklaşan rezervasyon adedini, son 90 gün yoklama özetini ve kişinin takvim bağlantısının durumunu gösterir. `people_list_v1` toplam krediyi ve süreli paketin bitişini yetkili sayfa özetiyle yayımlar. `person_get_v1` aynı ek alanları seçen bir istek bayrağı sunmaz. Yayımlanan profil özeti yalnız sıradaki rezervasyonu verir. Rezervasyon ve yoklamanın cursor satırları profil göstergelerinin toplamı değildir. `calendar_links_get_v1` hesap sahibinin okumasıdır ve başka bir üyenin kimliğini kabul etmez.

**Kabul.** Hak göstergesi yayımlanmış yönetim listesindeki seçili merkez ve hak kurallarıyla aynı toplamı kullanabilmeli. Yaklaşan rezervasyon ile son 90 günün kapanmış yoklama sayıları görünür ve yetkili kayıtlar üzerinden okunabilmeli. Hesaplanamayan veya erişilemeyen ölçüler gerçek sıfırdan ayırt edilebilmeli. Takvim bağlantısı durumu yönetim rolüne gösterilebiliyorsa okuma yalnız durum ve varsa oluşturulma zamanını kapsamalı. Bağlantı adresi, token ve değiştirme yetkisi hesap sahibinde kalmalı. Okuma biçimi, sayımların zaman sınırı ve bağlantı durumunun yönetim rolüne açıklanması backend değerlendirmesinde belirlenir.

**Backend uygulaması.** [WF04](workflows.md#wf04) seçili merkezin hak, rezervasyon, yoklama ve [takvim](workflows.md#wf09) projeksiyonunu yayımlar. [WF06](workflows.md#wf06) rezervasyonun kendi kredi tahsisini, [WF08](workflows.md#wf08) kişi ve merkeze bağlı finans geçmişini tanımlar. Makine sözleşmesinde yeni alanlar yalnız açık seçime bağlıdır.

**Rezervasyon ve ödeme satırları.** Hedefte rezervasyonun kendi hak hareketi ile üyenin gerçek paket satışları ve etkinlik ödemeleri de listelenir. [WF06 kaynak özeti](workflows.md#wf06) atanmış satışın güncel toplamlarını yayımlar. Rezervasyona özel ayırma, tüketme ve iade miktarı bu toplamlardan çıkarılamaz. [WF08](workflows.md#wf08) içindeki `finance_get_v1` kişi ve para birimi kapsamlı nakit hareketlerini döndürür. Yetkili merkez finans dizini satış içerir fakat talebi kesin `person_id` ile sınırlayan bir alanı yoktur. Profilin mevcut yetkileriyle rezervasyona ait gerçek hak hareketi ve üyeye ait satışın paket adı, tarihi ve tutarı okunabilmeli. Ödeme geçmişi için geçerli para birimi kapsamı sunucudan doğrulanabilmeli. Merkez geneline ait veriler üye adına okunmamalı, satış, etkinlik ödemesi ve nakit tahsilat gerçek kaynaklarıyla ayrı satırlar olarak kalmalı.

## XREQ-082

**Frontend talebi · Ders Programı.** Kullanıcı seans değişikliğini kaydetmeden önce «Üyelere bildirim gönder» tercihini seçebilmeli. Talep kaydedildiğinde seans değişikliği sözleşmesi bu tercihi almıyordu. Başarılı değişiklik, değişen her seansın aktif rezervasyon sahiplerine otomatik uygulama içi bildirim üretiyordu. [Hedef çizim](../apps/web/design-reference/index.html#program) · [Seans değişikliği](workflows.md#wf03) · [Bildirim](workflows.md#wf11)

**Kabul.** Yetkili çağıran seçili merkezde «Yalnız bu seans» veya «Bu ve sonraki seanslar» kapsamında önizleme alırken tercihi seçebilir. Onaylanan tercih uygulamaya bağlanır. Açık seçim başarılı değişiklikte yalnız etkilenen seansların etkin rezervasyon sahiplerine seans referanslı bildirimi bir kez üretir. Kapalı seçim bu üye bildirimini üretmeden seans değişikliğini uygular. Tercih göndermeyen mevcut istemciler yayımlanmış otomatik bildirim davranışını kullanır. Değişen tercih güncel önizleme gerektirir. Uygulanmamış önizleme, başarısız veya geçersiz işlem ve aynı anahtarla tekrar yeni bildirim üretmez. Mevcut organizasyon, merkez ve `schedule.manage` sınırları ile işlemi yapan kişinin ACK bildirimi geçerlidir. Alanın biçimini backend sahibi belirler. [Frontend kabulü](../apps/web/docs/remaining-work.md#ders-programi-cizim-uyumu)

**Backend uygulaması.** İsteğe bağlı `notify_members` seçimi önizlemeye bağlanır. Uygulama önizlemedeki seçimi kullanır. Alan gönderilmediğinde otomatik bildirim sürer. Backend teslimi: [#545](https://github.com/SXQHex/FtkSaaS/pull/545) main `b1c98d8aeefe48b87bf86c5343eeed1de0e108e9` üzerinde birleşti; [aday](https://github.com/SXQHex/FtkSaaS/actions/runs/47410983365), [main kanıtı](https://github.com/SXQHex/FtkSaaS/actions/runs/47412161188) ve [development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/47412252575) başarılı. [Çağrı sırası](workflows.md#wf03) · [Bildirim davranışı](workflows.md#wf11)

## XREQ-083

**Frontend talebi · Bekleyen davetin rollerini yeniden okuma.** Ayarlar → Ekip, davet kabul edilmeden önce kişi ve merkez için kaydedilen bekleyen rolleri sayfa yenilemesinden veya yeni oturumdan sonra yeniden okuyabilmeli. Bu atamaları oluşturma ve kabul sonrası etkin okuma [XREQ-075](#xreq-075-ekip-davetinde-rol-atama) kapsamında mevcut.

**Kabul.** Yetkili Ekip çağıranı, seçili organizasyon ve merkezdeki gerçek açık davete bağlı rol atamalarını bekleyen durumuyla okuyabilir. Görünür atamalar geçerli davetle sınırlıdır. Kabul edilen atamalar mevcut etkin rol okumasında görünür. Sonuç yalnız yönetim için gereken davet ve atama bilgilerini kapsar. [WF04](workflows.md#wf04) · [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-api-karsiliklari)

**Frontend değerlendirmesi.** [#550](https://github.com/SXQHex/FtkSaaS/pull/550) main’de ve [development dağıtımı](https://github.com/SXQHex/FtkSaaS/actions/runs/47442983614) başarılı. [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-api-karsiliklari) kapandı.

## XREQ-084

**Kullanıcı kararı · İptal.** Ayarlar → Ekip’teki «Bu kişi olarak görüntüle» özelliği görsel ve işlevsel kabul kapsamından çıkarıldı. [Ekip kabulü](../apps/web/docs/remaining-work.md#ekip-görsel-ve-native-kabulü)

## XREQ-085

**Frontend talebi · Merkez yöneticisi rolünü kaldırma önizlemesi ve iş devri.** Ayarlar → Ekip, `center_manager_revoke_v1` öncesinde seçili atamanın kaldırılma etkisini okuyabilmeli, gereken devir için uygun alıcıları gösterebilmeli. Personel rolü için önizleme ve devir [XREQ-079](#xreq-079) kapsamındadır. [WF02](workflows.md#wf02)

**Kabul.** Önizleme güncel atama ve sürümden, kişinin kalan etkin rollerini hesaba katarak kaybedilecek izinleri, etkilenen açık işleri ve gerekiyorsa yetkili devir alıcılarını döndürür. Mevcut merkez yöneticisi kaldırma kuralları korunur. Devir ve kaldırma, açık onaydan sonra aynı işlemde doğrulanır ve uygulanır. Atama, etki veya alıcı değişirse güncel önizleme ve onay alınır. [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-api-karsiliklari)

**Frontend değerlendirmesi.** [#550](https://github.com/SXQHex/FtkSaaS/pull/550) main’de ve [development dağıtımı](https://github.com/SXQHex/FtkSaaS/actions/runs/47442983614) başarılı. [Frontend kabulü](../apps/web/docs/remaining-work.md#ekip-api-karsiliklari) kapandı.

## XREQ-086

**Frontend talebi · Plan sınırı hata ayrıntısı.** Durum kartı, reddedilen işlemin ulaştığı sınırın adını, varsa kullanımını ve eşik değerini göstermeli. Yayımlanmış `PLAN_LIMIT_REACHED` hata kodu, aktif üye, merkez, dışa aktarma boyutu ve tutulacak kaynak seçimi gibi farklı sınır kararlarında kullanılır. `subscription_get_v1` yetkili aboneye planın kullanım ve sınır projeksiyonunu verir. Bu okuma, hata anında işlemi durduran kuralın kimliğini vermez. [Hata sözleşmesi](client-integration.md) · [Plan ve abonelik](workflows.md#wf13)

**Kabul.** Hata ayrıntısı, mevcut yetki ve kapsam denetiminin izin verdiği ölçüde kararı üreten gerçek sınırın tipli kimliğini ve geçerliyse birimini, kullanımını ve eşik değerini taşır. Aynı organizasyonda birden çok sınır dolu olduğunda yanıt, o isteği durduran kuralı belirtir. Eşik ve kullanım mevcut plan politikasından ve aynı kararın kapsamından gelir. Mevcut hata kodu, yeniden deneme, rol ve veri görünürlüğü kuralları korunur. Ayrıntının biçimini backend sahibi belirler. [Frontend kabulü](../apps/web/docs/remaining-work.md#ortak-durum-görünümleri-3)

**Frontend değerlendirmesi.** İsteğe bağlı `error.plan_limit` ve yetkili CSV iş ayrıntısı [#552](https://github.com/SXQHex/FtkSaaS/pull/552) ile yayımlandı. Main kabulü ve development teslimi aynı `28b8bc843dca88e2bf89882b39b260b6cfb8c944` kaynakta geçti. [Main kabulü](https://github.com/SXQHex/FtkSaaS/actions/runs/47462150020) · [Development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/47462216475) · [Frontend kabulü](../apps/web/docs/remaining-work.md#ortak-durum-görünümleri-3)

## XREQ-087

**Frontend talebi · Herkese açık üst bant.** Kullanıcı organizasyon ve merkez adını, yayımlanan işletme telefonuyla birlikte masaüstü ve mobil üst bantta görmek istiyor. Güncel kapalı adresin açıklaması, işletme yayımlamayı seçtiğinde iletişim e-postasını gösterir. [WF09](workflows.md#wf09) · [Public profil yetkileri](settings.md#public-işletme-alanları-tüketicisi)

**Kabul.** Açık adreste bağlam okuması ve program okuması, aynı adrese ve varsa kesin merkeze ait ortak yayımlanmış üst bant verilerini verir. Kapalı adreste işletme kimliğinin görünürlüğü ayrıca açık ürün kararı ve işletmenin yayın tercihi gerektirir. Tanınmayan, eski veya yayın izni bulunmayan adresler mevcut anonim sonucu korur. Üst banttaki telefon ve hedef açıklamadaki iletişim e-postası, ilgili işletme kapsamının yayımlanmasına izin verdiği alanlardan gelir. Program satırları ve başvuru formu gerçek yayın durumuna bağlı kalır. Yanıtın biçimi ile yayın doğrulamasını backend sahibi belirler. [Frontend kabulü](../apps/web/docs/remaining-work.md#yayinda-olmayan-sayfa-kabulu)

**Backend sözleşmesi.** Kullanıcı güncel kapalı adreste işletmenin izniyle ad, telefon ve e-posta gösterimini onayladı. Backend bu izni mevcut profil ayarlarından okur. Yayın ve başvuru kapıları [WF09](workflows.md#wf09) üzerinden uygulanır. [Backend teslim kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-087--herkese-açık-üst-bant)

**Frontend değerlendirmesi.** Açık yayın desteği [#563](https://github.com/SXQHex/FtkSaaS/pull/563), kapalı yayın desteği [#564](https://github.com/SXQHex/FtkSaaS/pull/564) ile main’e girdi. Kapalı yayın desteği `0e26634d48554b33be9e5b256fee31271848f3ac` kaynağında main ve development kabulünden geçti. Frontend, yayın durumunu ve izinli profil alanlarını aynı yanıttan okur. Kapalı yayında metin merkez profiline, merkez profili yoksa organizasyon profiline dayanır. [Main kabulü](https://github.com/SXQHex/FtkSaaS/actions/runs/47533395584) · [Development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/47533460057) · [Frontend kabulü](../apps/web/docs/remaining-work.md#yayinda-olmayan-sayfa-kabulu)

## XREQ-088

**Frontend talebi · Claude Code ajan araçlarının CI kapsamı.** Frontend hedef çizim eşitlemesi Claude Code ajan ekibiyle yürütülecek. Ekip tanımları `.claude/agents/`, onaylanan beceri kopyaları `.claude/skills/`, paylaşılan izin kuralları `.claude/settings.json` ve kök kuralları içeri alan `CLAUDE.md` (`@AGENTS.md`) dosyalarında tutulur. Bu yollar uygulama kaynağı değildir. Mevcut sınıflandırıcı yalnız `.agents/` önekini ajan aracı sayar (`apps/backend/scripts/ci/agent-tooling.mjs`); `scope.mjs` içindeki `ownerOf`, eşleşmeyen yollar için `UNCLASSIFIED_SOURCE` hatası verir. Bu nedenle bu dosyaları içeren bir aday kapsam seçiminde durur.

**Kabul.**

1. **Kapsam.** Kök `CLAUDE.md` ve kökteki `.claude/` altındaki izlenen dosyalar `agents` sahibine sınıflanır. Kapsam yalnız kök dizindir; `apps/web/CLAUDE.md` gibi alt klasör dosyaları mevcut önek kuralıyla kendi alan sahibine düşer. `.claude-other/` gibi benzer adlı yollar `agents` sayılmaz.
2. **Yürütme etkisi olan yapılandırma.** `.claude/settings.json` ve `.claude/hooks/**` hook, izin ve MCP sunucusu tanımlayabildiği için `agents` kapsamında kalır ama `source.mjs` içindeki `policyPath` korumasından muaf tutulmaz; trusted inceleme kapısından geçer. Backend, bunun yerine sınıflandırıcıda `hooks` anahtarını reddetmeyi seçebilir; seçim backend sahibindedir.
3. **Yerel ayar dosyası.** `.claude/settings.local.json` kök `.gitignore` dosyasına eklenir. Bu yol izlenirse `ownerOf`, izlenen `.env` korumasında olduğu gibi hata verir.
4. **`CLAUDE.md` içeriği.** `agents` sahibine geçen yollar `docs-check` ve `document-registry` dışında kaldığı için kök `CLAUDE.md` yalnız `@` içe aktarım satırları taşıyabilir. Başka içerik eklenirse kontrol başarısız olur; kural ve proje bilgisi `AGENTS.md` içinde, belge kabulüyle kalır.
5. **Testler ve politika.** `ci-selection.test.mjs` içindeki `.agents` örneklerine paralel olumlu ve olumsuz örnekler eklenir: yalnız `.claude/**` ve `CLAUDE.md` değişen aday, geçersiz yol, izlenen `.env` ve `settings.local.json`, karma aday, alt klasör `CLAUDE.md` ve `.claude-other/` reddi. [CI politikasındaki](ci-policy.md#ci-split--frontendbackend-kaynak-sınırı) `.agents/**` paragrafı yeni yolları ve trusted inceleme istisnasını kapsayacak şekilde güncellenir.

Yalnız bu yolları değiştiren aday backend DB/API/full clean veya frontend tarayıcı testi tetiklemez; karma adayda diğer yolların mevcut kapsamı korunur. Biçim ve gerekli inceleme kapısını backend sahibi belirler.

**Frontend notu · backend ön değerlendirmesi.** 2–5. maddeler, kullanıcının 7 Aralık 2026’da ilettiği backend ön değerlendirmesinden alınarak talebin kabul ölçütüne eklendi. Backend kendi değerlendirme ve onay kaydını ayrıca yazar.

**Frontend durumu.** Dosyalar yerelde hazırlandı, henüz commit edilmedi. Frontend'in hazırladığı `.claude/settings.json` hook ve MCP sunucusu içermez, yalnız izin kuralları taşır. Backend teslimi doğrulanana kadar bu dosyaları içeren frontend PR'ı açılmaz.

**Backend değerlendirmesi.** Talep kabul edildi ve beş madde [#573](https://github.com/SXQHex/FtkSaaS/pull/573) adayında uygulandı. Kök `CLAUDE.md` ve kök `.claude/**` `agents` kapsamına sınıflanır; alt klasör `CLAUDE.md` dosyaları kendi alan sahibinde kalır, benzer adlar `UNCLASSIFIED_SOURCE` verir. İkinci madde için `hooks` anahtarını reddetmek yerine `.claude/settings.json` ve `.claude/hooks/**` yolları `policyPath` içinde tutuldu; bu seçim izin ve MCP sunucusu tanımlarını da trusted inceleme ve açık kurulum yetkisine bağlar. İzlenen `.claude/settings.local.json` `TRACKED_AGENT_LOCAL_SETTINGS` hatası verir ve kök `.gitignore` bu dosyayı dışlar. Kalite adımı kök `CLAUDE.md` içinde yalnız `@AGENTS.md` ve `@CONSTRAINTS.md` içe aktarım satırlarını kabul eder; başka içerik `CLAUDE_ENTRY_CONTENT`, başka içe aktarım `CLAUDE_ENTRY_IMPORT` verir. Bilinen sınır: alt ajan ve beceri frontmatter'ı da hook tanımlayabilir; `.claude/agents/**` ve `.claude/skills/**` politika yüzeyinde değildir ve bağımsız incelemede kontrol edilir. Backend teslimi: [#573](https://github.com/SXQHex/FtkSaaS/pull/573) main `0fb813a5c5c3a0cb702546862aeb2f0ec75e15cf` üzerinde birleşti; [aday](https://github.com/SXQHex/FtkSaaS/actions/runs/47851458436), [main kanıtı](https://github.com/SXQHex/FtkSaaS/actions/runs/47869891677) ve [development teslimi](https://github.com/SXQHex/FtkSaaS/actions/runs/47870038860) başarılı. Frontend kabulü kendi PR'ında kalır.

<a id="xreq-089"></a>
## XREQ-089

**Frontend talebi · Otomasyon sayfası toplu kaydı.** Bu kayıt Otomasyon sayfasının hedef eşitliği için gereken bütün backend desteğini tek yerde toplar; Segmentler ve Son işler sekmelerinin ihtiyaçları sırası gelince bu kayda eklenir. Kullanıcı 8 Aralık 2026’da Otomasyonlar sekmesinin [hedef çizimle](../apps/web/design-reference/index.html#otomasyon) istisnasız bire bir eşitlenmesini istedi ve [XREQ-061](#xreq-061) dar kapsam kararının bu sekmede uygulanmamasını seçti. **Otomasyonlar sekmesi.** Hedefte bulunan ama [WF16](workflows.md#wf16) native yolunda olmayan eylemler:

1. **Şimdi çalıştır.** Satırdan elle çalıştırma. Hedefte önce etkilenecek kişi sayısı ve eylemi gösteren önizleme, sonra onay gelir. Anahtar kapalıyken de çalışır. Çalıştırılamayan otomasyonda nedeni gösteren uyarı açılır.
2. **Otomasyonu sil.** Düzenleme çekmecesinden onaylı silme.
3. **Tetikleyiciler.** Mevcut tetikleyicilere ek olarak haftalık zamanlama ve segmente giriş.
4. **E-posta eylemi.** Şablon seçimiyle e-posta gönderimi. Teslim ve kabul bilgisi mevcut iş geçmişi ayrımıyla okunur.
5. **Görev sorumlusu.** Takip görevi eyleminde sorumlu seçimi.

**Otomasyonlar sekmesi · okuma alanları.** Hedefteki satır ve sayaçlar için mevcut okumada eksik kalanlar:

6. **Son iş zamanı.** `recent_jobs` öğelerinde `created_at` DTO'da isteğe bağlı, projeksiyon bu alanı doldurmuyor. Hedef "4 Kas 08:00" gibi zaman ve durum rozetini birlikte gösterir.
7. **Hatırlatma başlığı.** `send_reminder` eyleminde gösterilebilir bir başlık yok. `template_key` kaynak anahtarıdır, kullanıcıya gösterilecek metin değildir. Hedef "Gelen kutusu uyarısı: <başlık>" gösterir.
8. **Yeniden denenebilir iş sayısı.** Kapsam genelinde yeniden denenebilir iş sayısı dönmüyor. Hedefteki uyarı bandı ve Son işler sayacı bu sayıya dayanır. Bugün yalnız tek sayfalık ve eksiksiz okumada kesin hesaplanabiliyor.
9. **Çalışma bazlı son iş durumu.** Native işler kişi başına tutuluyor. Hedefteki "Kısmen tamamlandı" rozeti bir çalışmanın toplam sonucunu ister.

Her eylem için frontend yayımlanmış komut, yetki ve plan sınırı, hata kodları ve yeniden okuma sözleşmesine bağlanır. Sözleşme gelene kadar bu kontroller hedefteki yerinde devre dışı çizilir; sahte başarı veya yerel taklit yoktur. Çağrı, DTO, rol ve plan kararları backend sahibindedir.

**Backend değerlendirmesi — 8 Aralık 2026.** Talep kabul edildi; uygulama tek backend PR'ında yapılır ve kesin wire/yetki/hata sözleşmesi [WF16](workflows.md#wf16) ile API sözleşmesinin sahibindedir. Yeni endpoint açılmaz: yazımlar mevcut `automation_save_v1`, okumalar mevcut `management_state_get_v1(operation:automation_save_v1)` selector'ü üzerinden gelir. Plan sınırı mevcut F24 Pro/Business, yazma yetkisi mevcut yapılandırma kapsamı (organizasyon okuyucu/yönetici veya merkez yöneticisi) olarak kalır.

1. **Şimdi çalıştır.** `discovery:run_preview` açık çalıştırma merkezinde etkilenecek kişileri, atlananları ve nedenlerini, eylemi ve bir önizleme parmak izini döndürür. Çalıştırılamıyorsa sayfa özeti makinece okunabilir neden kodu taşır. `automation_save_v1.run_now` okunan sürüm ve parmak iziyle iş oluşturur; küme değiştiyse `PREVIEW_STALE` döner. Kapalı otomasyon elle çalışır. Worker plan, merkez, segment ve başlatanın canlı yönetici yetkisini her işte yeniden denetler; aynı anahtar tekrarında ikinci iş oluşmaz.
2. **Otomasyonu sil.** `automation_save_v1.delete` okunan sürümle tanımı silinmiş duruma alır ve bekleyen işleri iptal eder. İş geçmişi, sonuçlar ve makbuzlar korunur; silinen tanım listelerde görünmez, iş keşfinde adıyla kalır.
3. **Tetikleyiciler.** `segment_entry` kişi segmente yeni girdiğinde, `weekly` kişi segmentteyken en çok yedi günde bir çalışır; ikisi de segment ister. Serbest saat/cron alanı eklenmez (FD10). İlk etkinleştirmede mevcut üyeler giriş sayılmaz. Segment tetikleyicileri ve elle çalıştırma aynı kişiye yedi gün içinde ikinci işlem yapmaz.
4. **E-posta eylemi.** `send_reminder` + `channel:email` + `template_key` seçilen şablon kodudur. Şablon kataloğu `discovery:templates` ile okunur; şablonlar `automation.` önekli, yayımlanmış platform veya organizasyon e-posta içeriğidir ve mevcut içerik kataloğuyla yönetilir. Gönderim P14 e-posta hattından hatırlatma amacıyla gider: alıcının e-posta hatırlatma izni, doğrulanmış adresi, sessiz saati ve F27 hatırlatma lisansı zorunludur. Kampanya/pazarlama postası açılmaz. Kabul ve teslim bilgisi iş geçmişinde ayrı `email_job` alanıyla okunur.
5. **Görev sorumlusu.** `create_followup.assigned_to` mevcut `lead_save_v1/directory:assignees` kataloğundan seçilir; kayıt sırasında ve her çalışmada sorumlunun güncel CRM yetkisi yeniden denetlenir.
6–8. **Okuma alanları.** İş satırı gerçek `created_at`, başlatan türü, başlatan kişi ve çalışma kimliğini (`run_id`) taşır. `send_reminder` için isteğe bağlı gösterilebilir `title` eklenir. İş özeti kapsam genelinde yeniden denenebilir iş sayısını verir.
9. **Çalışma bazlı durum.** Bir elle çalıştırma veya bir merkezde bir zamanlanmış keşif turu tek çalışmadır. Otomasyon ayrıntısındaki `recent_runs` son çalışmaların toplu durumunu (`in_progress`, `succeeded`, `partial`, `failed`, `cancelled`), iş/başarılı/başarısız/yeniden denenebilir sayılarını ve e-posta kabul/teslim sayılarını verir; ilk öğe satırdaki son çalışmadır.

Bu değerlendirme uygulama, CI veya hosted kabul kanıtı değildir; teslim durumu backend devrinde izlenir. Frontend kaynakları ve kabulü değiştirilmedi.

**Frontend talebi · Segmentler sekmesi okuma alanı — 9 Aralık 2026.** Kullanıcı 9 Aralık 2026’da Segmentler tablosundaki sayıların satır başına ayrı okuma yerine backend’den toplu okunmasını seçti.

10. **Segment listesinde satır özeti.** Hedefteki Segmentler tablosu her satırda üye sayısını ve kullanan otomasyonların adlarını doğrudan gösterir. Bugün `management_state_get_v1(operation:segment_save_v1)` segment listesi bu bilgileri taşımıyor. `segment_summary` ve kullanan otomasyon adları yalnız tek segment için `discovery:matches` ve `discovery:automations` okumalarıyla geliyor. Hedefi bu yolla çizmek, 20 satırlık sayfada 40 ek okuma demek. Frontend bu yüzden sayıları yalnız istenince okuyor. Talep: segment listesinin her öğesi aynı sayfa okumasında şunları taşısın:
    - açık çalıştırma merkezindeki eşleşen kişi sayısı (`matched_count` ile aynı anlam);
    - kullanan otomasyon sayısı (`using_automations` ile aynı anlam);
    - gösterim için ilk birkaç kullanan otomasyonun kimliği ve adı.

    Sayının anlık mı yoksa önbellekli ve zaman damgalı mı olacağı, sayfa boyutu sınırı ve maliyet kararı backend sahibindedir. Frontend, alan gelene kadar mevcut “Eşleşmeleri göster” ve “Kullanan otomasyonlar” okumalarını kullanır. Sayı uydurmaz ve yerel hesap yapmaz.

11. **Hedefteki segment koşulları.** Hedef çekmecesi kalan hak dışında dört koşul sunar: paketin bitişine kalan gün (1–365), açık borcu var, yaklaşan rezervasyonu yok ve hak türü (ders sayılı / süreli). Bugünkü `SegmentCondition` alanları (`remaining_credits`, `entitlement_ends_at`, `last_attended_at` vb.) bu koşulların göreli gün, borç, yaklaşan rezervasyon ve hak türü anlamını yayımlanmış biçimde taşımıyor. Frontend bu seçenekleri devre dışı çiziyor. Talep: bu dört koşulun native alan/operatör/değer sözleşmesi ve worker değerlendirmesi. Alan adları ve semantik backend sahibindedir.
12. **Kaydedilmemiş tanımın eşleşme önizlemesi.** Hedef çekmecesi koşullar değiştikçe “Şu an eşleşen” kişi sayısını ve adlarını gösterir. Bugün `discovery:matches` yalnız kayıtlı segment için çalışıyor. Talep: kaydetmeden, yazma ve iş oluşturmadan, açık çalıştırma merkezinde verilen `definition` için salt okunur eşleşme önizlemesi (sayı ve sınırlı kişi listesi). Frontend önizleme gelene kadar kaydetmeden önce eşleşme göstermez.

**Frontend talebi · Son işler sekmesi okuma alanları — 9 Aralık 2026.**

13. **Kapsam geneli çalışma listesi ve başlatan adı.** Hedefteki Son işler tablosunda her satır bir çalışmadır. Satırda zaman, otomasyon, başlatan ("Zamanlanmış" veya "<kişi adı>, elle"), çalışma durumu ve yeniden denenebilir işareti, hedef kişi sayısı, e-posta kabul oranı ("1 / 2") ve teslim oranı ile "teslim bekleniyor" notu yer alır. "Ayrıntı" diyaloğu kişi satırlarını (başarılı, hata, atlandı ve güvenli neden) ve yeniden deneme geçmişini gösterir. Bugün `discovery:jobs` kişi başına iş sayfalıyor. `recent_runs` ise yalnız otomasyon ayrıntısında ve son 10 çalışma için var. Kişi başına sayfadan çalışma gruplamak sayfa sınırında güvenilir değil. Talep:
    - mevcut filtre ve imleç kurallarıyla kapsam geneli bir çalışma keşfi; her öğe `recent_runs` özet alanlarını ve otomasyon kimliği/adını taşısın;
    - çalışmanın kişi satırlarının `run_id` ile okunması;
    - elle çalıştırmada başlatan kişinin gösterilebilir adı.

    Frontend alan gelene kadar kişi başına iş satırlarını, gerçek `initiator_kind` ve `email_job` kabul/teslim bilgisiyle gösterir. Çalışma toplamı veya kişi adı uydurmaz.

**Backend uygulaması — 12 Aralık 2026.** [#599’da](https://github.com/SXQHex/FtkSaaS/pull/599) kaydedilen segment silme, çalışma bazında toplu yeniden deneme ve e-posta etkisi sözleşmeleri mevcut [WF16](workflows.md#wf16) yazma ve keşif işlemlerine eklendi. [Backend teslim kaydı](../apps/backend/docs/00-FtkSaaS-yeni-sohbet-devir.md#xreq-089--otomasyon-takip-desteği)

**Frontend uyarlaması — 9 Aralık 2026 (10–13).** Segment listesi `list_summary` sayısını ve ilk üç kullanan otomasyonu satırda gösterir; tam listeler istenince okunur. Çekmece dört yeni koşulu native alanlarla kaydeder ve "Şu an eşleşen" alanını `discovery:preview` ile okur. Son işler `discovery:runs` ile çalışma satırlarını okur. [#597](https://github.com/SXQHex/FtkSaaS/pull/597) ayrıntıyı seçilen `run_id` ile sınırlar. Kişi adı yalnız yetkili `person_get_v1` okuması izin verdiğinde gösterilir. Çalışma kimliği taşımayan eski işler ve yeniden denemeleri aynı listede kalır. Uygulama main’de yayımlandı. [Sayfa kabulü ve kanıtı](../apps/web/docs/remaining-work.md#otomasyon-kabulu).


**Frontend kapanışı — 13 Aralık 2026.** [#599](https://github.com/SXQHex/FtkSaaS/pull/599), [#600 ile yayımlanan WF16 sözleşmesini](workflows.md#wf16) aşağıdaki üç akışta kullanıyor. İstemci main’e birleşti ve yayımlandı. [Frontend kabulü](../apps/web/docs/remaining-work.md#otomasyon-kabulu). [Segment silme](#xreq-089-segment-silme) · [Çalışmadaki başarısız işleri birlikte yeniden deneme](#xreq-089-toplu-yeniden-deneme) · [E-posta izni ve sessiz saatler](#xreq-089-eposta-izni-ve-sessiz-saatler).

<a id="xreq-089-segment-silme"></a>

**Frontend talebi · Segment silme.** Hedef çekmecede kullanılmayan segment için onaylı «Segmenti sil» eylemi var. Yayımlanmış `segment_save_v1` isteğinde silme işlemi bulunmuyor. Seçili kapsamda güncel sürüm ve kullanım durumuna göre silmeye izin veren native sözleşme gerekiyor. Segmenti bir otomasyon kullanıyorsa veya önizlemeden sonra kullanım değişirse komut reddedilmeli. Önceki çalışma geçmişi korunmalı, başarı sonrasında yetkili segment listesi yeniden okunabilmeli. İşlem biçimi ve yetki kararının sahibi backend. [Frontend kabulü](../apps/web/docs/remaining-work.md#otomasyon-karsilastirmasi)


<a id="xreq-089-toplu-yeniden-deneme"></a>

**Frontend talebi · Çalışmadaki başarısız işleri birlikte yeniden deneme.** Hedefte İş ayrıntısı, aynı çalışmadaki birden çok başarısız ve denenebilir satır için tek «Başarısız satırları yeniden dene» onayı sunuyor. Yayımlanmış `automation_save_v1.retry_job` bir iş kimliği ve o işin güncel sürümünü alıyor. Seçili çalışmanın yetkili ve denenebilir başarısız işlerini tek onayla yeniden denemeye bağlayan native sözleşme gerekiyor. Başarılı, denenemez ve kapsam dışı işler etkilenmemeli. Eski sürüm veya değişen uygunluk güvenli biçimde ele alınmalı. Aynı işlem anahtarı tekrarlandığında ikinci etki oluşmamalı. Sonuç, çalışmanın ve etkilenen işlerin güncel durumunda doğrulanabilmeli. İşlem biçimi ve kısmi sonuç kurallarının sahibi backend. [Frontend kabulü](../apps/web/docs/remaining-work.md#otomasyon-karsilastirmasi)


<a id="xreq-089-eposta-izni-ve-sessiz-saatler"></a>

**Frontend talebi · Segment önizlemesinde e-posta izni ve sessiz saatler.** Hedefte kişinin yanında «E-posta izni yok» etiketi, otomasyonun Etki bölümünde ise sessiz saatlerin kesin bitişi gösteriliyor. Yayımlanmış `segment_list_v1` `discovery:preview` eşleşen kişi adlarını ve sayıyı döndürüyor. Seçili merkezin yetkili segment ve etki okumaları, kapsam içindeki kişi için e-posta izninin sonucunu ve kesin olarak belirlenebildiğinde uygulanacak sessiz saat bitişini saat dilimiyle sağlamalı. İzni bilinmeyen veya okunamayan kişi, izni kapalı kişiden ayrılmalı. Okuma e-posta adresini açığa çıkarmamalı ve yetkisiz ya da kapsam dışı kişi veya merkez bilgisi döndürmemeli. Frontend mevcut eşleşmeleri ve sessiz saatlerin etkisini gösteriyor. [Frontend kabulü](../apps/web/docs/remaining-work.md#otomasyon-karsilastirmasi)

## XREQ-090

**Frontend talebi · Geçmiş seansın seri bilgisi.** Kullanıcı, geçmiş seansın özetinde hedefteki seri rozetinin görünmediğini bildirdi. `session_get_v1` ve `calendar_get_v1` seans formatını (`group` / `private`) yayımlıyordu. Talep kaydedildiğinde seansın bağlı olduğu program ve seri içindeki yeri ayrı bir okumada sunulmuyordu. Sınıf kimliği üzerinden bulunan programlar, tek bir seansın hangi sürüme ait olduğunu kanıtlamaz. [WF03](workflows.md#wf03) · [Hedef özet](../apps/web/design-reference/app.js#L1376)

**İstenen okuma.** Yetkili ve salt okunur seans ayrıntısı, tekil oluşumu ve gerçek programa bağlı oluşumu açıkça ayırt edebilmeli. Bağlı kayıt için haftalık seri etiketi ve seri satırını oluşturacak gerçek sıra, toplam, gün, yerel saat ve bitiş bilgisi seansın bağlı olduğu kaynak sürümden okunabilmeli. Geçmiş oluşum, tekil istisna ve yeni program sürümü durumlarında ilişki korunmalı. Eksik eski kayıt, doğrulanmış tek seans olarak gösterilmemeli. Mevcut hesap, organizasyon, merkez ve seans okuma yetkileri geçerli kalır. Alan biçimi, seri sıra/toplam semantiği ve kanıt sahibi backend'dir.

**Ürün kararı sınırı.** Hedef örneğinde «Haftalık seri · süresiz» yazıyor. [WF03](workflows.md#wf03) mevcut programları bitiş tarihi zorunlu ve sonlu olarak tanımlıyor. Süresiz seri desteği ayrı ürün kararı gerektirir. Bu talep mevcut sonlu serilerin doğru okunması içindir. [Frontend kabulü](../apps/web/docs/remaining-work.md#ders-programi-cizim-uyumu)

**Frontend tüketimi.** [#604 ile gelen seans okuması](workflows.md#wf03), Ders Programı’ndaki geçmiş ve yaklaşan seans özetlerinde kullanılır. İstemci doğrulanmış tekil seansı ve sonlu haftalık seriyi ayrı etiketler. Seri satırı, kayıtlı yerel gün ve saat ile son seans tarihini kullanır. Görsel kabul [frontend kaydında](../apps/web/docs/remaining-work.md#ders-programi-cizim-uyumu) izlenir.

<a id="xreq-091"></a>
## XREQ-091

**Frontend ihtiyacı.** Paketler çizimi geçerlilik gününü, paket bazlı negatif ders değerini, yayımlanmamış taslağı, sürüm notunu ve Grup / Özel / Atölye kapsam ayrımını paket tanımında kullanıyor. Yayımlanmış `ProductTerms` ve `product_publish_v1` bunları taşıyan bir paket yönetim sözleşmesi sunmuyor. Geçerlilik satışın gerçek tarihleriyle belirleniyor. Ürün ekranı mevcut kapsamı koruyor ve ders ile etkinlik hedeflerini native kapsamdan okuyor. Ürün üzerindeki gün değerinin yeni satış tarihlerine etkisini ve ürün değerinin WF05 negatif ders değerleme önceliğiyle ilişkisini backend değerlendirsin.

- Paket yöneticisi düzenleme taslağını kaydedebilsin, geri açabilsin ve silebilsin. Taslak yetkili okuma ile ayırt edilebilsin ve yayımlanana kadar satıştaki sürümü etkilemesin.
- Yeni sürüme gerçek paket koşulları ve sürüm notu bağlansın. Ders kapsamı, Grup/Özel/Atölye ayrımını ve izinli kapsam değişikliğini native olarak ifade etsin. Satılmış haklar, satın alındığı sürüm ve şartlarla devam etsin.
- `products_management_list_v1` için arşiv dışı Tümü seçicisi arama ve opaque cursor ile birlikte çalışsın. Merkez KPI toplamlarının kapsamı sürsün.
- Yönetim listesi güncel yayımlanan sürüm numarasını, satış geçmişi satın alınan sürümün gerçek numarasını versin. Ürün yaşam döngüsü ve satış satırı versiyonları bu etiketler yerine kullanılmasın. Sürümler/Son satışlar için en yeni kayıtların önce geldiği kaynak sırası, aynı yetki sınırında kararlı biçimde sayfalansın.

**Frontend kabul ölçütü.** Yazma, yetkili exact readback ve satış geçmişi üzerinde doğrulanır. Yeni fiyat/koşul yayını önceki hakları ve satılan sürümü değiştirmez. Başka merkez veya yetersiz rol için yeni alanlar görünmez. Ürün/API tasarımı ve uygulama kararı backend değerlendirmesine açıktır.

**Backend değerlendirmesi (14 Aralık 2026).** Karar gerektirmeyen dilim `products_management_list_v1` üzerinde uygulanır: products satırında güncel sürümün `version_number` yayın sırası, versions satırında aynı numara, sales satırında satın alınan immutable sürümün `product_version_number` değeri; `status:'not_archived'` arşiv dışı Tümü; versions/sales için `order:'newest_first'` aynı cursor ve yetki sınırında kararlı yeni önce sıra. Merkez özeti filtreyle daralmaz; ürün/satış `version` alanları eşzamanlılık sürümü olarak kalır. Kesin tüketim [WF05](workflows.md#wf05) sahibindedir.

Satışa kapatma mevcut `product_state_set_v1(action:'close')` ile yapılır; satışa kapalı yeni paket bu yolla temsil edilebilir.

**Kullanıcı kararları ve uygulama (14 Aralık 2026).** (1) Yayımlanmamış düzenleme ayrı taslak kaydıdır: `product_publish_v1.draft` save/discard/publish modları ve `view:'drafts'` okuması; taslak satıştaki sürümü, satışı ve kataloğu etkilemez, publish incelenen taslak sürümünü aynı işlemde tüketir. Yayınlanan sürüm değişmez `version_note` taşır. (2) `terms.suggested_validity_days` yalnız arayüzün satış tarihini önceden doldurduğu öneridir; satış tarihleri açık girilir, backend tarih türetmez. (3) Ders kapsamında isteğe bağlı `session_formats` Grup/Özel sınırını rezervasyon uygunluğunda uygular; alan yoksa iki biçim geçerlidir. Atölye ayrı ders biçimi değil etkinliktir ve etkinliğin izinli ürün listesiyle yönetilir. (4) Paket bazlı negatif ders değeri eklenmez; merkez/ders türü değeri geçerlidir. Ek karar: ücretli `eligibility_only` pratik/atölyede uygun paket sahibi ücretsiz ve kredi düşmeden katılır, diğerleri etkinlik ücretini öder. Kesin davranış [WF05](workflows.md#wf05) ve [Q-D01](contracts/02-FtkSaaS-teknik-sozlesme.md#q-d01--etkinlik-kapsamı) sahibindedir.

<a id="xreq-092"></a>

## XREQ-092

**Frontend kabul ölçütü.** “İade ve düzeltme” seçimi, `finance_directory_get_v1(kind:refund_and_correction)` üzerinden iade ile iki yönlü düzeltmeyi aynı sıralama ve cursor ile okur. Üye araması ve yöntem filtresi aynı sorgu kapsamını korur.

**Tahsilat iptali.** `collection_correct_preview_v1(action:cancel)` güncel kalan etkiyi ve engelleri hesaplar. Onaylanan tam ters hareket asıl tahsilatla bağını korur. İstemci yazımdan sonra yetkili finansı ve dizini yeniden okur.

**Ödeme yöntemini düzeltme.** `collection_correct_preview_v1(action:change_method)` yeni yöntemi ve gereken referansı alır. İki nakit hareketi tek onayla uygulanır. İade, borç tahsisi ve üye alacağı farkları sunucu önizlemesinden, güncel yöntem işlem sonrası yetkili okumadan gösterilir.

<a id="xreq-093"></a>
## XREQ-093

**Frontend talebi · Yönetici Hakediş ekranı.** [Hedef çizimde](../apps/web/design-reference/index.html#hakedis) Satırlar sekmesi kapanış anındaki süreyi, katılımcı sayısını ve gerçek hesap kırılımını gösteriyor. Yönetici için `instructor_finance_directory_get_v1` okumasında bu bilgilerin aynı hakediş revizyonuna bağlı, kayıtsız geçmişte boş ve mevcut F20, merkez ve rol sınırlarında dönmesi gerekiyor. Hesap miktarı katılımcı sayısı yerine kullanılamaz. Üç sekmede filtreli kayıt sayısı cursor öncesini kapsamalı. Ödemeler satırında zincirin bir bölümü filtre veya sayfa dışındayken de güncel net tutar okunabilmeli.

**Ödeme kaydı ve düzeltme.** İlk ödemede isteğe bağlı not, işlem referansı ve düzeltme gerekçesinden bağımsız yazılıp okunabilmeli. Düzeltmede bağlı hakedişlerin kalan bakiyesine etkisi yetkili kaynaktan doğrulanabilmeli. Avans, seans saati, asgari hakediş ve her görevlendirme için eğitmen onayı [WF14](workflows.md#wf14) kapsamında sunucuda uygulanır.

<a id="xreq-094"></a>

## XREQ-094

**Frontend talebi · [Raporlar](../apps/web/design-reference/index.html#raporlar).** [WF10](workflows.md#wf10) kapsamındaki yetkili merkez, dönem ve para birimi korunarak aşağıdaki alanların desteklenmesi veya mevcut okuma yollarının belirtilmesi isteniyor.

- **Özet.** `session_metrics.closed_attendance` yoklamanın kapanmasını ölçüyor. Ders kimliği, kapanan yoklamalardaki gerçek gelen kişi sayısı ve paydası ayrı gerekli. `sales` içindeki paket satışlarına ek olarak etkinlik kayıt adedi ve haftalık tutarının mükerrer sayım olmadan ayrıştırılması gerekiyor.
- **Kırılım.** Açık borçlu üyelerin son ödeme tarihi ve hak bilgisi, eğitmen bazında katılım ile ciro payı isteniyor. WF10'da eğitmene tahsilat dağıtan bağ bulunmuyor. Paylaştırma kararı ve veri kaynağı kesinleşmeden hakediş bu tutarın yerine kullanılmıyor.
- **Dosyalar.** Rapor türü, gerçek tarih kapsamı, dosyanın hazır olma ve silinme zamanı, güvenli dosya adı, aktarılan ve atlanan satır sayıları yetkili iş listesinde gerekli. Satış ve doluluk özeti ile borçlu üye listesinin CSV kapsamı, kişisel veri yetkisi ve geçerlilik süresi ayrıca doğrulanmalı.

**Backend yanıtı.** [WF10](workflows.md#wf10) kapsamında `report_get_v1` ve `report_export_start_v1` çağrılarında `filters.detail` ile `attendance`, `weekly_sales`, `sales_occupancy`, `debtors` veya `instructors` seçilir. Tek fiilî eğitmen ve kesin ders bedeli olan katılımlar eğitmen cirosuna girer. Dağıtılmamış tutarlar ve bedeli belirsiz katılımlar ayrı görünür. Dosyanın kapsamı, tarihleri ve satır sayıları `tracking_directory_get_v1` içinde `report_file` alanındadır.

<a id="xreq-095"></a>

## XREQ-095

**Frontend talebi · [Denetim](../apps/web/design-reference/index.html#denetim).** [WF00](workflows.md#wf00) kapsamındaki yetki ve finans süzmesi korunarak aşağıdaki eksikler için destek veya mevcut okuma yolu isteniyor.

- **Arama.** `audit_list_v1` ve `audit_center_export_v1` içindeki `query` işlem için ham kodla eşleşir. Ekran işlemi Türkçe adıyla gösterdiği için “tahsilat” araması tahsilat kayıtlarını bulmuyor. Aynı aramanın işlem kodu kümesiyle birlikte daraltılabilmesi gerekiyor.
- **Sıralama.** `audit_list_v1` ve `tracking_directory_get_v1` yalnız `created_at_asc` sıralar. Ekran en yeni kaydı önce göstermek için aralığı daraltarak birden çok okuma yapıyor. `created_at_desc` ile imleç ve filtreye uyan toplam kayıt sayısı gerekiyor.
- **Nesne adı.** `subject_title` yalnız kişi, merkez, salon, ders, etkinlik ve paket sürümünde ad döndürür. Tahsilat, satış, iade, hakediş ödemesi, seans, rezervasyon ve rol satırlarının adını ekran ilgili dizinden ayrı ayrı okuyor. Belge adı belge dizininden okunuyor. Hak düzeltmesi, dondurma ve yoklama düzeltmesinde üye veya paket adı, ayar değişikliğinde değişen bölümün adı için okuma yolu yok. Adların tek yetkili okumada dönmesi gerekiyor.
- **Cihaz, IP ve yaklaşık konum.** Kullanıcı kayıt ayrıntısında işlemin yapıldığı cihazı (tarayıcı ve işletim sistemi), maskeli IP adresini ve yaklaşık konumu (şehir düzeyi) istiyor. `audit_list_v1` bunları döndürmüyor. Saklama süresi ve kişisel veri sınırı backend değerlendirmesindedir. Sistem kayıtlarında bu alan boş kalır.
- **Kayıt ayrıntısı.** `diff` yalnız durum ve sürüm taşır, `reason` boş döner. Hedef; yoklamada eski ve yeni sonucu, hak düzeltmesinde eski ve yeni kalanı, dondurmada gün ve bitişi, paket sürümünde eski ve yeni fiyatı, seansta eski ve yeni saati, varsa gerekçeyle birlikte gösterir.
- **Kayıt alanları.** Hedef, kısa kayıt numarasını, başarısız ve reddedilen denemeleri ve saklama süresini gösterir. `audit_list_v1` bunları döndürmüyor. Ekran kısa kodu kaydın kimliğinden türetiyor, bu kodla arama yapılamıyor. Mevcut `reason`, `subject_title` ve `operation_state` alanları dolduğunda ekran gerekçeyi, tam adı ve başarısız/reddedilen sonucu ek bir değişiklik olmadan gösterir.
- **İşlem alanları.** `tracking_directory_get_v1` satırında içe aktarma dosyasının adı, deneme sayısı ve üst deneme sınırı yok. Hedef başarısızlığın nedenini söyler (“Dosya okunamadı, zaman aşımı”, “geçersiz adres”), `safe_error_code` ve otomasyon kuyruğunun kodları bunu ayırt etmiyor. Otomasyon çalışmaları bu dizinde bulunmadığı için ayrı okunup birleştiriliyor. Dikkat gerektirenlerin toplamı önizleme, kısmi iş ve yeniden başlatılabilen raporu birlikte vermiyor.
- **İşlem eylemleri.** Başarısız içe aktarmayı kayıtlı dosyasıyla yeniden çalıştırma (ekran şimdilik içe aktarma ekranını açıyor) ve süresi dolan önizlemeyi yenileme için genel bir yol yok. `preview_get_v1` bildirim gidecek üye sayısını döndürmüyor, ekran sayıyı etkin rezervasyonlardan buluyor. Hedef seans değişikliğinde üyeye e-posta gideceğini söyler, `session_changed_for_participant` bugün yalnız uygulama içi bildirimdir.

<a id="xreq-095-backend"></a>

### Backend değerlendirmesi — XREQ-095, 22 Aralık 2026

**Birinci dilim ([PR 635](https://github.com/SXQHex/FtkSaaS/pull/635)).** Kesin tüketim [WF00](workflows.md#wf00) sahibindedir.

- **Arama.** İşlemlerin görünen adları frontend çevirisidir; backend Türkçe ad tutmaz. `audit_list_v1` ve `audit_center_export_v1` isteğe bağlı `query_actions` alır. Alan yalnız `query` ile gönderilir. Satır `query` ile eşleşirse veya işlemi listedeyse sonuca girer.
- **Sıralama.** Merkez denetimi ve `tracking_directory_get_v1` `page.sort: created_at_desc` kabul eder. İkisi de imleçten önce filtreye uyan satır sayısını `total_count` olarak döndürür. Sıralama imleç kapsamına girer.
- **Nesne adı.** `subject_title` satış, hak, dondurma, rezervasyon, bekleme, yoklama, seans, görevlendirme, etkinlik kaydı, belge sürümü ve onayında bağlı paket, ders, etkinlik veya belge adını verir. Tahsilat, borç, alacak, hakediş ödemesi, rol, talep ve aday kayıtlarında üyenin adını verir. Yeni `subject_person_display` bağlı üye adıdır. Adlar satırın mevcut nesne yetkisinden sonra okunur.

**Kullanıcı kararları (22 Aralık 2026).** Kayıtlı işlem gerekçesi `reason` alanında satırı okuyabilen herkese aynı satır yetkisiyle döner; bu PR'de uygulandı. Seans değişikliğinde üyeye bildirim tercihine bağlı e-posta da gönderilir. IP ham olarak gösterilmez ve saklanmaz; cihaz ve IP tek başına hesap sahibinin kullandığını kanıtlamaz. Denetim satırı işlemi yapan native oturuma bağlanır. Oturum konumu Cloudflare ingress bilgisinden (ülke, yaklaşık şehir, ASN ve sağlayıcı) alınır; GeoLite veya dış IP sorgusu yoktur. Şüpheli oturum sinyali yalnız ülke değişimidir, şehir "yaklaşık" gösterilir.

**İkinci dilim: oturum bağı.** `AuditView.actor_session` satırı yazan doğrulanmış oturumun `device` (yazım anındaki temizlenmiş user agent), `label`, `started_at` ve `active` bilgisini verir; worker ve sistem satırlarında null'dır. Hesap güvenlik geçmişi minimizasyonu bu bağı temizler. 

**Üçüncü dilim: oturum konumu.** Native girişten sonra istemci bir kez `/api/account/session-location` ingress yoluna `{client_api_version, request_id}` ve kendi bearer token'ıyla gider. Ingress Cloudflare'in ülke, yaklaşık şehir, ASN ve sağlayıcı bilgisini ekleyip imzalar; `account_session_location_record_v1` ilk kaydı tutar. `AccountSessionView.location` ve `actor_session.location` `{country, city, asn, provider, country_changed}` veya null döner. `country_changed` yalnız hesabın son bilinen ülkesinden farklı ülkede doğrudur; şehir yaklaşık gösterilir, ASN ve sağlayıcı yalnız bilgidir. Kesin tüketim [WF01](workflows.md#wf01) sahibindedir.

**Dördüncü dilim: kayıt ayrıntısı ve işlem alanları.** Kesin tüketim [WF00](workflows.md#wf00) ve ders değişikliği bildirimi için [WF03](workflows.md#wf03) sahibindedir.

- **Kullanıcı kararları.** Denetim kayıtları organizasyon silinene dek saklanır. Başarısız ve reddedilen denemeler ayrı kayıtta 90 gün tutulur; istekten yalnız tutar, para birimi, adet ve tarih alanları `request_fields` olarak tutulur, tam içerik tutulmaz.
- **Kayıt ayrıntısı.** `diff.changes` hak düzeltmesinde değişim ve eski/yeni kalanı, süre uzatmada bitişi, dondurmada başlangıç, bitiş ve günü, seansta eski/yeni saati, yoklama düzeltmesinde üye başına sonucu, paket sürümünde fiyat ve para birimini verir. Kalan yalnız bu sürümden sonraki düzeltmelerde vardır. Gerekçe işlemin kayıtlı isteğinden de okunur. Ayar değişikliği satırı `settings_sections` ile değişen katalog gruplarını verir.
- **Kayıt alanları.** `record_code` kimliğin son sekiz hanesidir ve aramada kullanılır. `outcome: rejected|failed|all` denemeleri `error_code` ile döndürür. Sayfa `retention` ile saklama sürelerini verir.
- **İşlem alanları.** İş satırı `attempts`, `max_attempts`, içe aktarmada `file_name` ve `import_source` verir. Kiralama süresi dolan iş `failure_reason: timeout` taşır; diğer iş nedenleri `safe_error_code`, "geçersiz adres" otomasyon işindeki `EMAIL_REJECTED` kodundan okunur. Otomasyon çalışmaları dizine `automation_run` türüyle girer; `summary.needs_attention` önizleme, kısmi içe aktarma, rapor ve otomasyon sayılarını toplar.
- **Dosya hatası nedeni.** Okunamayan veya ayrıştırılamayan içe aktarma dosyasının reddi artık veritabanına ulaşır ve `import_preview_v1` denemesi `failure_reason` ile kaydedilir: `file_unreadable`, `file_format`, `row_limit`, `mapping_mismatch` veya `storage_unavailable`. Depolama kesintisi `VALIDATION_FAILED` yerine yeniden denenebilir `SERVICE_UNAVAILABLE` döner. İşlerin ve otomasyon işlerinin diğer nedenleri yayımlı `safe_error_code` ve `error_code` değerlerinden okunur; backend bunlar için ayrıca metin üretmez.
- **İşlem eylemleri.** Kayıtlı dosyayla yeniden çalıştırma ve süresi dolan önizlemeyi yenileme `import_source` değerleriyle yeni `import_preview_v1` isteğidir; yeni işlem eklenmedi. `session_change_preview_v1` `notify_member_count` döndürür. Üyenin ders değişikliği bildirimi mevcut onaylı "Ders değişikliği" e-postasını da kuyruğa alır; gerçek teslim kabulü hosted ortamdadır.

### Frontend tüketimi — XREQ-095, 22 Aralık 2026

Denetim ekranı dört dilimin alanlarını kullanır: `created_at_desc` ve `total_count`, `query_actions`, `record_code`, `outcome`, `subject_title` ve `subject_person_display`, `diff.changes`, `reason`, `actor_session`, `retention`, denemenin `request_fields` tutar, adet ve tarihleri, iş satırının dosya, deneme ve hata alanları, `automation_run` satırları, `needs_attention` ve `notify_member_count`. Kayıtlı dosyayla yeniden çalıştırma `import_source` değerleriyle yeni önizleme açar. Oturum konumu girişten sonra bir kez istenir, hatası girişi durdurmaz. Kaynak: [Denetim regresyonu](../apps/web/e2e/auth-audit-native.spec.ts) ve [ayrıntı metinleri](../apps/web/src/features/audit/audit-entry-text.test.ts). Kalan görsel farkların ve gerçek ortam kabulünün sahibi [frontend işidir](../apps/web/docs/remaining-work.md).

## XREQ-096

**Frontend talebi · [Denetim](../apps/web/design-reference/index.html#denetim).** [WF00](workflows.md#wf00) kapsamındaki yetki süzmesi korunarak `tracking_directory_get_v1` okumasının hızlandırılması isteniyor.

- **Gözlem (22 Aralık 2026, geliştirme ortamı).** Kullanıcının ekranında 12:50 sıralarında beş okumanın dördü 503 döndü, veritabanı aynı anlarda `canceling statement due to statement timeout` yazdı. API rolünün sınırı 8 saniyedir. Başarılı okuma 5,9 saniye sürdü. Aynı gün 05:00–06:00 arasındaki sekiz okumanın dördü de 503 aldı. Denetim kaydında “Toplu bildirim ve otomasyon işleri okunamadı” uyarısı görünüyor.
- **Olası neden.** `private.tracking_directory` her işlem ve önizleme satırı için `tracking_original_allowed` ile özgün işlemin yetki denetimini yeniden çalıştırıyor. Tür, durum, dönem ve sayfa sınırı bundan sonra uygulanıyor. Bu yüzden tek satırlık veya yalnız `automation_run` isteyen okuma da dizinin tümünü hesaplıyor. Süre kayıt sayısıyla büyür. Bu, kaynak incelemesidir; sorgu planı ölçülmedi.
- **İhtiyaç.** `kind`, `state`, `interval` ve `limit` ile daraltılan okumanın maliyeti de daralmalı. `summary` sayılarının anlamı ve satır yetkisi değişmemeli.
- **Kabul.** Kullanıcının merkezindeki kayıt sayısında ilk sayfa, tür süzmeli okuma ve özet süre sınırının güvenle altında kalır; iki okuma aynı anda yapıldığında ikisi de başarılı olur.
- **Frontend tüketimi.** Tek türü isteyen Denetim ve Raporlar okumaları `summary_scope: kind` gönderir. Bütün dizinin özetini yalnız İşlemler listesinin okuması ister. Otomasyon çalışması sayıları yalnız İşlemler sekmesi açıkken okunur. PR 644 yayına girdikten sonraki ilk açılışta dizin 1,6–2,7 saniyede yanıt verdi. İşlemler sekmesi satır adları için onlarca okumayı aynı anda başlatınca dizin yeniden 8 saniyelik sınıra takıldı. Ekran artık aynı günün hareketlerini ve aynı seansı bir kez okur. Seans, rezervasyon ve rol adlarını `page_reads_get_v1` ile tek istekte toplar. Toplu okumaya girmeyen dizin okumalarının en çok üçünü birlikte yürütür ve az önce okunan listeyi sekme değişiminde yeniden istemez.

<a id="xreq-096-backend"></a>
### Backend değerlendirmesi — XREQ-096, 22 Aralık 2026

- **Dizin maliyeti.** Tür, dönem ve arama yetki denetiminden önce daralır; aynı yetki sonucunu veren istekler tek kararı paylaşır. Satır yetkisi değişmedi. `summary_scope: kind` özeti istenen türle sınırlar, gönderilmezse özet bütün dizini sayar ([PR 644](https://github.com/SXQHex/FtkSaaS/pull/644)).
- **Ayar değişikliği satırları.** Dizin ve denetim listesi her ayar değişikliği için alan kataloğunu yeniden çözüyordu. Gerçek merkezde 1.098 satırlık okumanın 3,5 saniyesinin 3 saniyesi 115 ayar satırına gidiyordu. Bölümler artık tek sorguda birlikte okunur; aynı veride bu adım yaklaşık 0,1 saniye sürdü. Anlam değişmedi.
- **Toplu okuma.** `page_reads_get_v1` 20'ye kadar izinli hafif okumayı tek istekte, her birinin kendi yetkisi ve sonucuyla döndürür. Dizin okumaları bu uca girmez ([PR 646](https://github.com/SXQHex/FtkSaaS/pull/646)).
- **Durum.** İki değişiklik de main'de ve geliştirme ortamında. Gerçek merkezde ilk sayfa ve eş zamanlı okuma süresi ölçülmeden kabul kapanmaz; izlem [backend işindedir](../apps/backend/docs/remaining-work.md#xreq-096-backend).

## XREQ-097

### Silme talebinden vazgeçme ekranı — Backend, 22 Aralık 2026

Kullanıcı 22 Aralık 2026’da üye hesabı silme talebinin 14 gün beklemesine ve üyenin bu sürede vazgeçebilmesine karar verdi. [WF17](workflows.md#hesap-silme-kapanisi) iki yeni işlemi tanımlar: `account_delete_status_get_v1` ve `account_delete_cancel_v1`.

Beklenen ekran davranışı:

1. Giriş yapan üyenin okuması `SESSION_REVOKED` dönerse istemci oturumu kapatmadan önce `account_delete_status_get_v1` çağırır. `NOT_FOUND` mevcut davranışı sürdürür.
2. Talep varsa üye silinmeyi bekleyen hesabını ve `cancellable_until` zamanını görür. Değer null ise iptal seçeneği kapalıdır.
3. İptal, üyeliğin geri geleceğini ve görev yetkilerinin kapalı kalacağını açıklar, `account_delete_cancel_v1` çağırır ve başarıdan sonra hesabı ve organizasyonları yeniden okur.
4. Silme onay ekranı 14 günlük süreyi belirtir.

Kabul: gerçek oturumda silme talebi, yeniden giriş, bekleme bilgisi, iptal ve üyeliğin geri gelmesi. Frontend değerlendirmesi ve onayı bu bölüme frontend tarafından yazılır.

<a id="xreq-098"></a>

## XREQ-098

**Frontend talebi · [Denetim](../apps/web/design-reference/index.html#denetim).** Kullanıcı, “Satış”, “Seans iptali” veya “Rezervasyon etkisi” yazıp kiminle ve neyle ilgili olduğunu söylemeyen satırı anlamsız buluyor ve bütün ihtiyacın tek seferde karşılanmasını istiyor. Liste, yayımlanmış sözleşmedeki 187 yazma ve önizleme işleminin tamamını kapsar. Kaynak, çalışan veritabanındaki `p06_audit_scope`, `audit_subject_label`, `audit_detail_changes`, `audit_attempt_subject` ve `tracking_directory` tanımlarıyla 22 Aralık 2026'da karşılaştırıldı. Saklama biçimi ve teknik yol backend değerlendirmesindedir.

### Kapsam: merkezin bütün işlemleri

Kullanıcı kararı (22 Aralık 2026): Bu sayfa merkezin denetim kaydıdır. İşlemi görme yetkisi olan hesap, işlemi kim başlatmış olursa olsun bütün ayrıntılarıyla görür. Hedef de iki sekmede farklı kişilerin ve sistemin işlerini tek listede gösterir. Bu karar, WF00'ın işlem dizinini “kendi hesap” kayıtlarıyla sınırlayan hükmünün değişmesini gerektirir. WF00 metni backend'in aynı teslimde güncellemesine bırakıldı.

| Kim | Ne görür |
|---|---|
| Merkez yöneticisi | Kendi merkezinin bütün işlemleri, önizlemeleri, içe aktarmaları, raporları, otomasyon çalışmaları ve denemeleri. Tutar, yöntem, ad, değişiklik, gerekçe ve hata nedeni gizlenmez. |
| Sahip ve organizasyon yöneticisi | Organizasyonun merkezlerinde aynı kapsam ve organizasyon düzeyindeki işlemler |
| Personel | Denetimi okuma izni varsa yalnız izinlerinin kapsadığı işlemler. Finans izni yoksa tutar alanları null döner. |
| Eğitmen ve üye | Bugünkü gibi yalnız kendi başlattığı ve hâlâ yetkili olduğu işlemler. Başkasının satırı ve merkez toplamı dönmez. |
| Başka merkezin kullanıcısı | Kendi merkezinde rolünün kapsamı. Bu merkezde yalnız kendi başlattığı ve hâlâ yetkili olduğu işlemler. |

Bugün bunu engelleyen yerler:

- **Dizin.** `private.tracking_directory` işlem, önizleme ve iş satırlarını `account_id` ve `actor_account_id` ile okuyan hesaba indiriyor. Merkezin tamamı yalnız otomasyon çalışmalarında dönüyor. Kart sayıları, süzgeç ve arama da bu yüzden yalnız okuyan kişinin işlerini kapsıyor.
- **Yapan kişi.** Dizin satırı `actor_display` taşımıyor. Başkasının işlemi listeye girince kişi adı, sistem işinde “Sistem” ayrımı ve denetim kaydındaki gibi cihaz ile yaklaşık konum gerekiyor.
- **Önizleme ayrıntısı.** `preview_get_v1` yalnız önizlemeyi oluşturan hesaba yanıt veriyor. Görme yetkisi olan kişi içeriği okuyabilmeli.
- **İçe aktarma ve rapor.** `tracking_import_source` dosyanın sahibini, `tracking_job_result` raporu isteyen hesabı arıyor. Dosya adı, satır sayıları, hata nedeni ve rapor durumu yetkili kişiye dönmeli.
- **Merkezi olmayan kayıt.** Bölüm 2'de **Kayıt** yazan işlemler merkez yöneticisinin denetiminde de hiç yok. Merkezi etkileyen kural, belge, disiplin ve otomasyon değişikliği organizasyon düzeyinde saklansa da etkilediği merkezin denetiminde görünmeli.

Görmek, başkasının işini yürütme izni vermez. Başkasının önizlemesini uygulama veya işini yeniden deneme yetkisi bu talepte istenmiyor. Satır, okuyan kişinin o işi uygulayıp uygulayamayacağını ve yeniden deneyip deneyemeyeceğini ayrı alanlarla bildirir, ekran düğmeyi buna göre gösterir.

### 1. Her satırda ortak ihtiyaç

`audit_list_v1` ile `tracking_directory_get_v1` satırları aynı alanları aynı anlamda taşır. Böylece ekran tek satırı adlandırmak için finans, seans, rol, belge ve hakediş dizinlerini ayrıca okumaz.

| Bilgi | İhtiyaç |
|---|---|
| Yapan | İki okumada da `actor_display`. Silinen hesapta hedefteki “Silinmiş kullanıcı” ayrımı için ayrı bir durum döner. |
| Konu | `subject_title` ve `subject_person_display` her işlemde dolar. Ad bilinmiyorsa tablo adı değil null döner. |
| Konunun bağlamı | Seans başlangıcı ve bitişi, etkinlik günü, paket veya belge sürüm numarası, rol kodu |
| Dersi olmayan seans | Özel ders gibi `class_id` taşımayan seansta disiplin adı, seans biçimi ve üye. Bugün bu seansların başlığı boş. |
| Tutar | Tutar, para birimi ve yöntem. Merkez yöneticisine her zaman döner. Finans izni olmayan personelde alan null olur, satır kalır. |
| Değişiklik | `diff.changes` içinde aşağıdaki tablolarda yazan alanların eski ve yeni değeri. İlk kayıtta eski değer null. |
| Bağlı kişi veya nesne | Eğitmen, salon, disiplin ve segment kimlikle değil görünen adla. `label` alanı kullanılabilir. |
| Etki | İşlemin etkilediği seans, rezervasyon, kayıt veya kişi sayısı ve bildirim giden üye sayısı |
| Gerekçe | İstekte gerekçe varsa `reason` |
| Silinmiş konu | Kaydın nesnesi sonradan silindiyse satır düşmez, silindiği ayrı bir alanla belli olur. Silinen kişinin adı geri getirilmez. |

E-posta, telefon, belge içeriği, not metni ve gizli değer istenmiyor. Kişi bilgisi güncellemesinde yalnız değişen alanın adı yeterli.

### 2. İşlem bazında eksikler

**Kayıt:** satır merkez denetiminde hiç görünmüyor. **Ad:** satır görünüyor, kişi veya nesne adı dönmüyor. **Ayrıntı:** ad var, ne değiştiği dönmüyor. † işaretli işlemlerin canlı örneği yok, eksik kaynaktan okundu ve backend doğrulamasına açık. İşlem adları `_v1` eki olmadan yazıldı.

| İşlem | Eksik | Gereken ad | Gereken ayrıntı |
|---|---|---|---|
| `student_activate`, `student_deactivate` | Ad | Üye | Eski ve yeni durum |
| `person_create` | Yok | Üye | Yok |
| `person_update` | Ayrıntı | Üye | Değişen alanların adı |
| `person_merge_approve`†, `person_merge_apply` | Ayrıntı | Kalan ve birleşen kişi | Karar, onaylayan merkez |
| `person_discipline_set` | Kayıt | Üye veya eğitmen | Disiplin, ilişki türü, eski ve yeni durum |
| `sale_apply` | Ayrıntı | Üye ve paket | Tutar, hak sayısı, başlangıç ve bitiş |
| `sale_renew_apply` | Ayrıntı | Üye ve paket | Önceki paket, tutar, başlangıç ve bitiş |
| `sale_change_apply` | Ayrıntı | Üye ve paket | Eski ve yeni paket, fark tutarı, bitiş |
| `sale_terminate_apply` | Ayrıntı | Üye ve paket | Eski ve yeni bitiş, kalan hak, iade veya alacak tutarı |
| `sale_refund_apply`† | Ayrıntı | Üye ve paket | Tutar, yöntem, sonuç |
| `credit_adjust`, `entitlement_extend`, `freeze_apply`, `freeze_end_apply` | Yok | Üye ve paket | Dondurmada hak bitişinin eski ve yeni değeri |
| `freeze_cancel_apply`† | Ayrıntı | Üye ve paket | İptal edilen dondurmanın günleri, hak bitişinin eski ve yeni değeri |
| `negative_limit_set`, `negcredit_valuation_set`† | Kayıt | Üye | Disiplin, eski ve yeni sınır veya değer |
| `reservation_impact_apply`† | Ayrıntı | Üye, paket veya kural | Yapılan değişiklik, korunan ve iptal edilen rezervasyon sayısı |
| `product_publish` | Taslakta kayıt, yayında ayrıntı | Paket ve sürüm numarası | Taslak veya yayın, eski ve yeni hak sayısı, geçerlilik günü, kota |
| `product_state_set` | Ayrıntı | Paket | Eski ve yeni durum |
| `collection_record` | Ayrıntı | Üye | Tutar, yöntem, ödeme günü, kapanan borç |
| `collection_correct_apply` | Ayrıntı | Üye | Düzeltme türü, eski ve yeni tutar ve yöntem |
| `student_credit_refund` | Ayrıntı | Üye | Tutar, yöntem |
| `student_credit_offset` | Kayıt | Üye | Tutar, kapanan borç, eski ve yeni alacak |
| `debt_adjust` | Kayıt | Üye | Borcun konusu, eski ve yeni tutar |
| `settlement_request_submit`†, `settlement_request_withdraw`†, `settlement_request_decide`†, `settlement_delegation_set`†, `settlement_authority_set`† | Kayıt | Merkez veya yetkilendirilen kişi | Tutar, karar, eski ve yeni yetki |
| `instructor_payment_record`, `instructor_payment_correct`† | Kayıt | Eğitmen | Tutar, yöntem, dönem, düzeltmede eski ve yeni tutar |
| `instructor_agreement_publish`, `instructor_agreement_accept` | Kayıt | Eğitmen | Disiplin, ders biçimi, ücret modeli, geçerlilik, eski ve yeni ücret |
| `instructor_offer_send`, `instructor_offer_decide` | Ad | Eğitmen ve seans | Karar, seans sayısı, süresi dolduysa belirtilmesi |
| `session_create`, `replacement_session_create` | Dersi olmayan seansta ad, diğerinde ayrıntı | Ders veya disiplin, seans saati | Eğitmen, salon, kontenjan, telafide asıl seans |
| `session_change_apply` | Ayrıntı | Ders ve seans saati | Eski ve yeni eğitmen, salon ve kontenjan, seride değişen seans sayısı, bildirim giden üye sayısı |
| `session_cancel_apply` | Ayrıntı | Ders ve seans saati | İptal edilen rezervasyon, geri verilen hak ve bildirim giden üye sayısı |
| `session_capacity_set`†, `reservation_capacity_override`† | Ayrıntı | Ders ve seans saati, varsa üye | Eski ve yeni kontenjan |
| `session_assignment_set` | Ad ve ayrıntı | Ders ve seans saati | Eski ve yeni eğitmen, görev |
| `class_save` | Ayrıntı | Ders | Eski ve yeni ad, disiplin, bekleme listesi ve dış kayıt durumu |
| `class_assignment_set` | Kayıt | Ders ve eğitmen | Görev, eski ve yeni durum, etkilenen seans sayısı |
| `program_apply` | Kayıt | Ders | Eski ve yeni gün, saat ve tarih aralığı, oluşan ve kaldırılan seans sayısı |
| `lesson_request_create`, `lesson_request_withdraw`, `lesson_request_reject`, `lesson_request_offer_alternative`, `lesson_request_accept_alternative`, `lesson_request_approve`, `request_expire`† | Ayrıntı | Üye | Disiplin, istenen saat, önerilen veya kabul edilen saat, eğitmen |
| `reservation_create`, `reservation_cancel` | Ayrıntı | Üye, ders ve seans saati | Katılım türü, kullanılan paket, iptalde hakkın iade edilip edilmediği |
| `waitlist_join`, `waitlist_leave`, `seat_offer_issue`, `seat_offer_accept`†, `seat_offer_reject`†, `seat_offer_expire`† | Kayıt | Üye, ders ve seans saati | Eski ve yeni durum, teklifin son saati |
| `attendance_start` | Ayrıntı | Ders ve seans saati | Planlanan ve gerçek başlangıç |
| `attendance_mark` | Ayrıntı | Ders ve seans saati, tek üyede üye | Üye başına eski ve yeni sonuç |
| `attendance_close` | Ayrıntı | Ders ve seans saati | Geldi, gelmedi ve diğer sonuçların sayısı, düşen hak |
| `attendance_correct_apply` | Yok | Ders ve seans saati, üye | Yok |
| `attendance_correction_request`†, `attendance_block`† | Ayrıntı | Ders ve seans saati, üye | İstenen sonuç veya engelin nedeni |
| `event_save` | Ayrıntı | Etkinlik | Eski ve yeni ad, tarih, kontenjan, ücret ve yer |
| `event_publish` | Ayrıntı | Etkinlik | Yayın durumu, kontenjan, ücret |
| `event_cancel_apply` | Ayrıntı | Etkinlik | İptal edilen kayıt sayısı, iade toplamı |
| `event_register`, `event_registration_cancel` | Ayrıntı | Üye ve etkinlik | Tutar veya kullanılan paket, iptalde iade tutarı |
| `event_payment_prepare`†, `event_duty_verify`† | Kayıt | Kişi ve etkinlik | Tutar veya görev, doğrulama sonucu |
| `event_actual_start_record`†, `event_actual_start_correct`†, `event_complete`† | Ayrıntı | Etkinlik | Eski ve yeni başlangıç, durum |
| `event_attendance_mark`†, `event_attendance_close`†, `event_attendance_correct`† | Ayrıntı | Etkinlik, tek kişide kişi | Kişi başına eski ve yeni sonuç, kapanışta sayılar |
| `lead_save`, `lead_convert` | Ayrıntı | Aday | Eski ve yeni aşama, sorumlu ve kaynak |
| `crm_activity_save` | Ad | Aday | Takip türü, tarihi ve sonucu |
| `trial_offer_create`†, `trial_registration_confirm`† | Kayıt | Aday, ders ve seans saati | Teklifin son saati, durum |
| `public_application_submit`†, `public_application_review` | Kayıt | Başvuran | Başvurulan ders veya etkinlik, karar |
| `publication_set` | Kayıt | Ders veya etkinlik, saat | Eski ve yeni yayın durumu |
| `segment_save` | Kayıt | Segment | Eski ve yeni ad ve durum |
| `automation_save` | Kayıt | Otomasyon | Kaydetme, silme veya şimdi çalıştırma, eski ve yeni durum, tetikleyici ve eylem türü |
| `document_version_publish` | Kayıt | Belge ve sürüm | Yeniden kabul istenip istenmediği, kapsam |
| `document_accept` | Kayıt | Üye, belge ve sürüm | Kabul bağlamı |
| `content_catalog_save` | Kayıt | İçerik adı | Kanal, dil, yapılan işlem |
| `room_save` | Ayrıntı | Salon | Eski ve yeni ad, kapasite, konum ve durum |
| `availability_save`, `availability_exception_save` | Kayıt | Eğitmen veya salon | Eski ve yeni gün, saat ve tarih aralığı, durum |
| `center_create` | Yok | Merkez | Yok |
| `center_update`† | Ayrıntı | Merkez | Eski ve yeni ad, saat dilimi ve durum |
| `center_discipline_set`, `discipline_save` | Kayıt | Disiplin | Eski ve yeni ad ve durum |
| `policy_publish` | Kayıt | Kuralın kodu | Eski ve yeni değer, yürürlük tarihi |
| `settings_update`, `settings_reset_apply` | Ayrıntı | Ayar bölümü | Her ayarın katalog anahtarı, eski ve yeni değeri. Hedef bunu satır satır gösterir. |
| `role_assign`, `role_revoke`, `center_manager_assign`, `center_manager_revoke`, `manager_self_assign_center` | Ayrıntı | Kişi | Rol, eski ve yeni durum |
| `org_manager_assign`, `org_manager_revoke` | Kayıt | Kişi | Rol, eski ve yeni durum |
| `permission_set`† | Kayıt | Kişi | Yetki kodu, eski ve yeni değer |
| `account_access_send`, `account_access_revoke`†, `account_access_accept`, `account_link_remove`† | Kayıt | Kişi | Davet edilen roller, durum. E-posta adresi yazılmaz. |
| `report_export_start`, `report_build` | Kayıt | Rapor türü | Dönem, satır sayısı, sonuç |
| `audit_center_export` | Kayıt | Denetim kaydı | Dönem ve satır sayısı. Hedefte dışa aktarma hem denetim kaydına hem İşlemler listesine düşer. |
| `import_apply`, `import_rows_process` | Ad | Dosya adı | Uygulanan, atlanan ve başarısız satır sayısı |
| `import_upload_prepare`, `document_upload_prepare`, `file_upload_complete` | Ad | Dosya adı ve amacı | Yok |
| `automation_run` | Kayıt | Otomasyon | Dizindeki çalışma satırı yeterli, ikinci satır istenmiyor |

**Organizasyon düzeyindeki işlemler.** Bunlar hiçbir merkez listesinde görünmüyor ve merkezsiz `audit_list_v1` tek nesne istiyor. Organizasyonu okuma yetkisi olan kişiye, organizasyon ayarlarında olduğu gibi listede ve kapsamı belli olarak dönmeleri isteniyor. Bir merkezin çalışmasını doğrudan değiştiren kayıt o merkezin yöneticisine de görünür.

| İşlem | Gereken bilgi |
|---|---|
| `organization_create`, `organization_update`†, `organization_close_apply`, `organization_reopen`†, `organization_billing_tax_set`†, `platform_organization_suspension_set`† | Organizasyon adı, değişen alanların adı, eski ve yeni durum. Vergi numarası yazılmaz. |
| `subscription_upgrade_quote`†, `subscription_downgrade_request`, `subscription_change_cancel`, `subscription_period_change_request`†, `subscription_renewal_set`†, `subscription_boundary_apply`, `saas_grace_extend` | Eski ve yeni plan veya dönem, yürürlük tarihi |
| `saas_payment_submit`, `saas_payment_verify`, `platform_invoice_publish`† | Tutar, dönem, karar |
| `account_delete_apply`†, `account_delete_cancel`†, `organization_delete_apply`†, `privacy_execute`† | Talebin türü ve durumu, kişisel içerik yok |

**İstenmeyenler.** Aşağıdakiler kişisel hesap, teknik gönderim veya platform yönetimi kayıtlarıdır, merkez denetiminde satır olmaları beklenmiyor: `account_profile_update`, `account_session_label`, `account_session_location_record`, `account_sessions_revoke`, `account_signup_check`, `calendar_link_create`, `calendar_link_rotate`, `calendar_link_revoke`, `notification_mark_read`, `notifications_read_set`, `notification_preferences_set`, `outbox_deliver`, `reminder_schedule`, `studio_setup_open`, `platform_invoice_upload_prepare`, `platform_operator_access_set`, `platform_owner_set`, `platform_owner_remove`.

### 3. Önizlemeler

`kind: preview` satırı bugün yalnız işlem adını taşıyor. Süresi dolan veya uygulanan önizleme `preview_get_v1` ile de okunamıyor. Aşağıdaki bilgi önizlemenin her durumunda, yani onay beklerken, uygulandığında, süresi dolduğunda, geçersiz kılındığında ve yerine yenisi geldiğinde gerekiyor.

| Önizleme | Gereken bilgi |
|---|---|
| Hepsi | Bölüm 1'deki ortak alanlar, engel sayısı ve kodları, bildirim gidecek üye sayısı, uygulandıysa uygulayan işlemin kimliği |
| `sale_preview`, `sale_renew_preview`, `sale_change_preview`, `sale_terminate_preview`, `sale_refund_preview` | Üye, paket, tutar veya fark, başlangıç ve bitiş |
| `freeze_preview`, `freeze_end_preview`, `freeze_cancel_preview` | Üye, paket, dondurma günleri |
| `collection_correct_preview` | Üye, düzeltme türü, eski ve yeni tutar ve yöntem |
| `reservation_impact_preview` | Değişikliğin türü ve konusu (üye, paket, belge veya kural), etkilenen rezervasyon sayısı |
| `program_preview` | Ders, gün ve saat, seans sayısı |
| `session_change_preview`, `session_cancel_preview` | Ders veya disiplin, eski ve yeni saat, seans sayısı, etkilenen rezervasyon |
| `attendance_correct_preview` | Ders ve seans saati, üye, eski ve yeni sonuç |
| `event_cancel_preview`, `event_registration_preview` | Etkinlik, varsa üye, etkilenen kayıt sayısı veya tutar |
| `role_revoke_preview` | Kişi, rol, etkilenen seans sayısı |
| `person_merge_preview` | Kalan ve birleşen kişi, karar |
| `document_publication_preview` | Belge, sürüm |
| `import_preview` | Dosya adı, geçerli ve hatalı satır sayısı |
| `settings_reset_preview` | Ayar bölümleri |
| `account_delete_preview`, `organization_close_preview`, `organization_delete_preview` | Merkez listesinde istenmiyor |

Uygulanan önizleme ile uygulayan işlem bugün iki ilgisiz satır gibi duruyor. İşlemin kimliği dönünce ekran ikisini tek satırda gösterir.

### 4. İşlemler sekmesi

- **Sonucu saklanmayan işlem.** `result_expired` satırı `result_reference` alanını kaybediyor. Konu, ayrıntı ve asıl sonuç bu durumda da dönmeli. Saklama süresinin dolması ayrı bir bilgi olarak kalabilir.
- **Kayıt bağlantısı.** İşlem satırı denetim kaydının kimliğini de verirse iki sekme arasındaki geçiş aramasız olur.
- **Arama.** `query` konu, kişi ve `OP-` kısa koduyla eşleşir, `query_actions` `audit_list_v1` ile aynı anlamda kabul edilir. Bugün yalnız ham işlem kodu, tam kimlik, dosya ve otomasyon adı eşleşiyor.
- **Kart süzgeci.** Dikkat gerektiren, çalışan ve yeniden denenecek satırlar tek parametreyle, en yeniden eskiye ve sayfalı okunur. Ekran bugün bunun için beş ayrı okuma yapıyor.
- **Kart sayıları.** `summary.running` ve `summary.completed` otomasyon çalışmalarını, `needs_attention` satırlarına geçilmeden başarısız olan içe aktarmaları da sayar. Kartın sayısı ile süzülen satır sayısı eşit olur.
- **Otomasyon çalışması.** Satır eylem türünü (hatırlatma veya takip) ve başarısızlık nedenlerini sayılarıyla verir. Ekran bugün her çalışma için tanımı ve kuyruğu ayrıca okuyor.
- **Merkez toplamı.** Liste, kart sayıları, süzgeç, arama ve sekmedeki sayaç yukarıdaki kapsamın tamamını sayar. Başkasının işleminde de iki sekme arasındaki bağlantı çalışır.

### 5. Reddedilen ve başarısız denemeler

- **Kapsam.** Merkez yöneticisi başka kişilerin reddedilen ve başarısız denemelerini de kişi, konu ve nedeniyle görür.
- **Konu.** `audit_attempt_subject` 11 istek alanını tanıyor. `assignment_id`, `registration_id`, `lesson_request_id`, `entry_id`, `offer_id`, `cash_movement_id`, `agreement_id`, `rule_id`, `exception_id`, `automation_id`, `activity_id` ve `file_id` taşıyan istek merkez adıyla görünüyor.
- **Önizlemeden uygulanan işlem.** `sale_apply_v1`, `session_cancel_apply_v1` gibi istekler yalnız önizleme kimliğini taşır. Reddedilen denemenin konusu ve tutarı bu önizlemeden okunmalı.
- **Oluşturma istekleri.** Yeni satış veya ödeme denemesinde nesne henüz yoktur. Kişi, paket ve istenen tutar yine görünmeli.

### 6. Arama, dışa aktarma ve eski kayıtlar

- **Denetim araması** bu talepte eklenen her konu ve kişi adıyla eşleşir.
- **CSV** kişi adı, gerekçe, kayıt kodu, değişiklikler ve hata kodunu da içerir. Cihaz ve konum dosyaya yazılmaz.
- **Eski kayıtlar.** Saklanan `before`, `after`, `request` ve `quote` verisinden okunabilen ayrıntı eski satırlarda da görünür. Kaydedilmemiş değer tahmin edilmez, boş kalır.

### Kabul

- Merkez yöneticisi, aynı merkezde başka bir hesabın yaptığı satış, seans iptali, içe aktarma, rapor ve önizlemeyi iki sekmede de yapan kişi, konu, tutar ve değişiklikle görür. Kart sayıları bu satırları içerir.
- Sahip ve organizasyon yöneticisi aynı satırları okur. Eğitmen, üye ve başka merkezin yöneticisi başkasının satırını okuyamaz, kendi başlattığı işlemleri bugünkü gibi okumaya devam eder.
- Başkasının satırında uygulama ve yeniden deneme izni ayrı alanla döner, yetkisiz komut reddedilir.
- Bölüm 2 ve 3'teki her işlemde satır konusunu ve varsa ayrıntısını gösterir. İstenmeyenler listesindekiler satır üretmez.
- Adı veya ayrıntısı tanımlanmamış yeni bir yazma ya da önizleme işlemi backend testinde yakalanır. Böylece aynı eksik yeni işlemlerle geri gelmez.
- Finans izni olmayan personelin okuması tutar, başka merkez kullanıcısının okuması ad, yalnız merkez yetkisi olan kişinin okuması abonelik ve fatura satırı sızdırmaz.
- Üyenin adı arandığında iki sekmede de yalnız onunla ilgili satırlar döner.
- Okuma süreleri merkezin bütün satırlarıyla [XREQ-096](#xreq-096) kabulünün altında kalır.

<a id="xreq-098-backend"></a>

### Backend değerlendirmesi — XREQ-098, 22 Aralık 2026

Talep kabul edildi ve üç dilime ayrıldı; açık iş ve kabul [backend planındadır](../apps/backend/docs/remaining-work.md#xreq-098-backend). Kesin tüketim [WF00](workflows.md#wf00) sahibindedir.

**Birinci dilim ([PR 652](https://github.com/SXQHex/FtkSaaS/pull/652)).** Kapsam tablosu, bölüm 1'in yapan, konu ve bağlam alanları, bölüm 4'ün kayıt bağlantısı, araması ve süresi dolan sonuçta kalan konu, bölüm 5 ve yeni işlemi yakalayan test bu dilimdedir.

- **Düğmeler.** Uygulama `can_apply`, yeniden deneme `can_retry` ile gösterilir. İkisi de başkasının önizlemesi ve işinde false döner.
- **Personel.** Finans satırları `finance.read`, içe aktarma dosyası, önizlemesi ve işi `import.execute` ister. Finans yetkisi yoksa reddedilen denemenin istek alanlarında tutar ve para birimi bulunmaz.
- **Adsız konu.** Dizinde `subject_title` null'dır. `audit_list_v1` davranışı üçüncü dilimdedir.

**İkinci dilim.** Bölüm 1'in değişiklik, tutar, bağlı ad, etki ve gerekçe alanları ile bölüm 2'nin ayrıntı sütunu bu dilimdedir. Alanların kesin anlamı [WF00](workflows.md#wf00) sahibindedir.

- **Okuma.** İki listenin satırı `diff.changes`, `amount`, `effects` ve `reason` alanlarını aynı değerle taşır. Eğitmen, salon, disiplin ve paket adla döner.
- **Ekran işi.** `field` değerleri çevrilmemiş koddur. Ekran tanıdığı alanı kendi diliyle, tanımadığını genel bir etiketle göstermelidir; bugünkü ekran yeni alan kodlarını ham gösterebilir.
- **Gizlenen içerik.** Kişi güncellemesi ile iletişim, fatura ve şablon ayarları yalnız alan adını verir, iki değer null'dır.
- **Eski kayıtlar.** Bu dilimden önceki işlem, yalnız o gün saklanan değerlerden okunabilen ayrıntıyı gösterir. Kalanı null ya da listede yoktur.

**Üçüncü dilim.** Bölüm 3, bölüm 4'ün kart ve otomasyon satırları ile bölüm 6'nın CSV'si bu dilimdedir.

- **Önizleme.** Ayrıntı, engeller, bildirim gidecek üye sayısı ve `applied_operation_id` her durumda döner. Önizleme satırı 30 gün listelenir.
- **Kartlar.** Ekran sayıyı `summary.cards` içinden okur, listeyi aynı adlı `card` parametresiyle ister; iki değer eşittir. `summary.running`, `summary.completed` ve `needs_attention` eski anlamında kalır. Böylece çalışma sayılarını ve satırlarına geçilmeyen içe aktarmaları kendisi ekleyen bugünkü ekran çift saymaz.
- **Tamamlanan sayısı.** Uygulanan önizleme ile onu uygulayan işlemi ayrı saymak backend hatasıydı. İşlem de okunuyorsa önizleme artık `completed` kartında sayılmaz ve o kartın listesinde dönmez; ekranın birleştirdiği satırla sayı eşittir. Süzgeçsiz liste ikisini de `applied_operation_id` ile döndürmeyi sürdürür. `applied_operation_id` taşımayan eski önizleme kendi satırıyla sayılır.
- **Kayıt türü.** Paket taslağı ve içerik şablonu satırı, türü sözleşmede olmadığı için bütün sayfayı düşürüyordu; bu backend hatasıydı. `result_reference` artık `subject` ile aynı `AuditSubject` türünü taşır ve `product_drafts` ile `content_templates` gerçek kimliğiyle döner. Pakete bağlanmamış taslak iki listede de yöneticiye kendi adıyla görünür; önceden denetim listesinde hiç yoktu.
- **Otomasyon.** `automation_run.action_kind` ve `automation_run.failure_reasons` tanım ve kuyruk okumalarının yerini alır.
- **CSV.** Yeni sütunlar eski sütunların sonundadır. Reddedilen ve başarısız denemeler listedeki `outcome` ile istenir; hata kodu yalnız onlarda doludur.
- **Eksi limit kararı.** Kullanıcı kararıyla `report.read` yetkili personel eksi limit önizlemesini ve kararını görür. Üye ve eğitmen görmez.
- **Adsız konu.** `audit_list_v1` adı bilinmeyen konuda `subject_title` alanını artık hiç göndermez; tablo kodu dönmez. Alan sözleşmede zaten isteğe bağlıdır ve tipi değişmedi. İstenen null yerine alanın atlanması, null'ı kabul etmeyen bugünkü ekranı bozmamak içindir. Dizinde alan null dönmeyi sürdürür.

**Frontend'e kalan iş.** Backend kapsamı bu teslimle tamamdır; ekran backend'den başka bir şey beklemez.

- Adı olmayan satırı iki listede de aynı genel konu metniyle göster: `audit_list_v1`'de alan yoktur, dizinde null'dır. Tablo koduyla karşılaştıran eski ayrım (`subject_title !== subject.type`) artık gereksizdir; `apps/web/e2e/audit-fixture.ts` da adsız satırda tablo kodu üretmemelidir.
- Kart sayısını `summary.cards`, kart listesini aynı adlı `card` ile oku; otomasyon için tanım ve kuyruk okumalarını kaldır.
- Önizleme satırında `diff.changes`, `effects`, `blockers` ve `amount` alanlarını göster; `applied_operation_id` ile uygulayan işlemi tek satırda birleştir. 22 Aralık 2026 tesliminden önceki önizlemelerde bu ayrıntılar null'dır.
- Tanınmayan `field` kodunu ham gösterme, genel etiket kullan.
- CSV'de `outcome` ile denemeleri iste. Yerelde 7.400 satır 5,4 saniye sürdü; sınır 8 saniyedir, bu yüzden büyük merkezde dönem seçtir.

### Frontend değerlendirmesi — XREQ-098, 22 Aralık 2026

Üç dilim de tüketildi. İşlemler sekmesi `own`, `subject`, `subject_title`, `subject_person_display`, `subject_context`, `subject_deleted`, `actor_display`, `actor_state`, `recorded_state`, `can_apply` ve `can_retry` alanlarını okur, `query` ile `query_actions` birlikte aranır.

- **Adsız konu.** İki listede de başlığı olmayan veya null dönen satır aynı genel konu metniyle görünür. Tablo koduyla karşılaştırma ve test verisindeki tablo kodu kaldırıldı.
- **Raporlar.** Dosyalar sekmesinde başkasının raporu yapanıyla görünür. İndirme, durum ve yeniden deneme yalnız isteyen kişiye açılır.
- **Değişiklik, tutar ve etki.** İşlem satırları `diff.changes`, `amount` ve `effects` alanlarından yazılır. Tanınmayan alan "Diğer bilgiler değişti" olarak, `hidden` alan eski ve yeni değeri olmadan görünür. Bu alanları taşıyan satır için ayrı kaynak okuması yapılmaz.
- **Önizleme, neden ve kart sayıları.** Engeller, uygulayan işlem ve başarısızlık nedenleri satırdan, kart sayıları `summary.cards` değerinden, kart süzgeci `card` girdisinden okunur. Denetim kaydı dışa aktarımı sonuç süzgecini `outcome` ile gönderir.
- **Uygulanan önizleme.** `applied_operation_id` listede olan işlemi gösteriyorsa önizleme ayrı satır olmaz. İşlem henüz listede değilse önizleme uygulayan işlemin numarasını yazar. `summary.cards.completed` de bu ikisini tek sayar ([PR 658](https://github.com/SXQHex/FtkSaaS/pull/658)).
- **Otomasyon ve CSV.** Tanım ve kuyruk okumaları kaldırıldı, eylem türü ve nedenler satırdan gelir. Bütün dönem indirilemezse ekran daha kısa dönem seçtirir.
- **Kabul.** Sentetik veriyle doğrulandı. Gerçek ortam kabulü açık.

<a id="xreq-099"></a>

## XREQ-099

**Frontend talebi, 22 Aralık 2026 · [Denetim](../apps/web/design-reference/index.html#denetim).** Hedefte iki sekmenin konusu ayrıdır. Denetim kaydı yapılmış bütün işlemleri, İşlemler ise önizleme, onay ve uzun süren işleri gösterir; bu işlerin bitenleri de listede kalır. Bugün `tracking_directory_get_v1` tek adımlık yazmaları da işlem satırı olarak döndürdüğü için rezervasyon, yoklama veya kişi kaydı iki sekmede tekrarlanıyor.

- **Gözlem (geliştirme ortamı, en kalabalık merkez, salt okunur ölçüm).** `summary.cards.completed` 1.015, dikkat gerektiren 3, çalışan 1. Kayıtların 953'ü `operation`, 132'si `preview`, 6'sı `job`, 1'i `automation_run`.
- **Mevcut alanlarla neden çözülmüyor.** `kind: preview`, `job` ve `automation_run` ayrı ayrı okunabilir. Ancak 22 Aralık öncesi uygulanan 56 önizlemenin hiçbiri değişiklik, etki veya uygulayan işlem bilgisi taşımıyor; satış önizlemesinin başlığı da boş. Bu bilgiler uygulayan işlemin satırında var. Ekranın 200'lük sayfaları kendi elemesi ise kart sayılarını yanlış bırakır ve bütün geçmişi okutur.

**İhtiyaç.** `kind` girdisine yeni bir küme değeri, önerilen adıyla `tracked`:

1. Bütün `job` ve `automation_run` satırları ile bugünkü kurallarla görünen `preview` satırları.
2. `operation` satırlarından yalnız bir önizlemeyi uygulayanlar ve hedefte örneği bulunan `product_publish_v1`. Tek adımlık işlemler girmez. Önizlemeyi uygulayan işlemlerin listesini kaynağı bilen backend belirler; `role_revoke_v1` ve `event_register_v1` gibi adında `apply` geçmeyenler de incelenmelidir.
3. Uygulanan önizleme, onu uygulayan işlem de okunuyorsa listede ayrıca dönmez. `applied_operation_id` taşımayan eski önizleme için de bağ kurulabiliyorsa aynı kural geçerli olur.
4. `summary_scope: kind` ile `summary.cards`, `total_count`, `card`, `query`, `query_actions`, `interval` ve sayfalama aynı küme üzerinde çalışır; kart sayısı o kartın listesine eşittir.
5. Elenen tek adımlık satırlar için konu ve değişiklik ayrıntısı hesaplanmaz.

`kind: all` ve diğer değerlerin anlamı, satır yetkisi ve denetim kaydı değişmez. `kind: operation` ile tam kimlik araması sürer.

**Kabul.** Rezervasyon oluşturma, yoklama ve kişi kaydı `tracked` listesinde ve sayılarında yer almaz, denetim kaydında bütün ayrıntılarıyla kalır. Uygulanan satış ve seans iptali tek satırda konusu ve değişikliğiyle görünür. Süren rapor, kısmi içe aktarma ve otomasyon çalışması görünür. Kart sayıları listelerle eşittir.

### Frontend değerlendirmesi — XREQ-099, 23 Aralık 2026

- **Tüketim.** İşlemler listesi, kartları, sekme sayacı ve araması `kind: tracked` okur. Ekranın önizleme ile işlemini birleştiren kendi elemesi kaldırıldı; tekrarı kaynak önler.
- **Denetim kaydından geçiş.** “İşlem durumunu aç” yalnız `tracked` kümesinde bulunan işlemde görünür. Tek adımlık işlemin ayrıntısı denetim kaydındadır.
- **Ölçüm.** Aynı merkezde salt okunur veritabanı okuması 235 satır, Tamamlanan 158, dikkat gerektiren 3 ve çalışan 1 döndürdü; 200 satırlık ilk sayfa 1,2 saniye sürdü. Önceki Tamamlanan sayısı 1.015'ti.
- **Kabul.** Sentetik veriyle doğrulandı. Kullanıcı İşlemler sekmesini 23 Aralık 2026'da gerçek ekranda kabul etti.

## XREQ-100

**Frontend talebi, 23 Aralık 2026 · [Denetim](../apps/web/design-reference/index.html#denetim).** Kullanıcı denetim kaydının yavaş açıldığını ve bazen sayfanın düştüğünü bildirdi. Düşmenin ekran tarafı frontend'de düzeltildi; okumanın kendi süresi kaynakta kalıyor.

**Gözlem (geliştirme ortamı, salt okunur ölçüm, 22-23 Aralık 2026).**

- `audit_list_v1` 24 saatte 29 kez yanıt verdi, bir kez süre aşımıyla 503 döndü. Yanıtların çoğu 1,5-4 saniye, en uzunu 9,3 saniye sürdü.
- En kalabalık merkezde `private.audit_discovery` ilk çağrıda 1,4 saniye, sonrakilerde 0,4-0,7 saniye sürdü. Süre 12, 50 ve 200 satırlık sayfada aynıdır. Fonksiyon sayfayı seçmeden önce kuruluşun bütün 1.048 kaydı için görünürlük, konu adı, değişiklik ayrıntısı ve oturum bilgisini hesaplıyor. Süre bu yüzden sayfa boyuna değil kayıt sayısına bağlıdır.
- 23 Aralık 02:35:58-02:36:17 UTC arasında bütün veritabanı yaklaşık 20 saniye takıldı. Denetim, işlem dizini ve rol okumaları süre sınırını aştı. Aynı anda Supabase panelinin performans sorguları 16-24 saniye çalışıyordu; bunların neden mi sonuç mu olduğu doğrulanmadı.

**İhtiyaç.**

1. Arama, sonuç ve bölüm süzgeci yokken görünürlük bütün kayıtlarda, ad, değişiklik ve oturum ayrıntısı ise yalnız dönecek sayfanın satırlarında hesaplanır.
2. Arama yalnız aradığı alanları bütün kayıtlarda okur; satır ayrıntısı yine sayfayla sınırlı kalır.
3. İstek ve yanıt alanları, satır yetkisi, `total_count`, sıralama ve imlecin değişen listeyi reddetme davranışı aynı kalır.

**Aynı ölçümde görülen iki işletim gözlemi.** Bunlar ekranın ihtiyacı değildir, backend değerlendirir.

- **Öncelikli: `cron.job_run_details` taramaları.** Tablo 143 MB, veritabanının tamamı 231 MB. `private.invitation_dispatch()` içindeki saatlik temizlik 5 saniyelik sınırda iptal oluyor; `private.ops_finish` saat başlarında 10-24 saniye sürebiliyor. 23 Aralık 09:03-09:05 UTC'de aynı tabloda elle çalıştırılan taramalar 10-33 saniye sürdü; o sırada `tracking_directory_get_v1` 6,5-7,1 saniyeye çıktı ve bir kez 57014 ile düştü. Zamanlama örtüşüyor, disk doygunluğu doğrudan ölçülmedi. Öneri: tablonun küçültülmesi ve temizliğin `runid` sırasıyla küçük parçalarda yapılması.
- 16 Aralık'ta elle başlatılan 76 alıcılı bir otomasyon çalışması hiçbir alıcısı sonuçlanmadan `in_progress` durumunda duruyor. İşlemler kartında bu yüzden sürekli "Çalışıyor 1" görünüyor.

**Kabul.** Aynı merkezde ilk sayfanın veritabanı süresi, kayıt sayısı katlandığında belirgin biçimde artmaz. Aynı istek için dönen satırlar, sıra ve `total_count` değişiklik öncesiyle birebir aynıdır.

<a id="xreq-101"></a>

## XREQ-101

**Frontend talebi, 23 Aralık 2026 · [Belgeler](../apps/web/design-reference/index.html#belgeler).** Ekran yayımlanmış okumalarla hedefteki görünüme getirildi. Aşağıdaki bilgiler ya belge başına ayrı istekle toplanıyor ya da hiç yayımlanmıyor.

1. **Merkez geneli kabul listesi.** Hedefte Kabul durumu bütün belgelerin üyelerini tek listede gösterir. `document_directory_get_v1` / `acceptances` ise `document_id` zorunlu tuttuğu için ekran yayındaki her belgeyi ayrı okur. İhtiyaç, `document_id` olmadan üye ve belge başına tek satır dönen, `acceptance_filter` ve sayfalama ile çalışan okuma.
2. **Kabul edilen sürümün numarası.** Kabul satırı `evidence_version_id` verir, numarayı vermez. “Eski sürümü kabul etti (v2)” için ekran o belgenin sürüm listesini de okur. İhtiyaç, satırda kabul edilen ve gereken sürümün numarası.
3. **Belge biçimi.** Dizin satırı belgenin dosya mı dijital metin mi olduğunu söylemez. Ekran bunu her belge için `content_catalog_get_v1` okuyarak ayırır. İhtiyaç, dizin satırında dosya veya dijital metin bilgisi.
4. **Katalog listesi.** `content_catalog_get_v1` tek kod okur. İhtiyaç, merkezin içeriklerini ad, kod, kanal, revizyon ve durumla sayfalı döndüren okuma.
5. **Yayın etkisindeki üye sayısı.** `document_publication_preview_v1` etkilenen işlemleri verir, yeni sürümü kabul etmesi gereken üye sayısını vermez. Ekran bu sayıyı dizindeki üye toplamlarından yazar; yeni eklenen işlem türünün getireceği üyeleri bilemez. İhtiyaç, önizlemede kabul etmesi gereken üye ve toplam aktif üye sayısı ile korunan rezervasyonların seans sayısı.
6. **Taslağın seçimleri.** Hazır dosya taslağı gereken işlemi saklamaz; hedefteki taslak satırı bunu gösterir. Taslakta işlem seçiminin saklanıp saklanmayacağı değerlendirilmelidir.

**Kabul.** Kabul durumu sekmesi belge sayısından bağımsız sayıda istekle açılır, sayfalar arasında üye ve belge satırı tekrarlanmaz. İçerik kataloğu tek okumayla listelenir. Önizlemedeki üye sayısı, yayından sonra dizinin `pending_members` değeriyle eşittir.

<a id="backend-xreq-101"></a>

### Backend değerlendirmesi — XREQ-101

[WF11](workflows.md#wf11) merkez listesinde kişi ve belgeyi tekilleştirir. Gereken ve kabul edilen sürüm numaraları, belge biçimi, taslak seçimleri, katalog sayfası ve yayının üye ve seans sayıları mevcut çağrılarda okunur. [Dizin kabulü](../apps/backend/tests/document-directory-acceptance.mjs) aynı kişinin birden çok bağlamını ve geçmişi ayrı sınar.

## XREQ-102

**Frontend talebi, 23 Aralık 2026 · [Denetim](../apps/web/design-reference/index.html#denetim).** Kullanıcının ayrım kuralı: Denetim kaydı yapılmış her değişikliğin değişmez izidir. İşlemler yaşam döngüsü olan işleri gösterir: önizleme, onay, arka planda çalışma, kısmi tamamlanma, yeniden deneme ve hata. Denetimde ara durum geçişi tutulmaz; başlangıç satırı yeterlidir, sonuç yalnız başarısızlıkta eklenir.

**Gözlem (geliştirme ortamı, salt okunur, 23 Aralık 2026, en kalabalık merkez).** `kind: "tracked"` 48 satır verir. Tek adımlı tahsilat, rol atama ve paket güncelleme bu listede yoktur; bu kısım kurala uyar. Uymayanlar aşağıdadır.

**İhtiyaç.**

1. **İçe aktarma denetimde tek satır.** Bugün bir içe aktarma dört işlem türünde en az beş satır üretir: `import_upload_prepare_v1`, `file_upload_complete_v1`, `import_apply_v1` ve önizleme ile uygulama aşamaları için ayrı ayrı `import_rows_process_v1`. Listede yalnız `import_apply_v1` satırı kalsın. Satır iş bittiğinde aktarılan ve atlanan satır sayısını, iş başarısız veya kısmi biterse bu sonucu taşısın. `file_upload_complete_v1` yalnız içe aktarma dosyasında gizlensin, belge yüklemesinde görünmeye devam etsin.
2. **Dışa aktarma denetimde başlangıç satırı.** `report_export_start_v1` görünsün. `report_build_v1` başarılıysa listelenmesin; başarısızsa sonuç görünsün. Başlangıç satırı, dosyanın kişisel veri içerip içermediğini makinece okunur biçimde bildirsin; ekran "kişisel veri içerir" notunu buna göre yazar.
3. **Anlık düzeltmeler bitince İşlemler'den çıksın.** Onay bekleyen ve süresi dolan önizlemeleri İşlemler'de kalır. Uygulandıktan sonra işlem yalnız denetim kaydında görünür ve `summary.cards` sayılarına girmez: hak dondurma (`freeze_apply_v1`, `freeze_cancel_apply_v1`, `freeze_end_apply_v1`), hak düzeltme ve uzatma (`credit_adjust_v1`, `entitlement_extend_v1`), kayıt birleştirme (`person_merge_apply_v1`), etkinlik kaydı ve iptali (`event_register_v1`, `event_cancel_apply_v1`), rol kaldırma (`role_revoke_v1`), yoklama düzeltme (`attendance_correct_apply_v1`), ayar değişiklikleri (`policy_publish_v1`, `settings_reset_apply_v1`) ve tahsilat iptali (`collection_correct_apply_v1`, yalnız iptal; iade İşlemler'de kalır). Başarısız ve yeniden denenebilir olan iş türünden bağımsız olarak İşlemler'de kalır.
4. **Eksik kayıt türleri.** Takvim bağlantısı oluşturma, yenileme ve iptali (`calendar_link_create_v1`, `calendar_link_rotate_v1`, `calendar_link_revoke_v1`) ile üyenin kendi adını değiştirmesi (`account_profile_update_v1`) merkezin denetim kaydında gizlidir. Kural bu değişikliklerin görünmesini ister. Bağlantı adresi ve belirteci dönmez. Ad değişikliği yalnız o merkezle ilişkisi olan kişi için görünür.

**Değişmeyenler.** Saklanan denetim kayıtları silinmez ve değiştirilmez; yalnız listeleme değişir. Satır yetkisi, sıralama, imleç, `total_count` tutarlılığı ve `audit_event_id` bağı korunur; İşlemler satırı kendi denetim satırına bağlanmaya devam eder. Seans, ders programı, satış ve rezervasyon etkisi gibi önizlemeyle onaylanan işler ile paket sürümü yayını bittikten sonra da İşlemler'de kalır. Toplu bildirim ve otomasyon çalışması için backend işi yoktur; ekran çalışmayı başladığı anda tek satırla gösterir ve sonucu aynı satıra yazar.

**Kabul.** Bir içe aktarma denetimde tam bir satır, başarılı bir dışa aktarma tam bir satır üretir. Hak dondurma önizlemesi İşlemler'de görünür, uygulandıktan sonra yalnız denetim kaydında kalır ve kart sayıları listeyle eşleşir. Takvim bağlantısı iptali merkez yöneticisinin denetim kaydında, bağlantı adresi olmadan görünür.

<a id="xreq-102-backend"></a>

**Backend değerlendirmesi, 23 Aralık 2026.** Dört madde de kabul edildi; davranış [WF00](workflows.md#wf00) sahibindedir, açık kabul [backend planındadır](../apps/backend/docs/remaining-work.md). Frontend için yeni alanlar `audit_list_v1` satırındaki `job_result` ve `contains_personal_data`. Başarısız dışa aktarma ayrı satır üretmez, başlangıç satırı `job_result: failed` taşır. Yüklenip uygulanmayan içe aktarma dosyası denetimde satır üretmez, işi İşlemler'de kalır. Takvim bağlantısı ve ad değişikliği satırlarında konu kişidir, `operation_id` null'dır. Merkezi bilinmeyen silinmiş kayıtlar `scope: organization` ile yalnız sahip ve organizasyon yöneticisine döner.

**Frontend notu, 23 Aralık 2026.** Yeni alanlar ekrana bağlandı. Aynı kuralın bu talepte eksik kalan kısmı [XREQ-103](#xreq-103) altındadır.

## XREQ-103

**Frontend talebi, 23 Aralık 2026 · [Denetim](../apps/web/design-reference/index.html#denetim).** XREQ-102'deki ayrım kuralının o talepte sayılmayan işlemleri. Liste, sözleşmede uygulanan önizleme veya etki onayı (`preview`, `impact_approval`) taşıyan bütün yazmalar ile denetimde aynı iş için art arda satır üreten işlemler taranarak çıkarıldı. 4-6. maddeler iki sekmenin merkez yöneticisi gözünden incelenmesiyle eklendi.

**İhtiyaç.**

1. **İçe aktarma İşlemler'de tek satır.** `import_apply_v1` işlemi `kind: "tracked"` kümesinden çıksın, yalnız `import_rows_process_v1` işi kalsın. İstek uygulanan önizlemeyi taşıdığı için bugün ikisi birden girer.
2. **Kalan anlık işlemler bitince İşlemler'den çıksın.** `private.tracking_instant_operation` listesine şunlar ve önizlemeleri eklensin: `document_version_publish_v1` (`document_publication_preview_v1`), `center_manager_revoke_v1`, `negative_limit_set_v1`, `organization_close_apply_v1`, `organization_delete_apply_v1`, `account_delete_apply_v1`. Bekleyen ve süresi dolan önizlemeleri bugünkü gibi kalır.
3. **Belge yayını denetimde tek satır.** `document_upload_prepare_v1` ve `file_upload_complete_v1` listelenmesin, `document_version_publish_v1` kalsın. XREQ-102'deki "belge yüklemesinde görünmeye devam etsin" isteğinin yerine geçer: yayımlanmayan yükleme bir değişiklik değildir, içe aktarmayla aynı kurala girer.
4. **Giriş ve güvenlik olayları merkez yöneticisine görünsün.** Kullanıcı kararı, 23 Aralık 2026: yönetici, merkezindeki kişilerin giriş ve güvenlik olaylarını denetim kaydında görür. Bugün her hesap yalnız kendi olaylarını `account_sessions_list_v1` ve `account_security_history_get_v1` ile okur. `audit_list_v1` ve `audit_center_export_v1` şunları da listelesin:
   - **Giriş:** oturum açılışı, cihaz ve yaklaşık yerle. Bugün giriş yalnız açık oturumdan türetilir; oturum kapanınca iz kaybolur. Bu sürümden sonra her giriş kalıcı denetim kaydı bıraksın. Geçmiş girişler uydurulmaz, yalnız açık oturumlar aktarılabilir.
   - **Güvenlik olayı:** `private.account_security_events` içindeki dokuz tür; varsa oturumun cihazı ve yeriyle, etkilenen oturum sayısıyla.
   - **Satır:** yapan ve konu kişidir. Olay türü makinece okunur bir kodla döner ve tek modül değeriyle süzülebilir. Kişi adı ve `query_actions` araması çalışır.
   - **Kapsam:** merkez yöneticisi, merkezle ilişkisi veya merkezde rolü olan kişileri; sahip ve organizasyon yöneticisi organizasyona bağlı herkesi görür. Yalnız hesap organizasyona bağlandıktan sonraki olaylar döner. Personel, eğitmen ve üye başkasınınkini görmez.
   - **Kendi olayları:** kişinin kendi satırları da bu listede bir kez döner. Ekran bugün onları iki ayrı okumayla ekliyor; satır, aynı olayın iki kez görünmemesi için kaynak olayın kimliğini veya zamanını değiştirmeden taşısın.
   - **Dönmeyenler:** IP adresi, e-posta ve telefon değeri, parola, kod, belirteç, oturum kimliği ve kişinin oturuma verdiği etiket.
5. **Personelin kişi kayıtları merkezinde görünsün.** `private.audit_subject_scope` kişiyi merkeze yalnız `person_center_relationships` ile bağlıyor. Merkezde yalnız rolü olan kişi (geliştirme ortamında 3 personel ve 5 merkez yöneticisi ataması) `organization` kapsamına düşüyor ve o merkezin yöneticisi bu kişinin ad değişikliği gibi kayıtlarını göremiyor. `account_links` için var olan rol denetimi `people` için de uygulansın.
6. **Yönetici, başkasının başarısız işini yeniden başlatabilsin.** Bugün başarısız içe aktarmayı ve dışa aktarmayı yalnız başlatan kişi yeniden deneyebiliyor (`can_retry` için `own` şartı). Merkez yöneticisi, gereken içe veya dışa aktarma yetkisi varsa aynı kayıtlı dosya ve süzgeçle kendi adına yeni iş başlatabilsin; `can_retry` ve `import_source` buna göre dönsün. XREQ-098'deki "yeniden deneme istenmiyor" hükmünün yerine geçer. Başkasının önizlemesini onaylama yine istenmez.

**Bitince de İşlemler'de kalanlar.** `sale_apply_v1`, `sale_change_apply_v1`, `sale_renew_apply_v1`, `sale_terminate_apply_v1`, `sale_refund_apply_v1`, `program_apply_v1`, `session_change_apply_v1`, `session_cancel_apply_v1`, `reservation_impact_apply_v1`, `collection_correct_apply_v1` (iptal dışında), `product_publish_v1`, işler ve otomasyon çalışmaları.

**Değişmeyenler.** Saklanan kayıtlar silinmez; satır yetkisi, sıralama, imleç, `total_count` ve kart sayılarının listeyle eşitliği korunur.

**Kabul.** Uygulanan bir içe aktarma İşlemler'de tam bir satırdır ve kartlarda bir kez sayılır. Belge yayını denetimde tam bir satır üretir, uygulandıktan sonra İşlemler'de görünmez. Merkez yöneticisi, merkezindeki bir personelin girişini oturum kapandıktan sonra da görür; başka merkezin yöneticisi ve üye görmez. Yönetici, başkasının başarısız içe aktarmasını yeniden başlatınca yeni iş yöneticinin adıyla görünür.

**Frontend notu, 23 Aralık 2026.** Altı madde ekrana bağlandı. Giriş ve güvenlik satırları yalnız `audit_list_v1` kaynağından gelir, kişinin kendi olayları için ayrı okuma kaldırıldı. Başkasının başarısız işi `can_retry` ve `import_source` alanlarına göre yeniden başlatılır.

## XREQ-104

**Frontend talebi, 23 Aralık 2026.** Bu talep, XREQ-102 ve XREQ-103'teki "bitince de İşlemler'de kalanlar" hükümlerinin yerine geçer. Saklanan kayıtlar silinmez veya değiştirilmez.

**A. İşlemler kümesi**

1. Bir iş ancak başlatıldıktan sonra kendi başına sürüyorsa ve şunlardan en az birini sağlıyorsa girer: dakikalarca sürmesi, çok öğeli olup kısmen başarısız olabilmesi, dış sisteme bağlı olup yeniden denenebilmesi.
2. Girenler: otomasyon çalışması, üye ve aday içe aktarma, rapor ve denetim dışa aktarma, organizasyon verisi dışa aktarma, organizasyon silme, hesap silme, seans ve etkinlik bildirimi gönderimi.
3. Çıkanlar: bekleyen ve süresi dolanlar dahil bütün önizlemeler, onaydan sonra anında biten bütün işlemler (satış, ders programı, seans, iade, tahsilat düzeltme dahil), `product_publish_v1`, tek alıcılı bildirimler.
4. Liste, `total_count`, `summary.cards`, `needs_attention`, arama, tarih ve sayfalama aynı kümeyi sayar.
5. Yeni işler ayrı `kind` değerleriyle gelir. Raporlar sayfasının kullandığı `kind: job` okuması değişmez.

**B. Seans ve etkinlik bildirimi**

1. Seans iptali, seans değişikliği ve etkinlik iptali için seans veya etkinlik başına tek satır olur.
2. `event_cancel_apply_v1` bugün katılımcılara bildirim üretmiyor. Kaydı iptal olan her katılımcıya gönderilsin.
3. Satır şu sayıları ayrı verir: alıcı, uygulama içi bildirim, e-postası teslim edilen, bekleyen, ulaşmayan, e-postayı kapatmış olan. Ulaşmayan üyelerin adı ve güvenli hata nedeni de döner.
4. Yeniden gönderme komutu eklenir. Yalnız e-postası ulaşmayanlara gider, tekrar çağrılınca ikinci ileti üretmez. Merkez yöneticisi kullanır, `can_retry` buna göre döner.
5. Gönderimin sonucu ilgili denetim satırında da okunur.

**C. Hesap silme**

1. Üyenin bağlı olduğu her organizasyonda, ilgili merkezin yöneticisine bir İşlemler satırı döner. Başka organizasyonun adı veya varlığı dönmez.
2. Durumlar: vazgeçme süresinde (bitiş zamanıyla), sürüyor, yeniden denenecek (sonraki deneme zamanıyla), takıldı (güvenli neden ve platforma iletilecek talep numarasıyla), tamamlandı, vazgeçildi.
3. Yönetici bu işi durduramaz, onaylayamaz, geri alamaz.
4. Talep, vazgeçme ve sonuç denetim kaydına kalıcı yazılır. Bugün 2 tamamlanmış talep var, denetimde satırı yok.
5. Hesap silindikten sonra kişinin eski ad değişikliği kayıtları yöneticide görünmeye devam eder. `audit_account_records` bugün yalnız etkin bağı okuyor.

**D. Organizasyon**

1. Organizasyon silme satırı, sahibin erişimi sürdükçe talep, adımlar, hata ve yeniden deneme durumunu gösterir.
2. Organizasyon verisi dışa aktarma yeni iştir: üye, finans ve takvim kayıtları CSV olarak tek zip dosyasında hazırlanır. Bağlantı 7 gün geçerlidir. Yalnız sahip başlatır. Başlangıcı ve sonucu denetime yazılır.

**E. Denetim kaydı**

1. Gerekçe isteyen her işlemde gerekçe `reason` alanında döner. `event_cancel_apply_v1` bugün boş yazıyor (3 kaydın 3'ü). Sözleşmede `reason` taşıyan bütün önizleme ve komutlar tek tek test edilir.
2. `notification_preferences_set_v1` görünür olur; hangi kanal ve amacın açılıp kapandığını taşır.
3. Otomasyon çalışmaları `audit_list_v1` içinde satır olarak gelir; sıralama, süzgeç ve `total_count` onları kapsar.
4. Denetim satırı, İşlemler'de karşılığı varsa o satırın `kind` ve kimliğini taşır. İçe aktarma satırında `audit_event_id` dolar.

**F. Denetim dışa aktarma**

1. `audit_center_export_v1` arka plan işine döner; ilerleme, dosya, süre sonu ve yeniden deneme rapor dışa aktarmasıyla aynı biçimdedir.
2. Dosya ekrandaki dönem, modül, sonuç ve arama süzgeçlerini uygular; otomasyon satırlarını içerir.
3. Başlıklar, işlem adları, modül, sonuç ve bilinen değerler [WF00 denetim dosyası](workflows.md#xreq-104-dosya) dil ve ortak katalog sözleşmesine uyar. Bugün yalnız Türkçe uygulama kataloğu yayımlanır; diğer arayüz dilleri ayrı takvimde etkinleşir.

**Değişmeyenler.** Satır yetkisi, sıralama, imleç, IP, e-posta, telefon ve belirteçlerin dönmemesi.

**Teslim şartı.** Her madde için sözleşme alanı, örnek yanıt ve test birlikte gelir. Yoklama düzeltme, iade, dondurmayı erken bitirme ve reddedilen deneme için canlı örnek yok; bunlar testle gösterilir. Karşılanmayan madde varsa teslimden önce gerekçesiyle yazılır. Kısmi teslim yapılmaz.

<a id="xreq-104-backend"></a>

**Backend değerlendirmesi, 23 Aralık 2026.** Altı bölüm de kabul edildi; davranış [WF00](workflows.md#xreq-104) sahibindedir, açık kabul [backend planındadır](../apps/backend/docs/remaining-work.md). Örneklerde satırın yalnız konuyla ilgili alanları vardır, kimlikler kısaltılmıştır. Testler `apps/backend/tests` altındadır.

| Madde | Sözleşme alanı | Test |
| --- | --- | --- |
| A1–A5 | `kind: tracked`, `TrackingKind`, `summary.cards`, `summary.needs_attention` | `report-finance-tracking-acceptance.mjs` (W1-BE-34, XREQ-098, XREQ-102, XREQ-103) |
| B1–B5 | `NotificationDispatchSummary`, `notification_dispatch_retry_v1`, `can_retry` | `notification-dispatch-acceptance.mjs` |
| C1–C5 | `AccountDeletionSummary`, denetimde `deletion_state` | `account-erasure-completion-fixture.mjs` |
| D1 | `OrganizationDeletionSummary` | `organization-deletion-progress-fixture.mjs`, `p07-lifecycle-acceptance.mjs` içinden |
| D2 | `organization_export_start_v1` | `long-running-work-acceptance.mjs` |
| E1 | `AuditView.reason` | `long-running-work-acceptance.mjs` sözleşmedeki her `reason` alanını tek tek dener; `command-reasons.mjs` bütün kabul testlerinde gerçek komutun gerekçesini denetim satırında arar |
| E2–E4 | `diff.changes`, `automation_run`, `tracking_items`, `audit_event_id` | `long-running-work-acceptance.mjs`, `automation-page-acceptance.mjs`, `report-finance-tracking-acceptance.mjs` |
| F1–F3 | `JobRef`, `TrackingReportFile.report_kind: audit_log` | `long-running-work-acceptance.mjs`, `automation-page-acceptance.mjs` |

A ve B, `tracking_directory_get_v1` satırı ve özeti:

```json
{"kind":"notification_dispatch","id":"01a2…7c","operation":"session_cancel_apply_v1","state":"partial","can_retry":true,"audit_event_id":"01a2…5e","reason":"Salon arızası",
 "notification_dispatch":{"kind":"session_cancelled","state":"partial","recipient_count":4,"in_app_count":4,"email_delivered_count":1,"email_pending_count":0,"email_failed_count":2,"email_off_count":1,"email_unavailable_count":0,"retryable_count":2,
  "failed_recipients":[{"person_id":"01a2…11","display_name":"Ada Örnek","reason":"EMAIL_TEMPORARILY_REJECTED","retryable":true},{"person_id":"01a2…12","display_name":"Can Örnek","reason":"EMAIL_ADDRESS_REJECTED","retryable":true}]}}
```

```json
{"total_count":1,"summary":{"cards":{"attention":1,"running":0,"retry":0,"completed":0},"needs_attention":{"total":1,"notification_dispatches":1,"deletions":0,"exports":0,"failed_imports":0}}}
```

B4, `notification_dispatch_retry_v1` yanıtı ve ikinci çağrısı: `{"operation_id":"01a2…90","dispatch_id":"01a2…7c","queued_count":2}`, sonra `queued_count: 0`.

C, takılan hesap silme satırı ve denetim satırının değişikliği:

```json
{"kind":"account_deletion","state":"stuck","can_retry":false,"can_apply":false,"account_deletion":{"state":"stuck","person_id":"01a2…21","requested_at":"2026-12-01T09:00:00Z","cancellable_until":"2026-12-15T09:00:00Z","next_attempt_at":null,"reason":"RETENTION_HOLD","completed_at":null,"support_reference":"4F1A09C2D7E3"}}
```

```json
{"action":"privacy_execute_v1","diff":{"changes":[{"field":"deletion_state","old_value":"requested","new_value":"completed"}]}}
```

D, organizasyon silme ve veri dışa aktarma satırları:

```json
{"kind":"organization_deletion","state":"retry_wait","progress_count":1,"total_count":4,"organization_deletion":{"state":"retry_wait","requested_at":"2026-12-20T09:00:00Z","next_attempt_at":"2026-12-21T09:00:00Z","reason":null,"completed_at":null,"support_reference":"8B0C55D1E2F4","steps":[{"step":"database","state":"completed"},{"step":"storage","state":"pending"},{"step":"exports","state":"pending"},{"step":"backups","state":"pending"}]}}
```

```json
{"kind":"organization_export","state":"succeeded","report_file":{"report_kind":"organization_data","interval":null,"filename":"organization-01a2…33.zip","ready_at":"2026-12-23T12:00:00Z","expires_at":"2026-12-30T12:00:00Z"}}
```

E, `audit_list_v1` satırları (gerekçe, bildirim tercihi, otomasyon çalışması, içe aktarma):

```json
[{"action":"event_cancel_apply_v1","reason":"Eğitmen hastalandı","tracking_items":[{"kind":"notification_dispatch","id":"01a2…7d"}]},
 {"action":"notification_preferences_set_v1","module":"M10","diff":{"changes":[{"field":"channel","old_value":null,"new_value":"email"},{"field":"purpose","old_value":null,"new_value":"transactional"},{"field":"enabled","old_value":true,"new_value":false}]}},
 {"action":"automation_run_v1","module":"M17","id":"01a2…41","tracking_items":[{"kind":"automation_run","id":"01a2…41"}]},
 {"action":"import_apply_v1","job_result":"partial","tracking_items":[{"kind":"job","id":"01a2…51"}]}]
```

F, `audit_center_export_v1` yanıtı `{"job_id":"01a2…61","state":"queued"}` biçimindedir; dosyanın ilk satırları:

```csv
"Kayıt no","Zaman","Modül","İşlem","İşlemi yapan","Konu türü","Konu no","Konu","Sonuç","İşlem durumu","Kişi","Gerekçe","Kayıt kodu","Değişiklikler","Hata"
"01a2…71","2026-12-23 14:05:00","Bildirimler","Bildirim tercihi değişikliği","Ada Örnek","Üye","01a2…11","Ada Örnek","Başarılı","","Ada Örnek","","AU-0F3C21AB","Kanal: E-posta; Amaç: Ders ve etkinlik bildirimi; Açık: Evet → Hayır",""
```

**Karşılanamayan geçmiş kayıtlar.** Tamamlanmış 2 hesap silme talebinin organizasyon bağı kalmadığından hangi organizasyona ait olduğu bilinemez ve satır üretilemez; yeni talepler kayda girer. Daha önce silinmiş hesapların ad değişiklikleri de saklanmamıştır. Bu sürümden önceki bildirim tercihi kayıtlarından isteği saklanmamış olanlar açılıp kapandığını söylemez. Uydurma değer dönmez.

**Frontend'in yapacakları.** `audit_center_export_v1` artık `csv` alanı yerine iş döndürür ve `operation_key` ister; ekran iş okuması ve `report_file_get_v1` indirmesine geçene dek dışa aktarma düğmesi çalışmaz. Yeni `kind` değerleri, `automation_run_v1` işlemi, `deletion_state` alanı ve uygulama içi `event_cancelled_by_center` bildirimi için Türkçe metin gerekir.

<a id="xreq-105"></a>

## XREQ-105

**Backend talebi, 24 Aralık 2026.** Kullanıcı, Davetler ve Hesap Bağlantıları sayfasının Hesap bağlantıları sekmesinde bağlantı tarihini ve son kullanımı istedi. "Son giriş" yerine "Son kullanım" gösterilmesine ve yalnız bu organizasyondaki kullanımın sayılmasına karar verdi. Alanların anlamı [WF04](workflows.md#xreq-105) sahibindedir.

**Frontend'in yapacakları.**

1. "Bağlandı" sütunu `access_detail.linked_at` değerini merkezin saat dilimiyle gösterir.
2. "Son giriş" sütununun adı "Son kullanım" olur ve `access_detail.last_used_on` gününü gösterir. Değer takvim günüdür; saat dilimi dönüşümü uygulanmaz.
3. `last_used_on` `null` ise "Paylaşılmıyor" yerine henüz kayıtlı kullanım olmadığını anlatan bir metin gösterilir. Kayıt bu sürümle başladığı için ilk günlerde bu durum normaldir.
4. Alanlar yanıtta yoksa ekran hata vermez.

**Kabul.** Bağlı üyede iki tarih görünür, bağlı olmayan üyede görünmez. Üye bu organizasyonu kullandığı gün son kullanım o güne ilerler; başka organizasyondaki kullanım tarihi değiştirmez.

<a id="xreq-106"></a>

## XREQ-106

**Backend talebi, 24 Aralık 2026.** Kullanıcı, yönetici ve personelin aynı paneli ve aynı izin listesini kullanmasına karar verdi ([ortak izin modeli](contracts/02-FtkSaaS-teknik-sozlesme.md#ortak-izin-modeli)). Panel bugün personel rolünü `roles_list_v1` ile arıyor. Bu dizin personele kapalıdır ve `FORBIDDEN` döner; panel bunu rol yok sayıp yalnız Hesap menüsünü açar. Tarayıcı testleri sahte yanıtta personele kendi rolünü döndürdüğü için bunu göstermiyor. Alanların anlamı [WF02](workflows.md#xreq-106) sahibindedir.

**Frontend'in yapacakları.**

1. Çalışma alanı okuması `include_self_center_permissions: true` gönderir ve seçili merkezin satırını kullanır.
2. Yönetim menüsü `center_manager` veya `staff` satırıyla açılır. Bölümler ve düğmeler `permissions` listesine bakar; sahip ve organizasyon yöneticisi görünümü `self_management_scope` ile sürer.
3. Kişinin kendi rolü için `roles_list_v1` çağrısı kaldırılır.
4. Test verisi gerçek davranışa uyar: personelin `roles_list_v1` isteği `FORBIDDEN` döner.

**Kabul.** Yalnız personel rolü olan kişi izinli bölümleri görür, izinsiz bölümleri görmez. Yönetici bir izni kapattığında yeniden okumadan sonra ilgili bölüm kapanır. Yönetici, sahip, eğitmen ve öğrenci görünümleri değişmez.

### Frontend değerlendirmesi — XREQ-106, 25 Aralık 2026

- **Tüketim.** Çalışma alanı `include_self_center_permissions: true` gönderir ve seçili merkezin satırını kullanır. Menü bölümleri ve düğmeler bu satırdaki rol ve izinlere bakar. Kişinin kendi rolü için `roles_list_v1` çağrısı kalktı.
- **Yetki kaybı.** İzin reddinde çalışma alanı yeniden okunur; kapanan bölüm menüden ve ekrandan kalkar. Sahip ve organizasyon yöneticisi `self_management_scope` ile sürer.
- **Test verisi.** Personelin `roles_list_v1` isteği sahte yanıtta da `FORBIDDEN` döner.
- **Kabul.** Sentetik veriyle doğrulandı. Gerçek ortam kabulü açık.

<a id="xreq-107"></a>

## XREQ-107

**Backend talebi, 24 Aralık 2026.** Kullanıcı ilk personel atamasının varsayılan izinlerle yapılmasına, okumanın dört alanda yazmadan ayrılmasına, CRM kapsamına ve tahsilat yapan personelin borcu görmesine karar verdi ([ortak izin modeli](contracts/02-FtkSaaS-teknik-sozlesme.md#ortak-izin-modeli)). İzin kodları, bağlı değişiklikler ve hata sonuçları [WF02](workflows.md#wf02), aday kapsamı [WF16](workflows.md#wf16), borç okuması [WF08](workflows.md#wf08) sahibindedir.

**Frontend'in yapacakları.**

1. Ekip izin listesi `person.read`, `schedule.read`, `crm.read` ve `product.read` satırlarını gösterir. Bir izin değişince kişinin bütün izinleri yeniden okunur, çünkü bağlı izinler de değişebilir.
2. CRM merkezdeki bütün adayları listeler. Kendi ve sahipsiz adaylarda düzenleme, sahipsiz adayda üstlenme sunulur; başkasına atanmış aday yalnız okunur.
3. Tahsilat izni olan personel üyenin borcunu ve ödemelerini tahsilattan önce ve sonra görür. Merkez geneli finans ekranı kapalı kalır.
4. Düzeltme, iade ve hakediş düğmeleri personele gösterilmez.

**Kabul.** Yeni atanan personel varsayılan bölümleri açar. Yönetici program okumasını kapatınca rezervasyon ve yoklama izinleri ekranda da kapanır. İki personel aynı sahipsiz adayı üstlenmeye çalışınca ikincisi güncel sorumluyu görür. Tahsilat izni kapatılınca borç bilgisi yeniden okumadan sonra kapanır.

### Frontend değerlendirmesi — XREQ-107, 25 Aralık 2026

- **Ekip izinleri.** Dört okuma izni kendi satırında gösterilir. Taslakta yazma açılınca gereken okuma açık, okuma kapanınca bağlı yazmalar kapalı görünür. Kayıttan sonra bütün izinler yeniden okunur ve sonuç sunucudan gelir.
- **Adaylar.** Personel sahipsiz adayı üstlenir, kendi adayını düzenler, başkasının adayını yalnız okur. Aynı adayı üstlenen ikinci personel güncel sorumluyu görür.
- **Tahsilat.** Tahsilat izni olan personel üye profilinde borcu ve ödemeleri görür. Düzeltme, iade ve hakediş düğmeleri personele gösterilmez.
- **Kabul.** Sentetik veriyle doğrulandı. Gerçek ortam kabulü açık.

<a id="xreq-108"></a>

## XREQ-108

**Backend talebi, 24 Aralık 2026.** Kullanıcı kararıyla personel izinleri karar ve operasyon olarak ayrıldı ([ortak izin modeli](contracts/02-FtkSaaS-teknik-sozlesme.md#ortak-izin-modeli)). Program ve etkinlik yönetimi personele verilebilir iki ayrı izin oldu; indirim ve kontenjan aşımı personele verilemez. İşlem listesi, yöneticide kalan kararlar ve hata sonuçları [WF02](workflows.md#xreq-108) sahibindedir.

**Frontend'in yapacakları.**

1. Ekip izin listesi `schedule.manage` ve `event.manage` satırlarını gösterir. İkisi de kapalı gelir ve yalnız Personel rolünde açılabilir. `sale.discount` yalnız yönetici satırında görünür, `reservation.capacity_override` hiçbir satırda ayar olarak görünmez.
2. Program ekranında tek seans açma, taşıma, telafi ve seansa eğitmen atama `schedule.manage` iznine; sınıf, haftalık program, kontenjan ve seans iptali `center.manage` iznine bakar. Personelin taşıma formu yalnız `scope:single` gönderir ve kontenjan alanını göstermez.
3. Etkinlik ekranında taslak, başlangıç kaydı ve tamamlama `event.manage` iznine; yayımlama ve iptal `event.close` iznine bakar. Personelin formunda koşullar ve görevli ücreti alanları bulunmaz; istekte `terms`, `fee_minor` ve `currency` gönderilmez. Yönetici formu üçünü de göndermeyi sürdürür.
4. `terms_pending:true` olan taslakta ücret ve koşul gösterilmez, "Koşulları yönetici belirleyecek" anlamı verilir. Yönetici formu bu taslakta koşul ve görevli ücreti alanlarını boş açar; yer tutucu sıfırları geri göndermez. Yönetici koşulları kaydetmeden yayımlama düğmesi kapalıdır.
5. Personelin satış ve yenileme formunda bitiş tarihi düzenlenmez; `start_date` + `suggested_validity_days` hesaplanıp gösterilir. Süresi olmayan pakette satış kapalıdır ve süreyi yöneticinin tanımlayacağı anlatılır. İndirim alanı personelde bulunmaz.
6. Yöneticilik kaldırma önizlemesindeki `crm.read` ve `product.read` izinleri okunur adlarıyla gösterilir.

**İlk iş, tip uyumu.** `event_save_v1` isteğinde `terms` artık isteğe bağlıdır. `apps/web/src/features/events/event-command.ts` içindeki `readEventResult` bu alanı zorunlu saydığı için web tip denetimi yeni sözleşmeyle hata verir. İstekte `terms` yoksa sonucu eşleşmemiş sayan bir kontrol yeterlidir; ekran davranışı değişmez.

**Kabul.** Yönetici program yönetimini açınca personel tek seans açar ve taşır, sınıf ve program kuramaz. Etkinlik yönetimi açılınca taslak hazırlar; ücreti ve koşulları yönetici girip yayımlar. Personel paketi yalnız tanımlı süresiyle ve liste fiyatıyla satar. İzin kapatılınca düğmeler yeniden okumadan sonra kapanır.

### Frontend değerlendirmesi — XREQ-108, 25 Aralık 2026

- **Program.** Tek seans açma, taşıma, telafi ve seansa eğitmen atama `schedule.manage` iznine; sınıf, haftalık program, kontenjan ve iptal `center.manage` iznine bakar. Personelin taşıma isteği `scope:single` taşır ve kontenjan göndermez.
- **Etkinlik.** Taslak, başlangıç kaydı ve tamamlama `event.manage` iznine; yayımlama ve iptal `event.close` iznine bakar. Personel isteğinde `terms`, `fee_minor` ve `currency` yoktur. `terms_pending` taslakta sıfır değerler gösterilmez ve yönetici koşulları kaydetmeden yayımlayamaz.
- **Satış.** Personelde bitiş tarihi paketin tanımlı süresinden hesaplanır, süresi olmayan pakette satış kapalıdır. İndirim ayarı yalnız yönetici satırındadır; kontenjan aşımı ayar olarak görünmez.
- **Tip uyumu.** `event_save_v1` isteğinde `terms` yoksa sonuç eşleşmesi koşulları aramaz.
- **Kabul.** Sentetik veriyle doğrulandı. Gerçek ortam kabulü açık.

<a id="xreq-109"></a>
## XREQ-109

**Backend talebi, 25 Aralık 2026.** Kullanıcı kararıyla sahip kısıtlamaları kaldırıldı: Owner, kendi organizasyonunun her merkezinde merkez yöneticisi yetkisini ayrı atama olmadan taşır ([Owner ve hesap erişimi](contracts/02-FtkSaaS-teknik-sozlesme.md#owner-ve-hesap-erişimi)). İstek ve yanıt şekilleri değişmez. Okuma alanlarının anlamı [WF02](workflows.md#wf02) sahibindedir.

**Frontend'in yapacakları.**

1. Merkez ekranları ve düğmeler `self_management_scope.managed_center_ids` ve `self_center_permissions` alanlarına bakar. Bu alanlar Owner için bütün erişilebilir merkezleri içerir; `roles_list_v1` içinde Owner'a ait atama satırı aranmaz.
2. Kurulumdaki "kendini merkez yöneticisi ata" adımı Owner için zorunlu olmaktan çıkar. Sahipliğin merkez yöneticiliği vermediğini anlatan metinler kaldırılır.
3. Merkezler arası hesaplaşma ekranı ayrı hesaplaşma iznine, indirim alanı `sale.discount` iznine bakmayı sürdürür.

**Kabul.** Merkez yöneticisi ataması olmayan Owner üye ekler, ders açar, satış yapar ve ayarları değiştirir. Atanmamış organizasyon yöneticisi aynı merkez işlemlerinde `FORBIDDEN` alır.

### Frontend değerlendirmesi — XREQ-109, 25 Aralık 2026

- **Tüketim.** Merkez ekranları ve düğmeler zaten `self_management_scope.managed_center_ids` ve `self_center_permissions` alanlarına bakar; `roles_list_v1` içinde sahibin ataması aranmaz.
- **Kurulum ve metin.** "Merkez yöneticisi rolünü üstlen" düğmesi yalnız sahip seçili merkezin yöneticisi değilse çıkar; yeni okumayla sahipte görünmez. Sahipliğin merkez yetkisi vermediğini anlatan iki metin değişti.
- **Ayrı izinler.** Hesaplaşma ve indirim denetimleri değişmedi.
- **Kabul.** Gerçek ortam kabulü açık.

<a id="xreq-110"></a>
## XREQ-110

**Backend talebi, 25 Aralık 2026.** Kullanıcı kararıyla her plan ayrı ayrı satışa açılıp kapatılır ([plan satış durumu](contracts/01-FtkSaaS-urun-kapsam-sozlesmesi.md#plan-satış-durumu)). API sırası ve hata kodları [WF17](workflows.md#wf17) sahibindedir.

**Frontend'in yapacakları.**

1. Platform ayarlarına üç planın satış durumu eklenir. Değişiklik gerekçe ister ve okunan `version` ile gönderilir.
2. Kuruluş ve abonelik ekranları plan listesini `initial_plans`, `upgrade_options` ve `downgrade_options` sonuçlarından alır; kapalı plan bu listelerde gelmez. Sabit plan listesi kullanılmaz.
3. Kapalı planı kullanan müşteriye satışın kapandığı uyarısı gösterilmez; aboneliği değişmeden sürer.
4. Yeni `platform_plan_sale_set_v1` işlemi denetim işlem listesine ve Türkçe etiketlere eklenir. Eklenene kadar `audit-labels.test.ts` içindeki işlem listesi ve etiket kapsamı testleri başarısız olur.

**Kabul.** Business kapatıldığında yeni kuruluşta ve Pro müşterinin yükseltme seçeneklerinde görünmez. Business müşterisi çalışmaya devam eder. Yeniden açıldığında iki listeye de döner.

### Frontend değerlendirmesi — XREQ-110, 25 Aralık 2026

- **Platform.** `operator_manage` yetkisi olan kişi Plan satışı bölümünde üç planın durumunu görür. Değişiklik gerekçe ister, yazmadan önce sürümü yeniden okur ve sonucu `view:plan_sales` ile doğrular.
- **Seçenekler.** Kuruluş, yükseltme ve düşürme listeleri yalnız sunucunun döndürdüğü planları gösterir. Kapalı planı kullanan müşteriye uyarı çıkmaz.
- **Denetim.** İşlem listesi ve Türkçe etiket eklendi.
- **Kabul.** Sentetik veriyle doğrulandı. Gerçek ortam kabulü açık.

<a id="xreq-111"></a>

## XREQ-111

**Frontend talebi · Stüdyo.** [Hedef çizim](../apps/web/design-reference/index.html#studyo) ile yayımlanmış işlemlerin ayrıldığı aşağıdaki noktalar için desteklenen okuma, yetki ve varsa yazma sırasını netleştirelim. Bu talep ürün kararı veya uygulama onayı içermez.

- **Eğitmen daveti.** [XREQ-112](#xreq-112) kapsamında ayrı takip edilir.
- **Ders ve salon.** Ders türüne kalıcı süre, kontenjan ve varsayılan salon, salona kullanım türü tanımlanabilir mi? Destekleniyorsa bu değerler yeni programda ön doldurma için kullanılabilir mi? Merkezin ders ve eğitmen bağları, tek tek kişi sorgulamadan topluca okunabilir mi?
- **Uygunluk ve kapanış.** Kaynak ve dönem değişikliğinden önce etkilenen seansları ve rezervasyon sayılarını doğrulayacak bir önizleme var mı? Tüm merkezi kapatma, seans iptali, hak iadesi ve bildirim seçeneklerinden hangileri destekleniyor? [Mevcut kapanış okumasında](workflows.md#wf03) gizli gerekçe korunur.
- **Anlaşmalar.** Yönetici için haftalık tahmin ve eğitmenin belge kabul durumu hangi kaynaktan okunabilir? Sürüm, ders formatı ve katılım değiştiğinde geçerli tutarın dayanağı belirlenmeli. Tahmin kesinleşmiş hakedişe eklenmez.

<a id="backend-xreq-111"></a>

### Backend değerlendirmesi — XREQ-111

[WF02](workflows.md#wf02) Tatil ve İzinler için etki okumasını ve yönetici kararlarını, [WF03](workflows.md#wf03) salon ve kontenjan önerilerini, [WF04](workflows.md#wf04) isteğe bağlı kişi ve üye alanlarını, [WF14](workflows.md#wf14) haftalık tahmin ile belge durumunu tanımlar. [Seans kabulü](../apps/backend/tests/program-session-lifecycle.test.mjs) salon değişikliğini, haftalık uygunluğu, izin onayını, hak iadesini ve tahmini sınar.

<a id="xreq-112"></a>

## XREQ-112

**Frontend talebi · Eğitmen davetinde ders atama.** Yetkili yönetici, **Eğitmen ekle** ekranında dersleri seçip daveti gönderir. Seçimler davete bağlı olarak sunucuda saklanır. Eğitmen daveti doğrulanmış hesabıyla kabul ettiğinde eğitmen rolü ve seçilen ders atamaları etkinleşir. Yönetici yeniden seçim, onay veya kayıt yapmaz.

**Mevcut durum.** [WF04](workflows.md#wf04) bekleyen ekip rollerini davet kabulünde etkinleştirir. Davet isteği ders listesi taşımaz. Ders atamaları [WF03](workflows.md#wf03) kapsamındaki ayrı işlemlerle yapılır.

**Kabul ölçütleri**

- Davet başka cihazda veya yeni oturumda açıldığında ilk seçimler sunucuda korunur. Kabulden önce ders atamaları etkin değildir.
- Geçerli davet kabul edildiğinde aynı merkezin seçilen dersleri eğitmene atanır. Yeniden deneme ikinci bir atama oluşturmaz.
- İptal edilmiş, süresi geçmiş veya yenisiyle değiştirilmiş davet eski seçimleri uygulamaz.
- Davet gönderme, rol ve ders atama yetkileri ile plan ve merkez sınırları korunur. Dersler kabulden önce değişirse uygulanamayan seçimin ve davetin durumu backend değerlendirmesinde netleştirilir.

<a id="backend-xreq-112"></a>

### Backend değerlendirmesi — XREQ-112

[WF04](workflows.md#wf04) kapsamında eğitmen rolü ve sınıf seçimleri davete bağlıdır. Geçerli sınıflar doğrulanmış kabulde etkinleşir. Atlanan seçimler yöneticiye döner. Her seans görevi ayrıca teklif ve onay gerektirir. [Davet kabulü](../apps/backend/tests/team-invitation-and-manager-revocation-acceptance.mjs) seçimlerin kabul öncesi etkisizliğini ve kabul sırasında değişen sınıfı sınar.

<a id="xreq-113"></a>

## XREQ-113

**Frontend talebi · Hesap saat dilimi ve yinelenen program.** Zaman damgaları ve saatli girişler, arayüz dili tercihinden bağımsız olarak Hesabım sayfasındaki saat dilimini kullanır. Saat girdisinde istek, işlemin mevcut sözleşmesi izin verdiğinde IANA değerini de taşır.

**Mevcut durum.** Tekil seans, takip ve yoklama gibi işlemler zaman damgası alır. Etkinlik kaydı ayrıca `timezone` taşır. [WF03](workflows.md#wf03) haftalık program isteği `ProgramSpec.local_start` ve takvim günlerini merkezin saat diliminde değerlendirir. [WF02](workflows.md#wf02) tüm gün tatil ve uygunluk kuralları merkez takvimine bağlıdır.

**Beklenen değerlendirme.** Haftalık programın kullanıcının seçtiği IANA diliminde tanımlanabilmesi için önizleme, kaydetme, yeniden okuma ve seri değişikliklerinde aynı saat diliminin kaynakla nasıl bağlanacağını belirle. Saat dilimleri farklı tarihlerde yaz/kış saatine geçiyorsa her oluşumun doğru UTC zamanını doğrula. Merkezdeki tüm gün ve uygunluk kurallarının mevcut takvim sınırları için ayrı karar gerekir. IANA adı almayan saatli komutlarda bu değerin ayrıca taşınması gerekiyorsa hangi komutların sözleşmesinin genişleyeceğini belirle.

<a id="backend-xreq-113"></a>

### Backend değerlendirmesi — XREQ-113

Talep kabul edildi. Haftalık program isteğe bağlı IANA saat dilimi taşır; kural [WF03](workflows.md#xreq-113) sahibindedir. Saat dilimi gönderilmezse bugünkü davranış değişmez. Tatil, uygunluk ve çalışma takvimi merkez saat diliminde kalır. Başka bir komutun sözleşmesi genişlemez: tekil seans, takip ve yoklama kesin an alır, etkinlik kendi `timezone` alanını taşır. [Program kabulü](../apps/backend/tests/program-session-lifecycle.test.mjs) New York programında yaz/kış saati geçişini, çift ve boş saati, yeniden okumayı ve seri değişikliğini sınar.

<a id="xreq-114"></a>

## XREQ-114

**Backend talebi, 28 Aralık 2026 · Açılış okumalarını tek istekte toplama.** Kullanıcı, ekranların açılışta gönderdiği okumaların `page_reads_get_v1` ile birleştirilmesini istedi. İstek ve yanıt kuralları [WF00](workflows.md#wf00) sahibindedir. Yeni backend işlemi gerekmez.

**Neden.** Geliştirme ortamında aynı anda gelen okumalar birbirini bekletiyor. 28 Aralık 2026'da kullanıcının gezintisinde bir saniye içinde başlayan sekiz hafif okuma 4,3–6,5 saniye sürdü. Birleşen okumalar tek veritabanı bağlantısı kullanır.

**Mevcut durum.** Frontend'deki toplayıcı (`readTogether`, `apps/web/src/lib/page-reads.ts`) aynı anda istenen okumaları zaten tek isteğe koyuyor. Bugün yalnız Finans özeti ile Denetim satır adları onu kullanıyor. Diğer ekranlar her okumayı ayrı gönderiyor.

### Ortak açılış

Her korumalı ekran, kendi verisinden önce şu beş okumayı dört adımda gönderiyor: `account_get_v1` → `organizations_list_v1` → `centers_list_v1` → `settings_catalog_get_v1` ve `settings_get_v1` (kullanıcı kapsamı). Yönetim ekranları bunlara `subscription_get_v1` ekliyor.

- Adreste organizasyon varsa altısı tek istekte gider. Organizasyon belli değilse merkez listesi ve abonelik ikinci istekte gider.
- Hesap doğrulaması gevşemez. Aynı yanıttaki hesap beklenen hesap değilse veya hesap okuması reddedilirse diğer sonuçlar kullanılmaz ve gösterilmez.
- Organizasyon veya merkez listesinin sonraki sayfaları gerektiğinde ayrı istenir.

### Ekran listesi

Köşeli parantez tek istekte birleşecek okumaları, `→` önceki sonucu bekleyen sonraki isteği gösterir. `MS`, `management_state_get_v1` okumasının seçicisidir. Adlardaki `_v1` eki yazılmadı. Sayılar ortak açılışı içerir. “Bugün” sütunu 28 Aralık 2026'da `433caf61` kaynağında test verisiyle ekranı doğrudan adresinden açarak kaydedildi; gerçek veride kişi ve seans sayısıyla büyür. “Hedef” sütunu bu listeden hesaplandı, ölçülmedi.

| Ekran | Ortak açılıştan sonra birleşecekler | Ayrı kalacaklar | Bugün → hedef |
|---|---|---|---|
| Genel Bakış | `[calendar_get]` → `[session_get]` → `[session_get, reservation_list]` → `[person_get…]` | `management_work_list` | 13 → 6 |
| Ders Programı | `[MS room_save, MS class_save, MS role_assign, disciplines_list]` → `[person_get…]` → `[calendar_get]` | — | 12 → 4 |
| Stüdyo | `[MS class_save, MS role_assign, MS room_save, disciplines_list]` → `[person_get…]` → `[centers_list (kurulum durumu), settings_catalog_get, settings_get, products_list, MS availability_save, MS program_preview, MS availability_exception_save]` → `[calendar_get]` | `instructor_agreements_list` | 20 → 6 |
| Üyeler | `[people_list, MS person_merge_preview]` | — | 8 → 2 |
| Üye Profili | `[person_get]` → `[person_get, products_list, disciplines_list]` | `entitlements_get` | 11 → 4 |
| Seans Detayı | `[session_get]` → `[calendar_get, disciplines_list, person_get…, reservation_list, attendance_get]` → `[MS room_save]` | `MS waitlist_join` | 14 → 5 |
| Adaylar | `[MS lead_save, MS crm_activity_save]` | `leads_list`, `management_work_list` | 10 → 4 |
| Özel Ders Talepleri | `[MS lesson_request_create]` → `[person_get…]` | — | 8 → 3 |
| Paketler | `[products_management_list]` | — | 7 → 2 |
| Otomasyon | `[MS automation_save (iki seçim), MS segment_save]` | — | 9 → 2 |
| Erişim | `[MS account_access_revoke, MS account_link_remove]` | — | 8 → 2 |
| Ayarlar | `[settings_catalog_get (merkez ve organizasyon), settings_get, policies_get, MS room_save, disciplines_list]` → `[disciplines_list (organizasyon)]` | `settings_history_get` | 14 → 4 |
| Ayarlar · Ekip | Ayarlar ilk isteğine `MS account_access_revoke` eklenir → `[roles_list (iki rol), disciplines_list (organizasyon)]` → `[person_get…]` | `settings_history_get` | 24 → 5 |
| Denetim | `products_management_list` mevcut toplu isteğe katılır | denetim, işlem, belge, finans ve eğitmen finansı dizinleri | 14 → 8 |
| Etkinlikler, Etkinlik Detayı | `[MS room_save]` | `event_list` veya `event_get` | 8 → 3 |
| Gelen Kutusu | `[notifications_list]` | — | 7 → 2 |
| Hesabım | `[MS account_profile_update]` | `calendar_links_get` | 8 → 3 |
| Finans | Yalnız ortak açılış | `finance_directory_get` | 7 → 2 |
| Hakediş | Yalnız ortak açılış | `instructor_finance_directory_get`, `instructor_agreements_list` | 8 → 3 |
| Belgeler | Yalnız ortak açılış | `document_directory_get`, `content_catalog_get` (dört tür) | 11 → 6 |
| Raporlar | Yalnız ortak açılış | `report_get` (dört rapor) | 10 → 5 |
| Merkezler | Yalnız ortak açılış | `report_get` | 6 → 2 |
| Eğitmen · Bugün | `[calendar_get]` → `[calendar_get]` → `[session_get…]` → `[attendance_get…]` | `earnings_list` | 12 → 6 |
| Eğitmen · Program | `[calendar_get]` → `[session_get…]` | — | 8 → 3 |
| Eğitmen · Seans | `[session_get]` → `[calendar_get, attendance_get]` → `[person_get…]` | — | 10 → 4 |
| Eğitmen · Kazanç | Yalnız ortak açılış | `instructor_account_get` (üç okuma) | 8 → 4 |
| Üye · Dersler | `[person_get, notifications_list, calendar_get]` | — | 8 → 2 |
| Üye · Rezervasyonlar | `[reservation_list (yaklaşan ve geçmiş), notifications_list]` → `[session_get…]` → `[calendar_get, attendance_get]` → `[calendar_get]` | `MS waitlist_join` (iki okuma) | 15 → 7 |
| Üye · Haklar | `[person_get, notifications_list]` | `entitlements_get` (iki okuma), `member_finance_currencies_get` | 10 → 5 |
| Üye · Özel Ders | `[MS lesson_request_create, notifications_list]` | — | 7 → 2 |
| Üye · Hesap | `[MS account_profile_update, settings_catalog_get, settings_get, notifications_list]` | `member_document_contexts_get`, `calendar_links_get` | 11 → 4 |
| Platform | Ortak açılışın hesap ve kullanıcı ayarları | `platform_directory_get` | 4 → 2 |

Sıra: önce bütün ekranları etkileyen ortak açılış, sonra Stüdyo, Ayarlar, Ders Programı, Genel Bakış ve Seans Detayı.

**Yinelenen okuma.** Ayarlar açılışı merkez disiplinlerini aynı istekle iki kez okuyor. Sorgu anahtarındaki `canOrganization` değeri ayar belgesi gelince değişiyor ve okuma baştan başlıyor (`apps/web/src/features/settings/settings-content.tsx`). Ekip bölümünde `roles_list` ve `MS account_access_revoke` da iki kez okunuyor; nedeni incelenmedi. Hedef sayılar bu tekrarların kalktığını varsayar.

**Sınırlar**

- Toplu istek okumaları sırayla çalıştırır ve sonuçları birlikte döndürür. Ekranın ilk görünümü için gereken okuma listede önce gelir.
- Dört saniyelik süre dolduğunda henüz başlamamış okumalar `TEMPORARY_FAILURE` alır. Normal açılışta bu sonuç görülürse istek ikiye bölünür.
- “Ayrı kalacaklar” sütunundaki okumalar bu uca girmez. `waitlist_join_v1` seçicisi eklenirse bütün istek `VALIDATION_FAILED` alır.
- Yazma işlemleri ve yazmadan sonraki zorunlu yeniden okuma bu talebin dışındadır.

**Kabul ölçütleri**

- Listedeki her ekranda aynı anda başlayan izinli okumalar tek `page_reads_get_v1` isteğinde gider ve istek sayısı hedefi aşmaz. Aşan ekranın gerekçesi yazılır.
- Her ekranın gösterdiği veri, sayfalama ve yetkiye göre gizlenen bölümler değişmez.
- Bir okumanın reddi veya hatası yalnız kendi bölümünde görünür. Diğer bölümler açılır.
- Hesap veya organizasyon değişince önceki kapsamın toplu yanıtı kullanılmaz.
- Aynı işlem aynı parametrelerle bir açılışta iki kez istenmez.
- Geliştirme ortamında aynı gezinti önce ve sonra ölçülür. İstek sayısı ile ekranın son verisinin geliş süresi yan yana yazılır. Süresi uzayan ekranda birleştirme yeniden değerlendirilir.

<a id="frontend-xreq-114"></a>

### Frontend değerlendirmesi — XREQ-114, 28 Aralık 2026

Talep kabul edildi. Ortak açılış, Ders Programı ve Stüdyo [PR 722](https://github.com/SXQHex/FtkSaaS/pull/722) adayında toplu okumaya geçti. Abonelik yalnız sahibine açık olduğundan ilk istekte değil, rol belli olunca okunur. Ekran listesindeki diğer birleştirmeler ve geliştirme ortamı süre ölçümü açık.

<a id="xreq-115"></a>

## XREQ-115

**Frontend talebi, 28 Aralık 2026 · Stüdyo açılış okumaları.** Kullanıcı, Stüdyo açılışındaki okumaların birleştirilmesi için backend talebi açılmasını istedi.

**Mevcut durum.** Stüdyo beş bölümünün verisini açılışta birlikte okur. PR 722 adayında aynı anda başlayan okumalar [XREQ-114](#xreq-114) ile birleşti; tek eğitmenli test verisiyle ortak açılış dahil 6 istek gider. Birbirini bekleyen adımlar bu yolla kalkmaz:

1. `management_state_get_v1` (`role_assign_v1` seçicisi) eğitmen atamalarını verir, kişi bilgisini vermez.
2. Her eğitmen için ayrı `person_get_v1` gider. Ekran ad, iletişim, alan izinleri, bağlı kişiler, merkez ilişkileri, disiplinler ve sürümü kullanır.
3. Ders, salon ve eğitmen kimlikleri belli olunca program, uygunluk, kapanış ve anlaşma okumaları başlar.

**İstenen değerlendirme**

- Bir merkezin eğitmen atamaları, `person_get_v1` ile aynı alanlar ve aynı yetki süzmesiyle kişi kayıtlarını tek okumada verebilir mi? Verilemiyorsa verilen kişi kimlikleri tek işlemde okunabilir mi?
- Program, uygunluk ve kapanış okumaları kaynak kimlikleri tek tek verilmeden bütün merkez için istenebilir mi? İstenebilirse üçüncü adım ilk istekle birlikte gider.

Yeni işlem, seçici veya alan adını backend belirler. Bu talep sözleşme değişikliği tanımlamaz.

**Kabul ölçütleri**

- Eğitmen sayısı birden ona çıktığında açılıştaki kişi okuması sayısı artmaz.
- Dönen kişi alanları, sürümler ve gizlenen bilgiler `person_get_v1` ile aynıdır. Yetkisiz kişi veya yabancı merkez kaydı dönmez.
- Sayfalama ve plan retleri korunur. Bir bölümün reddi diğer bölümleri kapatmaz.

**Frontend kabulü.** Backend seçicileri [PR 723](https://github.com/SXQHex/FtkSaaS/pull/723) ile main'e geldi ve PR 722 adayında kullanıldı. Aynı test verisiyle Stüdyo 4 istekle açılır; istek sayısı eğitmen sayısıyla artmaz. Uygunluk listesinde görünmeyen eğitmen Starter planında, plan bilinmediğinde veya merkez ilişkisi bittiğinde ayrıca okunur, okunamazsa hazır sayılmaz. Gerçek ortam kabulü açık.

<a id="xreq-116"></a>

## XREQ-116

**Frontend talebi, 28 Aralık 2026 · Güvenlik belgesindeki eski anlatım.** [PR 722](https://github.com/SXQHex/FtkSaaS/pull/722) adayında web istemcisi düz merkez listesini Data API yerine Edge üzerinden okur. [`security.md`](security.md) girişindeki cümle hâlâ insan istemcinin bu liste için Data API yolunu kullandığını söyler. Metin `apps/backend/scripts/update-docs.mjs` içinden üretildiği için düzeltmesi backend yetkisindedir.

**Kabul.** Üretici ve üretilen belge, web istemcisinin merkez listesini de JWT doğrulanan Edge yolundan okuduğunu söyler. Sunucudaki Data API ucunun açık kalması ayrıca belirtilir. Uç, yetki ve RLS bu taleple değişmez.

<a id="xreq-117"></a>

## XREQ-117

**Backend talebi, 29 Aralık 2026 · İzin önizlemesinde etkinlikler.** Kullanıcı kararı: tatil günü etkinlik yapılabilir, izinli eğitmen veya asistan ise etkinlikte görev alamaz. `event_save_v1` bu durumda `RESOURCE_CONFLICT` verir. İzin önizlemesindeki `availability_impact` artık `events` ve `events_total` alanlarını taşır; kural [WF02](workflows.md#wf02) içindedir.

**Kabul.** İzin veya salon kapanışı kaydedilmeden önce etkilenen etkinlikler seanslardan ayrı gösterilir. Metin, seans iptali seçeneğinin etkinliği iptal etmediğini söyler. Etkinlik kaydındaki `RESOURCE_CONFLICT`, görevlinin meşgul veya izinli, salonun dolu veya kapalı olabileceğini anlatır.

## XREQ-118

**İhtiyaç.** Hedef çizimde haftalık seriye bağlı seansın kartında seri simgesi var. `calendar_get_v1` yanıtındaki `session_summary` seansın bir seriye bağlı olup olmadığını söylemiyor. Bu bilgi yalnız `session_get_v1` içinde `include_series` ile geliyor; takvimin her seansı için ayrı okuma gerekir.

**Beklenen davranış.** `include_session_summary` istendiğinde takvim satırı seansın haftalık bir seriye bağlı olduğunu da taşır. Alanın adını ve biçimini backend belirler. Yetki, sayfalama ve filtre davranışı değişmez.

**Kabul.** Haftalık seriden gelen ve tek başına eklenen seanslar aynı takvim yanıtında ayırt edilir. Seriye bağlı bir seans tek başına taşındığında da sonuç `session_get_v1` ile aynıdır.

<a id="backend-xreq-118"></a>

### Backend değerlendirmesi — XREQ-118

Talep kabul edildi. `include_series:true` ile istenen `session_summary.series_kind` alanı `weekly`, `single` veya `unknown` değerini taşır; kural [WF03](workflows.md#xreq-118) sahibindedir. `unknown` satırda seri simgesi gösterilmez. [Program kabulü](../apps/backend/tests/program-session-lifecycle.test.mjs) seri, tek başına eklenen, tek başına taşınan ve kaynağı doğrulanamayan seansta takvim ile seans okumasının aynı sonucu verdiğini sınar.

<a id="xreq-119"></a>

## XREQ-119

**Kullanıcı kararı, 29 Aralık 2026.** Seans iptalinde seriyi iptal etme seçeneği de olmalı. Hedef çizimde iptal panelinde “Yalnız bu seans” ve “Bu ve sonraki seanslar” seçenekleri var.

**İhtiyaç.** `session_cancel_preview_v1` yalnız tek `session_id` alıyor. Seans değişikliğindeki `this_and_future` kapsamının iptalde karşılığı yok. Seansları tek tek iptal etmek yarıda kalabilir ve üyeye her seans için ayrı bildirim gönderebilir.

**Beklenen davranış.** İptal önizlemesi kapsam alır. Sonraki seanslar seçilince önizleme etkilenen seansları, rezervasyon sayısını, iade edilecek hakları ve engelleri bir arada döndürür. Onay hepsini birlikte iptal eder veya hiçbirini etmez. Alanın adını ve biçimini backend belirler.

**Kabul.**

- Seçilenden önceki seanslar, başka serinin seansları ve tek başına eklenen seanslar değişmez.
- Geçmiş, yoklaması kapanmış veya daha önce iptal edilmiş seansların nasıl ele alındığı önizlemede görünür.
- Kayıtlar silinmez. Seanslar iptal edilmiş olarak kalır ve haklar tekil iptaldeki kuralla iade edilir.
- Sabit grup üyeleri için iptal edilen haftalarda yeni rezervasyon oluşmaz.
- Üye bildirimi tercihi bütün kapsam için bir kez seçilir.
- Yetki `center.manage` olarak kalır. Kapsam verilmezse bugünkü tekil iptal aynen çalışır.

<a id="backend-xreq-119"></a>

### Backend değerlendirmesi — XREQ-119

Talep kabul edildi. `session_cancel_preview_v1` isteğe bağlı `scope` alanıyla `single` veya `this_and_future` alır; `session_cancellation` alanı, atlanan seanslar ve onay kuralı [WF03](workflows.md#xreq-119) sahibindedir. Bildirim tercihi bir kez seçilir; kullanıcı kararıyla üye, yeri olan her seans için şimdilik ayrı bildirim alır. [Seans kabulü](../apps/backend/tests/program-session-lifecycle.test.mjs) kapsamı, bütünlüğü, hak iadesini ve bildirimleri sınar.

<a id="xreq-120"></a>

## XREQ-120

**Kullanıcı kararı, 29 Aralık 2026.** Sabit gruba eklenen üye önce yalnız açık seansa eklenir. Her hafta otomatik yer ayırma backend desteğiyle gelir.

**İhtiyaç.** Hedef çizimde üye sabit gruba bir kez eklenir ve seçilen seanstan itibaren her hafta yeri ayrılır. Bugün sabit grup, seans seans açılan öncelikli rezervasyonlardan oluşur ([WF03](workflows.md#wf03)). Yönetici her hafta aynı üyeyi yeniden eklemek zorundadır. Tarayıcının seans seans rezervasyon açması yarıda kalabilir ve henüz oluşmamış seansları kapsamaz.

**Beklenen davranış.** Üye bir haftalık seriye seçilen seanstan itibaren eklenir. Kayıttan önce önizleme yer ayrılacak seansları, ayrılacak hakları, seans başına kontenjanı ve engelleri gösterir. Sonradan oluşan seanslarda da yer kendiliğinden ayrılır. Üye gruptan çıkarılınca sonraki seanslardaki yerleri birlikte iptal edilir. Kaç hafta ileriye yer ayrılacağını, alanların adını ve biçimini backend belirler.

**Kabul.**

- Ekleme ve çıkarma önizlenen seansların hepsine uygulanır veya hiçbirine uygulanmaz.
- Hakkı biten, borcu veya bekleyen belgesi olan ya da kontenjan bulamayan üye için o hafta yer ayrılmaz. Yönetici bunun nedenini görür.
- Eşli derste lider veya takipçi yeri bir kez seçilir ve bütün haftalarda kullanılır.
- İptal edilen seansta yeni rezervasyon açılmaz.
- Gruptan çıkarmada haklar tekil rezervasyon iptalindeki kuralla iade edilir. Geçmiş rezervasyonlar değişmez.
- Üyeye bildirim gönderme tercihi bütün kapsam için bir kez seçilir.
- Seans okuması veya sabit grup listesi, üyenin haftalık üye mi yoksa tek seanslık mı olduğunu ayırt eder.
- Bugünkü tek seanslık öncelikli rezervasyon aynen çalışır.

<a id="backend-xreq-120"></a>

### Backend değerlendirmesi — XREQ-120

Talep kabul edildi. Yeni `series_membership_preview_v1` ve `series_membership_apply_v1` üyeyi seçilen seanstan itibaren haftalık seriye ekler veya çıkarır; alanlar, hafta bazlı nedenler, otomatik yeniden deneme ve bildirim kuralı [WF06](workflows.md#xreq-120) sahibindedir. Seri tek programdır: program sonlu olduğu ve seansları baştan oluştuğu için ileri hafta sayısı yoktur, kapsam programın son seansına kadardır. Yeni programa otomatik geçiş yapılmaz. Ayrım sabit grup listesindeki `weekly` ve `weekly_memberships` alanlarıyla okunur. [Seans kabulü](../apps/backend/tests/program-session-lifecycle.test.mjs) kapsamı, bütünlüğü, engelleri, otomatik kaydı ve çıkarmayı sınar.

<a id="xreq-121"></a>

## XREQ-121

**İhtiyaç.** Eğitmen özel ücretli bir teklifi kabul edince sunucu yalnız o seanslar için `session_only` işaretli bir anlaşma kaydı açar. `instructor_agreements_list_v1` bu kaydı da döndürür, fakat `AgreementVersionView` işareti taşımaz. Stüdyo’daki Anlaşmalar listesi kaydı normal anlaşma gibi gösterir. Yönetici üzerinden yeni sürüm yayımlamak isterse `instructor_agreement_publish_v1` isteği `NOT_FOUND` ile reddeder. İstemci bu farkı eldeki alanlardan güvenle çıkaramaz.

**Beklenen davranış.** Liste satırı kaydın yalnız belirli seanslara ait olduğunu bildirir veya istemci bu kayıtları istemeden okuyabilir. Alanın adını ve yöntemi backend belirler.

**Kabul.**

- Özel ücretli teklif kabul edildikten sonra oluşan kayıt, sürümlenebilen anlaşmadan ayırt edilir.
- Sayfalama ve cursor bütün satırları eksiksiz kapsar.
- Hakediş satırındaki anlaşma bağlantısı ve eğitmenin belge okuması çalışmaya devam eder.

<a id="backend-xreq-121"></a>

### Backend değerlendirmesi — XREQ-121

Talep kabul edildi. `instructor_agreements_list_v1` satırındaki `session_only` değeri `true` ise kayıt yalnız kabul edilen teklifin seanslarına aittir ve sürümlenemez ([WF14](workflows.md#wf14)). Satırlar listeden çıkarılmaz; sayfalama ve kayıt bağlantıları değişmez. [Eğitmen kabulü](../apps/backend/tests/instructor-earnings.test.mjs) özel ücretli teklifin kaydını diğer anlaşmalardan ayırır.

<a id="xreq-122"></a>

## XREQ-122

**Backend talebi · 30 Aralık 2026.** [Hesabım’daki İçerik dili seçicisi](../apps/web/src/features/account/appearance-panel.tsx) İngilizceyi kaydedebiliyor. [Uygulamanın i18n yapılandırmasında](../apps/web/src/i18n/index.ts) yalnız Türkçe etkin. Kullanıcı yeni bir dili ancak o dilin arayüz çevirileri etkinleştirildikten sonra seçebilmeli. Bu talep yeni dil eklemeyi kapsamıyor.

**Sözleşme.** Seçilebilir dillerin kaynağı uygulamanın etkin i18n dilleridir. `auto` otomatik seçimdir. [Kullanıcı ayarları](settings.md) ve `UserSettingsValues.language` daha geniş içerik dil kodlarını kabul etmeye devam eder. Bu sınır kullanıcının dil seçimine aittir. Belge ve bildirim çevirilerinin yönetimi değişmez.

**Kabul.**

- Hesabım’da yalnız Otomatik ve Türkçe seçilebilir. Etkin olmayan bir dil için `settings_update_v1` isteği gönderilmez. Türkçe ve Otomatik seçimleri kaydedilip yeniden okunduğunda korunur.
- Tarayıcı dili İngilizce ve tercih otomatikken arayüz Türkçe kalır. Önceden kaydedilmiş `en` veya desteklenmeyen başka bir kod okunursa arayüz Türkçe açılır. Kayıtlı tercih kullanıcı değiştirmedikçe korunur. Sayfa açılışı ve başka bir ayarın kaydı dil tercihini değiştirmez.
- Seçenekler ve kayıt kontrolü aynı etkin dil listesini kullanır. Mevcut İngilizce seçimini başarılı sayan testin yerine bu davranışlar ve yeni bir dil etkinleştiğinde seçilebilir olması doğrulanır.

<a id="xreq-123"></a>

## XREQ-123

**Kullanıcı bulgusu, 31 Aralık 2026.** Belgeler sayfasında belgenin kendisi görülemiyor.

**İhtiyaç.** Dijital belgenin güncel ve eski metinleri `content_catalog_get_v1` ile okunur ve ekranda gösterilir. PDF veya düz metin olarak yüklenen belgede aynı bilgi yoktur. Dosyanın içeriğini yalnız `document_requirements_get_v1` verir ve bir kişinin satış, rezervasyon veya katılım bağlamını ister. `document_directory_get_v1` içerik döndürmez. Yönetici, üyelerin kabul ettiği dosyayı kendi yetkisiyle açamaz ve başka bir üyenin işlemini bunun için kullanmak doğru değildir.

**Beklenen davranış.** `document.manage` yetkisi olan kişi, sürüm geçmişindeki bir sürümü seçince o sürümün dosyasını okur. Alanın adını, yöntemi ve boyut sınırını backend belirler.

**Kabul.**

- Güncel ve eski sürümün dosyası, sürüm kimliğiyle okunur. Türü ve yayınlanan dosyayla aynılığı doğrulanır.
- Okuma kabul kaydı oluşturmaz, belge gereksinimini ve sayıları değiştirmez.
- Başka organizasyonun, başka merkezin veya yetki dışındaki belgenin dosyası verilmez. Herkese açık bağlantı oluşmaz.
- Merkez yöneticisinin yalnız gereksinim olarak gördüğü organizasyon belgesini okuyup okuyamayacağı açıkça belirlenir.
- Yayınlanmaya hazır taslağın dosyasını yükleyen kişi yayından önce açabilir.

<a id="backend-xreq-123"></a>

### Backend değerlendirmesi — XREQ-123

Yetkili belge yönetimi okuması, kişi işlem bağlamı olmadan seçili yayımlanmış sürümü veya yükleyenin hazır taslağını döndürür. [WF11](workflows.md#wf11) typed seçicisi ve Storage doğrulaması kullanılır; kabul oluşmaz. Aday CI/main/development ve frontend tüketimi ayrı doğrulanır.

<a id="xreq-124"></a>

## XREQ-124

**Kullanıcı kararı, 31 Aralık 2026.** KVKK metni gibi ortak belgeler organizasyonda tek sürümle yönetilir. Merkezlerde bu belgelerin farklı sürümü yayında olamaz. Merkez ortak belgeyi salt okunur görür ve yalnız kendine özel belge ekler. Karar [FD08](contracts/02-FtkSaaS-teknik-sozlesme.md) ile uyumludur.

**İhtiyaç.** Arayüz ortak ve merkez belgelerini ayrı sayfalarda yayınlar. Sunucu ise belgenin türünü bilmez, bu yüzden merkez yöneticisinin kendi KVKK metnini yayınlamasını ayırt edemez. `document_directory_get_v1` merkez yöneticisine ortak belgeyi yalnız merkezde bir işlem onu istediğinde gösterir ve metnini vermez.

**Beklenen davranış.** Backend ortak yönetilen belgeyi merkez belgesinden ayıran alanı ve kuralı belirler. Alan adı ve yöntem backend kararıdır.

**Kabul.**

- Organizasyonun ortak yönettiği belge türü için merkez kapsamında yayın sunucuda reddedilir. Merkeze özel diğer belgeler yayınlanmaya devam eder.
- Merkez yöneticisi yayındaki bütün ortak belgeleri, o an onu isteyen işlem olmasa da listede görür ve güncel metnini okur. Yeni sürüm yayınlayamaz.
- Önceden yayınlanmış merkez belgeleri ve verilmiş kabuller değişmez.

<a id="backend-xreq-124"></a>

### Backend değerlendirmesi — XREQ-124

31 Aralık kullanıcı kararı: dört sabit ortak tür KVKK aydınlatma metni, açık rıza, pazarlama iletişimi izni ve üyelik sözleşmesidir. Tür serbest başlıktan tahmin edilmez. [WF11](workflows.md#wf11) typed tür ve scope kuralı, org başına tek belge kimliği, bütün merkezde güncel içerik okuması sunar. Diğer belgeler custom türüdür. Mevcut dört development test belgesi kullanıcı tarafından merkeze özgü olarak sınıflandırıldı; sürüm/kabul kapsamı korunur. Bu seçim migration uygulandıktan sonra doğrulanarak işlenir. Frontend yeni yayın/önizlemede türü açık seçmeli, mevcut sürümde türü korumalı ve içerik seçicisini tüketmelidir; aday CI, main, development ve gerçek ekran kabulü ayrı.

<a id="xreq-125"></a>

## XREQ-125

**Geri çekildi.** Kullanıcı kararı (31 Aralık 2026): üyelik daveti kabul etme şartına bağlanmaz. Merkez, hesabı olmayan üyenin haklarını da izler. Üye davet et paneli `person_create_v1` → `student_activate_v1` → `account_access_send_v1` sırasını kullanır, kabul yalnız hesabı bağlar. Frontend `activate_student_on_accept` alanını göndermez.

**İhtiyaç.** [Hedef çizimdeki](../apps/web/design-reference/index.html#uyeler) Üye davet et panelinde "Davet kabul edilince üyeyi etkinleştir" seçeneği var. `account_access_send_v1` bu tercihi almıyor. Yönetici üyeliği bugün ayrıca kişinin profilinden `student_activate_v1` ile başlatıyor.

**Beklenen davranış.** Davet isteği, kabul edildiğinde kişinin seçili merkezde öğrenci üyeliğini başlatma tercihini taşır. Alan adı ve yöntem backend kararıdır.

**Kabul.**

- Doğrulanmış kabul üyeliği bir kez başlatır. Tercih verilmezse bugünkü davranış değişmez.
- Aktif üye sınırı kabul anında denetlenir. Sınır doluysa davet kabul edilir, üyelik başlamaz ve yönetici nedeni görür.
- İptal edilen, süresi dolan veya yenilenen davetin tercihi uygulanmaz.


<a id="backend-xreq-125"></a>

### Backend değerlendirmesi — XREQ-125

`account_access_send_v1.activate_student_on_accept` gönüllü boolean tercihtir. Varsayılan false/eksik eski davranışı korur. Doğrulanmış kabul aynı merkezde native öğrenci aktivasyonunu tek kez dener. Kota veya canlı üyelik yetkisi/politika engeli varsa hesap bağlantısı korunur. Yönetici `management_state_get_v1(operation:account_access_revoke_v1)` üzerinden davet satırındaki `current.values.student_activation.state` ve `reason` değerlerini okur; tercihsiz satır bu alanı taşımaz. Frontend, gönderimde seçeneği iletmeli, kabul sonucunda kişi ve davet okumasını yenilemeli ve `skipped` durumunun Türkçe nedenini göstermelidir. İptal/süre dolması/yenileme, tekrar ve eşzamanlı son kota testi [WF04](workflows.md#wf04) kapsamındadır; aday CI, main, development ve ekran kabulü ayrıdır.
