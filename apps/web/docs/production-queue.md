# Frontend geliştirme sırası ve kontrol noktaları

**Tek sıra sahibi:** Bu dosya _neye önce başlanacağını ve hangi noktada durulacağını_ belirler. İşlerin ve testlerin tam ölçütleri [remaining-work.md](remaining-work.md), güncel repo/PR/CI/ortam kanıtı [handover.md](handover.md) sahibindedir. Teknik gerekçe [development.md](development.md#router--query-birleşik-veri-yaşam-döngüsü) altındadır. Burada ayrı backlog ya da tarihsel kabul defteri oluşturulmaz.

Cache doğruluğu ve oturum kapsamı [kabul edildi](remaining-work.md#final-cache-audit). Güncel kaynak ve ortam kanıtı [devir kaydında](handover.md#kaynak-ve-kontrol-noktası).

## Aktif sıra

[Geist kabulü kapandı](remaining-work.md#urun-yazi-tipi).

1. Kalan sayfaların görsel karşılaştırmasını ve kullanıcı onayını [sayfa maddelerine](remaining-work.md#kalan-sayfalar) göre tamamla.
   - [Raporlar](remaining-work.md#raporlar-kabulu) sonrasında sıradaki görsel karşılaştırma [Stüdyo](remaining-work.md#studyo-kabulu) sayfasıdır.
   - [Ders Programı](remaining-work.md#ders-programi-cizim-uyumu), [Finans](remaining-work.md#finans-kabulu) ve [Raporlar](remaining-work.md#raporlar-kabulu) için açık olan canlı senaryoları kendi kabul maddelerinden izle.
2. [Ayarlar](remaining-work.md#kalan-sayfalar) sayfası Ekip alt görünümüyle birlikte en son ele alınır. Kullanıcı kararı, 8 Aralık 2026.

**Bağımsız test verimliliği işi.** [Test katmanı ayrımı](remaining-work.md#test-katmani-ayrimi) kapsamında kalan özelliklerin tekrarları incelenir ve CI süre hedefi ölçülür.

Her teslim ayrı branch ve Draft PR ile başlar. Kod, test ve kabul aynı kaynak SHA'sına bağlıdır. Merge ve production değişikliği açık yetkiye bağlıdır.

<a id="tip-guvenligi-sirasi"></a>

## Bağımsız tip güvenliği sırası

[TS01–TS06 kapandı](remaining-work.md#frontend-tip-guvenligi).

## Son kontrol

- Açık işin kanıtı `remaining-work.md` içinde; sıra yalnız bu dosyada; tam SHA/run/ortam `handover.md` içinde.
- Yanlış yetki, stale cursor veya bilinmeyen write sonucu kalırsa ilgili iş **açık** kalır. Assertion, CI policy, timeout veya güvenlik kapısı gevşetilmez.
- Gerekli durumlarda backend API eksikliği somut tüketici talebine dönüştürülür; frontend bu gerekçeyle backend yazma yetkisi edinmez.
