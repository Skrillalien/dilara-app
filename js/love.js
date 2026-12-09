// ─────────────────────────────────────────────────────────────
// Aşk Puanı 💗
//
// Birlikte yaptığınız güzel şeylerden puan kazanırsınız (oyunlar,
// günün sorusu, seri, buzdolabına kalp, su hedefi, gerçekleşen hayal).
// Puanı sadece sunucu verir (functions → awardPoints), günde en fazla 100.
//
// Harcamak:
//   • Kuponlar: sevgilinin "verebileceği şeyler" (Masaj 120 💗 …).
//     Alınca ona bildirim gider; yapılınca ikinizden biri ✓ der.
//   • Ortak kavanoz: birlikte bir hedefe biriktirin ("Kapadokya 1000 💗").
//
// Oyun odasının üstünde cüzdan; dokununca bu sayfa (page-love).
// ─────────────────────────────────────────────────────────────

const LOVE_CAP = 100;

const LOVE_EARN = [
    ["🧠", "Aynı Kafa", "eşleşme başına +5, oyun sonu +10"],
    ["⚡", "Bu mu, O mu?", "eşleşme başına +3, oyun sonu +5"],
    ["❓", "Günün sorusu", "ikiniz de cevaplayınca +10"],
    ["🔥", "Seri", "her gün +5, her 7 günde +25"],
    ["📌", "Buzdolabına kalp", "+2"],
    ["💧", "Su hedefi", "+3"],
    ["✨", "Gerçekleşen hayal", "+30"]
];

const LOVE_COUPON_IDEAS = [
    ["🎬", "Film seçimi sende", 30],
    ["🍽️", "Bulaşıkları ben yıkarım", 50],
    ["☕", "Sabah kahven benden", 25],
    ["💆", "Masaj, 20 dakika", 120],
    ["🥞", "Yatakta kahvaltı", 200],
    ["🍝", "Akşam yemeği benden", 100],
    ["🧺", "Çamaşırları ben katlarım", 60],
    ["🎮", "Bir akşam senin oyunun", 80],
    ["🤐", "Tartışmayı sen kazandın", 150],
    ["🌹", "Sürpriz akşam yemeği", 500]
];

const LOVE_EMOJIS = ["🎟️", "🎬", "🍽️", "☕", "💆", "🥞", "🍝", "🧺", "🛍️", "🎮", "🤐", "🌹", "🍦", "💋", "🧹", "🎁", "🚗", "🎤"];
const LOVE_PRICES = [10, 25, 50, 100, 200, 500];
const LOVE_JAR_EMOJIS = ["🎈", "🏖️", "✈️", "🍽️", "🎬", "🏡", "💍", "🎁", "🗺️", "🎢"];
const LOVE_JAR_TARGETS = [300, 500, 1000, 2000, 5000];

let loveStarted = false;
let loveState = { points: {}, coupons: [], uses: [], jar: null };
let loveTab = "theirs";                 // "theirs" | "mine" | "jar"
let loveLastTotal = null;
let loveEditing = null;
let loveBusy = false;

// ── Yardımcılar ─────────────────────────────────────────────

function loveMe() {
    return window.firebase?.getCurrentAuthUser?.()?.uid;
}

function lovePartner() {
    return window.couplePartnerUid || null;
}

function lovePartnerName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.partner : "";
    return raw && raw !== "Ben" ? raw : "Sevgilin";
}

function loveEsc(v) {
    return String(v ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// "Dilara'dan", "Berk'ten"
function loveFrom(name) {
    const lower = String(name).toLocaleLowerCase("tr-TR");
    const vowels = lower.match(/[aeıioöuü]/g);
    const back = "aıou".includes(vowels ? vowels[vowels.length - 1] : "e");
    const hard = /[fsthşçkp]$/.test(lower);
    return `${name}'${hard ? "t" : "d"}${back ? "a" : "e"}n`;
}

// "Dilara'ya", "Berk'e"
function loveTo(name) {
    const lower = String(name).toLocaleLowerCase("tr-TR");
    const vowels = lower.match(/[aeıioöuü]/g);
    const v = "aıou".includes(vowels ? vowels[vowels.length - 1] : "e") ? "a" : "e";
    return `${name}'${/[aeıioöuü]$/.test(lower) ? "y" : ""}${v}`;
}

function loveGen(name) {
    return typeof withGenitive === "function" ? withGenitive(name) : `${name}'in`;
}

function loveToday() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
}

function loveMine() {
    return loveState.points[loveMe()] || {};
}

function loveBalance() {
    return loveMine().balance || 0;
}

function loveTodayEarned() {
    const p = loveMine();
    return p.day === loveToday() ? (p.dayEarned || 0) : 0;
}

function loveWhen(ms) {
    if (!ms) return "";
    return new Date(ms).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
}

function loveErrorText(error) {
    const msg = String(error?.message || "");
    if (/yetmiyor/i.test(msg)) return "Puanın yetmiyor 💗";
    if (/doldu/i.test(msg)) return "Kavanoz zaten doldu 🎉";
    if (/hedef/i.test(msg)) return msg.replace(/^.*?:\s*/, "");
    if (/artık yok/i.test(msg)) return "Bu kupon artık yok";
    return "Olmadı, tekrar dene.";
}

// ── Başlatma ────────────────────────────────────────────────

function startLove() {

    if (loveStarted) return;

    if (!window.firebaseReady || !window.firebase?.getCurrentAuthUser?.()) {
        window.addEventListener("firebaseReady", startLove, { once: true });
        return;
    }

    loveStarted = true;

    window.firebase.listenLove(state => {

        loveState = state;

        // Puan kazanınca küçük "+5 💗"
        const mine = loveMine();
        const total = mine.total || 0;

        if (loveLastTotal !== null && total > loveLastTotal) {
            const last = (mine.recent || []).find(r => r.amount > 0);
            showToast(`+${total - loveLastTotal} 💗${last?.reason ? ` · ${last.reason}` : ""}`);
            (window.appHaptics?.success || window.appHaptics?.light)?.();
        }

        if (mine.total != null || loveLastTotal !== null) loveLastTotal = total;

        renderLove();

    });

}

function renderLove() {

    const wallet = document.getElementById("loveWallet");
    if (wallet) wallet.outerHTML = loveWalletHtml();

    renderLovePage();

}

// Oyun odasının üstündeki cüzdan (js/game.js → gameRoomHtml)
function loveWalletHtml() {

    const today = loveTodayEarned();
    const waiting = loveState.uses.filter(u => u.status === "waiting" && u.giverId === loveMe()).length;

    return `
        <button type="button" class="love-wallet" id="loveWallet" onclick="openLove()">
            <span class="love-wallet-heart">💗</span>
            <span class="love-wallet-text">
                <b>${loveBalance()}</b>
                <small>Aşk puanın${today ? ` · bugün <em>+${today}</em>` : ""}</small>
            </span>
            ${waiting ? `<span class="love-wallet-badge">${waiting} sözün bekliyor</span>` : ""}
            <span class="love-wallet-go">Kuponlar ›</span>
        </button>
    `;

}

function openLove(tab) {

    if (tab) loveTab = tab;

    window.appHaptics?.light?.();

    showPage("love");
    renderLovePage();

}

// ── Sayfa ───────────────────────────────────────────────────

function setLoveTab(tab) {
    loveTab = tab;
    window.appHaptics?.light?.();
    renderLovePage();
}

function renderLovePage() {

    const box = document.getElementById("loveRoom");

    if (!box) return;

    const name = lovePartnerName();
    const today = loveTodayEarned();

    box.innerHTML = `
        <div class="love-head">
            <button type="button" class="love-back" onclick="showPage('game')" aria-label="Oyun odası">‹</button>
            <div class="game-title"><small>AŞK PUANI</small><div>💗 ${loveBalance()}</div></div>
        </div>
        <div class="love-sub">Bugün +${today} · günde en fazla ${LOVE_CAP}</div>

        ${loveWaitingHtml()}

        <div class="love-tabs">
            <button type="button" class="${loveTab === "theirs" ? "on" : ""}" onclick="setLoveTab('theirs')">${loveHeart("partner")} ${loveEsc(loveFrom(name))} al</button>
            <button type="button" class="${loveTab === "mine" ? "on" : ""}" onclick="setLoveTab('mine')">${loveHeart("me")} Benim kuponlarım</button>
            <button type="button" class="${loveTab === "jar" ? "on" : ""}" onclick="setLoveTab('jar')">🫙 Kavanoz</button>
        </div>

        ${loveTab === "mine" ? loveMineHtml() : loveTab === "jar" ? loveJarHtml() : loveTheirsHtml()}

        ${loveRecentHtml()}

        <details class="love-earn">
            <summary>Nasıl kazanılır?</summary>
            ${LOVE_EARN.map(([e, t, d]) => `<div><span>${e} ${t}</span><b>${d}</b></div>`).join("")}
            <p>Günde en fazla ${LOVE_CAP} puan. Puan hiç azalmaz; ceza yok, sadece güzel şeyler birikir.</p>
        </details>
    `;

}

// Kalp: Ayarlar → Kalbim (kuponu kim yerine getirecek)
function loveHeart(who) {
    if (typeof coupleHearts === "undefined") return who === "me" ? "💙" : "🩷";
    return (who === "me" ? coupleHearts.me : coupleHearts.partner) || "💜";
}

// Kupon ikonu + köşesinde kimin yapacağını gösteren kalp
function loveIcon(emoji, who) {
    return `<i class="love-ic">${loveEsc(emoji || "🎟️")}<em>${loveHeart(who)}</em></i>`;
}

// Bekleyen (alınmış ama henüz yapılmamış) kuponlar: iki grup
//   Senin sözlerin → ben vereceğim (giverId = ben): "Yaptım ✓"
//   Sana borçlu    → o verecek (ben aldım): "Hatırlat"
function loveWaitingHtml() {

    const me = loveMe();
    const name = lovePartnerName();

    const waiting = loveState.uses
        .filter(u => u.status === "waiting")
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    if (!waiting.length) return "";

    const mine = waiting.filter(u => u.giverId === me);
    const owed = waiting.filter(u => u.giverId !== me);

    return `
        ${mine.length ? `
            <div class="love-section split"><b>🫡 Senin sözlerin</b><span>${loveEsc(name)} aldı, sen yapacaksın</span></div>
            ${mine.map(u => `
                <div class="love-ticket todo">
                    ${loveIcon(u.emoji, "me")}
                    <div>
                        <b>${loveEsc(u.title)}</b>
                        <small>${loveHeart("partner")} ${loveEsc(name)} ${u.price} 💗 verip aldı · ${loveWhen(u.createdAt)}</small>
                    </div>
                    <button type="button" onclick="doneLoveCoupon('${u.id}', this)">Yaptım ✓</button>
                </div>
            `).join("")}
        ` : ""}
        ${owed.length ? `
            <div class="love-section split"><b>🎁 Sana borçlu</b><span>Sen aldın, ${loveEsc(name)} yapacak</span></div>
            ${owed.map(u => {
                const reminded = loveReminded(u.id);
                return `
                <div class="love-ticket owed">
                    ${loveIcon(u.emoji, "partner")}
                    <div>
                        <b>${loveEsc(u.title)}</b>
                        <small>Sen ${u.price} 💗 verip aldın · ${loveWhen(u.createdAt)}</small>
                    </div>
                    <button type="button" class="remind"${reminded ? " disabled" : ""} onclick="remindLoveCoupon('${u.id}', this)">${reminded ? "Hatırlatıldı ✓" : "💌 Hatırlat"}</button>
                </div>
            `; }).join("")}
        ` : ""}
    `;

}

// Hatırlat: 30 dakikada bir
const LOVE_REMIND_MS = 30 * 60 * 1000;

function loveReminded(id) {
    try { return Date.now() - (Number(localStorage.getItem(`loveRemind_${id}`)) || 0) < LOVE_REMIND_MS; }
    catch { return false; }
}

async function remindLoveCoupon(id, button) {

    const u = loveState.uses.find(x => x.id === id);
    if (!u || loveReminded(id)) return;

    if (button) button.disabled = true;

    try {
        await window.firebase.sendNudge("coupon", { label: u.title });
        try { localStorage.setItem(`loveRemind_${id}`, String(Date.now())); } catch {}
        window.appHaptics?.light?.();
        showToast(`💌 ${lovePartnerName()} hatırlatıldı`);
        if (button) button.textContent = "Hatırlatıldı ✓";
    } catch (error) {
        console.error(error);
        showToast("Gönderilemedi, tekrar dene.");
        if (button) button.disabled = false;
    }

}

function loveCouponRow(c, buyable) {

    const balance = loveBalance();
    const can = balance >= c.price;
    const name = lovePartnerName();

    let sub;
    if (buyable) {
        sub = `${loveEsc(name)} verir${can ? "" : ` · ${c.price - balance} 💗 eksik`}`;
    } else {
        const n = loveState.uses.filter(u => u.couponId === c.id).length;
        sub = `Sen verirsin · ${n ? `${n} kez alındı` : "henüz alınmadı"}`;
    }

    return `
        <div class="love-coupon${buyable ? "" : " own"}" ${buyable ? "" : `onclick="openLoveCoupon('${c.id}')"`}>
            ${loveIcon(c.emoji, buyable ? "partner" : "me")}
            <div>
                <b>${loveEsc(c.title)}</b>
                <small>${sub}</small>
            </div>
            ${buyable
                ? `<button type="button" class="love-price${can ? "" : " no"}" onclick="buyLoveCoupon('${c.id}', this)">${can ? "Al · " : ""}${c.price} 💗</button>`
                : `<span class="love-price no">${c.price} 💗 ✎</span>`}
        </div>
    `;

}

function loveTheirsHtml() {

    const partner = lovePartner();
    const name = lovePartnerName();

    const list = loveState.coupons
        .filter(c => c.authorId === partner && c.active !== false)
        .sort((a, b) => a.price - b.price);

    const used = loveState.uses
        .filter(u => u.buyerId === loveMe() && u.status === "done")
        .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))
        .slice(0, 10);

    return `
        <div class="love-hint left">Bunları <b>${loveEsc(name)} verir</b>. Puanınla al, o da sözünü tutsun 😌</div>
        ${list.length ? list.map(c => loveCouponRow(c, true)).join("") : `
            <div class="love-empty">${loveEsc(name)} henüz kupon eklemedi.<br>Ona söyle, sana neler verebileceğini yazsın 😉</div>
        `}
        ${used.length ? `
            <div class="love-section">Kullandıkların</div>
            ${used.map(u => `
                <div class="love-coupon used">
                    ${loveIcon(u.emoji, "partner")}
                    <div><b>${loveEsc(u.title)}</b><small>✓ ${loveWhen(u.doneAt)} · yapıldı</small></div>
                    <span class="love-price no">${u.price} 💗</span>
                </div>
            `).join("")}
        ` : ""}
    `;

}

function loveMineHtml() {

    const me = loveMe();
    const name = lovePartnerName();
    const list = loveState.coupons.filter(c => c.authorId === me).sort((a, b) => a.price - b.price);
    const titles = new Set(list.map(c => c.title));
    const ideas = LOVE_COUPON_IDEAS.filter(([, t]) => !titles.has(t)).slice(0, 6);

    return `
        <div class="love-hint left">Bunları <b>sen verirsin</b>. ${loveEsc(name)} kendi puanıyla alır, sana haber gelir; sen de sözünü tutarsın 💜</div>
        ${list.map(c => loveCouponRow(c, false)).join("")}
        <button type="button" class="love-add" onclick="openLoveCoupon()">＋ Yeni kupon ekle</button>
        ${ideas.length ? `
            <div class="love-section">Hazır öneriler</div>
            <div class="love-ideas">
                ${ideas.map(([e, t, p]) => `<button type="button" onclick="openLoveCoupon(null, '${e}', '${loveEsc(t)}', ${p})">${e} ${loveEsc(t)}</button>`).join("")}
            </div>
        ` : ""}
    `;

}

function loveJarHtml() {

    const jar = loveState.jar;
    const me = loveMe();
    const partner = lovePartner();
    const name = lovePartnerName();

    if (!jar?.target) {
        return `
            <div class="love-jar-empty">
                <div class="love-jar small"><div class="fill" style="height:8%"></div></div>
                <b>Birlikte bir hedefe biriktirin</b>
                <small>Örneğin “Kapadokya hafta sonu · 1000 💗”. İkinizin attığı puanlar birleşir.</small>
                <button type="button" class="game-btn" onclick="openLoveJarGoal()">🫙 Hedef koy</button>
            </div>
        `;
    }

    const pct = Math.min(100, Math.round((jar.amount || 0) / jar.target * 100));
    const filled = !!jar.filledAt;
    const balance = loveBalance();
    const room = Math.max(0, jar.target - (jar.amount || 0));
    const by = jar.by || {};

    return `
        <div class="love-jar-title">${loveEsc(jar.emoji || "🫙")} ${loveEsc(jar.title)}</div>
        <div class="love-jar${filled ? " filled" : ""}">
            <div class="fill" style="height:${Math.max(4, pct)}%"><span>💗</span><span>💗</span><span>💗</span></div>
            <b>${filled ? "🎉" : `${jar.amount || 0} / ${jar.target}`}</b>
        </div>
        <div class="love-jar-by">
            <span>${typeof coupleHearts !== "undefined" ? coupleHearts.me || "🖤" : "🖤"} Sen ${by[me] || 0}</span>
            <span>${typeof coupleHearts !== "undefined" ? coupleHearts.partner || "💗" : "💗"} ${loveEsc(name)} ${by[partner] || 0}</span>
        </div>

        ${filled ? `
            <div class="love-jar-done">Kavanoz doldu! “${loveEsc(jar.title)}” zamanı 🎉</div>
            <button type="button" class="game-btn" onclick="openLoveJarGoal(true)">🫙 Yeni hedef koy</button>
        ` : `
            <div class="love-jar-amounts">
                ${[10, 50, 100].map(n => `<button type="button" ${balance < 1 ? "disabled" : ""} onclick="depositLoveJar(${n}, this)">+${n}</button>`).join("")}
                <button type="button" ${balance < 1 ? "disabled" : ""} onclick="depositLoveJar(${Math.min(balance, room)}, this)">Tümü</button>
            </div>
            <div class="love-hint">Puanın: ${balance} 💗 · kalan ${room}</div>
            <button type="button" class="game-btn ghost" onclick="openLoveJarGoal()">Hedefi değiştir</button>
        `}

        ${(jar.history || []).length ? `
            <div class="love-section">Doldurduğunuz kavanozlar</div>
            ${jar.history.map(h => `<div class="love-coupon used"><i>${loveEsc(h.emoji || "🫙")}</i><div><b>${loveEsc(h.title)}</b><small>${h.target} 💗 · ${loveWhen(h.filledAt)}</small></div></div>`).join("")}
        ` : ""}
    `;

}

function loveRecentHtml() {

    const recent = (loveMine().recent || []).slice(0, 8);

    if (!recent.length) return "";

    return `
        <div class="love-section">Son hareketler</div>
        <div class="love-recent">
            ${recent.map(r => `
                <div><span>${loveEsc(r.reason || "")}</span><b class="${r.amount > 0 ? "plus" : "minus"}">${r.amount > 0 ? "+" : ""}${r.amount} 💗</b></div>
            `).join("")}
        </div>
    `;

}

// ── Eylemler ────────────────────────────────────────────────

async function buyLoveCoupon(id, button) {

    const c = loveState.coupons.find(x => x.id === id);

    if (!c || loveBusy) return;

    if (loveBalance() < c.price) {
        showToast(`${c.price - loveBalance()} 💗 daha lazım`);
        return;
    }

    const ok = await appConfirm({
        icon: c.emoji || "🎟️",
        title: `“${c.title}” alınsın mı?`,
        text: `${c.price} 💗 harcanır; ${loveTo(lovePartnerName())} haber gider.`,
        ok: `${c.price} 💗 ile al`,
        cancel: "Vazgeç"
    });

    if (!ok) return;

    loveBusy = true;
    if (button) button.disabled = true;

    try {
        await window.firebase.buyCoupon(id);
        (window.appHaptics?.success || window.appHaptics?.light)?.();
        showToast(`🎟️ ${c.title} · ${loveTo(lovePartnerName())} haber verildi`);
    } catch (error) {
        console.error("Kupon alınamadı:", error);
        showToast(loveErrorText(error));
        if (button) button.disabled = false;
    } finally {
        loveBusy = false;
    }

}

async function doneLoveCoupon(id, button) {

    if (button) button.disabled = true;

    try {
        await window.firebase.markCouponDone(id);
        (window.appHaptics?.success || window.appHaptics?.light)?.();
        showToast("✓ Yapıldı 💜");
    } catch (error) {
        console.error(error);
        showToast("Kaydedilemedi, tekrar dene.");
        if (button) button.disabled = false;
    }

}

async function depositLoveJar(amount, button) {

    amount = Math.min(amount, loveBalance());

    if (amount <= 0 || loveBusy) {
        showToast("Puanın yetmiyor 💗");
        return;
    }

    loveBusy = true;
    if (button) button.disabled = true;

    try {
        const res = await window.firebase.jarDeposit(amount);
        (window.appHaptics?.success || window.appHaptics?.light)?.();
        showToast(res?.filled ? "🎉 Kavanoz doldu!" : `🫙 +${res?.amount || amount} 💗 kavanozda`);
    } catch (error) {
        console.error("Kavanoza atılamadı:", error);
        showToast(loveErrorText(error));
    } finally {
        loveBusy = false;
        if (button) button.disabled = false;
    }

}

// ── Panel: kupon / hedef ────────────────────────────────────

function openLoveSheet() {

    if (typeof closeSheets === "function") closeSheets("loveSheet");

    document.getElementById("loveSheet").classList.add("open");
    document.getElementById("loveOverlay").classList.add("open");

    if (typeof updateMissButton === "function") updateMissButton();

}

function closeLoveSheet() {

    document.getElementById("loveSheet")?.classList.remove("open");
    document.getElementById("loveOverlay")?.classList.remove("open");

    loveEditing = null;

    if (typeof updateMissButton === "function") updateMissButton();

}

function openLoveCoupon(id, emoji, title, price) {

    const c = id ? loveState.coupons.find(x => x.id === id) : null;

    loveEditing = {
        kind: "coupon",
        id: c?.id || null,
        emoji: c?.emoji || emoji || "🎟️",
        title: c?.title || title || "",
        price: c?.price || price || 50
    };

    renderLoveCouponForm();
    openLoveSheet();

    if (!c && !title) setTimeout(() => document.getElementById("loveTitle")?.focus(), 350);

}

function renderLoveCouponForm() {

    const e = loveEditing;
    const body = document.getElementById("loveSheetBody");

    body.innerHTML = `
        <div class="bny-title">${e.id ? "Kuponu düzenle" : "Yeni kupon"}</div>
        <div class="love-hint left">${loveEsc(lovePartnerName())} bunu kendi puanıyla alabilir</div>

        <div class="love-emoji-row">
            ${LOVE_EMOJIS.map(x => `<button type="button" class="${e.emoji === x ? "on" : ""}" onclick="setLoveField('emoji', '${x}')">${x}</button>`).join("")}
        </div>

        <input id="loveTitle" class="rem-input nb-gap" maxlength="40" placeholder="Ne vereceksin? (ör. Masaj, 20 dakika)"
            value="${loveEsc(e.title)}" oninput="loveEditing.title = this.value">

        <div class="love-label">Fiyat</div>
        <div class="rem-chips nb-gap">
            ${LOVE_PRICES.map(p => `<button type="button" class="${e.price === p ? "active" : ""}" onclick="setLoveField('price', ${p})">${p} 💗</button>`).join("")}
        </div>
        <input id="lovePrice" class="rem-input nb-gap" type="number" inputmode="numeric" min="5" max="10000"
            value="${e.price}" oninput="loveEditing.price = Number(this.value) || 0">

        <button type="button" class="rem-save" onclick="saveLoveCoupon(this)">${e.id ? "Kaydet" : "Kuponu ekle"}</button>
        ${e.id ? `<button type="button" class="rem-delete" onclick="removeLoveCoupon()">🗑️ Sil</button>` : ""}
    `;

}

function setLoveField(field, value) {

    const title = document.getElementById("loveTitle");
    if (title && loveEditing.kind !== "jar") loveEditing.title = title.value;

    const jarTitle = document.getElementById("loveJarTitle");
    if (jarTitle) loveEditing.title = jarTitle.value;

    loveEditing[field] = value;

    window.appHaptics?.light?.();

    if (loveEditing.kind === "jar") renderLoveJarForm();
    else renderLoveCouponForm();

}

async function saveLoveCoupon(button) {

    const e = loveEditing;
    const title = String(document.getElementById("loveTitle")?.value || "").trim();
    const price = Math.round(Number(document.getElementById("lovePrice")?.value) || e.price || 0);

    if (!title) {
        showToast("Ne vereceğini yaz 💜");
        document.getElementById("loveTitle")?.focus();
        return;
    }

    if (price < 5 || price > 10000) {
        showToast("Fiyat 5 ile 10.000 arasında olmalı");
        return;
    }

    button.disabled = true;

    try {
        await window.firebase.saveCoupon(e.id, { title, emoji: e.emoji, price });
        closeLoveSheet();
        showToast(e.id ? "Kaydedildi" : "🎟️ Kupon eklendi");
    } catch (error) {
        console.error("Kupon kaydedilemedi:", error);
        showToast("Kaydedilemedi, tekrar dene.");
        button.disabled = false;
    }

}

async function removeLoveCoupon() {

    const e = loveEditing;

    if (!e?.id) return;

    const ok = await appConfirm({ icon: e.emoji || "🎟️", title: "Kupon silinsin mi?", ok: "Sil", danger: true });

    if (!ok) return;

    try {
        await window.firebase.deleteCoupon(e.id);
        closeLoveSheet();
    } catch (error) {
        console.error(error);
        showToast("Silinemedi, tekrar dene.");
    }

}

function openLoveJarGoal(fresh = false) {

    const jar = loveState.jar;

    loveEditing = {
        kind: "jar",
        emoji: fresh ? "🎈" : jar?.emoji || "🎈",
        title: fresh ? "" : jar?.title || "",
        target: fresh ? 1000 : jar?.target || 1000
    };

    renderLoveJarForm();
    openLoveSheet();

    setTimeout(() => document.getElementById("loveJarTitle")?.focus(), 350);

}

function renderLoveJarForm() {

    const e = loveEditing;
    const body = document.getElementById("loveSheetBody");
    const jar = loveState.jar;

    body.innerHTML = `
        <div class="bny-title">🫙 Ortak hedef</div>
        <div class="love-hint left">İkinizin kavanoza attığı puanlar birleşir</div>

        <div class="love-emoji-row">
            ${LOVE_JAR_EMOJIS.map(x => `<button type="button" class="${e.emoji === x ? "on" : ""}" onclick="setLoveField('emoji', '${x}')">${x}</button>`).join("")}
        </div>

        <input id="loveJarTitle" class="rem-input nb-gap" maxlength="40" placeholder="Hedef (ör. Kapadokya hafta sonu)"
            value="${loveEsc(e.title)}" oninput="loveEditing.title = this.value">

        <div class="love-label">Kaç 💗?</div>
        <div class="rem-chips nb-gap">
            ${LOVE_JAR_TARGETS.map(t => `<button type="button" class="${e.target === t ? "active" : ""}" onclick="setLoveField('target', ${t})">${t}</button>`).join("")}
        </div>

        ${jar?.amount && !jar.filledAt ? `<div class="love-hint left">Kavanozdaki ${jar.amount} 💗 yeni hedefe aktarılır</div>` : ""}

        <button type="button" class="rem-save" onclick="saveLoveJarGoal(this)">Kaydet</button>
    `;

}

async function saveLoveJarGoal(button) {

    const e = loveEditing;
    const title = String(document.getElementById("loveJarTitle")?.value || "").trim();

    if (!title) {
        showToast("Bir hedef yaz 🫙");
        document.getElementById("loveJarTitle")?.focus();
        return;
    }

    button.disabled = true;

    try {
        await window.firebase.setJarGoal({ title, emoji: e.emoji, target: e.target });
        closeLoveSheet();
        loveTab = "jar";
        renderLovePage();
        showToast(`🫙 ${title}`);
    } catch (error) {
        console.error("Hedef kaydedilemedi:", error);
        showToast(loveErrorText(error));
        button.disabled = false;
    }

}
