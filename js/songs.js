let currentSongs = [];

function loadSongs() {

    
    const list = document.getElementById("songsList");

    if (!window.firebaseReady) {

        list.innerHTML = "Bağlanıyor...";

        window.addEventListener(
            "firebaseReady",
            loadSongs,
            { once: true }
        );

        return;

    }

    list.innerHTML = "Yükleniyor...";

    window.firebase.listenSongs(window.songsHandler = (songs) => {

        currentSongs = songs;

        // Boşken üstteki "Yeni …" düğmesi gizlenir, boş ekranın düğmesi yeter
        document.getElementById("page-our-songs")?.classList.toggle("page-empty", songs.length === 0);

        if (typeof renderBizInfo === "function" && typeof guideSummary !== "undefined" && guideSummary) {
            guideSummary.songs = songs.length;
            renderBizInfo();
        }

        if (songs.length === 0) {

            list.innerHTML = emptySongsHtml();

            return;
 
        }

        renderSongsList();

        backfillSpotifyCovers(songs);

    });

}

// ── Liste: filtreler (Tümü · Favoriler · kimin eklediği) ─────

let songFilter = "all";
const openSongNotes = new Set();

// "Dilara'nın", "Berk'in"
function songGenitive(name) {
    return typeof gameNameWith === "function" ? gameNameWith(name, "gen") : `${name}'in`;
}

function songMatchesFilter(song, filter) {
    if (filter === "fav") return !!song.favorite;
    if (filter === "mine") return authorInfo(song).mine;
    if (filter === "partner") return !authorInfo(song).mine;
    return true;
}

// Fotoğraflarla ortak filtre satırı
function renderFavChips(chips, active, onPick) {
    return `<div class="fav-chips" role="tablist">${chips.map(c => `
        <button type="button" role="tab" class="${c.id === active ? "on" : ""}" aria-selected="${c.id === active}"
            onclick="${onPick}('${c.id}')">${c.label}${typeof c.count === "number" ? `<span class="cnt">${c.count}</span>` : ""}</button>`).join("")}
    </div>`;
}

function renderSongsList() {

    const list = document.getElementById("songsList");

    if (!list || !currentSongs.length) return;

    const count = f => currentSongs.filter(s => songMatchesFilter(s, f)).length;
    const partner = coupleNames.partner || "Partnerin";
    const me = coupleNames.me || "Sen";

    const chips = [
        { id: "all", label: "Tümü", count: currentSongs.length },
        { id: "fav", label: "★ Favoriler", count: count("fav") },
        { id: "partner", label: `${coupleHearts.partner} ${escapeSongHtml(songGenitive(partner))}`, count: count("partner") },
        { id: "mine", label: `${coupleHearts.me} ${escapeSongHtml(songGenitive(me))}`, count: count("mine") }
    ];

    const shown = currentSongs.filter(s => songMatchesFilter(s, songFilter));

    const empty = songFilter === "fav"
        ? `<div class="fav-empty">Henüz favori şarkınız yok.<br>Bir şarkının yanındaki <b>☆</b> ile ekleyin.</div>`
        : `<div class="fav-empty">Burada henüz şarkı yok.</div>`;

    list.innerHTML = renderFavChips(chips, songFilter, "setSongFilter")
        + (shown.length ? shown.map(renderSongCard).join("") : empty);

}

function setSongFilter(filter) {
    songFilter = filter;
    window.appHaptics?.light?.();
    renderSongsList();
}

async function toggleSongFavorite(event, id) {

    event.stopPropagation();

    const song = currentSongs.find(s => s.id === id);
    if (!song) return;

    const value = !song.favorite;
    song.favorite = value;
    window.appHaptics?.light?.();
    renderSongsList();

    try {
        await window.firebase.setFavorite("songs", id, value);
        if (value) showToast("★ Favorilere eklendi");
    } catch (error) {
        console.error("Favori kaydedilemedi:", error);
        song.favorite = !value;
        renderSongsList();
        showToast("Kaydedilemedi, tekrar dene.");
    }

}

// Not tek satır görünür; 💬 satırına dokununca aşağı doğru açılır
function toggleSongNote(event, id) {

    event.stopPropagation();

    const card = event.currentTarget.closest(".song-card");
    const open = !openSongNotes.has(id);

    if (open) openSongNotes.add(id); else openSongNotes.delete(id);

    card?.classList.toggle("note-open", open);
    card?.querySelector(".song-note-peek")?.setAttribute("aria-expanded", String(open));

}

// ── Platform algılama ve oEmbed ─────────────────────────────

function detectSongPlatform(link) {

    const url = (link || "").toLowerCase();

    if (url.includes("spotify.com") || url.includes("spotify.link")) return "spotify";
    if (url.includes("music.youtube.com")) return "ytmusic";
    if (url.includes("youtube.com") || url.includes("youtu.be")) return "youtube";

    return null;

}

const SONG_PLATFORM_ICONS = {

    spotify: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.6 14.4a.6.6 0 0 1-.9.2c-2.4-1.5-5.4-1.8-8.9-1a.6.6 0 1 1-.3-1.2c3.9-.9 7.2-.5 9.9 1.1.3.2.4.6.2.9Zm1.2-2.8a.8.8 0 0 1-1 .3c-2.7-1.7-6.9-2.2-10.1-1.2a.8.8 0 0 1-.5-1.5c3.7-1.1 8.3-.6 11.4 1.4.4.2.5.7.2 1Zm.1-2.9C14.7 8.8 9.4 8.6 6.3 9.5a.9.9 0 1 1-.5-1.8c3.5-1.1 9.4-.9 13 1.3a.9.9 0 0 1-.9 1.7Z"/></svg>`,

    youtube: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.8 3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .5-4.8 31 31 0 0 0-.5-4.8ZM9.7 15.1V8.9l5.8 3.1-5.8 3.1Z"/></svg>`,

    ytmusic: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 15.5a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11Zm-1.8-8.2v5.4L14.9 12l-4.7-2.7Z"/></svg>`,

    other: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="16" r="2"/></svg>`

};

async function fetchSongMeta(link) {

    const platform = detectSongPlatform(link);

    if (!platform) return { platform: null };

    const endpoint = platform === "spotify"
        ? `https://open.spotify.com/oembed?url=${encodeURIComponent(link)}`
        : `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link)}`;

    try {

        const res = await fetch(endpoint);

        if (!res.ok) return { platform };

        const data = await res.json();

        // YouTube: "Sanatçı - Topic" / "SanatçıVEVO" gibi kanal adlarını temizle
        const artist = (data.author_name || "")
            .replace(/\s*-\s*Topic$/i, "")
            .replace(/VEVO$/i, "")
            .trim();

        return {
            platform,
            title: (data.title || "").trim(),
            artist: platform === "spotify" ? "" : artist,
            cover: platform === "spotify" ? (data.thumbnail_url || null) : null
        };

    } catch (e) {

        console.warn("Şarkı bilgisi alınamadı:", e);

        return { platform };

    }

}

// Formdaki son algılanan bilgiler
let songLinkMeta = { platform: null, cover: null };
let songLinkTimer = null;
let songLinkRequestId = 0;
const songArtistPlaceholder = document.getElementById("songArtist")?.placeholder || "Sanatçı";

function onSongLinkInput() {

    clearTimeout(songLinkTimer);

    songLinkTimer = setTimeout(async () => {

        const link = document.getElementById("songLink").value.trim();
        const preview = document.getElementById("songLinkPreview");
        const platform = detectSongPlatform(link);

        songLinkMeta = { platform, cover: null };

        if (!link || !platform) {
            preview.style.display = "none";
            preview.innerHTML = "";
            return;
        }

        preview.style.display = "flex";
        preview.innerHTML = renderSongPreview(platform, null, "Bilgiler alınıyor…");

        const requestId = ++songLinkRequestId;
        const meta = await fetchSongMeta(link);

        // Bu arada link değiştiyse eski cevabı yok say
        if (requestId !== songLinkRequestId) return;

        songLinkMeta = { platform, cover: meta.cover || null };

        const titleInput = document.getElementById("songTitle");
        const artistInput = document.getElementById("songArtist");

        if (meta.title && !titleInput.value.trim()) titleInput.value = meta.title;
        if (meta.artist && !artistInput.value.trim()) artistInput.value = meta.artist;

        preview.innerHTML = renderSongPreview(
            platform,
            meta.cover,
            meta.title || "Link tanındı"
        );

        // Spotify'ın hızlı bilgisi sanatçıyı vermiyor: sunucudan iste
        if (platform === "spotify" && !artistInput.value.trim()) {

            artistInput.placeholder = "Sanatçı aranıyor…";

            const extra = await window.firebase.getSongMeta?.(link).catch(() => null);

            artistInput.placeholder = songArtistPlaceholder;

            if (requestId !== songLinkRequestId || !extra) return;

            if (extra.artist && !artistInput.value.trim()) artistInput.value = extra.artist;
            if (extra.title && !titleInput.value.trim()) titleInput.value = extra.title;
            if (!songLinkMeta.cover && extra.cover) {
                songLinkMeta.cover = extra.cover;
                preview.innerHTML = renderSongPreview(platform, extra.cover, extra.title || meta.title || "Link tanındı");
            }

        }

    }, 350);

}

function songPlatformLabel(platform) {

    return {
        spotify: "Spotify",
        youtube: "YouTube",
        ytmusic: "YouTube Music"
    }[platform] || "Link";

}

function renderSongArt(platform, cover, sizeClass = "") {

    if (cover) {
        return `<img class="song-art ${sizeClass}" src="${escapeSongHtml(cover)}" alt="" loading="lazy">`;
    }

    const key = SONG_PLATFORM_ICONS[platform] ? platform : "other";

    return `<div class="song-art song-art-icon is-${key} ${sizeClass}">${SONG_PLATFORM_ICONS[key]}</div>`;

}

function renderSongPreview(platform, cover, text) {

    return `
        ${renderSongArt(platform, cover, "song-art-sm")}
        <div class="song-preview-text">
            <div class="song-preview-platform is-${platform}">${songPlatformLabel(platform)}</div>
            <div class="song-preview-title">${escapeSongHtml(text)}</div>
        </div>
    `;

}

// ── Kart ─────────────────────────────────────────────────────

function escapeSongHtml(value) {

    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

}

function renderSongCard(song) {

    const date = song.createdAt?.toDate?.();

    const dateStr = date
        ? date.toLocaleDateString("tr-TR", { day: "numeric", month: "short" })
        : "";

    const platform = song.platform || detectSongPlatform(song.link);
    const cleanNote = (song.note || "").trim();

    const author = authorInfo(song);
    const authorName = author.name;
    const authorEmoji = author.emoji || coupleHearts.partner;

    const title = song.title || "İsimsiz şarkı";
    const noteOpen = openSongNotes.has(song.id);

    const sub = [song.artist, dateStr].filter(Boolean).map(escapeSongHtml).join(" · ");

    return `
        <div class="song-card${noteOpen ? " note-open" : ""}" onclick="openSongLink('${song.id}')">

            <div class="song-row">

                ${renderSongArt(platform, song.cover)}

                <div class="song-body">
                    <div class="song-title">${escapeSongHtml(title)}</div>
                    <div class="song-sub">${sub}</div>
                    ${cleanNote
                        ? `<button type="button" class="song-note-peek" aria-expanded="${noteOpen}" onclick="toggleSongNote(event, '${song.id}')">
                               <span class="song-note-icon" aria-hidden="true">💬</span><span class="song-note-line">${escapeSongHtml(cleanNote.replace(/\s+/g, " "))}</span>
                           </button>`
                        : ""
                    }
                </div>

                <div class="song-side">
                    <span class="song-author-dot" title="${escapeSongHtml(authorName)}">${authorEmoji}</span>
                    <button
                        class="song-fav-btn${song.favorite ? " on" : ""}"
                        type="button"
                        aria-label="${song.favorite ? "Favorilerden çıkar" : "Favorilere ekle"}"
                        aria-pressed="${!!song.favorite}"
                        onclick="toggleSongFavorite(event, '${song.id}')">${song.favorite ? "★" : "☆"}</button>
                    <button
                        class="song-menu-btn"
                        aria-label="Şarkı menüsü"
                        onclick="openSongMenu(event, '${song.id}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                            <circle cx="12" cy="5" r="1.8"/>
                            <circle cx="12" cy="12" r="1.8"/>
                            <circle cx="12" cy="19" r="1.8"/>
                        </svg>
                    </button>
                </div>

            </div>

            ${cleanNote
                ? `<div class="song-note-wrap"><div class="song-note" onclick="toggleSongNote(event, '${song.id}')">${formatMemoryText(cleanNote)}</div></div>`
                : ""
            }

        </div>
    `;

}

function openSongLink(id) {

    const song = currentSongs.find(s => s.id === id);

    if (!song?.link) return;

    window.open(song.link, "_blank");

    // Açtığın şarkı otomatik "şu an dinliyorum" olur (js/nowplaying.js)
    if (typeof autoShareNowPlaying === "function") {
        autoShareNowPlaying({
            link: song.link,
            platform: song.platform || detectSongPlatform(song.link),
            title: song.title || "",
            artist: song.artist || "",
            cover: song.cover || null
        });
    }

}

// Eski Spotify şarkılarına bir kez kapak ekle
const songCoverChecked = new Set();

async function backfillSpotifyCovers(songs) {

    for (const song of songs) {

        if (song.cover || songCoverChecked.has(song.id)) continue;
        if (detectSongPlatform(song.link) !== "spotify") continue;

        songCoverChecked.add(song.id);

        const meta = await fetchSongMeta(song.link);

        if (!meta.cover) continue;

        try {
            await window.firebase.updateSong(song.id, {
                cover: meta.cover,
                platform: "spotify"
            });
        } catch (e) {
            console.warn("Kapak kaydedilemedi:", e);
        }

    }

}

async function saveSong() {

    const link = document.getElementById("songLink").value.trim();
    const title = document.getElementById("songTitle").value.trim();
    const artist = document.getElementById("songArtist").value.trim();
    const note = document.getElementById("songNote").value.trim();

    if (!link) {

        showToast("Önce bir şarkı linki gir 💜");

        return;

    }

    try {

        // Önizleme henüz bitmediyse platformu yine de kaydet
        const platform = detectSongPlatform(link);
        const cover = songLinkMeta.platform === platform ? songLinkMeta.cover : null;

        await window.firebase.addSong(
            link,
            title,
            artist,
            note,
            platform,
            cover
        );

        closeSongForm();

        document.getElementById("songLink").value = "";
        document.getElementById("songTitle").value = "";
        document.getElementById("songArtist").value = "";
        document.getElementById("songNote").value = "";

        showToast("🎵 Şarkı bırakıldı");

    } catch (e) {

        if (e?.code === "permission-denied" && typeof checkMediaQuota === "function" && !checkMediaQuota("songs")) return;

        showToast("Şarkı eklenemedi, tekrar dene.");
        console.error(e);

    }

}

async function deleteSong(id) {

    if (!await appConfirm({ icon: "🎵", title: "Bu şarkı silinsin mi?", ok: "Sil", danger: true })) return;

    try {

        await window.firebase.deleteSong(id);

        showToast("🎵 Şarkı silindi.");

    } catch (e) {

        showToast("Silinemedi: " + e.message);

    }

}

function openSongMenu(event, songId) {

    event.stopPropagation();

    openActionMenu("song", songId);

}

function openSongForm() {

    if (typeof checkMediaQuota === "function" && !checkMediaQuota("songs")) return;

    const form = document.getElementById("songForm");
    const container = document.getElementById("songFormContainer");

    container.appendChild(form);

    form.style.display = "block";

    document.getElementById("modalOverlay").classList.add("active");
    document.getElementById("songModal").classList.add("active");

}

function closeSongForm() {

    document.getElementById("modalOverlay").classList.remove("active");
    document.getElementById("songModal").classList.remove("active");

    resetSongForm();

}

function resetSongForm() {

    document.getElementById("songLink").value = "";
    document.getElementById("songTitle").value = "";
    document.getElementById("songArtist").value = "";
    document.getElementById("songNote").value = "";

    const preview = document.getElementById("songLinkPreview");

    if (preview) {
        preview.style.display = "none";
        preview.innerHTML = "";
    }

    songLinkMeta = { platform: null, cover: null };

}
