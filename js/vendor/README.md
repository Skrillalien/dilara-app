# Firebase SDK (uygulamanın içinde)

`firebase-10.12.0.js`, Firebase JS SDK 10.12.0'ın tek dosyalık ESM paketidir.
Önceden her açılışta gstatic.com'dan 6 ayrı dosya iniyordu; artık uygulamayla
birlikte geliyor (açılış daha hızlı, internetsiz de açılıyor).

`js/firebase.js` sadece buradan içe aktarır. Yeni bir Firebase fonksiyonu
kullanmak gerekirse `firebase-entry.js`'e ekleyip paketi yeniden üret:

```
mkdir /tmp/fbsdk && cp firebase-entry.js /tmp/fbsdk/entry.js && cd /tmp/fbsdk
npm init -y && npm i firebase@10.12.0 esbuild@0.24.0
npx esbuild entry.js --bundle --format=esm --minify --target=es2020 --legal-comments=none --outfile=firebase-10.12.0.js
```

Sonra çıkan dosyayı buraya kopyala.
