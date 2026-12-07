let galleryItems = [];
// Filtreye göre ekranda görünenler (openImage bu listenin sırasını kullanır)
let galleryShown = [];
let galleryFilter = "all";

const GALLERY_KIND = { photo: "photos", memory: "memories", dream: "dreams" };

async function getGalleryItems() {

    const [memories, dreams] = await Promise.all([
        window.firebase.getMemories(),
        window.firebase.getDreams().catch(() => [])
    ]);
    const photos = (await window.firebase.getPhotos())
    .map(p => ({
        ...p,
        type: "photo"
    }));

    const memoryPhotos = memories
        .filter(m => hasImage(m))
        .map(m => ({
            id: m.id,
            image: m.image,
            imageUrl: m.imageUrl,
            thumbUrl: m.thumbUrl,
            together: m.together,
            favorite: !!m.favorite,
            width: m.width,
            height: m.height,
            createdAt: m.createdAt,
            type: "memory",
            text: m.text,
            author: m.author,
            authorId: m.authorId
        }));

    // Gerçekleşen hayallerin fotoğrafları (✨ rozetiyle)
    const dreamPhotos = dreams
        .filter(d => d.completed && hasImage(d))
        .map(d => ({
            id: d.id,
            imageUrl: d.imageUrl,
            thumbUrl: d.thumbUrl,
            favorite: !!d.favorite,
            width: d.width,
            height: d.height,
            createdAt: d.photoAt || d.completedAt || d.createdAt,
            type: "dream",
            text: `${d.emoji || "✨"} ${d.title || ""}`,
            authorId: d.authorId,
            author: d.author
        }));

    return [...memoryPhotos, ...dreamPhotos, ...photos]
        .sort((a, b) => {

            const ta = a.createdAt?.seconds || 0;
            const tb = b.createdAt?.seconds || 0;

            return tb - ta;

        });

}

function getMonthTitle(createdAt) {

    if (!createdAt?.seconds) return "";

    const date = new Date(createdAt.seconds * 1000);

    return date.toLocaleDateString("tr-TR", {
        year: "numeric",
        month: "long"
    });

}

function groupPhotosByMonth(photos) {

    const groups = {};

    photos.forEach(photo => {

        const month = getMonthTitle(photo.createdAt);

        if (!groups[month]) {
            groups[month] = [];
        }

        groups[month].push(photo);

    });

    return groups;

}

async function loadPhotos() {

    const grid = document.getElementById("photosGrid");

    if (!grid) return;

    grid.innerHTML = "";

    galleryItems = await getGalleryItems();

    renderGallery();

}

function galleryMatches(item, filter) {
    if (filter === "fav") return !!item.favorite;
    if (filter === "together") return !!item.together;
    if (filter === "dream") return item.type === "dream";
    return true;
}

function setGalleryFilter(filter) {
    galleryFilter = filter;
    window.appHaptics?.light?.();
    renderGallery();
}

function renderGallery() {

    const grid = document.getElementById("photosGrid");

    if (!grid) return;

    grid.innerHTML = "";
    galleryShown = [];

    if (!galleryItems.length) {
        grid.innerHTML = typeof emptyPhotosHtml === "function" ? emptyPhotosHtml() : "";
        grid.classList.add("is-empty");
        return;
    }

    grid.classList.remove("is-empty");

    const count = f => galleryItems.filter(i => galleryMatches(i, f)).length;
    const chips = [
        { id: "all", label: "Tümü", count: galleryItems.length },
        { id: "fav", label: "★ Favoriler", count: count("fav") }
    ];
    if (count("together")) chips.push({ id: "together", label: "💞 Birlikte", count: count("together") });
    if (count("dream")) chips.push({ id: "dream", label: "✨ Hayaller", count: count("dream") });

    // Filtre seçenekleri boşaldıysa (ör. son favori kaldırıldı) Tümü'ne dönme: boş mesaj göster
    if (!chips.some(c => c.id === galleryFilter)) galleryFilter = "all";

    grid.insertAdjacentHTML("beforeend", typeof renderFavChips === "function"
        ? renderFavChips(chips, galleryFilter, "setGalleryFilter")
        : "");

    galleryShown = galleryItems.filter(i => galleryMatches(i, galleryFilter));

    if (!galleryShown.length) {
        grid.insertAdjacentHTML("beforeend", galleryFilter === "fav"
            ? `<div class="fav-empty">Henüz favori fotoğrafınız yok.<br>Bir fotoğrafı açıp <b>☆</b>'a dokunun.</div>`
            : `<div class="fav-empty">Burada henüz fotoğraf yok.</div>`);
        return;
    }

    const groups = groupPhotosByMonth(galleryShown);

    let globalIndex = 0;

    Object.entries(groups).forEach(([month, photos]) => {

        grid.insertAdjacentHTML(
            "beforeend",
            `
            <div class="photos-month-title">

                <div class="photos-month-name">
                    ${month}
                </div>

                <div class="photos-month-count">
                    ${photos.length} fotoğraf
                </div>

            </div>
            `
        );

        photos.forEach(photo => {

            const html = `
                <div class="photo-card">

                    ${photo.together ? `<span class="together-dot" title="Birlikteydik">💞</span>` : ""}
                    ${photo.favorite ? `<span class="photo-fav" aria-label="Favori">★</span>` : ""}

                    <div class="photo-cell">
                        <img
                            src="${imageSrc(photo, 'thumb')}"
                            class="photo-item"
                            loading="lazy"
                            decoding="async"
                            onclick="openImage(${globalIndex})">
                    </div>

                    ${
                        photo.type === "memory"
                            ? `
                                <div class="memory-badge">

                                    <svg
                                        width="14"
                                        height="14"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="2"
                                        stroke-linecap="round"
                                        stroke-linejoin="round">

                                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                        <path d="M14 2v6h6"/>
                                        <path d="M8 13h8"/>
                                        <path d="M8 17h5"/>

                                    </svg>

                                </div>
                            `
                            : ""
                    }

                    ${photo.type === "dream" ? `<div class="memory-badge dream-badge">✨</div>` : ""}

                    ${
                        photo.type === "photo"
                            ? `
                                <button
                                    class="photo-menu-btn"
                                    onclick="openPhotoMenu(event, '${photo.id}')">

                                    <svg
                                        width="16"
                                        height="16"
                                        viewBox="0 0 24 24"
                                        fill="currentColor">

                                        <circle cx="12" cy="5" r="1.8"/>
                                        <circle cx="12" cy="12" r="1.8"/>
                                        <circle cx="12" cy="19" r="1.8"/>

                                    </svg>

                                </button>
                            `
                            : ""
                    }

                </div>
            `;

            grid.insertAdjacentHTML("beforeend", html);

            globalIndex++;

        });

    });

}

let selectedGalleryPhoto = null;

function selectPhoto(){

    if (typeof checkMediaQuota === "function" && !checkMediaQuota("photos")) return;

    document.getElementById("galleryPhotoInput").click();

}

async function previewGalleryPhoto(event) {

    const input = document.getElementById("galleryPhotoInput");
    const file = event.target.files[0];

    if (!file) return;

    showToast("📷 Fotoğraf yükleniyor…");

    try {

        const prepared = await prepareImage(file);

        await window.firebase.addPhoto(prepared);

        showToast("📷 Fotoğraf eklendi");

        loadPhotos();

    } catch (error) {

        console.error("Fotoğraf eklenemedi:", error);

        // Kota başka telefondan dolmuş olabilir (kurallar reddeder)
        if (error?.code === "permission-denied" && typeof checkMediaQuota === "function" && !checkMediaQuota("photos")) return;

        showToast("Fotoğraf yüklenemedi, tekrar dene.");

    } finally {

        input.value = "";

    }

}

let selectedPhotoId = null;

function openPhotoMenu(event, photoId){

    event.stopPropagation();

    openActionMenu("photo", photoId);

}

async function deleteSelectedPhoto(){

    if(!selectedPhotoId) return;

    await window.firebase.deletePhoto(selectedPhotoId);

    selectedPhotoId = null;

    showToast("🗑️ Fotoğraf silindi");

    loadPhotos();

}

// ── Favori (★) — ortak: biriniz işaretleyince ikinizde de favori ──

let viewerFavItem = null;

function renderViewerFav() {

    const btn = document.getElementById("viewerFavBtn");
    if (!btn) return;

    btn.style.display = viewerFavItem ? "" : "none";
    if (!viewerFavItem) return;

    const on = !!viewerFavItem.favorite;
    btn.classList.toggle("on", on);
    btn.textContent = on ? "★" : "☆";
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? "Favorilerden çıkar" : "Favorilere ekle");

}

async function toggleViewerFavorite(event) {

    event?.stopPropagation();

    const item = viewerFavItem;
    const kind = item && GALLERY_KIND[item.type];
    if (!kind) return;

    const value = !item.favorite;
    item.favorite = value;
    renderViewerFav();
    window.appHaptics?.light?.();

    try {
        await window.firebase.setFavorite(kind, item.id, value);
        if (value) showToast("★ Favorilere eklendi");
        renderGallery();
    } catch (error) {
        console.error("Favori kaydedilemedi:", error);
        item.favorite = !value;
        renderViewerFav();
        showToast("Kaydedilemedi, tekrar dene.");
    }

}
