# EvRadarı — LLM Destekli Emlak Asistanı

Sahibinden.com üzerinde çalışarak mevcut filtrelerin ötesine geçen, **kısayol tuşuyla (`Alt+E` veya `Alt+Shift+E`)** anında açılan, **sunucu kurulumu gerektirmeyen** Chrome / Edge / Brave tarayıcı eklentisi.

## Öne Çıkan Özellikler

1. **En Üst Kat & Kat Zekâsı**:
   - İlan detayındaki `Bulunduğu Kat` ve `Kat Sayısı` alanlarını karşılaştırır (`5/5` → **En Üst Kat**).
   - `Çatı Katı`, `Teras Katı`, `Çatı Dubleks`, `Bodrum / Kot 1-3 / Giriş` gibi ifadeleri hem özellik tablosundan hem de satıcı açıklamasından yakalar.
   - Türkiye'deki yaygın zemin+kat sayım farkını bilir (`3/4` gibi durumlarda açıklamayı kontrol eder: `"en üst kat değildir / üstünde daire var"` yazıyorsa **Ara Kat** sayar, belirtilmemişse **Şüpheli Son Kat** olarak işaretler).
2. **Hibrit Detay Tarama (Güvenli Hız)**:
   - Gezdiğiniz arama sayfaları ve ilan detayları otomatik havuza kaydedilir.
   - Arama listesinde görünmeyen `Bulunduğu Kat / Kat Sayısı` ve açıklama metinlerini, seçtiğiniz ilanlar için kontrollü ve rastgele gecikmeli hızda (varsayılan 3.5 sn) okuyup analiz eder.
   - Güvenlik doğrulaması / hız sınırı algılandığında taramayı otomatik durdurur.
3. **Çoklu LLM Doğal Dil Filtresi**:
   - **Google Gemini**, **OpenAI (veya OpenRouter / Groq / LM Studio gibi uyumlu API'ler)** ve **Ollama (tamamen yerel/ücretsiz)** destekler.
   - Serbest metinle filtreleyebilirsiniz: *"Ankara Çankaya'da en üst kat ve giriş olmayan, asansörlü, güney cephe, metroya yakın, masrafsız 3+1"*.
   - LLM bağlantısı olmadan da tüm kural tabanlı filtreler, kırmızı bayrak tespiti ve piyasa fırsat analizi **anlık ve ücretsiz** çalışır.
4. **Kırmızı Bayrak Tespiti & Piyasa m² Fırsat Analizi**:
   - Açıklamadaki gizli riskleri yakalar: **Hisseli/Arsa Tapu**, **İskansız**, **Krediye Uygun Değil**, **Kiracılı**, **Asansörsüz Yüksek Kat**, **Sobalı**, **Tadilat Gerektirir**, **Bodrum/Kot**, **Sadece Kuzey Cephe**.
   - Mahalle/ilçe medyan `TL/m²` fiyatına göre her ilanın piyasanın yüzde kaç altında/üstünde olduğunu hesaplar (`🔥 %12 Fırsat` vb.) ve Sahibinden liste satırlarına doğrudan rozet olarak ekler.
5. **Bölge & Semt Raporu (OpenStreetMap + Piyasa + LLM)**:
   - Taranan ilanlardan mahalle bazlı medyan fiyat ve `TL/m²` grafiği çıkarır.
   - OpenStreetMap (Nominatim + Overpass API) üzerinden 1.5 km çaptaki **metro/Ankaray/tramvay, otobüs, okul, hastane, park ve market** verilerini gerçek zamanlı çeker.
   - LLM ile semtin yaşam profili, ulaşım, yatırım potansiyeli, artı/eksileri ve ev alırken dikkat edilmesi gerekenleri raporlar.
6. **Siteye Her Girişte Benzer Yeni İlan Bildirimi**:
   - Yaptığınız aramaları ve filtreleri otomatik olarak **Takip Profili** olarak kaydeder.
   - Sahibinden.com'a her girişinizde (ana sayfa dahil) son aramalarınıza ve favori ilanlarınıza benzeyen yeni düşen ilanları kontrol eder; eşleşenleri hem **sayfa içi bildirim kartı** hem de **tarayıcı bildirimi + rozet** olarak düşürür.

---

## Kurulum (Chrome / Edge / Brave — 30 Saniye)

1. Tarayıcınızda uzantılar sayfasını açın:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
2. Sağ üstten **Geliştirici modu (Developer mode)** anahtarını açın.
3. **Paketlenmemiş öğe yükle (Load unpacked)** butonuna tıklayın.
4. Bu projenin içindeki **`extension`** klasörünü seçin (`ev-asistani/extension`).
5. Sahibinden.com'u açın ve **`Alt + E`** (veya global kısayol **`Alt + Shift + E`**) tuşlarına basın!

> İsterseniz `chrome://extensions/shortcuts` adresinden global açılış kısayolunu dilediğiniz tuş kombinasyonuna değiştirebilirsiniz. Sayfa içi kısayolu ise eklentinin **Ayarlar** sekmesinden (`Alt+E`, `Alt+Shift+E`, `Ctrl+Shift+E`, `F9`) seçebilirsiniz.

---

## LLM Ayarları

Eklenti içindeki **Ayarlar** sekmesinden:

- **Google Gemini (Önerilen)**: [Google AI Studio](https://aistudio.google.com/apikey) üzerinden API anahtarı alıp `gemini-3.5-flash-lite` (veya `gemini-3.5-flash`) modeliyle kullanabilirsiniz. Hesabınızda açık tüm modelleri görmek için Ayarlar'daki **Modelleri Getir** butonuna tıklamanız yeterlidir.
- **OpenAI / Uyumlu API**: `sk-...` anahtarınızı girin. OpenRouter, Groq veya LM Studio kullanmak için *Base URL* ve *Model* alanlarını değiştirmeniz yeterlidir.
- **Ollama (Tamamen Yerel / Ücretsiz)**:
  1. Ollama'yı kurun ve örneğin `ollama pull qwen2.5:7b` ile model indirin.
  2. Tarayıcı eklentisinin `localhost:11434`'e erişebilmesi için Windows PowerShell'de bir kez şunu çalıştırın ve Ollama'yı yeniden başlatın:
     ```powershell
     setx OLLAMA_ORIGINS "*"
     ```
  3. Ayarlar'dan **Ollama** seçip **Modelleri Getir** → **Bağlantıyı Test Et** butonlarına basın.

API anahtarlarınız yalnızca kendi tarayıcınızın yerel depolamasında (`chrome.storage.local`) tutulur.

### API Çağrı Tasarruf Önlemleri
- **24 Saatlik Akıllı Önbellek**: Aynı ilan + aynı sorgu, aynı bölge raporu veya aynı karşılaştırma tekrar istendiğinde **0 API çağrısı** harcar.
- **Tek Çağrıda Toplu Analiz (Mega-Batching)**: Gemini / OpenAI için tek istekte 25 ilana kadar analiz eder.
- **Kural Tabanlı Ön Eleme**: Sorgunda "en üst kat olmasın / giriş olmasın / kiracısız" gibi kesin kriterler varsa uymayan ilanlar LLM'e hiç gönderilmeden yerel motorla elenir.
- **Günlük Kota & Önizleme**: Ayarlar'dan günlük çağrı limiti (varsayılan 25/gün), tek tıklama ilan üst limiti ve "Sadece Detayı Taranmışları LLM'e Gönder" seçeneğini yönetebilir; butona basmadan önce tam kaç çağrı harcanacağını görebilirsin.

---

## Testleri Çalıştırma (Geliştiriciler İçin)

Harici paket kurulumu gerektirmez (Node.js 20+):

```powershell
npm test
```
