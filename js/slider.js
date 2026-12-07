let headerSwiper = null;

async function initSlider() {

    if (!window.firebaseReady) {

        window.addEventListener(
            "firebaseReady",
            initSlider,
            { once: true }
        );

        return;
    }

    const wrapper = document.getElementById("headerSlides");

    if (!wrapper) return;

    wrapper.innerHTML = "";

    const photos = await window.firebase.getSliderImages();

    if (typeof renderCoverPlaceholder === "function") renderCoverPlaceholder(photos.length > 0);

    photos.forEach(photo => {

        wrapper.innerHTML += `
            <div class="swiper-slide">
                <img src="${imageSrc(photo, 'full')}" style="${sliderCropStyle(photo.crop)}">
            </div>
        `;

    });

    if (headerSwiper) {
        headerSwiper.destroy(true, true);
    }

    headerSwiper = new Swiper(".header-slider", {

        loop: true,

        speed: 700,

        effect: "slide",

        autoplay: {
            delay: 10000,
            disableOnInteraction: false,
            pauseOnMouseEnter: false
        },

        grabCursor: true,

        allowTouchMove: true

    });

}

async function previewSliderPhoto(event) {

    const input = document.getElementById("sliderPhotoInput");
    const file = event.target.files[0];

    if (!file) return;

    // Önce hangi kısmının görüneceğini ayarla (vazgeçerse yüklenmez)
    const localUrl = URL.createObjectURL(file);
    const crop = await openSliderCropper(localUrl, null, { isNew: true });
    URL.revokeObjectURL(localUrl);

    if (!crop) {
        input.value = "";
        return;
    }

    showToast("🎞️ Fotoğraf yükleniyor…");

    try {

        const prepared = await prepareImage(file);

        await window.firebase.addSliderImage(prepared, crop);

        showToast("🎞️ Kapak fotoğrafı eklendi");

        // Ana sayfadaki kapak hemen güncellensin
        initSlider();
        if (typeof refreshGuide === "function") refreshGuide(true);

    } catch (error) {

        console.error("Slider fotoğrafı eklenemedi:", error);
        showToast("Fotoğraf yüklenemedi, tekrar dene.");

    } finally {

        input.value = "";

    }

}

// ── Ayarlar: kapak fotoğrafları ─────────────────────────────
// Ayarlar'da ilk 3 fotoğraf + "＋"; "Tümü →" ile hepsini gör,
// sırasını ↑ ↓ ile değiştir, sil.

const SLIDER_PREVIEW_COUNT = 3;

let sliderPhotos = [];
let sliderOrderTimer = null;

function loadSliderImagesList() {

    const container = document.getElementById("sliderImagesList");

    if (!container) return;

    window.firebase.listenSliderImages((photos) => {

        // Sıralama kaydedilmeyi beklerken ekrandaki sıra bozulmasın
        if (sliderOrderTimer) return;

        sliderPhotos = photos;

        renderSliderStrip();
        if (document.getElementById("sliderManager")) renderSliderManager();

    });

}

function renderSliderStrip() {

    const container = document.getElementById("sliderImagesList");
    const count = document.getElementById("sliderCount");
    const all = document.getElementById("sliderAllBtn");

    if (!container) return;

    if (count) count.textContent = sliderPhotos.length ? `· ${sliderPhotos.length}` : "";
    if (all) all.style.display = sliderPhotos.length ? "" : "none";

    const shown = sliderPhotos.slice(0, SLIDER_PREVIEW_COUNT);
    const more = sliderPhotos.length - shown.length;

    container.innerHTML = `
        ${shown.map((photo, i) => `
            <button class="slider-thumb" type="button" onclick="openSliderManager()" aria-label="Kapak fotoğrafı ${i + 1}">
                <img src="${imageSrc(photo, 'thumb')}" loading="lazy" alt="">
                <span class="slider-thumb-no">${i + 1}</span>
                ${i === shown.length - 1 && more > 0 ? `<span class="slider-thumb-more">+${more}</span>` : ""}
            </button>
        `).join("")}
        <button class="slider-thumb slider-add" type="button" onclick="document.getElementById('sliderPhotoInput').click()">
            <span>＋</span>
            <small>${sliderPhotos.length ? "Ekle" : "Kapak fotoğrafı ekle"}</small>
        </button>
    `;

    container.classList.toggle("is-empty", !sliderPhotos.length);

}

function openSliderManager() {

    closeSliderManager(true);

    const wrap = document.createElement("div");

    wrap.id = "sliderManager";
    wrap.className = "sm-wrap";

    wrap.innerHTML = `
        <div class="sm-sheet" role="dialog" aria-label="Kapak fotoğrafları">
            <div class="sm-head">
                <div>
                    <div class="sm-title">Kapak Fotoğrafları</div>
                    <div class="sm-sub">Ana sayfada bu sırayla döner. Okla yerini değiştir, “Ayarla” ile görünen kısmını seç.</div>
                </div>
                <button class="sm-close" type="button" aria-label="Kapat" onclick="closeSliderManager()">✕</button>
            </div>
            <div class="sm-list" id="sliderManagerList"></div>
            <button class="sm-add" type="button" onclick="document.getElementById('sliderPhotoInput').click()">＋ Kapak fotoğrafı ekle</button>
        </div>
    `;

    document.body.appendChild(wrap);

    wrap.addEventListener("click", e => { if (e.target === wrap) closeSliderManager(); });

    renderSliderManager();

    requestAnimationFrame(() => wrap.classList.add("show"));

}

function closeSliderManager(instant = false) {

    const wrap = document.getElementById("sliderManager");

    if (!wrap) return false;

    if (instant) {
        wrap.remove();
        return true;
    }

    wrap.classList.remove("show");
    setTimeout(() => wrap.remove(), 260);

    return true;

}

function renderSliderManager() {

    const list = document.getElementById("sliderManagerList");

    if (!list) return;

    if (!sliderPhotos.length) {
        list.innerHTML = `<div class="sm-empty">Henüz kapak fotoğrafı yok.</div>`;
        return;
    }

    const last = sliderPhotos.length - 1;

    list.innerHTML = sliderPhotos.map((photo, i) => `
        <div class="sm-row" data-id="${photo.id}">
            <span class="sm-no">${i + 1}</span>
            <img src="${imageSrc(photo, 'thumb')}" loading="lazy" alt="" style="${sliderCropStyle(photo.crop, true)}">
            <div class="sm-move">
                <button type="button" aria-label="Yukarı taşı" ${i === 0 ? "disabled" : ""} onclick="moveSliderImage('${photo.id}', -1)">
                    <svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>
                </button>
                <button type="button" aria-label="Aşağı taşı" ${i === last ? "disabled" : ""} onclick="moveSliderImage('${photo.id}', 1)">
                    <svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>
                </button>
            </div>
            <button class="sm-crop" type="button" onclick="adjustSliderImage('${photo.id}')">Ayarla</button>
            <button class="sm-del" type="button" aria-label="Sil" onclick="deleteSliderImage('${photo.id}')">🗑️</button>
        </div>
    `).join("");

}

function moveSliderImage(id, dir) {

    const from = sliderPhotos.findIndex(p => p.id === id);
    const to = from + dir;

    if (from < 0 || to < 0 || to >= sliderPhotos.length) return;

    // Kaymayı yumuşat (FLIP)
    const list = document.getElementById("sliderManagerList");
    const before = new Map([...list.querySelectorAll(".sm-row")].map(el => [el.dataset.id, el.getBoundingClientRect().top]));

    const [item] = sliderPhotos.splice(from, 1);
    sliderPhotos.splice(to, 0, item);

    renderSliderManager();
    renderSliderStrip();

    list.querySelectorAll(".sm-row").forEach(el => {
        const prev = before.get(el.dataset.id);
        if (prev === undefined) return;
        const dy = prev - el.getBoundingClientRect().top;
        if (!dy) return;
        el.style.transform = `translateY(${dy}px)`;
        el.style.transition = "none";
        requestAnimationFrame(() => {
            el.style.transition = "transform .25s ease";
            el.style.transform = "";
        });
    });

    list.querySelector(`.sm-row[data-id="${id}"]`)?.classList.add("moved");

    window.appHaptics?.light?.();

    // Art arda basışları tek kayıtta topla
    clearTimeout(sliderOrderTimer);
    sliderOrderTimer = setTimeout(saveSliderOrder, 700);

}

async function saveSliderOrder() {

    const ids = sliderPhotos.map(p => p.id);

    try {
        await window.firebase.reorderSliderImages(ids);
        sliderPhotos.forEach((p, i) => { p.order = i + 1; });
        initSlider();
    } catch (error) {
        console.error("Sıra kaydedilemedi:", error);
        showToast("Sıra kaydedilemedi, tekrar dene.");
    } finally {
        sliderOrderTimer = null;
    }

}

async function deleteSliderImage(id){

    if(!await appConfirm({ icon: "🖼️", title: "Kapak fotoğrafı silinsin mi?", ok: "Sil", danger: true }))
        return;

    await window.firebase.deleteSliderImage(id);

    showToast("🗑️ Kapak fotoğrafı silindi");

    initSlider();

}

// ── Kapak fotoğrafını ayarla ─────────────────────────────────
// Fotoğraf kesilmez; görünen kısım { x, y, zoom } olarak saklanır.
// Fotoğrafın x%/y% noktası çerçevenin x%/y% noktasına oturur, zoom o
// noktanın etrafında büyütür. Aynı kural ana sayfadaki kapakta da
// CSS ile uygulanır, yani ayarlarken gördüğün = ana sayfada göreceğin.

const SLIDER_CROP_DEFAULT = { x: 50, y: 20, zoom: 1 };

function sliderCropStyle(crop, positionOnly = false) {

    const c = { ...SLIDER_CROP_DEFAULT, ...(crop || {}) };
    const pos = `${c.x}% ${c.y}%`;

    if (positionOnly || c.zoom <= 1) return `object-position:${pos};`;

    return `object-position:${pos};transform:scale(${c.zoom});transform-origin:${pos};`;

}

let sliderCropState = null;

function openSliderCropper(src, crop, { isNew = false } = {}) {

    closeSliderCropper(null);

    return new Promise(resolve => {

        const header = document.querySelector("#page-home .header");
        const headerW = header?.offsetWidth || window.innerWidth;
        const headerH = header?.offsetHeight || 220;

        const frameW = Math.min(window.innerWidth - 32, 480);
        const frameH = Math.round(frameW * headerH / headerW);

        const names = document.getElementById("coupleNameDisplay")?.textContent?.trim() || "";

        const wrap = document.createElement("div");
        wrap.id = "sliderCropper";
        wrap.className = "sc-wrap";
        wrap.innerHTML = `
            <div class="sc-sheet" role="dialog" aria-label="Kapağı ayarla">
                <div class="sc-title">Kapağı ayarla</div>
                <div class="sc-sub">Sürükleyerek kaydır, iki parmakla ya da çubukla yakınlaştır.</div>
                <div class="sc-frame" style="width:${frameW}px;height:${frameH}px">
                    <img alt="" draggable="false">
                    <div class="sc-fade"></div>
                    ${names ? `<div class="sc-names">${names.replace(/</g, "&lt;")}</div>` : ""}
                    <div class="sc-grid"></div>
                    <div class="sc-hint">✋ Sürükle</div>
                </div>
                <div class="sc-zoom">
                    <span aria-hidden="true">−</span>
                    <input type="range" min="100" max="300" step="1" aria-label="Yakınlaştır">
                    <span aria-hidden="true">＋</span>
                </div>
                <div class="sc-btns">
                    <button type="button" class="sc-reset">Sıfırla</button>
                    <button type="button" class="sc-save">${isNew ? "Ekle" : "Kaydet"}</button>
                </div>
                <button type="button" class="sc-cancel">Vazgeç</button>
            </div>
        `;

        document.body.appendChild(wrap);

        const img = wrap.querySelector("img");
        const range = wrap.querySelector("input");

        sliderCropState = {
            wrap, img, range, resolve, frameW, frameH,
            crop: { ...SLIDER_CROP_DEFAULT, ...(crop || {}) },
            iw: 0, ih: 0
        };

        img.onload = () => {
            sliderCropState.iw = img.naturalWidth;
            sliderCropState.ih = img.naturalHeight;
            applySliderCrop();
        };
        img.src = src;

        range.value = Math.round(sliderCropState.crop.zoom * 100);
        range.oninput = () => {
            sliderCropState.crop.zoom = range.value / 100;
            applySliderCrop();
        };

        wrap.querySelector(".sc-reset").onclick = () => {
            sliderCropState.crop = { ...SLIDER_CROP_DEFAULT };
            range.value = 100;
            applySliderCrop();
            window.appHaptics?.light?.();
        };
        wrap.querySelector(".sc-save").onclick = () => closeSliderCropper({ ...sliderCropState.crop });
        wrap.querySelector(".sc-cancel").onclick = () => closeSliderCropper(null);
        wrap.addEventListener("click", e => { if (e.target === wrap) closeSliderCropper(null); });

        bindSliderCropGestures(wrap.querySelector(".sc-frame"));

        applySliderCrop();
        requestAnimationFrame(() => wrap.classList.add("show"));

    });

}

function applySliderCrop() {

    const st = sliderCropState;
    if (!st) return;

    st.img.setAttribute("style", sliderCropStyle(st.crop));

}

// Çerçevede fotoğrafın ne kadar taştığı (sürükleme hızını buna göre ayarlarız)
function sliderCropOverflow() {

    const st = sliderCropState;

    if (!st?.iw || !st?.ih) return { ox: 0, oy: 0 };

    const scale = Math.max(st.frameW / st.iw, st.frameH / st.ih) * st.crop.zoom;

    return {
        ox: st.iw * scale - st.frameW,
        oy: st.ih * scale - st.frameH
    };

}

function bindSliderCropGestures(frame) {

    const pointers = new Map();
    let pinch = null;

    const hideHint = () => frame.querySelector(".sc-hint")?.remove();

    frame.addEventListener("pointerdown", e => {
        frame.setPointerCapture?.(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        hideHint();
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: sliderCropState.crop.zoom };
        }
    });

    frame.addEventListener("pointermove", e => {

        const prev = pointers.get(e.pointerId);
        if (!prev || !sliderCropState) return;

        const cur = { x: e.clientX, y: e.clientY };
        pointers.set(e.pointerId, cur);

        const c = sliderCropState.crop;

        if (pointers.size >= 2 && pinch) {
            const [a, b] = [...pointers.values()];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            c.zoom = Math.min(3, Math.max(1, pinch.zoom * dist / (pinch.dist || 1)));
            sliderCropState.range.value = Math.round(c.zoom * 100);
            applySliderCrop();
            return;
        }

        // Fotoğraf parmakla birlikte gitsin: kaydırma, taşan kısma oranla
        const { ox, oy } = sliderCropOverflow();
        if (ox > 0.5) c.x = Math.min(100, Math.max(0, c.x - (cur.x - prev.x) / ox * 100));
        if (oy > 0.5) c.y = Math.min(100, Math.max(0, c.y - (cur.y - prev.y) / oy * 100));

        applySliderCrop();

    });

    const end = e => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
    };

    frame.addEventListener("pointerup", end);
    frame.addEventListener("pointercancel", end);

}

function closeSliderCropper(result) {

    const st = sliderCropState;

    if (!st) return false;

    sliderCropState = null;

    st.wrap.classList.remove("show");
    setTimeout(() => st.wrap.remove(), 240);

    st.resolve(result);

    return true;

}

async function adjustSliderImage(id) {

    const photo = sliderPhotos.find(p => p.id === id);
    if (!photo) return;

    const crop = await openSliderCropper(imageSrc(photo, "full"), photo.crop);
    if (!crop) return;

    try {
        await window.firebase.updateSliderCrop(id, crop);
        photo.crop = crop;
        renderSliderManager();
        initSlider();
        showToast("🖼️ Kapak ayarlandı");
    } catch (error) {
        console.error("Kapak ayarı kaydedilemedi:", error);
        showToast("Kaydedilemedi, tekrar dene.");
    }

}
