# kk-hearts.woff2

🩷 (U+1FA77), 🩵 (U+1FA75), 🩶 (U+1FA76) Emoji 15 (2022) kalpleri. Eski
Android/Huawei telefonlarda sistem emoji yazı tipinde bu kalpler olmayabilir
(kutucuk görünür). `js/app.js` → `ensureHeartFont()` telefonun bunları
çizip çizemediğini kontrol eder; çizemiyorsa sadece bu üç karakter için bu
küçük yazı tipini (~1 KB) devreye sokar.

Kaynak: Noto Color Emoji (`@fontsource/noto-color-emoji` 5.3.4, OFL-1.1).
Üç kalbe kırpıldı ve eski WebView'larda da çalışsın diye COLRv1'den COLRv0'a
çevrildi (gölge katmanları çıkarıldı). Yeniden üretmek için:

```
npm pack @fontsource/noto-color-emoji && tar xzf noto-color-emoji-*.tgz
pip install fonttools brotli skia-pathops
pyftsubset package/files/noto-color-emoji-emoji-400-normal.woff2 \
  --unicodes=U+1FA75-1FA77 --drop-tables+=SVG --flavor=woff2 \
  --layout-features='*' --output-file=kk-hearts.woff2
python3 build-kk-hearts.py   # → kk-hearts-v0.woff2
```

Lisans: SIL Open Font License 1.1 (https://openfontlicense.org).
