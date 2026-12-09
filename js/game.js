// ─────────────────────────────────────────────────────────────
// Oyun odası · Aynı Kafa
//
// Alt menüde "Oyun" sekmesi. İkiniz de uygulamadayken canlı oynanır:
// aynı ipucu iki telefonda aynı anda çıkar, 20 saniyede aklına gelen
// ilk kelimeyi yazarsın; aynıysa (ya da çok yakınsa) puan.
//
// Akış (games/{id}):
//   invited ──Katıl──▶ playing: countdown → play → reveal → play … ──▶ done
//      └─ declined / expired / cancelled          └─ abandoned (biri ayrıldı)
//   Aşamaları iki telefon da ilerletebilir; advanceGame() aynı anda
//   denemelerde sadece birini geçirir. Süreler sunucu saatine göre
//   (online/ kaydından telefonun saat kayması hesaplanır).
//
// Çevrimiçi: online/{coupleId}_{uid}. Uygulama ekrandayken ~25 sn'de bir
// yenilenir, arka plana alınınca kapanır. Sadece oyun için kullanılır.
// ─────────────────────────────────────────────────────────────

const GAME_COUNTDOWN_MS = 3000;
const GAME_INVITE_MS = 40000;
const GAME_ONLINE_MS = 75000;           // son sinyal bundan eskiyse çevrimdışı
const GAME_HEARTBEAT_MS = 25000;
const GAME_GONE_MS = 30000;             // oyun sırasında bu kadar yoksa oyun biter
const GAME_STALE_MS = 2 * 60 * 1000;    // aşaması bu kadar ilerlemeyen oyun ölüdür
const GAME_ROUND_OPTIONS = [5, 10, 20];

// Oyun türleri. Süre sınırları kurallarla aynı (firestore.rules: 3–30 sn).
const GAME_KINDS = {
    aynikafa: {
        emoji: "🧠", title: "Aynı Kafa", topics: () => GAME_TOPICS,
        secMin: 10, secMax: 30, secStep: 5, secDefault: 20, revealMs: 4500,
        scoreLabel: "Aynı kafa", inviteVerb: "Aynı Kafa'ya"
    },
    bumu: {
        emoji: "⚡", title: "Bu mu, O mu?", topics: () => BUMU_TOPICS,
        secMin: 3, secMax: 10, secStep: 1, secDefault: 5, revealMs: 3500,
        scoreLabel: "Aynı", inviteVerb: "Bu mu, O mu?'ya"
    }
};

function gameKind(g) {
    return GAME_KINDS[g?.game] ? g.game : "aynikafa";
}

function gameKindOf(g) {
    return GAME_KINDS[gameKind(g)];
}

// Her oyunun kendi ayarı: { rounds, topic, sec }
function gameSettings(kind) {

    const k = GAME_KINDS[kind];
    let saved = {};

    try { saved = JSON.parse(localStorage.getItem(`gameSettings_${kind}`) || "{}"); } catch {}

    // Aynı Kafa'nın eski ayarları
    if (kind === "aynikafa" && !saved.rounds) {
        saved = { rounds: gameRounds, topic: gameTopic, sec: gameRoundSec };
    }

    const sec = Math.min(k.secMax, Math.max(k.secMin, Number(saved.sec) || k.secDefault));
    const topics = k.topics().map(t => t.key);

    return {
        rounds: GAME_ROUND_OPTIONS.includes(saved.rounds) ? saved.rounds : 10,
        topic: topics.includes(saved.topic) ? saved.topic : "mix",
        sec
    };

}

function saveGameSettings(kind, patch) {
    const next = { ...gameSettings(kind), ...patch };
    try { localStorage.setItem(`gameSettings_${kind}`, JSON.stringify(next)); } catch {}
    return next;
}

let gameStarted = false;
let gameOnline = {};                    // uid → { on, at, local }
let gameGames = [];
let gameOffset = 0;                     // sunucu saati - telefon saati (ms)
let gameRounds = 10;
let gameTopic = "mix";
let gameRoundSec = 20;                  // tur süresi: 10–30 sn, 5'er adım
let gameView = "";                      // ekrandaki görünümün anahtarı
let gameStageKey = "";
let gameTicker = null;
let gameAdvancing = {};                 // aynı geçişi üst üste denememek için
let gameNotified = new Set();           // "müsait değil" bildirimi gösterilenler
let gamePartnerGoneAt = 0;
let gameInviteShown = null;
let gameSentRound = null;               // bu turda cevabımı gönderdim mi

try {
    gameRounds = Number(localStorage.getItem("gameRounds")) || 10;
    gameTopic = localStorage.getItem("gameTopic") || "mix";
    gameRoundSec = Math.min(30, Math.max(10, Number(localStorage.getItem("gameRoundSec")) || 20));
} catch {}

// ── Yardımcılar ─────────────────────────────────────────────

function gameMe() {
    return window.firebase?.getCurrentAuthUser?.()?.uid;
}

function gamePartner() {
    return window.couplePartnerUid || null;
}

function gamePartnerName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.partner : "";
    return raw && raw !== "Ben" ? raw : "Sevgilin";
}

function gameMyName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.me : "";
    return raw && raw !== "Sen" ? raw : "Sen";
}

function gameHeart(uid) {
    if (typeof coupleHearts === "undefined") return "💜";
    return (uid === gameMe() ? coupleHearts.me : coupleHearts.partner) || "💜";
}

function gameEsc(v) {
    return String(v ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function gameNow() {
    return Date.now() + gameOffset;
}

function gameIsOnline(uid) {
    const o = uid ? gameOnline[uid] : null;
    return !!(o && o.on && gameNow() - o.at < GAME_ONLINE_MS);
}

function gamePartnerOnline() {
    return gameIsOnline(gamePartner());
}

function gamePrompt(raw) {
    const [emoji, ...rest] = String(raw || "").split("|");
    return { emoji: rest.length ? emoji : "🧠", text: rest.length ? rest.join("|") : emoji };
}

// Oyunun tur süresi (eski oyunlarda 20 sn)
function gameRoundMs(g) {
    const k = gameKindOf(g);
    const sec = Number(g?.roundSec) || k.secDefault;
    return Math.min(k.secMax, Math.max(k.secMin, sec)) * 1000;
}

// "🌊 Deniz|⛰️ Dağ" → [{ emoji, text }, { emoji, text }]
function gameOptions(raw) {
    return String(raw || "").split("|").slice(0, 2).map(part => {
        const m = part.trim().match(/^(\S+)\s+(.+)$/);
        return m ? { emoji: m[1], text: m[2] } : { emoji: "", text: part.trim() };
    });
}

// ── Eşleşme: büyük/küçük harf, i/ı, ş/s … fark etmez ────────

function gameNorm(text) {
    return String(text || "")
        .toLocaleLowerCase("tr-TR")
        .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
        .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9]/g, "");
}

function gameDistance(a, b) {

    if (Math.abs(a.length - b.length) > 1) return 2;

    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);

    for (let i = 1; i <= a.length; i++) {
        let diag = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = prev[j];
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
            diag = tmp;
        }
    }

    return prev[b.length];

}

// "same" | "near" | "no" | "empty"
function gameMatch(a, b) {

    const rawA = String(a || "").trim();
    const rawB = String(b || "").trim();

    if (!rawA || !rawB) return "empty";

    const x = gameNorm(rawA);
    const y = gameNorm(rawB);

    // Sadece emoji yazılmışsa olduğu gibi karşılaştır
    if (!x || !y) return rawA === rawB ? "same" : "no";

    if (x === y) return "same";

    const short = x.length <= y.length ? x : y;
    const long = short === x ? y : x;

    // "deniz" ≈ "denize girmek", "kahve" ≈ "kahveyi"
    if (short.length >= 3 && long.includes(short)) return "near";

    // "kahvesi" ≈ "kahveyi": ortak kök
    let prefix = 0;
    while (prefix < short.length && short[prefix] === long[prefix]) prefix++;
    if (prefix >= 5) return "near";

    // Tek harf yazım hatası
    if (short.length >= 5 && gameDistance(x, y) <= 1) return "near";

    return "no";

}

function gameAnswers(g, round) {
    return g?.answers?.[round] || {};
}

function gameRoundResult(g, round) {
    const a = gameAnswers(g, round);
    if (gameKind(g) === "bumu") {
        const x = a[g.hostId], y = a[g.guestId];
        if (!x || !y) return "empty";
        return x === y ? "same" : "no";
    }
    return gameMatch(a[g.hostId], a[g.guestId]);
}

function gameScore(g, upto = g.round) {
    let score = 0;
    for (let r = 0; r <= upto && r < g.rounds; r++) {
        const res = gameRoundResult(g, r);
        if (res === "same" || res === "near") score++;
    }
    return score;
}

function gameStreak(g, round) {
    let n = 0;
    for (let r = round; r >= 0; r--) {
        const res = gameRoundResult(g, r);
        if (res !== "same" && res !== "near") break;
        n++;
    }
    return n;
}

// ── Oyun listesi ────────────────────────────────────────────

function gameMine(g) {
    const me = gameMe();
    return g && (g.hostId === me || g.guestId === me);
}

// Süren oyun (davet bekleyen ya da oynanan)
function gameActive() {

    const now = gameNow();

    return gameGames
        .filter(g => gameMine(g))
        .filter(g => (g.status === "invited" && now - g.createdAt < GAME_INVITE_MS + 15000)
            || (g.status === "playing" && now - g.phaseAt < GAME_STALE_MS))
        .sort((a, b) => b.createdAt - a.createdAt)[0] || null;

}

function gameFinished() {
    return gameGames
        .filter(g => (g.status === "done" || g.status === "abandoned") && typeof g.score === "number")
        .sort((a, b) => b.createdAt - a.createdAt);
}

// Az önce biten oyunun sonuç ekranı (kapatılana kadar)
function gameJustEnded() {

    const g = gameFinished()[0];

    if (!g || !gameMine(g) || gameNow() - g.phaseAt > 15 * 60 * 1000) return null;

    try {
        if (localStorage.getItem("gameSeenDone") === g.id) return null;
    } catch {}

    return g;

}

function gameStats(kind = "aynikafa") {

    const list = gameFinished().filter(g => g.status === "done" && gameKind(g) === kind);

    if (!list.length) return null;

    const best = list.reduce((a, g) => (g.score / g.rounds > a.score / a.rounds ? g : a), list[0]);

    return { last: list[0], best, count: list.length };

}

// ── Başlatma ────────────────────────────────────────────────

function startGame() {

    if (gameStarted) return;

    if (!window.firebaseReady || !window.firebase?.getCurrentAuthUser?.()) {
        window.addEventListener("firebaseReady", startGame, { once: true });
        return;
    }

    gameStarted = true;

    window.firebase.listenOnline(state => {

        gameOnline = state || {};

        // Telefon saatinin sunucuya göre kayması
        const mine = gameOnline[gameMe()];
        if (mine?.at && mine?.local) gameOffset = mine.at - mine.local;

        renderGameEverywhere();

        if (typeof heartbeatPresenceChanged === "function") heartbeatPresenceChanged();

    });

    window.firebase.listenGames(list => {

        gameGames = list || [];
        gameRememberKeys(gameGames);

        gameCheckNotices();
        renderGameEverywhere();

    });

    gameHeartbeat();
    setInterval(() => { if (!document.hidden) gameHeartbeat(); }, GAME_HEARTBEAT_MS);

    document.addEventListener("visibilitychange", () => {
        window.firebase.setOnline(!document.hidden).catch(() => {});
        if (!document.hidden) renderGameEverywhere();
    });

    window.addEventListener("pagehide", () => window.firebase.setOnline(false).catch(() => {}));

    gameTicker = setInterval(gameTick, 200);

}

function gameHeartbeat() {
    window.firebase.setOnline(true).catch(error => console.warn("Çevrimiçi yazılamadı:", error));
}

function renderGameEverywhere() {

    renderGameNav();
    renderGameStrip();
    renderGameInvite();
    renderGamePage();

}

// ── Alt menü noktası ve ana sayfa şeridi ────────────────────

function renderGameNav() {
    document.getElementById("nav-game")?.classList.toggle("has-online", gamePartnerOnline());
}

function gameStripHidden() {
    try {
        if (localStorage.getItem("gameStripOff") === "1") return true;
        return localStorage.getItem("gameStripDay") === new Date().toDateString();
    } catch {
        return false;
    }
}

function renderGameStrip() {

    const box = document.getElementById("gameStrip");

    if (!box) return;

    const show = gamePartnerOnline() && !gameActive() && !gameStripHidden();

    if (!show) {
        box.innerHTML = "";
        box.style.display = "none";
        return;
    }

    if (box.dataset.shown === "1" && box.innerHTML) return;

    box.style.display = "";
    box.dataset.shown = "1";
    box.innerHTML = `
        <div class="game-strip">
            <span class="game-strip-dot"></span>
            <div class="game-strip-text">
                <b>${gameEsc(gamePartnerName())} burada</b>
                <small>Bir tur oynayalım mı? 🎮</small>
            </div>
            <button type="button" class="game-strip-go" onclick="showPage('game')">Oyna</button>
            <button type="button" class="game-strip-x" aria-label="Kapat" onclick="dismissGameStrip()">✕</button>
        </div>
    `;

}

function dismissGameStrip() {

    try { localStorage.setItem("gameStripDay", new Date().toDateString()); } catch {}

    const box = document.getElementById("gameStrip");

    if (box) {
        box.innerHTML = "";
        box.style.display = "none";
        box.dataset.shown = "";
    }

}

function toggleGameStripSetting(on) {

    try { localStorage.setItem("gameStripOff", on ? "0" : "1"); } catch {}

    const box = document.getElementById("gameStrip");
    if (box) box.dataset.shown = "";

    renderGameStrip();

}

// ── Gelen davet ─────────────────────────────────────────────

function gameIncomingInvite() {

    const me = gameMe();
    const now = gameNow();

    return gameGames
        .filter(g => g.status === "invited" && g.guestId === me && now - g.createdAt < GAME_INVITE_MS)
        .sort((a, b) => b.createdAt - a.createdAt)[0] || null;

}

function renderGameInvite() {

    const box = document.getElementById("gameInvite");

    if (!box) return;

    const g = gameIncomingInvite();

    if (!g) {
        if (gameInviteShown) {
            box.classList.remove("open");
            gameInviteShown = null;
        }
        return;
    }

    if (gameInviteShown === g.id) return;

    gameInviteShown = g.id;

    const kind = gameKindOf(g);
    const topic = kind.topics().find(t => t.key === g.topic) || kind.topics()[0];

    box.innerHTML = `
        <div class="game-invite-card">
            <div class="game-invite-emoji">${kind.emoji}</div>
            <b>${gameEsc(gamePartnerName())} seni çağırıyor</b>
            <small>${kind.title} · ${g.rounds} tur · ${gameRoundMs(g) / 1000} sn · ${topic.emoji} ${topic.label}</small>
            <div class="game-invite-bar"><i id="gameInviteBar"></i></div>
            <button type="button" class="game-btn" onclick="joinGame('${g.id}', this)">⚡ Katıl</button>
            <button type="button" class="game-btn soft" onclick="declineGame('${g.id}')">Şimdi değil</button>
        </div>
    `;

    box.classList.add("open");

    (window.appHaptics?.success || window.appHaptics?.light)?.();

}

async function joinGame(id, button) {

    if (button) button.disabled = true;

    try {

        const ok = await window.firebase.advanceGame(id, { status: "invited" }, {
            status: "playing",
            phase: "countdown",
            round: 0
        });

        document.getElementById("gameInvite")?.classList.remove("open");

        if (!ok) {
            showToast("Davetin süresi dolmuş 🙈");
            return;
        }

        showPage("game");

    } catch (error) {

        console.error("Oyuna katılınamadı:", error);
        showToast("Katılamadın, tekrar dene.");
        if (button) button.disabled = false;

    }

}

async function declineGame(id) {

    document.getElementById("gameInvite")?.classList.remove("open");

    try {
        await window.firebase.advanceGame(id, { status: "invited" }, { status: "declined" });
    } catch (error) {
        console.error(error);
    }

}

// Çağırdığım oyun reddedildiyse / kimse gelmediyse haber ver
function gameCheckNotices() {

    const me = gameMe();
    const now = gameNow();

    gameGames.forEach(g => {

        if (g.hostId !== me || gameNotified.has(g.id)) return;
        if (now - g.phaseAt > 60000) return;

        if (g.status === "declined") {
            gameNotified.add(g.id);
            showToast(`${gamePartnerName()} şimdi müsait değil 🙈`);
        } else if (g.status === "expired") {
            gameNotified.add(g.id);
            showToast(`${gamePartnerName()} gelmedi, sonra tekrar dene 💜`);
        }

    });

}

// ── Oyun odası sayfası ──────────────────────────────────────

function renderGamePage(force = false) {

    const box = document.getElementById("gameRoom");

    if (!box) return;

    const g = gameActive();
    const me = gameMe();

    if (g?.status === "playing") {
        renderGamePlay(g, force);
        return;
    }

    gameStageKey = "";

    if (g?.status === "invited" && g.hostId === me) {
        const key = `wait:${g.id}:${gamePartnerOnline()}`;
        if (force || gameView !== key) {
            gameView = key;
            box.innerHTML = gameWaitHtml(g);
        }
        return;
    }

    const ended = gameJustEnded();

    if (ended) {
        const key = `done:${ended.id}`;
        if (force || gameView !== key) {
            gameView = key;
            box.innerHTML = gameDoneHtml(ended);
        }
        return;
    }

    const done = gameFinished();
    const key = `room:${gamePartner() ? 1 : 0}:${gamePartnerOnline()}:${JSON.stringify([gameSettings("aynikafa"), gameSettings("bumu")])}:${done[0]?.id || ""}:${done.length}`;

    if (force || gameView !== key) {
        gameView = key;
        box.innerHTML = gameRoomHtml();
    }

}

function gamePresenceHtml() {

    const partnerOn = gamePartnerOnline();

    return `
        <div class="game-presence">
            <div class="game-pa on"><span>${gameHeart(gameMe())}</span>Sen<em>burada</em></div>
            <div class="game-vs">⚡</div>
            <div class="game-pa${partnerOn ? " on" : ""}"><span>${gameHeart(gamePartner())}</span>${gameEsc(gamePartnerName())}<em>${partnerOn ? "çevrimiçi" : "çevrimdışı"}</em></div>
        </div>
    `;

}

function gameCardHtml(kind) {

    const k = GAME_KINDS[kind];
    const set = gameSettings(kind);
    const name = gamePartnerName();
    const partnerOn = gamePartnerOnline();
    const stats = gameStats(kind);
    const ratio = g => `${g.score}/${g.rounds}`;

    const blurb = kind === "bumu"
        ? `İki seçenek, ${set.sec} saniye. Aynısını seçin! <b>+3 💗</b>`
        : `Aynı ipucu, ${set.sec} saniye. Her eşleşme <b>+5 💗</b>`;

    return `
        <div class="game-card ${kind}">
            <div class="game-card-emoji">${k.emoji}</div>
            <h3>${k.title}</h3>
            ${partnerOn ? `
                <p>${blurb}</p>
                <div class="game-chips">
                    ${GAME_ROUND_OPTIONS.map(n => `<button type="button" class="${set.rounds === n ? "on" : ""}" onclick="setGameRounds(${n}, '${kind}')">${n} tur</button>`).join("")}
                </div>
                <div class="game-chips">
                    ${k.topics().map(t => `<button type="button" class="${set.topic === t.key ? "on" : ""}" onclick="setGameTopic('${t.key}', '${kind}')">${t.emoji} ${t.label}</button>`).join("")}
                </div>
                <div class="game-time">
                    <span>⏱ Süre</span>
                    <button type="button" aria-label="Azalt" ${set.sec <= k.secMin ? "disabled" : ""} onclick="stepGameTime(-1, '${kind}')">−</button>
                    <b>${set.sec} sn</b>
                    <button type="button" aria-label="Artır" ${set.sec >= k.secMax ? "disabled" : ""} onclick="stepGameTime(1, '${kind}')">+</button>
                </div>
                <button type="button" class="game-btn white" onclick="callGame(this, '${kind}')">${k.emoji} ${gameEsc(name)}'${gameSuffix(name)} çağır</button>
            ` : `
                <p>İkiniz de uygulamadayken oynanır.</p>
                <button type="button" class="game-btn ghost" onclick="pingGame(this)">📣 ${gameEsc(name)}'${gameDative(name)} haber ver</button>
            `}
            ${stats ? `
                <div class="game-stats">
                    <div><b>${ratio(stats.last)}</b>son oyun</div>
                    <div><b>${ratio(stats.best)}</b>en iyi</div>
                    <div><b>${stats.count}</b>oyun</div>
                </div>
            ` : ""}
        </div>
    `;

}

function gameRoomHtml() {

    const name = gamePartnerName();

    if (!gamePartner()) {
        return `
            <div class="game-title"><small>OYUN ODASI</small><div>Oyunlar</div></div>
            <div class="game-empty">Sevgilin katılınca burada birlikte oynayabileceksiniz 🎮</div>
        `;
    }

    const partnerOn = gamePartnerOnline();
    const stripOn = (() => { try { return localStorage.getItem("gameStripOff") !== "1"; } catch { return true; } })();

    return `
        <div class="game-title"><small>OYUN ODASI</small><div>${gameEsc(gameMyName())} & ${gameEsc(name)}</div></div>

        ${gamePresenceHtml()}

        ${typeof loveWalletHtml === "function" ? loveWalletHtml() : ""}

        ${partnerOn ? "" : `<div class="game-note top">Oyunlar ikiniz de uygulamadayken oynanır. Haber ver; ${gameEsc(name)} gelince ⚡ buradan başlarsınız.</div>`}

        ${gameCardHtml("aynikafa")}
        ${gameCardHtml("bumu")}

        <div class="game-soon"><i>🤔</i><div><b>Kim Daha Çok?</b><br>Yakında</div></div>

        <label class="game-setting">
            <span>Ana sayfada davet şeridi<small>${gameEsc(name)} uygulamadayken “Bir tur?” diye hatırlatır</small></span>
            <input type="checkbox" class="notify-switch" ${stripOn ? "checked" : ""} onchange="toggleGameStripSetting(this.checked)">
        </label>
    `;

}

// "Dilara'yı", "Berk'i": yükleme hâli eki
function gameSuffix(name) {

    const vowels = String(name).toLocaleLowerCase("tr-TR").match(/[aeıioöuü]/g);
    const last = vowels ? vowels[vowels.length - 1] : "e";
    const endsVowel = /[aeıioöuü]$/i.test(name);
    const v = { a: "ı", ı: "ı", e: "i", i: "i", o: "u", u: "u", ö: "ü", ü: "ü" }[last] || "i";

    return endsVowel ? `y${v}` : v;

}

// "Dilara'ya", "Berk'e": yönelme hâli eki
function gameDative(name) {

    const vowels = String(name).toLocaleLowerCase("tr-TR").match(/[aeıioöuü]/g);
    const last = vowels ? vowels[vowels.length - 1] : "e";
    const v = "aıou".includes(last) ? "a" : "e";

    return /[aeıioöuü]$/i.test(name) ? `y${v}` : v;

}

function setGameRounds(n, kind = "aynikafa") {
    saveGameSettings(kind, { rounds: n });
    window.appHaptics?.light?.();
    renderGamePage();
}

function stepGameTime(dir, kind = "aynikafa") {
    const k = GAME_KINDS[kind];
    const cur = gameSettings(kind).sec;
    saveGameSettings(kind, { sec: Math.min(k.secMax, Math.max(k.secMin, cur + Math.sign(dir) * k.secStep)) });
    window.appHaptics?.light?.();
    renderGamePage();
}

async function setGameTopic(key, kind = "aynikafa") {

    const topic = GAME_KINDS[kind].topics().find(t => t.key === key);

    // Cesur konu: bir kez onay
    if (topic?.spicy) {

        let ok = false;
        try { ok = localStorage.getItem("gameSpicyOk") === "1"; } catch {}

        if (!ok) {
            ok = await appConfirm({
                icon: "🌶️",
                title: "Cesur konu açılsın mı?",
                text: "Flörtöz ve biraz cüretkâr seçenekler içerir. İkiniz de 18 yaşından büyükseniz açın.",
                ok: "18+ ikimiz de, aç",
                cancel: "Vazgeç"
            });
            if (!ok) return;
            try { localStorage.setItem("gameSpicyOk", "1"); } catch {}
        }

    }

    saveGameSettings(kind, { topic: key });
    window.appHaptics?.light?.();
    renderGamePage();

}

// Türkçe ekler: "Dilara'nın / Berk'in", "Dilara'yı / Berk'i", "Dilara'ya / Berk'e"
function gameNameWith(name, kind) {

    const lower = String(name).toLocaleLowerCase("tr-TR");
    const vowels = lower.match(/[aeıioöuü]/g);
    const last = vowels ? vowels[vowels.length - 1] : "e";
    const endsVowel = /[aeıioöuü]$/.test(lower);
    const four = { a: "ı", ı: "ı", e: "i", i: "i", o: "u", u: "u", ö: "ü", ü: "ü" }[last] || "i";
    const two = "aıou".includes(last) ? "a" : "e";

    if (kind === "gen") return `${name}'${endsVowel ? "n" : ""}${four}n`;
    if (kind === "acc") return `${name}'${endsVowel ? "y" : ""}${four}`;
    if (kind === "dat") return `${name}'${endsVowel ? "y" : ""}${two}`;

    return name;

}

// "{X:gen} rengi" → "Dilara'nın rengi" ya da "Berk'in rengi" (rastgele)
function gameFillPrompt(raw) {

    if (!String(raw).includes("{X")) return raw;

    const name = Math.random() < .5 ? gameMyName() : gamePartnerName();
    const text = String(raw).replace(/\{X(?::(gen|acc|dat))?\}/g, (_, kind) => gameNameWith(name, kind));

    // Cümle başındaki ad büyük harfle kalır; "İlk …" gibi başlangıçlar değişmez
    return text;

}

// Çıkan ipuçlarını bu telefonda da hatırla (en fazla 800)
const GAME_USED_KEY = "gameUsedKeys";

function gameUsedKeys() {
    try { return JSON.parse(localStorage.getItem(GAME_USED_KEY) || "{}") || {}; }
    catch { return {}; }
}

function gameRememberKeys(list) {

    const used = gameUsedKeys();
    let changed = false;

    (list || []).forEach(g => {
        const at = g.createdAt || Date.now();
        (g.promptKeys || g.prompts || []).forEach(k => {
            if ((used[k] || 0) < at) { used[k] = at; changed = true; }
        });
    });

    if (!changed) return;

    const entries = Object.entries(used).sort((a, b) => b[1] - a[1]).slice(0, 800);
    try { localStorage.setItem(GAME_USED_KEY, JSON.stringify(Object.fromEntries(entries))); } catch {}

}

// İpuçlarını seç: daha önce çıkmamış olanlar önce, hepsi çıkınca en
// eskiden çıkanlar. İki telefonun da oynadığı bütün oyunlara bakılır,
// böylece aynı ipucu art arda iki oyunda gelmez.
function gamePickPrompts(topic, count, kind = "aynikafa") {

    const source = kind === "bumu" ? BUMU_PAIRS : GAME_PROMPTS;
    const mixKeys = kind === "bumu" ? ["general", "food", "travel", "us"] : ["general", "food", "us", "place"];

    const pool = topic === "mix"
        ? mixKeys.flatMap(k => source[k])
        : [...(source[topic] || source.general)];

    // Telefonun kendi hafızası + çiftin bütün oyunları (oyun kaydı silinse
    // ya da henüz gelmemiş olsa bile yakın zamanda çıkanlar tekrar gelmesin)
    const lastUsed = { ...gameUsedKeys() };

    gameGames.forEach(g => {
        const keys = g.promptKeys || g.prompts || [];
        const at = g.createdAt || Date.now();
        keys.forEach(k => { if ((lastUsed[k] || 0) < at) lastUsed[k] = at; });
    });

    const keys = pool
        .map(k => ({ k, at: lastUsed[k] || 0, r: Math.random() }))
        .sort((a, b) => a.at - b.at || a.r - b.r)
        .slice(0, count)
        .map(x => x.k);

    // Aynı oyunda sıra karışık olsun
    for (let i = keys.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [keys[i], keys[j]] = [keys[j], keys[i]];
    }

    return { keys, prompts: keys.map(gameFillPrompt) };

}

async function callGame(button, kind = "aynikafa") {

    const partner = gamePartner();

    if (!partner) return;

    if (!gamePartnerOnline()) {
        renderGamePage(true);
        return;
    }

    button.disabled = true;

    try {

        const set = gameSettings(kind);
        const picked = gamePickPrompts(set.topic, set.rounds, kind);

        await window.firebase.createGame({
            game: kind,
            guestId: partner,
            rounds: set.rounds,
            roundSec: set.sec,
            topic: set.topic,
            prompts: picked.prompts,
            promptKeys: picked.keys
        });

        gameRememberKeys([{ promptKeys: picked.keys, createdAt: Date.now() }]);

        window.appHaptics?.light?.();

    } catch (error) {

        console.error("Oyun kurulamadı:", error);
        showToast("Çağrılamadı, tekrar dene.");
        button.disabled = false;

    }

}

async function pingGame(button) {

    try {
        const last = Number(localStorage.getItem("gamePingAt") || 0);
        if (Date.now() - last < 2 * 60 * 1000) {
            showToast("Haber verdin, biraz bekle 💜");
            return;
        }
    } catch {}

    button.disabled = true;

    try {

        await window.firebase.sendNudge("game");

        try { localStorage.setItem("gamePingAt", String(Date.now())); } catch {}

        window.appHaptics?.light?.();
        showToast(`📣 ${gamePartnerName()}'${gameDative(gamePartnerName())} haber verildi`);

    } catch (error) {

        console.error(error);
        showToast("Gönderilemedi, tekrar dene.");

    } finally {

        button.disabled = false;

    }

}

function gameWaitHtml(g) {

    const name = gamePartnerName();

    return `
        <div class="game-title"><small>OYUN ODASI</small><div>Hazır mısınız?</div></div>
        <div class="game-presence big">
            <div class="game-pa on"><span>${gameHeart(gameMe())}</span>Sen<em>hazır ✓</em></div>
            <div class="game-vs">⚡</div>
            <div class="game-pa waiting"><span>${gameHeart(gamePartner())}</span>${gameEsc(name)}<em>çağrıldı…</em></div>
        </div>
        <div class="game-wait-text">${gameEsc(name)} katılınca oyun ikinizde aynı anda başlayacak</div>
        <div class="game-invite-bar wide"><i id="gameWaitBar"></i></div>
        <button type="button" class="game-btn ghost" onclick="cancelGame('${g.id}')">Vazgeç</button>
    `;

}

async function cancelGame(id) {
    try {
        await window.firebase.advanceGame(id, { status: "invited" }, { status: "cancelled" });
    } catch (error) {
        console.error(error);
    }
}

// ── Oyun ekranı ─────────────────────────────────────────────

function renderGamePlay(g, force) {

    const box = document.getElementById("gameRoom");
    const view = `play:${g.id}`;

    // Oyun iskeleti oyun boyunca aynı kalır (klavye kapanmasın diye
    // giriş kutusu her turda yeniden çizilmez)
    if (force || gameView !== view) {

        gameView = view;
        gameStageKey = "";
        gameSentRound = null;

        box.innerHTML = `
            <div class="gp-top">
                <span id="gpRound"></span>
                <span id="gpScore"></span>
                <button type="button" class="gp-quit" onclick="quitGame('${g.id}')">✕ Çık</button>
            </div>
            <div class="gp-stage${gameKind(g) === "bumu" ? " bumu" : ""}" id="gpStage"></div>
            ${gameKind(g) === "bumu" ? "" : `
            <form class="gp-input" id="gpInputRow" onsubmit="event.preventDefault(); submitGameAnswer()">
                <input id="gpInput" maxlength="40" autocomplete="off" autocorrect="off" autocapitalize="off"
                    spellcheck="false" enterkeyhint="send" placeholder="Aklına gelen ilk kelime…">
                <button type="submit" id="gpSend">Gönder</button>
            </form>`}
            <div class="gp-status" id="gpStatus"></div>
            <div class="gp-gone" id="gpGone" style="display:none"></div>
        `;

        if (!document.getElementById("page-game")?.classList.contains("active")) showPage("game");

    }

    const stageKey = `${g.phase}:${g.round}`;

    if (stageKey !== gameStageKey) {
        gameStageKey = stageKey;
        renderGameStage(g);
    }

    updateGamePlay(g);

}

function renderGameStage(g) {

    const stage = document.getElementById("gpStage");
    const input = document.getElementById("gpInput");
    const send = document.getElementById("gpSend");
    const row = document.getElementById("gpInputRow");

    if (!stage) return;

    if (gameKind(g) === "bumu") {
        renderBumuStage(g, stage);
        return;
    }

    const p = gamePrompt(g.prompts?.[g.round]);

    if (g.phase === "countdown") {

        stage.innerHTML = `<div class="gp-count" id="gpCount">3</div><div class="gp-hint">İkiniz de hazır, başlıyor…</div>`;
        row.classList.add("off");

    } else if (g.phase === "play") {

        stage.innerHTML = `
            <div class="gp-ring">
                <svg viewBox="0 0 110 110"><circle cx="55" cy="55" r="48" class="bg"/><circle cx="55" cy="55" r="48" class="fg" id="gpRing"/></svg>
                <b id="gpSec">${gameRoundMs(g) / 1000}</b>
            </div>
            <div class="gp-prompt"><small>AKLINA İLK GELEN</small><div>${gameEsc(p.text)} ${gameEsc(p.emoji)}</div></div>
        `;

        row.classList.remove("off");

        if (gameSentRound !== g.round) {
            input.value = "";
            input.readOnly = false;
            send.disabled = false;
            send.textContent = "Gönder";
            row.classList.remove("sent");
            setTimeout(() => input.focus({ preventScroll: true }), 30);
        }

    } else if (g.phase === "reveal") {

        renderGameReveal(g, p);

    }

}

function renderGameReveal(g, p) {

    const stage = document.getElementById("gpStage");
    const row = document.getElementById("gpInputRow");
    const me = gameMe();
    const partner = me === g.hostId ? g.guestId : g.hostId;
    const a = gameAnswers(g, g.round);
    const res = gameRoundResult(g, g.round);
    const streak = gameStreak(g, g.round);

    const word = v => v ? gameEsc(v) : `<span class="gp-none">—</span>`;

    const title = {
        same: `<b class="ok">Aynı kafa! 🧠💞</b><span>+1${streak >= 3 ? ` · ${streak} tur üst üste 🔥` : ""}</span>`,
        near: `<b class="near">Neredeyse! 🤏</b><span>Yakın sayıldı · +1</span>`,
        no: `<b class="no">${["Farklı kafalar 😄", "Bunu konuşmamız lazım 😅", "Hmm… 🤔", "Olmadı ama tatlı 🙈"][g.round % 4]}</b><span>Sonraki turda olur</span>`,
        empty: `<b class="no">Süre doldu ⏰</b><span>Biriniz yazamadı</span>`
    }[res];

    stage.innerHTML = `
        <div class="gp-prompt small"><small>${gameEsc(p.text)} ${gameEsc(p.emoji)}</small></div>
        <div class="gp-reveal ${res}">
            <div><small>Sen</small><b>${word(a[me])}</b></div>
            <div><small>${gameEsc(gamePartnerName())}</small><b>${word(a[partner])}</b></div>
        </div>
        <div class="gp-result">${title}</div>
        <div class="gp-dots">${Array.from({ length: g.rounds }, (_, r) => {
            if (r > g.round) return "<i></i>";
            const x = gameRoundResult(g, r);
            return `<i class="${x === "same" || x === "near" ? "y" : "n"}${r === g.round ? " c" : ""}"></i>`;
        }).join("")}</div>
        <div class="gp-hint" id="gpNext"></div>
    `;

    row.classList.add("sent");

    if (res === "same" || res === "near") (window.appHaptics?.success || window.appHaptics?.light)?.();
    else window.appHaptics?.light?.();

}

// ── Bu mu, O mu? ekranı ─────────────────────────────────────

function renderBumuStage(g, stage) {

    const me = gameMe();
    const partner = me === g.hostId ? g.guestId : g.hostId;
    const opts = gameOptions(g.prompts?.[g.round]);

    if (g.phase === "countdown") {
        stage.innerHTML = `<div class="gp-count" id="gpCount">3</div><div class="gp-hint">İkiniz de hazır, başlıyor…</div>`;
        return;
    }

    const a = gameAnswers(g, g.round);
    const reveal = g.phase === "reveal";
    const res = reveal ? gameRoundResult(g, g.round) : null;

    const card = (o, key) => {

        const mine = a[me] === key;
        const theirs = reveal && a[partner] === key;
        const cls = [
            "bm-opt", key,
            mine && !reveal ? "sel" : "",
            reveal && (mine || theirs) ? "sel" : "",
            reveal && !mine && !theirs ? "dim" : ""
        ].filter(Boolean).join(" ");

        return `
            <button type="button" class="${cls}" ${reveal ? "disabled" : ""} onclick="chooseBumu('${key}')">
                <i>${gameEsc(o?.emoji || "")}</i>
                <b>${gameEsc(o?.text || "")}</b>
                ${reveal && (mine || theirs) ? `<span class="bm-who">${mine ? `<em>${gameHeart(me)} Sen</em>` : ""}${theirs ? `<em>${gameHeart(partner)} ${gameEsc(gamePartnerName())}</em>` : ""}</span>` : ""}
            </button>
        `;

    };

    const streak = reveal ? gameStreak(g, g.round) : 0;

    const title = reveal ? {
        same: `<b class="ok">Aynı! ⚡</b><span>${streak >= 2 ? `${streak} tur üst üste 🔥` : "+1"}</span>`,
        no: `<b class="no">${["Hmm, bunu konuşalım 😄", "Zıt kutuplar 🧲", "Bunu bilmiyordum 👀", "Tartışma çıkar 😅"][g.round % 4]}</b><span>Sonraki turda</span>`,
        empty: `<b class="no">Süre doldu ⏰</b><span>Biriniz seçemedi</span>`
    }[res] : "";

    stage.innerHTML = `
        ${reveal ? "" : `
        <div class="gp-ring small">
            <svg viewBox="0 0 110 110"><circle cx="55" cy="55" r="48" class="bg"/><circle cx="55" cy="55" r="48" class="fg" id="gpRing"/></svg>
            <b id="gpSec">${gameRoundMs(g) / 1000}</b>
        </div>`}
        <div class="bm-q">HANGİSİ?</div>
        <div class="bm-pair">
            ${card(opts[0], "a")}
            <div class="bm-vs">VS</div>
            ${card(opts[1], "b")}
        </div>
        ${reveal ? `
            <div class="gp-result">${title}</div>
            <div class="gp-dots">${Array.from({ length: g.rounds }, (_, r) => {
                if (r > g.round) return "<i></i>";
                const x = gameRoundResult(g, r);
                return `<i class="${x === "same" ? "y" : "n"}${r === g.round ? " c" : ""}"></i>`;
            }).join("")}</div>
            <div class="gp-hint" id="gpNext"></div>
        ` : ""}
    `;

    if (reveal) {
        if (res === "same") (window.appHaptics?.success || window.appHaptics?.light)?.();
        else window.appHaptics?.light?.();
    }

}

function chooseBumu(key) {

    const g = gameActive();

    if (!g || gameKind(g) !== "bumu" || g.status !== "playing" || g.phase !== "play") return;
    if (gameSentRound === g.round) return;
    if (gameNow() - g.phaseAt > gameRoundMs(g) + 300) return;

    gameSentRound = g.round;

    document.querySelectorAll("#gpStage .bm-opt").forEach(b => {
        b.classList.toggle("sel", b.classList.contains(key));
        b.classList.toggle("dim", !b.classList.contains(key));
    });

    window.appHaptics?.light?.();

    window.firebase.answerGame(g.id, g.round, key).catch(error => {
        console.error("Seçim gönderilemedi:", error);
        gameSentRound = null;
        document.querySelectorAll("#gpStage .bm-opt").forEach(b => b.classList.remove("sel", "dim"));
        showToast("Gönderilemedi, tekrar dene.");
    });

}

function updateGamePlay(g) {

    const me = gameMe();
    const partner = me === g.hostId ? g.guestId : g.hostId;
    const a = gameAnswers(g, g.round);

    const round = document.getElementById("gpRound");
    const score = document.getElementById("gpScore");
    const status = document.getElementById("gpStatus");

    if (round) round.innerHTML = `Tur <b>${Math.min(g.round + 1, g.rounds)}</b>/${g.rounds}`;
    if (score) score.innerHTML = `${gameKindOf(g).scoreLabel}: <b>${gameScore(g, g.phase === "reveal" ? g.round : g.round - 1)}</b>`;

    if (status) {

        if (g.phase === "play") {
            const mine = a[me] != null;
            const theirs = a[partner] != null;
            const bumu = gameKind(g) === "bumu";
            status.innerHTML = `
                <span class="${mine ? "ok" : ""}">${mine ? (bumu ? "Seçtin ✓" : "Gönderdin ✓") : (bumu ? "Sen: seç!" : "Sen: yazıyorsun…")}</span>
                <span class="${theirs ? "ok" : ""}">${gameEsc(gamePartnerName())} ${theirs ? (bumu ? "seçti ✓" : "gönderdi ✓") : "düşünüyor…"}</span>
            `;
        } else {
            status.innerHTML = "";
        }

    }

    const gone = document.getElementById("gpGone");

    if (gone) {
        const away = !gamePartnerOnline();
        gone.style.display = away ? "" : "none";
        if (away) gone.textContent = `${gamePartnerName()}'${gameSuffix(gamePartnerName())} bekliyoruz… 📶`;
    }

}

function submitGameAnswer() {

    const g = gameActive();
    const input = document.getElementById("gpInput");
    const send = document.getElementById("gpSend");
    const text = String(input?.value || "").trim();

    if (!g || g.status !== "playing" || g.phase !== "play") return;
    if (gameSentRound === g.round) return;

    if (!text) {
        input?.focus();
        return;
    }

    if (gameNow() - g.phaseAt > gameRoundMs(g) + 300) return;

    gameSentRound = g.round;

    input.readOnly = true;
    send.disabled = true;
    send.textContent = "✓";
    document.getElementById("gpInputRow")?.classList.add("sent");

    window.appHaptics?.light?.();

    window.firebase.answerGame(g.id, g.round, text).catch(error => {
        console.error("Cevap gönderilemedi:", error);
        gameSentRound = null;
        input.readOnly = false;
        send.disabled = false;
        send.textContent = "Gönder";
        showToast("Gönderilemedi, tekrar dene.");
    });

}

async function quitGame(id) {

    const ok = await appConfirm({
        icon: gameKindOf(gameGames.find(x => x.id === id)).emoji,
        title: "Oyundan çıkılsın mı?",
        text: "Oyun ikiniz için de biter; skor şimdiye kadarki turlarla kaydedilir.",
        ok: "Çık",
        cancel: "Devam et"
    });

    if (!ok) return;

    const g = gameGames.find(x => x.id === id);

    if (!g) return;

    await window.firebase.advanceGame(id, { status: "playing" }, {
        status: "abandoned",
        phase: "done",
        score: gameScore(g, g.phase === "reveal" ? g.round : g.round - 1)
    }).catch(console.error);

}

function gameDoneHtml(g) {

    const me = gameMe();
    const partner = me === g.hostId ? g.guestId : g.hostId;
    const played = g.status === "done" ? g.rounds : Math.max(0, g.round + (g.phase === "reveal" ? 1 : 0));
    const stats = gameStats(gameKind(g));
    const best = stats?.best;

    const rows = Array.from({ length: Math.min(played || g.rounds, g.rounds) }, (_, r) => {
        const a = gameAnswers(g, r);
        if (!a[me] && !a[partner] && r >= played) return "";
        if (gameKind(g) === "bumu") {
            const opts = gameOptions(g.prompts?.[r]);
            const pick = v => v === "a" ? opts[0]?.text : v === "b" ? opts[1]?.text : "—";
            const same = a[me] && a[me] === a[partner];
            return `
                <div class="gd-row">
                    <span>${gameEsc(opts.map(o => `${o.emoji} ${o.text}`).join(" · "))}</span>
                    <b class="${same ? "y" : "n"}">${gameEsc(pick(a[me]))} · ${gameEsc(pick(a[partner]))}</b>
                </div>
            `;
        }
        const p = gamePrompt(g.prompts?.[r]);
        const res = gameMatch(a[me], a[partner]);
        return `
            <div class="gd-row">
                <span>${gameEsc(p.emoji)} ${gameEsc(p.text)}</span>
                <b class="${res === "same" || res === "near" ? "y" : "n"}">${gameEsc(a[me] || "—")} · ${gameEsc(a[partner] || "—")}</b>
            </div>
        `;
    }).join("");

    const ratio = g.score / g.rounds;
    const bumu = gameKind(g) === "bumu";
    const line = g.status === "abandoned"
        ? "Oyun yarıda kaldı"
        : ratio >= .8 ? (bumu ? "Neredeyse aynı insanlarsınız ⚡" : "Tek kafa olmuşsunuz! 🧠💞")
        : ratio >= .5 ? (bumu ? "Çoğunda anlaştınız 💜" : "Bugün aynı kafadaydınız 💜")
        : (bumu ? "Zıt kutuplar birbirini çeker 😄" : "Farklı kafalar ama tatlı 😄");

    return `
        <div class="gd-final"><b>${g.score}/${g.rounds}</b><span>${line}</span></div>
        ${best && best.id !== g.id ? `<div class="game-note">Şimdiye kadarki en iyiniz: ${best.score}/${best.rounds}</div>` : best?.id === g.id && g.status === "done" && (stats?.count || 0) > 1 ? `<div class="game-note">🏆 Yeni rekor!</div>` : ""}
        <div class="gd-list">${rows}</div>
        <button type="button" class="game-btn" onclick="replayGame(this, '${gameKind(g)}')">🔁 Tekrar oyna</button>
        <button type="button" class="game-btn ghost" onclick="closeGameResult('${g.id}')">Odaya dön</button>
    `;

}

function closeGameResult(id) {
    try { localStorage.setItem("gameSeenDone", id); } catch {}
    renderGamePage(true);
}

async function replayGame(button, kind = "aynikafa") {

    const ended = gameJustEnded();

    if (ended) {
        try { localStorage.setItem("gameSeenDone", ended.id); } catch {}
    }

    if (!gamePartnerOnline()) {
        renderGamePage(true);
        showToast(`${gamePartnerName()} çevrimdışı görünüyor`);
        return;
    }

    await callGame(button, kind);

}

// ── Saat: aşamaları ilerlet, sayaçları güncelle ─────────────

function gameTryAdvance(g, expect, data) {

    const key = `${g.id}:${expect.status}:${expect.phase || ""}:${expect.round ?? ""}:${data.status || data.phase}`;
    const last = gameAdvancing[key] || 0;

    if (Date.now() - last < 1500) return;

    gameAdvancing[key] = Date.now();

    window.firebase.advanceGame(g.id, expect, data).catch(error => {
        console.warn("Oyun ilerletilemedi:", error);
    });

}

function gameTick() {

    if (document.hidden) return;

    const now = gameNow();

    // Gelen davetin geri sayımı
    const inv = gameIncomingInvite();
    const invBar = document.getElementById("gameInviteBar");

    if (invBar && inv) invBar.style.width = `${Math.max(0, 100 - (now - inv.createdAt) / GAME_INVITE_MS * 100)}%`;
    if (gameInviteShown && !inv) renderGameInvite();

    const g = gameActive();

    if (!g) {
        if (gameView.startsWith("play:") || gameView.startsWith("wait:")) renderGamePage();
        return;
    }

    const elapsed = now - g.phaseAt;

    if (g.status === "invited") {

        const bar = document.getElementById("gameWaitBar");
        if (bar) bar.style.width = `${Math.max(0, 100 - (now - g.createdAt) / GAME_INVITE_MS * 100)}%`;

        if (g.hostId === gameMe() && now - g.createdAt > GAME_INVITE_MS) {
            gameTryAdvance(g, { status: "invited" }, { status: "expired" });
        }

        return;

    }

    if (g.status !== "playing") return;

    // Sevgilin uzun süre yoksa oyun biter
    if (!gamePartnerOnline()) {
        if (!gamePartnerGoneAt) gamePartnerGoneAt = Date.now();
        if (Date.now() - gamePartnerGoneAt > GAME_GONE_MS) {
            gameTryAdvance(g, { status: "playing" }, {
                status: "abandoned",
                phase: "done",
                score: gameScore(g, g.phase === "reveal" ? g.round : g.round - 1)
            });
        }
    } else {
        gamePartnerGoneAt = 0;
    }

    if (g.phase === "countdown") {

        const n = Math.max(1, Math.ceil((GAME_COUNTDOWN_MS - elapsed) / 1000));
        const el = document.getElementById("gpCount");
        if (el && el.textContent !== String(n)) el.textContent = n;

        if (elapsed >= GAME_COUNTDOWN_MS) {
            gameTryAdvance(g, { status: "playing", phase: "countdown", round: g.round }, { phase: "play" });
        }

    } else if (g.phase === "play") {

        const roundMs = gameRoundMs(g);
        const left = Math.max(0, roundMs - elapsed);
        const sec = document.getElementById("gpSec");
        const ring = document.getElementById("gpRing");

        if (sec) {
            const s = String(Math.ceil(left / 1000));
            if (sec.textContent !== s) sec.textContent = s;
            sec.classList.toggle("hurry", left < 5000);
        }

        if (ring) ring.style.strokeDashoffset = String(301.6 * (1 - left / roundMs));

        // Süre bitmek üzere ve yazılmış bir şey varsa kendiliğinden gönder
        const input = document.getElementById("gpInput");
        if (input && left < 500 && gameSentRound !== g.round && input.value.trim()) submitGameAnswer();

        const a = gameAnswers(g, g.round);
        const both = a[g.hostId] != null && a[g.guestId] != null;

        if (both || elapsed >= roundMs + 800) {
            gameTryAdvance(g, { status: "playing", phase: "play", round: g.round }, { phase: "reveal" });
        }

    } else if (g.phase === "reveal") {

        const next = document.getElementById("gpNext");
        const last = g.round + 1 >= g.rounds;
        const left = Math.max(0, Math.ceil((gameKindOf(g).revealMs - elapsed) / 1000));

        if (next) next.textContent = last ? "Sonuçlar geliyor…" : `Sonraki tur ${left} sn…`;

        if (elapsed >= gameKindOf(g).revealMs) {
            gameTryAdvance(g, { status: "playing", phase: "reveal", round: g.round }, last
                ? { status: "done", phase: "done", score: gameScore(g, g.round) }
                : { phase: "play", round: g.round + 1 });
        }

    }

}
