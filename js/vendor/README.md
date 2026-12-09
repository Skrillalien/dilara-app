# Firebase SDK (uygulamanın içinde)

`firebase-10.12.0.js`, Firebase JS SDK 10.12.0'ın tek dosyalık ESM paketidir.
Önceden her açılışta gstatic.com'dan 6 ayrı dosya iniyordu; artık uygulamayla
birlikte geliyor (açılış daha hızlı, internetsiz de açılıyor).

`js/firebase.js` sadece buradan içe aktarır. Yeni bir Firebase fonksiyonu
kullanmak gerekirse `firebase-entry.js`'e ekleyip paketi yeniden üret:

Realtime Database (kalp atışının canlı modu, `js/heartbeat.js`) ayrı bir
parçada: sadece canlı ekran açılınca yüklenir, açılışı ağırlaştırmaz. İki giriş
aynı `firebase-shared-*.js` parçasını kullanır (aynı Firebase uygulaması).

```
mkdir /tmp/fbsdk && cp firebase-entry.js /tmp/fbsdk/entry.js && cp firebase-db-entry.js /tmp/fbsdk/entry-db.js && cd /tmp/fbsdk
npm init -y && npm i firebase@10.12.0 esbuild@0.24.0
npx esbuild firebase-10.12.0=entry.js firebase-db-10.12.0=entry-db.js --bundle --splitting --format=esm --minify --target=es2020 --legal-comments=none --outdir=out --chunk-names=firebase-shared-[hash]
```

Sonra `out/` içindeki üç dosyayı buraya kopyala (eski `firebase-shared-*.js`'i sil).
