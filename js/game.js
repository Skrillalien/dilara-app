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
const GAME_REVEAL_MS = 4500;
const GAME_INVITE_MS = 40000;
const GAME_ONLINE_MS = 75000;           // son sinyal bundan eskiyse çevrimdışı
const GAME_HEARTBEAT_MS = 25000;
const GAME_GONE_MS = 30000;             // oyun sırasında bu kadar yoksa oyun biter
const GAME_STALE_MS = 2 * 60 * 1000;    // aşaması bu kadar ilerlemeyen oyun ölüdür
const GAME_ROUND_OPTIONS = [5, 10, 20];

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
    const sec = Number(g?.roundSec) || 20;
    return Math.min(30, Math.max(10, sec)) * 1000;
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

function gameStats() {

    const list = gameFinished().filter(g => g.status === "done");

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

    });

    window.firebase.listenGames(list => {

        gameGames = list || [];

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
                <small>Bir tur Aynı Kafa? 🧠</small>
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

    const topic = GAME_TOPICS.find(t => t.key === g.topic) || GAME_TOPICS[0];

    box.innerHTML = `
        <div class="game-invite-card">
            <div class="game-invite-emoji">🧠</div>
            <b>${gameEsc(gamePartnerName())} seni çağırıyor</b>
            <small>Aynı Kafa · ${g.rounds} tur · ${gameRoundMs(g) / 1000} sn · ${topic.emoji} ${topic.label}</small>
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

    const stats = gameStats();
    const key = `room:${gamePartner() ? 1 : 0}:${gamePartnerOnline()}:${gameRounds}:${gameTopic}:${gameRoundSec}:${stats?.last?.id || ""}:${stats?.count || 0}`;

    if (force || gameView !== key) {
        gameView = key;
        box.innerHTML = gameRoomHtml(stats);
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

function gameRoomHtml(stats) {

    const name = gamePartnerName();

    if (!gamePartner()) {
        return `
            <div class="game-title"><small>OYUN ODASI</small><div>Aynı Kafa</div></div>
            <div class="game-empty">Sevgilin katılınca burada birlikte oynayabileceksiniz 🎮</div>
        `;
    }

    const partnerOn = gamePartnerOnline();
    const stripOn = (() => { try { return localStorage.getItem("gameStripOff") !== "1"; } catch { return true; } })();

    const ratio = g => `${g.score}/${g.rounds}`;

    return `
        <div class="game-title"><small>OYUN ODASI</small><div>${gameEsc(gameMyName())} & ${gameEsc(name)}</div></div>

        ${gamePresenceHtml()}

        <div class="game-card">
            <div class="game-card-emoji">🧠</div>
            <h3>Aynı Kafa</h3>
            ${partnerOn ? `
                <p>Aynı ipucu, ${gameRoundSec} saniye. Aynı kelimeyi yazarsanız puan!</p>
                <div class="game-chips">
                    ${GAME_ROUND_OPTIONS.map(n => `<button type="button" class="${gameRounds === n ? "on" : ""}" onclick="setGameRounds(${n})">${n} tur</button>`).join("")}
                </div>
                <div class="game-chips">
                    ${GAME_TOPICS.map(t => `<button type="button" class="${gameTopic === t.key ? "on" : ""}" onclick="setGameTopic('${t.key}')">${t.emoji} ${t.label}</button>`).join("")}
                </div>
                <div class="game-time">
                    <span>⏱ Süre</span>
                    <button type="button" aria-label="5 sn azalt" ${gameRoundSec <= 10 ? "disabled" : ""} onclick="stepGameTime(-5)">−</button>
                    <b>${gameRoundSec} sn</b>
                    <button type="button" aria-label="5 sn artır" ${gameRoundSec >= 30 ? "disabled" : ""} onclick="stepGameTime(5)">+</button>
                </div>
                <button type="button" class="game-btn white" onclick="callGame(this)">🎮 ${gameEsc(name)}'${gameSuffix(name)} çağır</button>
            ` : `
                <p>İkiniz de uygulamadayken oynanır.</p>
                <button type="button" class="game-btn ghost" onclick="pingGame(this)">📣 ${gameEsc(name)}'${gameDative(name)} haber ver</button>
            `}
        </div>

        ${partnerOn ? "" : `<div class="game-note">Bildirim gider; ${gameEsc(name)} gelince ⚡ buradan başlarsınız.</div>`}

        ${stats ? `
            <div class="game-stats">
                <div><b>${ratio(stats.last)}</b>son oyun</div>
                <div><b>${ratio(stats.best)}</b>en iyi</div>
                <div><b>${stats.count}</b>oyun</div>
            </div>
        ` : ""}

        <div class="game-soon"><i>🤔</i><div><b>Kim yapacak?</b><br>Yakında</div></div>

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

function setGameRounds(n) {
    gameRounds = n;
    try { localStorage.setItem("gameRounds", String(n)); } catch {}
    window.appHaptics?.light?.();
    renderGamePage();
}

function stepGameTime(delta) {
    gameRoundSec = Math.min(30, Math.max(10, gameRoundSec + delta));
    try { localStorage.setItem("gameRoundSec", String(gameRoundSec)); } catch {}
    window.appHaptics?.light?.();
    renderGamePage();
}

function setGameTopic(key) {
    gameTopic = key;
    try { localStorage.setItem("gameTopic", key); } catch {}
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

// İpuçlarını seç: daha önce çıkmamış olanlar önce, hepsi çıkınca en
// eskiden çıkanlar. İki telefonun da oynadığı bütün oyunlara bakılır,
// böylece aynı ipucu art arda iki oyunda gelmez.
function gamePickPrompts(topic, count) {

    const pool = topic === "mix"
        ? [...GAME_PROMPTS.general, ...GAME_PROMPTS.food, ...GAME_PROMPTS.us, ...GAME_PROMPTS.place]
        : [...(GAME_PROMPTS[topic] || GAME_PROMPTS.general)];

    const lastUsed = {};

    gameGames.forEach(g => {
        const keys = g.promptKeys || g.prompts || [];
        const at = g.createdAt || 0;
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

async function callGame(button) {

    const partner = gamePartner();

    if (!partner) return;

    if (!gamePartnerOnline()) {
        renderGamePage(true);
        return;
    }

    button.disabled = true;

    try {

        const picked = gamePickPrompts(gameTopic, gameRounds);

        await window.firebase.createGame({
            guestId: partner,
            rounds: gameRounds,
            roundSec: gameRoundSec,
            topic: gameTopic,
            prompts: picked.prompts,
            promptKeys: picked.keys
        });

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
            <div class="gp-stage" id="gpStage"></div>
            <form class="gp-input" id="gpInputRow" onsubmit="event.preventDefault(); submitGameAnswer()">
                <input id="gpInput" maxlength="40" autocomplete="off" autocorrect="off" autocapitalize="off"
                    spellcheck="false" enterkeyhint="send" placeholder="Aklına gelen ilk kelime…">
                <button type="submit" id="gpSend">Gönder</button>
            </form>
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

function updateGamePlay(g) {

    const me = gameMe();
    const partner = me === g.hostId ? g.guestId : g.hostId;
    const a = gameAnswers(g, g.round);

    const round = document.getElementById("gpRound");
    const score = document.getElementById("gpScore");
    const status = document.getElementById("gpStatus");

    if (round) round.innerHTML = `Tur <b>${Math.min(g.round + 1, g.rounds)}</b>/${g.rounds}`;
    if (score) score.innerHTML = `Aynı kafa: <b>${gameScore(g, g.phase === "reveal" ? g.round : g.round - 1)}</b>`;

    if (status) {

        if (g.phase === "play") {
            const mine = a[me] != null;
            const theirs = a[partner] != null;
            status.innerHTML = `
                <span class="${mine ? "ok" : ""}">${mine ? "Gönderdin ✓" : "Sen: yazıyorsun…"}</span>
                <span class="${theirs ? "ok" : ""}">${gameEsc(gamePartnerName())} ${theirs ? "gönderdi ✓" : "düşünüyor…"}</span>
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
        icon: "🧠",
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
    const best = gameStats()?.best;

    const rows = Array.from({ length: Math.min(played || g.rounds, g.rounds) }, (_, r) => {
        const a = gameAnswers(g, r);
        if (!a[me] && !a[partner] && r >= played) return "";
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
    const line = g.status === "abandoned"
        ? "Oyun yarıda kaldı"
        : ratio >= .8 ? "Tek kafa olmuşsunuz! 🧠💞"
        : ratio >= .5 ? "Bugün aynı kafadaydınız 💜"
        : "Farklı kafalar ama tatlı 😄";

    return `
        <div class="gd-final"><b>${g.score}/${g.rounds}</b><span>${line}</span></div>
        ${best && best.id !== g.id ? `<div class="game-note">Şimdiye kadarki en iyiniz: ${best.score}/${best.rounds}</div>` : best?.id === g.id && g.status === "done" && (gameStats()?.count || 0) > 1 ? `<div class="game-note">🏆 Yeni rekor!</div>` : ""}
        <div class="gd-list">${rows}</div>
        <button type="button" class="game-btn" onclick="replayGame(this)">🔁 Tekrar oyna</button>
        <button type="button" class="game-btn ghost" onclick="closeGameResult('${g.id}')">Odaya dön</button>
    `;

}

function closeGameResult(id) {
    try { localStorage.setItem("gameSeenDone", id); } catch {}
    renderGamePage(true);
}

async function replayGame(button) {

    const ended = gameJustEnded();

    if (ended) {
        try { localStorage.setItem("gameSeenDone", ended.id); } catch {}
    }

    if (!gamePartnerOnline()) {
        renderGamePage(true);
        showToast(`${gamePartnerName()} çevrimdışı görünüyor`);
        return;
    }

    await callGame(button);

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
        if (left < 500 && gameSentRound !== g.round && input?.value.trim()) submitGameAnswer();

        const a = gameAnswers(g, g.round);
        const both = a[g.hostId] != null && a[g.guestId] != null;

        if (both || elapsed >= roundMs + 800) {
            gameTryAdvance(g, { status: "playing", phase: "play", round: g.round }, { phase: "reveal" });
        }

    } else if (g.phase === "reveal") {

        const next = document.getElementById("gpNext");
        const last = g.round + 1 >= g.rounds;
        const left = Math.max(0, Math.ceil((GAME_REVEAL_MS - elapsed) / 1000));

        if (next) next.textContent = last ? "Sonuçlar geliyor…" : `Sonraki tur ${left} sn…`;

        if (elapsed >= GAME_REVEAL_MS) {
            gameTryAdvance(g, { status: "playing", phase: "reveal", round: g.round }, last
                ? { status: "done", phase: "done", score: gameScore(g, g.round) }
                : { phase: "play", round: g.round + 1 });
        }

    }

}
