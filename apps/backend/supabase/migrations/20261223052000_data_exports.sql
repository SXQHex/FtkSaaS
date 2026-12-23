begin;
-- XREQ-104 D2 and F: the audit log and an organization's records are exported by
-- the report worker. Both keep the report file's life: seven days, then erased.
create table private.audit_export_labels(kind text not null,code text not null,label text not null check(btrim(label)<>''),primary key(kind,code));
alter table private.audit_export_labels enable row level security;
revoke all on private.audit_export_labels from public,anon,authenticated;
grant select on private.audit_export_labels to service_role;
-- The screen's Turkish names are the source; a test compares both lists.
insert into private.audit_export_labels(kind,code,label) select l.kind,e.key,e.value from (values
('action','{"account_profile_update":"Ad değiştirme","account_delete":"Hesap silme","account_delete_cancel":"Hesap silme talebi iptali","account_session_label":"Oturum adı değişikliği","account_session_location_record":"Oturum konumu kaydı","account_sessions_revoke":"Oturum kapatma","account_signup_check":"Kayıt uygunluğu kontrolü","account_access_send":"Hesap daveti","account_access_revoke":"Hesap daveti iptali","account_access_accept":"Hesap daveti kabulü","account_link_remove":"Hesap bağlantısını kaldırma","organization_create":"Organizasyon oluşturma","organization_update":"Organizasyon güncelleme","organization_close":"Organizasyon kapatma","organization_reopen":"Organizasyonu yeniden açma","organization_delete":"Organizasyon silme","organization_billing_tax_set":"Fatura bilgileri kaydı","platform_organization_suspension_set":"Askıya alma durumu değişikliği","platform_owner_set":"Platform sahibi atama","platform_owner_remove":"Platform sahibini kaldırma","platform_operator_access_set":"Platform erişimi değişikliği","platform_invoice_upload_prepare":"Fatura yükleme hazırlığı","platform_invoice_publish":"Fatura yayını","center_create":"Merkez oluşturma","center_update":"Merkez güncelleme","center_manager_assign":"Merkez yöneticisi atama","center_manager_revoke":"Merkez yöneticisini kaldırma","center_discipline_set":"Merkez disiplini güncelleme","org_manager_assign":"Organizasyon yöneticisi atama","org_manager_revoke":"Organizasyon yöneticisini kaldırma","manager_self_assign_center":"Yöneticiyi merkeze atama","studio_setup_open":"Stüdyo kurulumu","room_save":"Salon kaydı","availability_save":"Uygunluk kaydı","availability_exception_save":"Uygunluk istisnası kaydı","policy_publish":"Kural sürümü yayını","role_assign":"Rol atama","role_revoke":"Rol kaldırma","permission_set":"Yetki değişikliği","person_create":"Kişi ekleme","person_update":"Kişi bilgisi güncelleme","person_discipline_set":"Kişinin disiplinini güncelleme","person_merge":"Kişi kayıtlarını birleştirme","person_merge_approve":"Kişi birleştirme onayı","student_activate":"Üye aktifleştirme","student_deactivate":"Üye pasifleştirme","class_save":"Ders kaydı","class_assignment_set":"Ders eğitmeni değişikliği","program":"Ders programı değişikliği","session_create":"Seans oluşturma","session_change":"Seans değişikliği","session_capacity_set":"Seans kontenjanı değişikliği","session_cancel":"Seans iptali","session_assignment_set":"Seans eğitmeni değişikliği","replacement_session_create":"Telafi seansı oluşturma","lesson_request_create":"Özel ders talebi","lesson_request_withdraw":"Özel ders talebini geri çekme","lesson_request_reject":"Özel ders talebi reddi","lesson_request_offer_alternative":"Özel ders için saat önerisi","lesson_request_accept_alternative":"Önerilen saatin kabulü","lesson_request_approve":"Özel ders talebi onayı","request_expire":"Talep süresi kontrolü","reservation_create":"Rezervasyon","reservation_cancel":"Rezervasyon iptali","reservation_capacity_override":"Kontenjan üstü rezervasyon","reservation_impact":"Rezervasyon etkisi","waitlist_join":"Bekleme listesine giriş","waitlist_leave":"Bekleme listesinden çıkış","seat_offer_issue":"Yer teklifi","seat_offer_accept":"Yer teklifi kabulü","seat_offer_reject":"Yer teklifi reddi","seat_offer_expire":"Yer teklifi süresi kontrolü","attendance_start":"Yoklama başlatma","attendance_mark":"Yoklama işaretleme","attendance_close":"Yoklama kapatma","attendance_correct":"Yoklama düzeltmesi","attendance_correction_request":"Yoklama düzeltme talebi","attendance_block":"Derse katılım engeli","product_publish":"Paket sürümü yayını","product_state_set":"Paket durumu değişikliği","negcredit_valuation_set":"Eksi hak değeri kaydı","sale":"Satış","sale_terminate":"Satış sonlandırma","sale_refund":"İade","sale_change":"Satış değişikliği","sale_renew":"Paket yenileme","entitlement_extend":"Hak süresi uzatma","credit_adjust":"Hak düzeltmesi","negative_limit_set":"Eksi hak sınırı değişikliği","freeze":"Dondurma","freeze_end":"Dondurmayı sonlandırma","freeze_cancel":"Dondurma iptali","collection_record":"Tahsilat","collection_correct":"Tahsilat düzeltmesi","student_credit_refund":"Üye alacağı iadesi","student_credit_offset":"Üye alacağını borca sayma","debt_adjust":"Borç düzeltmesi","instructor_agreement_publish":"Eğitmen anlaşması yayını","instructor_agreement_accept":"Eğitmen anlaşması kabulü","instructor_offer_send":"Eğitmene ders teklifi","instructor_offer_decide":"Ders teklifi yanıtı","instructor_payment_record":"Hakediş ödemesi kaydı","instructor_payment_correct":"Hakediş ödemesi düzeltmesi","lead_save":"Aday kaydı","lead_convert":"Adayı üyeye dönüştürme","crm_activity_save":"Aday takibi kaydı","trial_offer_create":"Deneme dersi teklifi","trial_registration_confirm":"Deneme dersi kayıt onayı","segment_save":"Segment kaydı","automation_save":"Otomasyon kaydı","automation_run":"Otomasyon çalıştırma","notification_mark_read":"Bildirimi okundu yapma","notifications_read_set":"Bildirim okunma durumu değişikliği","notification_preferences_set":"Bildirim tercihi değişikliği","reminder_schedule":"Hatırlatma planlama","outbox_deliver":"Bildirim gönderimi","report_export_start":"Rapor dışa aktarma","report_build":"Rapor dosyası","import_upload_prepare":"İçe aktarma dosyası hazırlığı","import":"Üye içe aktarma","import_rows_process":"Üye içe aktarma","file_upload_complete":"Dosya yükleme","subscription_upgrade_quote":"Plan yükseltme teklifi","subscription_downgrade_request":"Plan düşürme talebi","subscription_change_cancel":"Plan değişikliği iptali","subscription_period_change_request":"Fatura dönemi değişikliği talebi","subscription_renewal_set":"Abonelik yenileme tercihi","subscription_boundary":"Abonelik dönemi güncelleme","saas_payment_submit":"Abonelik ödemesi bildirimi","saas_payment_verify":"Abonelik ödemesi değerlendirmesi","saas_grace_extend":"Abonelik ek süresi uzatma","event_save":"Etkinlik kaydı","event_publish":"Etkinlik yayını","event_register":"Etkinlik katılım kaydı","event_registration":"Etkinlik katılım kaydı","event_registration_cancel":"Etkinlik katılım kaydı iptali","event_payment_prepare":"Etkinlik ödemesi hazırlığı","event_complete":"Etkinliği tamamlama","event_cancel":"Etkinlik iptali","event_duty_verify":"Etkinlik görevi doğrulama","event_actual_start_record":"Etkinlik başlangıcı kaydı","event_actual_start_correct":"Etkinlik başlangıcı düzeltmesi","event_attendance_mark":"Etkinlik yoklaması işaretleme","event_attendance_close":"Etkinlik yoklaması kapatma","event_attendance_correct":"Etkinlik yoklaması düzeltmesi","document_upload_prepare":"Belge yükleme hazırlığı","document_publication":"Belge sürümü yayını","document_version_publish":"Belge sürümü yayını","document_accept":"Belge kabulü","content_catalog_save":"İçerik kaydı","publication_set":"Yayın ayarı değişikliği","public_application_submit":"Başvuru","public_application_review":"Başvuru değerlendirmesi","privacy_execute":"Gizlilik talebi","discipline_save":"Disiplin kaydı","settlement_request_submit":"Hesaplaşma talebi","settlement_request_withdraw":"Hesaplaşma talebini geri çekme","settlement_request_decide":"Hesaplaşma talebi kararı","settlement_delegation_set":"Hesaplaşma vekâleti değişikliği","settlement_authority_set":"Hesaplaşma yetkisi değişikliği","settings_update":"Ayar değişikliği","settings_reset":"Ayar sıfırlama","calendar_link_create":"Takvim bağlantısı oluşturma","calendar_link_rotate":"Takvim bağlantısı yenileme","calendar_link_revoke":"Takvim bağlantısı iptali","audit_center_export":"Denetim kaydını dışa aktarma","organization_export_start":"Organizasyon verisini dışa aktarma","notification_dispatch_retry":"Bildirimi yeniden gönderme"}'),
('module','{"M01":"Ayarlar","M02":"Ekip","M03":"Üyeler","M04":"Seans","M05":"Yoklama","M06":"Paketler","M07":"Finans","M08":"Hakediş","M09":"Adaylar","M10":"Bildirimler","M11":"Raporlar","M12":"Abonelik","M13":"Etkinlikler","M14":"Belgeler","M17":"Otomasyon","X":"Sistem","SECURITY":"Güvenlik"}'),
('result','{"recorded":"Başarılı","failed":"Başarısız","rejected":"Reddedildi"}'),
('subject','{"events":"Etkinlik","event_registrations":"Etkinlik kaydı","event_payment_preparations":"Etkinlik ödemesi","event_assignments":"Etkinlik görevi","organizations":"Organizasyon","centers":"Merkez","rooms":"Salon","classes":"Ders","class_assignments":"Ders eğitmeni","sessions":"Seans","program_versions":"Ders programı","reservations":"Rezervasyon","waitlist_entries":"Bekleme listesi","seat_offers":"Yer teklifi","lesson_requests":"Özel ders talebi","people":"Kişi","accounts":"Hesap","account_links":"Hesap bağlantısı","invitations":"Davet","role_assignments":"Rol","permission_overrides":"Yetki","center_relationships":"Merkez ilişkisi","merge_approvals":"Kişi birleştirme","disciplines":"Disiplin","center_disciplines":"Merkez disiplini","person_disciplines":"Kişi disiplini","products":"Paket","product_versions":"Paket sürümü","product_drafts":"Paket taslağı","sales":"Satış","entitlement_accounts":"Hak","freezes":"Dondurma","negative_limit_overrides":"Eksi hak sınırı","cash_movements":"Ödeme hareketi","debts":"Borç","debt_adjustments":"Borç düzeltmesi","instructor_agreements":"Eğitmen anlaşması","availability_rules":"Uygunluk","availability_exceptions":"Uygunluk istisnası","leads":"Aday","crm_activities":"Aday takibi","trial_offers":"Deneme dersi teklifi","segments":"Segment","automations":"Otomasyon","automation_runs":"Otomasyon çalışması","notifications":"Bildirim","notification_preferences":"Bildirim tercihi","outbox_jobs":"Arka plan işi","report_jobs":"Rapor dosyası","import_jobs":"İçe aktarma","previews":"Önizleme","policy_versions":"Kural sürümü","document_versions":"Belge sürümü","document_acceptances":"Belge kabulü","documents":"Belge","document_requirements":"Belge gereksinimi","files":"Dosya","attendance_entries":"Yoklama","attendance_closures":"Yoklama kapanışı","instructor_payments":"Eğitmen ödemesi","earnings":"Hakediş","student_credit_movements":"Üye alacağı","entitlement_movements":"Hak hareketi","session_assignments":"Seans görevi","merge_requests":"Kişi birleştirme","request_alternatives":"Alternatif saat","import_rows":"İçe aktarma satırı","person_contacts":"İletişim bilgisi","event_disciplines":"Etkinlik disiplini","room_capacities":"Salon kapasitesi","content_templates":"İçerik","publications":"Yayın sayfası","public_applications":"Başvuru","privacy_requests":"Gizlilik talebi","saas_subscriptions":"Abonelik","saas_quotes":"Abonelik teklifi","saas_change_requests":"Plan değişikliği","saas_payment_verifications":"Abonelik ödemesi"}'),
('field','{"state":"Durum","version":"Sürüm","progress_count":"İşlenen","total_count":"Toplam","starts_at":"Başlangıç","ends_at":"Bitiş","starts_on":"Başlangıç","ends_on":"Bitiş","start_date":"Başlangıç","end_date":"Bitiş","valid_from":"Geçerlilik başlangıcı","valid_until":"Geçerlilik bitişi","effective_at":"Geçerlilik başlangıcı","expires_at":"Son geçerlilik","due_at":"Son tarih","completed_at":"Tamamlanma","occurred_at":"İşlem zamanı","actual_started_at":"Gerçek başlangıç","replaced_starts_at":"Yerine geçtiği seans","requested_start":"İstenen başlangıç","offered_starts_at":"Önerilen saat","accepted_starts_at":"Kabul edilen saat","period_starts_at":"Dönem başlangıcı","period_ends_at":"Dönem bitişi","period_end":"Dönem sonu","grace_until":"Ek süre sonu","freeze_start_date":"Dondurma başlangıcı","freeze_end_date":"Dondurma bitişi","freeze_days":"Dondurma günü","weekdays":"Günler","local_start":"Başlangıç saati","local_end":"Bitiş saati","duration_minutes":"Süre (dakika)","capacity":"Kontenjan","capacity_maximum":"En yüksek kontenjan","format":"Ders türü","room":"Salon","venue":"Mekân","instructor":"Eğitmen","assistant":"Asistan","offered_instructor":"Teklif giden eğitmen","person":"Kişi","assignee":"Sorumlu","merged_person":"Birleştirilen kişi","name":"Ad","discipline":"Disiplin","external_open":"Dışarıdan kayda açık","waitlist_enabled":"Bekleme listesi","duty":"Görev","published":"Yayında","publication":"Yayın","attendance_state":"Yoklama","attendance_result":"Yoklama sonucu","performed":"Görev yapıldı","kind":"Tür","package":"Paket","credits":"Ders hakkı","credit_change":"Hak değişimi","remaining":"Kalan ders","validity_days":"Geçerlilik (gün)","quota_limit":"Kullanım sınırı","quota_period":"Kullanım dönemi","limit_count":"Eksi hak sınırı","entitlement_state":"Ders hakkı","mode":"Kayıt türü","price_minor":"Fiyat","net_minor":"Net tutar","amount_minor":"Tutar","remaining_minor":"Kalan borç","student_credit_minor":"Üye alacağı","settled_debt_minor":"Kapanan borç","credit_added_minor":"Üye alacağına eklenen","debt_reduction_minor":"Borçtan düşülen","refund_minor":"İade tutarı","payment_method":"Yöntem","correction":"Düzeltme","model":"Hakediş türü","rate_minor":"Ücret","rate_bps":"Oran","stage":"Aşama","source":"Kaynak","trigger":"Tetikleyici","automation_action":"Eylem","automation_command":"Yapılan","decision":"Karar","accepted":"Onaylandı","granted":"Yetki","outcome":"Takip sonucu","version_label":"Sürüm","document":"Belge","renewed_acceptance":"Yeniden kabul istenir","required_for":"Zorunlu olduğu işlem","acceptance_context":"Kabul edildiği işlem","mandatory":"Organizasyonda zorunlu","channel":"Kanal","language":"Dil","location":"Konum","timezone":"Saat dilimi","role":"Rol","report_kind":"Rapor","plan":"Plan","plan_period":"Ödeme dönemi","cancel_at_period_end":"Dönem sonunda iptal","platform_suspended":"Askıya alındı","change_kind":"Değişen","policy_key":"Kural","value":"Değer","opens_minutes_before":"Açılış (dakika önce)","closes_minutes_before":"Kapanış (dakika önce)","manager_exception":"Yönetici istisnası","cutoff_minutes":"İptal sınırı (dakika)","before_cutoff":"Sınırdan önce iptal","after_cutoff":"Sınırdan sonra iptal","no_show":"Gelmedi","effect":"Hak etkisi","person.display_name":"Ad soyad","person.contacts":"İletişim bilgisi","description":"Açıklama","address":"Adres","contact_phone":"Telefon","contact_email":"İletişim e-postası","billing_name":"Fatura unvanı","billing_address":"Fatura adresi","billing_email":"Fatura e-postası","map_url":"Harita bağlantısı","directions":"Yol tarifi","website_url":"Web sitesi","theme_package_id":"Tema paketi","font_package_id":"Yazı tipi paketi","primary_color":"Ana renk","secondary_color":"İkinci renk","accent_color":"Vurgu rengi","program_duration_minutes":"Varsayılan program süresi (dakika)","public_profile_enabled":"Ziyaretçi profili görünür","public_fields":"Ziyaretçi sayfasındaki bilgiler","public_hours":"Ziyaretçi sayfasındaki saatler","public_application_form":"Başvuru formu","public_page":"Ziyaretçi sayfası","lesson_reminders_enabled":"Ders hatırlatması","lesson_reminder_hours":"Ders hatırlatma zamanı (saat önce)","package_reminders_enabled":"Paket bitişi hatırlatması","package_reminder_days":"Paket hatırlatma zamanı (gün önce)","payment_reminders_enabled":"Ödeme hatırlatması","payment_reminder_days":"Ödeme hatırlatma zamanı (gün önce)","reminder_center_overrides_enabled":"Merkezler hatırlatmayı değiştirebilir","personal_negative_limits_enabled":"Kişiye özel eksi hak sınırı","work_calendar":"Çalışma takvimi","work_calendar_exceptions_enabled":"Çalışma takvimi istisnaları","regional_defaults":"Bölge ve dil varsayılanları","security_policy":"Güvenlik kuralları","report_templates":"Rapor şablonları","import_templates":"İçe aktarma şablonları","availability_templates":"Uygunluk şablonları","package_templates":"Paket şablonları","agreement_templates":"Eğitmen anlaşması şablonları","permission_templates":"Yetki şablonları","program_templates":"Program şablonları","event_templates":"Etkinlik şablonları","collection_templates":"Tahsilat şablonları","crm_templates":"Aday şablonları","automation_templates":"Otomasyon şablonları","crm_pipeline":"Aday aşamaları","crm_local_tags":"Aday etiketleri","application_form_rules":"Başvuru formu kuralları","sharing_notices":"Paylaşım bildirimleri","allow_center_sharing_restrictions":"Merkezler paylaşımı kısıtlayabilir","sharing_restrictions":"Paylaşım kısıtlamaları","display_name":"Ad soyad","given_name":"Ad","family_name":"Soyad","deletion_state":"Hesap silme","purpose":"Amaç","enabled":"Açık","emails_queued":"Yeniden gönderilen e-posta"}'),
('error','{"TEMPORARY_FAILURE":"Geçici bir sorun oluştu","SERVICE_UNAVAILABLE":"Sağlayıcı yanıt vermedi","PLAN_LIMIT_REACHED":"Plan sınırına ulaşıldı","POLICY_NOT_CONFIGURED":"Gerekli kural tanımlı değil","RESULT_NOT_CONFIRMED":"Sonuç doğrulanamadı","RESOURCE_CONFLICT":"Çakışma var","AUTH_REQUIRED":"Oturum gerekli","SESSION_REVOKED":"Oturum kapatılmış","FORBIDDEN":"Bu işlem için yetkisi yok","NOT_FOUND":"Kayıt bulunamadı","VALIDATION_FAILED":"Girilen bilgiler geçerli değil","CLIENT_UPDATE_REQUIRED":"Uygulamanın güncellenmesi gerekli","PLAN_FEATURE_UNAVAILABLE":"Mevcut planda kullanılamıyor","BILLING_OPERATION_RESTRICTED":"Aboneliğin durumu izin vermiyor","CAPACITY_FULL":"Kontenjan dolu","RESERVATION_EXISTS":"Rezervasyon zaten var","ENTITLEMENT_UNAVAILABLE":"Uygun hak yok","CREDIT_LIMIT_EXCEEDED":"Hak sınırı aşıldı","QUOTA_EXCEEDED":"Kullanım sınırı aşıldı","CLASS_ACCESS_DENIED":"Derse erişimi yok","DOCUMENT_REQUIRED":"Belge kabulü gerekli","ATTENDANCE_INCOMPLETE":"Yoklama eksik","ATTENDANCE_CLOSED":"Yoklama kapalı","ASSISTANT_PARTICIPANT_CONFLICT":"Kişi bu seansta hem asistan hem katılımcı","OPEN_OPERATIONS_EXIST":"Tamamlanmamış işlem var","VERSION_CONFLICT":"Kayıt bu arada değişti","PREVIEW_STALE":"Önizleme güncelliğini yitirdi","APPROVAL_REQUIRED":"Onay gerekli","ACCOUNT_LINK_CONFLICT":"Hesap başka bir kayda bağlı","OWNER_TRANSFER_REQUIRED":"Önce sahiplik devredilmeli","INVALID_STATE_TRANSITION":"Kaydın durumu bu işleme uygun değil","INVITATION_UNAVAILABLE":"Davet geçerli değil","OFFER_UNAVAILABLE":"Teklif geçerli değil","INSUFFICIENT_STUDENT_CREDIT":"Üye alacağı yetersiz","CURRENCY_MISMATCH":"Para birimi uyuşmuyor","IDEMPOTENCY_PAYLOAD_MISMATCH":"Aynı istek farklı bilgiyle gönderildi","OPERATION_IN_PROGRESS":"İşlem zaten sürüyor","OPERATION_RESULT_EXPIRED":"İşlem sonucunun süresi doldu","RATE_LIMITED":"Çok sık denendi","BOT_VERIFICATION_FAILED":"Güvenlik doğrulaması başarısız","INTEGRITY_VIOLATION":"Kayıt bütünlüğü sağlanamadı","ACCOUNT_ALREADY_LINKED":"Hesap zaten bağlı","ACCOUNT_LINK_REQUIRED":"Hesap bağlantısı gerekli","SUBSCRIPTION_NOT_STARTED":"Abonelik başlamadı","PARTICIPATION_BLOCKED":"Katılım engelli","DEBT_BOOKING_BLOCKED":"Açık borç rezervasyonu engelliyor"}'),
('state','{"active":"Aktif","inactive":"Pasif","open":"Açık","closed":"Kapalı","draft":"Taslak","published":"Yayında","approved":"Onaylandı","rejected":"Reddedildi","accepted":"Kabul edildi","revoked":"Kaldırıldı","planned":"Planlandı","occurred":"Yapıldı","cancelled":"İptal edildi","completed":"Tamamlandı","expired":"Süresi doldu","terminated":"Sonlandırıldı","suspended":"Askıya alındı","scheduled":"Planlandı","ended":"Sona erdi","pending":"Bekliyor","withdrawn":"Geri çekildi","superseded":"Yerini yenisi aldı","declined":"Reddedildi","waiting":"Bekliyor","offered":"Teklif edildi","left":"Ayrıldı","fulfilled":"Karşılandı","alternative_offered":"Alternatif saat önerildi","converted":"Üyeye dönüştü","archived":"Arşivlendi","grace":"Ek süre","pending_payment":"Ödeme bekliyor","prepared":"Hazırlandı","registered":"Kaydedildi","capacity_closed":"Kontenjan doldu","event_cancelled":"Etkinlik iptal edildi","deletion_pending":"Silinmeyi bekliyor","deleted":"Silindi","merged":"Birleştirildi","linked":"Bağlandı","unlinked":"Bağlantı kaldırıldı","reviewed":"İncelendi","requested":"İstendi","applied":"Uygulandı","running":"Sürüyor","retry_wait":"Yeniden denenecek","succeeded":"Tamamlandı","failed":"Başarısız","partial":"Kısmen tamamlandı","result_expired":"Tamamlandı","in_progress":"Sürüyor"}'),
('event','{"session_labelled":"Oturum etiketi değişti","session_revoked":"Oturum kapatıldı","other_sessions_revoked":"Diğer oturumlar kapatıldı","totp_enabled":"Doğrulama uygulaması etkinleştirildi","totp_disabled":"Doğrulama uygulaması kaldırıldı","email_changed":"E-posta değişti","phone_changed":"Telefon değişti","identity_linked":"Giriş kimliği bağlandı","identity_unlinked":"Giriş kimliği kaldırıldı","signed_in":"Giriş"}'),
('actor','{"system":"Sistem","deleted":"Silinmiş kullanıcı"}'),
('value:attendance_state','{"open":"Açık","closed":"Kapalı"}'),
('value:entitlement_state','{"reserved":"Ayrıldı","consumed":"Kullanıldı","released":"Geri verildi"}'),
('value:format','{"group":"Grup","private":"Özel"}'),
('value:publication','{"draft":"Taslak","published":"Yayında"}'),
('value:kind','{"student":"Üye","instructor":"Eğitmen","contact":"Temas veya not","followup":"Takip","outcome":"Sonuç","payment":"Ödeme","offset":"Mahsup","correction":"Düzeltme"}'),
('value:quota_period','{"week":"Haftalık","month":"Aylık"}'),
('value:correction','{"cancel":"Tahsilat iptali","change_method":"Yöntem değişikliği","increase":"Artırma","decrease":"Azaltma"}'),
('value:change_kind','{"credit_adjust":"Hak düzeltmesi","entitlement_extend":"Süre uzatma","negative_limit":"Eksi hak sınırı","policy":"Kural"}'),
('value:decision','{"accept":"Kabul","accepted":"Kabul","approve":"Onay","decline":"Ret","declined":"Ret","reject":"Ret","merge":"Birleştir","not_duplicate":"Aynı kişi değil","match_existing":"Mevcut kişiyle eşleştir","create_candidate":"Yeni aday oluştur","close":"Başvuruyu kapat","assign_center":"Merkeze yönlendir"}'),
('value:stage','{"new":"Yeni","contacted":"İletişime geçildi","scheduled":"Görüşme/deneme planlandı","considering":"Değerlendiriyor","won":"Kazanıldı","lost":"Kaybedildi"}'),
('value:source','{"manual":"Elle kayıt","phone":"Telefon","whatsapp":"WhatsApp","center":"Merkez","public":"Ziyaretçi sayfası","public_application":"Başvuru formu"}'),
('value:automation_action','{"send_reminder":"Bildirim gönder","create_followup":"Takip görevi oluştur"}'),
('value:automation_command','{"save":"Kaydedildi","delete":"Silindi","run_now":"Şimdi çalıştırıldı","retry":"Yeniden denendi"}'),
('value:channel','{"email":"E-posta","in_app":"Uygulama içi","document":"Belge","report":"Rapor"}'),
('value:language','{"tr":"Türkçe","en":"İngilizce"}'),
('value:policy_effect','{"release":"Hak iade edilir","consume":"Hak düşülür"}'),
('value:role','{"owner":"Stüdyo sahibi","org_manager":"Organizasyon yöneticisi","center_manager":"Merkez yöneticisi","staff":"Personel","instructor":"Eğitmen","assistant":"Asistan","student":"Öğrenci"}'),
('value:duty','{"owner":"Stüdyo sahibi","org_manager":"Organizasyon yöneticisi","center_manager":"Merkez yöneticisi","staff":"Personel","instructor":"Eğitmen","assistant":"Asistan","student":"Öğrenci"}'),
('value:attendance_result','{"unmarked":"İşaretlenmedi","attended":"Geldi","no_show":"Gelmedi","blocked":"Katılımı engelli"}'),
('value:required_for','{"sale":"Satış","reservation":"Rezervasyon","attendance":"Yoklama","event_registration":"Etkinlik kaydı"}'),
('value:acceptance_context','{"sale":"Satış","reservation":"Rezervasyon","attendance":"Yoklama","event_registration":"Etkinlik kaydı"}'),
('value:model','{"percentage":"Yüzde","session_fixed":"Seans başı","per_person":"Kişi başı","fixed_plus_person":"Sabit ve kişi başı","explicit_mixed":"Karma"}'),
('value:mode','{"priority":"Öncelikli kayıt","flexible":"Esnek kayıt"}'),
('value:trigger','{"entitlement_expiring":"Paketin süresi yaklaşınca","student_inactive":"Üye etkin değilken","lead_followup_due":"CRM takip zamanı gelince","pending_request":"Ders talebi bekleyince","unclosed_attendance":"Yoklama kapanmayınca","segment_entry":"Segmente girdiğinde","weekly":"Segmentteyken, haftada en çok bir kez"}'),
('value:plan','{"starter":"Starter","pro":"Pro","business":"Business"}'),
('value:plan_period','{"monthly":"Aylık","yearly":"Yıllık"}'),
('value:policy_key','{"student_cancel_private":"Özel ders iptali","student_cancel_group":"Grup dersi iptali","reservation_window":"Rezervasyon penceresi","attendance_window":"Yoklama penceresi","request_window":"Talep penceresi","negative_default":"Varsayılan negatif hak","negative_upper":"Negatif hak üst sınırı","debt_booking":"Borçta rezervasyon engeli","debt_participation":"Borçta katılım engeli","freeze_default":"Varsayılan dondurma","waitlist_offer_minutes":"Bekleme listesi teklif süresi","class_reminder_hours":"Ders hatırlatma politikası","entitlement_reminder_days":"Hak hatırlatma politikası","trial_repeat_limit":"Deneme tekrar sınırı","inactive_student_days":"Pasif öğrenci süresi","participation_block_credit":"Engellenen katılımda hak","negative_valuation":"Negatif hak değerlemesi","mandatory_document":"Zorunlu belgeler","sensitive_money_upper":"Hassas para işlemi sınırı","sensitive_credit_upper":"Hassas hak işlemi sınırı","sale_discount_percent_upper":"Satış indirimi yüzde sınırı"}'),
('value:payment_method','{"cash":"Nakit","bank_transfer":"Havale","card_pos":"Kart / POS"}'),
('value:purpose','{"transactional":"Ders ve etkinlik bildirimi","reminder":"Hatırlatma"}'),
('value:report_kind','{"audit_log":"Denetim kaydı","organization_data":"Organizasyon verisi"}'),
('export','{"student":"Üye","staff":"Ekip","instructor":"Eğitmen","candidate":"Aday","priority":"Öncelikli","flexible":"Esnek","collection":"Tahsilat","refund":"İade","correction_in":"Düzeltme (artış)","correction_out":"Düzeltme (azalış)","surplus_add":"Fazla ödeme","refund_claim_add":"İade alacağı","offset_subtract":"Borca mahsup","refund_subtract":"İade edilen","reverse":"Geri alma","correction_subtract":"Düzeltme (azalış)","increase":"Artış","decrease":"Azalış","unmarked":"İşaretlenmedi","attended":"Katıldı","no_show":"Gelmedi","blocked":"Engellendi","settled":"Kapandı","group":"Grup","private":"Özel"}')
) l(kind,labels) cross join lateral jsonb_each_text(l.labels::jsonb) e;
create function private.export_label(p_kind text,p_code text) returns text language sql stable set search_path='' as $$
 select coalesce((select l.label from private.audit_export_labels l where l.kind=p_kind and l.code=p_code),p_code)
$$;
create function private.audit_action_label(p_action text) returns text language sql stable set search_path='' as $$
 select case when p_action like '%\_v1' then private.export_label('action',regexp_replace(p_action,'(_preview|_apply)?_v[0-9]+$','')) else private.export_label('event',p_action) end
$$;

alter table core.report_jobs drop constraint report_jobs_report_kind_check;
alter table core.report_jobs add constraint report_jobs_report_kind_check check(report_kind in ('collections_debts','lesson_attendance','renewal','occupancy','resource_usage','earnings','crm_conversion','cross_center_usage','sales','session_metrics','collection_breakdown','instructor_balances','audit_log','organization_data'));

-- The file is a stored zip archive: PostgreSQL has no deflate.
create function private.crc32(b bytea) returns bigint language plpgsql immutable strict set search_path='' as $$
declare t bigint[];c bigint;
begin
 for i in 0..255 loop c:=i;for j in 1..8 loop c:=case when c&1=1 then (c>>1)#3988292384 else c>>1 end;end loop;t[i]:=c;end loop;
 c:=4294967295;
 for i in 0..octet_length(b)-1 loop c:=(c>>8)#t[((c#get_byte(b,i))&255)::int];end loop;
 return c#4294967295;
end$$;
create function private.little_endian(v bigint,n int) returns bytea language sql immutable strict set search_path='' as $$
 select string_agg(set_byte('\x00'::bytea,0,((v>>(8*i))&255)::int),''::bytea order by i) from generate_series(0,n-1) i
$$;
create function private.stored_zip(p_names text[],p_bodies bytea[],p_at timestamptz) returns bytea language plpgsql stable strict set search_path='' as $$
declare parts bytea[]:='{}';central bytea[]:='{}';place bigint:=0;head bytea;t timestamp:=p_at at time zone 'UTC';stamp bytea;body bytea;directory bytea;
begin
 stamp:=private.little_endian((extract(hour from t)::int<<11)|(extract(minute from t)::int<<5)|(extract(second from t)::int/2),2)
  ||private.little_endian(((extract(year from t)::int-1980)<<9)|(extract(month from t)::int<<5)|extract(day from t)::int,2);
 for n in 1..cardinality(p_names) loop
  body:=p_bodies[n];
  -- Version, UTF-8 names, stored, time, checksum, both sizes, name length, no extra field.
  head:=private.little_endian(20,2)||private.little_endian(2048,2)||private.little_endian(0,2)||stamp||private.little_endian(private.crc32(body),4)
   ||private.little_endian(octet_length(body),4)||private.little_endian(octet_length(body),4)||private.little_endian(octet_length(convert_to(p_names[n],'UTF8')),2)||private.little_endian(0,2);
  parts:=parts||(private.little_endian(67324752,4)||head||convert_to(p_names[n],'UTF8')||body);
  central:=central||(private.little_endian(33639248,4)||private.little_endian(20,2)||head||private.little_endian(0,2)||private.little_endian(0,2)||private.little_endian(0,2)||private.little_endian(0,4)||private.little_endian(place,4)||convert_to(p_names[n],'UTF8'));
  place:=place+octet_length(parts[n]);
 end loop;
 select string_agg(x,''::bytea order by k) into directory from unnest(central) with ordinality z(x,k);
 return (select string_agg(x,''::bytea order by k) from unnest(parts) with ordinality z(x,k))||directory
  ||private.little_endian(101010256,4)||private.little_endian(0,4)||private.little_endian(cardinality(p_names),2)||private.little_endian(cardinality(p_names),2)
  ||private.little_endian(octet_length(directory),4)||private.little_endian(place,4)||private.little_endian(0,2);
end$$;

create function private.export_money(p_minor bigint,p_currency text) returns text language sql immutable set search_path='' as $$
 select case when p_minor is not null then trim(to_char(p_minor/(10::numeric^d),'FM999999999999999990'||case when d>0 then '.'||repeat('0',d) else '' end)) end
 from (select case when p_currency in ('JPY','KRW','CLP','VND','ISK','XAF','XOF','PYG','UGX','RWF') then 0 when p_currency in ('KWD','BHD','JOD','OMR','TND','LYD','IQD') then 3 else 2 end d) e
$$;
create function private.export_time(p_at timestamptz,p_zone text) returns text language sql stable set search_path='' as $$select to_char(p_at at time zone p_zone,'YYYY-MM-DD HH24:MI')$$;
create function private.export_csv(p_header text[],p_rows jsonb) returns bytea language sql immutable set search_path='' as $$
 -- The mark tells spreadsheet programs that the text is UTF-8.
 select '\xefbbbf'::bytea||convert_to((select string_agg(private.p06_csv_cell(h),',' order by n) from unnest(p_header) with ordinality z(h,n))||E'\r\n'
  ||coalesce((select string_agg(l.line,E'\r\n' order by n)||E'\r\n' from jsonb_array_elements(p_rows) with ordinality r(x,n)
   cross join lateral (select string_agg(private.p06_csv_cell(v),',' order by k) line from jsonb_array_elements_text(r.x) with ordinality c(v,k)) l),''),'UTF8')
$$;

-- Everything an owner needs to leave with: members, finance and the calendar.
create function private.organization_export_archive(p_org uuid,p_at timestamptz,p_limit bigint) returns table(body bytea,row_count bigint)
 language plpgsql stable set search_path='' as $$
declare names text[]:='{}';bodies bytea[]:='{}';heads text[];rows jsonb;n bigint:=0;size bigint:=0;part text;
begin
 foreach part in array array['uyeler','satislar','borclar','kasa-hareketleri','uye-alacaklari','egitmen-odemeleri','seanslar','rezervasyonlar','etkinlikler','etkinlik-kayitlari'] loop
  case part
  when 'uyeler' then
   heads:=array['Kişi no','Üye no','Ad soyad','Ad','Soyad','E-posta','Telefon','Merkezler','Üyelik','Kayıt zamanı (UTC)'];
   select jsonb_agg(jsonb_build_array(p.id,private.subscriber_number(p_org,p.id),p.display_name,p.given_name,p.family_name,k.email,k.phone,m.centers,m.state,private.export_time(p.created_at,'UTC')) order by p.created_at,p.id) into rows
   from core.people p join lateral (select string_agg(distinct c.name,'; ') centers,private.export_label('state',case when bool_or(x.state='active') then 'active' else 'inactive' end) state
     from core.center_relationships x join core.centers c on c.org_id=x.org_id and c.id=x.center_id where x.org_id=p_org and x.kind='student' and private.p07_person_root(p_org,x.person_id)=p.id having count(*)>0) m on true
   cross join lateral (select string_agg(distinct x.value,'; ') filter(where x.kind='email') email,string_agg(distinct x.value,'; ') filter(where x.kind='phone') phone from core.person_contacts x where x.org_id=p_org and x.person_id=p.id) k
   where p.org_id=p_org and p.state='active';
  when 'satislar' then
   heads:=array['Satış no','Merkez','Kişi no','Kişi','Paket','Net tutar','Para birimi','Başlangıç','Bitiş','Durum','Satış zamanı'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.person_id,p.display_name,v.published_name,private.export_money(x.net_minor,x.currency),x.currency,private.export_time(x.valid_from,c.timezone),private.export_time(x.valid_until,c.timezone),private.export_label('state',x.state),private.export_time(x.created_at,c.timezone)) order by x.created_at,x.id) into rows
   from core.sales x join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id left join core.product_versions v on v.org_id=x.org_id and v.id=x.product_version_id where x.org_id=p_org;
  when 'borclar' then
   heads:=array['Borç no','Merkez','Kişi no','Kişi','Satış no','Etkinlik kaydı no','Tutar','Para birimi','Son tarih','Durum','Oluşma zamanı'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.person_id,p.display_name,x.sale_id,x.event_registration_id,private.export_money(x.amount_minor,x.currency),x.currency,private.export_time(x.due_at,c.timezone),private.export_label('export',case x.state when 'open' then 'Açık' else x.state end),private.export_time(x.created_at,c.timezone)) order by x.created_at,x.id) into rows
   from core.debts x join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id where x.org_id=p_org;
  when 'kasa-hareketleri' then
   heads:=array['Hareket no','Merkez','Kişi no','Kişi','Tür','Tutar','Para birimi','Yöntem','Düzelttiği hareket no','Gerekçe','Zaman'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.person_id,p.display_name,private.export_label('export',x.kind),private.export_money(x.amount_minor,x.currency),x.currency,private.export_label('value:payment_method',x.payment->>'method'),x.previous_id,x.reason,private.export_time(x.occurred_at,c.timezone)) order by x.occurred_at,x.id) into rows
   from core.cash_movements x join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id where x.org_id=p_org;
  when 'uye-alacaklari' then
   heads:=array['Hareket no','Merkez','Kişi no','Kişi','Tür','Tutar','Para birimi','Zaman'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.person_id,p.display_name,private.export_label('export',x.kind),private.export_money(x.amount_minor,x.currency),x.currency,private.export_time(x.created_at,c.timezone)) order by x.created_at,x.id) into rows
   from core.student_credit_movements x join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id where x.org_id=p_org;
  when 'egitmen-odemeleri' then
   heads:=array['Ödeme no','Merkez','Kişi no','Eğitmen','Yön','Tutar','Para birimi','Yöntem','Gerekçe','Zaman'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.person_id,p.display_name,private.export_label('export',x.direction),private.export_money(x.amount_minor,x.currency),x.currency,private.export_label('value:payment_method',x.payment_details->>'method'),x.reason,private.export_time(x.occurred_at,c.timezone)) order by x.occurred_at,x.id) into rows
   from core.instructor_payments x join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id where x.org_id=p_org;
  when 'seanslar' then
   heads:=array['Seans no','Merkez','Ders','Disiplin','Tür','Başlangıç','Bitiş','Eğitmenler','Kontenjan','Durum','Yoklama'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,k.name,d.name,private.export_label('export',x.format),private.export_time(x.starts_at,c.timezone),private.export_time(x.ends_at,c.timezone),
     (select string_agg(distinct i.display_name,'; ') from core.session_assignments a join core.people i on i.org_id=a.org_id and i.id=a.person_id where a.org_id=p_org and a.session_id=x.id and a.duty='instructor'),
     x.nominal,private.export_label('state',x.state),private.export_label('state',x.attendance_state)) order by x.starts_at,x.id) into rows
   from core.sessions x join core.centers c on c.org_id=x.org_id and c.id=x.center_id left join core.classes k on k.org_id=x.org_id and k.id=x.class_id left join core.disciplines d on d.org_id=x.org_id and d.id=x.discipline_id where x.org_id=p_org;
  when 'rezervasyonlar' then
   heads:=array['Rezervasyon no','Merkez','Seans no','Seans başlangıcı','Kişi no','Kişi','Kayıt türü','Durum','Yoklama sonucu','Oluşma zamanı'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.session_id,private.export_time(s.starts_at,c.timezone),x.person_id,p.display_name,private.export_label('export',x.mode),private.export_label('state',x.state),
     (select private.export_label('export',a.result) from core.attendance_entries a where a.org_id=p_org and a.reservation_id=x.id order by a.created_at desc,a.id desc limit 1),private.export_time(x.created_at,c.timezone)) order by x.created_at,x.id) into rows
   from core.reservations x join core.sessions s on s.org_id=x.org_id and s.id=x.session_id join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id where x.org_id=p_org;
  when 'etkinlikler' then
   heads:=array['Etkinlik no','Merkez','Ad','Başlangıç','Bitiş','Kontenjan','Durum','Yoklama'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.name,private.export_time(x.starts_at,x.timezone),private.export_time(x.ends_at,x.timezone),x.nominal,private.export_label('state',x.state),private.export_label('state',x.attendance_state)) order by x.starts_at,x.id) into rows
   from core.events x join core.centers c on c.org_id=x.org_id and c.id=x.center_id where x.org_id=p_org;
  else
   heads:=array['Kayıt no','Merkez','Etkinlik no','Etkinlik','Kişi no','Kişi','Tutar','Para birimi','Durum','Yoklama sonucu','Kayıt zamanı'];
   select jsonb_agg(jsonb_build_array(x.id,c.name,x.event_id,e.name,x.person_id,p.display_name,private.export_money(x.amount_minor,x.currency),x.currency,private.export_label('state',x.state),private.export_label('export',x.attendance_result),private.export_time(x.created_at,c.timezone)) order by x.created_at,x.id) into rows
   from core.event_registrations x join core.events e on e.org_id=x.org_id and e.id=x.event_id join core.centers c on c.org_id=x.org_id and c.id=x.center_id join core.people p on p.org_id=x.org_id and p.id=x.person_id where x.org_id=p_org;
  end case;
  names:=names||(part||'.csv');bodies:=bodies||private.export_csv(heads,coalesce(rows,'[]'));n:=n+jsonb_array_length(coalesce(rows,'[]'));size:=size+octet_length(bodies[cardinality(bodies)]);
  if size>p_limit then perform private.fail_plan_limit('max_export_bytes',size,p_limit);end if;
 end loop;
 body:=private.stored_zip(names,bodies,p_at);row_count:=n;return next;
end$$;

drop function private.audit_changes_text(jsonb);
create function private.audit_code_label(p_field text,p_code text) returns text language sql stable set search_path='' as $$
 select l.label from private.audit_export_labels l where l.code=p_code and (l.kind=case when p_field in ('before_cutoff','after_cutoff','no_show','package_usage','effect') then 'value:policy_effect' else 'value:'||p_field end or l.kind='state' and p_field like '%state') order by l.kind='state' limit 1
$$;
create function private.audit_value_label(p_field text,p_value jsonb,p_zone text,p_currency text) returns text language sql stable set search_path='' as $$
 select case jsonb_typeof(p_value) when 'boolean' then case when p_value='true' then 'Evet' else 'Hayır' end when 'null' then null
  when 'array' then (select string_agg(private.audit_value_label(p_field,x,p_zone,p_currency),', ' order by n) from jsonb_array_elements(p_value) with ordinality z(x,n))
  else case when p_field like '%\_minor' and p_value#>>'{}' ~ '^-?[0-9]{1,18}$' then private.export_money((p_value#>>'{}')::bigint,p_currency)
   when p_value#>>'{}' ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' and pg_input_is_valid(p_value#>>'{}','timestamp with time zone') then private.export_time((p_value#>>'{}')::timestamptz,p_zone)
   when p_field='weekdays' and p_value#>>'{}' ~ '^[1-7](, ?[1-7])*$' then (select string_agg((array['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'])[btrim(d)::int],', ' order by n) from unnest(string_to_array(p_value#>>'{}',',')) with ordinality z(d,n))
   -- A comma separated list is named only when each of its parts is known.
   else coalesce(private.audit_code_label(p_field,p_value#>>'{}'),(select case when bool_and(x.label is not null) then string_agg(x.label,', ' order by x.n) end from (select n,private.audit_code_label(p_field,btrim(d)) label from unnest(string_to_array(p_value#>>'{}',',')) with ordinality z(d,n)) x),p_value#>>'{}') end end
$$;
create function private.audit_changes_text(p_changes jsonb,p_zone text,p_currency text) returns text language sql stable set search_path='' as $$
 select string_agg(private.export_label('field',c.field)||coalesce(' ('||c.label||')','')||case when c.new_value is null and c.old_value is null then ''
  when c.old_value is null then ': '||c.new_value else ': '||c.old_value||' → '||coalesce(c.new_value,'') end,'; ' order by c.n)
 from (select n,f.field,x->>'label' label,private.audit_value_label(f.field,x->'old_value',p_zone,p_currency) old_value,private.audit_value_label(f.field,x->'new_value',p_zone,p_currency) new_value
  from jsonb_array_elements(coalesce(nullif(p_changes,'null'),'[]')) with ordinality z(x,n)
  -- A rule names its parts by path; the last part is the field.
  cross join lateral (select case when x->>'field' like 'value.%' then regexp_replace(x->>'field','^.*\.','') else x->>'field' end field) f) c
$$;
create or replace function private.audit_center_csv(items jsonb,p_org uuid,p_center uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare csv bytea;byte_limit bigint:=private.export_byte_limit(p_org);zone text;
begin
 select c.timezone into zone from core.centers c where c.org_id=p_org and c.id=p_center;
 -- Device, location, address and contact values are never written.
 select private.export_csv(array['Kayıt no','Zaman','Modül','İşlem','İşlemi yapan','Konu türü','Konu no','Konu','Sonuç','İşlem durumu','Kişi','Gerekçe','Kayıt kodu','Değişiklikler','Hata'],
  coalesce(jsonb_agg(jsonb_build_array(x->>'id',to_char((x->>'created_at')::timestamptz at time zone zone,'YYYY-MM-DD HH24:MI:SS'),private.export_label('module',x->>'module'),private.audit_action_label(x->>'action'),
   case x->>'actor_state' when 'system' then private.export_label('actor','system') when 'deleted' then private.export_label('actor','deleted') else x->>'actor_display' end,
   private.export_label('subject',x#>>'{subject,type}'),x#>>'{subject,id}',case when x#>>'{subject,type}'='report_jobs' then private.export_label('value:report_kind',x->>'subject_title') else x->>'subject_title' end,
   private.export_label('result',x->>'result'),private.export_label('state',x->>'operation_state'),x->>'subject_person_display',x->>'reason',x->>'record_code',private.audit_changes_text(x#>'{diff,changes}',zone,coalesce(x#>>'{amount,currency}',(select c->>'new_value' from jsonb_array_elements(case when jsonb_typeof(x#>'{diff,changes}')='array' then x#>'{diff,changes}' else '[]' end) c where c->>'field'='currency' limit 1))),private.export_label('error',x->>'error_code')) order by n),'[]')) into csv
 from jsonb_array_elements(items) with ordinality visible(x,n);
 if octet_length(csv)>byte_limit then perform private.fail_plan_limit('max_export_bytes',octet_length(csv),byte_limit);end if;
 return jsonb_build_object('body',encode(csv,'base64'),'row_count',jsonb_array_length(items));
end$$;
-- 16 MiB is what one download can carry; a configured lower limit still applies.
create function private.export_byte_limit(p_org uuid) returns bigint language sql stable set search_path='' as $$
 select least(coalesce((select c.max_export_bytes from private.p06_configuration c where c.org_id=p_org),16777216),16777216)
$$;

create function private.work_export_kind(p_request jsonb) returns text language sql immutable set search_path='' as $$
 select case when p_request->>'report' in ('audit_log','organization_data') then p_request->>'report' end
$$;
create function private.work_export_scope(p_request jsonb,p_org uuid,p_center uuid,p_actor uuid) returns uuid[] language plpgsql stable set search_path='' as $$
begin
 if p_request->>'report'='organization_data' then
  if p_center is not null or not exists(select 1 from core.organizations o where o.id=p_org and o.owner_person_id=p_actor) then perform private.fail('FORBIDDEN');end if;
  return '{}';
 end if;
 if p_center is null then perform private.fail('VALIDATION_FAILED');end if;
 perform private.require_feature(p_org,'F33');perform private.assert_center(p_org,p_center);
 if not private.is_org_reader(p_org,p_actor) and not private.is_manager(p_org,p_actor,p_center) and not (private.p06_granted(p_org,p_actor,p_center,'report.read') and private.p06_granted(p_org,p_actor,p_center,'report.export')) then perform private.fail('FORBIDDEN');end if;
 return array[p_center];
end$$;
create function private.work_export_start(p_kind text,r jsonb,p_org uuid,p_center uuid,p_actor uuid,p_account uuid,p_job uuid) returns jsonb language plpgsql set search_path='' as $$
declare request jsonb;centers uuid[];
begin
 if r?'interval' and (r#>>'{interval,starts_at}')::timestamptz>=(r#>>'{interval,ends_at}')::timestamptz then perform private.fail('VALIDATION_FAILED');end if;
 if r?'query_actions' and (r->>'query' is null or jsonb_typeof(r->'query_actions')<>'array') or r?'result' and r->>'result'<>'recorded' or r?'outcome' and r->>'outcome' not in ('recorded','rejected','failed','all') then perform private.fail('VALIDATION_FAILED');end if;
 request:=jsonb_build_object('client_api_version',r->'client_api_version','request_id',r->'request_id','org_id',p_org,'operation_key',r->'operation_key','report',p_kind,
  'filters',case when p_kind='audit_log' then r-array['client_api_version','request_id','org_id','center_id','operation_key'] else '{}' end)
  ||case when p_center is not null then jsonb_build_object('center_id',p_center) else '{}' end;
 centers:=private.work_export_scope(request,p_org,p_center,p_actor);
 return private.p06_enqueue_report(request,p_org,p_center,p_actor,p_account,p_job,centers,null);
end$$;
-- The file holds what the filters listed when the export was asked for.
create function private.work_export_build(c private.p06_jobs) returns table(body bytea,mime text,row_count bigint) language plpgsql set search_path='' as $$
declare asked timestamptz;filters jsonb:=c.request->'filters';made jsonb;
begin
 perform private.work_export_scope(c.request,c.org_id,c.center_id,c.person_id);
 select j.created_at into asked from core.report_jobs j where j.org_id=c.org_id and j.id=c.job_id;
 if c.request->>'report'='organization_data' then
  return query select x.body,'application/zip',x.row_count from private.organization_export_archive(c.org_id,asked,private.export_byte_limit(c.org_id)) x;return;
 end if;
 made:=private.audit_discovery(filters||jsonb_build_object('export_csv',true,'interval',jsonb_build_object('starts_at',coalesce(filters#>>'{interval,starts_at}','1970-01-01T00:00:00Z'),
  'ends_at',greatest(least(coalesce((filters#>>'{interval,ends_at}')::timestamptz,asked),asked),coalesce((filters#>>'{interval,starts_at}')::timestamptz,'-infinity')+interval '1 microsecond'))),c.org_id,c.center_id,c.person_id,c.account_id);
 return query select decode(made->>'body','base64'),'text/csv',(made->>'row_count')::bigint;
end$$;

do $patch$
declare target regprocedure;pairs text[][];pair text[];body text;
begin
 for target,pairs in values
 ('private.p06_report_scope(jsonb,uuid,uuid,uuid,boolean)'::regprocedure,array[[$a$begin
 -- The report features$a$,$b$begin
 if private.work_export_kind(r) is not null then return private.work_export_scope(r,org,center,actor);end if;
 -- The report features$b$]]),
 ('private.p06_enqueue_report(jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],uuid)',array[[$a$ if not exists(select 1 from private.p06_configuration$a$,$b$ if private.work_export_kind(r) is null and not exists(select 1 from private.p06_configuration$b$]]),
 ('private.p06_report_retry_source(uuid,uuid,uuid,uuid,uuid)',array[[$a$(source.center_id is null and coalesce$a$,$b$(source.center_id is null and private.work_export_kind(source.request) is null and coalesce$b$]]),
 ('private.p06_report(text,jsonb,uuid,uuid,uuid,uuid,uuid[],jsonb)',array[
  [$a$begin
 if op='report_export_start_v1' and r ? 'retry_job_id' then$a$,$b$begin
 -- The audit and organization files are started by their own commands.
 if op in ('report_get_v1','report_export_start_v1') and private.work_export_kind(r) is not null then perform private.fail('VALIDATION_FAILED');end if;
 if op='report_export_start_v1' and r ? 'retry_job_id' then$b$],
  [$a$'mime','text/csv','filename','report-'||j.id::text||'.csv'$a$,$b$'mime',f.mime,'filename',private.work_export_filename(j.report_kind,j.id)$b$]]),
 ('private.p06_export_manifest(uuid)',array[[$a$f.mime<>'text/csv'$a$,$b$f.mime<>(case when r.report_kind='organization_data' then 'application/zip' else 'text/csv' end)$b$]]),
 ('private.p06_management(jsonb,uuid,uuid,uuid,uuid)',array[[$a$(op='report_export_start_v1' and x.operation='report_build_v1')$a$,$b$(op='report_export_start_v1' and x.operation='report_build_v1' and private.work_export_kind(x.request) is null)$b$]]),
 ('private.p06_worker_execute(text,jsonb,uuid[])',array[
  [$a$centers uuid[];
begin$a$,$b$centers uuid[];export_mime text:='text/csv';
begin$b$],
  [$a$   select * into cfg from private.p06_configuration where org_id=org;if cfg.org_id is null$a$,$b$   if private.work_export_kind(c.request) is not null then
    select x.body,x.mime,x.row_count into bin,export_mime,progress from private.work_export_build(c) x;
   else
   select * into cfg from private.p06_configuration where org_id=org;if cfg.org_id is null$b$],
  [$a$    cfg.max_export_bytes);end if;
$a$,$b$    cfg.max_export_bytes);end if;
   end if;
$b$],
  [$a$'p06-db-export/'||org::text||'/'||fid::text,'text/csv'$a$,$b$'p06-db-export/'||org::text||'/'||fid::text,export_mime$b$],
  [$a$progress:=jsonb_array_length(rows);total$a$,$b$progress:=coalesce(progress,jsonb_array_length(rows));total$b$],
  [$a$jsonb_build_object('progress_count',progress,'total_count',total,'phase',c.phase))$a$,$b$jsonb_build_object('progress_count',progress,'total_count',total,'phase',c.phase)||case when c.request->>'report'='organization_data' then private.organization_export_result('succeeded') else '{}' end)$b$],
  [$a$ update private.p06_jobs set safe_error_code=code,plan_limit=rejected_limit where job_id=j.id;$a$,$b$ update private.p06_jobs set safe_error_code=code,plan_limit=rejected_limit where job_id=j.id;
 if c.request->>'report'='organization_data' and j.attempts>=3 then
  insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,diff) values(private.new_id(ids,4),org,c.account_id,c.person_id,op,'report_jobs',j.id,private.organization_export_result('failed'));
 end if;$b$]]),
 -- An organization export that only ran out of time leaves its outcome too.
 ('private.p06_jobs_claim(uuid,uuid[],integer)',array[[$a$returning c.job_id,c.operation
 ) update$a$,$b$returning c.job_id,c.operation,c.request,c.account_id,c.person_id
 ), told as (
  insert into core.audit_events(id,org_id,actor_account_id,actor_person_id,action,subject_table,subject_id,diff)
  select (private.ops_uuid_bank(1))[1],org,w.account_id,w.person_id,w.operation,'report_jobs',w.job_id,private.organization_export_result('failed') from work w where w.request->>'report'='organization_data'
 ) update$b$]]),
 ('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)',array[
  [$a$  out:=private.audit_discovery(r||'{"export_csv":true}'::jsonb,org,center,person,actor.id);
  perform private.audit_export_record(r,org,center,person,actor.id,operation_id,private.new_id(p_ids,4),(out->>'row_count')::int);$a$,$b$  out:=private.work_export_start('audit_log',r,org,center,person,actor.id,record_id)->'data';
  audit_delta:=jsonb_build_object('job_id',record_id,'facts',jsonb_build_object('changes',
   private.audit_state_diff(null,jsonb_build_object('period_starts_at',r#>'{interval,starts_at}','period_ends_at',r#>'{interval,ends_at}'))));
  audit_before:=null;record_id:=center;subject:='centers';$b$],
  [$a$ when 'audit_center_export_v1' then$a$,$b$ when 'organization_export_start_v1' then
  out:=private.work_export_start('organization_data',r,org,center,person,actor.id,record_id)->'data';subject:='report_jobs';audit_before:=null;
 when 'audit_center_export_v1' then$b$]])
 loop
  body:=pg_get_functiondef(target);
  foreach pair slice 1 in array pairs loop
   if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'EXPORT_ANCHOR %: %',target,left(pair[1],80);end if;
   body:=replace(body,pair[1],pair[2]);
  end loop;
  execute body;
 end loop;
end$patch$;
create function private.work_export_filename(p_kind text,p_job uuid) returns text language sql immutable set search_path='' as $$
 select case p_kind when 'audit_log' then 'audit-'||p_job||'.csv' when 'organization_data' then 'organization-'||p_job||'.zip' else 'report-'||p_job||'.csv' end
$$;
create function private.organization_export_result(p_state text) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('phase','organization_data','changes',jsonb_build_array(jsonb_build_object('field','state','old_value','pending','new_value',p_state)))
$$;
drop function private.audit_export_record(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,integer);

do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.export_label(text,text)','private.audit_action_label(text)','private.crc32(bytea)','private.little_endian(bigint,int)','private.stored_zip(text[],bytea[],timestamptz)','private.export_money(bigint,text)',
  'private.export_time(timestamptz,text)','private.audit_code_label(text,text)','private.export_csv(text[],jsonb)','private.organization_export_archive(uuid,timestamptz,bigint)','private.audit_value_label(text,jsonb,text,text)','private.audit_changes_text(jsonb,text,text)','private.export_byte_limit(uuid)','private.work_export_kind(jsonb)',
  'private.work_export_scope(jsonb,uuid,uuid,uuid)','private.work_export_start(text,jsonb,uuid,uuid,uuid,uuid,uuid)','private.work_export_build(private.p06_jobs)','private.work_export_filename(text,uuid)','private.organization_export_result(text)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);execute format('grant execute on function %s to service_role',f);
 end loop;
end$grants$;

-- A finished export no longer keeps its closed organization from being archived and erased: once the bytes are purged,
-- the worker rows and history leave with the directory, and the file and job rows stay as empty proof of the purge.
create function private.organization_purged_exports(target_org uuid) returns uuid[] language sql stable set search_path='' as $$
 select coalesce(array_agg(j.id order by j.id),'{}') from core.report_jobs j
 join private.p06_jobs w on w.job_id=j.id and w.org_id=j.org_id and w.account_id=j.requester_account_id and w.operation='report_build_v1' and w.phase='report'
 join core.outbox_jobs q on q.id=j.id and q.org_id=j.org_id and q.kind='p06.report' and q.state=j.state and q.lease_until is null and q.provider_reference is null and q.notification_id is null
 where j.org_id=target_org and j.state in ('succeeded','failed','cancelled') and (j.state='succeeded')=(j.file_id is not null)
  and not exists(select 1 from private.p06_export_files x where x.job_id=j.id or x.file_id=j.file_id)
  and (j.file_id is null or exists(select 1 from private.p06_export_purges p join core.files f on f.id=p.file_id
   where p.file_id=j.file_id and p.job_id=j.id and p.account_id=w.account_id and f.org_id=j.org_id and f.purpose='export' and f.checksum=p.checksum and f.size_bytes=p.removed_bytes))
$$;
do $patch$
declare target regprocedure;pairs text[][];pair text[];body text;
begin
 for target,pairs in values
 ('private.organization_directory_operation_subject(text)'::regprocedure,array[[$a$  when 'person_create_v1' then 'people'$a$,$b$  when 'organization_export_start_v1' then 'report_jobs' when 'report_export_start_v1' then 'report_jobs' when 'report_build_v1' then 'report_jobs'
  when 'person_create_v1' then 'people'$b$]]),
 -- The export jobs are proved by the directory source itself.
 ('private.organization_directory_import_sources(uuid,uuid)',array[
  [$a$   and (w.operation='import_rows_process_v1' or cardinality(job_ids)>0))
  or (cardinality(job_ids)>0 and exists(select 1 from core.report_jobs r where r.org_id=target_org))$a$,$b$   and w.operation='import_rows_process_v1')$b$]]),
 ('private.organization_directory_archive_source(uuid,uuid)',array[
  [$a$import_unaudited uuid[];
begin$a$,$b$import_unaudited uuid[];exports uuid[];
begin$b$],
  [$a$ sale_subjects:=coalesce($a$,$b$ exports:=private.organization_purged_exports(target_org);
 if exists(select 1 from core.report_jobs x where x.org_id=target_org and not x.id=any(exports))
  or exists(select 1 from private.p06_jobs x where x.org_id=target_org and x.operation='report_build_v1' and not x.job_id=any(exports))
 then return jsonb_build_object('state','blocked','reason','unproved_export_history');end if;
 sale_subjects:=coalesce($b$],
  [$a$ if cardinality(events)<>cardinality(ops)-cardinality(import_unaudited) or exists($a$,$b$ if cardinality(events)=cardinality(ops)-cardinality(import_unaudited) then
  -- The worker records an export that gave up without an operation.
  events:=events||array(select e.id from core.audit_events e where e.org_id=target_org and e.operation_id is null and e.action='report_build_v1'
   and e.subject_table='report_jobs' and e.subject_id=any(exports) order by e.id);
 else return jsonb_build_object('state','blocked','reason','unproved_directory_history');end if;
 if exists($b$],
  [$a$     when 'import_jobs' then not e.subject_id=any(import_jobs)$a$,$b$     when 'import_jobs' then not e.subject_id=any(import_jobs)
     when 'report_jobs' then not e.subject_id=any(exports)$b$],
  [$a$  and not q.id=any(import_jobs)$a$,$b$  and not q.id=any(import_jobs||exports)$b$],
  [$a$q.id=any(job_ids||import_jobs)$a$,$b$q.id=any(job_ids||import_jobs||exports)
  union all select 'export_jobs',x.id::text,to_jsonb(x) from core.report_jobs x where x.id=any(exports)
  union all select 'export_workers',w.job_id::text,to_jsonb(w) from private.p06_jobs w where w.job_id=any(exports)
  union all select 'export_files',f.id::text,to_jsonb(f) from core.files f join core.report_jobs x on x.file_id=f.id where x.id=any(exports)$b$],
  [$a$c.org_id=target_org and cardinality(import_jobs)>0$a$,$b$c.org_id=target_org and cardinality(import_jobs||exports)>0$b$],
  [$a$s.org_id=target_org and cardinality(import_jobs)>0$a$,$b$s.org_id=target_org and cardinality(import_jobs||exports)>0$b$]]),
 ('private.organization_directory_erasure_stage(jsonb,text,text)',array[
  [$a$private.preview_payloads,core.report_jobs in share mode nowait;$a$,$b$private.preview_payloads,private.p06_export_files,private.p06_export_purges in share mode nowait;$b$],
  [$a$core.previews,core.files,private.p06_files,$a$,$b$core.previews,core.files,core.report_jobs,private.p06_files,$b$],
  [$a$(selection->'import_workers')?job_id::text;$a$,$b$((selection->'import_workers')?job_id::text or (selection->'export_workers')?job_id::text);
 update core.report_jobs set filters='{}',version=version+1 where org_id=j.org_id and (selection->'export_jobs')?id::text;$b$],
  [$a$  and (selection->'import_files')?id::text;$a$,$b$  and ((selection->'import_files')?id::text or (selection->'export_files')?id::text);$b$],
  [$a$ where org_id=j.org_id and operation='import_rows_process_v1')$a$,$b$ where org_id=j.org_id)
  or exists(select 1 from core.report_jobs where org_id=j.org_id and filters<>'{}')$b$],
  [$a$(selection?'import_jobs' and$a$,$b$((selection?'import_jobs' or selection?'export_jobs') and$b$],
  [$a$core.files where (selection->'import_files')?id::text$a$,$b$core.files where ((selection->'import_files')?id::text or (selection->'export_files')?id::text)$b$]]),
 ('private.organization_live_database_footprint(text)',array[
  [$a$and r.object_key=($2::text||''/''||r.id::text)'$a$,$b$and r.object_key=case r.purpose when ''export'' then ''p06-db-export/'' else '''' end||$2::text||''/''||r.id::text'
  when 'core.report_jobs' then 'r.org_id=$2 and r.filters=''{}''::jsonb and (r.file_id is null or r.file_id=any($9)) and exists(
   select 1 from private.organization_directory_erasures a where a.org_id=$2 and a.request_id=$6 and a.completed_at is not null and r.id=any(a.erased_subject_ids))'
  when 'private.p06_export_purges' then 'r.file_id=any($9) and exists(select 1 from core.report_jobs j where j.id=r.job_id and j.org_id=$2 and j.file_id=r.file_id)'
  when 'private.organization_export_erasure_scopes' then
   'r.request_id=$6 and r.db_role=session_user and r.instance_id=(pg_catalog.pg_control_system()).system_identifier::text'$b$]]),
 ('private.organization_live_database_erasure(uuid,uuid,uuid)',array[[$a$     and a.completed_at is not null and f.id=any(a.erased_subject_ids)
   ))) order by f.id$a$,$b$     and a.completed_at is not null and f.id=any(a.erased_subject_ids)
   ))) union
  select f.id from core.files f join private.p06_export_purges e on e.file_id=f.id and e.checksum=f.checksum and e.removed_bytes=f.size_bytes
  join private.organization_directory_erasures a on a.request_id=target_request and a.org_id=f.org_id and a.completed_at is not null and f.id=any(a.erased_subject_ids)
  where f.org_id=target_org and f.purpose='export' and f.center_id is null and f.owner_person_id is null order by 1$b$]])
 loop
  body:=pg_get_functiondef(target);
  foreach pair slice 1 in array pairs loop
   if length(body)-length(replace(body,pair[1],''))<>length(pair[1]) then raise exception 'EXPORT_ERASURE_ANCHOR %: %',target,left(pair[1],80);end if;
   body:=replace(body,pair[1],pair[2]);
  end loop;
  execute body;
 end loop;
end$patch$;
revoke all on function private.organization_purged_exports(uuid) from public,anon,authenticated,service_role;
commit;
