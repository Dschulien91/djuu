/* Djuu family calendar (Wir › Kalender), in the views of a usual calendar app: Terminübersicht (agenda, the default on
   phones), Tag, 3 Tage, Woche (hour grids, the default on wide screens) and Monat; the last view and date are kept per device.
   It shows the own entries of the Wir, Bringen/Abholen with a weekly plan and "Ich übernehme", Kita-Schließtage per child,
   birthdays from the children's birth dates (family group only: helpers never get birth dates), the school holidays
   (FAM_BREAKS, app.js), the saved Djuu events with real dates (store.savedOffers, read only, a tap opens the offer) and
   linked calendars of the people (Google, Apple, Outlook: collection cal_links, read by the server, read only here).
   The "Kalender" panel switches each of them on or off on this device.
   Entries live in store.cal and are synced like the lists (sync.js, collection cal_entries, access area "Kalender":
   'view' reads, 'edit' adds and changes). The calendar subscription (Einstellungen › Familienkalender) carries them too.
   One occurrence of a repeating entry can be changed or removed on its own ("Nur dieser Termin", e.changes, see sync.js).
   Calm: no pop-ups, no badges; reminders only as alarms in the subscribed calendar (and push, Einstellungen › Mitteilungen).
   Loaded after looks.js and sync.js (readJson, writeJson, api, auth); wraps renderPanel (app.js) to follow each redraw. */
'use strict'; // i18n-skip

store.cal = Array.isArray(store.cal) ? store.cal : [];
// screen state, not saved (series: the entry as stored, while one occurrence is edited); view and date are kept per device
const CAL = { span: 8, edit: null, plan: null, series: null, view: 'agenda', date: '', menu: '', pick: '', scroll: null, link: null, ext: null, info: null, busy: false, swiped: 0, tipNow: false };
// linked calendars as last read from the server: [{ id, member, scope, name, color, status, last_ok, last_error, updated, events }]
const CALX = { links: [], at: 0, fam: '', loading: false, missing: false, idx: null };
const CAL_VIEW_KEY = 'djuu.calview', CAL_LAYER_KEY = 'djuu.callayers', CAL_LINK_KEY = 'djuu.callinks';

const CAL_KINDS = () => [['event', tl('Termin')], ['pickup', tl('Abholen')], ['dropoff', tl('Bringen')], ['closed', tl('Kita zu')]];
const CAL_REPEATS = () => [['', tl('Einmal')], ['weekly', tl('Jede Woche')], ['biweekly', tl('Alle zwei Wochen')], ['monthly', tl('Jeden Monat')], ['yearly', tl('Jedes Jahr')]];
// reminders like Google Calendar (up to 3); entries without a time remind at 9:00 of their day or days before
const CAL_ALARMS = timed => timed
  ? [['PT0M', tl('Zum Beginn')], ['PT5M', tl('5 Min. vorher')], ['PT10M', tl('10 Min. vorher')], ['PT15M', tl('15 Min. vorher')], ['PT30M', tl('30 Min. vorher')], ['PT1H', tl('1 Std. vorher')], ['PT2H', tl('2 Std. vorher')], ['P1D', tl('1 Tag vorher')], ['P2D', tl('2 Tage vorher')], ['P1W', tl('1 Woche vorher')]]
  : [['PT0M', tl('Am Tag um 9 Uhr')], ['P1D', tl('1 Tag vorher um 9 Uhr')], ['P2D', tl('2 Tage vorher um 9 Uhr')], ['P1W', tl('1 Woche vorher um 9 Uhr')]];
const PLAN_DAYS = [0, 1, 2, 3, 4]; // Mo–Fr
const calEdit = () => perm('cal') === 'edit';
// hidden while the server has no calendar yet (an app update before the server update)
const calSee = () => signedIn() && perm('cal') !== 'none' && !(typeof MISSING !== 'undefined' && MISSING.has('cal_entries'));
const dOf = k => new Date(k + 'T12:00');
const kOf = d => ymd(d);
const isYmd = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const isHm = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ''));

// ---------- When does an entry happen ----------
// k = 'YYYY-MM-DD'. Kita zu and one-off entries with an end date cover every day in between.
function calOn(e, k) {
  if (!isYmd(e.date) || k < e.date) return false;
  if (e.kind === 'closed' || (!e.repeat && e.end)) return k <= (e.end && e.end >= e.date ? e.end : e.date);
  if (!e.repeat) return k === e.date;
  if (e.until && k > e.until) return false;
  const a = dOf(e.date), b = dOf(k), days = Math.round((b - a) / 864e5);
  if (e.repeat === 'weekly') return days % 7 === 0;
  if (e.repeat === 'biweekly') return days % 14 === 0;
  if (e.repeat === 'monthly') return a.getDate() === b.getDate();
  if (e.repeat === 'yearly') return a.getDate() === b.getDate() && a.getMonth() === b.getMonth();
  return false;
}
// who brings or picks up on that day: a taken-over day wins
const whoOn = (e, k) => (e.overrides && Object.prototype.hasOwnProperty.call(e.overrides, k) && e.overrides[k] ? [e.overrides[k]] : (e.who || []));
// ---------- Single occurrences of a repeating entry (e.changes: { 'YYYY-MM-DD': { del } | { date, title, from, to, place, note, who, kids } }) ----------
const canChangeOne = e => !!e?.repeat && e.kind !== 'closed';
const changeOf = (e, k0) => { const c = canChangeOne(e) && e.changes && Object.prototype.hasOwnProperty.call(e.changes, k0) ? e.changes[k0] : null; return c && typeof c === 'object' && !Array.isArray(c) ? c : null; };
// the entry as it is on one occurrence (k0: the day by its rule), with that day's changes on top
function occOf(e, k0) {
  const c = changeOf(e, k0); if (!c) return e;
  const str = (v, d) => (typeof v === 'string' ? v : d), hm = (v, d) => (v === '' || isHm(v) ? v : d), ids = (v, d) => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : d);
  const from = hm(c.from, e.from);
  return { ...e, title: str(c.title, e.title), from, to: c.to !== undefined ? hm(c.to, e.to) : (c.from !== undefined ? '' : e.to), place: str(c.place, e.place), note: str(c.note, e.note), who: ids(c.who, e.who), kids: ids(c.kids, e.kids), changed: true };
}
// everything that happens on day k: [{ e (the entry), o (as it is that day), k0 (its day by the rule) }]; removed days are left out,
// a moved day appears on its new date
function occurrencesOn(k) {
  const out = [];
  for (const e of store.cal) {
    if (calOn(e, k)) { const c = changeOf(e, k); if (!(c && (c.del || (isYmd(c.date) && c.date !== k)))) out.push({ e, o: occOf(e, k), k0: k }); }
    if (canChangeOne(e) && e.changes) for (const [k0, c] of Object.entries(e.changes)) if (c && !c.del && c.date === k && k0 !== k && calOn(e, k0)) out.push({ e, o: occOf(e, k0), k0 });
  }
  return out;
}
// the person of a run on one occurrence: taken over, else the changed or planned person
const runWho = (e, o, k0) => (e.overrides && e.overrides[k0] ? [e.overrides[k0]] : (o.who || []));
const isRun = e => e.kind === 'pickup' || e.kind === 'dropoff';
const nameList = ids => ids.map(id => memberById(id)?.name).filter(Boolean);
const joinNames = list => list.length <= 1 ? (list[0] || '') : `${list.slice(0, -1).join(', ')}${tl(' und ')}${list[list.length - 1]}`;
// birthdays need the full date (year, month, day) and are for the family group only (helpers get ages, never dates)
function birthdaysOn(k) {
  const d = dOf(k), out = [];
  for (const kid of store.profile.kids) {
    if (kid.remote || String(kid.ym || '').length !== 7 || !kid.d) continue;
    const [y, m] = kid.ym.split('-').map(Number);
    if (m === d.getMonth() + 1 && +kid.d === d.getDate() && d.getFullYear() > y) out.push({ kid, age: d.getFullYear() - y });
  }
  return out;
}
const breakOn = k => (typeof FAM_BREAKS !== 'undefined' && Array.isArray(FAM_BREAKS) ? FAM_BREAKS.find(([a, z]) => a <= k && k <= z) : null);
// everything of one day, in the order a family reads it: holidays, closed days, birthdays, all-day entries, then by time
function dayItems(k) {
  const out = [];
  const br = breakOn(k);
  if (br) out.push({ type: 'ferien', title: br[2], sort: 0 });
  for (const { e, o, k0 } of occurrencesOn(k)) {
    out.push({ type: 'entry', e, o, k0, who: isRun(e) ? runWho(e, o, k0) : (o.who || []), sort: e.kind === 'closed' ? 1 : o.from ? 10 + (+o.from.slice(0, 2)) * 60 + (+o.from.slice(3, 5)) : 3 });
  }
  for (const b of birthdaysOn(k)) out.push({ type: 'bday', ...b, sort: 2 });
  return out.sort((a, b) => a.sort - b.sort);
}
// a readable line for an entry
function entryTitle(e, k) {
  const kids = joinNames(nameList(e.kids || []));
  if (e.kind === 'closed') return e.title || (kids ? tl('Kita zu: {kids}', { kids }) : tl('Kita zu'));
  if (e.kind === 'pickup') return kids ? tl('{kids} abholen', { kids }) : (e.title || tl('Abholen'));
  if (e.kind === 'dropoff') return kids ? tl('{kids} bringen', { kids }) : (e.title || tl('Bringen'));
  return e.title || tl('Termin');
}
const timeText = e => e.from ? `${e.from}${e.to ? '–' + e.to : ''}` : tl('ganztags');
// the people of an entry as small avatars in their colour
const whoAvatars = ids => ids.map(id => members().find(m => m.id === id)).filter(Boolean).map(m => avatarHtml(m, 'xs')).join('');

// ---------- What the calendar shows: the layers (Kalender panel, per device) ----------
// family entries by kind, birthdays, school holidays, saved Djuu events and every linked calendar ('x:<id>'); all on at first
const CAL_LAYERS = readJson(CAL_LAYER_KEY, {}) || {};
const layerOn = key => CAL_LAYERS[key] !== false;
const layerOf = e => (e.kind === 'closed' ? 'closed' : isRun(e) ? 'runs' : 'event');
// birthdays are for the family group only (helpers never get birth dates, so they never see them)
const calBdaySee = () => meAdult()?.grp !== 'helper';
const calSavedSee = () => perm('saved') !== 'none';
const hmOf = s => (isHm(s) ? +s.slice(0, 2) * 60 + +s.slice(3, 5) : null);
const hmText = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const CAL_COLORS = () => [['#0E8F84', tl('Petrol')], ['#1C7ED6', tl('Blau')], ['#D6336C', tl('Rosa')], ['#CC6A00', tl('Orange')], ['#6B4EE6', tl('Violett')], ['#5F6B7A', tl('Grau')]];
Object.assign(ICON, {
  down: '<path d="M6 9l6 6 6-6"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
});

// the saved Djuu events of one day (only offers with real dates, as the calendar export picks them)
function calOffersOn(k) {
  if (!layerOn('saved') || !calSavedSee()) return [];
  const day = new Date(k + 'T00:00'), out = [];
  for (const s of store.savedOffers || []) {
    const o = OFFER_BY_ID.get(s.id);
    if (!o || undated(o) || !occursOn(o, day)) continue;
    const from = hmOf(o.time_from), to = hmOf(o.time_to);
    const allDay = from == null || multiDay(o);
    out.push({ src: 'offer', kind: 'saved', key: allDay ? 'o:' + o.id : 'o:' + o.id + ':' + k, allDay, from, to: from == null ? null : to > from ? to : Math.min(1440, from + 60), title: titleOf(o), place: o.venue || '', o });
  }
  return out;
}
// the occurrences of the linked calendars, by day (built once per load)
function calExtIndex() {
  if (CALX.idx) return CALX.idx;
  const idx = new Map(), add = (k, it) => (idx.get(k) || idx.set(k, []).get(k)).push(it);
  for (const l of CALX.links) {
    (Array.isArray(l.events) ? l.events : []).forEach((ev, i) => {
      if (!ev || typeof ev !== 'object') return;
      const base = { src: 'ext', kind: 'ext', l, i, ev, title: String(ev.title || '') || tl('(ohne Titel)'), place: String(ev.loc || '') };
      if (ev.allDay) {
        if (!isYmd(ev.s) || !isYmd(ev.e)) return;
        for (let d = dOf(ev.s), n = 0; kOf(d) <= ev.e && n < 62; d = addDays(d, 1), n++) add(kOf(d), { ...base, key: `x:${l.id}:${i}`, allDay: true });
        return;
      }
      const s = +ev.s, e = Math.max(+ev.e || s, s);
      if (!isFinite(s)) return;
      const a = new Date(s), b = new Date(e > s ? e - 1 : e), long = e - s >= 864e5;
      for (let d = new Date(a.getFullYear(), a.getMonth(), a.getDate(), 12), n = 0; kOf(d) <= kOf(b) && n < 62; d = addDays(d, 1), n++) {
        const k = kOf(d), first = k === kOf(a), last = k === kOf(new Date(e));
        add(k, { ...base, key: long ? `x:${l.id}:${i}` : `x:${l.id}:${i}:${k}`, allDay: long, from: first ? a.getHours() * 60 + a.getMinutes() : 0,
          to: last ? Math.max(new Date(e).getHours() * 60 + new Date(e).getMinutes(), first ? a.getHours() * 60 + a.getMinutes() : 0) : 1440 });
      }
    });
  }
  return CALX.idx = idx;
}
// everything of one day for the views, with the layers applied: { src, kind, key, allDay, from, to (minutes), title, … }
const CAL_MEMO = new Map();
function calAll(k) {
  if (CAL_MEMO.has(k)) return CAL_MEMO.get(k);
  const out = [];
  for (const it of dayItems(k)) {
    if (it.type === 'ferien') { if (layerOn('ferien')) out.push({ ...it, src: 'ferien', kind: 'ferien', key: 'f:' + breakOn(k)[0], allDay: true }); continue; }
    if (it.type === 'bday') { if (layerOn('bday') && calBdaySee()) out.push({ ...it, src: 'bday', kind: 'bday', key: `b:${it.kid.id}:${k}`, allDay: true, title: tl('{name} wird {age}', { name: it.kid.name || tl('Kind'), age: it.age }) }); continue; }
    const e = it.e, o = it.o;
    if (!layerOn(layerOf(e))) continue;
    const from = e.kind === 'closed' ? null : hmOf(o.from), to = hmOf(o.to);
    const span = e.kind === 'closed' || (!e.repeat && e.end);
    out.push({ ...it, src: 'entry', kind: e.kind, key: span ? 'e:' + e.id : `e:${e.id}:${it.k0}`, allDay: from == null, from, to: from == null ? null : to > from ? to : Math.min(1440, from + 60), title: entryTitle(o, k), place: o.place || '' });
  }
  out.push(...calOffersOn(k));
  for (const x of calExtIndex().get(k) || []) if (layerOn('x:' + x.l.id)) out.push(x);
  const rank = it => (it.allDay ? (it.src === 'ferien' ? -3 : it.src === 'bday' ? -1 : -2) : it.from);
  out.sort((a, b) => rank(a) - rank(b));
  CAL_MEMO.set(k, out);
  return out;
}
// the colour of a linked calendar (the kinds have theirs in styles.css): a piece of a style attribute, and the whole attribute
const kindCss = it => (it.src === 'ext' ? `--c:${safeColor(it.l.color, '#0E8F84')};` : '');
const kindStyle = it => (it.src === 'ext' ? ` style="${kindCss(it)}"` : '');
// what a tap on an item does: own entries open (editors) or show (everyone else), saved events open the offer, linked ones show
function itemAct(it, k) {
  if (it.src === 'entry') return calEdit() ? ` data-calopen="${esc(it.e.id)}|${it.k0}"` : ` data-calinfo="${esc(it.e.id)}|${it.k0}|${k}"`;
  if (it.src === 'offer') return ` data-offer="${esc(it.o.id)}"`;
  if (it.src === 'ext') return ` data-calext="${esc(it.l.id)}|${it.i}"`;
  return '';
}
const itemTime = it => (it.allDay ? tl('ganztags') : `${hmText(it.from)}${it.to > it.from ? '–' + hmText(it.to) : ''}`);

// ---------- The views: Terminübersicht, Tag, 3 Tage, Woche, Monat ----------
const CAL_VIEWS = () => [['agenda', tl('Terminübersicht'), tl('Übersicht')], ['day', tl('Tag'), tl('Tag')], ['3day', tl('3 Tage'), tl('3 Tage')], ['week', tl('Woche'), tl('Woche')], ['month', tl('Monat'), tl('Monat')]];
(() => {
  const v = readJson(CAL_VIEW_KEY, null) || {};
  CAL.view = CAL_VIEWS().some(x => x[0] === v.view) ? v.view : (window.matchMedia && window.matchMedia('(min-width: 900px)').matches ? 'week' : 'agenda');
  CAL.date = isYmd(v.date) ? v.date : kOf(today0());
})();
const calRemember = () => writeJson(CAL_VIEW_KEY, { view: CAL.view, date: CAL.date });
const calGrid = () => ['day', '3day', 'week'].includes(CAL.view);
// the days on screen in the hour grid (a week starts on Monday)
function calDays() {
  const d0 = dOf(CAL.date);
  if (CAL.view === 'week') { const m = addDays(d0, -dayIdx(d0)); return Array.from({ length: 7 }, (_, i) => addDays(m, i)); }
  return Array.from({ length: CAL.view === '3day' ? 3 : 1 }, (_, i) => addDays(d0, i));
}
const calPeriod = () => (calGrid() ? kOf(calDays()[0]) : CAL.view === 'month' ? CAL.date.slice(0, 7) : CAL.date);
function calTitle() {
  const ds = calGrid() ? calDays() : [dOf(CAL.date)], a = ds[0], b = ds[ds.length - 1];
  const m = d => d.toLocaleDateString(LOCALE, { month: 'long' }), ms = d => d.toLocaleDateString(LOCALE, { month: 'short' });
  if (a.getMonth() === b.getMonth()) return `${m(a)} ${a.getFullYear()}`;
  return a.getFullYear() === b.getFullYear() ? `${ms(a)} – ${ms(b)} ${b.getFullYear()}` : `${ms(a)} ${a.getFullYear()} – ${ms(b)} ${b.getFullYear()}`;
}
const longDay = d => d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
function calShift(dir) {
  const d = dOf(CAL.date);
  if (CAL.view === 'month') {
    const n = new Date(d.getFullYear(), d.getMonth() + dir, 1, 12), t = today0();
    CAL.date = n.getFullYear() === t.getFullYear() && n.getMonth() === t.getMonth() ? kOf(t) : kOf(n);
  } else CAL.date = kOf(addDays(d, dir * ({ day: 1, '3day': 3, week: 7, agenda: 7 })[CAL.view]));
  CAL.menu = ''; calRemember(); renderPanel();
}

function calView() {
  if (!calSee()) return `${head(tl('Kalender'))}<div class="empty"><b>${tl('Der Kalender ist für dich nicht freigegeben.')}</b>${tl('Der Admin eures Wir kann ihn für dich freigeben.')}</div>`;
  CAL_MEMO.clear();
  setTimeout(() => calLinksLoad(false), 0);
  const body = CAL.view === 'agenda' ? calAgendaHtml() : CAL.view === 'month' ? calMonthHtml() : calGridHtml();
  return `<div class="calpage v-${CAL.view}">${body.top}${body.main}
    ${calEdit() ? `<button type="button" class="calfab" data-calnew="event" aria-label="${tl('Neuer Eintrag')}">${svg('plus')}</button>` : ''}</div>`;
}
// the head of every view: back, Heute, the view menu and the Kalender panel; below it the period with < >
function calTopHtml(extra = '') {
  const cur = CAL_VIEWS().find(v => v[0] === CAL.view);
  const menu = CAL.menu === 'view' ? `<div class="calpop calviews" role="menu" aria-label="${tl('Ansicht')}">${CAL_VIEWS().map(([k, l]) => `<button type="button" role="menuitemradio" aria-checked="${k === CAL.view}" class="${k === CAL.view ? 'on' : ''}" data-calview="${k}">${k === CAL.view ? svg('check') : '<span class="i"></span>'}${l}</button>`).join('')}</div>` : '';
  return `<div class="caltop">
    <div class="calbar"><button type="button" class="round" data-back="1" aria-label="${tl('Zurück')}">${svg('back')}</button>
      <h2>${tl('Kalender')}</h2>
      <button type="button" class="chip" data-caltoday="1">${tl('Heute')}</button>
      <button type="button" class="chip calviewbtn" data-calmenu="view" aria-haspopup="menu" aria-expanded="${CAL.menu === 'view'}" aria-label="${tl('Ansicht')}: ${esc(cur[1])}">${esc(cur[2])}${svg('down')}</button>
      <button type="button" class="round" data-wir="calcals" aria-label="${tl('Kalender auswählen')}">${svg('layers')}</button></div>
    ${menu}
    <div class="calnav"><button type="button" class="round sm" data-calshift="-1" aria-label="${CAL.view === 'month' ? tl('Voriger Monat') : tl('Vorige Tage')}">${svg('back')}</button>
      <button type="button" class="calmonth" data-calpick="1" aria-haspopup="dialog" aria-expanded="${CAL.menu === 'pick'}" aria-label="${tl('Datum wählen')}: ${esc(calTitle())}">${esc(calTitle())}${svg('down')}</button>
      <button type="button" class="round sm" data-calshift="1" aria-label="${CAL.view === 'month' ? tl('Nächster Monat') : tl('Nächste Tage')}">${svg('next')}</button></div>
    ${CAL.menu === 'pick' ? calPickerHtml() : ''}${extra}</div>`;
}
// the small month picker: a month with its days, < > for other months
function calPickerHtml() {
  const [y, m] = (CAL.pick || CAL.date.slice(0, 7)).split('-').map(Number), first = new Date(y, m - 1, 1, 12), start = addDays(first, -dayIdx(first)), t = kOf(today0());
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i)).map(d => {
    const k = kOf(d);
    return `<button type="button" class="${d.getMonth() !== m - 1 ? 'out' : ''}${k === t ? ' today' : ''}${k === CAL.date ? ' on' : ''}" data-calgo="${k}" aria-label="${esc(longDay(d))}">${d.getDate()}</button>`;
  }).join('');
  return `<div class="calpop calpick" role="dialog" aria-label="${tl('Datum wählen')}">
    <div class="calpickhead"><button type="button" class="round sm" data-calpickm="-1" aria-label="${tl('Voriger Monat')}">${svg('back')}</button><b>${esc(first.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }))}</b><button type="button" class="round sm" data-calpickm="1" aria-label="${tl('Nächster Monat')}">${svg('next')}</button></div>
    <div class="calpickgrid">${I18N_DAYS.map(d => `<span>${esc(d)}</span>`).join('')}${cells}</div></div>`;
}

// ---- Terminübersicht: the days from the chosen one on (only days with something), then "Später" ----
function calAgendaHtml() {
  // midnight dates: dayHead() counts whole days from today ("Heute", "Morgen")
  const t0 = new Date(CAL.date + 'T00:00'), today = kOf(today0()), days = [];
  for (let i = 0; i < CAL.span; i++) { const d = addDays(t0, i), k = kOf(d); days.push([d, k, calAll(k)]); }
  const sections = days.filter(([, , items], i) => i === 0 || items.length).map(([d, k, items]) =>
    `<div class="sec"><h4>${esc(dayHead(d))}</h4>${items.length ? `<ol class="card plist callist">${items.map(it => calRow(it, k)).join('')}</ol>` : `<p class="muted text">${k === today ? tl('Heute ist nichts eingetragen.') : tl('Nichts eingetragen.')}</p>`}</div>`).join('');
  const any = days.some(([, , items]) => items.length), later = laterItems(days);
  return { top: calTopHtml(), main: `<div class="calswipe calagenda">
    <p class="note calsub">${CAL.date === today ? (CAL.span === 8 ? tl('Heute und die nächsten 7 Tage') : tl('Die nächsten {n} Tage', { n: CAL.span })) : tl('Ab {date}', { date: dOf(CAL.date).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'long' }) })}</p>
    ${sections}
    ${!any && !later.length && CAL.span > 8 ? `<div class="empty"><b>${tl('Noch nichts eingetragen.')}</b></div>` : ''}
    ${later.length ? `<div class="sec"><h4>${tl('Später')}<small>${tl('Die nächsten Einträge danach')}</small></h4><ol class="card plist callist">${later.map(laterRow).join('')}</ol></div>` : ''}
    ${CAL.span < 57 ? `<p class="center"><button type="button" class="linkbtn strong" data-calmore="1">${tl('Weitere 7 Tage')}</button></p>` : ''}
    ${calEdit() ? `<p class="center"><button type="button" class="btn" data-calplan="1">${svg('repeat')}${tl('Abholplan')}</button></p>` : ''}
    <p class="note">${tl('Termine, Abholen und Kita-Schließtage erscheinen auch im Familienkalender eurer Kalender-App (Einstellungen › Familienkalender).')}</p></div>` };
}
// one row of a day list (Terminübersicht, and the chosen day under the month)
function calRow(it, k) {
  const kc = `kc k-${it.kind}`;
  if (it.src === 'ferien') return `<li class="calrow allday ferien ${kc}"><span class="caltime">${svg('star')}</span><span class="navtx"><b>${esc(it.title)}</b><small>${tl('Schulferien')}</small></span></li>`;
  if (it.src === 'bday') return `<li class="calrow allday bday ${kc}"><span class="caltime">${svg('heart')}</span><span class="navtx"><b>${esc(it.title)}</b><small>${tl('Geburtstag')}</small></span>${whoAvatars([it.kid.id])}</li>`;
  if (it.src === 'offer') return `<li class="calrow ${kc}"><button type="button" class="calmain"${itemAct(it, k)}><span class="caltime">${esc(it.allDay ? tl('ganztags') : hmText(it.from))}</span>
    <span class="navtx"><b>${esc(it.title)}</b><small>${esc([tl('Gemerkt'), it.place].filter(Boolean).join(' · '))}</small></span></button></li>`;
  if (it.src === 'ext') return `<li class="calrow ${kc}"${kindStyle(it)}><button type="button" class="calmain"${itemAct(it, k)}><span class="caltime">${esc(it.allDay ? tl('ganztags') : hmText(it.from))}</span>
    <span class="navtx"><b>${esc(it.title)}</b><small>${esc([tl('aus „{name}“', { name: it.l.name }), it.place].filter(Boolean).join(' · '))}</small></span></button></li>`;
  const e = it.e, o = it.o, k0 = it.k0, run = isRun(e), me = meId(), edit = calEdit(), mine = it.who.includes(me);
  const sub = [run ? (it.who.length ? (e.kind === 'pickup' ? tl('holt ab: {who}', { who: joinNames(nameList(it.who)) }) : tl('bringt: {who}', { who: joinNames(nameList(it.who)) })) : tl('Noch niemand eingetragen')) : '', o.place,
    o.changed ? tl('nur dieses Mal geändert') : e.repeat ? CAL_REPEATS().find(r => r[0] === e.repeat)?.[1] : '', noteShort(o.note)].filter(Boolean).join(' · ');
  const take = run && edit && !mine && k >= kOf(today0()) ? `<button type="button" class="chip" data-caltake="${esc(e.id)}|${k0}">${tl('Ich übernehme')}</button>` : '';
  const undo = run && edit && e.overrides?.[k0] === me ? `<button type="button" class="linkbtn" data-calgive="${esc(e.id)}|${k0}">${tl('Doch nicht')}</button>` : '';
  return `<li class="calrow${e.kind === 'closed' ? ' allday closed' : ''}${e.unsaved ? ' unsavedrow' : ''} ${kc}"><button type="button" class="calmain"${itemAct(it, k)}><span class="caltime">${e.kind === 'closed' ? svg('house') : esc(o.from || tl('ganztags'))}</span>
    <span class="navtx"><b>${e.pin ? svg('tack', 'i pinflag') : ''}${esc(entryTitle(o, k))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${whoAvatars(run ? it.who : (e.kind === 'closed' ? e.kids || [] : (o.who || []).concat(o.kids || [])))}</button>
    ${take || undo || o.place ? `<div class="calacts">${take}${undo}${o.place ? mapLink(o.place) : ''}</div>` : ''}${unsavedMark(e)}</li>`;
}
const noteShort = t => { const s = String(t || '').trim().replace(/\s+/g, ' '); return s.length > 60 ? s.slice(0, 59) + '…' : s; };
// "Später": what comes after the days on screen (up to a year ahead), each family entry or birthday once (a series that is
// already on screen is not repeated), at most 8 rows. Saved events and linked calendars stay out (they would crowd it).
function laterItems(days) {
  const shown = new Set(), out = [], t0 = dOf(CAL.date);
  for (const [, , items] of days) for (const it of items) if (it.src === 'entry') shown.add(it.e.id);
  for (let i = CAL.span; i < 366 && out.length < 8; i++) {
    const k = kOf(addDays(t0, i));
    for (const it of calAll(k)) {
      if (out.length >= 8) break;
      const key = it.src === 'entry' ? it.e.id : it.src === 'bday' ? 'bday:' + it.kid.id : '';
      if (!key || shown.has(key)) continue;
      shown.add(key); out.push({ ...it, k });
    }
  }
  return out;
}
// "Wo" always opens Google Maps
const mapLink = place => `<a class="linkbtn calmap" href="${esc(mapsUrl(place))}" target="_blank" rel="noopener">${svg('pin')}${tl('In Google Maps')}</a>`;
function laterRow(it) {
  const d = dOf(it.k), day = d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
  if (it.src === 'bday') return `<li class="calrow allday bday kc k-bday"><span class="caltime">${svg('heart')}</span><span class="navtx"><b>${esc(it.title)}</b><small>${esc(day)} · ${tl('Geburtstag')}</small></span>${whoAvatars([it.kid.id])}</li>`;
  const e = it.e, o = it.o, run = isRun(e);
  const sub = [day, e.kind === 'closed' ? '' : o.from ? timeText(o) : tl('ganztags'), o.place, e.repeat && !o.changed ? CAL_REPEATS().find(r => r[0] === e.repeat)?.[1] : ''].filter(Boolean).join(' · ');
  return `<li class="calrow${e.kind === 'closed' ? ' allday closed' : ''} kc k-${e.kind}"><button type="button" class="calmain"${itemAct(it, it.k)}><span class="caltime">${e.kind === 'closed' ? svg('house') : svg('cal')}</span>
    <span class="navtx"><b>${e.pin ? svg('tack', 'i pinflag') : ''}${esc(entryTitle(o, it.k))}</b><small>${esc(sub)}</small></span>${whoAvatars(run ? it.who : (e.kind === 'closed' ? e.kids || [] : (o.who || []).concat(o.kids || [])))}</button>${o.place ? `<div class="calacts">${mapLink(o.place)}</div>` : ''}</li>`;
}

// ---- Tag, 3 Tage, Woche: all-day row on top, then the hours ----
// side by side when entries overlap: [{ it, col, n }]
function calLayout(items) {
  const ev = items.map(it => ({ it, a: it.from, b: Math.max(it.to, it.from + 20) })).sort((p, q) => p.a - q.a || q.b - p.b), out = [];
  let group = [], end = -1;
  const flush = () => {
    const cols = [];
    for (const g of group) { let c = cols.findIndex(t => t <= g.a); if (c < 0) { c = cols.length; cols.push(0); } cols[c] = g.b; g.col = c; }
    for (const g of group) { g.n = cols.length; out.push(g); }
    group = [];
  };
  for (const g of ev) { if (group.length && g.a >= end) flush(); group.push(g); end = Math.max(end, g.b); }
  if (group.length) flush();
  return out;
}
// all-day items as bars across the days they cover, in at most 3 lanes (more: "+n" under that day)
function calBarsHtml(days) {
  const n = days.length, groups = [];
  days.forEach((d, i) => {
    for (const it of calAll(kOf(d)).filter(x => x.allDay)) {
      const g = groups.find(x => x.it.key === it.key && x.end === i - 1);
      if (g) g.end = i; else groups.push({ it, start: i, end: i, k: kOf(d) });
    }
  });
  groups.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const lanes = [], MAX = n === 1 ? 6 : 3, hidden = new Array(n).fill(0);
  for (const g of groups) {
    let l = lanes.findIndex(e => e < g.start);
    if (l < 0) { l = lanes.length; lanes.push(-1); }
    lanes[l] = g.end; g.lane = l;
    if (l >= MAX) for (let i = g.start; i <= g.end; i++) hidden[i]++;
  }
  const bars = groups.filter(g => g.lane < MAX).map(g => {
    const act = itemAct(g.it, g.k), tag = act ? 'button' : 'span';
    return `<${tag}${act ? ' type="button"' : ''} class="cgbar k-${g.it.kind}"${act} style="${kindCss(g.it)}grid-column:${g.start + 1} / ${g.end + 2};grid-row:${g.lane + 1}"${act ? ` aria-label="${esc(g.it.title)}, ${tl('ganztags')}"` : ''}>${esc(g.it.title)}</${tag}>`;
  }).join('');
  const more = hidden.some(Boolean) ? hidden.map((h, i) => h ? `<button type="button" class="cgmore" style="grid-column:${i + 1};grid-row:${MAX + 1}" data-calday="${kOf(days[i])}">+${h}</button>` : '').join('') : '';
  return bars || more ? `<div class="cgall calswipe"><span class="cggut"></span><div class="cgbars" style="--n:${n}">${bars}${more}</div></div>` : '';
}
function calGridHtml() {
  const days = calDays(), n = days.length, today = kOf(today0()), edit = calEdit(), now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  const headRow = `<div class="cghead calswipe" style="--n:${n}"><span class="cggut"></span>${days.map(d => { const k = kOf(d);
    return `<button type="button" class="cgday${k === today ? ' today' : ''}" data-calday="${k}" aria-label="${esc(longDay(d))}"><small>${esc(WD[dayIdx(d)])}</small><b>${d.getDate()}</b></button>`; }).join('')}</div>`;
  const hours = Array.from({ length: 23 }, (_, i) => `<span style="top:calc(var(--hh) * ${i + 1})">${hmText((i + 1) * 60)}</span>`).join('');
  const cols = days.map(d => {
    const k = kOf(d), timed = calAll(k).filter(x => !x.allDay);
    const blocks = calLayout(timed).map(({ it, col, n: m }) => {
      const dur = Math.max(it.to - it.from, 20), sub = [itemTime(it), it.src === 'entry' && isRun(it.e) ? joinNames(nameList(it.who)) : it.place].filter(Boolean).join(' · ');
      return `<button type="button" class="cgev k-${it.kind}${dur < 45 ? ' short' : ''}${m >= 3 && n === 7 && !desktop() ? ' thin' : ''}"${itemAct(it, k)} style="${kindCss(it)}top:calc(var(--hh) * ${(it.from / 60).toFixed(3)});height:calc(var(--hh) * ${(dur / 60).toFixed(3)} - 2px);left:calc(${(100 * col / m).toFixed(2)}% + 1px);width:calc(${(100 / m).toFixed(2)}% - 2px)"
        aria-label="${esc(it.title)}, ${esc(itemTime(it))}"><b>${it.src === 'entry' && it.e.pin ? svg('tack', 'i pinflag') : ''}${esc(it.title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    }).join('');
    return `<div class="cgcol${k === today ? ' today' : ''}${edit ? ' canadd' : ''}" data-calslot="${k}">${blocks}${k === today ? `<i class="cgnow" style="top:calc(var(--hh) * ${(nowMin / 60).toFixed(3)})" aria-hidden="true"></i>` : ''}</div>`;
  }).join('');
  return { top: calTopHtml(headRow + calBarsHtml(days)), main: `<div class="cgbody calswipe" style="--n:${n}"><div class="cghours" aria-hidden="true">${hours}</div><div class="cgcols" style="--n:${n}">${cols}</div></div>` };
}

// ---- Monat: 6 × 7 days, short titles (dots when narrow); a tap shows that day's list below ----
function calMonthHtml() {
  const d0 = dOf(CAL.date), first = new Date(d0.getFullYear(), d0.getMonth(), 1, 12), start = addDays(first, -dayIdx(first)), today = kOf(today0());
  const sel = CAL.date;
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i)).map(d => {
    const k = kOf(d), items = calAll(k), out = d.getMonth() !== first.getMonth();
    const titles = items.slice(0, 3).map(it => `<i class="k-${it.kind}"${kindStyle(it)}>${esc(it.title)}</i>`).join('') + (items.length > 3 ? `<i class="more">+${items.length - 3}</i>` : '');
    const dots = items.slice(0, 4).map(it => `<i class="k-${it.kind}"${kindStyle(it)}></i>`).join('');
    return `<button type="button" class="cm${out ? ' out' : ''}${k === today ? ' today' : ''}${k === sel ? ' sel' : ''}" data-calsel="${k}" aria-pressed="${k === sel}"
      aria-label="${esc(longDay(d))}${items.length ? ', ' + esc(items.length === 1 ? tl('1 Eintrag') : tl('{n} Einträge', { n: items.length })) : ''}"><b>${d.getDate()}</b><span class="cmt">${titles}</span><span class="cmd">${dots}</span></button>`;
  }).join('');
  const items = calAll(sel);
  return { top: calTopHtml(), main: `<div class="calswipe calmonthwrap"><div class="cmhead">${I18N_DAYS.map(x => `<span>${esc(x)}</span>`).join('')}</div><div class="cmgrid">${cells}</div></div>
    <div class="sec"><h4>${esc(dayHead(new Date(sel + 'T00:00')))}<button type="button" class="linkbtn" data-calday="${sel}">${tl('Tag öffnen')}</button></h4>
    ${items.length ? `<ol class="card plist callist">${items.map(it => calRow(it, sel)).join('')}</ol>` : `<p class="muted text">${tl('Nichts eingetragen.')}</p>`}</div>` };
}

// ---------- The "Kalender" panel: what is shown, linked calendars, Abholplan, subscription ----------
function calCalsView() {
  if (!calSee()) return calView();
  setTimeout(() => calLinksLoad(false), 0);
  const sw = (key, label, sub, kind, color) => `<label class="navrow switchrow"><span class="calsw k-${kind}"${color ? ` style="--c:${color}"` : ''} aria-hidden="true"></span><span class="navtx"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span>
    <span class="tglr"><span class="tglbox"><input type="checkbox" role="switch" data-callayer="${esc(key)}" aria-label="${esc(label)}"${layerOn(key) ? ' checked' : ''}></span></span></label>`;
  const me = meId(), names = id => memberById(id)?.name || '';
  const linkRow = l => {
    const mine = l.member === me, color = safeColor(l.color, '#0E8F84');
    const sub = [mine ? (l.scope === 'wir' ? tl('Für alle im Wir') : tl('Nur für dich')) : tl('von {name}', { name: names(l.member) || tl('jemandem im Wir') }), calLinkState(l, mine)].filter(Boolean).join(' · ');
    return `<div class="navrow switchrow callinkrow"><span class="calsw" style="--c:${color}" aria-hidden="true"></span><span class="navtx"><b>${esc(l.name)}</b><small>${esc(sub)}</small>
      ${mine ? `<button type="button" class="linkbtn" data-callink="${esc(l.id)}">${tl('Bearbeiten')}</button>` : ''}</span>
      <span class="tglr"><span class="tglbox"><input type="checkbox" role="switch" data-callayer="x:${esc(l.id)}" aria-label="${esc(l.name)}"${layerOn('x:' + l.id) ? ' checked' : ''}></span></span></div>`;
  };
  return `${head(tl('Kalender'), tl('Was im Kalender erscheint, nur auf diesem Gerät'))}
    <div class="sec"><h4>${tl('Djuu')}</h4><div class="card navlist">
      ${sw('event', tl('Termine'), '', 'event')}${sw('runs', tl('Bringen und Abholen'), '', 'pickup')}${sw('closed', tl('Kita zu'), '', 'closed')}
      ${calBdaySee() ? sw('bday', tl('Geburtstage'), '', 'bday') : ''}${sw('ferien', tl('Schulferien'), '', 'ferien')}
      ${calSavedSee() ? sw('saved', tl('Gemerkte Djuu-Termine'), tl('Nur Termine mit festem Datum'), 'saved') : ''}</div></div>
    ${CALX.missing ? '' : `<div class="sec"><h4>${tl('Verbundene Kalender')}<small>${tl('Nur zum Ansehen')}</small></h4>
      ${CALX.links.length ? `<div class="card navlist">${CALX.links.map(linkRow).join('')}</div>` : `<p class="muted text">${tl('Zeigt eure eigenen Kalender (Google, Apple, Outlook) hier mit an.')}</p>`}
      ${CALX.links.filter(l => l.member === me).length < 5 ? `<button type="button" class="btn" data-callink="new">${svg('plus')}${tl('Kalender verbinden')}</button>` : `<p class="note">${tl('Du hast 5 Kalender verbunden, mehr geht nicht.')}</p>`}</div>`}
    <div class="sec"><div class="card navlist">
      ${calEdit() ? `<button type="button" class="navrow" data-calplan="1"><span class="navic">${svg('repeat')}</span><span class="navtx"><b>${tl('Abholplan')}</b><small>${tl('Wer an welchem Tag bringt und abholt')}</small></span>${svg('next')}</button>` : ''}
      ${navRow('calsub', 'cal', tl('Familienkalender'), tl('In der Kalender-App abonnieren'))}</div></div>`;
}
// "zuletzt aktualisiert …", the reason of a failed read (owner only) and old copies
function calLinkState(l, mine) {
  const ok = l.last_ok ? new Date(String(l.last_ok).replace(' ', 'T')) : null;
  const when = ok && !isNaN(ok) ? ok.toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const parts = [];
  if (l.status === 'pending') parts.push(tl('wird gleich geladen'));
  else if (when) parts.push(tl('zuletzt aktualisiert {when}', { when }));
  if (ok && Date.now() - ok.getTime() > 3 * 864e5) parts.push(tl('seit über 3 Tagen nicht erreichbar, Djuu zeigt die zuletzt geladenen Termine'));
  if (mine && l.status === 'error' && l.last_error) parts.push(tl(l.last_error));
  else if (l.status === 'error' && !when) parts.push(tl('noch nicht geladen'));
  return parts.join(' · ');
}
// the texts of the server for a failed read (djuu_cal_links.js), so the language files carry them
const CAL_LINK_ERRORS = () => [tl('Bitte die Adresse des Kalenders einfügen.'), tl('Das ist keine Kalender-Adresse. Sie beginnt mit https:// oder webcal://.'),
  tl('Bitte eine sichere Adresse verwenden (https:// oder webcal://).'), tl('Adressen mit IP-Nummern sind nicht erlaubt.'), tl('Adressen mit eigenem Port sind nicht erlaubt.'),
  tl('Djuu kann Kalender von Google, Apple (iCloud), Outlook und Proton verbinden. Diese Adresse gehört zu keinem davon.'), tl('Testbetrieb: Der Server holt gerade keine Kalender.'),
  tl('Der Kalender war nicht erreichbar. Djuu versucht es in 30 Minuten wieder.'), tl('Diese Kalender-Adresse gibt es nicht (mehr). Bitte im Kalender eine neue kopieren und hier ersetzen.'),
  tl('Der Kalender ist nicht freigegeben. Bitte die Freigabe prüfen oder die Adresse neu kopieren.'), tl('Der Kalender-Server antwortet gerade nicht richtig. Djuu versucht es in 30 Minuten wieder.'),
  tl('Der Kalender ist zu groß (mehr als 2 MB).'), tl('Unter dieser Adresse ist kein Kalender (keine iCal-Datei).')];

// ---- Kalender verbinden / bearbeiten (owner only) ----
function calLinkDraft(id) {
  const l = id && CALX.links.find(x => x.id === id);
  const used = new Set(CALX.links.map(x => x.color)), free = CAL_COLORS().find(([c]) => !used.has(c))?.[0] || CAL_COLORS()[0][0];
  return l ? { id: l.id, name: l.name, color: safeColor(l.color, free), scope: l.scope === 'wir' ? 'wir' : 'me', url: '' } : { id: '', name: '', color: free, scope: calEdit() ? 'wir' : 'me', url: '' };
}
function calLinkView() {
  const L = CAL.link;
  if (!L) return calCalsView();
  const x = L.id && CALX.links.find(l => l.id === L.id);
  const how = (key, title, text) => `<details class="calhow"${!L.id && key === 'google' ? ' open' : ''}><summary>${title}</summary><p>${text}</p></details>`;
  return `${head(L.id ? tl('Kalender bearbeiten') : tl('Kalender verbinden'), L.id ? '' : tl('Nur zum Ansehen in Djuu'))}
    ${L.id ? '' : `<p class="text">${tl('Kopiere die geheime iCal-Adresse eines deiner Kalender und füge sie hier ein:')}</p>`}
    <div class="card calhows">
      ${how('google', 'Google', tl('Am Computer auf calendar.google.com: Einstellungen (Zahnrad) › links deinen Kalender wählen › „Kalender integrieren“ › „Privatadresse im iCal-Format“ kopieren.'))}
      ${how('apple', 'Apple (iPhone, Mac)', tl('iPhone: Kalender-App › Kalender › (i) neben dem Kalender › „Öffentlicher Kalender“ einschalten › „Link teilen“ › „Kopieren“. Mac: Rechtsklick auf den Kalender › „Teilen“ › „Öffentlicher Kalender“.'))}
      ${how('outlook', 'Outlook', tl('Outlook im Web: Einstellungen › Kalender › Freigegebene Kalender › „Kalender veröffentlichen“: Kalender und „Kann alle Details anzeigen“ wählen › „Veröffentlichen“ › den ICS-Link kopieren.'))}</div>
    <div class="field"><label for="clUrl">${L.id ? tl('Neue Adresse') : tl('Adresse')} ${L.id ? `<small class="muted">${tl('freiwillig')}</small>` : ''}</label>
      <input id="clUrl" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="1000" value="${esc(L.url)}" placeholder="${tl('https://… oder webcal://…')}">
      ${L.id ? `<p class="note">${tl('Die gespeicherte Adresse bleibt geheim, auch für dich. Nur wenn du hier eine neue einfügst, wird sie ersetzt.')}</p>` : ''}</div>
    <div class="field"><label for="clName">${tl('Name')}</label><input id="clName" maxlength="40" value="${esc(L.name)}" placeholder="${tl('z. B. Arbeit Papa')}"></div>
    <div class="field"><label>${tl('Farbe')}</label><div class="fgrid calcolors">${CAL_COLORS().map(([c, n]) => `<button type="button" class="calswatch${L.color === c ? ' on' : ''}" style="--c:${c}" data-clcolor="${c}" aria-pressed="${L.color === c}" aria-label="${esc(n)}">${L.color === c ? svg('check') : ''}</button>`).join('')}</div></div>
    <div class="field"><label>${tl('Wer sieht ihn?')}</label><div class="segs" role="tablist">${[['me', tl('Nur ich')], ['wir', tl('Alle im Wir')]].map(([s, l]) => `<button type="button" role="tab" aria-selected="${L.scope === s}" class="${L.scope === s ? 'on' : ''}" data-clscope="${s}"${s === 'wir' && !calEdit() ? ' disabled' : ''}>${l}</button>`).join('')}</div>
      <p class="note">${L.scope === 'wir' ? tl('Alle im Wir, die den Kalender sehen dürfen, sehen die Termine (Titel, Zeit, Ort).') : calEdit() ? tl('Nur du siehst die Termine.') : tl('Nur du siehst die Termine. Mit allen teilen kann, wer den Kalender bearbeiten darf.')}</p></div>
    ${x ? `<p class="note">${esc(calLinkState(x, true))}</p>` : ''}
    <p class="note">${tl('Djuu liest den Kalender alle 30 Minuten und speichert nur Titel, Zeit und Ort der nächsten Monate. Die Adresse sieht niemand, auch du nicht.')}</p>
    <div class="stick"><button type="button" class="btn big primary" data-clsave="1"${CAL.busy ? ' disabled' : ''}>${CAL.busy ? tl('Wird geladen …') : L.id ? tl('Speichern') : tl('Verbinden')}</button>
      ${L.id ? `<button type="button" class="btn ghost" data-cldel="1"${CAL.busy ? ' disabled' : ''}>${tl('Trennen')}</button>` : ''}</div>`;
}
function calLinkRead() {
  const L = CAL.link; if (!L) return;
  if ($('#clName')) L.name = $('#clName').value.trim().slice(0, 40);
  if ($('#clUrl')) L.url = $('#clUrl').value.trim();
}
async function calLinkSave() {
  calLinkRead();
  const L = CAL.link;
  if (!L || CAL.busy) return;
  if (!L.name) return toast(tl('Bitte gib dem Kalender einen Namen.'));
  if (!L.id && !L.url) return toast(tl('Bitte die Adresse des Kalenders einfügen.'));
  if (L.url && !/^(https|webcals?):\/\//i.test(L.url)) return toast(tl('Das ist keine Kalender-Adresse. Sie beginnt mit https:// oder webcal://.'));
  const body = { name: L.name, color: L.color, scope: L.scope === 'wir' && calEdit() ? 'wir' : 'me', ...(L.url ? { set_url: L.url } : {}) };
  CAL.busy = true; renderPanel();
  try {
    const rec = L.id ? await api('PATCH', `/api/collections/cal_links/records/${L.id}`, body)
      : await api('POST', '/api/collections/cal_links/records', { ...body, family: auth.family, member: auth.member });
    calLinkKeep(rec, !!L.url);
    if (!L.id) CAL_LAYERS['x:' + rec.id] = true;
    const n = Array.isArray(rec.events) ? rec.events.length : 0;
    toast(!L.url ? tl('Gespeichert.') : rec.status === 'ok' ? tl('Verbunden. {n} Termine geladen.', { n }) : rec.status === 'pending' ? tl('Gespeichert. Djuu lädt den Kalender gleich.') : tl('Gespeichert, aber der Kalender konnte nicht geladen werden.'));
    CAL.link = null; CAL.busy = false; back(); return;
  } catch (e) {
    toast(e.code === 'cal_url' ? tl(e.data?.message || 'Das ist keine Kalender-Adresse. Sie beginnt mit https:// oder webcal://.') : e.code === 'limit_reached' ? tl('Du hast 5 Kalender verbunden, mehr geht nicht.')
      : e.status === 404 && !e.code ? tl('Das geht erst nach dem nächsten Update des Servers.') : accountError(e));
  }
  CAL.busy = false; renderPanel();
}
// a record as the API returns it into the kept list (events only when they came along)
function calLinkKeep(rec, fresh) {
  const i = CALX.links.findIndex(l => l.id === rec.id), old = i >= 0 ? CALX.links[i] : null;
  const l = { id: rec.id, member: rec.member, scope: rec.scope, name: rec.name, color: rec.color, status: rec.status, last_ok: rec.last_ok, last_error: rec.last_error || '', updated: rec.updated,
    events: Array.isArray(rec.events) && (fresh || rec.events.length) ? rec.events : old?.events || [] };
  if (i >= 0) CALX.links[i] = l; else CALX.links.push(l);
  CALX.idx = null; CALX.at = Date.now(); calLinksSave();
}

// ---- one entry of a linked calendar, one family entry for people who may only look ----
function calExtView() {
  const x = CAL.ext, l = x && CALX.links.find(y => y.id === x.id), ev = l && Array.isArray(l.events) ? l.events[x.i] : null;
  if (!ev) return calView();
  const day = s => dOf(s).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
  const t = d => d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  let when;
  if (ev.allDay) when = ev.s === ev.e ? `${day(ev.s)} · ${tl('ganztags')}` : `${day(ev.s)} – ${day(ev.e)}`;
  else { const a = new Date(+ev.s), b = new Date(+ev.e); when = kOf(a) === kOf(b) ? `${day(kOf(a))} · ${t(a)}${+ev.e > +ev.s ? '–' + t(b) : ''}` : `${day(kOf(a))} ${t(a)} – ${day(kOf(b))} ${t(b)}`; }
  return `${head(esc(String(ev.title || '') || tl('(ohne Titel)')), esc(tl('aus „{name}“', { name: l.name })))}
    <div class="card navlist"><div class="navrow static"><span class="navic">${svg('clock')}</span><span class="navtx"><b>${esc(when)}</b></span></div>
      ${ev.loc ? `<div class="navrow static"><span class="navic">${svg('pin')}</span><span class="navtx"><b>${esc(ev.loc)}</b></span></div>` : ''}
      <div class="navrow static"><span class="calsw" style="--c:${safeColor(l.color, '#0E8F84')}" aria-hidden="true"></span><span class="navtx"><b>${esc(tl('aus „{name}“', { name: l.name }))}</b><small>${esc(calLinkState(l, l.member === meId()))}</small></span></div></div>
    <p class="note">${tl('Nur zum Ansehen. Ändern lässt sich der Termin im eigenen Kalender.')}</p>`;
}
function calInfoView() {
  const x = CAL.info, e = x && store.cal.find(y => y.id === x.id);
  if (!e) return calView();
  const o = occOf(e, x.k0), run = isRun(e), who = run ? runWho(e, o, x.k0) : (o.who || []).concat(o.kids || []);
  const d = dOf(x.k), range = e.kind === 'closed' || (!e.repeat && e.end) ? `${d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' })} – ${dOf(e.end || e.date).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' })}` : '';
  const rows = [[svg('clock'), range || `${d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' })} · ${e.kind === 'closed' ? tl('ganztags') : timeText(o)}`],
    o.place ? [svg('pin'), o.place, mapsUrl(o.place)] : null, who.length ? [svg('user'), run ? (e.kind === 'pickup' ? tl('holt ab: {who}', { who: joinNames(nameList(who)) }) : tl('bringt: {who}', { who: joinNames(nameList(who)) })) : joinNames(nameList(who))] : null,
    o.note ? [svg('info'), o.note, '', true] : null, e.repeat ? [svg('repeat'), CAL_REPEATS().find(r => r[0] === e.repeat)?.[1] || ''] : null].filter(Boolean);
  const cell = (t, href, tel) => href ? `<a class="tel" href="${esc(href)}" target="_blank" rel="noopener">${esc(t)}</a>` : tel ? telLinks(t) : esc(t);
  return `${head(esc(entryTitle(o, x.k)))}<div class="card navlist">${rows.map(([ic, t, href, tel]) => `<div class="navrow static"><span class="navic">${ic}</span><span class="navtx"><b>${cell(t, href, tel)}</b></span></div>`).join('')}</div>
    <p class="note">${tl('Nur zum Ansehen. Ändern kann, wer den Kalender bearbeiten darf.')}</p>`;
}

// U, J and Z appointments ("U7 Kinderarzt", "Z3 Zahnarzt"): the saved practices to choose from; the choice fills "Wo" and the
// note (name and phone), and can be changed or left out
function calPraxisRole(D) {
  const key = String(D.title || '').split(' ')[0];
  return typeof vGroupOf === 'function' && /^(U\d+a?|J1|Z\d)$/.test(key) ? vGroupOf(key).role : '';
}
function calPraxisField(D) {
  const role = calPraxisRole(D); if (!role) return '';
  const list = (store.contacts || []).filter(c => c.role === role);
  const cur = D.praxis !== undefined ? D.praxis : (list.find(c => (c.address && D.place === c.address.slice(0, 80)) || D.place === c.name.slice(0, 80))?.id || '');
  const lab = role === 'zahnarzt' ? tl('Zahnarztpraxis') : tl('Kinderarztpraxis');
  return `<div class="field"><label>${esc(lab)} <small class="muted">${tl('freiwillig')}</small></label>
    ${list.length ? `<div class="fgrid">${list.map(c => `<button type="button" class="chip${cur === c.id ? ' on' : ''}" data-calpraxis="${esc(c.id)}" aria-pressed="${cur === c.id}">${cur === c.id ? svg('check') : ''}${esc(c.name)}</button>`).join('')}
      <button type="button" class="chip${cur ? '' : ' on'}" data-calpraxis="" aria-pressed="${!cur}">${cur ? '' : svg('check')}${tl('Andere')}</button></div>`
      : `<p class="muted text">${tl('Noch keine Praxis gespeichert. Unter Wichtige Kontakte eintragen, dann füllt Djuu Adresse und Telefon aus.')}</p>`}</div>`;
}
function calPickPraxis(id) {
  const D = CAL.edit, c = (store.contacts || []).find(x => x.id === id);
  D.praxis = c ? c.id : '';
  if (c) { D.place = String(c.address || c.name).slice(0, 80); D.note = [c.name, c.phone].filter(Boolean).join(', ').slice(0, 200); }
  else {
    const old = (store.contacts || []).find(x => x.address && x.address.slice(0, 80) === D.place || x.name.slice(0, 80) === D.place);
    if (old) { D.place = ''; if (D.note === [old.name, old.phone].filter(Boolean).join(', ').slice(0, 200)) D.note = ''; }
  }
}

// ---------- One screen: Was, Wann, Wiederholen, Wer, Wo, Erinnerung ----------
function calDraft(kind, extra = {}) {
  return { id: '', kind, title: '', date: kOf(today0()), end: '', from: '', to: '', repeat: '', until: '', who: [], kids: [], place: '', alarm: [], note: '', overrides: {}, pin: false, ...extra };
}
// "Nicht vergessen" (cal_entries.pin, "anheften"): single events from today on, at most 3 per Wir (the server checks the same)
const PIN_MAX = 3;
const calPinsComing = (exceptId = '') => (store.cal || []).filter(e => e.pin && e.kind === 'event' && !e.repeat && e.date >= kOf(today0()) && e.id !== exceptId);
// the pinned entries this person sees at the top of Wir: those they take care of, all for admins, all when nobody is named;
// closed for oneself with the cross (store.prompted.pin["id:date"])
function calPins() {
  const me = meId(), gone = store.prompted?.pin || {};
  return calPinsComing().filter(e => (!(e.who || []).length || e.who.includes(me) || isAdmin()) && !gone[`${e.id}:${e.date}`])
    .sort((a, b) => (a.date + (a.from || '')).localeCompare(b.date + (b.from || ''))).slice(0, PIN_MAX);
}
// Wir: one card "Nicht vergessen" with the pinned entries. A row shows the date, the title and the time; a tap opens
// the details (who takes care, place for Maps, note with phone numbers, the day in the calendar). Rows closable for oneself.
const PIN_OPEN = new Set(); // open rows, only while the app runs
function calPinCards() {
  const list = calPins(); if (!list.length) return '';
  const t = today0();
  const rows = list.map(e => {
    const d = dOf(e.date), n = Math.round((new Date(e.date + 'T00:00') - t) / 864e5);
    const top = n === 0 ? tl('Heute') : n === 1 ? tl('Morgen') : WD[dayIdx(d)];
    const mon = d.getMonth() !== t.getMonth() || d.getFullYear() !== t.getFullYear() ? d.toLocaleDateString(LOCALE, { month: 'short' }) : '';
    const kids = (e.kids || []).length ? ` · ${joinNames(nameList(e.kids))}` : '';
    const who = (e.who || []).length ? tl('kümmert sich: {who}', { who: joinNames(nameList(e.who)) }) : '';
    const key = `${e.id}:${e.date}`, isOpen = PIN_OPEN.has(key);
    // one round button per row (open / close the details); "Ausblenden" is inside the details
    const more = [who ? `<span class="nvwho">${esc(who)}</span>` : '', e.place ? `<a class="tel" href="${esc(mapsUrl(e.place))}" target="_blank" rel="noopener">${svg('pin')}${esc(e.place)}</a>` : '',
      e.note ? `<span class="nvnote">${telLinks(e.note)}</span>` : ''].filter(Boolean).join('');
    const acts = `<span class="nvacts">${calSee() ? `<button type="button" class="linkbtn nvcal" data-calhub="${esc(e.date)}">${tl('Im Kalender öffnen')}</button>` : ''}<button type="button" class="linkbtn nvhide" data-pinx="${esc(key)}">${tl('Ausblenden')}</button></span>`;
    return `<li class="nvrow${isOpen ? ' open' : ''}"><button type="button" class="nvmain" data-pinopen="${esc(key)}" aria-expanded="${isOpen}"><span class="nvdate"><small>${esc(top)}</small><b>${d.getDate()}</b>${mon ? `<i>${esc(mon)}</i>` : ''}</span>
        <span class="navtx"><b>${esc(e.title)}${esc(kids)}</b>${e.from ? `<small>${esc(tl('{time} Uhr', { time: e.from }))}</small>` : ''}</span></button>
      <button type="button" class="round sm nvtoggle" data-pinopen="${esc(key)}" aria-expanded="${isOpen}" aria-label="${isOpen ? tl('Weniger') : tl('Details')}">${svg(isOpen ? 'up' : 'down')}</button>
      ${isOpen ? `<div class="nvmore">${more}${acts}</div>` : ''}</li>`;
  }).join('');
  return `<div class="card nvcard"><div class="nvhead"><span class="nvic">${svg('tack')}</span><h4>${tl('Nicht vergessen')}</h4></div><ol class="nvlist">${rows}</ol></div>`;
}
function calEntryView() {
  const D = CAL.edit;
  if (!D) return calView();
  const ms = members(), adults = ms.filter(m => !m.kid), kids = ms.filter(m => m.kid), run = isRun(D), closed = D.kind === 'closed';
  const chips = (list, on, attr) => `<div class="fgrid">${list.map(m => `<button type="button" class="chip${on.includes(m.id) ? ' on' : ''}" ${attr}="${esc(m.id)}" aria-pressed="${on.includes(m.id)}">${on.includes(m.id) ? svg('check') : ''}${esc(m.name)}</button>`).join('')}</div>`;
  const places = [...new Set((store.places || []).map(p => tl(p.name)).concat(store.profile.kids.map(k => k.school).filter(Boolean)))].slice(0, 6);
  const one = D.scope === 'one', occDay = D.occ ? dOf(D.occ).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  // a repeating entry opened from one day: "Nur dieser Termin" (default) or "Alle Termine"
  const scope = D.occ ? `<div class="segs scope" role="tablist">${[['one', tl('Nur dieser Termin')], ['all', tl('Alle Termine')]].map(([s, l]) => `<button type="button" role="tab" aria-selected="${D.scope === s}" class="${D.scope === s ? 'on' : ''}" data-calscope="${s}">${l}</button>`).join('')}</div>
    <p class="note">${one ? tl('Ändert nur den Termin am {date}, die anderen bleiben, wie sie sind.', { date: occDay }) : tl('Ändern und Löschen gilt für alle Wiederholungen.')}</p>` : '';
  // Bringen/Abholen on one day: take it over right here
  const me = meId(), S = CAL.series, cur = one && run && S && calEdit() ? whoOn(S, D.occ) : null;
  const take = !cur ? '' : !cur.includes(me) ? `<p class="center"><button type="button" class="chip" data-caltake="${esc(S.id)}|${D.occ}">${tl('Ich übernehme')}</button></p>`
    : S.overrides?.[D.occ] === me ? `<p class="center"><button type="button" class="linkbtn" data-calgive="${esc(S.id)}|${D.occ}">${tl('Doch nicht')}</button></p>` : '';
  return `${head(D.id ? tl('Eintrag bearbeiten') : tl('Neuer Eintrag'), D.occ && one ? esc(occDay) : '')}
    ${scope}${take}
    ${one ? '' : `<div class="segs" role="tablist">${CAL_KINDS().map(([k, l]) => `<button type="button" role="tab" aria-selected="${D.kind === k}" class="${D.kind === k ? 'on' : ''}" data-calkind="${k}">${l}</button>`).join('')}</div>`}
    ${run || closed ? `<div class="field"><label>${tl('Für wen')}</label>${kids.length ? chips(kids, D.kids, 'data-calkid') : `<p class="muted text">${tl('Noch keine Kinder eingetragen.')}</p>`}</div>` : ''}
    ${run || closed ? '' : `<div class="field"><label for="calTitle">${tl('Was')}</label><input id="calTitle" maxlength="80" value="${esc(D.title)}" placeholder="${tl('z. B. Elternabend')}"></div>`}
    <div class="field"><label>${closed ? tl('Von – bis') : tl('Wann')}</label><div class="calwhen"><input id="calDate" type="date" value="${esc(D.date)}" aria-label="${tl('Datum')}">
      ${closed ? `<input id="calEnd" type="date" value="${esc(D.end || D.date)}" min="${esc(D.date)}" aria-label="${tl('Bis')}">` : `<input id="calFrom" type="time" value="${esc(D.from)}" aria-label="${tl('Von')}"><input id="calTo" type="time" value="${esc(D.to)}" aria-label="${tl('Bis')}">`}</div>
      ${closed ? '' : `<p class="note">${tl('Ohne Uhrzeit gilt der Eintrag den ganzen Tag.')}</p>`}</div>
    ${closed || one ? '' : `<div class="field"><label for="calRepeat">${tl('Wiederholen')}</label><select id="calRepeat">${CAL_REPEATS().map(([v, l]) => `<option value="${v}"${D.repeat === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      ${D.repeat ? `<label class="small" for="calUntil">${tl('Bis (freiwillig)')}</label><input id="calUntil" type="date" value="${esc(D.until)}" min="${esc(D.date)}">` : ''}</div>`}
    ${run ? `<div class="field"><label>${D.kind === 'pickup' ? tl('Wer holt ab?') : tl('Wer bringt?')}</label>${chips(adults, D.who, 'data-calrun')}</div>` : ''}
    ${run || closed ? '' : `${kids.length ? `<div class="field"><label>${tl('Für wen')} <small class="muted">${tl('freiwillig')}</small></label>${chips(kids, D.kids, 'data-calkid')}</div>` : ''}
      <div class="field"><label>${tl('Wer kümmert sich?')} <small class="muted">${tl('freiwillig')}</small></label>${chips(adults, D.who, 'data-calwho')}
        ${(() => { const nc = D.who.map(id => adultById(id)).filter(a => a && a.perms?.cal === 'none'); return nc.length ? `<p class="note">${esc(tl('{names} hat keinen Zugang zum Kalender und sieht diesen Eintrag nur, wenn er angeheftet ist.', { names: joinNames(nc.map(a => a.name)) }))}</p>` : ''; })()}</div>`}
    ${run || closed ? '' : calPraxisField(D)}
    <div class="field"><label for="calPlace">${tl('Wo')} <small class="muted">${tl('freiwillig')}</small></label><input id="calPlace" maxlength="80" value="${esc(D.place)}" placeholder="${closed ? tl('z. B. Kita Sonnenschein') : tl('z. B. Schule')}">
      ${places.length ? `<div class="fgrid">${places.map(p => `<button type="button" class="chip" data-calplace="${esc(p)}">${esc(p)}</button>`).join('')}</div>` : ''}
      ${D.place ? mapLink(D.place) : ''}</div>
    <div class="field"><label for="calNote">${tl('Notiz')} <small class="muted">${tl('freiwillig')}</small></label><textarea id="calNote" maxlength="200" rows="2" placeholder="${closed ? tl('z. B. Notbetreuung möglich') : tl('z. B. Turnbeutel mitgeben')}">${esc(D.note || '')}</textarea></div>
    ${closed ? '' : (() => {
      const opts = CAL_ALARMS(isHm(D.from)), chosen = (D.alarm || []).map(c => opts.find(o => o[0] === c)).filter(Boolean);
      return `<div class="field"><label for="calAlarmAdd">${tl('Erinnerungen')} <small class="muted">${tl('bis zu 3')}</small></label>
      ${chosen.length ? `<ul class="alarmlist">${chosen.map(([v, l]) => `<li>${svg('bell')}<span>${esc(l)}</span><button type="button" class="round sm" data-calalarmx="${v}" aria-label="${esc(tl('{what} entfernen', { what: l }))}">${svg('close')}</button></li>`).join('')}</ul>` : ''}
      ${chosen.length < 3 ? `<select id="calAlarmAdd" class="alarmadd"><option value="">${chosen.length ? tl('Weitere Erinnerung …') : tl('Erinnerung hinzufügen …')}</option>${opts.filter(o => !(D.alarm || []).includes(o[0])).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>` : ''}
      <p class="note">${tl('Als Mitteilung von Djuu und in eurer abonnierten Kalender-App.')}</p></div>`;
    })()}
    ${D.kind === 'event' && !D.repeat && !one ? (() => {
      const full = !D.pin && calPinsComing(D.id).length >= PIN_MAX;
      return `<div class="card navlist calpinbox"><label class="navrow switchrow"><span class="navic">${svg('tack')}</span><span class="navtx"><b>${tl('Anheften')}</b><small>${full ? tl('Es sind schon 3 Einträge angeheftet. Löse zuerst einen anderen.') : tl('Oben in Wir unter „Nicht vergessen“, für die, die sich kümmern, und die Admins. Die Erinnerungen gehen an sie; ohne eigene: 1 Tag und 1 Stunde vorher.')}</small></span>
        <span class="tglr"><span class="tglbox"><input type="checkbox" role="switch" id="calPin" aria-label="${tl('Anheften')}"${D.pin ? ' checked' : ''}${full ? ' disabled' : ''}></span></span></label></div>`;
    })() : ''}
    ${one && changeOf(CAL.series, D.occ) ? `<p class="center"><button type="button" class="linkbtn" data-calrevert="1">${tl('Änderung für diesen Tag zurücknehmen')}</button></p>` : ''}
    <div class="stick"><button type="button" class="btn big primary" data-calsave="1">${tl('Speichern')}</button>${D.id ? `<button type="button" class="btn ghost" data-caldel="1">${one ? tl('Nur diesen löschen') : tl('Löschen')}</button>` : ''}</div>
    ${D.id && D.repeat && !D.occ ? `<p class="note center">${tl('Ändern und Löschen gilt für alle Wiederholungen.')}</p>` : ''}`;
}
// what is typed stays when a chip or tab redraws the page
function calReadForm() {
  const D = CAL.edit; if (!D) return;
  const v = id => document.getElementById(id)?.value;
  if (v('calTitle') != null) D.title = v('calTitle').trim();
  if (v('calDate') != null) D.date = v('calDate');
  if (v('calEnd') != null) D.end = v('calEnd');
  if (v('calFrom') != null) D.from = v('calFrom');
  if (v('calTo') != null) D.to = v('calTo');
  if (v('calRepeat') != null) D.repeat = v('calRepeat');
  if (v('calUntil') != null) D.until = v('calUntil');
  if (v('calPlace') != null) D.place = v('calPlace').trim();
  if (v('calNote') != null) D.note = v('calNote').trim().slice(0, 200);
  const pin = document.getElementById('calPin'); if (pin) D.pin = pin.checked;
}
// open an entry; a repeating one opened from a day starts with "Nur dieser Termin"
function calOpen(id, k0) {
  const x = store.cal.find(y => y.id === id);
  if (!x || !calEdit()) return;
  CAL.series = JSON.parse(JSON.stringify({ ...calDraft(x.kind), ...x }));
  CAL.edit = calScope(isYmd(k0) && canChangeOne(x) ? 'one' : 'all', k0);
  go({ type: 'wir', page: 'calentry' });
}
// the form's values for one occurrence or for the whole series
function calScope(scope, k0) {
  const S = CAL.series, D = JSON.parse(JSON.stringify(S));
  if (isYmd(k0) && canChangeOne(S)) { D.occ = k0; D.scope = scope; }
  if (D.scope === 'one') {
    const o = occOf(S, k0), c = changeOf(S, k0);
    Object.assign(D, { title: o.title, date: c && isYmd(c.date) ? c.date : k0, from: o.from, to: o.to, place: o.place, note: o.note, who: isRun(S) ? whoOn(S, k0).slice(0, 1) : o.who, kids: o.kids });
  }
  return D;
}
// "Nur dieser Termin": only what differs from the series is kept for that day (a different person for Abholen/Bringen is a take-over)
function calSaveOne() {
  const D = CAL.edit, S = CAL.series, x = store.cal.find(y => y.id === S.id), k0 = D.occ;
  if (!x) return back();
  if (!isYmd(D.date)) return toast(tl('Bitte ein Datum wählen.'));
  if (!isRun(D) && !D.title) return toast(tl('Bitte schreib, was ansteht.'));
  if (D.from && !isHm(D.from)) return toast(tl('Die Uhrzeit stimmt nicht.'));
  if (D.to && (!isHm(D.to) || !D.from || D.to <= D.from)) D.to = '';
  const same = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());
  const c = {};
  if (D.date !== k0) c.date = D.date;
  for (const f of ['title', 'from', 'to', 'place', 'note']) if ((D[f] || '') !== (S[f] || '')) c[f] = D[f] || '';
  if (!same(D.kids, S.kids)) c.kids = D.kids;
  const ch = { ...(x.changes || {}) }, ov = { ...(x.overrides || {}) };
  if (isRun(D)) { const w = D.who[0] || ''; if (w && w !== (S.who || [])[0]) ov[k0] = w; else delete ov[k0]; }
  else if (!same(D.who, S.who)) c.who = D.who;
  if (Object.keys(c).length) ch[k0] = c; else delete ch[k0];
  x.changes = calTrim(ch); x.overrides = calTrim(ov);
  CAL.edit = CAL.series = null; save(); toast(tl('Gespeichert. Nur dieser Termin ist geändert.')); back();
}
// days long gone are not kept
function calTrim(o) { const old = kOf(addDays(today0(), -60)), out = {}; for (const [k, v] of Object.entries(o || {})) if (k >= old) out[k] = v; return out; }
function calSave() {
  calReadForm();
  if (CAL.edit?.scope === 'one') return calSaveOne();
  const D = CAL.edit, run = isRun(D), closed = D.kind === 'closed';
  delete D.occ; delete D.scope;
  if (!isYmd(D.date)) return toast(tl('Bitte ein Datum wählen.'));
  if (!run && !closed && !D.title) return toast(tl('Bitte schreib, was ansteht.'));
  if ((run || closed) && !D.kids.length && !D.title) return toast(tl('Bitte wähle das Kind.'));
  if (D.from && !isHm(D.from)) return toast(tl('Die Uhrzeit stimmt nicht.'));
  if (D.to && (!isHm(D.to) || !D.from || D.to <= D.from)) D.to = '';
  if (closed) { D.from = D.to = D.repeat = D.until = ''; D.alarm = []; if (!isYmd(D.end) || D.end < D.date) D.end = D.date; }
  else D.end = '';
  if (!D.repeat) D.until = '';
  if (D.until && D.until < D.date) D.until = '';
  if (run) D.title = '';
  if (D.kind !== 'event' || D.repeat) D.pin = false;
  if (D.pin && !store.cal.find(e => e.id === D.id)?.pin && calPinsComing(D.id).length >= PIN_MAX) return toast(tl('Es sind schon 3 Einträge angeheftet. Löse zuerst einen anderen.'));
  // reminders: only those that fit (without a time: 9:00 of the day or days before); pinned without any: 1 day and 1 hour before
  const allowed = CAL_ALARMS(isHm(D.from)).map(a => a[0]);
  D.alarm = (D.alarm || []).filter(c => allowed.includes(c)).slice(0, 3);
  if (D.pin && !D.alarm.length && !closed) D.alarm = isHm(D.from) ? ['P1D', 'PT1H'] : ['P1D'];
  delete D.praxis;
  const rec = { ...D, id: D.id || pbId(), by: D.by || meId(), at: D.at || Date.now() };
  const i = store.cal.findIndex(e => e.id === rec.id);
  if (i >= 0) store.cal[i] = rec; else store.cal.push(rec);
  CAL.edit = null; save(); toast(tl('Gespeichert.')); back();
}

// ---------- Abholplan: who brings or picks up a child on which weekday ----------
function calPlanDraft(kidId, kind = 'pickup') {
  const kid = kidById(kidId) || store.profile.kids[0];
  const P = { kid: kid?.id || '', kind, time: kind === 'pickup' ? '15:00' : '08:00', place: kid?.school || '', who: {} };
  const old = store.cal.filter(e => e.plan && e.plan === P.kid && e.kind === kind);
  for (const e of old) { P.who[dayIdx(dOf(e.date))] = e.who?.[0] || ''; P.time = e.from || P.time; P.place = e.place || P.place; }
  return P;
}
function calPlanView() {
  const P = CAL.plan;
  if (!P) return calView();
  const kids = members().filter(m => m.kid), adults = members().filter(m => !m.kid);
  if (!kids.length) return `${head(tl('Abholplan'))}<div class="empty"><b>${tl('Noch keine Kinder eingetragen.')}</b>${tl('Trag zuerst ein Kind unter Personen ein.')}</div>`;
  return `${head(tl('Abholplan'), tl('Jede Woche gleich, einzelne Tage tauscht ihr im Kalender'))}
    <div class="segs" role="tablist">${[['pickup', tl('Abholen')], ['dropoff', tl('Bringen')]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${P.kind === k}" class="${P.kind === k ? 'on' : ''}" data-plankind="${k}">${l}</button>`).join('')}</div>
    <div class="field"><label>${tl('Kind')}</label><div class="fgrid">${kids.map(m => `<button type="button" class="chip${P.kid === m.id ? ' on' : ''}" data-plankid="${esc(m.id)}">${P.kid === m.id ? svg('check') : ''}${esc(m.name)}</button>`).join('')}</div></div>
    <div class="field"><label for="planPlace">${tl('Wo')}</label><input id="planPlace" maxlength="80" value="${esc(P.place)}" placeholder="${tl('z. B. Kita Sonnenschein')}"></div>
    <div class="field"><label for="planTime">${P.kind === 'pickup' ? tl('Abholen um') : tl('Bringen um')}</label><input id="planTime" type="time" value="${esc(P.time)}"></div>
    <div class="field"><label>${P.kind === 'pickup' ? tl('Wer holt ab?') : tl('Wer bringt?')}</label>
      <div class="card perms">${PLAN_DAYS.map(i => `<div class="permrow"><span>${esc(I18N_DAYS_LONG[i])}</span><select class="lvl" data-planday="${i}" aria-label="${esc(I18N_DAYS_LONG[i])}"><option value="">–</option>${adults.map(a => `<option value="${esc(a.id)}"${P.who[i] === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>`).join('')}</div></div>
    <p class="note">${tl('Kann jemand an einem Tag nicht, übernimmt ein anderer im Kalender mit „Ich übernehme“. Der Plan bleibt.')}</p>
    <div class="stick"><button type="button" class="btn big primary" data-plansave="1">${tl('Speichern')}</button></div>`;
}
function calPlanSave() {
  const P = CAL.plan;
  P.place = ($('#planPlace')?.value || '').trim(); P.time = $('#planTime')?.value || P.time;
  for (const s of document.querySelectorAll('[data-planday]')) P.who[+s.dataset.planday] = s.value;
  if (!P.kid) return toast(tl('Bitte wähle das Kind.'));
  if (!isHm(P.time)) return toast(tl('Die Uhrzeit stimmt nicht.'));
  const old = store.cal.filter(e => e.plan === P.kid && e.kind === P.kind), t0 = today0();
  for (const i of PLAN_DAYS) {
    const cur = old.find(e => dayIdx(dOf(e.date)) === i), who = P.who[i] || '';
    if (!who) { if (cur) store.cal = store.cal.filter(e => e !== cur); continue; }
    if (cur) Object.assign(cur, { who: [who], from: P.time, place: P.place });
    else {
      let d = new Date(t0); while (dayIdx(d) !== i) d = addDays(d, 1);
      store.cal.push({ ...calDraft(P.kind), id: pbId(), date: kOf(d), from: P.time, repeat: 'weekly', who: [who], kids: [P.kid], place: P.place, plan: P.kid, by: meId(), at: Date.now() });
    }
  }
  CAL.plan = null; save(); toast(tl('Abholplan gespeichert.')); back();
}

// ---------- Small pieces for other pages ----------
// Wir hub: my own runs today, one calm line ("Heute: Mia um 15:00 von der Kita abholen")
function calTodayHtml() {
  if (!calSee()) return '';
  const k = kOf(today0()), me = meId();
  const runs = occurrencesOn(k).filter(({ e, o, k0 }) => isRun(e) && runWho(e, o, k0).includes(me)).map(x => x.o).sort((a, b) => (a.from || '').localeCompare(b.from || ''));
  if (!runs.length) return '';
  const line = e => {
    const kids = joinNames(nameList(e.kids || [])) || tl('Kind'), time = e.from || '';
    if (e.kind === 'pickup') return e.place ? tl('Heute: {kids} um {time} von {place} abholen', { kids, time, place: e.place }) : tl('Heute: {kids} um {time} abholen', { kids, time });
    return e.place ? tl('Heute: {kids} um {time} zu {place} bringen', { kids, time, place: e.place }) : tl('Heute: {kids} um {time} bringen', { kids, time });
  };
  return `<button type="button" class="card caltoday" data-wir="cal">${svg('clock')}<span class="navtx">${runs.map(e => `<b>${esc(line(e))}</b>`).join('')}</span>${svg('next')}</button>`;
}
// Wir hub: what happens. This week as a strip (dots for busy days), then today and tomorrow, at most 3 rows each.
// A tap opens that day in the calendar.
function calHubCard() {
  if (!calSee()) return '';
  CAL_MEMO.clear(); // live changes (a taken-over day) show at once
  const t = today0(), k0 = kOf(t), mon = addDays(t, -dayIdx(t));
  const strip = Array.from({ length: 7 }, (_, i) => addDays(mon, i)).map(d => {
    const k = kOf(d), n = calAll(k).length;
    return `<button type="button" class="hubday${k === k0 ? ' today' : ''}" data-calhub="${k}" aria-label="${esc(longDay(d))}${n ? ' · ' + esc(tl('{n} Einträge', { n })) : ''}"><small>${esc(WD[dayIdx(d)])}</small><b>${d.getDate()}</b><i aria-hidden="true">${'•'.repeat(Math.min(n, 3))}</i></button>`;
  }).join('');
  const who = x => (x.src === 'entry' && x.who?.length ? joinNames(nameList(x.who)) : '');
  const day = (k, label) => {
    const it = calAll(k); if (!it.length) return '';
    return `<p class="hubhead">${label}</p>` + it.slice(0, 3).map(x => `<button type="button" class="hubrow" data-calhub="${k}"><span class="t">${esc(itemTime(x))}</span><span class="w">${esc(x.title)}${who(x) ? ` <small>· ${esc(who(x))}</small>` : ''}</span></button>`).join('')
      + (it.length > 3 ? `<button type="button" class="linkbtn hubmore" data-calhub="${k}">${esc(tl('{n} weitere', { n: it.length - 3 }))}</button>` : '');
  };
  const body = day(k0, tl('Heute')) + day(kOf(addDays(t, 1)), tl('Morgen'));
  return `<div class="card hubcal"><div class="cardhead"><h4>${tl('Kalender')}</h4><button type="button" class="linkbtn" data-wir="cal">${tl('Öffnen')}</button></div>
    <div class="hubweek">${strip}</div>${body || `<p class="note">${tl('Heute und morgen nichts geplant.')}</p>`}</div>`;
}
// child page: the Kita-Schließtage of this child
function calKidHtml(k) {
  if (!calSee() || k.remote) return '';
  const today = kOf(today0());
  const list = store.cal.filter(e => e.kind === 'closed' && (e.kids || []).includes(k.id) && (e.end || e.date) >= today).sort((a, b) => a.date.localeCompare(b.date));
  const range = e => { const a = dOf(e.date).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); return e.end && e.end !== e.date ? `${a} – ${dOf(e.end).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })}` : a; };
  return `<div class="sec"><h4>${tl('Kita-Schließtage')}<small>${tl('Erscheinen im Kalender')}</small></h4>
    ${list.length ? `<ol class="card plist">${list.map(e => `<li><button type="button" class="prow" data-calopen="${esc(e.id)}"${calEdit() ? '' : ' disabled'}><span class="navic">${svg('house')}</span><span class="navtx"><b>${esc(range(e))}</b>${e.place || e.title ? `<small>${esc(e.title || e.place)}</small>` : ''}</span></button></li>`).join('')}</ol>` : `<p class="muted text">${tl('Keine eingetragen.')}</p>`}
    ${calEdit() ? `<button type="button" class="linkbtn plus" data-calclosed="${esc(k.id)}">${svg('plus')}${tl('Schließtage eintragen')}</button>` : ''}</div>`;
}
// for the offer page (app.js): "Wir gehen hin" on one date makes a calendar entry linked to the offer
function calAddFromOffer(offerId, date) {
  const o = OFFER_BY_ID.get(offerId); if (!o || !calSee() || !calEdit()) return false;
  CAL.edit = calDraft('event', { title: titleOf(o).slice(0, 80), date: isYmd(date) ? date : kOf(today0()), from: isHm(o.time_from) ? o.time_from : '', to: isHm(o.time_to) ? o.time_to : '', place: [o.venue, o.address].filter(Boolean).join(', ').slice(0, 80), offer: offerId, who: meId() ? [meId()] : [] });
  openWir('calentry');
  return true;
}
// birthdays: one news item a week before (family group only)
function birthdayNews() {
  if (!signedIn() || perm('cal') === 'none') return;
  const t0 = today0();
  for (let i = 1; i <= 7; i++) {
    const d = addDays(t0, i), k = kOf(d);
    for (const b of birthdaysOn(k)) addNews({ area: 'cal', key: `bday:${b.kid.id}:${d.getFullYear()}`, text: tl('Bald Geburtstag: {name} wird am {date} {age}.', { name: b.kid.name || tl('Kind'), date: d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }), age: b.age }), target: { page: 'cal' } });
  }
}

// ---------- Linked calendars: read from the server when the calendar opens (read only, no outbox) ----------
// The list first without the occurrences, then the occurrences only of links that changed since the kept copy.
// The copy is kept on this device for offline use (its own key: it can be large; without room it stays in memory only).
function calLinksSave() {
  try { localStorage.setItem(CAL_LINK_KEY, JSON.stringify({ fam: auth?.family || '', links: CALX.links })); }
  catch (e) { try { localStorage.removeItem(CAL_LINK_KEY); } catch (x) { /* storage blocked */ } }
}
(() => { const c = readJson(CAL_LINK_KEY, null); if (c && auth?.family && c.fam === auth.family && Array.isArray(c.links)) CALX.links = c.links; })();
async function calLinksLoad(force) {
  if (!signedIn() || !API || CALX.loading || CALX.missing || (!force && Date.now() - CALX.at < 60000)) return;
  if (CALX.fam && CALX.fam !== auth.family) { CALX.links = []; CALX.idx = null; }
  CALX.loading = true;
  try {
    const list = (await api('GET', '/api/collections/cal_links/records?perPage=50&sort=created&fields=id,member,scope,name,color,status,last_ok,last_error,updated'))?.items || [];
    const old = new Map(CALX.links.map(l => [l.id, l])), next = [];
    for (const r of list) {
      const o = old.get(r.id);
      if (o && o.updated === r.updated) { next.push({ ...o, ...r, last_error: r.last_error || '', events: o.events }); continue; }
      const full = await api('GET', `/api/collections/cal_links/records/${r.id}?fields=id,events`);
      next.push({ ...r, last_error: r.last_error || '', events: Array.isArray(full?.events) ? full.events : [] });
    }
    const changed = JSON.stringify(next.map(l => [l.id, l.updated, l.name, l.color, l.scope])) !== JSON.stringify(CALX.links.map(l => [l.id, l.updated, l.name, l.color, l.scope]));
    CALX.links = next; CALX.fam = auth.family; CALX.at = Date.now(); CALX.idx = null;
    calLinksSave();
    if (changed && calOnScreen()) rerender();
  } catch (e) {
    if (e.status === 404 && !e.code) { CALX.missing = true; if (calOnScreen()) rerender(); } // a server without linked calendars yet
    CALX.at = Date.now(); // offline or refused: the kept copy stays, try again in a minute
  }
  CALX.loading = false;
}
const calOnScreen = () => view().type === 'wir' && ['cal', 'calcals', 'callink', 'calext', 'calinfo'].includes(view().page);

// ---------- After each render: wide panel on desktop, scroll position, the "now" line ----------
// The hour grid starts at about 7:00; a redraw of the same period (sync, a toggle) keeps where it was scrolled to.
const calRenderPanel0 = renderPanel;
renderPanel = function () { const p = calRenderPanel0.apply(this, arguments); calAfterRender(); return p; };
function calAfterRender() {
  const v = view(), on = v.type === 'wir' && v.page === 'cal' && calSee(), body = $('#panelBody');
  const wide = on && CAL.view !== 'agenda';
  if (document.documentElement.classList.contains('calwide') !== wide) {
    document.documentElement.classList.toggle('calwide', wide);
    if (typeof map !== 'undefined' && map && map.invalidateSize) setTimeout(() => map.invalidateSize(), 80);
  }
  if (!on || !body) return;
  const key = CAL.view + '|' + calPeriod();
  if (CAL.scroll && CAL.scroll.key === key) body.scrollTop = CAL.scroll.top;
  else if (calGrid()) {
    const g = body.querySelector('.cgbody'), top = body.querySelector('.caltop');
    if (g) {
      const hh = parseFloat(getComputedStyle(g).getPropertyValue('--hh')) || 44;
      body.scrollTop = Math.max(0, g.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop + 7 * hh - (top ? top.offsetHeight : 0) - 10);
    }
  }
  CAL.scroll = { key, top: body.scrollTop };
}
document.addEventListener('scroll', e => { if (e.target && e.target.id === 'panelBody' && CAL.scroll && view().type === 'wir' && view().page === 'cal') CAL.scroll.top = e.target.scrollTop; }, true);
setInterval(() => {
  const n = document.querySelector('.cgnow'); if (!n) return;
  const d = new Date(); n.style.top = `calc(var(--hh) * ${((d.getHours() * 60 + d.getMinutes()) / 60).toFixed(3)})`;
}, 60000);

// ---------- Swipe left/right for the next or previous period (pointer events; vertical scrolling stays the browser's) ----------
let calSw = null;
document.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button > 0 || !e.target.closest || !e.target.closest('.calswipe')) return;
  calSw = { x: e.clientX, y: e.clientY, id: e.pointerId, h: false };
}, { passive: true });
document.addEventListener('pointermove', e => {
  if (!calSw || e.pointerId !== calSw.id) return;
  const dx = e.clientX - calSw.x, dy = e.clientY - calSw.y;
  if (!calSw.h && !calSw.v && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.5) calSw.h = true;
  if (!calSw.h && Math.abs(dy) > 14) calSw.v = true; // a vertical scroll: no swipe
}, { passive: true });
document.addEventListener('pointerup', e => {
  if (!calSw || e.pointerId !== calSw.id) return;
  const dx = e.clientX - calSw.x, dy = e.clientY - calSw.y, h = calSw.h;
  calSw = null;
  if (h && Math.abs(dx) > 50) { CAL.swiped = Date.now(); calShift(dx < 0 ? 1 : -1); }
  else if (Math.hypot(dx, dy) > 10) CAL.swiped = Date.now(); // a drag is no tap (a mouse would click the free hour below)
});
document.addEventListener('pointercancel', () => { calSw = null; });
// the click right after a swipe is not a tap
document.addEventListener('click', e => { if (Date.now() - (CAL.swiped || 0) < 400) { e.preventDefault(); e.stopPropagation(); } }, true);

// ---------- One calm tip after creating a Wir (once: store.prompted.calTip 1 = due, 2 = shown) ----------
function calTipHtml() {
  if (!calSee() || CALX.missing) return '';
  if (store.prompted?.calTip === 1) { store.prompted.calTip = 2; saveLocal(); CAL.tipNow = true; }
  if (!CAL.tipNow) return '';
  return `<div class="card caltip"><p>${tl('Nutzt ihr Google oder Apple? Mit der Google-Familiengruppe oder der Apple-Familienfreigabe bekommt ihr einen gemeinsamen Kalender „Familie“. Den könnt ihr unter Kalender › Kalender verbinden mit Djuu verbinden.')}</p>
    <div class="caltipacts"><button type="button" class="linkbtn strong" data-caltipgo="1">${tl('Kalender verbinden')}</button><button type="button" class="round sm" data-caltipx="1" aria-label="${tl('Hinweis schließen')}">${svg('close')}</button></div></div>`;
}

// ---------- Pages and interaction ----------
Object.assign(WIR_PAGES, { cal: calView, calentry: calEntryView, calplan: calPlanView, calcals: calCalsView, callink: calLinkView, calext: calExtView, calinfo: calInfoView });
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  // an open menu closes with any tap outside of it
  if (CAL.menu && !t.closest('.calpop') && !d.calmenu && !d.calpick) { CAL.menu = ''; if (view().page === 'cal' && !d.calview) renderPanel(); }
  if (d.calnew) { CAL.edit = calDraft(d.calnew, view().page === 'cal' && isYmd(CAL.date) ? { date: CAL.date } : {}); go({ type: 'wir', page: 'calentry' }); }
  else if (d.calview) { CAL.view = d.calview; CAL.menu = ''; CAL.scroll = null; calRemember(); renderPanel(); }
  else if (d.calmenu) { CAL.menu = CAL.menu === d.calmenu ? '' : d.calmenu; renderPanel(); }
  else if (d.calpick) { CAL.menu = CAL.menu === 'pick' ? '' : 'pick'; CAL.pick = CAL.date.slice(0, 7); renderPanel(); }
  else if (d.calpickm) { const [y, m] = CAL.pick.split('-').map(Number), n = new Date(y, m - 1 + +d.calpickm, 1, 12); CAL.pick = kOf(n).slice(0, 7); renderPanel(); }
  else if (d.calgo) { CAL.date = d.calgo; CAL.menu = ''; CAL.scroll = null; calRemember(); renderPanel(); }
  else if (d.caltoday) { CAL.date = kOf(today0()); CAL.menu = ''; CAL.scroll = null; CAL.span = 8; calRemember(); renderPanel(); }
  else if (d.calshift) calShift(+d.calshift);
  else if (d.calday) { CAL.view = 'day'; CAL.date = d.calday; CAL.menu = ''; CAL.scroll = null; calRemember(); renderPanel(); }
  else if (d.pinopen) { if (PIN_OPEN.has(d.pinopen)) PIN_OPEN.delete(d.pinopen); else PIN_OPEN.add(d.pinopen); renderPanel(); }
  else if (d.pinx) { const p = store.prompted.pin = store.prompted.pin || {}; p[d.pinx] = Date.now(); save(); renderPanel(); }
  else if (d.calhub) { CAL.view = 'day'; CAL.date = d.calhub; CAL.menu = ''; CAL.scroll = null; calRemember(); go({ type: 'wir', page: 'cal' }); }
  else if (d.calsel) { CAL.date = d.calsel; calRemember(); renderPanel(); }
  else if (d.callink) { CAL.link = calLinkDraft(d.callink === 'new' ? '' : d.callink); go({ type: 'wir', page: 'callink' }); }
  else if (d.clcolor) { calLinkRead(); CAL.link.color = d.clcolor; renderPanel(); }
  else if (d.clscope) { calLinkRead(); CAL.link.scope = d.clscope === 'wir' && calEdit() ? 'wir' : 'me'; renderPanel(); }
  else if (d.clsave) calLinkSave();
  else if (d.cldel) {
    const L = CAL.link;
    if (!L?.id || !confirm(tl('Diesen Kalender trennen? Seine Termine verschwinden aus Djuu.'))) return;
    api('DELETE', `/api/collections/cal_links/records/${L.id}`).then(() => {
      CALX.links = CALX.links.filter(l => l.id !== L.id); CALX.idx = null; calLinksSave(); delete CAL_LAYERS['x:' + L.id]; writeJson(CAL_LAYER_KEY, CAL_LAYERS);
      CAL.link = null; toast(tl('Kalender getrennt.')); back();
    }, x => toast(accountError(x)));
  }
  else if (d.calext) { const [id, i] = d.calext.split('|'); CAL.ext = { id, i: +i }; go({ type: 'wir', page: 'calext' }); }
  else if (d.calinfo) { const [id, k0, k] = d.calinfo.split('|'); CAL.info = { id, k0, k }; go({ type: 'wir', page: 'calinfo' }); }
  else if (d.caltipgo) { CAL.tipNow = false; CAL.link = calLinkDraft(''); go({ type: 'wir', page: 'callink' }); }
  else if (d.caltipx) { CAL.tipNow = false; renderPanel(); }
  else if (d.calopen) { const [id, k0] = d.calopen.split('|'); calOpen(id, k0); }
  else if (d.calscope && CAL.edit?.occ) { CAL.edit = calScope(d.calscope, CAL.edit.occ); renderPanel(); }
  else if (d.calrevert) {
    const D = CAL.edit, x = D && store.cal.find(y => y.id === D.id);
    if (!x) return;
    const ch = { ...(x.changes || {}) }; delete ch[D.occ]; x.changes = ch;
    CAL.edit = CAL.series = null; save(); toast(tl('Der Termin ist wieder wie die anderen.')); back();
  }
  else if (d.calclosed) { CAL.edit = calDraft('closed', { kids: [d.calclosed], place: kidById(d.calclosed)?.school || '' }); go({ type: 'wir', page: 'calentry' }); }
  else if (d.calkind) { calReadForm(); CAL.edit.kind = d.calkind; if (isRun(CAL.edit)) CAL.edit.who = CAL.edit.who.slice(0, 1); renderPanel(); }
  else if (d.calkid) { calReadForm(); const L = CAL.edit.kids; CAL.edit.kids = L.includes(d.calkid) ? L.filter(x => x !== d.calkid) : L.concat(d.calkid); renderPanel(); }
  else if (d.calrun) { calReadForm(); CAL.edit.who = CAL.edit.who[0] === d.calrun ? [] : [d.calrun]; renderPanel(); }
  else if (d.calwho) {
    calReadForm(); const D = CAL.edit, kid = !!kidById(d.calwho), L = kid ? D.kids : D.who;
    const next = L.includes(d.calwho) ? L.filter(x => x !== d.calwho) : L.concat(d.calwho);
    if (kid) D.kids = next; else D.who = next; renderPanel();
  }
  else if (d.calplace) { calReadForm(); CAL.edit.place = d.calplace.slice(0, 80); renderPanel(); }
  else if (d.calalarmx) { calReadForm(); CAL.edit.alarm = (CAL.edit.alarm || []).filter(x => x !== d.calalarmx); renderPanel(); }
  else if ('calpraxis' in d) { calReadForm(); calPickPraxis(d.calpraxis); renderPanel(); }
  else if (d.calsave) calSave();
  else if (d.caldel && CAL.edit?.scope === 'one') {
    const D = CAL.edit, x = store.cal.find(y => y.id === D.id);
    if (!x || !confirm(tl('Nur den Termin am {date} löschen? Die anderen bleiben.', { date: dOf(D.occ).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }) }))) return;
    const ov = { ...(x.overrides || {}) }; delete ov[D.occ];
    x.changes = calTrim({ ...(x.changes || {}), [D.occ]: { del: true } }); x.overrides = ov;
    CAL.edit = CAL.series = null; save(); toast(tl('Dieser Termin ist gelöscht.')); back();
  }
  else if (d.caldel) { if (!confirm(tl('Diesen Eintrag löschen?'))) return; store.cal = store.cal.filter(x => x.id !== CAL.edit.id); CAL.edit = null; save(); back(); }
  else if (d.caltake || d.calgive) {
    const [id, k] = (d.caltake || d.calgive).split('|'), x = store.cal.find(y => y.id === id);
    if (!x || !calEdit()) return;
    const o = { ...(x.overrides || {}) };
    if (d.caltake) o[k] = meId(); else delete o[k];
    // overrides of days long gone are not kept
    const old = kOf(addDays(today0(), -30));
    for (const day of Object.keys(o)) if (day < old) delete o[day];
    x.overrides = o; save();
    if (view().page === 'calentry') { CAL.edit = CAL.series = null; back(); } else renderPanel();
    if (d.caltake) toast(tl('Eingetragen: Du übernimmst.'));
  }
  else if (d.calmore) { CAL.span = Math.min(57, CAL.span + 7); renderPanel(); }
  else if (d.calplan) { CAL.plan = calPlanDraft(store.profile.kids[0]?.id); go({ type: 'wir', page: 'calplan' }); }
  else if (d.plankind) { CAL.plan = calPlanDraft(CAL.plan.kid, d.plankind); renderPanel(); }
  else if (d.plankid) { CAL.plan = calPlanDraft(d.plankid, CAL.plan.kind); renderPanel(); }
  else if (d.plansave) calPlanSave();
});
// a tap on a free hour of the grid: a new entry at that day and hour (for people who may edit)
document.addEventListener('click', e => {
  const col = e.target.closest && e.target.closest('.cgcol');
  if (!col || e.target.closest('button') || !calEdit()) return;
  const hh = parseFloat(getComputedStyle(col).getPropertyValue('--hh')) || 44, h = Math.max(0, Math.min(23, Math.floor((e.clientY - col.getBoundingClientRect().top) / hh)));
  CAL.edit = calDraft('event', { date: col.dataset.calslot, from: hmText(h * 60), to: h < 23 ? hmText((h + 1) * 60) : '23:59' });
  go({ type: 'wir', page: 'calentry' });
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && CAL.menu && view().page === 'cal') { CAL.menu = ''; renderPanel(); } });
document.addEventListener('change', e => {
  if (e.target.dataset?.callayer) { CAL_LAYERS[e.target.dataset.callayer] = e.target.checked; writeJson(CAL_LAYER_KEY, CAL_LAYERS); CAL_MEMO.clear(); return; }
  if (e.target.id === 'calRepeat' && CAL.edit) { calReadForm(); renderPanel(); }
  // a reminder from the dropdown; a time added or removed changes which reminders fit (without a time: at 9:00)
  if (e.target.id === 'calAlarmAdd' && CAL.edit && e.target.value) { calReadForm(); const L = CAL.edit.alarm || []; if (!L.includes(e.target.value) && L.length < 3) CAL.edit.alarm = L.concat(e.target.value); renderPanel(); }
  if (e.target.id === 'calFrom' && CAL.edit && !!e.target.value !== !!CAL.edit.from) { calReadForm(); const ok = CAL_ALARMS(isHm(CAL.edit.from)).map(a => a[0]); CAL.edit.alarm = (CAL.edit.alarm || []).filter(c => ok.includes(c)); renderPanel(); }
  if (e.target.id === 'calDate' && CAL.edit) { calReadForm(); if (CAL.edit.kind === 'closed' && (!CAL.edit.end || CAL.edit.end < CAL.edit.date)) { CAL.edit.end = CAL.edit.date; renderPanel(); } }
});
