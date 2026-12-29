# Fiziksel bütünlük ve transaction tasarımı

## Ürün adı snapshot’ı

`product_versions.published_name` yeni sürümde sabittir; kataloğun `ProductTerms.name` alanı seçilen sürümün adıdır. UPDATE trigger’ı ad değişimini reddeder. Backfill yalnız gerçekten kayıtlı ürün adını kullanır; eski satış/finans/scope/hak defterleri değiştirilmez. Aynı ürün kimliğinde yeni yayın yeni snapshot yaratır. Restore/export core satırının yeni alanını taşır; ayrı private veri deposu veya imha consumer’ı eklenmez. Önceki migrationlar değiştirilmez.

## Eşzamanlılık ve indeks planı

Kapasite davranışının tek normatif kaynağı [teknik sözleşmedir](../../../docs/contracts/02-FtkSaaS-teknik-sozlesme.md#oda-seans-kapasite-karari). Bu belge veri yapısı/transaction tasarımının referansıdır; çalıştırılmış kabul iddiası değildir.

Kilitler tenant/aktör yetki kapısı → etkilenen person/org-limit satırları UUID sırasıyla → kaynak takvim satırları UUID sırasıyla → seans/etkinlik UUID sırasıyla → hak hesapları ve finans cüzdanları UUID sırasıyla → alt kayıtlar şeklinde tek toplam sırayla alınır. Çoklu işlem önce tam bağımlılık kümesini toplar; alt komut yukarı sıradaki bir kilidi sonradan alamaz. Yetki kaldırma/kapama ile yazma yarışı aynı erişim kapısı üzerinde koordine edilir. Bu plan deadlock’u azaltır; sıfır deadlock garantisi değildir, sınırlı DB transaction tekrarı aynı idempotency ile yapılır.

| Sorgu/garanti | İndeks veya kilit |
|---|---|
| Tenant ve merkez filtreleri | O/C her FK için uygun tenant önekli B-tree; filtre/sıralama bileşik indeksle eşleşir. |
| Tek aktif rezervasyon | Partial unique(org,session,person) state=active; kapasite session row lock; gerçek place count kesin rezervasyon+geçerli offer. |
| Oda/eğitmen takvimi | Resource satırı/advisory transaction lock + `(org,resource_kind,resource_id,starts_at)` aralık indeksi; exclusion constraint uygunluğu migration tasarımında doğrulanır. |
| Öğrenci limiti | Organizasyon sayım kilidi; aktif öğrenci org/person distinct, yeni center ilişkisi aynı kişiyi ikinci kez saymaz. |
| Kredi/açık limiti | İlgili org/person/center/discipline açık kilidi; ayrıca kaynak sale entitlement-account kilidi bütün disiplinlerde ortaktır. Ayrılmış+tüketilmiş açık aynı kapsamda, rezervasyon bir kez sayılır. |
| Bekleme sırası | `(org,session,state,joined_at,id)`; offer expiry worker yalnız aktif ve vadesi dolanları claim eder. |
| Para mahsup/iade | `(org,center,person,currency)` hesap kilidi; her borç/credit/ödeme kaynağı bakiye sınırı tekrar kontrol edilir. |
| Tekrar koruması | Receipt unique; başarılı iş+receipt+audit+outbox aynı transaction. SQL rollback sonrası receipt başarısız sanılıp iş tekrar doğmaz. |
| Ders/rapor sayfalama | `(org,center,starts_at,id)` ve permission-filtered keyset cursor. Sayfalama sabit snapshot garantisi değildir. |
| İş kuyruğu | `(state,next_attempt_at,id)` partial; lease+SKIP LOCKED/claim, yeniden başlama aynı business dedupe. |

Yetki okumalarında kullanıcı metadata’sına güvenilmez. RLS, grant ve fonksiyon sahipliği ayrı denetlenir. İstemcinin core tablolarına DML yetkisi yoktur; api fonksiyonu SECURITY INVOKER, yazmayı sadece gerekli komut için yetkilendirilmiş private rutin yürütür. SECURITY DEFINER gerekirse private şema, sınırlı sahibi, sabit search_path, açık EXECUTE ve zorunlu güncel tenant/aktör kontrolleriyle kullanılır; bypass eden genel DML kapısı açılmaz. Okuma projeksiyonunda security_invoker ve alt tablolara dar alan grant gereksinimi migration tasarımında doğrulanır; güvenli kanıtlanamayan okuma private yetki kontrollü RPC olur.


<a id="ortusen-indeksler"></a>

## B-tree önekleri ve yabancı anahtar aramaları

İlk incelemenin şemasında, aynı tablonun daha uzun, geçerli ve koşulsuz B-tree indeksinde bulunan 149 koşulsuz, benzersiz olmayan düz sütun öneği var. İki indeks üçüncü dilimde tarih sıralamasını da karşılayan indekslerle değiştirildi. Bu dilimin tabanında bu tanıma uyan 147 indeks kaldı. Kısmi indeksler, ifade kullananlar ve benzersizlik sağlayanlar dahil edildiğinde 156 farklı dar indeksin karşılığı incelendi. [İlk şema](https://github.com/SXQHex/FtkSaaS/tree/cbae98fd2625b592ca0f0f9b6d1757fc7b906c34/apps/backend/supabase/migrations) · [Dilim ve ölçümler](00-FtkSaaS-yeni-sohbet-devir.md#tablo-performansi-sekizinci-dilim)

Her satırda karşılaştırılan iki indeks aynı tablodadır. Önek arama sütunlarını aynı sırada, aynı sıralama seçenekleri, operator class ve collation ile taşır. FK sayısı, dar indeksin başındaki sütunlarla aranabilen yabancı anahtar adedidir. Tek ve aralık ölçümleri, bir yabancı anahtar eşitliğinde ilk eşleşme ve sıralı eşleşmelerin tamamı için erişilen sayfalardır. Sayı çiftleri dar indeks varken ve yalnız uzun indeks varken ölçüldü. WAL sütunu iki tasarımın aynı 100 ekleme için ürettiği baytı gösterir. 12.000 satırlı tablo modelleri on organizasyon, organizasyon başına dört merkez ve 500 kişi dağılımıyla oluşturuldu. Tekillik ve koşullu tutarlılık kısıtları katalogdan denetlendi. Ölçülen eşitlikte kapsamı ve sayfa maliyetini koruyan altı seçici önek kaldırıldı. Organizasyon ve merkez genelindeki toplu okumalar için dar indekslerin daha küçük yaprakları korundu.

| Tablo | Dar indeks | Karşılaştırılan uzun indeks | FK | Tek / aralık (sayfa) | WAL (bayt) | Karar |
|---|---|---|---:|---|---|---|
| core.account_links | `ix_17_account_links` | `account_links_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.attendance_closures | `ix_100_attendance_closures` | `attendance_closures_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.attendance_closures | `ix_99_attendance_closures` | `attendance_closures_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.attendance_entries | `ix_94_attendance_entries` | `attendance_entries_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.attendance_entries | `ix_95_attendance_entries` | `attendance_entries_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.audit_events | `ix_268_audit_events` | `audit_events_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.automation_runs | `ix_212_automation_runs` | `p05_automation_event` | 2 | 3→4 / 3→4 | 31008→22208 | Koru · seçici önek |
| core.automation_runs | `ix_214_automation_runs` | `automation_runs_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.automations | `ix_211_automations` | `automations_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.availability_exceptions | `ix_10_availability_exceptions` | `availability_exceptions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.availability_exceptions | `ix_11_availability_exceptions` | `availability_exceptions_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.availability_rules | `ix_8_availability_rules` | `availability_rules_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.availability_rules | `ix_9_availability_rules` | `availability_rules_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30672→20708 | Koru · toplu kapsam |
| core.cash_movements | `ix_155_cash_movements` | `cash_movements_org_id_id_key` | 1 | 2→2 / 92→10 | 24812→17508 | Koru · toplu kapsam |
| core.cash_movements | `ix_156_cash_movements` | `cash_movements_center_occurred` | 2 | — | — | Önceki dilimde değişti |
| core.center_disciplines | `ix_295_center_disciplines` | `center_disciplines_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.center_disciplines | `ix_296_center_disciplines` | `center_disciplines_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.center_relationships | `ix_34_center_relationships` | `center_relationships_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.center_relationships | `ix_35_center_relationships` | `center_relationships_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.centers | `ix_1_centers` | `centers_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.class_assignments | `ix_291_class_assignments` | `class_assignments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.class_assignments | `ix_292_class_assignments` | `class_assignments_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.classes | `ix_45_classes` | `classes_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.classes | `ix_46_classes` | `classes_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.classes | `ix_cd_classes` | `classes_scoped_identity` | 3 | 3→4 / 3→4 | 35264→23908 | Koru · seçici önek |
| core.credit_deficits | `ix_136_credit_deficits` | `credit_deficits_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.credit_deficits | `ix_137_credit_deficits` | `credit_deficits_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.credit_deficits | `ix_cd_credit_deficits` | `ix_deficit_scope` | 3 | 3→4 / 3→4 | 41664→30316 | Koru · seçici önek |
| core.crm_activities | `ix_198_crm_activities` | `crm_activities_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.crm_activities | `ix_199_crm_activities` | `crm_activities_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.debt_adjustments | `ix_172_debt_adjustments` | `debt_adjustments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.debt_adjustments | `ix_173_debt_adjustments` | `debt_adjustments_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.debt_allocations | `ix_161_debt_allocations` | `debt_allocations_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.debt_allocations | `ix_162_debt_allocations` | `debt_allocations_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.debts | `ix_150_debts` | `debts_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.debts | `ix_149_debts` | `event_registration_debt_read` | 1 | ölçülmedi | ölçülmedi | Kaldır · aynı sütunlar, yalnız dolu kayıtlar |
| core.debts | `ix_151_debts` | `debts_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.deletion_receipts | `ix_287_deletion_receipts` | `deletion_receipts_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.disciplines | `ix_293_disciplines` | `disciplines_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.document_acceptances | `ix_253_document_acceptances` | `p05_acceptance` | 2 | 3→4 / 3→4 | 35000→26200 | Koru · seçici önek |
| core.document_acceptances | `ix_257_document_acceptances` | `document_acceptances_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.document_requirements | `ix_252_document_requirements` | `document_requirements_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.document_versions | `ix_248_document_versions` | `document_versions_document_effective` | 2 | 3→4 / 3→4 | 32876→23908 | Koru · seçici önek |
| core.document_versions | `ix_250_document_versions` | `document_versions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.documents | `ix_247_documents` | `documents_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.earning_allocations | `ix_191_earning_allocations` | `earning_allocations_org_id_id_key` | 1 | 2→2 / 4→10 | 25284→17508 | Koru · toplu kapsam |
| core.earning_allocations | `ix_192_earning_allocations` | `earning_allocations_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.earnings | `ix_184_earnings` | `earnings_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.earnings | `ix_185_earnings` | `earnings_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.entitlement_accounts | `ix_119_entitlement_accounts` | `entitlement_accounts_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.entitlement_allocations | `entitlement_reserved_by_sale` | `sale_change_event_allocations` | 2 | — | — | Koru · farklı koşul |
| core.entitlement_allocations | `ix_127_entitlement_allocations` | `sale_change_event_allocations` | 2 | — | — | Koru · farklı koşul |
| core.entitlement_allocations | `ix_130_entitlement_allocations` | `entitlement_allocations_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.entitlement_movements | `ix_126_entitlement_movements` | `entitlement_movements_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.event_assignments | `ix_240_event_assignments` | `event_assignments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.event_assignments | `ix_241_event_assignments` | `event_assignments_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.event_payment_preparations | `qe01_preparation_center` | `event_payment_preparations_org_id_center_id_id_key` | 0 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.event_registrations | `ix_242_event_registrations` | `qe01_registration_scope` | 3 | 4→4 / 4→4 | 37500→27100 | Kaldır |
| core.event_registrations | `ix_244_event_registrations` | `event_registrations_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.event_registrations | `ix_245_event_registrations` | `event_registrations_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.events | `ix_235_events` | `events_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.events | `ix_236_events` | `events_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.files | `ix_260_files` | `files_org_id_id_key` | 1 | 2→2 / 92→10 | 24812→17508 | Koru · toplu kapsam |
| core.freezes | `ix_142_freezes` | `freezes_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.import_jobs | `ix_272_import_jobs` | `import_jobs_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.import_jobs | `ix_273_import_jobs` | `import_jobs_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.import_rows | `ix_275_import_rows` | `import_rows_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.import_rows | `ix_276_import_rows` | `import_rows_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.instructor_agreements | `ix_176_instructor_agreements` | `instructor_agreements_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.instructor_agreements | `ix_177_instructor_agreements` | `instructor_agreements_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.instructor_payments | `ix_187_instructor_payments` | `instructor_payments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.instructor_payments | `ix_188_instructor_payments` | `instructor_payments_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.invitations | `ix_28_invitations` | `invitations_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.leads | `ix_195_leads` | `leads_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.leads | `ix_196_leads` | `p05_lead_person` | 2 | 3→4 / 3→7 | 33404→23908 | Koru · toplu kapsam |
| core.leads | `leads_org_id_center_id_id_key` | `p05_lead_person` | 2 | — | — | Koru · benzersizlik |
| core.lesson_requests | `ix_69_lesson_requests` | `lesson_requests_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.lesson_requests | `ix_70_lesson_requests` | `lesson_requests_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.merge_approvals | `ix_40_merge_approvals` | `p07_merge_center` | 2 | 3→3 / 3→3 | 29500→20708 | Kaldır |
| core.merge_approvals | `ix_42_merge_approvals` | `merge_approvals_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.merge_approvals | `ix_43_merge_approvals` | `merge_approvals_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30672→20708 | Koru · toplu kapsam |
| core.merge_requests | `ix_39_merge_requests` | `merge_requests_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.negative_limit_overrides | `ix_145_negative_limit_overrides` | `negative_limit_overrides_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.negative_limit_overrides | `ix_146_negative_limit_overrides` | `negative_limit_overrides_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.negative_limit_overrides | `ix_cd_negative_limit_overrides` | `negative_limit_overrides_org_id_center_id_discipline_id_per_key` | 3 | 3→4 / 3→4 | 35264→23908 | Koru · seçici önek |
| core.notification_preferences | `ix_215_notification_preferences` | `p05_preference_identity` | 2 | 4→3 / 5→3 | 29300→20508 | Kaldır |
| core.notification_preferences | `ix_216_notification_preferences` | `notification_preferences_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.notifications | `ix_217_notifications` | `notification_recipient_history` | 2 | 3→3 / 3→3 | 31108→22316 | Kaldır |
| core.notifications | `ix_218_notifications` | `notifications_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.operation_receipts | `ix_263_operation_receipts` | `operation_receipts_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.operation_receipts | `ix_264_operation_receipts` | `p06_receipt_lookup` | 1 | 3→3 / 3→3 | 27708→20508 | Koru · hesap kapsamı |
| core.outbox_jobs | `ix_220_outbox_jobs` | `outbox_jobs_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.people | `ix_30_people` | `people_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.permission_overrides | `ix_23_permission_overrides` | `permission_overrides_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.permission_overrides | `ix_24_permission_overrides` | `permission_overrides_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.person_contacts | `ix_32_person_contacts` | `person_contacts_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.person_disciplines | `ix_299_person_disciplines` | `person_disciplines_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.person_disciplines | `ix_300_person_disciplines` | `person_disciplines_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.person_disciplines | `ix_cd_person_disciplines` | `person_discipline_active` | 3 | — | — | Koru · farklı koşul |
| core.policy_versions | `ix_14_policy_versions` | `policy_versions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.previews | `ix_262_previews` | `previews_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.privacy_requests | `ix_284_privacy_requests` | `privacy_requests_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.product_scopes | `ix_111_product_scopes` | `product_scopes_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.product_versions | `ix_104_product_versions` | `product_versions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.product_versions | `ix_105_product_versions` | `product_versions_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.products | `ix_101_products` | `products_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.products | `ix_102_products` | `products_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.program_versions | `ix_47_program_versions` | `program_class_identity` | 3 | 3→4 / 3→4 | 34308→23916 | Koru · seçici önek |
| core.program_versions | `ix_48_program_versions` | `program_versions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.program_versions | `ix_49_program_versions` | `program_versions_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.public_applications | `ix_282_public_applications` | `public_applications_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.public_applications | `ix_283_public_applications` | `public_applications_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.publications | `ix_279_publications` | `publications_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.publications | `ix_280_publications` | `publications_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30672→20708 | Koru · toplu kapsam |
| core.quota_buckets | `ix_138_quota_buckets` | `runtime_quota_bucket` | 2 | 3→3 / 3→3 | 29508→20708 | Kaldır |
| core.quota_buckets | `ix_139_quota_buckets` | `quota_buckets_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.report_jobs | `ix_223_report_jobs` | `report_jobs_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.request_alternatives | `ix_73_request_alternatives` | `request_alternatives_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.request_alternatives | `ix_74_request_alternatives` | `request_alternatives_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.reservations | `ix_75_reservations` | `reservations_org_id_center_id_session_id_person_id_id_key` | 3 | 3→4 / 3→4 | 37500→27100 | Koru · seçici önek |
| core.reservations | `ix_76_reservations` | `schedule_reservations_person` | 2 | 3→3 / 3→3 | 31100→22308 | Kaldır |
| core.reservations | `ix_78_reservations` | `sale_change_reservations_source` | 2 | — | — | Koru · farklı koşul |
| core.reservations | `ix_82_reservations` | `reservations_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.reservations | `ix_83_reservations` | `reservations_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.resource_bookings | `ix_63_resource_bookings` | `resource_bookings_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.resource_bookings | `ix_64_resource_bookings` | `resource_bookings_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.retention_holds | `ix_286_retention_holds` | `retention_holds_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.role_assignments | `ix_18_role_assignments` | `runtime_active_role` | 2 | — | — | Koru · farklı koşul |
| core.role_assignments | `ix_21_role_assignments` | `role_assignments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.room_capacities | `ix_4_room_capacities` | `room_capacities_org_id_center_id_room_id_discipline_id_key` | 3 | 3→4 / 3→4 | 34308→23908 | Koru · seçici önek |
| core.room_capacities | `ix_6_room_capacities` | `room_capacities_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.room_capacities | `ix_7_room_capacities` | `room_capacities_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.rooms | `ix_2_rooms` | `rooms_org_id_id_key` | 1 | 2→2 / 92→10 | 24812→17508 | Koru · toplu kapsam |
| core.rooms | `ix_3_rooms` | `rooms_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.saas_change_requests | `ix_229_saas_change_requests` | `saas_change_requests_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.saas_change_requests | `saas_one_scheduled_change` | `saas_change_requests_org_id_id_key` | 1 | — | — | Koru · benzersizlik |
| core.saas_payment_verifications | `ix_234_saas_payment_verificatio` | `saas_payment_verifications_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.saas_quotes | `ix_232_saas_quotes` | `saas_quotes_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.saas_subscriptions | `ix_225_saas_subscriptions` | `saas_subscriptions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.sales | `ix_115_sales` | `sales_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.sales | `ix_116_sales` | `sales_center_created` | 2 | — | — | Önceki dilimde değişti |
| core.seat_offers | `ix_89_seat_offers` | `session_offer_history` | 3 | 3→4 / 3→4 | 35900→25508 | Koru · seçici önek |
| core.seat_offers | `ix_91_seat_offers` | `seat_offers_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.seat_offers | `ix_92_seat_offers` | `seat_offers_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.segments | `ix_209_segments` | `segments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.session_assignments | `ix_59_session_assignments` | `session_assignments_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.session_assignments | `ix_60_session_assignments` | `session_assignments_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.sessions | `ix_54_sessions` | `sessions_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.sessions | `ix_55_sessions` | `sessions_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30672→20708 | Koru · toplu kapsam |
| core.sessions | `ix_cd_sessions` | `sessions_org_id_center_id_discipline_id_id_key` | 3 | 3→4 / 3→4 | 35264→23908 | Koru · seçici önek |
| core.student_credit_movements | `ix_167_student_credit_movements` | `student_credit_movements_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.student_credit_movements | `ix_168_student_credit_movements` | `student_credit_movements_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.trial_offers | `ix_203_trial_offers` | `trial_offers_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.trial_offers | `ix_204_trial_offers` | `trial_offers_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| core.trial_usages | `ix_208_trial_usages` | `trial_usages_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.waitlist_entries | `ix_84_waitlist_entries` | `session_waitlist_history` | 3 | 3→4 / 3→4 | 35900→25508 | Koru · seçici önek |
| core.waitlist_entries | `ix_86_waitlist_entries` | `waitlist_entries_org_id_id_key` | 1 | 2→2 / 4→10 | 24812→17508 | Koru · toplu kapsam |
| core.waitlist_entries | `ix_87_waitlist_entries` | `waitlist_entries_org_id_center_id_id_key` | 2 | 3→4 / 4→6 | 30204→20708 | Koru · toplu kapsam |
| private.studio_setup_requests | `studio_setup_one_pending` | `studio_setup_account_order` | 1 | — | — | Koru · benzersizlik |

Sekiz güncel satırda koşul veya benzersizlik farklı bir veri kümesini korur. Tam ikame ölçümü bu satırlara uygulanamaz. Üçüncü dilimde değişen iki indeksin karşılığı finans erişim yoludur. Kaldırılan altı önek için migration canlı katalogda karşılık gelen uzun indeksi ve dar indekse bağlı kısıt, replica identity veya CLUSTER seçimini denetler.

## Hak, yoklama ve zaman sınırları

Seans başlangıcındaki izinli negatif limit, ayrılmış+tüketilmiş açık ve bu rezervasyonun zaten dahil olup olmadığı sürümlü EligibilitySnapshot ile korunur. Sonradan tahsilat/yeni paket geçmiş uygunluğu ve blocked kişiden hakediş oluşturmaz. Snapshot zamanında kayıt yoksa başlangıçtaki immutable hareket/politika/rol geçmişinden aynı sonuç çıkarılmalıdır; geç çalışan job güncel ödeme bakiyesini geçmişe uygulayamaz. Snapshot yokluğu auto no_show değildir. Kaynak satışı olmayan yüzdelik hakediş rezervasyonun merkez değerleme snapshot’ını kullanır.

Satış start_date/end_date ve timezone açık değerlerdir:00:00 normalize, başlangıç dahil bitiş hariç. Satış son tarihini otomatik ay aritmetiği belirlemez. Quota pencereleri satış başlangıcından haftalık7 yerel gün veya aylık aynı gün sınırlarıdır; ayda gün yoksa yalnız quota sınırı o ayın son gününe sıkışır, sonraki sınır yeniden ilk başlangıç gününden hesaplanır. Bu, kullanıcının girdiği satış bitişini değiştirmez. Son kısa kota dönemi tam limittir, devir yoktur.

Yerel saat geçersizse sessiz kaydırma yapılmaz; ambiguous yerel seans saati offset doğrulamasıyla açık ana çevrilir. Tarih00:00 o saat diliminde geçersiz/çiftse doğrulama hatası, yönetici geçerli tarih/saat dilimini netleştirmeden satış yok. Saat dilimi değişikliği mevcut satışın snapshotını ve geçmiş UTC anlarını yeniden yazmaz. Dondurma/iade ücretli yerel gün farkıyla hesaplanır; ücretsiz uzatma para iadesini büyütmez. Erken dondurma bitişinde seçilen00:00 geçmişteyse geriye işlem sayılır ve ret, ileri geçerli tarih gerekir.

## Üretimden önce

RLS, grants, private privileged rutin sahibi/search_path, indeks ve exclusion/lock uygulaması migration/test görevindedir. Bu belge SQL veya uygulanmış güvenlik kanıtı değildir. Pilot restore ve yük hedeflerinin gerçek kabulü [O08/O10](remaining-work.md#o08), hukuki saklama incelemesi teknik sözleşmenin kendi kapsamındadır. Bu tasarım referansı bu işleri tamamlanmış saymaz.
