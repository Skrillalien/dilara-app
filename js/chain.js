// ─────────────────────────────────────────────────────────────
// Zincirimiz: haftada 4 gün = halka kapanır
//
// • Herkes kendi işini seçer (ör. "her gün 20 sayfa okumak").
// • Yıl 52 halkadan oluşan bir sonsuzluk işareti; 1. halka 1–7 Ocak,
//   son halka 24/23 Aralık'tan yıl sonuna kadar (8–9 gün).
// • Her halkanın sol yarısı benim, sağ yarısı sevgilimin (kalp rengimizde).
//   İkimiz de kapatınca halka çerçevelenir, zincir bağı koyulaşır.
// • Isınma halkası: yeni yıldan önceki son 4 gün (28–31 Aralık).
// • Barış Özcan'ın "Zinciri Kırma" çizelgesinden uyarlandı (barisozcan.com).
//
// Veri: chains/{coupleId}_{uid}_{yıl} (js/firebase.js → listenChains,
// saveChain). Hatırlatma, halka bildirimi ve Aşk Puanı sunucuda
// (functions → onChainWritten, chainReminders).
// ─────────────────────────────────────────────────────────────

const ZC_WARM = 4;               // ısınma günleri (önceki yılın son günleri)
const ZC_NEED = 4;               // halka için gereken gün
const ZC_DAY = 864e5;

let zcChains = [];
let zcStarted = false;
let zcLoaded = false;
let zcSel = null;                // seçili halka (-1 = ısınma)
let zcFresh = null;              // az önce kapanan halka (animasyon)

// ── Yardımcılar ─────────────────────────────────────────────

function zcEsc(v) {
    return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function zcMe() {
    return window.firebase?.getCurrentAuthUser?.()?.uid || null;
}

function zcPartner() {
    return window.couplePartnerUid || null;
}

function zcMyName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.me : "";
    return raw && raw !== "Sen" ? raw : "Sen";
}

function zcPartnerName() {
    const raw = typeof coupleNames !== "undefined" ? coupleNames.partner : "";
    return raw && raw !== "Ben" ? raw : "Sevgilin";
}

function zcDat(name) {
    return typeof gameNameWith === "function" ? gameNameWith(name, "dat") : `${name}'e`;
}

function zcGen(name) {
    return typeof gameNameWith === "function" ? gameNameWith(name, "gen") : `${name}'in`;
}

function zcAcc(name) {
    return typeof gameNameWith === "function" ? gameNameWith(name, "acc") : `${name}'i`;
}

function zcLight() {
    const id = document.documentElement.dataset.theme;
    return typeof THEMES !== "undefined" && !!THEMES.find(t => t.id === id)?.light;
}

// Kalp rengi (js/heartbeat.js'teki palet); açık temada koyu ton
function zcColor(who) {
    const heart = typeof coupleHearts !== "undefined"
        ? (who === "me" ? coupleHearts.me : coupleHearts.partner)
        : (who === "me" ? "💙" : "🩷");
    const pal = typeof HB_COLORS !== "undefined" ? (HB_COLORS[heart] || HB_COLORS["💜"]) : null;
    if (!pal) return who === "me" ? "#6aa2ff" : "#ff8fb8";
    return zcLight() ? pal[1] : pal[2];
}

function zcDaysInYear(y) {
    return (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / ZC_DAY;
}

// Yılın gün numarası (0 = 1 Ocak), telefonun yerel tarihine göre
function zcDayIndex(year, date = new Date()) {
    return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(year, 0, 1)) / ZC_DAY);
}

function zcDate(year, idx) {
    return new Date(year, 0, 1 + idx);
}

function zcFmt(year, idx, opts) {
    return zcDate(year, idx).toLocaleDateString("tr-TR", opts);
}

function zcDoc(uid, year) {
    return zcChains.find(c => c.authorId === uid && c.year === year) || null;
}

// Hangi yılın zinciri? 28–31 Aralık'ta bu yıl hiç kullanılmadıysa
// bir sonraki yıl (ısınma halkasıyla) başlar.
function zcYear() {
    const now = new Date();
    const y = now.getFullYear();
    if (now.getMonth() === 11 && now.getDate() >= 32 - ZC_WARM) {
        const used = zcChains.some(c => c.year === y && (c.habit || c.marks.length));
        if (!used) return y + 1;
    }
    return y;
}

function zcToday(year = zcYear()) {
    return zcDayIndex(year);
}

// Seçilen iş: bu yılınki, yoksa en son yılınki (yeni yıla taşınır)
function zcHabit(uid, year = zcYear()) {
    const cur = zcDoc(uid, year)?.habit;
    if (cur) return cur;
    const prev = zcChains
        .filter(c => c.authorId === uid && c.year < year && c.habit)
        .sort((a, b) => b.year - a.year)[0];
    return prev?.habit || "";
}

function zcMarks(uid, year = zcYear()) {
    return new Set(zcDoc(uid, year)?.marks || []);
}

// Halkanın günleri [ilk, son]
function zcRange(k, year = zcYear()) {
    if (k < 0) return [-ZC_WARM, -1];
    if (k >= 51) return [357, zcDaysInYear(year) - 1];
    return [k * 7, k * 7 + 6];
}

function zcRingOf(idx) {
    if (idx < 0) return -1;
    return Math.min(51, Math.floor(idx / 7));
}

function zcCount(uid, k, year = zcYear(), marks = null) {
    const m = marks || zcMarks(uid, year);
    const [a, b] = zcRange(k, year);
    let n = 0;
    for (let d = a; d <= b; d++) if (m.has(d)) n++;
    return n;
}

// Isınma halkası görünsün mü? (yıl başlamadıysa ya da işaret varsa)
function zcShowWarm(year = zcYear()) {
    if (zcToday(year) < 0) return true;
    return zcChains.some(c => c.year === year && c.marks.some(m => m < 0));
}

function zcCurRing(year = zcYear()) {
    const t = zcToday(year);
    return Math.max(zcShowWarm(year) ? -1 : 0, Math.min(51, zcRingOf(t)));
}

function zcBoth(k, year, mm, pm) {
    return zcCount(null, k, year, mm) >= ZC_NEED && zcCount(null, k, year, pm) >= ZC_NEED;
}

// ── Başlat ──────────────────────────────────────────────────

function startChain() {

    if (zcStarted) return;

    if (!window.firebaseReady || !window.firebase?.getCurrentAuthUser?.()) {
        window.addEventListener("firebaseReady", startChain, { once: true });
        return;
    }

    if (!window.firebase.listenChains) return;

    zcStarted = true;

    window.firebase.listenChains(list => {
        zcChains = list || [];
        zcLoaded = true;
        renderChain();
    });

    // Partner / kalp / isim bilgisi sonradan gelir; gün de değişebilir
    setTimeout(renderChain, 1500);

    // Gece yarısı gün (ve yılbaşında yıl) değişince
    let lastDay = new Date().toDateString();
    setInterval(() => {
        const day = new Date().toDateString();
        if (day === lastDay) return;
        lastDay = day;
        zcSel = null;
        renderChain();
    }, 60000);

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            zcSel = null;
            renderChain();
        }
    });

}

function renderChain() {
    renderChainCard();
    renderChainBiz();
    if (document.getElementById("page-our-chain")?.classList.contains("active")) renderChainPage();
}

// ── Çizim ───────────────────────────────────────────────────

// Sonsuzluk: 45° kesişen iki doğru + iki yay, halkalar eşit aralıklı
const ZC_R = 230;
const ZC_Q = ZC_R / Math.SQRT2;
const ZC_L = ZC_R * (2 + 1.5 * Math.PI);

function zcPos(k) {
    if (k < 0) return [0, -122];
    const left = k <= 26;
    const s = left ? k * ZC_L / 27 : (k - 26) * ZC_L / 26;
    let x, y;
    if (s <= ZC_R) { x = -s / Math.SQRT2; y = x; }
    else if (s >= ZC_L - ZC_R) { const t = (ZC_L - s) / Math.SQRT2; x = -t; y = t; }
    else { const a = -Math.PI / 4 - (s - ZC_R) / ZC_R; x = -2 * ZC_Q + ZC_R * Math.cos(a); y = ZC_R * Math.sin(a); }
    return [left ? x : -x, y];
}

function zcPt(r, t) {
    return `${(r * Math.sin(t)).toFixed(2)} ${(-r * Math.cos(t)).toFixed(2)}`;
}

function zcArc(r, t0, t1) {
    return `M${zcPt(r, t0)}A${r} ${r} 0 0 1 ${zcPt(r, t1)}`;
}

// Yarım halka: 4 parça (from: 0 = sağ yarı tepeden, π = sol yarı alttan)
function zcSegs(r, n, color, w, from) {
    let h = "";
    const st = Math.PI / 4, g = 0.09;
    for (let i = 0; i < 4; i++) {
        const on = i < n;
        h += `<path d="${zcArc(r, from + i * st + g, from + (i + 1) * st - g)}" fill="none" stroke="${on ? color : "var(--zc-line)"}" stroke-width="${on ? w : w * 0.6}" stroke-linecap="round"/>`;
    }
    return h;
}

// Büyük halka: sol yarı ben, sağ yarı o
function zcBigRing(r, na, nb, w) {
    const both = na >= ZC_NEED && nb >= ZC_NEED;
    return (both ? `<circle r="${r - w * 1.1}" fill="var(--zc-both)"/>` : "")
        + zcSegs(r, Math.min(4, nb), "var(--zb)", w, 0)
        + zcSegs(r, Math.min(4, na), "var(--za)", w, Math.PI);
}

// Sonsuzluktaki küçük halka: sadece sonuç
function zcMini(r, a, b, w) {
    let h = "";
    if (a) h += `<path d="M0 ${-r}A${r} ${r} 0 0 0 0 ${r}Z" fill="var(--za)"/>`;
    if (b) h += `<path d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}Z" fill="var(--zb)"/>`;
    return h + (a && b
        ? `<circle r="${r}" fill="none" stroke="var(--text)" stroke-width="${w}"/>`
        : `<circle r="${r}" fill="none" stroke="var(--zc-line)" stroke-width="${w * 0.6}"/>`);
}

function zcYearSvg(year) {

    const me = zcMe(), partner = zcPartner();
    const mm = zcMarks(me, year), pm = zcMarks(partner, year);
    const r = 22;
    const cur = zcCurRing(year);
    const warm = zcShowWarm(year);
    const first = warm ? -1 : 0;
    let h = "";

    for (let k = first; k < 51; k++) {
        const [x1, y1] = zcPos(k), [x2, y2] = zcPos(k + 1);
        const l = Math.hypot(x2 - x1, y2 - y1), u = (x2 - x1) / l, v = (y2 - y1) / l;
        const dark = zcBoth(k, year, mm, pm) && zcBoth(k + 1, year, mm, pm);
        h += `<path stroke="${dark ? "var(--text)" : "var(--zc-link)"}" stroke-width="4"${k < 0 ? ' stroke-dasharray="3 9" stroke-linecap="round"' : ""} d="M${(x1 + u * (r + 3)).toFixed(1)} ${(y1 + v * (r + 3)).toFixed(1)}L${(x2 - u * (r + 3)).toFixed(1)} ${(y2 - v * (r + 3)).toFixed(1)}"/>`;
    }

    for (let k = first; k < 52; k++) {
        const [x, y] = zcPos(k);
        const a = zcCount(null, k, year, mm) >= ZC_NEED;
        const b = zcCount(null, k, year, pm) >= ZC_NEED;
        const sel = k === zcSel;
        h += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><g${k === zcFresh ? ' class="zc-pop"' : ""}>`
            + (sel ? `<circle r="${r + 11}" fill="var(--bg)" stroke="var(--accent)" stroke-width="6"/>` : "")
            + zcMini(k < 0 ? 17 : r, a, b, 6)
            + (k === cur && !sel ? `<circle r="5" fill="var(--text)"/>` : "")
            + `</g></g>`;
    }

    return `<svg viewBox="-600 -282 1200 564" role="img" aria-label="Yılın halkaları">${h}</svg>`;

}

function zcSmallRing(k, year) {
    if (k < -1 || k > 51 || (k < 0 && !zcShowWarm(year))) return "";
    const me = zcMe(), partner = zcPartner();
    const a = zcCount(me, k, year) >= ZC_NEED, b = zcCount(partner, k, year) >= ZC_NEED;
    const label = k < 0 ? "🔥" : zcDate(year, zcRange(k, year)[0]).getDate();
    return `<svg viewBox="-30 -30 60 60">${zcMini(24, a, b, 4)}<text text-anchor="middle" dominant-baseline="central" font-size="${k < 0 ? 18 : 19}" font-weight="700" fill="var(--text)" style="paint-order:stroke;stroke:var(--bg);stroke-width:4px">${label}</text></svg>`;
}

// ── Ana sayfa kartı ─────────────────────────────────────────

function renderChainCard() {

    const card = document.getElementById("chainCard");
    if (!card || !zcMe()) return;

    if (!zcLoaded) {
        card.style.display = "none";
        return;
    }

    card.style.display = "";
    card.style.setProperty("--za", zcColor("me"));
    card.style.setProperty("--zb", zcColor("partner"));

    const year = zcYear();
    const me = zcMe(), partner = zcPartner();
    const habit = zcHabit(me, year);
    const k = zcCurRing(year);
    const na = zcCount(me, k, year), nb = partner ? zcCount(partner, k, year) : 0;
    const t = zcToday(year);
    const done = zcMarks(me, year).has(t);
    const ring = `<svg class="zc-card-ring" viewBox="-60 -60 120 120" aria-hidden="true">${zcBigRing(50, na, nb, 9)}</svg>`;

    if (!habit) {
        card.innerHTML = `${ring}
            <span class="zc-card-text"><b>Zincirimiz</b><small>${t < 0 ? "Yeni yıla bir alışkanlıkla başlayın" : "Bir alışkanlık seç"} · haftada 4 gün</small></span>
            <span class="zc-card-btn" onclick="event.stopPropagation(); openChainSetup()">Başla</span>`;
        return;
    }

    const pName = zcPartnerName();
    const pText = partner
        ? (zcHabit(partner, year) ? `${zcEsc(pName)} ${Math.min(nb, 99)}/4` : `${zcEsc(pName)} henüz seçmedi`)
        : "";

    card.innerHTML = `${ring}
        <span class="zc-card-text"><b>${k < 0 ? "Isınma halkası" : "Zincirimiz"}</b><small>Sen ${na}/4${pText ? ` · ${pText}` : ""}</small></span>
        ${done
            ? `<span class="zc-card-btn done">Bugün ✓</span>`
            : `<span class="zc-card-btn" onclick="event.stopPropagation(); chainMarkToday()">✓ Bugün</span>`}`;

}

function chainCardTap() {
    window.appHaptics?.light?.();
    if (!zcHabit(zcMe())) openChainSetup();
    else openChain();
}

function openChain() {
    zcSel = null;
    showPage("our-chain");
    renderChainPage();
}

// ── Biz kartı ───────────────────────────────────────────────

function renderChainBiz() {

    if (typeof setBizInfo !== "function" || !zcLoaded) return;

    const year = zcYear();
    const me = zcMe(), partner = zcPartner();

    if (!zcHabit(me, year)) {
        setBizInfo("our-chain", "Haftada 4 gün, bir yıl", null, true);
        return;
    }

    const mm = zcMarks(me, year), pm = zcMarks(partner, year);
    let together = 0;
    for (let k = 0; k < 52; k++) if (zcBoth(k, year, mm, pm)) together++;
    const k = zcCurRing(year);

    setBizInfo("our-chain", together
        ? `${together} halka birlikte`
        : `Bu hafta ${zcCount(me, k, year)}/4`, null, false);

}

// ── Sayfa ───────────────────────────────────────────────────

function zcWeekTitle(k, year) {
    const [a, b] = zcRange(k, year);
    const da = zcDate(year, a), db = zcDate(year, b);
    const ma = zcFmt(year, a, { month: "long" }), mb = zcFmt(year, b, { month: "long" });
    return ma === mb ? `${da.getDate()} – ${db.getDate()} ${ma}` : `${da.getDate()} ${ma} – ${db.getDate()} ${mb}`;
}

function zcStatus(k, year) {

    const me = zcMe(), partner = zcPartner();
    const pName = zcPartnerName();
    const t = zcToday(year);
    const [a, b] = zcRange(k, year);
    const na = zcCount(me, k, year), nb = partner ? zcCount(partner, k, year) : 0;
    const pHas = !!(partner && zcHabit(partner, year));
    const mineOk = na >= ZC_NEED, theirsOk = nb >= ZC_NEED;

    if (t < a) return k === 0 && t < 0 ? `İlk halka 1 Ocak'ta açılıyor, ${-t} gün kaldı` : "Bu hafta henüz gelmedi";

    if (t > b) {
        if (mineOk && theirsOk) return "Bu halka ikiniz için de kapandı 🔗";
        if (mineOk) return pHas ? `Senin halkan kapandı, ${zcDat(pName)} yetişmedi` : "Bu halka kapandı";
        if (theirsOk) return `${pName} kapattı, sana yetişmedi · zincir sıradakinden devam eder`;
        return na ? "Yarım kaldı · zincir sıradaki halkadan devam eder" : "Bu hafta boş geçti";
    }

    // Bu hafta: işaretlenmemiş günler (geçmiş günler de sonradan işaretlenebilir) yetişir mi?
    const mm = zcMarks(me, year);
    let left = 0;
    for (let d = a; d <= b; d++) if (!mm.has(d)) left++;
    const needMe = Math.max(0, ZC_NEED - na), needP = Math.max(0, ZC_NEED - nb);

    if (!needMe && (!pHas || !needP)) {
        return k < 0 ? "Isınma tamam! 1 Ocak'ta asıl zincir başlıyor 🔥" : "Halka tamam! Fazladan her gün bonus 🔥";
    }

    if (needMe && pHas && needP && needMe <= left) return `Sana ${needMe} gün, ${zcDat(pName)} ${needP} gün kaldı`;

    const mePart = !needMe ? "Sen tamamsın" : needMe > left ? "Bu hafta sana yetişmiyor" : `Sana ${needMe} gün kaldı`;
    const pPart = !pHas ? "" : !needP ? `${pName} tamam` : `${zcDat(pName)} ${needP} gün kaldı`;

    return pPart ? `${mePart}, ${pPart}` : mePart;

}

function renderChainPage() {

    const root = document.getElementById("chainPageBody");
    if (!root) return;

    const page = document.getElementById("page-our-chain");
    page.style.setProperty("--za", zcColor("me"));
    page.style.setProperty("--zb", zcColor("partner"));
    page.style.setProperty("--za-ink", zcLight() ? "#fff" : "#111");

    if (!zcLoaded) {
        root.innerHTML = `<p class="zc-empty">Yükleniyor…</p>`;
        return;
    }

    const year = zcYear();
    const me = zcMe(), partner = zcPartner();
    const myName = zcMyName(), pName = zcPartnerName();
    const myHabit = zcHabit(me, year);
    const pHabit = partner ? zcHabit(partner, year) : "";
    const warm = zcShowWarm(year);
    const cur = zcCurRing(year);

    if (zcSel === null || zcSel < (warm ? -1 : 0) || zcSel > 51) zcSel = cur;

    const k = zcSel;
    const t = zcToday(year);
    const mm = zcMarks(me, year), pm = zcMarks(partner, year);
    const na = zcCount(null, k, year, mm), nb = zcCount(null, k, year, pm);

    // Özet: birlikte kapanan halkalar + kırılmayan zincir
    let together = 0, mine = 0, theirs = 0, run = 0;
    for (let i = 0; i < 52; i++) {
        if (zcCount(null, i, year, mm) >= ZC_NEED) mine++;
        if (zcCount(null, i, year, pm) >= ZC_NEED) theirs++;
        if (zcBoth(i, year, mm, pm)) together++;
    }
    for (let i = zcBoth(cur, year, mm, pm) ? cur : cur - 1; i >= (warm ? -1 : 0) && zcBoth(i, year, mm, pm); i--) run++;

    const [a, b] = zcRange(k, year);
    const days = [];
    for (let d = a; d <= b; d++) days.push(d);

    const dayBtns = days.map(d => {
        const y = mm.has(d), p = pm.has(d);
        const future = d > t;
        const cls = [y ? "y" : "", d === t ? "t" : "", future ? "f" : ""].filter(Boolean).join(" ");
        return `<button type="button" class="${cls}" ${future ? "disabled" : `onclick="chainTapDay(${d})"`}
            aria-pressed="${y}" aria-label="${zcEsc(zcFmt(year, d, { day: "numeric", month: "long", weekday: "long" }))}">
            ${zcEsc(zcFmt(year, d, { weekday: "short" }))}<b>${zcDate(year, d).getDate()}</b>
            <span class="zc-dot">${p ? "<i></i>" : ""}</span></button>`;
    }).join("");

    const both = na >= ZC_NEED && nb >= ZC_NEED;
    const isCur = t >= a && t <= b;

    // Dürt / haber ver
    let nudge = "";
    if (partner && isCur) {
        if (!pHabit) nudge = `<button type="button" class="zc-pill" onclick="chainNudge('invite')">💌 ${zcEsc(zcDat(pName))} haber ver</button>`;
        else if (!pm.has(t) && nb < ZC_NEED) nudge = `<button type="button" class="zc-pill" onclick="chainNudge('chain')">💪 ${zcEsc(zcAcc(pName))} dürt</button>`;
    }

    root.innerHTML = `
        <div class="zc-who">
            <span><i style="background:var(--za)"></i>${zcEsc(myName)}</span>
            ${partner ? `<span><i style="background:var(--zb)"></i>${zcEsc(pName)}</span>` : ""}
            <span class="zc-yr">${year}</span>
        </div>

        <div class="zc-year" onclick="chainPickRing(event)">
            ${zcYearSvg(year)}
            <div class="zc-lob" style="left:25%"><b style="color:var(--za)">${zcEsc(myName)}</b>${myHabit ? zcEsc(myHabit) : "<em>İşini seç</em>"}</div>
            <div class="zc-lob" style="left:75%"><b style="color:var(--zb)">${zcEsc(partner ? pName : "Sevgilin")}</b>${pHabit ? zcEsc(pHabit) : `<em>${partner ? "Henüz seçmedi" : "Davet bekliyor"}</em>`}</div>
        </div>

        <div class="zc-sum">
            <span><b>${together}</b> halka birlikte kapandı</span>
            <span>Kırılmayan zincir: <b>${run}</b></span>
        </div>
        ${mine || theirs ? `<div class="zc-sum zc-sum2"><span>${zcEsc(myName)} <b>${mine}</b> · ${zcEsc(pName)} <b>${theirs}</b> halka</span></div>` : ""}

        <div class="zc-wk">
            <h2>${k < 0 ? "Isınma halkası" : zcWeekTitle(k, year)}</h2>
            <p>${k < 0 ? `${zcWeekTitle(k, year)} · ` : ""}${zcEsc(zcStatus(k, year))}</p>
        </div>

        <div class="zc-chain" id="zcChain">
            <button type="button" class="zc-side" ${k - 1 < (warm ? -1 : 0) ? "disabled" : ""} onclick="chainGo(${k - 1})" aria-label="Önceki hafta">${zcSmallRing(k - 1, year)}</button>
            <button type="button" class="zc-big${both ? " full" : ""}${zcFresh === k ? " zc-pop" : ""}" onclick="chainBigTap()" aria-label="${na} gün işaretli">
                <svg viewBox="-112 -112 224 224">${zcBigRing(92, na, nb, 12)}</svg>
                <span class="zc-big-n"><b><em style="color:var(--za)">${na}</em>${partner ? `<i>·</i><em style="color:var(--zb)">${nb}</em>` : ""}</b>
                <small>${both ? "halka tamam" : isCur && !mm.has(t) && myHabit ? "bugün için dokun" : "/4 gün"}</small></span>
            </button>
            <button type="button" class="zc-side" ${k + 1 > 51 ? "disabled" : ""} onclick="chainGo(${k + 1})" aria-label="Sonraki hafta">${zcSmallRing(k + 1, year)}</button>
        </div>

        <div class="zc-days" style="grid-template-columns:repeat(${days.length},minmax(0,1fr))">${dayBtns}</div>
        <p class="zc-leg">Dolu kutu: senin günün${partner ? ` · nokta: ${zcEsc(zcGen(pName))} günü` : ""}</p>

        <div class="zc-act">
            ${k !== cur ? `<button type="button" class="zc-pill" onclick="chainGo(${cur})">Bu haftaya dön</button>` : ""}
            ${nudge}
            <button type="button" class="zc-pill" onclick="openChainSetup()">${myHabit ? "✏️ İşimi değiştir" : "🔗 İşimi seç"}</button>
        </div>

        <p class="zc-credit">Barış Özcan’ın “Zinciri Kırma” çizelgesinden uyarlandı</p>
    `;

    zcFresh = null;
    zcBindSwipe();

}

function chainGo(k) {
    if (k < (zcShowWarm() ? -1 : 0) || k > 51) return;
    zcSel = k;
    window.appHaptics?.light?.();
    renderChainPage();
}

// Sonsuzlukta dokunulan halka
function chainPickRing(e) {
    const svg = e.currentTarget.querySelector("svg");
    if (!svg?.getScreenCTM) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const warm = zcShowWarm();
    let best = null, dist = 1e9;
    for (let k = warm ? -1 : 0; k < 52; k++) {
        const [x, y] = zcPos(k);
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < dist) { dist = d; best = k; }
    }
    if (best !== null && dist < 70) chainGo(best);
}

function zcBindSwipe() {
    const el = document.getElementById("zcChain");
    if (!el || el.dataset.swipe) return;
    el.dataset.swipe = "1";
    let x0 = null;
    el.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; }, { passive: true });
    el.addEventListener("touchend", e => {
        if (x0 === null) return;
        const d = e.changedTouches[0].clientX - x0;
        x0 = null;
        if (Math.abs(d) > 50) chainGo(zcSel + (d < 0 ? 1 : -1));
    });
}

// ── İşaretleme ──────────────────────────────────────────────

function chainBigTap() {
    const year = zcYear();
    const t = zcToday(year);
    const [a, b] = zcRange(zcSel, year);
    if (t >= a && t <= b) chainTapDay(t);
    else showToast(t < a ? "Bu halkanın haftası henüz gelmedi" : "Unuttuğun bir gün varsa aşağıdan o günü seç");
}

function chainMarkToday() {
    chainTapDay(zcToday());
}

async function chainTapDay(d) {

    const year = zcYear();
    const me = zcMe();
    const habit = zcHabit(me, year);
    const t = zcToday(year);

    if (!habit) {
        openChainSetup();
        return;
    }

    if (d > t || d < -ZC_WARM || d >= zcDaysInYear(year)) return;

    const long = zcFmt(year, d, { day: "numeric", month: "long", weekday: "long" });
    const marks = zcMarks(me, year);

    if (marks.has(d)) {
        const ok = await appConfirm({
            icon: "🔗",
            title: d === t ? "Bugün zaten işaretli" : "Bu gün işaretli",
            text: `${long} işaretini kaldırmak ister misin?`,
            ok: "İşareti kaldır",
            cancel: "Kalsın",
            danger: true
        });
        if (!ok) return;
        try {
            await window.firebase.saveChain(year, { remove: d });
        } catch (err) {
            console.warn("Zincir kaydedilemedi:", err);
            showToast("Kaydedilemedi, internetini kontrol et");
        }
        return;
    }

    const ok = await appConfirm({
        icon: "🔗",
        title: d === t ? "Bugün gerçekten yaptın mı?" : `${long}: gerçekten yaptın mı?`,
        text: habit,
        ok: "Evet, yaptım",
        cancel: d === t ? "Henüz değil" : "Hayır"
    });

    if (!ok) return;

    const k = zcRingOf(d);
    const before = zcCount(me, k, year);

    try {
        // Yeni yılda iş önceki yıldan taşınır: belgeye de yazılsın
        await window.firebase.saveChain(year, { add: d, ...(zcDoc(me, year)?.habit ? {} : { habit }) });
    } catch (err) {
        console.warn("Zincir kaydedilemedi:", err);
        showToast("Kaydedilemedi, internetini kontrol et");
        return;
    }

    if (before + 1 === ZC_NEED) {
        zcFresh = k;
        window.appHaptics?.impact?.("heavy");
        const theirs = zcCount(zcPartner(), k, year) >= ZC_NEED;
        showToast(k < 0 ? "Isınma halkası kapandı 🔥" : theirs ? "Halkanız tamam! Zincir uzadı 🔗" : "Halkan kapandı 🔗");
    } else {
        window.appHaptics?.impact?.("light");
    }

    zcSel = k;
    renderChain();

}

async function chainNudge(kind) {

    const key = `zcNudge-${kind}-${new Date().toDateString()}`;
    const name = zcPartnerName();

    if (localStorage.getItem(key)) {
        showToast(`Bugün ${zcDat(name)} zaten haber verdin 💌`);
        return;
    }

    try {
        await window.firebase.sendNudge(kind === "invite" ? "chainInvite" : "chain");
        localStorage.setItem(key, "1");
        window.appHaptics?.light?.();
        showToast(kind === "invite" ? `${zcDat(name)} haber verdin 💌` : `${zcAcc(name)} dürttün 💪`);
    } catch (err) {
        console.warn("Dürtme gönderilemedi:", err);
        showToast("Gönderilemedi, internetini kontrol et");
    }

}

// ── İş seçme paneli ─────────────────────────────────────────

function openChainSetup() {

    const year = zcYear();
    const habit = zcHabit(zcMe(), year);
    const body = document.getElementById("chainSheetBody");
    if (!body) return;

    const partner = zcPartner();
    const pName = zcPartnerName();

    body.innerHTML = `
        <div class="bny-title">🔗 ${habit ? "İşini değiştir" : "Zincirini seç"}</div>
        <p class="zc-sheet-text">Sonucunu hazır verseler bile yapmak istediğin bir şey seç. Haftada 4 gün yaparsan o haftanın halkası kapanır; yarım kalan hafta yarım kalır, zincir sıradaki halkadan devam eder.</p>
        <input id="chainHabitInput" class="rem-input nb-gap" maxlength="60" autocomplete="off"
            placeholder="Ör. her gün 20 sayfa okumak" value="${zcEsc(habit)}">
        <p class="zc-sheet-text small">Halkanın sol yarısı senin${partner ? `, sağ yarısı ${zcEsc(zcGen(pName))}` : ""}. İkiniz de kapatınca halka çerçevelenir ve zinciriniz uzar. ${year} yılı boyunca, her yıl 1 Ocak’ta yeniden.</p>
        <button type="button" class="rem-save" onclick="saveChainSetup(this)">Kaydet</button>
    `;

    if (typeof closeSheets === "function") closeSheets("chainSheet");

    document.getElementById("chainSheet").classList.add("open");
    document.getElementById("chainOverlay").classList.add("open");

    if (typeof initSheetDrag === "function") initSheetDrag("chainSheet");
    if (typeof updateMissButton === "function") updateMissButton();

    setTimeout(() => { if (!habit) document.getElementById("chainHabitInput")?.focus(); }, 250);

}

function closeChainSheet() {
    document.getElementById("chainSheet")?.classList.remove("open");
    document.getElementById("chainOverlay")?.classList.remove("open");
    document.activeElement?.blur?.();
    if (typeof updateMissButton === "function") updateMissButton();
}

async function saveChainSetup(button) {

    const habit = String(document.getElementById("chainHabitInput")?.value || "").trim().replace(/\s+/g, " ").slice(0, 60);

    if (!habit) {
        showToast("Ne yapmak istediğini yaz");
        document.getElementById("chainHabitInput")?.focus();
        return;
    }

    button.disabled = true;

    try {
        await window.firebase.saveChain(zcYear(), { habit });
        closeChainSheet();
        showToast("Zincirin hazır 🔗");
        if (!document.getElementById("page-our-chain")?.classList.contains("active")) openChain();
        else renderChain();
    } catch (err) {
        console.warn("Zincir kaydedilemedi:", err);
        showToast("Kaydedilemedi, internetini kontrol et");
    } finally {
        button.disabled = false;
    }

}

startChain();
