// Firebase SDK uygulamanın içinde (js/vendor): açılışta internetten
// indirilmez. Yeniden üretmek için js/vendor/README.md.
import {
    initializeApp,
    getFirestore,
    collection,
    addDoc,
    getDocs,
    deleteDoc,
    doc,
    updateDoc,
    orderBy,
    query,
    where,
    onSnapshot,
    serverTimestamp,
    Timestamp,
    arrayUnion,
    arrayRemove,
    getDoc,
    setDoc,
    runTransaction,
    deleteField,
    writeBatch,
    getCountFromServer,
    increment,
    getStorage,
    ref as storageRef,
    uploadBytes,
    getDownloadURL,
    getFunctions,
    httpsCallable,
    getMessaging,
    getToken,
    isSupported as isMessagingSupported,
    getAuth,
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signOut,
    onAuthStateChanged,
    sendPasswordResetEmail,
    sendEmailVerification,
    reload,
    EmailAuthProvider,
    reauthenticateWithCredential,
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager
} from './vendor/firebase-10.12.0.js?v=2';

const firebaseConfig = {
    apiKey: "AIzaSyDWzpBdbdb_db25-tSD27A0IEGW1MeUlJM",
    authDomain: "dilara-app-6c7ab.firebaseapp.com",
    projectId: "dilara-app-6c7ab",
    storageBucket: "dilara-app-6c7ab.firebasestorage.app",
    messagingSenderId: "1047372766813",
    appId: "1:1047372766813:web:0e6cb16013ea74927937b4",
    // Kalp atışı canlı modu (js/heartbeat.js) — Realtime Database, Belçika
    databaseURL: "https://dilara-app-6c7ab-default-rtdb.europe-west1.firebasedatabase.app"
};

const app = initializeApp(firebaseConfig);

// Yerel önbellek: açılışta ekrandaki veriler önce telefondan anında gelir,
// sunucudan yenisi gelince güncellenir. Desteklenmezse (ör. gizli sekme)
// eskisi gibi önbelleksiz çalışır.
let db;

try {
    db = initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
} catch (error) {
    console.warn("Firestore önbelleği açılamadı:", error);
    db = getFirestore(app);
}

const auth = getAuth(app);

const storage = getStorage(app);

// Cloud Function'lar functions/index.js'teki bölgede
const functions = getFunctions(app, "europe-west1");

// ── Fotoğraf yükleme ────────────────────────────────────────
// prepared: js/images.js → prepareImage() çıktısı
// Dosyalar: couples/{coupleId}/{kind}/{docId}.jpg ve {docId}_thumb.jpg
async function uploadCoupleImage(coupleId, kind, docId, prepared) {

    const imagePath = `couples/${coupleId}/${kind}/${docId}.jpg`;
    const thumbPath = `couples/${coupleId}/${kind}/${docId}_thumb.jpg`;

    const metadata = {
        contentType: "image/jpeg",
        cacheControl: "public, max-age=31536000"
    };

    const [full, thumb] = await Promise.all([
        uploadBytes(storageRef(storage, imagePath), prepared.blob, metadata),
        uploadBytes(storageRef(storage, thumbPath), prepared.thumbBlob, metadata)
    ]);

    const [imageUrl, thumbUrl] = await Promise.all([
        getDownloadURL(full.ref),
        getDownloadURL(thumb.ref)
    ]);

    return {
        imageUrl,
        thumbUrl,
        imagePath,
        thumbPath,
        width: prepared.width || null,
        height: prepared.height || null
    };

}

// Eski (metin olarak gömülü) fotoğrafları bul
async function listLegacyImages() {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const result = [];

    for (const name of ["photos", "memories", "sliderImages"]) {

        const snap = await getDocs(query(
            collection(db, name),
            where("coupleId", "==", coupleId)
        ));

        snap.docs.forEach(d => {

            const data = d.data();

            if (typeof data.image === "string" && data.image.startsWith("data:")) {
                result.push({ collection: name, id: d.id, image: data.image });
            }

        });

    }

    return result;

}

// Eski fotoğrafı Storage'a yükle, kaydı bağlantılarla güncelle
async function attachLegacyImage(collectionName, id, prepared) {

    const coupleId = await getMyCouple();

    if (!coupleId) throw new Error("COUPLE_NOT_FOUND");

    const kind = collectionName === "sliderImages" ? "slider" : collectionName;

    const uploaded = await uploadCoupleImage(coupleId, kind, id, prepared);

    await updateDoc(doc(db, collectionName, id), {
        ...uploaded,
        image: deleteField()
    });

}

async function createCouple(user, startDate) {

    const inviteCode =
        Math.random().toString(36).substring(2, 8).toUpperCase();

    const coupleRef = doc(collection(db, "couples"));

    await setDoc(coupleRef, {
        members: [user.uid],
        inviteCode: inviteCode,
        startDate: startDate,
        createdAt: serverTimestamp()
    });

    await setDoc(
        doc(db, "users", user.uid),
        {
            coupleId: coupleRef.id
        },
        {
            merge: true
        }
    );

    return {
        coupleId: coupleRef.id,
        inviteCode: inviteCode
    };

}

async function getMyInviteCode(user) {

    if (!user) return null;

    const userSnap = await getDoc(
        doc(db, "users", user.uid)
    );

    if (!userSnap.exists()) return null;

    const userData = userSnap.data();

    if (!userData.coupleId) return null;

    const coupleSnap = await getDoc(
        doc(db, "couples", userData.coupleId)
    );

    if (!coupleSnap.exists()) return null;

    const coupleData = coupleSnap.data();

    // Zaten partneri varsa kodu tekrar göstermeyelim
    if (coupleData.members?.length >= 2) {
        return null;
    }

    return coupleData.inviteCode || null;

}

// Davet koduyla katılma sunucuda yapılır (functions/index.js → joinCouple).
// İstemci güvenlik kuralları gereği başka çiftleri okuyamaz.
async function joinCouple(user, inviteCode) {

    try {

        const result = await httpsCallable(functions, "joinCouple")({
            code: String(inviteCode || "").trim().toUpperCase()
        });

        return result.data.coupleId;

    } catch (error) {

        // Sunucu hata kodunu mesaj olarak gönderir
        const known = ["INVITE_CODE_NOT_FOUND", "COUPLE_FULL", "ALREADY_IN_COUPLE"];

        throw new Error(known.includes(error.message) ? error.message : "JOIN_FAILED");

    }

}

async function cancelMyCouple() {

    const user = auth.currentUser;

    if (!user) return;

    // Kullanıcının profilini bul
    const userRef = doc(db, "users", user.uid);
    const userDoc = await getDoc(userRef);

    if (!userDoc.exists()) return;

    const userData = userDoc.data();
    const coupleId = userData.coupleId;

    if (!coupleId) return;

    // Couple kaydını sil
    await deleteDoc(
        doc(db, "couples", coupleId)
    );

    forgetMyCouple();

    // Kullanıcının coupleId bilgisini temizle
    await setDoc(
        userRef,
        {
            coupleId: null
        },
        {
            merge: true
        }
    );

}

// Çift kimliği: açılışta 20'den fazla özellik bunu ister. Her seferinde
// users belgesini sunucudan okumak yerine bir kez okunur, hatırlanır.
// (Boş sonuç hatırlanmaz: çift kurulunca/katılınca hemen görünür.
// Çiftten ayrılınca / çıkış yapınca forgetMyCouple() ile unutulur.)
let myCoupleCache = null;      // { uid, id }
let myCoupleInflight = null;   // { uid, promise }

function forgetMyCouple() {
    myCoupleCache = null;
    myCoupleInflight = null;
}

async function getMyCouple() {

    const user = auth.currentUser;

    if (!user) return null;

    if (myCoupleCache?.uid === user.uid) return myCoupleCache.id;
    if (myCoupleInflight?.uid === user.uid) return myCoupleInflight.promise;

    const promise = (async () => {

        const userDoc = await getDoc(doc(db, "users", user.uid));
        const id = userDoc.exists() ? userDoc.data().coupleId || null : null;

        if (id && auth.currentUser?.uid === user.uid) myCoupleCache = { uid: user.uid, id };

        return id;

    })();

    myCoupleInflight = { uid: user.uid, promise };

    try {
        return await promise;
    } finally {
        if (myCoupleInflight?.promise === promise) myCoupleInflight = null;
    }

}

// Yılımız özeti (sunucuda hesaplanır, js/wrapped.js)
// Ücretsiz kota sayılarını (couples.usage) sunucuya baştan saydırır
async function refreshUsage() {

    const result = await httpsCallable(functions, "refreshUsage")({});

    return result.data;

}

async function getWrapped(year, refresh = false) {

    const result = await httpsCallable(functions, "getWrapped")({ year, refresh });

    return result.data;

}

// İlk adımlar kartı ve Biz sayfası için sayılar (guide.js).
// Sayım sorguları belge okumaz: 1000 kayıt başına 1 okuma sayılır.
async function getCoupleSummary() {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) return null;

    const count = async (name, ...extra) => {
        try {
            const snap = await getCountFromServer(query(
                collection(db, name),
                where("coupleId", "==", coupleId),
                ...extra
            ));
            return snap.data().count;
        } catch (error) {
            console.warn("Sayılamadı:", name, error);
            return null;
        }
    };

    const [memories, photos, songs, dreams, dreamsDone, slider, answers, coupleSnap] = await Promise.all([
        count("memories"),
        count("photos"),
        count("songs"),
        count("dreams"),
        count("dreams", where("completed", "==", true)),
        count("sliderImages"),
        count("questionAnswers", where("authorId", "==", user.uid)),
        getDoc(doc(db, "couples", coupleId))
    ]);

    const members = coupleSnap.exists() ? coupleSnap.data().members || [] : [];

    return { memories, photos, songs, dreams, dreamsDone, slider, answers, members: members.length };

}

async function getMyCoupleData() {

    const coupleId = await getMyCouple();

    if (!coupleId) return null;

    const coupleDoc = await getDoc(
        doc(db, "couples", coupleId)
    );

    if (!coupleDoc.exists()) return null;

    return {
        id: coupleDoc.id,
        ...coupleDoc.data()
    };

}

async function getUserProfile() {

    const user = auth.currentUser;

    if (!user) return null;

    const userDoc = await getDoc(
        doc(db, "users", user.uid)
    );

    if (!userDoc.exists()) return null;

    return {
        uid: user.uid,
        ...userDoc.data()
    };

}

// Çift serisi: couples/{coupleId}.streak
// mutator(streak, members) saf bir fonksiyon olmalı; transaction
// çakışmada tekrar çalıştırılabilir. { streak } dönerse yazılır.
async function updateCoupleStreak(mutator) {

    const coupleId = await getMyCouple();

    if (!coupleId) return null;

    const ref = doc(db, "couples", coupleId);

    return runTransaction(db, async (tx) => {

        const snap = await tx.get(ref);

        if (!snap.exists()) return null;

        const data = snap.data();

        const result = mutator(data.streak || null, data.members || []);

        if (result && result.streak) {
            tx.update(ref, { streak: result.streak });
        }

        return result;

    });

}

function listenCoupleStreak(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) return;

        unsubscribe = onSnapshot(
            doc(db, "couples", coupleId),
            snap => {
                const data = snap.data() || {};
                callback(data.streak || null, data.members || []);
            },
            error => console.error("Seri dinleme hatası:", error)
        );

    });

    return () => unsubscribe && unsubscribe();

}

async function getUserProfileByUid(uid) {

    if (!uid) return null;

    const userDoc =
        await getDoc(
            doc(db, "users", uid)
        );

    if (!userDoc.exists()) return null;

    return {
        uid: uid,
        ...userDoc.data()
    };

}

async function getCurrentUserName() {

    const profile = await getUserProfile();

    if (!profile || !profile.name) {
        throw new Error("USER_PROFILE_NOT_FOUND");
    }

    return profile.name;

}

async function createUserProfile(uid, name, email, consentVersion = null) {

    await setDoc(
        doc(db, "users", uid),
        {
            name: name,
            email: email,
            coupleId: null,
            createdAt: serverTimestamp(),
            ...(consentVersion ? { consents: { version: consentVersion, at: serverTimestamp() } } : {})
        },
        { merge: true }
    );

}

// Gizlilik politikası / kullanım koşulları onayı (sürümüyle birlikte)
async function saveConsent(version) {

    const user = auth.currentUser;

    if (!user) throw new Error("NOT_SIGNED_IN");

    await updateDoc(doc(db, "users", user.uid), {
        consents: { version, at: serverTimestamp() }
    });

}

async function registerUser(email, password) {

    const result = await createUserWithEmailAndPassword(
        auth,
        email,
        password
    );

    return result.user;
}


async function loginUser(email, password) {

    const result = await signInWithEmailAndPassword(
        auth,
        email,
        password
    );

    return result.user;
}


async function logoutUser() {

    forgetMyCouple();

    await signOut(auth);

}

function getCurrentAuthUser() {
    return auth.currentUser;
}

function listenAuth(callback) {

    return onAuthStateChanged(auth, user => {
        if (!user || myCoupleCache?.uid !== user.uid) forgetMyCouple();
        return callback(user);
    });

}

// image: js/images.js → prepareImage() çıktısı ya da null
async function addMemory(text, image = null) {

    const coupleId = await getMyCouple();

    if (!coupleId) {
        throw new Error("COUPLE_NOT_FOUND");
    }

    const profile = await getUserProfile();

    if (!profile) {
        throw new Error("USER_PROFILE_NOT_FOUND");
    }

    const memoryRef = doc(collection(db, 'memories'));

    const uploaded = image
        ? await uploadCoupleImage(coupleId, "memories", memoryRef.id, image)
        : {};

    await setDoc(memoryRef, {

        text,
        ...uploaded,
        ...(window.isTogetherNow?.() ? { together: true } : {}),

        coupleId,

        authorId: profile.uid,

        seenBy: [profile.uid],

        createdAt: serverTimestamp()

    });
}

// Aynı şarkıyı tanımak için anahtar: Spotify parça kimliği,
// YouTube video kimliği ya da sorgusuz adres
function songKey(link) {

    const raw = String(link || "").trim();

    const spotify = raw.match(/spotify\.com\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9]+)/i);
    if (spotify) return "spotify:" + spotify[1];

    const yt = raw.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/);
    if (yt) return "youtube:" + yt[1];

    try {
        const u = new URL(raw);
        return (u.host + u.pathname).toLowerCase().replace(/\/+$/, "");
    } catch {
        return raw.toLowerCase();
    }

}

async function addSong(link, title, artist, note, platform = null, cover = null) {
    const coupleId = await getMyCouple();

    if (!coupleId) {
        throw new Error("COUPLE_NOT_FOUND");
    }

    const profile = await getUserProfile();

    if (!profile) {
        throw new Error("USER_PROFILE_NOT_FOUND");
    }

    // Aynı şarkı daha önce eklendiyse eskisini kaldır;
    // yenisi listenin en başına gelir
    try {

        const key = songKey(link);

        const existing = await getDocs(query(
            collection(db, "songs"),
            where("coupleId", "==", coupleId)
        ));

        await Promise.all(existing.docs
            .filter(d => songKey(d.get("link")) === key)
            .map(d => deleteDoc(d.ref)));

    } catch (error) {
        console.warn("Eski kopya silinemedi:", error);
    }

    await addDoc(collection(db, "songs"), {

        link,
        title,
        artist,
        note,
        platform,
        cover,

        authorId: profile.uid,

        coupleId,

        seenBy: [profile.uid],

        createdAt: serverTimestamp()

    });
}

// Ortak favori (★): şarkı, fotoğraf, fotoğraflı anı, gerçekleşen hayal
const FAVORITE_KINDS = ["songs", "photos", "memories", "dreams"];

async function setFavorite(kind, id, value) {

    if (!FAVORITE_KINDS.includes(kind) || !id) throw new Error("BAD_FAVORITE");

    await updateDoc(doc(db, kind, id), {
        favorite: !!value,
        favoriteAt: value ? Date.now() : null
    });

}

async function updateSong(id, data) {

    await updateDoc(doc(db, "songs", id), data);

}

async function markSongsSeen(currentUser) {

    const coupleId = await getMyCouple();

    if (!coupleId) return;

    const q = query(
        collection(db, "songs"),
        where("coupleId", "==", coupleId)
    );

    const snapshot = await getDocs(q);

    for (const song of snapshot.docs) {

        const data = song.data();

        if (
            data.author !== currentUser &&
            (!data.seenBy ||
             !data.seenBy.includes(currentUser))
        ) {

            await updateDoc(song.ref, {
                seenBy: arrayUnion(currentUser)
            });

        }

    }

}


async function listenSongs(callback) {

    const coupleId = await getMyCouple();

    if (!coupleId) {
        callback([]);
        return;
    }

    const q = query(
        collection(db, "songs"),
        where("coupleId", "==", coupleId)
    );

    return onSnapshot(q, (snap) => {

        const songs = snap.docs
            .map(doc => ({
                id: doc.id,
                ...doc.data()
            }))
            .sort((a, b) => {

                const dateA = a.createdAt?.toMillis?.() || 0;
                const dateB = b.createdAt?.toMillis?.() || 0;

                return dateB - dateA;

            });

        callback(songs);

    }, (error) => {

        console.error(
            "Songs dinleme hatası:",
            error
        );

    });

}

async function deleteSong(id) {

    await deleteDoc(doc(db, "songs", id));

}

// image: js/images.js → prepareImage() çıktısı
async function addPhoto(image) {
    const coupleId = await getMyCouple();

    if (!coupleId) {
        throw new Error("COUPLE_NOT_FOUND");
    }

    const profile = await getUserProfile();

    if (!profile) {
        throw new Error("USER_PROFILE_NOT_FOUND");
    }

    const photoRef = doc(collection(db, "photos"));

    const uploaded = await uploadCoupleImage(coupleId, "photos", photoRef.id, image);

    await setDoc(photoRef, {

        ...uploaded,
        ...(window.isTogetherNow?.() ? { together: true } : {}),
        authorId: profile.uid,
        coupleId,

        createdAt: serverTimestamp()

    });
}

async function getMemories() {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const q = query(
        collection(db, 'memories'),
        where('coupleId', '==', coupleId)
    );

    const snap = await getDocs(q);

    return snap.docs
        .map(d => ({
            id: d.id,
            ...d.data()
        }))
        .sort((a, b) => {

            const dateA = a.createdAt?.toMillis?.() || 0;
            const dateB = b.createdAt?.toMillis?.() || 0;

            return dateB - dateA;

        });
}

async function deleteMemory(id) {
    await deleteDoc(doc(db, 'memories', id));
}
    
// Partnerin eklediği ve henüz görülmemiş kayıtları "görüldü" yap.
// collectionName: "memories" | "songs" | "dreams"
async function markSeen(collectionName, ids) {

    const user = auth.currentUser;

    if (!user || !ids || ids.length === 0) return;

    await Promise.all(ids.map(id =>
        updateDoc(doc(db, collectionName, id), {
            seenBy: arrayUnion(user.uid)
        }).catch(e => console.warn("Görüldü işaretlenemedi:", collectionName, id, e))
    ));

}

// ── Push bildirim token'ları ────────────────────────────────
// Her telefonun FCM token'ı ayrı bir koleksiyonda tutulur:
//   pushTokens/{token} = { uid, platform, updatedAt }
// users/{uid} belgesine BİLEREK yazmıyoruz: o belgeye yapılan
// yerel yazma, bağlantı yavaşken profilin (isim, coupleId)
// eksik okunmasına yol açıyordu.
// Cloud Function (functions/index.js) bildirimi bu token'lara gönderir.
async function savePushToken(token, platform = 'android') {

    const user = auth.currentUser;

    if (!user || !token) return;

    await setDoc(doc(db, 'pushTokens', token), {
        uid: user.uid,
        platform,
        updatedAt: serverTimestamp()
    });

}

// ── Web bildirimleri (iPhone'da ana ekrana eklenmiş uygulama, tarayıcılar) ──
// Firebase Console → Proje ayarları → Cloud Messaging →
// "Web Push certificates" bölümündeki anahtar (herkese açık anahtar, gizli değil)
const WEB_PUSH_VAPID_KEY = "BBXZOqUeFqabNENH71W3d2zBKQfbvniwxDARELNiLrmu_v6plOpNRCG2YJDfcHpWTFqbQq5EaKXid2691vVZJCU";

// Döner: "enabled" | "denied" | "unsupported" | "needs-install" | "error"
async function enableWebPush({ askPermission = true } = {}) {

    try {

        if (!("Notification" in window) || !("serviceWorker" in navigator)) {

            // iPhone'da Safari sekmesinde Notification yok; ana ekrana eklenince gelir
            const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);

            return ios ? "needs-install" : "unsupported";

        }

        if (!(await isMessagingSupported())) return "unsupported";

        let permission = Notification.permission;

        if (permission === "default" && askPermission) {
            permission = await Notification.requestPermission();
        }

        if (permission !== "granted") return permission === "denied" ? "denied" : "unsupported";

        const registration =
            await navigator.serviceWorker.getRegistration("./") ||
            await navigator.serviceWorker.register("sw.js");

        await navigator.serviceWorker.ready;

        const token = await getToken(getMessaging(app), {
            vapidKey: WEB_PUSH_VAPID_KEY,
            serviceWorkerRegistration: registration
        });

        if (!token) return "error";

        await savePushToken(token, "web");

        try { localStorage.setItem("webPushToken", token); } catch {}

        return "enabled";

    } catch (error) {

        console.error("Web bildirimi açılamadı:", error);
        return "error";

    }

}

async function disableWebPush() {

    let token = null;

    try { token = localStorage.getItem("webPushToken"); } catch {}

    if (token) await removePushToken(token);

}

async function removePushToken(token) {

    if (!auth.currentUser || !token) return;

    await deleteDoc(doc(db, 'pushTokens', token)).catch(() => {});

}

async function markMemoriesSeen(user) {

    const coupleId = await getMyCouple();

    if (!coupleId) return;

    const q = query(
        collection(db, "memories"),
        where("coupleId", "==", coupleId)
    );

    const snap = await getDocs(q);

    for (const d of snap.docs) {

        const data = d.data();

        if (data.author === user) continue;

        const seenBy = data.seenBy || [];

        if (!seenBy.includes(user)) {

            await updateDoc(
                doc(db, "memories", d.id),
                {
                    seenBy: arrayUnion(user)
                }
            );

        }

    }

}

async function listenMemories(callback) {

    const coupleId = await getMyCouple();

    if (!coupleId) {
        callback([]);
        return;
    }

    const q = query(
        collection(db, 'memories'),
        where('coupleId', '==', coupleId)
    );

    return onSnapshot(q, (snap) => {

        const memories = snap.docs
            .map(d => ({
                id: d.id,
                ...d.data()
            }))
            .sort((a, b) => {

                const dateA = a.createdAt?.toMillis?.() || 0;
                const dateB = b.createdAt?.toMillis?.() || 0;

                return dateB - dateA;

            });

        callback(memories);

    }, (error) => {

        console.error(
            "Memories dinleme hatası:",
            error
        );

    });

}

window.firebaseReady = true;

window.dispatchEvent(
    new Event("firebaseReady")
);

async function getPhotos() {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const q = query(
        collection(db, "photos"),
        where("coupleId", "==", coupleId)
    );

    const snap = await getDocs(q);

    return snap.docs
        .map(doc => ({
            id: doc.id,
            ...doc.data()
        }))
        .sort((a, b) => {

            const dateA = a.createdAt?.toMillis?.() || 0;
            const dateB = b.createdAt?.toMillis?.() || 0;

            return dateB - dateA;

        });

}

async function deletePhoto(photoId){

    await deleteDoc(
        doc(db, "photos", photoId)
    );

}

// crop: { x, y, zoom } — x/y görünen merkez (%), zoom 1–3 (js/slider.js)
function cleanSliderCrop(crop) {

    if (!crop) return null;

    const clamp = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d;

    return {
        x: Math.round(clamp(crop.x, 0, 100, 50) * 10) / 10,
        y: Math.round(clamp(crop.y, 0, 100, 50) * 10) / 10,
        zoom: Math.round(clamp(crop.zoom, 1, 3, 1) * 100) / 100
    };

}

async function updateSliderCrop(id, crop) {

    await updateDoc(doc(db, "sliderImages", id), { crop: cleanSliderCrop(crop) });

}

async function addSliderImage(image, crop = null) {

    const coupleId = await getMyCouple();

    if (!coupleId) {
        throw new Error("COUPLE_NOT_FOUND");
    }

    const snap = await getDocs(
        query(
            collection(db, "sliderImages"),
            where("coupleId", "==", coupleId)
        )
    );

    const nextOrder = snap.size + 1;

    const sliderRef = doc(collection(db, "sliderImages"));

    const uploaded = await uploadCoupleImage(coupleId, "slider", sliderRef.id, image);

    await setDoc(
        sliderRef,
        {
            ...uploaded,
            crop: cleanSliderCrop(crop),
            order: nextOrder,
            active: true,
            coupleId,
            authorId: auth.currentUser?.uid || null,
            createdAt: serverTimestamp()
        }
    );

}

async function getSliderImages() {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const q = query(
        collection(db, "sliderImages"),
        where("coupleId", "==", coupleId)
    );

    const snap = await getDocs(q);

    return snap.docs
        .map(doc => ({
            id: doc.id,
            ...doc.data()
        }))
        .filter(item => item.active)
        .sort((a, b) => a.order - b.order);

}

function listenSliderImages(callback) {

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback([]);
            return;
        }

        const q = query(
            collection(db, "sliderImages"),
            where("coupleId", "==", coupleId)
        );

        return onSnapshot(
            q,
            snap => {

                const images = snap.docs
                    .map(doc => ({
                        id: doc.id,
                        ...doc.data()
                    }))
                    .sort((a, b) => a.order - b.order);

                callback(images);

            },
            error => {

                console.error(
                    "Slider dinleme hatası:",
                    error
                );

                callback([]);

            }
        );

    }).catch(error => {

        console.error(
            "Slider coupleId hatası:",
            error
        );

        callback([]);

    });

}

// Kapak fotoğraflarının sırası: ids listesindeki sırayla 1, 2, 3…
async function reorderSliderImages(ids) {

    const batch = writeBatch(db);

    ids.forEach((id, index) => {
        batch.update(doc(db, "sliderImages", id), { order: index + 1 });
    });

    await batch.commit();

}

async function deleteSliderImage(id) {

    await deleteDoc(
        doc(db, "sliderImages", id)
    );

    // Kalanları yeniden sırala (sadece bu çiftin fotoğrafları)
    const coupleId = await getMyCouple();

    if (!coupleId) return;

    const snap = await getDocs(
        query(
            collection(db, "sliderImages"),
            where("coupleId", "==", coupleId)
        )
    );

    const batch = writeBatch(db);

    snap.docs
        .sort((a, b) => (a.data().order || 0) - (b.data().order || 0))
        .forEach((item, index) => {
            batch.update(item.ref, { order: index + 1 });
        });

    await batch.commit();

}

async function addEvent(event) {

    const coupleId = await getMyCouple();

    if (!coupleId) {
        throw new Error("COUPLE_NOT_FOUND");
    }

    const author = await getCurrentUserName();

    await addDoc(
        collection(db, "events"),
        {
            ...event,
            author,
            coupleId
        }
    );

}

async function getEvents() {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const q = query(
        collection(db, "events"),
        where("coupleId", "==", coupleId)
    );

    const snap = await getDocs(q);

    return snap.docs
        .map(doc => ({
            id: doc.id,
            ...doc.data()
        }))
        .sort((a, b) => {

            if (a.month !== b.month) {
                return a.month - b.month;
            }

            return a.day - b.day;

        });

}

function listenEvents(callback) {

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback([]);
            return;
        }

        const q = query(
            collection(db, "events"),
            where("coupleId", "==", coupleId)
        );

        return onSnapshot(
            q,
            snapshot => {

                const events = snapshot.docs
                    .map(doc => ({
                        id: doc.id,
                        ...doc.data()
                    }))
                    .sort((a, b) => {

                        if (a.month !== b.month) {
                            return a.month - b.month;
                        }

                        return a.day - b.day;

                    });

                callback(events);

            },
            error => {

                console.error(
                    "Events dinleme hatası:",
                    error
                );

                callback([]);

            }
        );

    }).catch(error => {

        console.error(
            "Events coupleId hatası:",
            error
        );

        callback([]);

    });

}

async function updateEvent(id, data) {

    await updateDoc(
        doc(db, "events", id),
        data
    );

}

async function deleteEvent(id) {

    await deleteDoc(
        doc(db, "events", id)
    );

}

async function deleteDream(id) {

    await deleteDoc(
        doc(db, "dreams", id)
    );

}

async function addDream(dream) {
    const coupleId = await getMyCouple();

    if (!coupleId) {
        throw new Error("COUPLE_NOT_FOUND");
    }

    const profile = await getUserProfile();

    if (!profile) {
        throw new Error("USER_PROFILE_NOT_FOUND");
    }

    await addDoc(
        collection(db, "dreams"),
        {
            ...dream,
            authorId: profile.uid,
            seenBy: [profile.uid],
            coupleId,
            createdAt: serverTimestamp()
        }
    );
}

async function getDreams() {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const q = query(
        collection(db, "dreams"),
        where("coupleId", "==", coupleId)
    );

    const snap = await getDocs(q);

    return snap.docs
        .map(doc => ({
            id: doc.id,
            ...doc.data()
        }))
        .sort((a, b) => {

            const dateA = a.createdAt?.toMillis?.() || 0;
            const dateB = b.createdAt?.toMillis?.() || 0;

            return dateB - dateA;

        });

}

function listenDreams(callback) {

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback([]);
            return;
        }

        const q = query(
            collection(db, "dreams"),
            where("coupleId", "==", coupleId)
        );

        return onSnapshot(
            q,
            snapshot => {

                const dreams = snapshot.docs
                    .map(doc => ({
                        id: doc.id,
                        ...doc.data()
                    }))
                    .sort((a, b) => {

                        const dateA =
                            a.createdAt?.toMillis?.() || 0;

                        const dateB =
                            b.createdAt?.toMillis?.() || 0;

                        return dateB - dateA;

                    });

                callback(dreams);

            },
            error => {

                console.error(
                    "Dreams dinleme hatası:",
                    error
                );

                callback([]);

            }
        );

    }).catch(error => {

        console.error(
            "Dreams coupleId hatası:",
            error
        );

        callback([]);

    });

}

// Gerçekleşen hayale fotoğraf (dreams/{id}.imageUrl …).
// Aynı yola yazılır: değiştirince eskisinin üzerine gelir.
async function setDreamPhoto(id, prepared) {

    const coupleId = await getMyCouple();

    if (!coupleId) throw new Error("COUPLE_NOT_FOUND");

    const uploaded = await uploadCoupleImage(coupleId, "dreams", id, prepared);

    await updateDoc(doc(db, "dreams", id), {
        ...uploaded,
        photoAt: serverTimestamp()
    });

}

// Dosyaları sunucu siler (functions → onDreamUpdated)
async function removeDreamPhoto(id) {

    await updateDoc(doc(db, "dreams", id), {
        imageUrl: deleteField(),
        thumbUrl: deleteField(),
        imagePath: deleteField(),
        thumbPath: deleteField(),
        width: deleteField(),
        height: deleteField(),
        photoAt: deleteField()
    });

}

async function updateDream(id, data) {

    await updateDoc(
        doc(db, "dreams", id),
        data
    );

}

// ── Özledim ─────────────────────────────────────────────────
// misses/{id} = { coupleId, authorId, count, day:"YYYY-MM-DD", clientAt, createdAt }
// Her "özledim serisi" (art arda basışlar) tek bir kayıt olur.
// Cloud Function partnere bildirim gönderir.

function localDayKey(date = new Date()) {

    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");

    return `${y}-${m}-${d}`;

}

async function addMiss(count) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    await addDoc(collection(db, "misses"), {
        coupleId,
        authorId: user.uid,
        count: Math.max(1, Math.floor(count)),
        day: localDayKey(),
        clientAt: Date.now(),
        createdAt: serverTimestamp()
    });

}

// Bugünün özledimlerini dinler. callback(items, changes)
// changes: ilk yüklemeden sonra yeni eklenenler
function listenTodayMisses(callback) {

    let unsubscribe = null;
    let first = true;

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback([], []);
            return;
        }

        // İki eşitlik filtresi: ek index gerektirmez
        const q = query(
            collection(db, "misses"),
            where("coupleId", "==", coupleId),
            where("day", "==", localDayKey())
        );

        unsubscribe = onSnapshot(q, snapshot => {

            const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

            const added = first
                ? []
                : snapshot.docChanges()
                    .filter(c => c.type === "added")
                    .map(c => ({ id: c.doc.id, ...c.doc.data() }));

            first = false;

            callback(items, added);

        }, error => console.warn("Özledim dinlenemedi:", error));

    });

    return () => unsubscribe?.();

}

// ── Mühürlü mektuplar ───────────────────────────────────────
// Yazma işlemleri Cloud Function'lardan geçer (functions/index.js).
// Bkz. js/letters.js

// Çiftin bütün mektupları (mühürlüler içeriksiz)
function listenLetters(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback([]);
            return;
        }

        unsubscribe = onSnapshot(
            query(collection(db, "letters"), where("coupleId", "==", coupleId)),
            snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            error => {
                console.error("Mektuplar dinlenemedi:", error);
                callback([]);
            }
        );

    });

    return () => unsubscribe?.();

}

// Benim mühürlü mektuplarımın içerikleri (sadece ben görebilirim)
function listenMyLetterContents(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        const user = auth.currentUser;

        if (!coupleId || !user) {
            callback([]);
            return;
        }

        unsubscribe = onSnapshot(
            query(
                collection(db, "letterContents"),
                where("coupleId", "==", coupleId),
                where("authorId", "==", user.uid)
            ),
            snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            error => {
                console.error("Mektup içerikleri dinlenemedi:", error);
                callback([]);
            }
        );

    });

    return () => unsubscribe?.();

}

async function uploadSealedImage(coupleId, uid, id, prepared) {

    const base = `couples/${coupleId}/sealed/${uid}/${id}`;
    const metadata = { contentType: "image/jpeg" };

    await Promise.all([
        uploadBytes(storageRef(storage, `${base}.jpg`), prepared.blob, metadata),
        uploadBytes(storageRef(storage, `${base}_thumb.jpg`), prepared.thumbBlob, metadata)
    ]);

}

function callableError(error) {

    // Sunucunun gönderdiği hata kodu mesajda
    return new Error(error?.message || "UNKNOWN");

}

// letter: { text, openAt (ms), hideDate, photo: prepareImage() çıktısı | null }
async function sealLetter(letter) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const id = doc(collection(db, "letters")).id;

    if (letter.photo) await uploadSealedImage(coupleId, user.uid, id, letter.photo);

    try {

        await httpsCallable(functions, "sealLetter")({
            id,
            text: letter.text,
            openAt: letter.openAt,
            hideDate: letter.hideDate,
            hasPhoto: !!letter.photo
        });

    } catch (error) {

        throw callableError(error);

    }

    return id;

}

// photo: prepareImage() çıktısı (değiştir) | "remove" (kaldır) | null (dokunma)
async function updateLetter(id, letter) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    let photoMode = "keep";

    if (letter.photo === "remove") {
        photoMode = "remove";
    } else if (letter.photo) {
        await uploadSealedImage(coupleId, user.uid, id, letter.photo);
        photoMode = "replace";
    }

    try {

        await httpsCallable(functions, "updateLetter")({
            id,
            text: letter.text,
            openAt: letter.openAt,
            hideDate: letter.hideDate,
            photo: photoMode
        });

    } catch (error) {

        throw callableError(error);

    }

}

async function deleteLetter(id) {

    try {
        await httpsCallable(functions, "deleteLetter")({ id });
    } catch (error) {
        throw callableError(error);
    }

}

async function openLetterNow(id) {

    try {
        const result = await httpsCallable(functions, "openLetterNow")({ id });
        return result.data?.opened === true;
    } catch (error) {
        throw callableError(error);
    }

}

async function markLetterRead(id) {

    const user = auth.currentUser;

    if (!user) return;

    await updateDoc(doc(db, "letters", id), {
        readAt: serverTimestamp(),
        seenBy: arrayUnion(user.uid)
    });

}

// ── Günün Sorusu ────────────────────────────────────────────
// Bkz. js/questions.js ve functions/index.js

function listenQuestions(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback([]);
            return;
        }

        unsubscribe = onSnapshot(
            query(collection(db, "dailyQuestions"), where("coupleId", "==", coupleId)),
            snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            error => {
                console.error("Sorular dinlenemedi:", error);
                callback([]);
            }
        );

    });

    return () => unsubscribe?.();

}

// Benim cevaplarım (açılmamış olanlar dahil; sadece ben görebilirim)
function listenMyAnswers(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        const user = auth.currentUser;

        if (!coupleId || !user) {
            callback([]);
            return;
        }

        unsubscribe = onSnapshot(
            query(
                collection(db, "questionAnswers"),
                where("coupleId", "==", coupleId),
                where("authorId", "==", user.uid)
            ),
            snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            error => {
                console.error("Cevaplar dinlenemedi:", error);
                callback([]);
            }
        );

    });

    return () => unsubscribe?.();

}

async function ensureTodayQuestion() {

    try {
        const result = await httpsCallable(functions, "ensureTodayQuestion")({});
        return result.data;
    } catch (error) {
        throw callableError(error);
    }

}

async function answerQuestion(day, text) {

    try {
        const result = await httpsCallable(functions, "answerQuestion")({ day, text });
        return result.data;
    } catch (error) {
        throw callableError(error);
    }

}

async function addCustomQuestion(text) {

    try {
        const result = await httpsCallable(functions, "addCustomQuestion")({ text });
        return result.data;
    } catch (error) {
        throw callableError(error);
    }

}

// emoji: null → tepkiyi kaldır
async function reactToQuestion(id, emoji) {

    const user = auth.currentUser;

    if (!user) return;

    await updateDoc(doc(db, "dailyQuestions", id), {
        [`reactions.${user.uid}`]: emoji || deleteField()
    });

}

// ── Ruh Hali ────────────────────────────────────────────────
// Bkz. js/moods.js

// Çiftin şu anki ruh halleri: callback({ uid: { mood, note, at } })
function listenMoods(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback({});
            return;
        }

        unsubscribe = onSnapshot(
            doc(db, "couples", coupleId),
            snap => callback(snap.get("moods") || {}),
            error => console.error("Ruh hali dinlenemedi:", error)
        );

    });

    return () => unsubscribe?.();

}

async function setMood(mood, note = "") {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const cleanNote = String(note || "").trim().slice(0, 120);

    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    await updateDoc(doc(db, "couples", coupleId), {
        [`moods.${user.uid}`]: { mood, note: cleanNote, at: serverTimestamp() }
    });

    // Geçmiş (takvim) ve gerekirse partnere bildirim için
    await addDoc(collection(db, "moodLogs"), {
        coupleId,
        authorId: user.uid,
        mood,
        note: cleanNote,
        day,
        createdAt: serverTimestamp()
    });

}

async function sendNudge(type, extra = {}) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    await addDoc(collection(db, "nudges"), {
        coupleId,
        authorId: user.uid,
        type,
        ...(extra.label ? { label: String(extra.label).slice(0, 40) } : {}),
        createdAt: serverTimestamp()
    });

}

// ── Kalp atışı (js/heartbeat.js) ────────────────────────────
// Kayıtlı atışlar Firestore'da (heartbeats), bildirim sunucudan.
// Canlı mod Realtime Database'de: sadece ekran açıkken yüklenir.

// Spotify linkinden şarkı adı + sanatçı (sunucu, functions → songMeta)
async function getSongMeta(link) {
    const res = await httpsCallable(functions, "songMeta")({ link });
    return res.data || null;
}

async function sendHeartbeat({ kind, taps, dur }) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();
    const toId = window.couplePartnerUid || null;

    if (!user || !coupleId || !toId) throw new Error("COUPLE_NOT_FOUND");

    const clean = (taps || [])
        .slice(0, 60)
        .map(([a, b]) => [Math.max(0, Math.round(a)), Math.max(0, Math.round(b))])
        .filter(([a, b]) => b >= a && b <= 12000);

    await addDoc(collection(db, "heartbeats"), {
        coupleId,
        authorId: user.uid,
        toId,
        kind: kind === "pulse" ? "pulse" : "taps",
        taps: clean.flat(),
        dur: Math.min(12000, Math.round(dur || 0)),
        createdAt: serverTimestamp()
    });

}

// ── Zincirimiz (js/chain.js) ────────────────────────────────
// chains/{coupleId}_{uid}_{yıl}: herkesin kendi zinciri.
// marks: yılın gün numaraları (0 = 1 Ocak; -4…-1 = önceki yılın
// son 4 günü, ısınma halkası).

function listenChains(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) return;

        unsubscribe = onSnapshot(
            query(collection(db, "chains"), where("coupleId", "==", coupleId)),
            snap => callback(snap.docs.map(d => {
                const data = d.data();
                return {
                    id: d.id,
                    authorId: data.authorId,
                    year: data.year,
                    habit: data.habit || "",
                    marks: Array.isArray(data.marks) ? data.marks.filter(Number.isInteger) : []
                };
            })),
            err => console.warn("Zincir dinlenemedi:", err?.code || err)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

// change: { habit } ve/veya { add: gün } / { remove: gün }
async function saveChain(year, change = {}) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const data = {
        coupleId,
        authorId: user.uid,
        year,
        updatedAt: serverTimestamp()
    };

    if (typeof change.habit === "string") data.habit = change.habit.trim().slice(0, 60);
    if (Number.isInteger(change.add)) data.marks = arrayUnion(change.add);
    if (Number.isInteger(change.remove)) data.marks = arrayRemove(change.remove);

    await setDoc(doc(db, "chains", `${coupleId}_${user.uid}_${year}`), data, { merge: true });

}

function listenHeartbeats(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        const uid = auth.currentUser?.uid;

        if (!coupleId || !uid || stopped) return;

        unsubscribe = onSnapshot(
            query(collection(db, "heartbeats"), where("coupleId", "==", coupleId), where("toId", "==", uid)),
            snap => {
                const list = snap.docs.map(d => {
                    const data = d.data({ serverTimestamps: "estimate" });
                    const flat = Array.isArray(data.taps) ? data.taps : [];
                    const taps = [];
                    for (let i = 0; i + 1 < flat.length; i += 2) taps.push([flat[i], flat[i + 1]]);
                    return {
                        id: d.id,
                        authorId: data.authorId,
                        kind: data.kind,
                        taps,
                        dur: data.dur || 0,
                        createdAt: data.createdAt?.toMillis?.() || 0,
                        pending: d.metadata.hasPendingWrites
                    };
                }).sort((a, b) => b.createdAt - a.createdAt);
                callback(list);
            },
            error => console.error("Kalp atışları dinlenemedi:", error)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

// Canlı mod: hb/{coupleId}/{uid} = { here, down, seq, t }
let liveDb = null;
let liveMod = null;

async function heartbeatLive() {

    if (liveDb) return { db: liveDb, mod: liveMod };

    const coupleId = await getMyCouple();
    if (!coupleId) throw new Error("COUPLE_NOT_FOUND");

    // Sunucu bu çiftin iki üyesine canlı kanala izin verir (bir kere yeter)
    try {
        if (localStorage.getItem("hbLiveAccess") !== coupleId) {
            await httpsCallable(functions, "heartbeatLiveAccess")({});
            localStorage.setItem("hbLiveAccess", coupleId);
        }
    } catch (error) {
        localStorage.removeItem("hbLiveAccess");
        throw error;
    }

    liveMod = await import("./vendor/firebase-db-10.12.0.js");
    liveDb = liveMod.getDatabase(app);

    return { db: liveDb, mod: liveMod };

}

// Canlı kanala katıl; karşı tarafın her değişikliğinde onPartner(state) çağrılır
async function joinHeartbeatLive(onPartner) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();
    const partner = window.couplePartnerUid;

    if (!user || !coupleId || !partner) throw new Error("COUPLE_NOT_FOUND");

    const { db: rdb, mod } = await heartbeatLive();

    const meRef = mod.ref(rdb, `hb/${coupleId}/${user.uid}`);
    const partnerRef = mod.ref(rdb, `hb/${coupleId}/${partner}`);
    const offsetRef = mod.ref(rdb, ".info/serverTimeOffset");

    let offset = 0;
    let seq = 0;

    const offUnsub = mod.onValue(offsetRef, snap => { offset = Number(snap.val()) || 0; });

    await mod.onDisconnect(meRef).remove();
    await mod.set(meRef, { here: mod.serverTimestamp(), down: false, seq: 0, t: Date.now() + offset });

    const partnerUnsub = mod.onValue(partnerRef, snap => onPartner(snap.val(), Date.now() + offset));

    return {
        now: () => Date.now() + offset,
        press(down) {
            seq += 1;
            return mod.update(meRef, { down: !!down, seq, t: Date.now() + offset }).catch(() => {});
        },
        async leave() {
            offUnsub();
            partnerUnsub();
            await mod.remove(meRef).catch(() => {});
            await mod.onDisconnect(meRef).cancel().catch(() => {});
        }
    };

}

// ── Aşk Puanı (js/love.js) ──────────────────────────────────
// Puan / kavanoz / kupon alma sunucuda (functions); kuponlarını
// herkes kendisi yazar.

function listenLove(callback) {

    const state = { points: {}, coupons: [], uses: [], jar: null };
    const unsubs = [];
    let stopped = false;

    const emit = () => callback({ ...state });

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) return;

        const err = what => error => console.error(`Aşk puanı (${what}) dinlenemedi:`, error);

        unsubs.push(onSnapshot(query(collection(db, "points"), where("coupleId", "==", coupleId)), snap => {
            state.points = {};
            snap.docs.forEach(d => { state.points[d.get("authorId")] = d.data(); });
            emit();
        }, err("puan")));

        unsubs.push(onSnapshot(query(collection(db, "coupons"), where("coupleId", "==", coupleId)), snap => {
            state.coupons = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            emit();
        }, err("kupon")));

        unsubs.push(onSnapshot(query(collection(db, "couponUses"), where("coupleId", "==", coupleId)), snap => {
            state.uses = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            emit();
        }, err("kullanım")));

        // Kavanoz: hata olursa (ör. bağlantı) birkaç saniye sonra yeniden dinle
        let jarTries = 0;
        const listenJar = () => {
            const unsub = onSnapshot(doc(db, "jars", coupleId), snap => {
                jarTries = 0;
                state.jar = snap.exists() ? snap.data() : null;
                emit();
            }, error => {
                err("kavanoz")(error);
                if (!stopped && jarTries++ < 5) setTimeout(listenJar, 4000 * jarTries);
            });
            unsubs.push(unsub);
        };
        listenJar();

    });

    return () => {
        stopped = true;
        unsubs.forEach(u => u());
    };

}

async function saveCoupon(id, data) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const clean = {
        title: String(data.title || "").trim().slice(0, 40),
        emoji: String(data.emoji || "🎟️").slice(0, 16),
        price: Math.round(Number(data.price) || 0),
        active: data.active !== false
    };

    if (id) {
        await updateDoc(doc(db, "coupons", id), { ...clean, updatedAt: Date.now() });
        return id;
    }

    const ref = await addDoc(collection(db, "coupons"), {
        ...clean,
        coupleId,
        authorId: user.uid,
        createdAt: Date.now()
    });

    return ref.id;

}

async function deleteCoupon(id) {
    await deleteDoc(doc(db, "coupons", id));
}

async function buyCoupon(couponId) {
    const result = await httpsCallable(functions, "buyCoupon")({ couponId });
    return result.data;
}

async function markCouponDone(useId) {

    const user = auth.currentUser;

    if (!user) return;

    await updateDoc(doc(db, "couponUses", useId), {
        status: "done",
        doneAt: Date.now(),
        doneBy: user.uid
    });

}

async function setJarGoal(goal) {
    const result = await httpsCallable(functions, "setJarGoal")(goal);
    return result.data;
}

async function jarDeposit(amount) {
    const result = await httpsCallable(functions, "jarDeposit")({ amount });
    return result.data;
}

// ── Oyun odası (js/game.js) ─────────────────────────────────
// online/{coupleId}_{uid} = { coupleId, authorId, on, at (sunucu), local }
//   Uygulama ekrandayken ~25 sn'de bir yenilenir; arka plana alınınca on:false.
//   Kendi kaydımızdaki at - local farkı = telefon saatinin sunucuya göre kayması.
// games/{id} = { coupleId, authorId=hostId, hostId, guestId, status, phase,
//   round, rounds, topic, prompts[], answers{round:{uid:text}}, phaseAt, … }

async function setOnline(on) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) return;

    await setDoc(doc(db, "online", `${coupleId}_${user.uid}`), {
        coupleId,
        authorId: user.uid,
        on: !!on,
        // Kalp atışı ekranı açık mı (partnerine "katıl" daveti çıkar)
        hb: !!on && !!window.heartbeatScreenOpen,
        at: serverTimestamp(),
        local: Date.now()
    });

}

function listenOnline(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) return;

        unsubscribe = onSnapshot(
            query(collection(db, "online"), where("coupleId", "==", coupleId)),
            snap => {
                const out = {};
                snap.docs.forEach(d => {
                    // Yazılmayı bekleyen kendi kaydımızın saati henüz yok
                    if (d.metadata.hasPendingWrites) return;
                    out[d.get("authorId")] = {
                        on: !!d.get("on"),
                        hb: !!d.get("hb"),
                        at: d.get("at")?.toMillis?.() || 0,
                        local: d.get("local") || 0
                    };
                });
                callback(out);
            },
            error => console.error("Çevrimiçi durumu dinlenemedi:", error)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

function listenGames(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) return;

        unsubscribe = onSnapshot(
            query(collection(db, "games"), where("coupleId", "==", coupleId)),
            snap => {
                callback(snap.docs.map(d => {
                    const data = d.data({ serverTimestamps: "estimate" });
                    return {
                        id: d.id,
                        ...data,
                        createdAt: data.createdAt?.toMillis?.() || 0,
                        phaseAt: data.phaseAt?.toMillis?.() || 0,
                        endedAt: data.endedAt?.toMillis?.() || 0
                    };
                }));
            },
            error => console.error("Oyunlar dinlenemedi:", error)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

async function createGame({ game, guestId, rounds, roundSec, topic, prompts, promptKeys }) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const ref = await addDoc(collection(db, "games"), {
        coupleId,
        authorId: user.uid,
        hostId: user.uid,
        guestId,
        game: game || "aynikafa",
        status: "invited",
        phase: "lobby",
        round: 0,
        rounds,
        roundSec: roundSec || 20,
        topic,
        prompts,
        promptKeys: promptKeys || prompts,
        answers: {},
        createdAt: serverTimestamp(),
        phaseAt: serverTimestamp()
    });

    return ref.id;

}

// Oyunu bir sonraki aşamaya taşı. İki telefon da aynı anda denese bile
// sadece biri geçer: beklenen durum (status/phase/round) değiştiyse vazgeçer.
async function advanceGame(id, expect, data) {

    const ref = doc(db, "games", id);

    return runTransaction(db, async tx => {

        const snap = await tx.get(ref);

        if (!snap.exists()) return false;

        const cur = snap.data();

        if (expect.status && cur.status !== expect.status) return false;
        if (expect.phase && cur.phase !== expect.phase) return false;
        if (expect.round != null && cur.round !== expect.round) return false;

        tx.update(ref, { ...data, phaseAt: serverTimestamp() });

        return true;

    });

}

async function answerGame(id, round, text) {

    const user = auth.currentUser;

    if (!user) return;

    await updateDoc(doc(db, "games", id), {
        [`answers.${round}.${user.uid}`]: String(text || "").slice(0, 40)
    });

}

// ── Defter (js/notebook.js) ─────────────────────────────────
// notebook/{id} = { coupleId, authorId (yazan), subjectId (anlatılan),
//   kind: "fact" | "idea", secret, … }
// Gizli bilgiler ve bütün hediye fikirleri sadece yazana görünür.

function listenNotebook(callback) {

    const unsubs = [];
    let stopped = false;
    const state = { mine: [], aboutMe: [] };

    getMyCouple().then(coupleId => {

        const user = auth.currentUser;

        if (!coupleId || !user || stopped) {
            callback(state);
            return;
        }

        const map = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Benim yazdıklarım (onun hakkında + hediye fikirlerim)
        unsubs.push(onSnapshot(
            query(collection(db, "notebook"),
                where("coupleId", "==", coupleId),
                where("authorId", "==", user.uid)),
            snap => { state.mine = map(snap); callback({ ...state }); },
            error => console.error("Defter dinlenemedi:", error)
        ));

        // Onun benim hakkımda yazdıkları (sadece gizli olmayan bilgiler)
        unsubs.push(onSnapshot(
            query(collection(db, "notebook"),
                where("coupleId", "==", coupleId),
                where("subjectId", "==", user.uid),
                where("kind", "==", "fact"),
                where("secret", "==", false)),
            snap => { state.aboutMe = map(snap); callback({ ...state }); },
            error => console.error("Defter dinlenemedi:", error)
        ));

    });

    return () => {
        stopped = true;
        unsubs.forEach(u => u());
    };

}

async function addNotebookEntry(data) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const ref = await addDoc(collection(db, "notebook"), {
        ...data,
        coupleId,
        authorId: user.uid,
        createdAt: Date.now(),
        updatedAt: Date.now()
    });

    return ref.id;

}

async function updateNotebookEntry(id, data) {

    await updateDoc(doc(db, "notebook", id), { ...data, updatedAt: Date.now() });

}

async function deleteNotebookEntry(id) {

    await deleteDoc(doc(db, "notebook", id));

}

// ── Buzdolabı (js/fridge.js) ────────────────────────────────
// fridge/{coupleId}_{uid} = { coupleId, authorId, text, at, heartAt }

function listenFridge(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) {
            callback({});
            return;
        }

        unsubscribe = onSnapshot(
            query(collection(db, "fridge"), where("coupleId", "==", coupleId)),
            snap => {
                const out = {};
                snap.docs.forEach(d => { out[d.get("authorId")] = { id: d.id, ...d.data() }; });
                callback(out);
            },
            error => console.error("Buzdolabı dinlenemedi:", error)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

// Notunu as (yenisi eskisinin yerine geçer; kalp sıfırlanır)
async function setFridgeNote(text) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    await setDoc(doc(db, "fridge", `${coupleId}_${user.uid}`), {
        coupleId,
        authorId: user.uid,
        text: String(text || "").trim().slice(0, 80),
        at: Date.now(),
        heartAt: null
    });

}

async function clearFridgeNote() {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) return;

    await deleteDoc(doc(db, "fridge", `${coupleId}_${user.uid}`));

}

// Sevgilinin notuna 💜 bırak / geri al
async function heartFridgeNote(noteId, on) {

    await updateDoc(doc(db, "fridge", noteId), { heartAt: on ? Date.now() : null });

}

// ── Ona hatırlat (js/reminders.js) ──────────────────────────

function listenReminders(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) {
            callback([]);
            return;
        }

        unsubscribe = onSnapshot(
            query(collection(db, "reminders"), where("coupleId", "==", coupleId)),
            snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            error => console.error("Hatırlatmalar dinlenemedi:", error)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

async function addReminder(data) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const ref = await addDoc(collection(db, "reminders"), {
        ...data,
        coupleId,
        authorId: user.uid,
        muted: false,
        lastAt: null,
        doneFor: null,
        doneAt: null,
        thanks: null,
        snoozeUntil: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });

    return ref.id;

}

async function updateReminder(id, data) {

    await updateDoc(doc(db, "reminders", id), {
        ...data,
        updatedAt: serverTimestamp()
    });

}

async function deleteReminder(id) {

    await deleteDoc(doc(db, "reminders", id));

}

// ── Su takibi (js/water.js) ─────────────────────────────────
// water/{coupleId}_{uid}_{gün} = { coupleId, authorId, day, ml, goal }

// Bugünün iki kaydını (ikinizin) dinler: uid → { ml, goal }
function listenWater(day, callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) {
            callback({});
            return;
        }

        unsubscribe = onSnapshot(
            query(collection(db, "water"), where("coupleId", "==", coupleId), where("day", "==", day)),
            snap => {
                const out = {};
                snap.docs.forEach(d => {
                    const data = d.data();
                    out[data.authorId] = { ml: data.ml || 0, goal: data.goal || null };
                });
                callback(out);
            },
            error => console.error("Su dinlenemedi:", error)
        );

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

// delta: eklenecek ml (geri alırken eksi)
async function addWater(day, delta, goal) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    await setDoc(doc(db, "water", `${coupleId}_${user.uid}_${day}`), {
        coupleId,
        authorId: user.uid,
        day,
        goal: Math.round(goal),
        ml: increment(Math.round(delta)),
        updatedAt: serverTimestamp()
    }, { merge: true });

}

async function getWaterSettings() {

    const profile = await getUserProfile();

    return profile?.water || null;

}

async function saveWaterSettings({ goal, glass }) {

    const user = auth.currentUser;

    if (!user) throw new Error("NOT_SIGNED_IN");

    await updateDoc(doc(db, "users", user.uid), {
        "water.goal": Math.round(goal),
        "water.glass": Math.round(glass)
    });

}

// Kendi son günlerim: gün → { ml, goal }
async function getWaterHistory(days) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) return {};

    const snaps = await Promise.all(days.map(day =>
        getDoc(doc(db, "water", `${coupleId}_${user.uid}_${day}`)).catch(() => null)
    ));

    const out = {};

    snaps.forEach((snap, i) => {
        if (snap?.exists()) out[days[i]] = { ml: snap.get("ml") || 0, goal: snap.get("goal") || null };
    });

    return out;

}

// Bir kişinin ruh hali geçmişi (takvim)
async function getMoodLogs(uid) {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const snap = await getDocs(query(
        collection(db, "moodLogs"),
        where("coupleId", "==", coupleId),
        where("authorId", "==", uid)
    ));

    return snap.docs.map(d => ({ id: d.id, ...d.data() }));

}

// ── Bugün geçen yıl ─────────────────────────────────────────
// Sunucu her gece onThisDay/{coupleId}_{gün} kaydını hazırlar.

function istanbulToday() {

    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Istanbul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());

}

// callback(kayıt ya da null)
function listenOnThisDay(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) {
            callback(null);
            return;
        }

        unsubscribe = onSnapshot(
            doc(db, "onThisDay", `${coupleId}_${istanbulToday()}`),
            snap => callback(snap.exists() ? { id: snap.id, ...snap.data() } : null),
            error => {
                console.warn("Bugün geçen yıl okunamadı:", error);
                callback(null);
            }
        );

    });

    return () => unsubscribe?.();

}

// items: [{ collection, id, label, months }] → kayıtların kendisi
async function getOnThisDayItems(items) {

    const results = await Promise.all(items.map(async item => {

        try {

            const snap = await getDoc(doc(db, item.collection, item.id));

            return snap.exists() ? { ...item, data: { id: snap.id, ...snap.data() } } : null;

        } catch {

            return null;

        }

    }));

    return results.filter(Boolean);

}

// ── Yakınlık ────────────────────────────────────────────────
// Bkz. js/proximity.js ve functions/index.js → reportPresence

// Çift kaydının tamamını dinle (yakınlık durumu, izinler)
function listenCouple(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) return;

        unsubscribe = onSnapshot(
            doc(db, "couples", coupleId),
            snap => callback(snap.data() || {}),
            error => console.warn("Çift kaydı dinlenemedi:", error)
        );

    });

    return () => unsubscribe?.();

}

// ── Premium (yönetici: hediye) ─────────────────────────────

async function amIAdmin() {

    if (!auth.currentUser) return false;

    try {
        const result = await httpsCallable(functions, "amIAdmin")({});
        return !!result.data?.admin;
    } catch {
        return false;
    }

}

async function callAdmin(name, data) {

    try {
        const result = await httpsCallable(functions, name)(data);
        return result.data;
    } catch (error) {
        // functions → HttpsError mesajı: USER_NOT_FOUND, NO_COUPLE…
        throw new Error(error?.message || "ADMIN_FAILED");
    }

}

async function adminGrantPremium({ email, days, note }) {
    return callAdmin("adminGrantPremium", { email, days, note });
}

async function adminRevokePremium({ email }) {
    return callAdmin("adminRevokePremium", { email });
}

async function adminListPremium() {
    const data = await callAdmin("adminListPremium", {});
    return data?.rows || [];
}

async function setProximityOptIn(enabled) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    await updateDoc(doc(db, "couples", coupleId), {
        [`proximityOptIn.${user.uid}`]: enabled ? true : deleteField()
    });

    if (!enabled) {
        await httpsCallable(functions, "clearPresence")({}).catch(() => {});
    }

}

async function reportPresence(lat, lng, accuracy) {

    try {
        const result = await httpsCallable(functions, "reportPresence")({ lat, lng, accuracy });
        return result.data;
    } catch (error) {
        throw callableError(error);
    }

}

// Bu ayın "yan yana" günleri: callback(gün listesi)
function listenTogetherMonth(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) return;

        const month = istanbulToday().slice(0, 7);

        unsubscribe = onSnapshot(
            doc(db, "togetherDays", `${coupleId}_${month}`),
            snap => callback(snap.exists() ? (snap.get("days") || []) : []),
            error => {
                console.warn("Yan yana günler okunamadı:", error);
                callback([]);
            }
        );

    });

    return () => unsubscribe?.();

}

// Bir yılın aylık "yan yana" günleri
async function getTogetherYear(year) {

    const coupleId = await getMyCouple();

    if (!coupleId) return [];

    const snap = await getDocs(query(
        collection(db, "togetherDays"),
        where("coupleId", "==", coupleId),
        where("year", "==", year)
    ));

    return snap.docs.map(d => ({ id: d.id, ...d.data() }));

}

// ── Şifre sıfırlama ve hesap silme ──────────────────────────

async function sendPasswordReset(email) {

    // Firebase'in gönderdiği e-posta Türkçe olsun
    auth.languageCode = "tr";

    await sendPasswordResetEmail(auth, email);

}

// ── Bildirim türleri (js/notifications.js) ──────────────────

// Günün Sorusu: cevapları açılan ve okunan günler (js/questions.js)
async function markQuestionSeen(days) {

    const user = auth.currentUser;

    if (!user) throw new Error("NOT_SIGNED_IN");

    const list = (Array.isArray(days) ? days : [days]).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));

    if (!list.length) return;

    await updateDoc(doc(db, "users", user.uid), { questionSeen: arrayUnion(...list) });

}

// Sevgili olunan tarih ("YYYY-MM-DD"), Ayarlar'dan değiştirilebilir
async function setCoupleStartDate(startDate) {

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error("BAD_DATE");

    const coupleId = await getMyCouple();

    if (!coupleId) throw new Error("NO_COUPLE");

    await updateDoc(doc(db, "couples", coupleId), { startDate });

}

// Adını değiştir (Ayarlar → Adım)
async function setMyName(name) {

    const user = auth.currentUser;

    if (!user) throw new Error("NOT_SIGNED_IN");

    const clean = String(name || "").trim().slice(0, 30);

    if (!clean) throw new Error("EMPTY_NAME");

    await updateDoc(doc(db, "users", user.uid), { name: clean });

}

// Kalbim (app.js → HEART_CHOICES)
async function setMyHeart(heart) {

    const user = auth.currentUser;

    if (!user) throw new Error("NOT_SIGNED_IN");

    await updateDoc(doc(db, "users", user.uid), { heart });

}

async function setNotifyPref(key, value) {

    const user = auth.currentUser;

    if (!user) throw new Error("NOT_SIGNED_IN");

    await updateDoc(doc(db, "users", user.uid), {
        [`notifyPrefs.${key}`]: !!value
    });

}

// ── Şu an dinliyorum (js/nowplaying.js) ─────────────────────
// Tek belge: nowPlaying/{uid}. 3 dakika sonra görünmez olur; Spotify'da
// sunucu süreyi şarkının uzunluğuna çeker. Süresi geçenleri sunucu siler.

const NOW_PLAYING_MS = 3 * 60 * 1000;

async function shareNowPlaying({ link, platform, title, artist, cover }) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) throw new Error("COUPLE_NOT_FOUND");

    const clip = (v, n) => (v ? String(v).slice(0, n) : "");

    await setDoc(doc(db, "nowPlaying", user.uid), {
        uid: user.uid,
        coupleId,
        link: clip(link, 480),
        platform: platform || null,
        title: clip(title, 200),
        artist: clip(artist, 200),
        cover: cover ? clip(cover, 480) : null,
        shareId: Math.random().toString(36).slice(2, 12),
        sharedAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + NOW_PLAYING_MS)
    });

}

async function stopNowPlaying() {

    const user = auth.currentUser;

    if (!user) return;

    await deleteDoc(doc(db, "nowPlaying", user.uid)).catch(() => {});

}

function listenNowPlaying(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) return;

        const q = query(collection(db, "nowPlaying"), where("coupleId", "==", coupleId));

        unsubscribe = onSnapshot(q, snapshot => {

            callback(snapshot.docs.map(d => {
                const data = d.data();
                return {
                    ...data,
                    uid: data.uid || d.id,
                    expiresAt: data.expiresAt?.toMillis?.() || 0
                };
            }));

        }, error => console.warn("Şu an dinlenen alınamadı:", error));

    });

    return () => unsubscribe?.();

}

// Şarkılarımız'ın üstündeki "Son dinlenen" (sunucu yazar: lastPlayed/{coupleId})
function listenLastPlayed(callback) {

    let unsubscribe = null;
    let stopped = false;

    getMyCouple().then(coupleId => {

        if (!coupleId || stopped) return;

        unsubscribe = onSnapshot(doc(db, "lastPlayed", coupleId), snap => {
            callback(snap.exists() ? snap.data() : null);
        }, error => console.warn("Son dinlenen alınamadı:", error));

    });

    return () => {
        stopped = true;
        unsubscribe?.();
    };

}

// ── Partner pili (js/battery.js) ────────────────────────────

async function saveMyBattery({ level, charging }) {

    const user = auth.currentUser;
    const coupleId = await getMyCouple();

    if (!user || !coupleId) return;

    await setDoc(doc(db, "battery", user.uid), {
        uid: user.uid,
        coupleId,
        level: Math.max(0, Math.min(100, Math.round(level))),
        charging: !!charging,
        at: serverTimestamp()
    });

}

async function deleteMyBattery() {

    const user = auth.currentUser;

    if (!user) return;

    await deleteDoc(doc(db, "battery", user.uid)).catch(() => {});

}

function listenCoupleBattery(callback) {

    let unsubscribe = null;

    getMyCouple().then(coupleId => {

        if (!coupleId) return;

        const q = query(collection(db, "battery"), where("coupleId", "==", coupleId));

        unsubscribe = onSnapshot(q, snapshot => {

            const map = {};

            snapshot.docs.forEach(d => {
                const data = d.data();
                map[data.uid || d.id] = {
                    ...data,
                    at: data.at?.toMillis?.() || Date.now()
                };
            });

            callback(map);

        }, error => console.warn("Pil bilgisi dinlenemedi:", error));

    });

    return () => unsubscribe?.();

}

// ── E-posta doğrulama (js/verify.js) ────────────────────────

async function sendVerificationEmail() {

    const user = auth.currentUser;

    if (!user || user.emailVerified) return false;

    auth.languageCode = "tr";

    await sendEmailVerification(user);

    return true;

}

// Doğrulama bağlantısına başka bir uygulamada (e-posta) basılmış
// olabilir: güncel durumu sunucudan al
async function refreshEmailVerified() {

    const user = auth.currentUser;

    if (!user) return null;

    try { await reload(user); } catch {}

    return {
        verified: !!auth.currentUser?.emailVerified,
        usesPassword: (auth.currentUser?.providerData || []).some(p => p.providerId === "password"),
        createdAt: Date.parse(auth.currentUser?.metadata?.creationTime || "") || 0,
        email: auth.currentUser?.email || ""
    };

}

// Şifreyle yeniden doğrula, sonra sunucuda hesabı ve verileri sil
async function deleteMyAccount(password) {

    const user = auth.currentUser;

    if (!user?.email) throw new Error("NOT_SIGNED_IN");

    await reauthenticateWithCredential(
        user,
        EmailAuthProvider.credential(user.email, password)
    );

    // Yeni giriş zamanı sunucuya taze bir kimlik kartıyla gitsin
    await user.getIdToken(true);

    try {
        await httpsCallable(functions, "deleteAccount")({});
    } catch (error) {
        throw callableError(error);
    }

    await signOut(auth).catch(() => {});

}

window.firebase = {
    setNotifyPref,
    shareNowPlaying,
    stopNowPlaying,
    listenNowPlaying,
    listenLastPlayed,
    saveMyBattery,
    deleteMyBattery,
    listenCoupleBattery,
    sendVerificationEmail,
    refreshEmailVerified,
    saveConsent,
    sendPasswordReset,
    deleteMyAccount,
    listenCouple,
    getCoupleSummary,
    setMyHeart,
    setMyName,
    setCoupleStartDate,
    markQuestionSeen,
    getWrapped,
    setDreamPhoto,
    listenReminders,
    listenFridge,
    listenNotebook,
    listenLove,
    saveCoupon,
    deleteCoupon,
    buyCoupon,
    markCouponDone,
    setJarGoal,
    jarDeposit,
    setOnline,
    listenOnline,
    sendHeartbeat,
    getSongMeta,
    listenHeartbeats,
    listenChains,
    saveChain,
    joinHeartbeatLive,
    listenGames,
    createGame,
    advanceGame,
    answerGame,
    addNotebookEntry,
    updateNotebookEntry,
    deleteNotebookEntry,
    setFridgeNote,
    clearFridgeNote,
    heartFridgeNote,
    addReminder,
    updateReminder,
    deleteReminder,
    removeDreamPhoto,
    refreshUsage,
    reorderSliderImages,
    amIAdmin,
    adminGrantPremium,
    adminRevokePremium,
    adminListPremium,
    setProximityOptIn,
    reportPresence,
    listenTogetherMonth,
    getTogetherYear,
    listenOnThisDay,
    getOnThisDayItems,
    listenMoods,
    setMood,
    sendNudge,
    listenWater,
    addWater,
    getWaterSettings,
    saveWaterSettings,
    getWaterHistory,
    getMoodLogs,
    listenQuestions,
    listenMyAnswers,
    ensureTodayQuestion,
    answerQuestion,
    addCustomQuestion,
    reactToQuestion,
    enableWebPush,
    disableWebPush,
    listenLetters,
    listenMyLetterContents,
    sealLetter,
    updateLetter,
    deleteLetter,
    openLetterNow,
    markLetterRead,
    listLegacyImages,
    attachLegacyImage,
    addMiss,
    listenTodayMisses,
    registerUser,
    loginUser,
    logoutUser,
    listenAuth,
    getCurrentAuthUser,
    getUserProfile,
    getCurrentUserName,

    createUserProfile,

    addMemory,
    addPhoto,
    getPhotos,
    getSliderImages,
    getMemories,
    deletePhoto,
    deleteMemory,
    markMemoriesSeen,
    listenMemories,

    addSong,
    updateSong,
    setFavorite,
    updateSliderCrop,
    markSeen,
    savePushToken,
    removePushToken,
    updateCoupleStreak,
    listenCoupleStreak,
    addSliderImage,
    deleteSliderImage,
    listenSliderImages,
    addEvent,
    getEvents,
    listenEvents,
    updateEvent,
    deleteEvent,
    listenSongs,
    deleteSong,
    markSongsSeen,
    addDream,
    getDreams,
    listenDreams,
    updateDream,
    deleteDream,

    createCouple,
    getMyInviteCode,
    joinCouple,
    getMyCouple,
    getMyCoupleData,
    getUserProfile,
    getUserProfileByUid,
    cancelMyCouple
};
