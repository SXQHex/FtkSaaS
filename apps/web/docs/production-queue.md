# Frontend geliştirme sırası ve kontrol noktaları

[Açık işler ve kabul ölçütleri](remaining-work.md) · [Kaynak, CI ve ortam](handover.md) · [Teknik gerekçeler](development.md)

## Aktif sıra

- **Görsel kabul.** Sıradaki sayfa [Stüdyo](remaining-work.md#studyo-kabulu). [Diğer sayfalarda](remaining-work.md#kalan-sayfalar) yalnız bekleyen karşılaştırmaları ve kullanıcı onaylarını tamamla. 8 Aralık 2026 kullanıcı kararıyla [Ayarlar ve Ekip](remaining-work.md#ayarlar) en son ele alınır.
- **Akıcılık.** [Sayfa listesinde](remaining-work.md#sayfa-akicilik-sirasi) Ders Programı’ndan başla. Her sayfa, sekme, diyalog, çekmece, yan panel ve yan sayfa için [aynı döngüyü](remaining-work.md#her-görünüm-için-çalışma-döngüsü) ayrı yürüt. Ortak uygulamayı paylaş. Son açık görünüm ve kabul koşulu kapanmadan sayfayı kapatma.
- **Bağımsız ölçüm.** [Test kapsamı ve CI süresi](remaining-work.md#test-katmani-ayrimi) için karşılaştırılabilir koşuları kullan.

Her teslim ayrı branch ve Draft PR ile başlar. Kod, test ve kabul aynı kaynak SHA'sına bağlıdır. Merge ve production değişikliği açık yetkiye bağlıdır.

## Son kontrol

- Yanlış yetki, eski sayfalama imleci veya belirsiz yazma sonucu kalırsa ilgili iş **açık** kalır. Test koşulları, CI politikası, zaman aşımı ve güvenlik kontrolleri korunur.
- Eksik API desteğini [ortak talep kaydına](../../../docs/requests.md) yaz. Backend değişikliği ayrı yetki gerektirir.
