# Yerel Geliştirme

## Gereksinimler

- Node.js 22+
- Docker Engine + Compose v2
- En az 8 GB boş disk

## Başlangıç

1. `.env.example` dosyasını `.env` olarak kopyalayın ve yalnız yerel değerleri girin.
2. `docker compose up -d postgres nextcloud-db nextcloud` çalıştırın.
3. Nextcloud ilk kurulumu tamamlandıktan sonra Group Folders uygulamasını etkinleştirin ve `fileportal-service` hesabı/app password oluşturun.
4. `npm install`, `npm run processors:prepare`, `npm run db:migrate`, `npm run dev:api` ve `npm run dev` komutlarını çalıştırın. `processors:prepare` tarayıcı OCR/PDF motorlarını `public/processors` altına hazırlar; dil verileri için bir kez internet erişimi gerekir.

## Docker'sız yerel doğrulama yığını

`npm run stack:local`, gömülü bir PostgreSQL kümesi (`embedded-postgres`, veri dizini projenin git tarafından izlenmeyen `.local/postgres` klasörü; `FILEHUB_LOCAL_PG_DIR` ile başka bir yol verilebilir), Nextcloud'un portal tarafından kullanılan WebDAV/OCS yüzeyini taklit eden test çiftini (`tests/support/fake-nextcloud.ts`, durumu `.local/fake-nextcloud-state.json` içinde saklar), migration'ları, `admin` yöneticisini, yerel personaları, Fastify API'yi ve vinext geliştirme sunucusunu tek komutla ayağa kaldırır. Yığının tek bir test yöneticisi vardır; her açılışta yeni hesap açılmaz, aynı hesap upsert edilir. Kullanıcı adı ve parola sırasıyla `SYSTEM_ADMIN_TEST_USERNAME` / `SYSTEM_ADMIN_TEST_PASSWORD` ortam değişkenlerinden, yoksa git tarafından izlenmeyen `.local/stack.config.json` dosyasındaki `adminUsername` / `adminPassword` alanlarından, o da yoksa `admin` / `LocalAdmin!2026Start` varsayılanından gelir. Aynı bilgiler API'ye `DEV_LOGIN_HINT_USERNAME` / `DEV_LOGIN_HINT_PASSWORD` olarak iletilir: giriş ekranı bunları "Yerel test yöneticisi" kutusunda gösterir ve "Test yöneticisiyle oturum aç" düğmesi alanları doldurup girişi yapar. İlgili uç nokta (`GET /api/auth/dev-login-hint`) yalnız `NODE_ENV` production dışındayken yanıt verir; üretimde bu değişkenler tanımlı olsa bile yok sayılır. `--no-web` yalnız API'yi, `--reset` sıfır veritabanını başlatır. Bu yığın yalnız geliştirme ve test içindir; Nextcloud test çifti üretim Nextcloud'un yerine geçmez.

`npm run test:local`, aynı yığını sıfırdan kurup önce entegrasyon testlerini (`tests/integration`), ardından Playwright uçtan uca testlerini (`tests/e2e`) koşturur ve yığını kapatır. `--skip-e2e` / `--skip-integration` ile aşamalar atlanabilir, `--keep` mevcut yerel veriyi korur. Playwright tarayıcısı için bir kez `npx playwright install chromium` gerekir. `npm run test:e2e` yığın çalışıyorsa doğrudan ona bağlanır, çalışmıyorsa `scripts/local-stack.mjs` ile kendisi başlatır. Uçtan uca testler her sayfada konsol hatası ve işlenmemiş istisna olmadığını da doğrular.

## Yerel persona ve yetki testleri

`npm run seed:local` komutu 10 çalışan hesabını, 8 ortak alanı ve rol/üyelik matrisini idempotent biçimde oluşturur. Komutun yazdığı `.local/test-persona-credentials.json` dosyası yalnız yerel test içindir, `0600` iznine sahiptir ve Git tarafından yok sayılır.

`npm run seed:departments` komutu, sistem yöneticisine ait ve `department` alanı dolu her ortak alana beş ünvanlı test kullanıcısı bağlar: müdür (MANAGER), sorumlu (REVIEWER), iki uzman (EDITOR) ve asistan (CONTRIBUTOR). Kullanıcı adları `<departman>.<ünvan>` biçimindedir (örneğin `hukuk.mudur`, `insan-kaynaklari.uzman1`), her kullanıcı yalnız kendi departman alanına üyedir ve belge onay akışı bu hiyerarşiyle denenebilir: asistan yükler, uzman düzenleyip onaya gönderir, sorumlu ile müdür onaylar veya reddeder. Komut alan oluşturmaz; departman alanı yoksa uyarıp çıkar. `npm run stack:local` bu adımı persona seed'inden sonra kendisi çalıştırır. Parolalar `.local/department-user-credentials.json` dosyasında `0600` izniyle tutulur; mevcut hesapların parolasına dokunulmaz, dosyada kaydı olmayan hesap için yeni parola üretilip hesaba yazılır. Komut her departman kullanıcısı için kişisel alan da açar (departmanı kuran sistem yöneticisi bu alanlara salt okunur denetim üyesi olarak eklenir) ve `npm run stack:local` bu kimlikleri `DEV_LOGIN_HINT_USERS` ile API'ye ileterek giriş ekranındaki yerel test kutusunda departmana göre gruplanmış bir listede gösterir.
Seed her ünvana karşılık gelen birim rolünü de atar (asistan → ASISTAN, sorumlu → SORUMLU, uzman → UZMAN, müdür → MUDUR); belge yetkileri bu atamalardan, dosya erişimi alan üyeliğinden gelir. Roller, atamalar, istisnalar, vekalet ve iş akışları sistem yöneticisinin "Roller ve Yetkiler" ekranından yönetilir; tasarım ve kurallar için [docs/authorization.md](authorization.md).

Çalışan yerel PostgreSQL ve Nextcloud servislerine karşı entegrasyon matrisini çalıştırmak için:

```bash
SYSTEM_ADMIN_TEST_PASSWORD='yerel-admin-parolası' npm run test:integration
```

Yönetici kullanıcı adı `admin` değilse `SYSTEM_ADMIN_TEST_USERNAME` de verilmelidir; `npm run test:local` bu iki değeri yığın ayarlarından kendisi geçirir.

Test; 10 hesabın gerçek parola girişini, alan görünümünü, owner-only üye yönetimini, sahiplik devrini, sistem yöneticisi görev ayrılığını, güvenli parola sıfırlamayı ve güvenli kullanıcı silmeyi doğrular. `tests/integration/document-lifecycle.test.ts` ise Belge Merkezi akışını (yükleme, Nextcloud'a yazım, metin işleme, arama, onay, sürümleme, arşiv, sistem klasörü koruması ve envanter) gerçek PostgreSQL + Nextcloud üzerinde doğrular. Bu geliştirme akışında deploy yapılmaz.

`NEXTCLOUD_SERVICE_GROUP` ile tanımlanan servis grubu Nextcloud üzerinde oluşturulmalı ve `fileportal-service` hesabı bu gruba eklenmelidir. Portal yeni Team Folder oluşturduğunda bu grubu tam dosya yetkisiyle otomatik bağlar. Yönetim çağrıları için üretimde servis hesabından ayrı bir `NEXTCLOUD_ADMIN_USER` ve app password kullanın.

Repository gerçek secret içermez. Geliştirme verisi üretimden kopyalanmamalıdır. Büyük upload testleri fixture üretip gerçekten WebDAV chunk yolundan gitmelidir.

## Migration ve seed dosyalarında zaman damgaları

Prisma `DateTime` alanları `timestamp(3) without time zone` olarak saklanır ve Prisma bu değerleri UTC kabul eder. Ham SQL ile (migration, seed) zaman yazarken `CURRENT_TIMESTAMP` / `now()` yerine `timezone('utc', now())` kullanın; aksi halde sunucu saat dilimi UTC değilse (gömülü PostgreSQL `Europe/Istanbul` ile çalışır) değerler yerel duvar saatiyle yazılır ve örneğin rol atamaları saat farkı kadar ileri tarihli, yani etkisiz kalır. `20260914130500_role_assignment_valid_from_utc` migration'ı bu şekilde yazılmış eski kayıtları UTC "şimdi" değerine çeker.
