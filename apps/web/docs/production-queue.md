# Frontend geliştirme sırası ve kontrol noktaları

**Tek sıra sahibi:** Bu dosya _neye önce başlanacağını ve hangi noktada durulacağını_ belirler. İşlerin ve testlerin tam ölçütleri [remaining-work.md](remaining-work.md), güncel repo/PR/CI/ortam kanıtı [handover.md](handover.md) sahibindedir. Teknik gerekçe [development.md](development.md#router--query-birleşik-veri-yaşam-döngüsü) altındadır. Burada ayrı backlog ya da tarihsel kabul defteri oluşturulmaz.

Cache doğruluğu ve oturum kapsamı [kabul edildi](remaining-work.md#final-cache-audit). Güncel kaynak ve ortam kanıtı [devir kaydında](handover.md#kaynak-ve-kontrol-noktası).

## Aktif sıra

1. [Etkinlikler listesi](remaining-work.md#etkinlikler-cizim-uyumu) ve [Etkinlik Detayı](remaining-work.md#etkinlik-detayi-cizim-uyumu) kabulünü ilerlet. Açık ve koyu tema önizlemelerini masaüstü ve mobilde değerlendir.
2. [Üyeler ve alt sayfalarının](remaining-work.md#uyeler-cizim-uyumu) hedef çizim kabulünü liste ve masaüstü özetinden başlat. Üye Profili, Kişileri birleştir, Davetler ve hesaplar sırasıyla ilerler.
3. [Ayarlar → Ekip](remaining-work.md#ekip-görsel-ve-native-kabulü) ve [panel geçişi](remaining-work.md#panel-geçişi-kabulü) için açık kabul maddelerini doğrula.

#529 ile main’e alınan sayfa ve ortak durum görünümlerinde açık görsel karşılaştırmaları ve kullanıcı onayını sayfa maddelerine göre tamamla. [Sayfa kabulü](remaining-work.md#kalan-sayfalar) · [#529 kaynak ve dağıtım kaydı](handover.md#pr-529-kaynak-ve-dagitim)

Ders Programı’nın kalan kabulü bildirim tercihi API desteğinin yayımlanmasına bağlı. [Ders Programı kabulü](remaining-work.md#ders-programi-cizim-uyumu)

Her teslim ayrı branch ve Draft PR ile başlar. Kod, test ve kabul aynı kaynak SHA'sına bağlıdır. Merge ve production değişikliği açık yetkiye bağlıdır.

<a id="tip-guvenligi-sirasi"></a>

## Bağımsız tip güvenliği sırası

[TS01–TS06 kapandı](remaining-work.md#frontend-tip-guvenligi).

## Son kontrol

- Açık işin kanıtı `remaining-work.md` içinde; sıra yalnız bu dosyada; tam SHA/run/ortam `handover.md` içinde.
- Yanlış yetki, stale cursor veya bilinmeyen write sonucu kalırsa ilgili iş **açık** kalır. Assertion, CI policy, timeout veya güvenlik kapısı gevşetilmez.
- Gerekli durumlarda backend API eksikliği somut tüketici talebine dönüştürülür; frontend bu gerekçeyle backend yazma yetkisi edinmez.
