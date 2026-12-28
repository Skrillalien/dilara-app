// ─────────────────────────────────────────────────────────────
// KALP ATIŞI 💓
//
// Ana sayfadaki "Kalp atışı" kartından (ya da isimlerdeki logoya
// basılı tutarak) açılır. Ekran karanlık; ortada kalp, altta
// hastane monitörü gibi akan bir çizgi.
//
//   • Basılı tut  → "güm-güm" nabız (72 bpm), bırakınca gönderilir
//   • Bas-çek     → her basış çizgide yukarı, bırakınca aşağı;
//                   sonra "Gönder" (en fazla 10 sn)
//
// Karşı taraf uygulamada değilse bildirim gider (functions:
// onHeartbeat), açınca ritim çalar. İkiniz de bu ekrandaysanız
// canlı mod: dokunuşlar Realtime Database üzerinden anında gider,
// ritimler denk gelince kalpler birleşir.
//
// Zaman: canlı modda her şey sunucu saatine göre (gecikme ritmi
// bozmaz; birleşme ritme/aralığa bakar). Kayıtlı atışlar kaydın
// başından itibaren milisaniye listesi: [[basış, bırakış], …].
// ─────────────────────────────────────────────────────────────

const HB_MAX_MS = 10000;          // en uzun kayıt
const HB_HOLD_MS = 600;           // bundan uzun basış = nabız
const HB_BPM = 72;
const HB_PERIOD = 60000 / HB_BPM;
const HB_WINDOW_MS = 4200;        // çizginin gösterdiği süre
const HB_IDLE_MS = 1700;          // son dokunuştan sonra kayıt biter
const HB_AUTOPLAY_MS = 3 * 60 * 1000;

const HB_HEART_PATH = "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";

// Kalp rengi: Ayarlar → Kalbim (koyu kalpler karanlık ekranda gümüş)
const HB_COLORS = {
    "❤️": ["#ff9aa9", "#e3153c", "#ff5a73"],
    "🩷": ["#ffd0e2", "#ff6fa3", "#ff8fb8"],
    "🧡": ["#ffd0a0", "#f07c12", "#ff9d45"],
    "💛": ["#fff1bf", "#e8a912", "#ffd166"],
    "💚": ["#c4f5d7", "#22a95d", "#5bd48a"],
    "🩵": ["#dcf5ff", "#45b6ea", "#7fd6ff"],
    "💙": ["#c6dcff", "#2f6ff0", "#6aa2ff"],
    "💜": ["#e8d2ff", "#9a56f0", "#c08cff"],
    "🤎": ["#ecccb2", "#8a5634", "#c99470"],
    "🖤": ["#f4f6fb", "#7e879b", "#d7dceb"],
    "🩶": ["#f1f3f6", "#8f96a3", "#cdd2dc"],
    "🤍": ["#ffffff", "#bfc3ce", "#f1f2f6"]
};

let hb = null;                    // açık ekranın durumu
let hbInbox = [];                 // bana gelen kayıtlı atışlar (yeniden eskiye)
let hbStarted = false;
let hbInviteShownFor = 0;
let hbInboxLoaded = false;

// ── Yardımcılar ─────────────────────────────────────────────

function hbEsc(v) {
    return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function hbPartnerName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.partner : "";
    return raw && raw !== "Ben" ? raw : "Sevgilin";
}

function hbMyName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.me : "";
    return raw && raw !== "Sen" ? raw : "Sen";
}

function hbHeartOf(who) {
    if (typeof coupleHearts === "undefined") return who === "me" ? "💙" : "🩷";
    return (who === "me" ? coupleHearts.me : coupleHearts.partner) || "💜";
}

function hbColors(who) {
    return HB_COLORS[hbHeartOf(who)] || HB_COLORS["💜"];
}

// "Dilara'ya", "Berk'e"
function hbDative(name) {
    return typeof gameNameWith === "function" ? gameNameWith(name, "dat") : `${name}'e`;
}

// "Dilara'nın", "Berk'in"
function hbGenitive(name) {
    return typeof gameNameWith === "function" ? gameNameWith(name, "gen") : `${name}'in`;
}

function hbHeartSvg(id, colors, split = null) {

    const [light, dark] = colors;

    const fill = split
        ? `<linearGradient id="${id}g" x1="0" x2="1" y1="0" y2="0">
               <stop offset="0" stop-color="${split[0][1]}"/><stop offset=".46" stop-color="${split[0][0]}"/>
               <stop offset=".54" stop-color="${split[1][0]}"/><stop offset="1" stop-color="${split[1][1]}"/>
           </linearGradient>`
        : `<radialGradient id="${id}g" cx="38%" cy="28%" r="78%">
               <stop offset="0" stop-color="${light}"/><stop offset=".55" stop-color="${dark}"/>
               <stop offset="1" stop-color="${dark}" stop-opacity=".92"/>
           </radialGradient>`;

    return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <defs>${fill}
            <radialGradient id="${id}s" cx="32%" cy="26%" r="34%">
                <stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
            </radialGradient>
        </defs>
        <path d="${HB_HEART_PATH}" fill="url(#${id}g)"/>
        <path d="${HB_HEART_PATH}" fill="url(#${id}s)"/>
        <path d="${HB_HEART_PATH}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width=".35"/>
    </svg>`;

}

// ── Titreşim ────────────────────────────────────────────────
// iPhone (uygulama): Taptic vuruşları · Android: titreşim motoru ·
// web: navigator.vibrate (iPhone Safari'de yok, sadece görsel)

function hbPlatform() {
    return window.Capacitor?.isNativePlatform?.() ? window.Capacitor.getPlatform() : "web";
}

const hbHaptic = {

    down() {
        const p = hbPlatform();
        if (p === "ios") window.appHaptics?.impact?.("heavy");
        else if (p === "android") window.appHaptics?.vibrate?.(4000);
        else navigator.vibrate?.(4000);
    },

    up() {
        const p = hbPlatform();
        if (p === "ios") window.appHaptics?.impact?.("light");
        else if (p === "android") window.appHaptics?.vibrate?.(1);
        else navigator.vibrate?.(0);
    },

    // Nabız: "güm-güm"
    beat() {
        const p = hbPlatform();
        if (p === "ios") {
            window.appHaptics?.impact?.("heavy");
            setTimeout(() => window.appHaptics?.impact?.("medium"), 150);
        } else if (p === "android") {
            window.appHaptics?.vibrate?.(55);
            setTimeout(() => window.appHaptics?.vibrate?.(35), 150);
        } else {
            navigator.vibrate?.([55, 95, 35]);
        }
    },

    joined() {
        const p = hbPlatform();
        if (p === "web") navigator.vibrate?.([30, 60, 30, 60, 80]);
        else [0, 110, 220].forEach((d, i) => setTimeout(() => {
            if (p === "ios") window.appHaptics?.impact?.(i === 2 ? "heavy" : "medium");
            else window.appHaptics?.vibrate?.(i === 2 ? 80 : 30);
        }, d));
    }

};

// ── Sinyal (monitör çizgisi) ────────────────────────────────
// segs: [{ s, e }] (e = null: hâlâ basılı). Değer: 1 = tepe, 0 = taban

function hbGauss(x, mu, sigma) {
    return Math.exp(-((x - mu) ** 2) / (2 * sigma * sigma));
}

// Tek bir kalp atışı (PQRST), t: atışın başından ms
function hbEcg(t) {
    const p = HB_PERIOD;
    const x = ((t % p) + p) % p;
    return 0.12 * hbGauss(x, p * 0.14, 26)
        - 0.14 * hbGauss(x, p * 0.27, 9)
        + 1.0 * hbGauss(x, p * 0.30, 11)
        - 0.32 * hbGauss(x, p * 0.33, 12)
        + 0.24 * hbGauss(x, p * 0.56, 46);
}

function hbSegIsPulse(seg, now) {
    return ((seg.e ?? now) - seg.s) > HB_HOLD_MS;
}

function hbLevel(segs, t, now) {

    let v = 0;

    for (let i = segs.length - 1; i >= 0; i--) {

        const seg = segs[i];
        const end = seg.e ?? now;

        if (t < seg.s - 10 || t > end + 120) continue;

        const pulse = hbSegIsPulse(seg, now);
        const plateauEnd = pulse ? seg.s + HB_HOLD_MS : end;

        // Basış: yukarı çık, basılı kaldıkça üstte kal, bırakınca in
        const up = Math.min(1, Math.max(0, (t - seg.s) / 45));
        const down = t <= plateauEnd ? 1 : Math.max(0, 1 - (t - plateauEnd) / 70);
        const tap = up * down;

        // Uzun basış: taban çizgisinde nabız
        const ecg = pulse && t > seg.s + HB_HOLD_MS && t <= end
            ? hbEcg(t - (seg.s + HB_HOLD_MS)) * 0.95
            : 0;

        v = Math.max(v, tap, ecg);

    }

    return v;

}

// Nabzın R tepeleri (titreşim + kalbin atması için)
function hbBeatsBetween(segs, from, to, now) {

    const out = [];

    segs.forEach(seg => {
        if (!hbSegIsPulse(seg, now)) return;
        const start = seg.s + HB_HOLD_MS;
        const end = seg.e ?? now;
        const first = Math.max(0, Math.ceil((from - start - HB_PERIOD * 0.30) / HB_PERIOD));
        for (let k = first; ; k++) {
            const r = start + k * HB_PERIOD + HB_PERIOD * 0.30;
            if (r > to || r > end) break;
            if (r > from) out.push(r);
        }
    });

    return out;

}

// ── Ekran ───────────────────────────────────────────────────

function hbBuildOverlay() {

    let el = document.getElementById("hbOverlay");
    if (el) return el;

    el = document.createElement("div");
    el.id = "hbOverlay";
    el.className = "hb-overlay";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Kalp atışı");
    el.innerHTML = `
        <div class="hb-top">
            <button type="button" class="hb-x" aria-label="Kapat" onclick="closeHeartbeat()">✕</button>
            <span class="hb-top-title"></span>
            <span class="hb-lat" aria-hidden="true"></span>
        </div>
        <div class="hb-who">
            <div class="hb-name"></div>
            <div class="hb-sub"></div>
        </div>
        <div class="hb-pad" id="hbPad">
            <div class="hb-stage">
                <div class="hb-glow"></div>
                <div class="hb-heart hb-heart-me"></div>
                <div class="hb-heart hb-heart-them"></div>
                <div class="hb-heart hb-heart-merged"></div>
                <div class="hb-sparks"></div>
            </div>
            <div class="hb-lanes">
                <div class="hb-lane" data-lane="them">
                    <span class="hb-lane-label"></span><span class="hb-lane-val"></span>
                    <canvas></canvas>
                </div>
                <div class="hb-lane" data-lane="me">
                    <span class="hb-lane-label"></span><span class="hb-lane-val"></span>
                    <canvas></canvas>
                </div>
            </div>
            <div class="hb-hint"></div>
        </div>
        <div class="hb-actions"></div>
    `;

    document.body.appendChild(el);

    const pad = el.querySelector("#hbPad");
    const active = new Set();

    pad.addEventListener("pointerdown", e => {
        if (e.target.closest("button")) return;
        e.preventDefault();
        pad.setPointerCapture?.(e.pointerId);
        active.add(e.pointerId);
        if (active.size === 1) hbPress(true);
    });

    const release = e => {
        if (!active.delete(e.pointerId)) return;
        if (active.size === 0) hbPress(false);
    };

    pad.addEventListener("pointerup", release);
    pad.addEventListener("pointercancel", release);
    pad.addEventListener("contextmenu", e => e.preventDefault());

    return el;

}

function hbSetHearts() {

    const el = document.getElementById("hbOverlay");
    if (!el || !hb) return;

    const me = hbColors("me");
    const them = hbColors("them");
    const key = `${hbHeartOf("me")}|${hbHeartOf("them")}`;

    if (el.dataset.hearts !== key) {
        el.querySelector(".hb-heart-me").innerHTML = hbHeartSvg("hbm", me);
        el.querySelector(".hb-heart-them").innerHTML = hbHeartSvg("hbt", them);
        el.querySelector(".hb-heart-merged").innerHTML = hbHeartSvg("hbx", me, [them, me]);
        el.dataset.hearts = key;
    }

    el.style.setProperty("--hb-me", me[2]);
    el.style.setProperty("--hb-them", them[2]);

}

// Ekranın metinleri ve düğmeleri moda göre
function hbRender() {

    const el = document.getElementById("hbOverlay");
    if (!el || !hb) return;

    const partner = hbPartnerName();
    const me = hbMyName();
    const live = hb.mode === "live";

    el.dataset.mode = hb.mode;
    el.classList.toggle("merged", !!hb.merged);
    hbSetHearts();

    const name = el.querySelector(".hb-name");
    const sub = el.querySelector(".hb-sub");
    const hint = el.querySelector(".hb-hint");
    const actions = el.querySelector(".hb-actions");
    const title = el.querySelector(".hb-top-title");

    const laneThem = el.querySelector('[data-lane="them"]');
    const laneMe = el.querySelector('[data-lane="me"]');

    laneThem.querySelector(".hb-lane-label").textContent = hb.merged ? "BİRLİKTE" : partner.toLocaleUpperCase("tr-TR");
    laneMe.querySelector(".hb-lane-label").textContent = hb.mode === "send" || hb.mode === "review" || hb.mode === "sent"
        ? (hb.kind === "taps" ? "SENİN RİTMİN" : "SENİN KALBİN")
        : "SEN";

    title.textContent = live ? "" : "Kalp atışı";

    if (hb.mode === "play") {

        name.textContent = hbGenitive(hb.fromName || partner) + " kalbi";
        sub.textContent = hb.whenText || "";
        hint.textContent = "";
        actions.innerHTML = hb.playDone
            ? `<button type="button" class="hb-btn" onclick="replayHeartbeat()">↺ Tekrar hisset</button>
               <button type="button" class="hb-btn primary" onclick="heartbeatReply()">Ben de göndereyim</button>`
            : "";

    } else if (live) {

        name.innerHTML = `${hbEsc(me)} ${hbHeartOf("me")} · ${hbHeartOf("them")} ${hbEsc(partner)}`;
        sub.innerHTML = hb.merged
            ? `<span class="hb-badge gold"><i></i>Kalpleriniz birlikte atıyor</span>`
            : `<span class="hb-badge"><i></i>Canlı · ikiniz de buradasınız</span>`;
        hint.innerHTML = hb.merged
            ? `💞 Devam et…`
            : hb.near ? `Ritimleriniz yaklaşıyor… <b>devam et</b>`
            : `Kalbe dokun ya da basılı tut · <b>${hbEsc(partner)}</b> anında hisseder`;
        actions.innerHTML = "";

    } else {

        name.textContent = `${hbDative(partner)} 💓`;

        if (hb.mode === "review") {
            sub.innerHTML = `${hb.segs.length} dokunuş · ${(hb.recDur / 1000).toFixed(1).replace(".", ",")} sn`;
            hint.textContent = "";
            actions.innerHTML = `<button type="button" class="hb-btn" onclick="heartbeatRetry()">Tekrar</button>
                <button type="button" class="hb-btn primary" onclick="heartbeatSend()">Gönder 💓</button>`;
        } else if (hb.mode === "sent") {
            sub.textContent = "";
            hint.innerHTML = `💓 <b>Gönderildi</b> · ${hbEsc(partner)} hissedecek`;
            actions.innerHTML = `<button type="button" class="hb-btn" onclick="heartbeatRetry()">Bir daha</button>
                <button type="button" class="hb-btn primary" onclick="closeHeartbeat()">Tamam</button>`;
        } else if (hb.recStart) {
            sub.innerHTML = `Kaydediliyor… <b>${((hbNow() - hb.recStart) / 1000).toFixed(1).replace(".", ",")} sn</b>`;
            hint.innerHTML = hb.segs.length === 1 && hb.segs[0].e == null && hbSegIsPulse(hb.segs[0], hbNow())
                ? `Bırakınca <b>${hbEsc(partner)}</b> hisseder`
                : `Ritmini dokun · bitince <b>Gönder</b>`;
            actions.innerHTML = "";
        } else {
            sub.textContent = "Basılı tut · ya da kalbe ritimle dokun";
            hint.innerHTML = hb.partnerOnline
                ? `${hbEsc(partner)} şu an uygulamada · buraya gelirse <b>canlı</b> olursunuz`
                : `En fazla 10 sn · bitince <b>${hbEsc(partner)}</b> hisseder`;
            // Gelen son kalp atışını buradan da dinleyebilsin
            const last = hbInbox.find(i => !i.pending);
            actions.innerHTML = last
                ? `<button type="button" class="hb-btn hb-last" onclick="openHeartbeatInbox()">▶ ${hbEsc(hbGenitive(partner))} son kalp atışı · ${hbEsc(hbWhen(last.createdAt))}</button>`
                : "";
        }

    }

}

function hbNow() {
    return hb?.live ? hb.live.now() : Date.now();
}

// ── Aç / kapat ──────────────────────────────────────────────

function openHeartbeat(options = {}) {

    if (!window.couplePartnerUid) {
        showToast?.("Önce sevgilini davet et 💌");
        return;
    }

    const el = hbBuildOverlay();

    if (hb) hbStop(false);

    hb = {
        mode: "send",
        segs: [],          // benim basışlarım
        them: [],          // karşı tarafın (canlı ya da kayıttan)
        recStart: 0,
        recDur: 0,
        kind: null,
        live: null,
        partnerHere: false,
        partnerOnline: typeof gamePartnerOnline === "function" && gamePartnerOnline(),
        lastFrame: Date.now(),
        merged: false,
        mergedSince: 0,
        mergedTotal: 0,
        lastSync: 0,
        near: false,
        lats: [],
        raf: 0,
        ...options
    };

    el.classList.add("open");
    document.body.classList.add("hb-open");

    hbRender();
    hbLoop();

    if (hb.mode === "send") {
        window.heartbeatScreenOpen = true;
        window.firebase?.setOnline?.(true).catch(() => {});
        hbJoinLive();
    }

    return true;

}

function hbStop(fromClose = true) {

    if (!hb) return;

    cancelAnimationFrame(hb.raf);
    clearTimeout(hb.idleTimer);
    clearTimeout(hb.maxTimer);

    if (hb.down) hbHaptic.up();

    hbShowTogether();

    const live = hb.live;
    hb.live = null;
    live?.leave?.().catch?.(() => {});

    if (window.heartbeatScreenOpen) {
        window.heartbeatScreenOpen = false;
        window.firebase?.setOnline?.(!document.hidden).catch(() => {});
    }

    if (fromClose) hb = null;

}

function closeHeartbeat() {

    const el = document.getElementById("hbOverlay");

    if (!el?.classList.contains("open")) return false;

    hbStop(true);
    el.classList.remove("open");
    document.body.classList.remove("hb-open");
    renderHeartbeatCard();

    return true;

}

function heartbeatRetry() {
    hb.mode = hb.live && hb.partnerHere ? "live" : "send";
    hb.segs = [];
    hb.recStart = 0;
    hb.recDur = 0;
    hb.kind = null;
    hbRender();
}

function heartbeatReply() {
    hbStop(true);
    openHeartbeat();
}

// ── Basış ───────────────────────────────────────────────────

function hbPress(down) {

    if (!hb) return;

    // Kaydı biten/çalan ekranda dokunuş yok
    if (hb.mode === "review" || hb.mode === "sent" || hb.mode === "play") return;

    const now = hbNow();

    if (down) {

        hb.down = true;
        hbHaptic.down();
        hbPop("me");

        if (hb.mode === "send" && !hb.recStart) {
            hb.recStart = now;
            hb.maxTimer = setTimeout(() => hbFinishRecording(true), HB_MAX_MS);
        }

        clearTimeout(hb.idleTimer);
        hb.segs.push({ s: now, e: null });
        if (hb.segs.length > 80) hb.segs.shift();

        hb.live?.press(true);

    } else {

        hb.down = false;
        hbHaptic.up();

        const seg = hb.segs[hb.segs.length - 1];
        if (seg && seg.e == null) seg.e = now;

        hb.live?.press(false);

        if (hb.mode === "send") {
            // Tek uzun basış = nabız: bırakınca gider
            if (hb.segs.length === 1 && seg && seg.e - seg.s > HB_HOLD_MS + 500) {
                hbFinishRecording(false);
                return;
            }
            hb.idleTimer = setTimeout(() => hbFinishRecording(false), HB_IDLE_MS);
        }

    }

    hbRender();

}

function hbFinishRecording(byMax) {

    if (!hb || hb.mode !== "send" || !hb.recStart) return;

    clearTimeout(hb.idleTimer);
    clearTimeout(hb.maxTimer);

    const now = hbNow();
    const last = hb.segs[hb.segs.length - 1];

    if (last && last.e == null) {
        if (!byMax) return; // hâlâ basılı: bırakınca biter
        last.e = now;
        hb.down = false;
        hbHaptic.up();
    }

    if (!hb.segs.length) {
        heartbeatRetry();
        return;
    }

    const start = hb.segs[0].s;
    hb.recDur = Math.max(...hb.segs.map(s => s.e)) - start;
    hb.kind = hb.segs.length === 1 && hbSegIsPulse(hb.segs[0], now) ? "pulse" : "taps";

    if (hb.kind === "pulse") {
        if (hb.recDur < HB_HOLD_MS + 500) { heartbeatRetry(); return; }
        heartbeatSend();
        return;
    }

    hb.mode = "review";
    hbRender();

}

async function heartbeatSend() {

    if (!hb || !hb.segs.length) return;

    const start = hb.segs[0].s;
    const taps = hb.segs.map(seg => [seg.s - start, (seg.e ?? seg.s) - start]);
    const dur = hb.recDur || (taps[taps.length - 1][1]);

    hb.mode = "sent";
    hbRender();

    try {
        await window.firebase.sendHeartbeat({ kind: hb?.kind || "taps", taps, dur });
        window.appHaptics?.light?.();
        hbMaybeTip();
    } catch (error) {
        console.error("Kalp atışı gönderilemedi:", error);
        showToast?.("Gönderilemedi, tekrar dene.");
        if (hb) { hb.mode = "review"; hbRender(); }
    }

}

function hbMaybeTip() {
    try {
        if (localStorage.getItem("hbTipShown")) return;
        localStorage.setItem("hbTipShown", "1");
        setTimeout(() => showToast?.("İpucu: isimlerinizin üstündeki logoya basılı tutarak da açabilirsin 💓"), 1600);
    } catch {}
}

// ── Kalbin atması, birleşme kıvılcımları ────────────────────

function hbPop(who) {
    const el = document.querySelector(`#hbOverlay .hb-heart-${hb?.merged ? "merged" : who}`);
    if (!el) return;
    el.classList.remove("pop");
    void el.offsetWidth;
    el.classList.add("pop");
}

function hbSparks() {

    const box = document.querySelector("#hbOverlay .hb-sparks");
    if (!box) return;

    const me = hbColors("me")[2];
    const them = hbColors("them")[2];

    box.innerHTML = Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2;
        const d = 95 + Math.random() * 40;
        return `<i style="--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;background:${i % 2 ? me : them};animation-delay:${Math.random() * 120}ms"></i>`;
    }).join("");

}

// ── Çizim döngüsü ───────────────────────────────────────────

function hbLoop() {

    if (!hb) return;

    const now = hbNow();
    const prev = hb.lastNow || now;
    hb.lastNow = now;

    // Nabız vuruşları: titreşim + kalp
    hbBeatsBetween(hb.segs, prev, now, now).forEach(() => {
        hbPop("me");
        if (hb.mode !== "play") hbHaptic.beat();
    });
    hbBeatsBetween(hb.them, prev, now, now).forEach(() => {
        hbPop("them");
        hbHaptic.beat();
    });

    // Kayıttan çalma: basış / bırakış anları
    if (hb.mode === "play") hbPlayTick(prev, now);

    if (hb.mode === "live") hbCheckMerge(now);

    // Kayıt süresi yazısı
    if (hb.mode === "send" && hb.recStart && (!hb.lastRender || now - hb.lastRender > 200)) {
        hb.lastRender = now;
        hbRender();
    }

    hbDrawLanes(now);

    hb.raf = requestAnimationFrame(hbLoop);

}

function hbDrawLanes(now) {

    const el = document.getElementById("hbOverlay");
    if (!el) return;

    const lanes = [];

    if (hb.mode === "play") {
        lanes.push(["them", [[hb.them, "them"]]]);
    } else if (hb.mode === "live") {
        if (hb.merged) lanes.push(["them", [[hb.them, "them"], [hb.segs, "me"]]]);
        else lanes.push(["them", [[hb.them, "them"]]], ["me", [[hb.segs, "me"]]]);
    } else {
        lanes.push(["me", [[hb.segs, "me"]]]);
    }

    el.querySelectorAll(".hb-lane").forEach(lane => {
        lane.style.display = lanes.some(([k]) => k === lane.dataset.lane) ? "" : "none";
    });

    lanes.forEach(([key, signals]) => {

        const lane = el.querySelector(`[data-lane="${key}"]`);
        const canvas = lane.querySelector("canvas");
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;

        if (!w || !h) return;

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(w * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
        }

        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const base = h * 0.8;
        const amp = h * 0.5;
        const step = 2;

        signals.forEach(([segs, who], idx) => {

            const color = hbColors(who)[2];
            const grad = ctx.createLinearGradient(0, 0, w, 0);
            grad.addColorStop(0, "rgba(0,0,0,0)");
            grad.addColorStop(0.15, color + "55");
            grad.addColorStop(0.9, color);

            ctx.beginPath();
            for (let x = 0; x <= w; x += step) {
                const t = now - HB_WINDOW_MS * (1 - x / w);
                const y = base - hbLevel(segs, t, now) * amp + idx * 2;
                if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }

            ctx.strokeStyle = grad;
            ctx.lineWidth = 2.4;
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.shadowColor = color;
            ctx.shadowBlur = 8;
            ctx.stroke();
            ctx.shadowBlur = 0;

            // Uçtaki ışık
            const yEnd = base - hbLevel(segs, now, now) * amp + idx * 2;
            ctx.beginPath();
            ctx.arc(w - 2, yEnd, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = "#fff";
            ctx.shadowColor = color;
            ctx.shadowBlur = 12;
            ctx.fill();
            ctx.shadowBlur = 0;

        });

        // Sağ üstteki sayı
        const val = lane.querySelector(".hb-lane-val");
        const segs = signals[0][0];
        const pulse = segs.some(s => s.e == null && hbSegIsPulse(s, now));
        const text = pulse ? `${HB_BPM}<small>bpm</small>`
            : hb.merged && key === "them" ? `♥<small>birlikte</small>`
            : segs.length ? `${hbRecentBpm(segs, now) || segs.length}<small>${hbRecentBpm(segs, now) ? "bpm" : "dokunuş"}</small>`
            : "";
        if (val.dataset.v !== text) { val.innerHTML = text; val.dataset.v = text; }

    });

}

// Son dokunuşların hızı (≥3 dokunuş varsa)
function hbRecentBpm(segs, now) {
    const starts = segs.map(s => s.s).filter(s => now - s < 5000);
    if (starts.length < 3) return 0;
    const gaps = starts.slice(1).map((s, i) => s - starts[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    return avg > 150 ? Math.round(60000 / avg) : 0;
}

// ── Kayıttan çalma (bana gelen) ─────────────────────────────

function hbPlayItem(item) {

    const base = Date.now() + 450;
    const flat = item.taps?.length ? item.taps : [[0, Math.max(800, item.dur || 1500)]];

    openHeartbeat({
        mode: "play",
        item,
        them: flat.map(([a, b]) => ({ s: base + a, e: base + Math.max(a + 40, b) })),
        playEnd: base + Math.max(...flat.map(t => t[1])) + 700,
        playDone: false,
        fromName: hbPartnerName(),
        whenText: hbWhen(item.createdAt) + (item.dur ? ` · ${Math.max(1, Math.round(item.dur / 1000))} sn` : "")
    });

    hbMarkSeen(item.createdAt);

}

function replayHeartbeat() {
    if (hb?.item) hbPlayItem(hb.item);
}

function hbPlayTick(prev, now) {

    hb.them.forEach(seg => {
        if (seg.s > prev && seg.s <= now) { hbHaptic.down(); hbPop("them"); }
        if (seg.e > prev && seg.e <= now) hbHaptic.up();
    });

    if (!hb.playDone && now >= hb.playEnd) {
        hb.playDone = true;
        hbRender();
    }

}

function hbWhen(ms) {
    if (!ms) return "";
    const diff = Date.now() - ms;
    if (diff < 60000) return "az önce";
    if (diff < 3600000) return `${Math.round(diff / 60000)} dk önce`;
    const d = new Date(ms);
    const hm = d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    if (diff < 86400000 && d.getDate() === new Date().getDate()) return `bugün ${hm}`;
    return `${d.toLocaleDateString("tr-TR", { day: "numeric", month: "long" })} ${hm}`;
}

// ── Canlı mod ───────────────────────────────────────────────

async function hbJoinLive() {

    const state = hb;

    try {

        const live = await window.firebase.joinHeartbeatLive((val, serverNow) => hbOnPartner(state, val, serverNow));

        if (hb !== state) { live.leave(); return; }

        state.live = live;

    } catch (error) {
        // Realtime Database kurulmamışsa ya da internet yoksa: sadece kayıtlı gönderim
        console.warn("Canlı kalp atışı açılamadı:", error);
    }

}

function hbOnPartner(state, val, serverNow) {

    if (hb !== state || !hb) return;

    const here = !!val;

    if (here !== hb.partnerHere) {

        hb.partnerHere = here;

        if (here && (hb.mode === "send" || hb.mode === "review" || hb.mode === "sent")) {
            clearTimeout(hb.idleTimer);
            clearTimeout(hb.maxTimer);
            hb.mode = "live";
            hb.segs = hb.down ? [{ s: hbNow(), e: null }] : [];
            hb.recStart = 0;
            hbHaptic.joined();
        } else if (!here && hb.mode === "live") {
            hbShowTogether();
            hb.mode = "send";
            hb.merged = false;
            hb.segs = [];
            hb.them = [];
            showToast?.(`${hbPartnerName()} ekrandan ayrıldı`);
        }

        hbRender();

    }

    if (!val || val.seq == null || val.seq === hb.partnerSeq) return;

    hb.partnerSeq = val.seq;

    const t = Number(val.t) || serverNow;

    // Gecikme: gönderenin sunucu saati → benim sunucu saatim
    const lat = Math.max(0, serverNow - t);
    if (lat < 5000) {
        hb.lats.push(lat);
        if (hb.lats.length > 7) hb.lats.shift();
        const sorted = [...hb.lats].sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)];
        const latEl = document.querySelector("#hbOverlay .hb-lat");
        if (latEl) latEl.textContent = `⏱ ${Math.round(med)} ms`;
    }

    if (hb.mode !== "live") return;

    if (val.down) {
        hb.them.push({ s: t, e: null });
        if (hb.them.length > 80) hb.them.shift();
        hbHaptic.down();
        hbPop("them");
    } else {
        const seg = hb.them[hb.them.length - 1];
        if (seg && seg.e == null) seg.e = Math.max(seg.s + 30, t);
        hbHaptic.up();
    }

}

// Ritimler denk mi? Gecikme önemli değil: zamanlar sunucu saatinde,
// ölçülen şey iki tarafın dokunuş aralıkları ve hizası.
function hbCheckMerge(now) {

    const holding = segs => {
        const s = segs[segs.length - 1];
        return s && s.e == null && now - s.s > HB_HOLD_MS + 900;
    };

    const starts = segs => segs.map(s => s.s).filter(s => now - s < 5000);

    let sync = false;
    let near = false;

    if (holding(hb.segs) && holding(hb.them)) {

        sync = true;

    } else {

        const a = starts(hb.segs);
        const b = starts(hb.them);

        if (a.length >= 4 && b.length >= 4) {

            const gaps = x => x.slice(1).map((v, i) => v - x[i]).slice(-3);
            const ga = gaps(a);
            const gb = gaps(b);
            const ma = ga.reduce((p, c) => p + c, 0) / ga.length;
            const mb = gb.reduce((p, c) => p + c, 0) / gb.length;
            const spread = g => Math.max(...g) / Math.max(1, Math.min(...g));

            const sameTempo = Math.abs(ma - mb) / Math.max(ma, mb) < 0.18;
            const steady = spread(ga) < 1.6 && spread(gb) < 1.6;
            const aligned = a.slice(-3).every(t => b.some(u => Math.abs(u - t) < Math.max(120, ma * 0.25)));

            near = sameTempo && steady;
            sync = near && aligned;

        }

    }

    if (sync) hb.lastSync = now;

    const wasMerged = hb.merged;

    if (sync && !hb.merged) {
        hb.merged = true;
        hb.mergedSince = now;
        hbSparks();
        hbHaptic.joined();
    } else if (hb.merged && now - hb.lastSync > 2500) {
        hb.mergedTotal += hb.lastSync - hb.mergedSince;
        hb.merged = false;
        hbShowTogether();
    }

    if (wasMerged !== hb.merged || near !== hb.near) {
        hb.near = near;
        hbRender();
    }

}

function hbShowTogether() {

    if (!hb) return;

    let total = hb.mergedTotal;
    if (hb.merged) total += (hb.lastSync || hbNow()) - hb.mergedSince;
    hb.mergedTotal = 0;
    if (hb.merged) hb.mergedSince = hbNow();

    const sec = Math.round(total / 1000);
    if (sec >= 3) showToast?.(`💞 ${sec} saniye birlikte attınız`);

}

// ── Gelen atışlar ───────────────────────────────────────────

function hbSeenAt() {
    try { return Number(localStorage.getItem("hbSeenAt")) || 0; } catch { return 0; }
}

function hbMarkSeen(ms) {
    try { if (ms > hbSeenAt()) localStorage.setItem("hbSeenAt", String(ms)); } catch {}
    renderHeartbeatCard();
}

function hbUnseen() {
    const seen = hbSeenAt();
    return hbInbox.filter(i => !i.pending && i.createdAt > seen);
}

// Bildirime dokununca / karttan: en son gelmemiş (yoksa en son) atışı çal
// Bildirimden açılınca liste henüz gelmemiş olabilir: en fazla 6 sn bekle
let hbInboxWaiters = [];

function openHeartbeatInbox() {

    if (!hbInboxLoaded) {
        startHeartbeat();
        let done = false;
        const go = () => { if (done) return; done = true; openHeartbeatInbox(); };
        hbInboxWaiters.push(go);
        setTimeout(() => {
            if (done) return;
            done = true;
            showToast?.("Kalp atışı henüz yüklenemedi, birazdan tekrar dene 💓");
        }, 6000);
        return;
    }

    const item = hbUnseen()[0] || hbInbox[0];
    if (item) hbPlayItem(item);
    else openHeartbeat();

}

function hbOnInbox(list) {

    const firstLoad = !hbInboxLoaded;
    hbInboxLoaded = true;
    if (hbInboxWaiters.length) {
        const waiters = hbInboxWaiters;
        hbInboxWaiters = [];
        hbInbox = list || [];
        setTimeout(() => waiters.forEach(fn => fn()), 0);
    }
    const before = new Set(hbInbox.map(i => i.id));

    hbInbox = list || [];

    // Uygulama açıkken yeni gelen: ekran doğrudan açılır
    const fresh = hbInbox.find(i => !before.has(i.id) && !i.pending
        && Date.now() - i.createdAt < HB_AUTOPLAY_MS && i.createdAt > hbSeenAt());

    if (fresh && !firstLoad && !document.hidden && !hb) hbPlayItem(fresh);

    renderHeartbeatCard();

}

// ── Ana sayfa kartı ─────────────────────────────────────────

function renderHeartbeatCard() {

    const card = document.getElementById("heartbeatCard");
    if (!card) return;

    const partnerUid = window.couplePartnerUid;
    card.style.display = partnerUid ? "" : "none";
    if (!partnerUid) return;

    const partner = hbPartnerName();
    const online = typeof gamePartnerOnline === "function" && gamePartnerOnline();
    const inviting = online && typeof gameOnline !== "undefined" && gameOnline[partnerUid]?.hb;
    const unseen = hbUnseen();

    let sub;
    let state = "";

    if (unseen.length) {
        state = "unheard";
        sub = `${hbEsc(partner)} sana ${unseen.length > 1 ? `${unseen.length} ` : ""}kalp atışı gönderdi · <b>dokun, hisset</b>`;
    } else if (inviting) {
        state = "live";
        sub = `${hbEsc(partner)} şu an kalp atışı ekranında · <b>katıl</b>`;
    } else if (online) {
        state = "online";
        sub = `${hbEsc(partner)} şu an burada · canlı hissedin`;
    } else {
        sub = `Kalbini ${hbEsc(hbDative(partner))} gönder`;
    }

    const colors = hbColors(unseen.length || inviting ? "them" : "me");
    const key = `${state}|${sub}|${colors[2]}`;

    if (card.dataset.key === key) return;
    card.dataset.key = key;

    card.className = `hb-card ${state}`;
    card.style.setProperty("--hb-c", colors[2]);
    card.innerHTML = `
        <span class="hb-card-heart">${hbHeartSvg("hbc", colors)}</span>
        <span class="hb-card-body">
            <span class="hb-card-title">Kalp atışı</span>
            <span class="hb-card-sub">${sub}</span>
        </span>
        <svg class="hb-card-ecg" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 22 L18 22 Q21 19 24 22 L28 22 L30 25 L33 4 L36 29 L39 22 Q46 17 52 22 L60 22 L78 22 Q81 19 84 22 L88 22 L90 25 L93 4 L96 29 L99 22 Q106 17 112 22 L120 22"/>
        </svg>
    `;

}

function heartbeatCardTap() {
    if (hbUnseen().length) openHeartbeatInbox();
    else openHeartbeat();
}

// Oyun odasının çevrimiçi bilgisi değişince (js/game.js)
function heartbeatPresenceChanged() {

    renderHeartbeatCard();

    const partnerUid = window.couplePartnerUid;
    const o = partnerUid && typeof gameOnline !== "undefined" ? gameOnline[partnerUid] : null;

    if (hb) {
        const online = typeof gamePartnerOnline === "function" && gamePartnerOnline();
        if (online !== hb.partnerOnline) { hb.partnerOnline = online; hbRender(); }
        return;
    }

    // Sevgilin kalp atışı ekranını açtı: bir kere haber ver
    if (o?.hb && typeof gamePartnerOnline === "function" && gamePartnerOnline() && o.at !== hbInviteShownFor) {
        if (!hbInviteShownFor || o.at - hbInviteShownFor > 60000) {
            showToast?.(`💓 ${hbPartnerName()} kalp atışı ekranında · ana sayfadan katıl`);
            window.appHaptics?.light?.();
        }
        hbInviteShownFor = o.at;
    }

}

// ── Logo kısayolu: isimlerdeki logoya basılı tut ────────────

function hbBindLogo() {

    const header = document.getElementById("headerContent");
    if (!header || header.dataset.hbBound) return;
    header.dataset.hbBound = "1";

    let timer = null;
    let startX = 0;
    let startY = 0;

    header.addEventListener("pointerdown", e => {
        if (!e.target.closest(".brand-mark, .header-emoji")) return;
        startX = e.clientX;
        startY = e.clientY;
        clearTimeout(timer);
        timer = setTimeout(() => {
            window.appHaptics?.light?.();
            openHeartbeat();
        }, 450);
    });

    const cancel = () => clearTimeout(timer);
    header.addEventListener("pointerup", cancel);
    header.addEventListener("pointercancel", cancel);
    header.addEventListener("pointermove", e => {
        if (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10) cancel();
    });
    header.addEventListener("contextmenu", e => {
        if (e.target.closest(".brand-mark, .header-emoji")) e.preventDefault();
    });

    // Arada bir "güm-güm": basılabilir olduğunu sezdirir
    setInterval(() => {
        if (document.hidden || hb) return;
        header.querySelectorAll(".brand-mark").forEach(m => {
            m.classList.remove("hb-logo-beat");
            void m.getBoundingClientRect();
            m.classList.add("hb-logo-beat");
        });
    }, 7000);

}

// ── Başlat ──────────────────────────────────────────────────

function startHeartbeat() {

    if (hbStarted) return;

    if (!window.firebaseReady || !window.firebase?.getCurrentAuthUser?.()) {
        window.addEventListener("firebaseReady", startHeartbeat, { once: true });
        return;
    }

    hbBindLogo();
    renderHeartbeatCard();

    window.firebase.listenHeartbeats(hbOnInbox);
    hbStarted = true;

    // Ad / kalp / partner bilgisi gelince kartı tazele
    setInterval(renderHeartbeatCard, 15000);
    setTimeout(renderHeartbeatCard, 1500);

    document.addEventListener("visibilitychange", () => {
        if (document.hidden && hb?.mode === "live") closeHeartbeat();
        else if (!document.hidden) renderHeartbeatCard();
    });

}

startHeartbeat();
