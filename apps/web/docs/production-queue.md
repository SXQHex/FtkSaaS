# Frontend geliştirme sırası ve kontrol noktaları

**Tek sıra sahibi:** Bu dosya _neye önce başlanacağını ve hangi noktada durulacağını_ belirler. İşlerin ve testlerin tam ölçütleri [remaining-work.md](remaining-work.md), güncel repo/PR/CI/ortam kanıtı [handover.md](handover.md) sahibindedir. Teknik gerekçe [development.md](development.md#router--query-birleşik-veri-yaşam-döngüsü) altındadır. Burada ayrı backlog ya da tarihsel kabul defteri oluşturulmaz.

Cache doğruluğu ve oturum kapsamı [kabul edildi](remaining-work.md#final-cache-audit). Güncel kaynak ve ortam kanıtı [devir kaydında](handover.md#kaynak-ve-kontrol-noktası).

## Aktif sıra

1. [Ürün yazı tipini (Geist)](remaining-work.md#urun-yazi-tipi) paketle. Font değişince görüntü kilitlerinin referansları `update-snapshots` etiketiyle yeniden üretilir ve PR'de incelenir.
2. Kalan sayfaların görsel karşılaştırmasını ve kullanıcı onayını [sayfa maddelerine](remaining-work.md#kalan-sayfalar) göre tamamla. [#529 kaynak ve dağıtım kaydı](handover.md#pr-529-kaynak-ve-dagitim)
3. [Ayarlar](remaining-work.md#kalan-sayfalar) sayfası Ekip alt görünümüyle birlikte en son ele alınır. Kullanıcı kararı, 8 Aralık 2026.

**Bağımsız test verimliliği işi (11 Aralık kullanıcı kararı):** [Test katmanı ayrımı](remaining-work.md#test-katmani-ayrimi) Otomasyon, Genel Bakış ve Ders Programı pilotlarının ardından Adaylar, Etkinlikler, Hakediş, Finans ve Üye yaşam döngüsü/satış akışlarında genişletilir. Bir tam + üç odaklı profil ve statik build/tek giriş yaklaşımının kaynak bağlı kabulü ve CI süre ölçümü sonraki kontrol noktasıdır. Görsel kabul sırasını değiştirmez.

Her teslim ayrı branch ve Draft PR ile başlar. Kod, test ve kabul aynı kaynak SHA'sına bağlıdır. Merge ve production değişikliği açık yetkiye bağlıdır.

<a id="tip-guvenligi-sirasi"></a>

## Bağımsız tip güvenliği sırası

[TS01–TS06 kapandı](remaining-work.md#frontend-tip-guvenligi).

## Son kontrol

- Açık işin kanıtı `remaining-work.md` içinde; sıra yalnız bu dosyada; tam SHA/run/ortam `handover.md` içinde.
- Yanlış yetki, stale cursor veya bilinmeyen write sonucu kalırsa ilgili iş **açık** kalır. Assertion, CI policy, timeout veya güvenlik kapısı gevşetilmez.
- Gerekli durumlarda backend API eksikliği somut tüketici talebine dönüştürülür; frontend bu gerekçeyle backend yazma yetkisi edinmez.
