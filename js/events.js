let START_DATE = null;

let EVENTS = [];
let selectedEventId = null;

function updateDailyMessage() {
  
  const today = new Date();
  
    // Yılın kaçıncı günü?
  const start = new Date(today.getFullYear(), 0, 0);
  const diff = today - start;
  const oneDay = 1000 * 60 * 60 * 24;
  const dayOfYear = Math.floor(diff / oneDay);
  
  const index = dayOfYear % DAILY_MESSAGES.length;
  
  const message = DAILY_MESSAGES[index];
  
  document.getElementById("dailyTitle").textContent =
    message.title;
  
  document.getElementById("dailyBadge").textContent =
    message.category;
  
  document.getElementById("dailyMessage").textContent =
    message.text;
}

function today() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function nextOccurrence(month, day) {
  const now = today();
  const year = now.getFullYear();
  let d = new Date(year, month - 1, day);
  d.setHours(0, 0, 0, 0);
  // Bugün dahil, sadece dünden önce ise gelecek yıla al
  if (d < now) d = new Date(year + 1, month - 1, day);
  return d;
}

function daysUntil(date) {
  return Math.round((date - today()) / 86400000);
}

function formatDate(month, day) {
  const months = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  return `${day} ${months[month - 1]}`;
}

function updateCounter() {

  if (!START_DATE) return;

  const now = today();

  const diff =
    Math.floor((now - START_DATE) / 86400000);

  document.getElementById('dayCount').textContent =
    diff;

  document.getElementById('weekCount').textContent =
    Math.floor(diff / 7);

  document.getElementById('monthCount').textContent =
    calculateMonths(START_DATE, now);

  // Başlangıç tarihini ekranda göster
  const months = [
    'Ocak', 'Şubat', 'Mart', 'Nisan',
    'Mayıs', 'Haziran', 'Temmuz', 'Ağustos',
    'Eylül', 'Ekim', 'Kasım', 'Aralık'
  ];

  const day = START_DATE.getDate();
  const month = months[START_DATE.getMonth()];
  const year = START_DATE.getFullYear();

  document.getElementById('sinceDate').textContent =
    `${day} ${month} ${year}`;

  renderCounterMilestone(diff);
}

// Bir sonraki dönüm noktası: 1000'e kadar her 100, sonra her 500 gün
function nextDayMilestone(days) {
  const step = days < 1000 ? 100 : 500;
  return (Math.floor(days / step) + 1) * step;
}

function isDayMilestone(days) {
  return days > 0 && (days < 1000 ? days % 100 === 0 : days % 500 === 0);
}

function renderCounterMilestone(days) {

  const side = document.querySelector('.counter-side');
  if (!side) return;

  let el = document.getElementById('counterNext');
  if (!el) {
    el = document.createElement('div');
    el.id = 'counterNext';
    el.className = 'counter-next';
    side.appendChild(el);
  }

  const today = isDayMilestone(days);
  document.querySelector('.counter-card')?.classList.toggle('milestone', today);

  if (days < 0) {
    el.textContent = '';
    return;
  }

  if (today) {
    el.innerHTML = `🎉 Bugün tam <b>${days}.</b> gününüz!`;
    return;
  }

  const next = nextDayMilestone(days);
  el.innerHTML = `✨ <b>${next}.</b> güne ${next - days} gün`;
}

function renderEvents() {
  const list = document.getElementById('eventsList');

  const sorted = EVENTS.map(e => {
    const next = nextOccurrence(e.month, e.day);
    const days = daysUntil(next);
    return { ...e, next, days };
  }).sort((a, b) => a.days - b.days);

  // Hiç özel gün yoksa boş başlık kalmasın
  if (!sorted.length) {
    list.innerHTML = `
      <button class="home-events-empty" type="button" onclick="openCard('our-calendar')">
        <span>📅</span>
        <span><b>Önemli günlerinizi ekleyin</b><small>Yıldönümü, doğum günleri… yaklaşınca hatırlatalım.</small></span>
        <span class="home-events-go">›</span>
      </button>`;
    return;
  }

  // Ana sayfada sadece en yakın 3 gün; tamamı Takvim sayfasında
  list.innerHTML = sorted.slice(0, 3).map(e => {
    const isToday = e.days === 0;
    const isSoon = e.days > 0 && e.days <= 7;
    const cls = isToday ? 'today' : isSoon ? 'soon' : '';

    const countdown = isToday
      ? `<span class="badge-today">Bugün! 🎉</span>`
      : `<div class="event-days">${e.days}</div><div class="event-days-label">gün kaldı</div>`;

    return `
      <div class="event-card ${cls}">
        <div class="event-icon">${e.emoji}</div>
        <div class="event-info">
          <div class="event-name">${e.name}</div>
          <div class="event-date">${formatDate(e.month, e.day)}</div>
        </div>
        <div class="event-countdown">${countdown}</div>
      </div>
    `;
  }).join('');
}

function loadNextEvent() {

    // "Yaklaşan Özel Gün" kartı ana sayfadan kaldırıldı;
    // eski çağrılar hata vermesin diye kart yoksa çık.
    if (!document.getElementById("nextEventName")) return;

    const today = new Date();

    let closestEvent = null;
    let minDays = Infinity;

    EVENTS.forEach(event => {

        const eventDate = new Date(
            today.getFullYear(),
            event.month - 1,
            event.day
        );

        // Bu yıl geçtiyse gelecek yılı kullan
        if (eventDate < today) {
            eventDate.setFullYear(today.getFullYear() + 1);
        }

        // Saat farkından kaynaklanan hataları önlemek için
        eventDate.setHours(0, 0, 0, 0);

        const now = new Date(today);
        now.setHours(0, 0, 0, 0);

        const diffDays = Math.round(
            (eventDate - now) / (1000 * 60 * 60 * 24)
        );

        if (diffDays < minDays) {
            minDays = diffDays;
            closestEvent = event;
        }

    });

    if (!closestEvent) return;

    document.getElementById("nextEventName").textContent =
        `${closestEvent.emoji} ${closestEvent.name}`;
    
    const eventDate = new Date(
        today.getFullYear(),
        closestEvent.month - 1,
        closestEvent.day
    );
    
    if (eventDate < today) {
        eventDate.setFullYear(today.getFullYear() + 1);
    }
    
    const dateText = eventDate.toLocaleDateString("tr-TR", {
        day: "numeric",
        month: "long",
        year: "numeric"
    });
    
    let remainText;
    
    if (minDays === 0) {
        remainText = "Bugün 🎉";
    }
    else if (minDays === 1) {
        remainText = "Yarın";
    }
    else {
        remainText = `${minDays} gün kaldı`;
    }
    
    document.getElementById("nextEventInfo").textContent =
        `📅 ${dateText} • ${remainText}`;

}

function startMidnightUpdater() {
    const now = new Date();

    const msToMidnight =
        new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 1
        ) - now;

    setTimeout(() => {

        updateCounter();
        renderEvents();
        loadNextEvent();

        setInterval(() => {
            updateCounter();
            renderEvents();
            loadNextEvent();
        }, 86400000);

    }, msToMidnight);
}

function calculateMonths(start, end){

    let months =
        (end.getFullYear() - start.getFullYear()) * 12 +
        (end.getMonth() - start.getMonth());

    if(end.getDate() < start.getDate()){
        months--;
    }

    return months;
}


async function initEvents() {

    window.firebase.listenEvents(events => {

        EVENTS = events;

        updateCounter();
        renderEvents();
        loadNextEvent();
        renderCalendarEvents();

    });

}

function openEventForm() {

    prepareEventForm();

    const form = document.getElementById("eventForm");
    const container = document.getElementById("eventFormContainer");

    container.appendChild(form);

    form.style.display = "block";

    document.getElementById("modalOverlay").classList.add("active");
    document.getElementById("eventModal").classList.add("active");

}

function closeEventForm(){

    document.getElementById("modalOverlay").classList.remove("active");
    document.getElementById("eventModal").classList.remove("active");

    setTimeout(()=>{

        document.getElementById("eventForm").style.display="none";

    },300);

}

function limitEventEmoji(input) {
    const segments = [...new Intl.Segmenter(undefined, {
        granularity: "grapheme"
    }).segment(input.value)];

    if (segments.length > 1) {
        input.value = segments[0].segment;
    }
}

function closeModal(){

    if(document.getElementById("deleteAccountModal")?.classList.contains("active")){
        closeDeleteAccount();
        return;
    }

    if(document.getElementById("togetherStatsModal")?.classList.contains("active")){
        closeTogetherStats();
        return;
    }

    if(document.getElementById("moodHistoryModal")?.classList.contains("active")){
        closeMoodHistory();
        return;
    }

    if(document.getElementById("questionModal")?.classList.contains("active")){
        closeQuestionModal();
        return;
    }

    if(document.getElementById("customQuestionModal")?.classList.contains("active")){
        closeCustomQuestion();
        return;
    }

    if(document.getElementById("letterModal")?.classList.contains("active")){
        closeLetterComposer();
        return;
    }

    if(document.getElementById("letterReader")?.classList.contains("active")){
        closeLetterReader();
        return;
    }

    if(document.getElementById("songModal").classList.contains("active")){
        closeSongForm();
        return;
    }

    if(document.getElementById("eventModal").classList.contains("active")){
        closeEventForm();
        return;
    }

}

function prepareEventForm(){

    const daySelect=document.getElementById("eventDay");
    const monthSelect=document.getElementById("eventMonth");

    if(daySelect.options.length===1){

        for(let i=1;i<=31;i++){

            daySelect.innerHTML+=`<option value="${i}">${i}</option>`;

        }

    }

    if(monthSelect.options.length===1){

        const months=[
            "Ocak","Şubat","Mart","Nisan",
            "Mayıs","Haziran","Temmuz","Ağustos",
            "Eylül","Ekim","Kasım","Aralık"
        ];

        months.forEach((month,index)=>{

            monthSelect.innerHTML+=`
                <option value="${index+1}">
                    ${month}
                </option>
            `;

        });

    }

}

async function saveEvent(){

    const emoji = document.getElementById("eventEmoji").value.trim();
    const name = document.getElementById("eventName").value.trim();
    const day = Number(document.getElementById("eventDay").value);
    const month = Number(document.getElementById("eventMonth").value);
    const repeatYearly = document.getElementById("eventRepeat").checked;

    if(!emoji || !name || !day || !month){

        showToast("Lütfen tüm alanları doldur ❤️");
        return;

    }

    try{

        await window.firebase.addEvent({

            emoji,
            name,
            day,
            month,
            repeatYearly

        });

        closeEventForm();

        document.getElementById("eventEmoji").value="";
        document.getElementById("eventName").value="";
        document.getElementById("eventDay").value="";
        document.getElementById("eventMonth").value="";
        document.getElementById("eventRepeat").checked=true;



        showToast("Özel gün eklendi 🎉");

    }catch(error){

        console.error(error);
        showToast("Bir hata oluştu");

    }

}

function renderCalendarEvents(){

    const container=document.getElementById("calendarEventsList");

    if(!container) return;

    if(EVENTS.length===0){

        container.innerHTML=calendarSuggestionsHtml(true);

        return;

    }

    const monthNames=[
        "Ocak","Şubat","Mart","Nisan",
        "Mayıs","Haziran","Temmuz","Ağustos",
        "Eylül","Ekim","Kasım","Aralık"
    ];

    const sortedEvents = EVENTS.map(e => {

        const next = nextOccurrence(e.month, e.day);
        const days = daysUntil(next);

        return {
            ...e,
            days
        };

    }).sort((a, b) => a.days - b.days);

    container.innerHTML = sortedEvents.map(event => {

        const isToday = event.days === 0;
        const isSoon = event.days > 0 && event.days <= 7;

        const cls = isToday
            ? "today"
            : isSoon
            ? "soon"
            : "";

        const countdown = isToday
            ? `<span class="badge-today">Bugün! 🎉</span>`
            : `
                <div class="event-days">${event.days}</div>
                <div class="event-days-label">gün kaldı</div>
            `;

        return `

            <div class="event-card ${cls}">

                <div class="event-icon">
                    ${event.emoji}
                </div>

                <div class="event-info">

                    <div class="event-name">
                        ${event.name}
                    </div>

                    <div class="event-date">
                        ${formatDate(event.month, event.day)}
                    </div>

                </div>

                <div class="event-countdown">

                    ${countdown}

                </div>

                <button
                    class="event-menu-btn"
                    aria-label="Seçenekler"
                    onclick="event.stopPropagation(); openEventMenu('${event.id}')">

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

            </div>

        `;

    }).join("");

    // Az özel gün varsa eksik önerileri listenin altında göster (guide.js)
    if (sortedEvents.length < 5 && typeof calendarSuggestionsHtml === "function") {
        container.insertAdjacentHTML("beforeend", calendarSuggestionsHtml(false));
    }

    if (typeof renderBizInfo === "function") renderBizInfo();

}

function openEventMenu(id){

    currentActionType = "event";
    currentActionId = id;

    document.getElementById("actionOverlay").classList.add("active");
    document.getElementById("actionSheet").classList.add("active");

}

async function deleteSelectedEvent(){

    if(!selectedEventId) return;

    await window.firebase.deleteEvent(selectedEventId);

    selectedEventId = null;

    closeActionMenu();

    showToast("Özel gün silindi 🗑️");

}