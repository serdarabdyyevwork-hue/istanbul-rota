# Asistan sunucusunu kurmak (Cloudflare Workers)

Bu klasör, uygulamadaki **Asistan ve çevirmen** ekranının küçük sunucusudur. Telefon yapay zekâya doğrudan bağlanmaz; bu sunucuya sorar. Yapay zekâ anahtarı yalnızca Cloudflare'de şifreli durur, uygulamada ve bu klasörde **hiçbir zaman** yazmaz.

Bu klasör GitHub'a da gider ve herkese açıktır. Bu sorun değil: içinde gizli bilgi yok.

## Bir kez yapılacaklar

### 1. Anthropic hesabı ve anahtar (sen yaparsın)

1. https://console.anthropic.com adresinde hesap aç.
2. **Billing** bölümünden kartını kendin ekle ve az bir kredi yükle.
3. **Limits** bölümünden **aylık harcama sınırı** koy (örneğin 10 $). Sınır dolunca asistan durur, fazla para çekilmez.
4. **API Keys** bölümünden yeni anahtar oluştur. Anahtar yalnızca bir kez gösterilir. Şimdilik kopyala, kimseye gönderme, sohbete de yazma.

### 2. Cloudflare hesabı (sen yaparsın)

https://dash.cloudflare.com adresinde ücretsiz hesap aç.

### 3. Sunucuyu yükle (PowerShell'de, bu klasörün içinde)

```powershell
cd istanbul-rota-app\server
```

```powershell
npm install
```

```powershell
npx wrangler login
```

Tarayıcı açılır, Cloudflare hesabınla izin ver.

```powershell
npx wrangler deploy
```

En sonda `https://istanbul-rota-asistan.<senin-adın>.workers.dev` gibi bir adres yazar. **Bu adresi bana gönder.** Adres gizli değildir.

```powershell
npx wrangler secret put ANTHROPIC_API_KEY
```

"Enter a secret value" diye sorar. 1. adımda kopyaladığın anahtarı buraya yapıştır ve Enter'a bas. Ekranda görünmez, normaldir. Anahtar doğrudan Cloudflare'e gider.

Bu kadar. Adresi bana gönderdiğinde uygulamaya bağlarım, deneriz ve yayına almadan önce sana sorarım.

## Sesli okuma ve sokak yolları (iki ek anahtar)

Anahtarları **sohbete yazma**; yalnızca aşağıdaki komutların sorduğu yere yapıştır.

### A. Sokak yolları: openrouteservice (ücretsiz, kart istemez)

1. https://account.heigit.org adresinde hesap aç (kişi başı tek hesap) ve **Standard** planın API anahtarını kopyala. 28.11.2026 itibarıyla: yol tarifi günde 2000, dakikada 40. Servisin şartları kişisel veri göndermeyi yasaklar (uygulama kullanıcının konumunu göndermez) ve kaynak gösterimi ister (haritanın köşesinde yazar).
2. Bu klasörde çalıştır ve sorunca anahtarı yapıştır:

```powershell
npx wrangler secret put ORS_KEY
```

### B. Sesli okuma: Google Cloud Text-to-Speech (kart ister)

1. https://console.cloud.google.com adresinde hesap ve proje aç, faturalandırmayı kendin etkinleştir.
2. **Cloud Text-to-Speech API**'yi etkinleştir. 28.11.2026'da WaveNet sesleri için ayda 4 milyon harf ücretsizdi, sonrası milyon harf başına 4 dolar ve **otomatik** çekiliyordu.
3. **Billing → Budgets & alerts** bölümünden bütçe uyarısı koy (uyarı harcamayı durdurmaz). Asıl sınırı sunucu koyar: `wrangler.toml` içinde `TTS_MONTHLY_CHARS` (ayda 2 milyon harf). Dolunca ses durur, telefonun kendi sesi kullanılır.
4. **APIs & Services → Credentials** bölümünden API anahtarı oluştur ve yalnızca **Cloud Text-to-Speech API** için sınırla.
5. Bu klasörde çalıştır ve sorunca anahtarı yapıştır:

```powershell
npx wrangler secret put GOOGLE_TTS_KEY
```

### Kedinin sesi: Gemini (serbest cevaplar için)

1. https://aistudio.google.com/apikey adresinde Google hesabınla anahtar oluştur. Kart isterse dur.
2. Bu klasörde çalıştır ve anahtarı sorulan yere yapıştır (sohbete yazma):

```powershell
npx.cmd wrangler secret put GEMINI_API_KEY
```

Ücretsiz katmanın kuralları (29.11.2026): günde yalnızca 10 seslendirme (asıl ses, uygulamadaki ses paketidir); AEA, Birleşik Krallık ve İsviçre'deki kullanıcılara sunulamaz (sunucu bunu engeller, orada telefonun sesi kullanılır); Google gönderilen metni ürünlerini geliştirmek için kullanabilir; uygulama 18 yaş altına yönelik olmamalı. Ücretli katmana geçersen `wrangler.toml` içine `GEMINI_PAID = "1"` ekle.

### C. Yeni sunucu kodunu yükle

```powershell
npx wrangler deploy
```

Sözlük cümlelerinin sesi ve yerler arası yollar 30 gün saklanır (kota az harcanır). Kullanıcının yazdığı metin ve konumu saklanmaz.

## Sonradan

- **Modeli değiştirmek:** `wrangler.toml` içinde `MODEL` (sohbet) ve `TRANSLATE_MODEL` (çeviri) satırları var. Örneğin çeviriyi ucuzlatmak için `claude-haiku-5-5` yaz, sonra `npx wrangler deploy` çalıştır.
- **Sınırlar:** her telefon dakikada en çok 5 soru ve 5 çeviri gönderebilir. Bütün uygulama için dakikada 60 istek sınırı var. Bu sayılar `wrangler.toml` içinde. Cloudflare bunları yaklaşık sayar. Asıl para güvencesi Anthropic'teki aylık harcama sınırıdır.
- **Maliyeti izlemek:** Anthropic Console → Usage. Ayrıca Cloudflare panelinde Workers → istanbul-rota-asistan → Logs bölümünde her sorunun kaç "token" harcadığı görünür. Kullanıcının yazdığı metin kaydedilmez.
- **Anahtarı yenilemek:** Anthropic'te yeni anahtar oluştur, `npx wrangler secret put ANTHROPIC_API_KEY` ile değiştir, eskisini Anthropic'te sil.
- **Test:** `npm test` gerçek yapay zekâyı çağırmadan sunucunun kurallarını dener. Para harcamaz.
