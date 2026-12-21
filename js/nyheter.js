/**
 * Renderar "Aktuellt" på förstasidan från data/nyheter.json.
 *
 * Datan kommer från Nyheter-Sheet:en i Drive, en rad per nyhet:
 *   Rubrik | Text | Datum | Tid | Plats | Visa till
 *
 *  - Rubrik    — obligatorisk; rader utan rubrik visas inte
 *  - Datum     — YYYY-MM-DD. Gör nyheten till en händelse: datumet visas som
 *                en kalenderbricka och besökaren kan lägga in den i sin kalender.
 *                Händelsen försvinner av sig själv dagen efter.
 *  - Tid       — t.ex. 16:00 (valfri; utan tid blir det en heldagshändelse)
 *  - Plats     — valfri
 *  - Visa till — YYYY-MM-DD (valfri). Styr när nyheten tas bort, och går före Datum.
 *
 * Utan Datum och Visa till ligger nyheten kvar tills raden tas bort ur arket.
 */

(async function () {
  const container = document.getElementById('nyheter');
  if (!container) return;

  // Händelser antas vara två timmar när kalenderfilen skapas
  const EVENT_HOURS = 2;

  // Tidszonsdefinition så att Outlook och Apple Kalender tolkar klockslaget som svensk tid
  const STOCKHOLM_TZ = [
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Stockholm',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'TZNAME:CEST',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'TZNAME:CET',
    'DTSTART:19701025T030000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  let data;
  try {
    const res = await fetch('data/nyheter.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
  } catch (err) {
    // Tyst fail — utan fil visas ingen Aktuellt-sektion
    console.warn('nyheter: kunde inte ladda data/nyheter.json', err);
    return;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const items = (Array.isArray(data.items) ? data.items : [])
    .map((item) => ({ ...item, date: parseDate(item.datum), time: parseTime(item.tid) }))
    .filter((item) => item.rubrik && isVisible(item));

  if (items.length === 0) return;

  const section = document.createElement('section');
  section.className = 'nyheter';
  section.setAttribute('aria-label', 'Aktuellt');
  const inner = document.createElement('div');
  inner.className = 'container nyheter-list';
  items.forEach((item) => inner.appendChild(renderItem(item)));
  section.appendChild(inner);
  container.appendChild(section);

  function isVisible(item) {
    const until = parseDate(item.visa_till) || item.date;
    if (item.visa_till && !parseDate(item.visa_till)) {
      console.warn(`nyheter: "Visa till" för "${item.rubrik}" har fel format. Använd YYYY-MM-DD.`);
    }
    return !until || today <= until;
  }

  function renderItem(item) {
    const article = document.createElement('article');
    article.className = 'nyhet';

    if (item.date) {
      const badge = document.createElement('div');
      badge.className = 'nyhet-datum';
      badge.setAttribute('aria-hidden', 'true');
      badge.innerHTML = `
        <span class="nyhet-manad">${esc(item.date.toLocaleDateString('sv-SE', { month: 'short' }).replace('.', ''))}</span>
        <span class="nyhet-dag">${item.date.getDate()}</span>`;
      article.appendChild(badge);
    }

    const content = document.createElement('div');
    content.className = 'nyhet-content';

    const meta = [];
    if (item.date) {
      meta.push(capitalize(item.date.toLocaleDateString('sv-SE', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      })));
    } else if (item.datum) {
      meta.push(item.datum); // okänt format — visa som det står
    }
    if (item.time) meta.push(`kl. ${item.time}`);
    if (item.plats) meta.push(item.plats);

    content.innerHTML = `
      <div class="nyhet-label">Aktuellt</div>
      <h2>${esc(item.rubrik)}</h2>
      ${meta.length ? `<p class="nyhet-meta">${meta.map(esc).join(' · ')}</p>` : ''}
      ${item.text ? `<p>${esc(item.text).replace(/\n/g, '<br>')}</p>` : ''}`;

    if (item.date) {
      const actions = document.createElement('div');
      actions.className = 'nyhet-actions';

      const ics = document.createElement('button');
      ics.type = 'button';
      ics.className = 'btn btn-primary';
      ics.textContent = 'Lägg till i kalendern';
      ics.addEventListener('click', () => downloadIcs(item));

      const google = document.createElement('a');
      google.className = 'nyhet-google';
      google.href = googleCalendarUrl(item);
      google.target = '_blank';
      google.rel = 'noopener';
      google.textContent = 'eller i Google Kalender';

      actions.appendChild(ics);
      actions.appendChild(google);
      content.appendChild(actions);
    }

    article.appendChild(content);
    return article;
  }

  // --- Datum & tid --------------------------------------------------------

  function parseDate(s) {
    const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d) ? null : d;
  }

  // Sheets gör ofta om "16:00" till "16:00:00"; "16.00" och "kl 16" förekommer också
  function parseTime(s) {
    const m = String(s || '').match(/(\d{1,2})(?:[:.](\d{2}))?/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2] || 0);
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  // Start och slut som "YYYYMMDDTHHMMSS" (lokal tid) eller "YYYYMMDD" (heldag)
  function eventRange(item) {
    const d = item.date;
    if (!item.time) {
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      return { allDay: true, start: ymd(d), end: ymd(next) };
    }
    const [h, min] = item.time.split(':').map(Number);
    // Räkna i UTC-fält för att slippa sommartidsglapp; värdena är ändå "flytande" lokal tid
    const start = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), h, min));
    const end = new Date(start.getTime() + EVENT_HOURS * 3600 * 1000);
    return { allDay: false, start: stamp(start), end: stamp(end) };
  }

  function ymd(d) {
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  function stamp(d) {
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
      + `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  // --- Kalender -----------------------------------------------------------

  function googleCalendarUrl(item) {
    const r = eventRange(item);
    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: item.rubrik,
      dates: `${r.start}/${r.end}`,
      ctz: 'Europe/Stockholm',
    });
    if (item.plats) params.set('location', item.plats);
    if (item.text) params.set('details', `${item.text}\n\nhttps://barafiber.se/`);
    return `https://calendar.google.com/calendar/render?${params}`;
  }

  function downloadIcs(item) {
    const r = eventRange(item);
    const now = new Date();
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Bara Fiber//barafiber.se//SV',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      ...(r.allDay ? [] : STOCKHOLM_TZ),
      'BEGIN:VEVENT',
      `UID:${ymd(item.date)}-${slug(item.rubrik)}@barafiber.se`,
      `DTSTAMP:${stamp(now)}Z`,
      r.allDay ? `DTSTART;VALUE=DATE:${r.start}` : `DTSTART;TZID=Europe/Stockholm:${r.start}`,
      r.allDay ? `DTEND;VALUE=DATE:${r.end}` : `DTEND;TZID=Europe/Stockholm:${r.end}`,
      `SUMMARY:${icsText(item.rubrik)}`,
      ...(item.plats ? [`LOCATION:${icsText(item.plats)}`] : []),
      ...(item.text ? [`DESCRIPTION:${icsText(item.text)}`] : []),
      'URL:https://barafiber.se/',
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    const body = lines.map(fold).join('\r\n') + '\r\n';
    const blob = new Blob([body], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug(item.rubrik) || 'handelse'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function icsText(s) {
    return String(s)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  // RFC 5545: rader längre än 75 byte bryts, fortsättningsrader börjar med mellanslag
  function fold(line) {
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const parts = [];
    let current = '';
    let bytes = 0;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      const limit = parts.length === 0 ? 75 : 74;
      if (bytes + n > limit) {
        parts.push(current);
        current = '';
        bytes = 0;
      }
      current += ch;
      bytes += n;
    }
    parts.push(current);
    return parts.join('\r\n ');
  }

  function slug(s) {
    return String(s).toLowerCase()
      .replace(/[åä]/g, 'a').replace(/ö/g, 'o')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})();

