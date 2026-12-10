# Buray Çalışan · Expo

Çalışan kendi hesabıyla giriş yapar, kurumun kendisine açtığı işyerini seçer ve ramak kala bildirimi gönderir. Bildirim numarası ile güncel inceleme veya faaliyet durumu mobilde görünür. Uzman aynı kaydı web portalında değerlendirir.

## Yerel başlatma

Yerel Docker API'sini bu dalın imajından çalıştırın. İlk mobil sürüm `POST /api/auth/mobile/login` ve `GET /api/safety/workplaces/:site/reports/mine` yollarını kullanır. Pilot hesabı için kurum rolü çalışan, en az bir işyerinde erişim ve test edilecek kurumda aktif üyelik gerekir. Personelin yalnızca görevlendirilmesi hesap erişimi vermeye yetmez. [Sunucu kurulumu](../../README.md#docker-compose-ile-kurulum)

Mobil bağımlılıklar kendi kilit dosyasıyla kurulur. Depo kökünden:

```sh
cd apps/mobile
npm ci
npm run typecheck
npx expo start --go --localhost --port 8092
```

Bu proje Expo SDK 58 kullanır. Expo Go sürümü bu SDK'yı desteklemelidir. Pilot API'nin varsayılan adresi geliştirme modunda `http://127.0.0.1:4352` olur. iOS simülatörü Mac'in bu adresine erişir. Android emülatörü veya USB bağlantılı ve hata ayıklamasına izin verilmiş Android telefon için bilgisayarda aşağıdaki iki portu cihaza yönlendirin. Birden fazla cihazda `adb -s <cihaz>` kullanın.

```sh
adb reverse tcp:4352 tcp:4352
adb reverse tcp:8092 tcp:8092
adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8092 host.exp.exponent
```

Wi-Fi üzerinden fiziksel cihazla denemede telefonun ulaşabildiği pilot API adresini `EXPO_PUBLIC_API_ORIGIN` olarak ayarlayıp `npx expo start --go --lan` komutunun QR kodunu Expo Go ile açın. Telefondaki `localhost` telefonu gösterir. Yerel pilot Compose portu Mac'in loopback adresinde dinler. Wi-Fi testi için mobil cihazın erişebildiği bir test API'si gerekir. Dağıtım paketlerinde API adresi HTTPS olmalıdır. Ortam değişkeni yalnızca sunucu adresini içerir.

## Oturum ve kayıt takibi

- API, mobil girişte sekiz saatlik cihaza özgü bir oturum anahtarı verir. Uygulama anahtarı SecureStore'da saklar. Sunucu her istekte anahtarın özetini, geçerlilik zamanını ve kurum üyeliğini denetler. Oturum süre sonunda yeniden giriş ister. Web oturumu çerezle çalışmaya devam eder.
- Liste ve detay aynı kişisel sorguyu kullanır. İşyerini görme izni her istekte denetlenir. Uzman hesabıyla mobilde oturum açıldığında da **Bildirimlerim** yalnızca o hesabın bildirdiklerini gösterir.
- Gönderimden önce işlem kimliği ve gönderilecek açıklama korumalı cihaz deposuna yazılır. Yanıt kaybolduğunda aynı taslak aynı kimlikle tekrar gönderilir. Son açılan bildirim numarası sunucu, hesap, kurum ve işyeri kapsamında saklanır. Soğuk açılışta ve uygulama ön plana geldiğinde durum API'den okunur. [Sunucu tekrar kuralları](../api/README.md)
- Pilot kapsamı giriş, yetkili işyeri, bildirim oluşturma ve kendi kaydını yeniden açmadır. İzin talebi, vardiya ve push sonraki teslimlerdir.

## Cihaz kabulü

1. Çalışan hesabıyla giriş yapın. Yetkili işyerlerinin listelendiğini kontrol edin.
2. İşyerini seçip ramak kala bildirimi gönderin. Ekrandaki numarayı ve “İnceleme bekliyor” durumunu kontrol edin.
3. Uygulama işlemini kapatın. Başka oturumdaki uzman, webden o işyerinde aynı bildirime değerlendirme kaydetsin.
4. Uygulamayı aynı hesapla yeniden açın. Aynı numara, “Değerlendirildi” durumu ve uzmanın son değerlendirmesi görünmelidir. Oturum hâlâ geçerliyse parola tekrar istenmez.
5. Yetki geri alındıktan sonra işyerini veya kaydı açmayı deneyin. API liste ve detay isteğinde kayda erişimi reddeder. [Ürün hedefi ve doğrulama kaydı](../../AUDIT.md)
