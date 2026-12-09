/* Djuu "Wir": the hub of a family. People in three groups (Familie, Kinder, Helfer:innen) with access per area,
   the first steps, Meine Orte, "Was passt zu euch?", Gemerkt, settings, account and "Über Djuu".
   Einkauf and Besorgungen are unchanged (family.js); they only open from the tiles here and follow the access rules.
   Guests (no account) use the map, search and events; the Wir, the lists, Gemerkt and Meine Orte need an account.
   Loaded after app.js, family.js and sync.js. */
'use strict'; // i18n-skip

// ---------- People, groups and access ----------
const AREAS = [['shop', tl('Einkauf und Packlisten')], ['errands', tl('Besorgungen und To-dos')], ['cal', tl('Kalender')], ['saved', tl('Gemerkt')], ['care', tl('Notfall-Infos')]];
const LEVELS = [['none', tl('Nicht sichtbar')], ['view', tl('Sehen')], ['edit', tl('Sehen und ändern')]];
const DEFAULT_PERMS = { family: { shop: 'edit', errands: 'edit', cal: 'edit', saved: 'edit', care: 'edit' }, helper: { shop: 'view', errands: 'view', cal: 'view', saved: 'none', care: 'none' } };
const ROLES_ME = [tl('Mama'), tl('Papa'), tl('Elternteil'), tl('Bezugsperson'), tl('Anderes …')];
const ROLES_FAMILY = [tl('Partner:in'), tl('Elternteil'), tl('Oma / Opa'), tl('Tante / Onkel'), tl('Anderes …')];
const ROLES_HELPER = [tl('Babysitter:in'), tl('Tagesmutter / -vater'), tl('Freund:in'), tl('Nachbar:in'), tl('Anderes …')];
const FIT_TAGS = [tl('Alleinerziehend'), tl('Regenbogenfamilie'), tl('Zwei Zuhause'), tl('Patchwork'), tl('Pflege- oder Adoptivfamilie'), tl('Mehrsprachig'), tl('Großeltern helfen mit'), tl('Inklusion, besonderer Bedarf'), tl('Neu in Hamburg'), tl('Mehrlinge')];
const PLACE_NAMES = [tl('Zuhause'), tl('Arbeit'), tl('Kita'), tl('Oma & Opa')];

store.places = store.places || [];
// dogs are entries in the Wir (a name is optional); an old count ("Hunde in der Familie: 2") becomes that many entries
if (!Array.isArray(store.profile.dogList)) store.profile.dogList = Array.from({ length: Math.max(0, Math.min(9, +store.profile.dogs || 0)) }, () => ({ id: pbId(), name: '' }));
delete store.profile.dogs;
store.favBy = store.favBy || {};
// photos belong to the person and are shared like the person (children: family group only); old phone-only photos move in
if (store.kidPhotos) {
  for (const x of store.profile.kids.concat(store.profile.dogList || [])) if (store.kidPhotos[x.id] && !x.photo) x.photo = store.kidPhotos[x.id];
  delete store.kidPhotos;
}
for (const a of store.profile.adults) { a.grp = a.grp || 'family'; a.perms = a.perms || { ...DEFAULT_PERMS[a.grp] }; }
// the old single "Zuhause" becomes the first of "Meine Orte"
if (store.profile.home && !store.places.length) {
  const h = store.profile.home, plz = (String(h.label).match(/\b\d{5}\b/) || [''])[0];
  store.places.push({ id: pbId(), name: tl('Zuhause'), plz, address: '', lat: h.lat, lon: h.lon, shared: false, def: true, mine: true });
}
// people who used Djuu before the first steps existed do not see them
if (store.onboarded == null) store.onboarded = store.profile.adults.some(a => a.name) || store.profile.kids.length > 0 || store.shop.items.length > 0;
if (store.welcomed == null) store.welcomed = store.onboarded || store.favorites.length > 0 || store.savedOffers.length > 0;
save();

const signedIn = () => typeof auth !== 'undefined' && !!auth?.family;
const meAdult = () => store.profile.adults.find(a => a.id === meId()) || null;
const expired = a => !!a?.until && a.until < ymd(today0());
const isAdmin = () => signedIn() && !!meAdult()?.admin;
// what this person may do in an area: 'none', 'view' or 'edit'. Guests: nothing (the lists need an account).
function perm(area) {
  if (!signedIn()) return 'none';
  const me = meAdult();
  if (!me) return 'none';
  if (me.admin) return 'edit';
  if (expired(me)) return 'none';
  return me.perms?.[area] || (area === 'care' ? 'view' : 'edit');
}
const W = { onb: 1, add: { grp: 'family', role: '', perms: null, until: '', name: '' }, place: null, fitDraft: null, savedTab: 'orte', savedWho: '', remind: null, busy: false };

const kidAgeText = k => ageText(kidAge(k));
// Birth date in three parts: day, month, year. Only the year is needed; a day needs a month.
// key: an index of store.profile.kids, or 'new' for the "add child" page (W.add)
const MONTHS = () => Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString(LOCALE, { month: 'long' }));
function birthParts(k) { const [y, m] = String(k.ym || '').split('-'); return { y: y || '', m: m ? String(+m) : '', d: m && k.d ? String(+k.d) : '' }; }
function birthHtml(key, k, withLabel = true) {
  const b = birthParts(k), now = new Date().getFullYear();
  const sel = (part, label, opts) => `<select data-birth="${key}|${part}" aria-label="${label}"${part === 'd' && !b.m ? ' disabled' : ''}>${opts}</select>`;
  return `<div class="field birth">${withLabel ? `<label>${tl('Geburtsdatum')}</label>` : ''}
    <div class="birthrow">${sel('d', tl('Tag'), `<option value="">${tl('Tag')}</option>` + Array.from({ length: 31 }, (_, i) => `<option${b.d === String(i + 1) ? ' selected' : ''}>${i + 1}</option>`).join(''))}
      ${sel('m', tl('Monat'), `<option value="">${tl('Monat')}</option>` + MONTHS().map((n, i) => `<option value="${i + 1}"${b.m === String(i + 1) ? ' selected' : ''}>${esc(n)}</option>`).join(''))}
      ${sel('y', tl('Jahr'), `<option value="">${tl('Jahr')} *</option>` + Array.from({ length: 19 }, (_, i) => now - i).map(y => `<option${b.y === String(y) ? ' selected' : ''}>${y}</option>`).join(''))}</div>
    ${withLabel ? `<p class="note">${tl('Nur das Jahr ist Pflicht. Je genauer, desto besser passen die Vorschläge.')}</p>` : ''}</div>`;
}
// read the three parts back into the child: "YYYY", "YYYY-MM" and a day only together with a month; nothing in the future
function setBirth(k, part, value) {
  const b = { ...birthParts(k), [part]: value };
  if (!b.m) b.d = '';
  const now = new Date(), y = +b.y, m = +b.m, d = +b.d;
  if (y && m && (y > now.getFullYear() || (y === now.getFullYear() && (m > now.getMonth() + 1 || (m === now.getMonth() + 1 && d > now.getDate()))))) { toast(tl('Das Datum liegt in der Zukunft.')); return false; }
  k.ym = b.y ? (b.m ? `${b.y}-${String(m).padStart(2, '0')}` : b.y) : '';
  k.d = b.m && b.d ? b.d : '';
  k.approx = false; // what was entered now is what we know
  return true;
}
// a person: the photo with a ring in their colour, else the first letter on their colour (dark text on yellow)
function avatarHtml(m, size = '') {
  const c = safeColor(m.color), ph = safePhoto(m.photo);
  return ph ? `<span class="av ring ${esc(size)}" style="--c:${c}"><img src="${esc(ph)}" alt=""></span>`
    : `<span class="av ${esc(size)}" style="--c:${c};color:${onColor(c)}" aria-hidden="true">${esc((m.name || '?').slice(0, 1).toUpperCase())}</span>`;
}
const adultById = id => store.profile.adults.find(a => a.id === id);
const dogs = () => store.profile.dogList || [];
const dogName = d => d.name || tl('Hund');
const dogAv = (d, size = '') => { const c = safeColor(d.color, '#FFD166'), ph = safePhoto(d.photo); return ph ? `<span class="av dog ring ${esc(size)}" style="--c:${c}"><img src="${esc(ph)}" alt=""></span>` : `<span class="av dog ${esc(size)}" style="background:${c};color:${onColor(c)}" aria-hidden="true">${svg('paw')}</span>`; };
// dogs, like children, can be added and changed by the family group (not by helpers)
const canEditFamily = () => isAdmin() || meAdult()?.grp === 'family';
const kidById = id => store.profile.kids.find(k => k.id === id);
function badgeOf(a) {
  if (a.admin) return [tl('Admin'), ''];
  if (!a.account && signedIn()) return [tl('Ohne Zugang'), 'grey'];
  if (a.until) return [tl('Befristet'), 'sun'];
  const v = Object.values(a.perms || {});
  return v.every(x => x === 'edit') ? null : v.every(x => x === 'none') ? [tl('Kein Zugriff'), 'grey'] : v.some(x => x === 'edit') ? [tl('Eingeschränkt'), ''] : [tl('Sehen'), ''];
}
const fmtUntil = d => new Date(d + 'T12:00').toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
function adultSub(a) {
  const seen = AREAS.filter(([k]) => a.perms?.[k] && a.perms[k] !== 'none').map(([, l]) => l);
  const parts = [];
  if (a.role) parts.push(tl(a.role));
  if (a.grp === 'helper' && a.until) parts.push(`${tl('bis')} ${fmtUntil(a.until)}`);
  else if (!a.admin && a.perms && Object.values(a.perms).some(x => x !== 'edit') && seen.length) parts.push(tl('Sieht ') + (seen.length > 1 ? seen.slice(0, -1).join(', ') + tl(' und ') + seen[seen.length - 1] : seen[0]));
  if (!parts.length && emailOf(a.id) && (isAdmin() || a.id === meId())) parts.push(emailOf(a.id)); // e-mails only for the admin (the server sends no others)
  return parts.join(' · ');
}

// ---------- Small building blocks ----------
const navRow = (open, icon, title, sub) => `<button type="button" class="navrow" data-wir="${open}"><span class="navic">${svg(icon)}</span><span class="navtx"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${svg('next')}</button>`;
const levelSelect = (id, area, value, disabled) => `<select class="lvl" data-perm="${id}|${area}" aria-label="${esc(AREAS.find(a => a[0] === area)[1])}"${disabled ? ' disabled' : ''}>${LEVELS.map(([v, l]) => `<option value="${v}"${value === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
const roleSelect = (list, on, attr, label) => `<select ${attr}="1" aria-label="${esc(label)}"><option value="">${tl('Keine Angabe')}</option>${(on && !list.includes(on) ? [on] : []).concat(list).map(r => `<option value="${esc(r)}"${on === r ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`;
const chipRow = (list, on, attr) => `<div class="fgrid">${list.map(r => `<button type="button" class="chip${on === r ? ' on' : ''}" ${attr}="${esc(r)}" aria-pressed="${on === r}">${on === r ? svg('check') : ''}${esc(r)}</button>`).join('')}</div>`;
const toggleRow = (attr, on, title, sub, extra = '') => `<label class="tgl"><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="tglr">${on ? `<small>${tl('Ein')}</small>` : ''}<input type="checkbox" role="switch" ${attr}${on ? ' checked' : ''}${extra}></span></label>`;
const hint = text => `<p class="hintbox">${text}</p>`;

// ---------- Hub ----------
// one calm line when the session ended: everything stays, and goes out after signing in again
const reloginHint = () => auth?.ended ? `<p class="hintbox">${tl('Bitte melde dich neu an.')} <button type="button" class="linkbtn strong" data-wir="login">${tl('Anmelden')}</button></p>` : '';
// the Wir is gone for this account (deleted, removed) or the access ended: say so once, then a new Wir or an invite
function goneView() {
  const g = auth.gone || {};
  const d = g.date ? new Date(g.date + 'T12:00').toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const title = g.kind === 'expired' ? (d ? tl('Dein Zugang ist am {date} abgelaufen.', { date: d }) : tl('Dein Zugang ist abgelaufen.'))
    : g.kind === 'left' ? tl('Du hast das Wir verlassen.') : tl('Euer Wir gibt es nicht mehr.');
  const text = g.kind === 'expired' ? tl('Der Admin kann ihn verlängern. Du kannst auch ein eigenes Wir anlegen oder einer neuen Einladung folgen.')
    : g.kind === 'left' ? tl('Dein Konto bleibt. Du kannst ein neues Wir anlegen oder einer Einladung folgen.')
    : tl('Vielleicht wurde es gelöscht oder du wurdest entfernt. Du kannst ein neues Wir anlegen oder einer Einladung folgen.');
  return `<div class="wirhead guest"><span class="av lg ghost">${svg('user')}</span><h2>${tl('Wir')}</h2></div>
    <div class="empty"><b>${esc(title)}</b>${esc(text)}</div>
    <p class="note center">${tl('Für eine Einladung öffne einfach den Link, den du bekommen hast.')}</p>
    <div class="stick"><button type="button" class="btn big primary" data-gonenew="1">${tl('Neues Wir anlegen')}</button></div>`;
}
function wirHub() {
  if (!hasToken() && !auth?.ended) return guestHub();
  if (auth.ended && !auth.family) return loginView();
  if (!auth.family) return SY.invite ? joinView() : auth.gone ? goneView() : onboardingView(); // the first step creates the Wir
  if (!store.onboarded && meAdult() && !meAdult().admin) { store.onboarded = true; saveLocal(); } // the first steps are for the person creating the Wir
  if (!store.onboarded) return onboardingView();
  const ms = members(), kids = ms.filter(m => m.kid), adults = store.profile.adults;
  const fam = adults.filter(a => a.grp !== 'helper').length, help = adults.filter(a => a.grp === 'helper').length;
  const nd = dogs().length;
  const count = [fam && `${fam} ${fam === 1 ? tl('Erwachsene:r') : tl('Erwachsene')}`, kids.length && `${kids.length} ${kids.length === 1 ? tl('Kind') : tl('Kinder')}`, help && `${help} ${help === 1 ? tl('Helfer:in') : tl('Helfer:innen')}`, nd && `${nd} ${nd === 1 ? tl('Hund') : tl('Hunde')}`].filter(Boolean).join(' · ');
  // only the pictures (the names are in "Verwalten"); invited adults who have not joined yet (admins: open invites) as dashed circles
  const person = m => `<button type="button" class="avbtn named" data-wirperson="${m.id}" aria-label="${esc(m.name)}" title="${esc(m.name)}">${avatarHtml(m)}</button>`;
  if (isAdmin() && (!W.invAt || Date.now() - W.invAt > 60000)) loadInvites();
  const invited = openInvites().map(i => {
    const n = i.name || (i.role ? tl(i.role) : i.group === 'helper' ? tl('Helfer:in') : tl('Erwachsene:r'));
    return `<button type="button" class="avbtn named invited" data-wir="people" aria-label="${esc(n)} · ${tl('eingeladen')}" title="${esc(n)} · ${tl('eingeladen')}"><span class="av ghost">${i.name ? esc(i.name.slice(0, 1).toUpperCase()) : svg('link')}</span></button>`;
  });
  const humans = ms.filter(m => !m.kid && adultById(m.id)?.grp !== 'helper').concat(ms.filter(m => m.kid), ms.filter(m => !m.kid && adultById(m.id)?.grp === 'helper')).map(person).concat(invited);
  const pets = dogs().map(d => `<button type="button" class="avbtn dogav" data-wirdog="${d.id}" aria-label="${esc(dogName(d))}" title="${esc(dogName(d))}">${dogAv(d)}</button>`);
  // as many pictures as fit in one row (46 px + 6 px gap each, the line before the dogs, the add button), then "+N"
  const width = ($('#panelBody')?.clientWidth || 360) - 66 - (pets.length ? 12 : 0); // panel and card padding, card border
  const fit = w => Math.max(3, Math.floor((w + 6) / 52) - (isAdmin() ? 1 : 0)), all = humans.length + pets.length;
  const slots = fit(width);
  const over = all > slots, room = over ? slots - 1 : all, h = Math.min(humans.length, room), dg = room - h;
  const more = over ? [`<button type="button" class="avbtn named" data-wir="people" aria-label="${tl('Alle anzeigen')}"><span class="av more">+${all - room}</span></button>`] : [];
  const shown = humans.slice(0, h).concat(dg ? [`<span class="avsep" aria-hidden="true"></span>`].concat(pets.slice(0, dg)) : [], more);
  const placeNames = store.places.filter(p => p.mine !== false).map(p => tl(p.name)).slice(0, 3).join(', ') + (store.places.length > 3 ? ' …' : '');
  const placesSub = !placeNames ? tl('Zuhause, Kita, Arbeit · für Entfernungen und Wege') : placeNames.length <= 26 ? `${placeNames} · ${tl('für Entfernungen und Wege')}` : placeNames;
  const me = meAdult();
  return `${wirHeadHtml()}${reloginHint()}
    ${expired(me) && signedIn() ? hint(tl('Dein Zugang ist abgelaufen. Der Admin kann ihn verlängern.')) : ''}
    <div class="card people"><div class="cardhead"><h4>${tl('Personen')}</h4>${me?.grp === 'helper' ? `<button type="button" class="round sm" data-wir="people" aria-label="${tl('Alle anzeigen')}" title="${tl('Alle anzeigen')}">${svg('next')}</button>` : `<button type="button" class="round sm" data-wir="people" aria-label="${tl('Verwalten')}" title="${tl('Verwalten')}">${svg('edit')}</button>`}</div>
      <div class="avrow">${shown.join('')}
        ${isAdmin() ? `<button type="button" class="avbtn named" data-wir="addwho" aria-label="${tl('Person hinzufügen')}"><span class="av add">${svg('plus')}</span></button>` : ''}</div>
      <p class="note">${count || tl('Noch niemand eingetragen.')}</p></div>
    ${wirNewsHtml()}
    ${typeof calPinCards === 'function' ? calPinCards() : ''}
    ${wirRemindCard()}
    ${typeof calHubCard === 'function' ? calHubCard() : ''}
    ${typeof wirListsCard === 'function' ? wirListsCard() : ''}
    ${typeof calTipHtml === 'function' ? calTipHtml() : ''}
    <div class="card navlist">
      ${careSee() && (store.kidCare || []).length ? navRow('carelist', 'heart', tl('Notfall-Infos'), esc(careKidsText())) : ''}
      ${careRowHtml()}
      ${contactsSee() && ((store.contacts || []).length || contactsEdit()) ? navRow('contacts', 'phone', tl('Wichtige Kontakte'), esc(contactsSub())) : ''}
      ${navRow('places', 'pin', tl('Meine Orte'), esc(placesSub))}
      ${me?.grp === 'helper' ? '' : navRow('fit', 'star', tl('Was passt zu euch?'), tl('Interessen · damit Djuu passende Ideen zeigt'))}</div>`;
}

// the head of the Wir: its photo (76 px) or first letter, the name, and what I am here
// The title is simply "Wir", the same for everyone. Only a name the admin gave the Wir (e.g. "Familie Rossi") replaces it.
// Names made automatically before ("Annas Wir", "Anna’s Us", "Familie", "Wir") count as no own name.
const ownWirName = () => { const n = (auth?.familyName || '').trim(); return !n || /^(wir|us|familie)$/i.test(n) || /^\S+(s|’|') Wir$/.test(n) || /^\S+’s Us$/.test(n) ? '' : n; };
const wirName = () => ownWirName() || tl('Wir');
const adminColor = () => safeColor((members().find(m => adultById(m.id)?.admin) || members()[0])?.color);
function wirAvatar(size = 'xl') {
  return safePhoto(store.wirPhoto) ? `<span class="av ring ${size}" style="--c:${adminColor()}"><img src="${esc(safePhoto(store.wirPhoto))}" alt=""></span>`
    : `<span class="av ${size}" style="--c:${adminColor()};color:${onColor(adminColor())}" aria-hidden="true">${esc(wirName().slice(0, 1).toUpperCase())}</span>`;
}
function wirHeadHtml() {
  const me = meAdult(), admin = isAdmin();
  const what = admin ? tl('Du bist Admin') : me?.grp === 'helper' ? (me.role ? tl(me.role) : tl('Helfer:in')) : tl('Familie');
  return `<div class="wirtop"><span class="photobox">${wirAvatar()}${admin ? `<button type="button" class="cambtn" data-lookphoto="wir|" aria-label="${tl('Foto des Wir ändern')}">${svg('camera')}</button>` : ''}</span>
    <span class="wirtx">${admin ? `<button type="button" class="wirname${wirName().length > 18 ? ' long' : ''}" data-wir="wirname" aria-label="${tl('Namen des Wir ändern')}">${esc(wirName())}</button>` : `<b class="wirname${wirName().length > 18 ? ' long' : ''}">${esc(wirName())}</b>`}</span>
      <button type="button" class="round wirgear" data-wir="settings" aria-label="${tl('Ich & Einstellungen')}">${svg('gear')}</button></div>`;
}
function wirNameView() {
  return `${head(tl('Name des Wir'))}<form id="wirNameForm"><div class="field"><label for="wirNameIn">${tl('Eigener Name')} <small class="muted">${tl('freiwillig')}</small></label><input id="wirNameIn" maxlength="60" value="${esc(ownWirName())}" placeholder="${tl('z. B. Familie Rossi')}"></div>
    <p class="note">${tl('Alle im Wir sehen denselben Namen. Ohne eigenen Namen steht dort einfach „Wir“.')}</p>
    <div class="stick"><button type="submit" class="btn big primary">${tl('Speichern')}</button></div></form>`;
}
// photo, name and colour of one entry: the big avatar with the camera, and how others will see the person
function looksTop(x, kind, nameField) {
  const m = kind === 'dog' ? null : members().find(y => y.id === x.id) || { ...x, color: safeColor(x.color) };
  const edit = kind === 'dog' ? isAdmin() : canEditLooks(x), av = kind === 'dog' ? dogAv(x, 'xl') : avatarHtml(m, 'xl');
  return `<div class="looktop"><span class="photobox">${av}${edit ? `<button type="button" class="cambtn" data-lookphoto="${kind}|${x.id}" aria-label="${tl('Foto ändern')}">${svg('camera')}</button>` : ''}</span>
      ${edit ? `<button type="button" class="linkbtn strong" data-lookphoto="${kind}|${x.id}">${x.photo ? tl('Foto ändern') : tl('Foto hinzufügen')} · ${tl('freiwillig')}</button>` : ''}</div>
    ${nameField}
    ${kind === 'dog' && edit ? `<div class="field"><label>${tl('Farbe')}</label>${colorPicker(x.id, x.color || '#FFD166')}</div>` : ''}
    ${kind !== 'dog' && edit ? `<div class="field"><label>${tl('Farbe')} <small class="muted">${tl('Gilt für Listen, Filter und Kalender')}</small></label>${colorPicker(x.id, m.color)}</div>` : ''}
    <p class="note">${kind === 'kid' ? tl('Das Foto von {name} sehen nur Mitglieder der Familie.', { name: esc(x.name || tl('Kind')) }) : kind === 'dog' ? tl('Das Foto sehen nur Mitglieder der Familie.') : tl('Alle im Wir sehen das Foto.')}</p>`;
}

// ---------- First steps (name is the only thing that is needed) ----------
function onboardingView() {
  const dots = `<div class="dots" aria-label="${tl('Schritt')} ${W.onb} / 3">${[1, 2, 3].map(i => `<i class="${i === W.onb ? 'on' : ''}"></i>`).join('')}</div>`;
  const me = meAdult();
  if (W.onb === 1) {
    const c = me?.color || MEMBER_COLORS[0], av = { name: me?.name || '?', color: c, photo: me?.photo };
    return `${dots}<h2 class="big">${tl('Wer bist du?')}</h2>
      <div class="looktop"><span class="photobox" id="onbAv">${avatarHtml(av, 'xl')}<button type="button" class="cambtn" data-lookphoto="me|" aria-label="${tl('Foto hinzufügen')}">${svg('camera')}</button></span>
        <button type="button" class="linkbtn strong" data-lookphoto="me|">${me?.photo ? tl('Foto ändern') : tl('Foto hinzufügen')} · ${tl('freiwillig')}</button></div>
      <div class="field"><label for="onbName">${tl('Vorname oder Spitzname')}</label><input id="onbName" maxlength="30" autocomplete="given-name" value="${esc(me?.name || '')}"></div>
      <div class="field"><label>${tl('Deine Rolle')} <small class="muted">${tl('Freiwillig')}</small></label>${roleSelect(ROLES_ME, me?.role, 'data-onbrole', tl('Deine Rolle'))}</div>
      <div class="field"><label>${tl('Deine Farbe')} <small class="muted">${tl('So erkennt dich deine Familie in Listen und Filtern')}</small></label>${colorPicker('me', c)}</div>
      <div class="stick"><button type="button" class="btn big primary" data-onb="2"${W.busy ? ' disabled' : ''}>${tl('Weiter')}</button></div>`;
  }
  if (W.onb === 2) {
    const home = store.places.find(p => p.def);
    return `${dots}<h2 class="big">${tl('Euer Wir')}</h2><p class="muted text">${tl('Trag deine Kinder ein, dann zeigen wir passende Termine. Ein Spitzname reicht.')}</p>
      ${store.profile.kids.map((k, i) => `<div class="kidblock"><input data-kid="${i}" data-k="name" value="${esc(k.name || '')}" placeholder="${tl('Vorname oder Spitzname')}" maxlength="20" aria-label="${tl('Name')}">
        ${birthHtml(i, k, false)}</div>`).join('')}
      ${store.profile.kids.length ? `<p class="note">${tl('Geburtsdatum: Nur das Jahr ist Pflicht. Je genauer, desto besser passen die Vorschläge.')}</p>` : ''}
      <button type="button" class="linkbtn plus" data-addkid="1">${svg('plus')}${tl('Kind hinzufügen')}</button>
      ${isAdmin() ? `<div class="field"><label for="onbWirName">${tl('Name eures Wir')} <small class="muted">${tl('freiwillig')}</small></label><input id="onbWirName" maxlength="60" placeholder="${tl('z. B. Familie Müller')}" value="${esc(ownWirName())}"><p class="note">${tl('Ohne Namen steht dort einfach „Wir“.')}</p></div>` : ''}
      <div class="field"><label>${tl('Habt ihr einen Hund?')} <small class="muted">${tl('freiwillig')}</small></label>
        ${dogs().map((d, i) => `<div class="dogline">${dogAv(d)}<input data-dogname="${i}" value="${esc(d.name)}" placeholder="${tl('Name (freiwillig)')}" maxlength="30" aria-label="${tl('Name')}"><button type="button" class="round sm" data-dogdel="${d.id}" aria-label="${tl('Entfernen')}">${svg('close')}</button></div>`).join('')}
        <button type="button" class="linkbtn plus" data-adddog="inline">${svg('plus')}${tl('Hund hinzufügen')}</button></div>
      <div class="field"><label for="onbPlz">${tl('Wo seid ihr zuhause?')} <small class="muted">${tl('freiwillig')}</small></label>
        <input id="onbPlz" inputmode="numeric" maxlength="5" placeholder="20251" value="${esc(home?.plz || '')}"><p class="note">${tl('Nur die Postleitzahl. Eine Adresse brauchen wir nicht.')}</p></div>
      <div class="stick"><button type="button" class="btn big primary" data-onb="3">${tl('Weiter')}</button><button type="button" class="btn ghost" data-onb="3" data-skip="1">${tl('Überspringen')}</button></div>`;
  }
  return `${dots}<h2 class="big">${tl('Gehört jemand dazu?')}</h2><p class="muted text">${tl('Lade Familie oder Helfer:innen ein, dann teilt ihr Einkauf, Besorgungen und Kalender. Jede:r bekommt einen eigenen Zugang.')}</p>
    <div class="radiocards">${[['family', 'user', tl('Erwachsene:r'), tl('Eigener Zugang, bearbeitet mit')], ['helper', 'heart', tl('Helfer:in'), tl('Zugang nach deiner Wahl')]].map(([g, ic, t, s]) =>
      `<button type="button" class="radiocard${W.add.grp === g && W.onbPick ? ' on' : ''}" data-onbpick="${g}"><span class="navic">${svg(ic)}</span><span class="navtx"><b>${t}</b><small>${s}</small></span><i class="radio"></i></button>`).join('')}</div>
    ${hint(`${tl('Das geht auch später unter')} <b>${tl('Wir')} › ${tl('Personen')}</b>.`)}
    <div class="stick"><button type="button" class="btn big primary" data-onb="invite"${W.onbPick ? '' : ' disabled'}>${tl('Einladen')}</button><button type="button" class="btn ghost" data-onb="done">${tl('Später')}</button></div>`;
}
function setPlzPlace(plz, name = tl('Zuhause')) {
  const g = GEO.plz.find(x => x[0] === plz);
  if (!g) return false;
  let p = store.places.find(x => x.def && x.mine !== false);
  if (!p) { p = { id: pbId(), name, shared: false, def: true, mine: true, address: '' }; store.places.push(p); }
  Object.assign(p, { plz, lat: g[1], lon: g[2] });
  return true;
}

// ---------- People ----------
function peopleView() {
  const ms = members(), adults = store.profile.adults, kids = ms.filter(m => m.kid);
  const row = (m, sub, badge) => `<li><button type="button" class="prow" data-wirperson="${m.id}">${avatarHtml(m)}<span class="navtx"><b>${esc(m.name)}${m.id === meId() ? ` ${tl('(du)')}` : ''}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${badge ? `<span class="pill ${badge[1]}">${badge[0]}</span>` : ''}${svg('next')}</button></li>`;
  const group = (title, sub, list) => `<div class="sec"><h4>${title}<small>${sub}</small></h4>${list.length ? `<ol class="card plist">${list.join('')}</ol>` : `<p class="muted text">${tl('Noch niemand.')}</p>`}</div>`;
  const adultRow = a => row(ms.find(m => m.id === a.id), adultSub(a), badgeOf(a));
  // under every group its own "+ … hinzufügen": adults and helpers are invited by admins, children by the family group
  const add = (attr, label) => `<button type="button" class="linkbtn plus" ${attr}>${svg('plus')}${label}</button>`;
  return `${head(tl('Personen'), `${tl('Wir')} · ${ms.length} ${ms.length === 1 ? tl('Person') : tl('Personen')}`)}
    ${group(tl('Erwachsene'), tl('Mit eigenem Zugang'), adults.filter(a => a.grp !== 'helper').map(adultRow))}
    ${isAdmin() ? add('data-addwho="family"', tl('Erwachsene:n hinzufügen')) : ''}
    ${group(tl('Kinder'), tl('Nur ein Eintrag, kein Zugang'), kids.map(m => { const k = kidById(m.id); return row(m, kidAgeText(k) + (k.approx && !k.remote ? ` · ${tl('Geburtsdatum ergänzen')}` : ''), null); }))}
    ${isAdmin() ? add('data-addwho="kid"', tl('Kind hinzufügen')) : canEditFamily() ? add('data-addkidpage="1"', tl('Kind hinzufügen')) : ''}
    ${group(tl('Helfer:innen'), isAdmin() ? tl('Du bestimmst, was sie sehen') : adults.filter(a => a.admin).length > 1 ? tl('Die Admins bestimmen, was sie sehen') : tl('Der Admin bestimmt, was sie sehen'), adults.filter(a => a.grp === 'helper').map(adultRow))}
    ${isAdmin() ? add('data-addwho="helper"', tl('Helfer:in hinzufügen')) : ''}
    ${invitesHtml()}
    ${meAdult()?.grp === 'helper' ? '' : `<div class="sec dogsec"><h4>${tl('Hunde')}<small>${tl('Für Hinweise, wo Hunde erlaubt sind')}</small></h4>
      ${dogs().length ? `<ol class="card plist dogs">${dogs().map(d => `<li><button type="button" class="prow" data-wirdog="${d.id}">${dogAv(d)}<span class="navtx"><b>${esc(dogName(d))}</b></span>${svg('next')}</button></li>`).join('')}</ol>` : ''}
      ${canEditFamily() ? `<button type="button" class="linkbtn plus" data-adddog="1">${svg('plus')}${tl('Hund hinzufügen')}</button>` : ''}</div>`}
    ${meAdult()?.grp === 'helper' ? '' : moreAboutHtml()}`;
}
// Personen › Eingeladen (admins): invite links that were sent and not used yet; a link can be taken back
function invitesHtml() {
  if (!isAdmin()) return '';
  if (!W.invFresh) { W.invFresh = true; loadInvites(); }
  const list = openInvites();
  if (!list.length) return '';
  const day = t => { const d = new Date(String(t || '').replace(' ', 'T')); return isNaN(d) ? '' : d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); };
  return `<div class="sec"><h4>${tl('Eingeladen')}<small>${tl('Noch nicht beigetreten')}</small></h4><ol class="card plist">${list.map(i => {
    const grp = i.group === 'helper' ? tl('Helfer:in') : tl('Erwachsene:r'), title = i.name || (i.role ? tl(i.role) : grp);
    const sub = [title !== grp ? grp : '', i.admin ? tl('Admin') : '', i.role && i.name ? tl(i.role) : '', i.until && day(i.until) ? tl('Zugang bis {date}', { date: day(i.until) }) : '',
      day(i.created) && tl('eingeladen am {date}', { date: day(i.created) }), day(i.expires) && tl('Link gilt bis {date}', { date: day(i.expires) })].filter(Boolean).join(' · ');
    return `<li class="invrow"><span class="navic">${svg('link')}</span><span class="navtx"><b>${esc(title)}</b><small>${esc(sub)}</small></span><button type="button" class="linkbtn" data-invrevoke="${esc(i.id)}"${W.busy ? ' disabled' : ''}>${tl('Link zurückziehen')}</button></li>`;
  }).join('')}</ol></div>`;
}
// invite links that are open (not used, not expired); only admins get them from the server
const openInvites = () => (isAdmin() ? (W.invites || []).filter(i => i && i.id && !(Date.parse(String(i.expires || '').replace(' ', 'T')) < Date.now())) : []);
async function loadInvites() {
  if (W.invLoading || !isAdmin() || !auth?.token) return;
  W.invLoading = true; W.invAt = Date.now();
  try { const r = await api('GET', '/api/djuu/invites'); W.invites = Array.isArray(r?.invites) ? r.invites : []; }
  catch (e) { if (e.status === 404 && !e.code) W.invites = []; } // a server without the list: nothing to show; offline: keep what is known
  W.invLoading = false;
  if (view().page === 'people' || view().type === 'me') rerender(); // never under a typing finger
}
async function revokeInvite(id) {
  if (!confirm(tl('Diesen Einladungslink zurückziehen? Wer ihn hat, kann damit nicht mehr beitreten.'))) return;
  W.busy = true; renderPanel();
  try { await api('POST', '/api/djuu/invite-revoke', { id }); W.invites = (W.invites || []).filter(i => i.id !== id); toast(tl('Link zurückgezogen.')); }
  catch (e) { toast(e.status === 404 && !e.code ? tl('Das geht gerade noch nicht.') : accountError(e)); }
  W.busy = false; renderPanel();
}
// family details that are not people: baby on the way, school holidays (kept from before)
function moreAboutHtml() {
  const pr = store.profile;
  return `<details class="fold"><summary>${tl('Mehr über euch')}</summary>
    <div class="field"><label for="expecting">${tl('Baby unterwegs? Errechneter Termin (optional)')}</label><input id="expecting" type="date" value="${esc(pr.expecting || '')}" min="${ymd(today0())}"></div>
    <div class="field"><label for="fedState">${tl('Bundesland (für eure Schulferien)')}</label><select id="fedState">${Object.entries(STATES).map(([c, n]) => `<option value="${c}"${(pr.state || 'DE-HH') === c ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    </details>`;
}

// "+": who is added? Each choice continues into the page below (child entry, invite with full or limited access)
function addWhoView() {
  const opts = [['kid', 'baby', tl('Kind'), tl('Nur ein Eintrag, kein Zugang')], ['family', 'user', tl('Erwachsene:r'), tl('Einladen mit vollem Zugang zur Familie')],
    ['helper', 'heart', tl('Helfer:in'), tl('Einladen mit begrenztem Zugang, z. B. Großeltern oder Babysitter')]].filter(([g]) => isAdmin() || g === 'kid');
  return `${head(tl('Person hinzufügen'))}<h2 class="big">${tl('Wen möchtest du hinzufügen?')}</h2>
    <div class="radiocards">${opts.map(([g, ic, t, sub]) => `<button type="button" class="radiocard" data-addwho="${g}"><span class="navic">${svg(ic)}</span><span class="navtx"><b>${t}</b><small>${sub}</small></span>${svg('next')}</button>`).join('')}</div>`;
}
function addPersonView() {
  const A = W.add;
  // the family group adds children and dogs; inviting people is the admin's
  if (signedIn() && !isAdmin() && !['kid', 'dog'].includes(A.grp)) A.grp = 'kid';
  if (!A.id) A.id = pbId(); // the photo of a new child or dog belongs to this id
  // photo and colour of children and dogs: admins (as on the person pages)
  const looks = kind => isAdmin() ? `<div class="looktop"><span class="photobox">${kind === 'dog' ? dogAv({ ...A, color: A.color || '#FFD166' }, 'xl') : avatarHtml({ name: A.name || '?', color: A.color || freeColor(), photo: A.photo }, 'xl')}<button type="button" class="cambtn" data-lookphoto="new|" aria-label="${tl('Foto hinzufügen')}">${svg('camera')}</button></span>
      <button type="button" class="linkbtn strong" data-lookphoto="new|">${A.photo ? tl('Foto ändern') : tl('Foto hinzufügen')} · ${tl('freiwillig')}</button></div>
    <div class="field"><label>${tl('Farbe')}${kind === 'dog' ? '' : ` <small class="muted">${tl('Gilt für Listen, Filter und Kalender')}</small>`}</label>${colorPicker('new', A.color || (kind === 'dog' ? '#FFD166' : freeColor()))}</div>` : '';
  if (A.grp === 'dog') {
    return `${head(tl('Hund hinzufügen'))}<p class="muted text">${tl('Mit einem Hund im Wir zeigt Djuu bei Orten und Terminen, ob Hunde erlaubt sind.')}</p>
      <div class="field"><label for="addName">${tl('Name')} <small class="muted">${tl('freiwillig')}</small></label><input id="addName" maxlength="30" value="${esc(A.name)}"></div>
      ${isAdmin() ? `<details class="fold" id="addMore"${A.more ? ' open' : ''}><summary>${tl('Mehr Angaben')}</summary>${looks('dog')}
        <p class="note">${tl('Das Foto sehen nur Mitglieder der Familie.')}</p></details>` : ''}
      <div class="stick"><button type="button" class="btn big primary" data-addsave="dog">${tl('Speichern')}</button></div>`;
  }
  if (A.grp === 'kid') {
    return `${head(tl('Kind hinzufügen'))}<p class="muted text">${tl('Nur ein Eintrag für passende Vorschläge. Kinder haben keinen Zugang.')}</p>
      <div class="field"><label for="addName">${tl('Vorname oder Spitzname')}</label><input id="addName" maxlength="20" value="${esc(A.name)}"></div>
      ${birthHtml('new', A)}
      <details class="fold" id="addMore"${A.more ? ' open' : ''}><summary>${tl('Mehr Angaben')}</summary>
        ${looks('kid')}
        <div class="kidline"><div class="field"><label for="addSize">${tl('Kleidergröße')}</label><input id="addSize" maxlength="20" placeholder="104" value="${esc(A.size || '')}"></div>
          <div class="field"><label for="addShoe">${tl('Schuhgröße')}</label><input id="addShoe" maxlength="20" placeholder="28" value="${esc(A.shoe || '')}"></div></div>
        <div class="field"><label for="addSchool">${tl('Kita oder Schule')}</label><input id="addSchool" maxlength="60" placeholder="${tl('Kita oder Schule, Klasse')}" value="${esc(A.school || '')}"></div>
        <p class="note">${tl('Vorsorge, Notfall-Infos und Kita-Schließtage trägst du danach auf der Seite des Kindes ein.')}</p></details>
      <div class="stick"><button type="button" class="btn big primary" data-addsave="kid">${tl('Speichern')}</button></div>`;
  }
  const helper = A.grp === 'helper', perms = A.perms || (A.perms = { ...DEFAULT_PERMS[A.grp] });
  const canInvite = signedIn() && isAdmin();
  return `${head(canInvite ? (helper ? tl('Helfer:in einladen') : tl('Erwachsene:n einladen')) : tl('Person hinzufügen'))}
    <p class="muted text">${helper ? tl('Mit eingeschränktem Zugang, den du bestimmst.') : tl('Mit eigenem Zugang. Bearbeitet Einkauf, Besorgungen und Kalender mit.')}</p>
    <div class="field"><label>${tl('Wer ist das?')} <small class="muted">${tl('Freiwillig')}</small></label>${roleSelect(helper ? ROLES_HELPER : ROLES_FAMILY, A.role, 'data-addrole', tl('Wer ist das?'))}</div>
    ${canInvite ? `<div class="field"><label for="addName">${tl('Name')} <small class="muted">${tl('freiwillig')}</small></label><input id="addName" maxlength="30" value="${esc(A.name)}">
      <p class="note">${tl('Nur damit du die Einladung unter Personen wiederfindest. Beim Beitreten gibt die Person ihren Namen selbst an.')}</p></div>`
      : `<div class="field"><label for="addName">${tl('Name')}</label><input id="addName" maxlength="30" value="${esc(A.name)}"></div>`}
    ${A.admin && !helper ? '' : `<div class="field"><label>${tl('Was darf er oder sie sehen?')}</label>
      <div class="card perms">${AREAS.map(([k, l]) => `<div class="permrow"><span>${l}</span>${levelSelect('new', k, perms[k])}</div>`).join('')}</div></div>`}
    ${helper ? toggleRow('data-adduntil="1"', !!A.until, tl('Zugang befristet'), A.until ? `${tl('Endet am')} ${fmtUntil(A.until)}` : tl('Endet automatisch an einem Tag deiner Wahl')) +
      (A.until ? `<div class="field"><input id="addUntil" type="date" value="${esc(A.until)}" min="${ymd(today0())}" aria-label="${tl('Endet am')}"></div>` : '') : ''}
    ${!helper && canInvite ? toggleRow('data-addadmin="1"', !!A.admin, tl('Auch Admin'), tl('Gleiche Rechte wie du: Personen einladen und den Zugang ändern')) + (A.admin ? `<p class="note">${tl('Ein Admin sieht und bearbeitet alles. Admins sind gleichberechtigt: Niemand kann einem Admin die Rechte nehmen.')}</p>` : '') : ''}
    <p class="note center">${helper ? tl('Von den Kindern sieht er oder sie nur Name und Alter, Notfall-Infos nur mit Freigabe. Meine Orte bleiben privat. Jederzeit änderbar.') : tl('Meine Orte bleiben privat, bis man sie teilt. Jederzeit änderbar.')}</p>
    ${canInvite ? '' : hint(tl('Einladen geht mit einem Konto (Wir › Konto). Bis dahin trägst du die Person hier nur ein.'))}
    <div class="stick"><button type="button" class="btn big primary" data-addsave="${canInvite ? 'invite' : 'local'}"${W.busy ? ' disabled' : ''}>${canInvite ? svg('link') + tl('Einladung senden') : tl('Hinzufügen')}</button></div>`;
}

function personView(id) {
  const kid = kidById(id);
  if (kid) return kidView(kid);
  const a = adultById(id);
  if (!a) return `${head(tl('Person'))}<div class="empty"><b>${tl('Diese Person gibt es nicht mehr.')}</b></div>`;
  const m = members().find(x => x.id === id), i = store.profile.adults.indexOf(a), self = id === meId();
  // admins are equal: another admin's entry is changed by nobody, only by that admin
  const admin = isAdmin(), canEditAccess = admin && !a.admin, canEditName = self || (admin && !a.admin);
  const otherAdmins = store.profile.adults.filter(x => x.admin && x.account && x.id !== id).length;
  const invited = a.at ? new Date(a.at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) : '';
  const access = a.account ? tl('eigener Zugang') : tl('ohne eigenen Zugang');
  const sum = a.admin ? tl('Admin, sieht und bearbeitet alles') : badgeOf(a)?.[0] || tl('Überall sehen und ändern');
  const permsHtml = `<div class="card perms">${AREAS.map(([k, l]) => `<div class="permrow"><span>${l}</span>${levelSelect(id, k, a.admin ? 'edit' : a.perms?.[k] || 'edit', !canEditAccess)}</div>`).join('')}</div>
      <p class="note"><b>${tl('Sehen')}</b>: ${tl('nur lesen')} · <b>${tl('Sehen und ändern')}</b>: ${tl('hinzufügen, abhaken, ändern.')} ${a.grp === 'helper' ? tl('Von den Kindern sehen Helfer:innen nur Name und Alter.') : ''} ${tl('Meine Orte bleiben privat, bis man sie teilt.')}</p>`;
  return `${head(canEditName ? tl('{name} bearbeiten', { name: esc(a.name || tl('Person')) }) : esc(a.name || tl('Person')), `${esc(a.grp === 'helper' ? tl('Helfer:in') : tl('Erwachsene:r'))} · ${access}`)}
    ${looksTop(a, 'adult', canEditName ? `<div class="field"><label for="pName">${tl('Vorname oder Spitzname')}</label><input id="pName" data-adult="${i}" data-k="name" maxlength="30" value="${esc(a.name || '')}"></div>` : '')}
    <p class="note">${[invited && `${a.account ? tl('Eingeladen am') : tl('Eingetragen am')} ${invited}`, (admin || self) && emailOf(a.id), isFounder(a) && tl('Hat das Wir angelegt')].filter(Boolean).map(esc).join(' · ') || (a.admin ? tl('Admin dieses Wir') : '')}${self && a.account ? ` <button type="button" class="linkbtn" data-wir="emailchange">${tl('E-Mail ändern')}</button>` : ''}</p>
    ${!canEditName && a.phone ? `<p class="ptel"><a class="tel" href="tel:${esc(telOf(a.phone))}">${svg('phone')}${esc(a.phone)}</a></p>` : ''}
    ${canEditName ? `
      <div class="field"><label for="pPhone">${tl('Telefon')} <small class="muted">${tl('Freiwillig')}</small></label><input id="pPhone" data-adult="${i}" data-k="phone" type="tel" inputmode="tel" autocomplete="${self ? 'tel' : 'off'}" maxlength="40" value="${esc(a.phone || '')}">
        <p class="note">${tl('Alle im Wir sehen die Nummer, auch Helfer:innen.')}</p></div>
      <div class="field"><label>${tl('Rolle')} <small class="muted">${tl('Freiwillig')}</small></label>${roleSelect(a.grp === 'helper' ? ROLES_HELPER : self ? ROLES_ME : ROLES_FAMILY, a.role, 'data-prole', tl('Rolle'))}</div>
      <div class="field"><label for="pWork">${tl('Arbeitszeiten')} <small class="muted">${tl('Freiwillig')}</small></label><input id="pWork" data-adult="${i}" data-k="work" maxlength="60" placeholder="${tl('z. B. Mo–Fr 8–16')}" value="${esc(a.work || '')}"></div>` : ''}
    ${canEditAccess ? `<div class="sec"><h4>${tl('Zugang')}<small>${tl('Du bestimmst als Admin, was')} ${esc(a.name || tl('diese Person'))} ${tl('sieht')}</small></h4>${permsHtml}</div>`
      : `<details class="fold"><summary>${tl('Zugang')} <small class="muted">${esc(sum)}</small></summary>
        <p class="note">${a.admin ? tl('Admins sehen und bearbeiten alles.') : store.profile.adults.filter(x => x.admin).length > 1 ? tl('Nur die Admins können das ändern.') : tl('Nur der Admin kann das ändern.')}</p>${permsHtml}</details>`}
    ${canEditAccess ? toggleRow(`data-puntil="${id}"`, !!a.until, tl('Zugang befristet'), a.until ? `${tl('Endet am')} ${fmtUntil(a.until)}${expired(a) ? ` · ${tl('abgelaufen')}` : ''}` : tl('Endet automatisch an einem Tag deiner Wahl')) +
      (a.until ? `<div class="field"><input id="pUntil" data-puntildate="${id}" type="date" value="${esc(a.until)}" aria-label="${tl('Endet am')}"></div>` : '') : ''}
    ${admin && signedIn() && a.account && a.grp !== 'helper' && !self && !a.admin ? toggleRow(`data-padmin="${id}"`, false, tl('Admin'), tl('Gleiche Rechte wie du: Personen einladen und den Zugang ändern')) : ''}
    ${admin && a.admin && !self ? `<p class="note">${tl('Admins sind gleichberechtigt. Niemand kann {name} entfernen oder die Admin-Rechte nehmen, nur {name} selbst kann sie abgeben.', { name: esc(a.name || tl('diese Person')) })}</p>` : ''}
    ${self && a.admin && signedIn() ? (otherAdmins ? toggleRow(`data-padmin="${id}"`, true, tl('Admin'), tl('Ausschalten gibt deine Admin-Rechte ab')) : '') + `<p class="note">${tl('Als Admin kann dich niemand entfernen oder dir die Admin-Rechte nehmen.')}${otherAdmins ? '' : ` ${tl('Abgeben geht, sobald es einen zweiten Admin gibt.')}`}</p>` : ''}
    ${signedIn() && a.account && !self && meAdult()?.grp === 'family' && !expired(meAdult()) ? `<button type="button" class="btn wide" data-syask="${id}">${svg('pin')}${tl('Wo bist du?')}</button><p class="note">${tl('{name} bekommt die Frage und entscheidet selbst, ob der Standort einmal geschickt wird. Er wird nach 24 Stunden gelöscht.', { name: esc(a.name || tl('Die Person')) })}</p>` : ''}
    ${admin && !self && !a.admin ? `<button type="button" class="btn wide danger" data-premove="${id}">${tl('Person entfernen')}</button>` : ''}
    ${canEditName ? `<div class="stick"><button type="button" class="btn big primary" data-looksave="1">${tl('Speichern')}</button></div>` : ''}`;
}
function kidView(k) {
  const i = store.profile.kids.indexOf(k), m = members().find(x => x.id === k.id);
  if (k.remote) return `${head(esc(k.name || tl('Kind')), esc(kidAgeText(k)))}<div class="card who">${avatarHtml(m, 'lg')}<span class="navtx"><b>${tl('Kind')} · ${esc(kidAgeText(k))}</b><small>${tl('Kinderdaten bleiben in der Familie. Du siehst nur Name und Alter.')}</small></span></div>
    ${typeof sizesText === 'function' && sizesText(k) ? `<p class="text">${esc(sizesText(k))}</p>` : ''}${careKidHtml(k)}${kidContactsHtml(k)}${kidWishHtml(k)}`;
  return `${head(tl('{name} bearbeiten', { name: esc(k.name || tl('Kind')) }), `${tl('Kind')} · ${tl('nur ein Eintrag, kein Zugang')} · ${esc(kidAgeText(k))}`)}
    ${looksTop(k, 'kid', `<div class="field"><label for="kName">${tl('Vorname oder Spitzname')}</label><input id="kName" data-kid="${i}" data-k="name" maxlength="20" value="${esc(k.name || '')}"></div>`)}
    ${k.approx ? hint(tl('Das Alter ist ungefähr. Mit dem Geburtsdatum passen die Vorschläge genauer.')) : ''}
    ${birthHtml(i, k)}
    <div class="kidline"><div class="field"><label for="kSize">${tl('Kleidergröße')}</label><input id="kSize" data-kid="${i}" data-k="size" maxlength="20" placeholder="104" value="${esc(k.size || '')}"></div>
      <div class="field"><label for="kShoe">${tl('Schuhgröße')}</label><input id="kShoe" data-kid="${i}" data-k="shoe" maxlength="20" placeholder="28" value="${esc(k.shoe || '')}"></div></div>
    <p class="note">${tl('Die Größen stehen bei Besorgungen und Wunschlisten für dieses Kind.')}</p>
    <div class="field"><label for="kSchool">${tl('Kita oder Schule')}</label><input id="kSchool" data-kid="${i}" data-k="school" maxlength="60" placeholder="${tl('Kita oder Schule, Klasse')}" value="${esc(k.school || '')}"></div>
    ${typeof calKidHtml === 'function' ? calKidHtml(k) : ''}
    ${uVisitsHtml(k)}
    ${careKidHtml(k)}
    ${kidContactsHtml(k)}
    ${kidWishHtml(k)}
    ${isAdmin() || meAdult()?.grp === 'family' ? `<button type="button" class="btn wide danger" data-kidremove="${k.id}">${tl('Eintrag entfernen')}</button>` : ''}
    <div class="stick"><button type="button" class="btn big primary" data-looksave="1">${tl('Speichern')}</button></div>`;
}

function dogView() {
  const d = dogs().find(x => x.id === view().id);
  if (!d) return `${head(tl('Hund'))}<div class="empty"><b>${tl('Diesen Eintrag gibt es nicht mehr.')}</b></div>`;
  const i = dogs().indexOf(d), edit = canEditFamily();
  return `${head(tl('{name} bearbeiten', { name: esc(dogName(d)) }), `${tl('Hund')} · ${tl('nur ein Eintrag, kein Zugang')}`)}
    ${looksTop(d, 'dog', edit ? `<div class="field"><label for="dName">${tl('Name')} <small class="muted">${tl('freiwillig')}</small></label><input id="dName" data-dogname="${i}" maxlength="30" value="${esc(d.name)}"></div>` : '')}
    <p class="note">${tl('Mit einem Hund im Wir zeigt Djuu bei Orten und Terminen, ob Hunde erlaubt sind, und im Filter „Mit Hund“.')}</p>
    ${edit ? `<button type="button" class="btn wide danger" data-dogdel="${d.id}">${tl('Eintrag entfernen')}</button>
      <div class="stick"><button type="button" class="btn big primary" data-looksave="1">${tl('Speichern')}</button></div>` : ''}`;
}

// ---------- Meine Orte ----------
// the symbols a place in Meine Orte can have (v1.00, places.icon); without a choice the name decides (placeIcon).
// No heart and no star: on the map they mean "saved" and "Djuu-Tipp".
const PLACE_SYMS = [['house', tl('Zuhause')], ['blocks', tl('Kita')], ['book', tl('Schule')], ['bag', tl('Arbeit')], ['people', tl('Familie & Freunde')], ['baby', tl('Baby')], ['tree', tl('Park')],
  ['playground', tl('Spielplatz')], ['paw', tl('Hund')], ['cross', tl('Arzt')], ['tooth', tl('Zahnarzt')], ['cart', tl('Einkaufen')], ['cup', tl('Café')], ['pin', tl('Ort')]];
const placeSym = p => PLACE_SYMS.some(([k]) => k === p.icon) ? p.icon : placeIcon(p.name || '');
const placeIcon = n => /zuhause|home/i.test(n) ? 'house' : /arbeit|work|büro/i.test(n) ? 'bag' : /kita|krippe|schule|hort|daycare|school/i.test(n) ? 'blocks' : /oma|opa|tante|onkel|grandma|grandpa/i.test(n) ? 'people' : 'pin';
const plzName = plz => (GEO.plz.find(x => x[0] === plz) || [])[3] || '';
function placesView() {
  const mine = store.places.filter(p => p.mine !== false), others = store.places.filter(p => p.mine === false);
  const card = p => `<li class="placerow"><span class="navic">${svg(placeSym(p))}</span><span class="navtx"><b>${esc(tl(p.name))}</b>
      <small>${tl('PLZ')} ${esc(p.plz || '–')}${plzName(p.plz) ? ' · ' + esc(plzName(p.plz)) : ''}${p.mine === false && p.byName ? ` · ${tl('von')} ${esc(p.byName)}` : ''}</small>
      <span class="pills">${p.def ? `<span class="pill">${tl('Standard für Suchen')}</span>` : ''}${p.mine === false ? '' : p.shared ? `<span class="pill green">${p.helpers ? tl('Alle im Wir sehen ihn') : tl('Mit Familie geteilt')}</span>` : `<span class="pill grey">${tl('Nur du')}</span>`}</span></span>
      ${p.mine === false ? '' : `<button type="button" class="round sm" data-placeedit="${p.id}" aria-label="${tl('Bearbeiten')}">${svg('edit')}</button>`}</li>`;
  return `${head(tl('Meine Orte'), tl('Damit findest du Termine und Kurse in der Nähe'))}
    ${mine.length ? `<ol class="card plist">${mine.map(card).join('')}</ol>` : ''}
    ${mine.length < 10 ? `<button type="button" class="linkbtn plus" data-placeedit="new">${svg('plus')}${tl('Ort hinzufügen')}</button>` : `<p class="note">${tl('Mehr als 10 Orte werden schnell unübersichtlich.')}</p>`}
    ${others.length ? `<div class="sec"><h4>${tl('Von der Familie geteilt')}</h4><ol class="card plist">${others.map(card).join('')}</ol></div>` : ''}
    <p class="note">${tl('Wir speichern nur die Postleitzahl. Eine genaue Adresse und ein Punkt auf der Karte sind freiwillig. Orte sind privat, bis du sie teilst.')}</p>`;
}
function placeEditView() {
  const P = W.place;
  if (!P) return placesView();
  const others = store.profile.adults.filter(a => a.account && a.id !== meId() && a.grp !== 'helper').map(a => a.name);
  return `${head(P.id ? tl('Ort bearbeiten') : tl('Ort hinzufügen'))}
    <div class="field"><label>${tl('Wie heißt der Ort?')}</label>${chipRow(PLACE_NAMES, PLACE_NAMES.find(n => n === P.name) || '', 'data-pname')}
      <input id="plName" maxlength="40" value="${esc(P.name)}" aria-label="${tl('Name des Orts')}" placeholder="${tl('z. B. Kita Mia')}"></div>
    <div class="field"><label>${tl('Symbol')} <small class="muted">${tl('So siehst du den Ort auf der Karte')}</small></label><div class="colors" role="radiogroup">${PLACE_SYMS.map(([k, l]) => `<button type="button" role="radio" aria-checked="${placeSym(P) === k}" class="symbtn${placeSym(P) === k ? ' on' : ''}" data-plsym="${k}" aria-label="${esc(l)}" title="${esc(l)}">${svg(k)}</button>`).join('')}</div></div>
    <div class="field"><label for="plPlz">${tl('Postleitzahl')}</label><input id="plPlz" inputmode="numeric" maxlength="5" value="${esc(P.plz)}" placeholder="20253">
      <p class="note">${tl('Nur die Postleitzahl ist nötig.')}${P.plz && plzName(P.plz) ? ` ${esc(plzName(P.plz))}.` : ''}</p></div>
    ${P.showAddr || P.address ? `<div class="field"><label for="plAddr">${tl('Genaue Adresse (freiwillig)')}</label><input id="plAddr" maxlength="120" value="${esc(P.address)}" autocomplete="street-address"></div>`
      : `<button type="button" class="linkbtn" data-plshowaddr="1">${tl('Genaue Adresse (freiwillig)')}</button>`}
    <button type="button" class="linkbtn plus" data-plgps="1">${svg('locate')}${tl('Aktuellen Standort verwenden')}</button>
    ${P.point ? `<div class="field"><label>${tl('Punkt auf der Karte')}</label><div class="minimap" id="plMap" aria-label="${tl('Punkt auf der Karte')}"></div>
      <p class="note">${tl('Tippe auf die Karte oder schiebe den Punkt an die richtige Stelle. So siehst du den Ort genau auf der Karte.')}</p>
      <button type="button" class="linkbtn" data-plpointx="1">${tl('Punkt entfernen')}</button></div>`
      : `<button type="button" class="linkbtn" data-plpoint="1">${tl('Punkt auf der Karte setzen (freiwillig)')}</button>`}
    <div class="field"><label for="plShare">${tl('Wer sieht diesen Ort?')}</label><select id="plShare" data-plshare="1">${[['me', tl('Nur ich')], ['family', tl('Die Familie')], ['all', tl('Alle im Wir, auch Helfer:innen')]].map(([v, l]) => `<option value="${v}"${(P.shared ? (P.helpers ? 'all' : 'family') : 'me') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <p class="note">${!signedIn() ? tl('Wirkt, sobald ihr ein gemeinsames Konto habt') : P.shared && P.helpers ? tl('Gut für Kita oder Zuhause, z. B. für Babysitter:in oder Großeltern.') : P.shared ? (others.length ? `${others.map(esc).join(tl(' und '))} ${tl('sehen diesen Ort')}` : tl('Alle aus der Familie sehen diesen Ort')) : tl('Nur du siehst diesen Ort.')}</p></div>
    ${toggleRow('data-pldef="1"', P.def, tl('Standard für Suchen'), tl('Für „Umkreis“ bei den Terminen'))}
    <div class="stick"><button type="button" class="btn big primary" data-plsave="1">${tl('Speichern')}</button>${P.id ? `<button type="button" class="btn ghost" data-pldel="1">${tl('Löschen')}</button>` : ''}</div>${(setTimeout(mountPlaceMap), '')}`;
}
// the small map in the place form: tap or drag the point (no address lookup, nothing leaves the phone until saved)
let plMap = null;
function mountPlaceMap() {
  const el = $('#plMap'), P = W.place;
  if (plMap && plMap.getContainer() !== el) { plMap.remove(); plMap = null; }
  if (!el || !P?.point || plMap) return;
  plMap = L.map(el, { zoomControl: false, attributionControl: false, maxZoom: 19 }).setView([P.point.lat, P.point.lon], 16);
  tintMap(L.maplibreGL({ style: styleUrl(), attribution: '' }).addTo(plMap).getMaplibreMap());
  const pin = L.marker([P.point.lat, P.point.lon], { draggable: true, icon: L.divIcon({ className: '', iconSize: [36, 36], iconAnchor: [18, 42], html: `<div class="myplace"><span>${svg(placeSym(P), '')}</span></div>` }) }).addTo(plMap);
  const set = ll => { if (!NEAR_HH.contains(ll)) return toast(tl('Bitte einen Punkt in Hamburg wählen.')); pin.setLatLng(ll); P.point = { lat: ll.lat, lon: ll.lng }; };
  pin.on('dragend', () => set(pin.getLatLng()));
  plMap.on('click', e => set(e.latlng));
  setTimeout(() => plMap && plMap.invalidateSize(), 300);
}
// the place form: what was typed so far, kept when the page is drawn again
function keepPlace() {
  const P = W.place; if (!P) return;
  if ($('#plName')) P.name = $('#plName').value.trim();
  if ($('#plPlz')) P.plz = $('#plPlz').value.trim();
  if ($('#plAddr')) P.address = $('#plAddr').value.trim();
}
function savePlace() {
  const P = W.place, name = $('#plName').value.trim(), plz = $('#plPlz').value.trim(), addr = $('#plAddr')?.value.trim() ?? P.address;
  if (!name) return toast(tl('Bitte gib dem Ort einen Namen.'));
  const g = GEO.plz.find(x => x[0] === plz);
  if (!g) return toast(tl('Bitte eine Hamburger Postleitzahl eingeben.'));
  if (P.def) for (const p of store.places) p.def = false;
  const at = P.point && NEAR_HH.contains([P.point.lat, P.point.lon]) ? [P.point.lat, P.point.lon] : [g[1], g[2]];
  const rec = { id: P.id || pbId(), name, plz, address: addr, icon: P.icon || '', lat: at[0], lon: at[1], shared: P.shared, helpers: !!P.shared && !!P.helpers, def: P.def || !store.places.some(p => p.def && p.id !== P.id), mine: true };
  const i = store.places.findIndex(p => p.id === rec.id);
  if (i >= 0) store.places[i] = { ...store.places[i], ...rec }; else store.places.push(rec);
  save(); W.place = null; toast(`${tl('Gespeichert:')} ${name}`); back(); refresh(); // the pin on the map
}

// ---------- Was passt zu euch? (sensitive: only with consent, only on this device, never shown to others) ----------
function fitView() {
  const D = W.fitDraft || (W.fitDraft = { tags: new Set(store.fit?.tags || []), ok: !!store.fit?.at });
  return `${head(tl('Was passt zu euch?'), tl('Freiwillig'))}
    <p class="text">${tl('Wähle, was auf euch zutrifft, dann zeigen wir passende Termine und Gruppen. Das sieht niemand sonst und ist nie Pflicht.')}</p>
    <div class="fgrid">${FIT_TAGS.map(t => `<button type="button" class="chip${D.tags.has(t) ? ' on' : ''}" data-fit="${esc(t)}" aria-pressed="${D.tags.has(t)}">${D.tags.has(t) ? svg('check') : ''}${esc(t)}</button>`).join('')}</div>
    ${hint(`${svg('lock')} ${tl('Du kannst das jederzeit ändern oder ganz leer lassen. Wir nutzen es nur für Vorschläge.')}`)}
    ${D.tags.size ? `<label class="consent"><input type="checkbox" id="fitOk"${D.ok ? ' checked' : ''}> <span>${tl('Ich bin einverstanden, dass Djuu diese Angaben auf diesem Gerät speichert, um passende Vorschläge zu zeigen. Sie werden nicht mit der Familie oder dem Server geteilt.')} <a href="legal.html#datenschutz" target="_blank" rel="noopener">${tl('Datenschutz')}</a></span></label>` : ''}
    <div class="stick"><button type="button" class="btn big primary" data-fitsave="1">${tl('Speichern')}</button>${store.fit?.tags?.length ? `<button type="button" class="btn ghost" data-fitclear="1">${tl('Alles löschen')}</button>` : ''}</div>`;
}

// ---------- Gemerkt: places and events of the Wir, with who saved them ----------
// v1.12: sorted by choice (kept on this device): places newest first, by category or by distance; events by date or topic
const SAVED_SORTS = { orte: [['neu', tl('Neueste')], ['art', tl('Kategorie')], ['nah', tl('Entfernung')]], termine: [['datum', tl('Datum')], ['art', tl('Thema')]] };
// distances count from my position when I am in or around Hamburg, else from the standard Meine Ort; without both there are none
function savedFrom() {
  if (state.me && NEAR_HH.contains(state.me)) return { pt: state.me, name: '' };
  const h = homeOf(); return h ? { pt: [h.lat, h.lon], name: h.name } : null;
}
function gemerktView() {
  if (!auth?.family && hasToken()) return `${head(tl('Gemerkt'), '', false)}<div class="locked"><span class="bigic">${svg('heart')}</span><h3>${tl('Zum Merken braucht ihr ein Wir')}</h3>
    <p class="muted">${tl('Leg euer Wir an, dann merkt ihr Orte und Termine gemeinsam und findet sie auf jedem Gerät wieder.')}</p>
    <button type="button" class="btn big primary wide" data-lockgo="wir">${tl('Wir anlegen')}</button></div>`;
  if (!auth?.family) return `${head(tl('Gemerkt'), '', false)}<div class="locked"><span class="bigic">${svg('heart')}</span><h3>${tl('Zum Merken brauchst du ein Konto')}</h3>
    <p class="muted">${tl('Dann findest du deine Lieblingsorte und Termine auf jedem Gerät wieder.')}</p>
    <button type="button" class="btn big primary wide" data-wir="register">${tl('Konto erstellen')}</button><button type="button" class="btn big wide" data-wir="login">${tl('Anmelden')}</button></div>`;
  if (perm('saved') === 'none') return `${head(tl('Gemerkt'), '', false)}<div class="empty"><b>${tl('Gemerkt teilt die Familie hier.')}</b>${meAdult()?.grp === 'helper' ? tl('Hier sammelt die Familie Orte und Termine. Wenn der Admin es für dich freigibt, siehst du sie auch.') : tl('Der Admin eures Wir kann es für dich freigeben.')}</div>`;
  const ms = members(), who = W.savedWho, by = id => ms.find(m => m.id === id);
  const from = savedFrom(), sorts = SAVED_SORTS[W.savedTab].filter(([k]) => k !== 'nah' || from);
  const sort = (sorts.find(([k]) => k === store.savedSort?.[W.savedTab]) || sorts[0])[0];
  const placesL = store.favorites.map(id => [byId.get(id), store.favBy[id]]).filter(([p, b]) => p && (!who || b === who)).reverse();
  const far = p => dist(from.pt, [p.lat, p.lon]);
  if (W.savedTab === 'orte' && sort === 'nah') placesL.sort((a, b) => far(a[0]) - far(b[0]));
  const nextOf = o => (typeof nextAfterNow === 'function' ? nextAfterNow(o) : nextDate(o)); // a session that is over today moves on
  const noDate = o => (typeof undated === 'function' && undated(o) ? 1 : 0); // only the provider's schedule text, no computed date
  const offers = store.savedOffers.filter(s => !who || s.by === who).map(s => [OFFER_BY_ID.get(s.id), s]).map(([o, s]) => [o && nextOf(o), o, s]).filter(([d]) => d)
    .sort((a, b) => noDate(a[1]) - noDate(b[1]) || a[0] - b[0] || timeKey(a[1]) - timeKey(b[1])); // offers without known dates come last
  const savers = [...new Set(store.savedOffers.map(s => s.by).concat(Object.values(store.favBy)))].map(by).filter(Boolean);
  const tabs = `<div class="segs" role="tablist">${[['orte', tl('Orte')], ['termine', tl('Termine')]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${W.savedTab === k}" class="${W.savedTab === k ? 'on' : ''}" data-savedtab="${k}">${l}</button>`).join('')}</div>`;
  const total = W.savedTab === 'orte' ? store.favorites.filter(id => byId.has(id)).length : store.savedOffers.filter(s => { const o = OFFER_BY_ID.get(s.id); return o && nextOf(o); }).length;
  const sortSel = total > 1 ? `<span class="sortsel">${svg('sort')}<select data-savedsort="${W.savedTab}" aria-label="${tl('Sortieren')}">${sorts.map(([k, l]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${l}</option>`).join('')}</select></span>` : '';
  const whoChips = savers.length > 1 ? `<div class="fgrid">${[['', tl('Alle')]].concat(savers.map(m => [m.id, m.name])).map(([id, l]) => `<button type="button" class="chip${who === id ? ' on' : ''}" data-savedwho="${id}">${who === id ? svg('check') : ''}${esc(l)}</button>`).join('')}</div>` : '';
  const whoRow = whoChips || sortSel ? `<div class="savedtools">${whoChips}${sortSel}</div>` : '';
  const mark = id => { const m = by(id); return m ? avatarHtml(m, 'xs') : ''; };
  const ro = perm('saved') === 'view';
  // one list, or one per category or topic (in the order given) with its name above
  const lists = (rows, html, of, order) => {
    if (sort !== 'art') return `<ol class="savedlist">${rows.map(html).join('')}</ol>`;
    const groups = new Map();
    for (const r of rows) { const g = of(r); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
    return [...groups].sort((a, b) => (order ? order.indexOf(a[0]) - order.indexOf(b[0]) : 0)).map(([g, rs]) => `<div class="sec savedsec"><h4>${esc(g)}</h4><ol class="savedlist">${rs.map(html).join('')}</ol></div>`).join('');
  };
  const km = p => from && (!from.name || sort === 'nah') ? ' · ' + fmtDist(far(p)).replace(' ', ' ') + (from.name ? ' ' + tl('ab {name}', { name: from.name }) : '') : '';
  let body;
  if (W.savedTab === 'orte') {
    body = placesL.length ? lists(placesL, ([p, b]) => `<li class="savedcard"><button type="button" class="savedmain" data-detail="${p.id}">${markedBadge(p)}<span class="navtx"><b>${esc(p.name)}</b><small>${esc([placeKind(p), p.district].filter(Boolean).join(' · ') + km(p))}</small>${starsRow(p)}</span></button>
        <span class="savedside">${mark(b)}${ro ? svg('heart') : `<button type="button" class="hearton" data-fav="${p.id}" aria-label="${tl('Nicht mehr merken')}">${svg('heart')}</button>`}</span></li>`, ([p]) => groupOf(p).label, GROUPS.map(g => g.label))
      : `<div class="empty"><b>${tl('Noch keine Orte gemerkt.')}</b>${tl('Tippe bei einem Ort auf das Herz. Gemerkte Orte siehst du auch auf der Karte.')}</div>`;
  } else {
    body = offers.length ? lists(offers, ([d, o, s]) => `<li class="savedcard ev" style="--c:${by(s.by)?.color || 'transparent'}"><button type="button" class="savedmain" data-offer="${esc(o.id)}">${noDate(o) ? `<span class="datebox">${svg('repeat')}</span>` : `<span class="datebox"><b>${d.getDate()}</b><small>${esc(d.toLocaleDateString(LOCALE, { month: 'short' }))}</small></span>`}<span class="navtx"><b>${esc(titleOf(o))}</b><small>${esc([noDate(o) ? '' : fmtDay(d), o.time_from && o.time_from + tl(' Uhr'), o.venue].filter(Boolean).join(' · '))}</small></span></button>
        <span class="savedside">${mark(s.by)}${ro ? svg('heart') : `<button type="button" class="hearton" data-saveoffer="${esc(o.id)}" aria-label="${tl('Nicht mehr merken')}">${svg('heart')}</button>`}</span>
        <div class="savedacts"><button type="button" class="chip" data-ics="${esc(o.id)}">${svg('cal')}${tl('Zum Kalender')}</button><button type="button" class="chip${W.remind === o.id ? ' on' : ''}" data-remind="${esc(o.id)}">${svg('bell')}${tl('Erinnerung')}</button></div>
        ${W.remind === o.id ? `<div class="savedacts"><span class="muted">${tl('Erinnern:')}</span><button type="button" class="chip" data-remindat="${esc(o.id)}|P1D">${tl('1 Tag vorher')}</button><button type="button" class="chip" data-remindat="${esc(o.id)}|PT1H">${tl('1 Stunde vorher')}</button></div>` : ''}</li>`, ([, o]) => TOPIC_LABEL[o.topic] || tl('Angebot')) + `
        <p class="note">${tl('„Erinnerung“ trägt den Termin mit Wecker in deinen Handy-Kalender ein. Vergangene Termine verschwinden von selbst.')}</p>`
      : `<div class="empty"><b>${tl('Keine kommenden Termine gemerkt.')}</b>${tl('Tippe bei Terminen auf das Herz, dann sammeln sie sich hier.')}</div>`;
  }
  return `${head(tl('Gemerkt'), signedIn() ? `${tl('Wir')} · ${tl('gemeinsam')}` : tl('Nur auf diesem Gerät gespeichert'), false)}${tabs}${whoRow}${body}`;
}
const placeKind = p => CAT_LABEL[p.cat] || '';

// ---------- Settings, account, about, notifications ----------
// "Ich & Einstellungen" (the gear in the Wir head): what is only mine, apart from the family's page. Guests get it too.
function settingsView() {
  return `${head(tl('Ich & Einstellungen'))}<div class="card navlist">
    ${navRow('account', 'user', tl('Konto'), hasToken() ? tl('E-Mail, Passwort, Abmelden') : tl('Anmelden oder registrieren'))}
    ${signedIn() ? navRow('push', 'phone', tl('Mitteilungen aufs Handy'), tl('Kalender, Abholen, Listen')) : ''}
    ${navRow('bell', 'bell', tl('Neuigkeiten in der App'), tl('Was an der Glocke erscheint'))}</div>
    <div class="card navlist">
    ${navRow('mapset', 'map', tl('Karte'), esc(mapStyle().label))}
    ${navRow('lang', 'globe', tl('Sprache'), esc(LANGS[LANG]))}
    ${signedIn() && perm('cal') !== 'none' ? navRow('calsub', 'cal', tl('Familienkalender abonnieren'), tl('In der Kalender-App deines Handys')) : ''}
    ${hasToken() && typeof WIR_PAGES.mycontrib === 'function' ? navRow('mycontrib', 'edit', tl('Meine Beiträge'), tl('Was du zu Orten geschickt hast')) : ''}
    ${navRow('about', 'info', tl('Über Djuu'), tl('Feedback, Rechtliches, Version'))}</div>`;
}
// Ich & Einstellungen › Neuigkeiten in der App: one switch per topic (only for me, kept in my account), all on or all off
const NEWS_DESC = () => ({ cal: tl('Neue Einträge im Kalender und Geburtstage eine Woche vorher'), shop: tl('Wenn jemand etwas auf die Einkaufsliste setzt'), errands: tl('Wenn jemand eine Besorgung plant'), saved: tl('Wenn jemand einen Termin merkt'), wir: tl('Wenn jemand eurem Wir beitritt'), tipp: tl('Zwei Wochen vor den Schulferien') });
function bellView() {
  const topics = NEWS_TOPICS(), off = store.newsOff || [], allOn = topics.every(k => !off.includes(k)), allOff = topics.every(k => off.includes(k));
  return `${head(tl('Neuigkeiten in der App'))}<p class="text">${tl('Neuigkeiten findest du über die Glocke auf der Karte. Hier wählst du, worüber Djuu dich informiert. Das gilt nur für dich.')}</p>
    <div class="twobtns"><button type="button" class="btn" data-newsall="on"${allOn ? ' disabled' : ''}>${svg('check')}${tl('Alle aktivieren')}</button><button type="button" class="btn" data-newsall="off"${allOff ? ' disabled' : ''}>${svg('close')}${tl('Alle deaktivieren')}</button></div>
    <div class="card navlist">${topics.map(k => { const [l, ic, c] = NEWS_AREAS[k], on = !off.includes(k);
      return `<label class="navrow switchrow"><span class="newsic" style="--c:${c}">${svg(ic)}</span><span class="navtx"><b>${l}</b><small>${NEWS_DESC()[k]}</small></span>
        <span class="tglr"><small class="${on ? '' : 'off'}">${on ? tl('Ein') : tl('Aus')}</small><span class="tglbox"><input type="checkbox" role="switch" data-newstopic="${k}" aria-label="${esc(l)}"${on ? ' checked' : ''}></span></span></label>`; }).join('')}</div>
    <p class="note">${tl('Ausgeschaltete Themen erscheinen weder in der Liste noch als Zahl an der Glocke. Mitteilungen aufs Handy stellst du unter Ich & Einstellungen › Mitteilungen aufs Handy ein.')}</p>`;
}
const mapSetView = () => `${head(tl('Karte'), tl('Standardansicht'))}<div class="stylegrid">${MAP_STYLES.map(m => m.sec ? `<p class="stylesec">${esc(m.sec)}</p>` : `<button type="button" class="stylecard${mapStyle().id === m.id ? ' on' : ''}" data-mapstyle="${m.id}"><img src="icons/maps/${m.id}.jpg" alt="" loading="lazy" width="150" height="100"><span>${esc(m.label)}</span></button>`).join('')}</div>
  <p class="note">${tl('Alle Kartenstile sind kostenlos und brauchen kein Konto.')}</p>`;
const langView = () => `${head(tl('Sprache'), 'Language')}<div class="card navlist">${Object.entries(LANGS).map(([c, n]) => `<button type="button" class="navrow" data-setlang="${c}"><span class="navtx"><b>${esc(n)}</b></span>${c === LANG ? svg('check') : ''}</button>`).join('')}</div>
  <p class="note">${tl('Termine und Orte stehen in der Sprache der Anbieter. Titel von Terminen übersetzt Djuu automatisch.')}</p>`;
const calSubView = () => `${head(tl('Familienkalender'))}${typeof calHtml === 'function' ? calHtml() : ''}`;
const accountView = () => hasToken() ? accountSignedIn() : loginView();
function aboutView() {
  return `${head(tl('Über Djuu'))}<div class="card navlist">
    ${CONTACT.email ? `<a class="navrow" href="mailto:${esc(CONTACT.email)}?subject=${encodeURIComponent('Feedback zu Djuu')}"><span class="navic">${svg('mail')}</span><span class="navtx"><b>${tl('Feedback geben')}</b><small>${esc(CONTACT.email)}</small></span>${svg('next')}</a>` : ''}
    ${[['impressum', tl('Impressum')], ['agb', tl('Nutzungsbedingungen')], ['datenschutz', tl('Datenschutz')], ['daten', tl('Daten und Lizenzen')]].map(([h, l]) => `<a class="navrow" href="legal.html#${h}" target="_blank" rel="noopener"><span class="navic">${svg('info')}</span><span class="navtx"><b>${l}</b></span>${svg('next')}</a>`).join('')}</div>
    <p class="note">${DATA_AT.offers ? `${esc(tl('Termine zuletzt {when} aktualisiert', { when: freshText() }))}. ` : ''}${tl('Version')} ${VERSION}</p>
    <p class="note">${tl('Die Wetteranzeige stammt vom Deutschen Wetterdienst über Bright Sky. Schulferien: Ferienordnung Hamburg, andere Bundesländer über OpenHolidays (ODbL). Die Spracheingabe in der Suche nutzt den Sprachdienst deines Browsers, dabei kann der Ton an dessen Anbieter gehen.')}</p>`;
}

// Einkauf and Besorgungen: the lists themselves are unchanged; "Ansehen" shows them without the controls
function listView_(kind) {
  if (kind === 'shop') SH.list = ''; // the main shopping list (more lists: lists.js)
  const p = perm(kind === 'shop' ? 'shop' : 'errands'), title = kind === 'shop' ? tl('Einkauf') : tl('Besorgungen');
  if (p === 'none') return `${head(title)}<div class="empty"><b>${tl('Diese Liste ist für dich nicht freigegeben.')}</b>${tl('Der Admin eures Wir kann sie für dich freigeben.')}</div>`;
  const wishNote = kind === 'errands' && typeof wishCan === 'function' && wishCan()
    ? `<p class="note">${tl('Geschenkwünsche gehören in eine Wunschliste.')} <button type="button" class="linkbtn strong" data-wishnew="|xmas">${tl('Wunschliste anlegen')}</button></p>` : '';
  return `${head(title)}${typeof typeLine === 'function' ? typeLine(kind) : ''}${p === 'view' ? `<p class="typeline"><b>${tl('Nur ansehen')}</b></p>` : ''}${reloginHint()}<div class="${p === 'view' ? 'readonly' : ''}">${kind === 'shop' ? shopHtml() : errandHtml()}</div>${wishNote}${kind === 'shop' && typeof listFootHtml === 'function' && listsSee() ? listFootHtml('') : ''}`;
}

// ---------- Welcome (first start only) ----------
function showWelcome() {
  if (store.welcomed) return;
  const el = document.createElement('div');
  el.id = 'welcome'; el.className = 'welcome'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', tl('Willkommen'));
  el.innerHTML = `<i class="b1"></i><i class="b2"></i><i class="b3"></i><i class="b4"></i>
    <div class="wmid">${LOGO}<p>${tl('Spielplätze, Termine und Kurse für Familien in Hamburg.')}</p><p class="wsub">${tl('Mit Tipps, Bewertungen und Orten, die Familien selbst eintragen.')}</p></div>
    <div class="wbot"><button type="button" class="btn big" data-welcome="go">${tl('Los geht’s')}</button><button type="button" class="linkbtn" data-welcome="account">${tl('Ich habe schon ein Konto')}</button></div>`;
  document.body.appendChild(el);
}
// v1.02: after "Los geht's" two optional questions (ages, home), so the map and the suggestions fit at once; both stay
// on this phone (a guest has no account), "Überspringen" leaves everything empty
function closeWelcome(next) {
  store.welcomed = true; save();
  if (next === 'go') return welcomeAsk();
  if (next === 'done') return welcomeDone();
  $('#welcome')?.remove();
  if (next === 'account') openWir('login');
}
const WELCOME_AGES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
function welcomeAsk() {
  const el = $('#welcome'); if (!el) return;
  el.classList.add('ask');
  el.innerHTML = `<i class="b1"></i><i class="b3"></i>
    <div class="wmid wq"><h2>${tl('Für wen sucht ihr?')}</h2><p>${tl('Freiwillig. Dann zeigt Djuu gleich, was zu euch passt. Bleibt nur auf diesem Gerät.')}</p>
      <p class="wlabel" id="wAgesL">${tl('Wie alt sind eure Kinder?')}</p>
      <div class="wages" role="group" aria-labelledby="wAgesL">${WELCOME_AGES.map(a => `<button type="button" class="wage" data-wage="${a}" aria-pressed="false">${a === 0 ? tl('unter 1') : a === 10 ? '10+' : a}</button>`).join('')}</div>
      <label class="wlabel" for="wHome">${tl('Wo wohnt ihr?')}</label><input id="wHome" maxlength="40" placeholder="${tl('PLZ oder Stadtteil')}" autocomplete="postal-code"></div>
    <div class="wbot"><button type="button" class="btn big" data-welcome="done">${tl('Fertig')}</button><button type="button" class="linkbtn" data-welcome="skip">${tl('Überspringen')}</button></div>`;
}
async function welcomeDone() {
  const el = $('#welcome'), home = $('#wHome')?.value.trim() || '', y = new Date().getFullYear();
  const ages = [...(el?.querySelectorAll('.wage[aria-pressed="true"]') || [])].map(b => +b.dataset.wage);
  for (const a of ages) store.profile.kids.push({ id: pbId(), name: '', ym: String(y - a) }); // year only: an age range, no birthday
  if (ages.length) save();
  el?.remove();
  if (home) {
    if (!GEO.plz.length) await loadGeo();
    setHome(home, true); // no toast over the first view
    const h = homeOf();
    if (h) map.setView([h.lat, h.lon], 15);
  }
  refresh(); renderPanel();
}

// ---------- The person who created the Wir (families.founder) ----------
// Nobody can remove the founder or take away their admin rights; the founder can hand this role to another admin.
function isFounder(a) { return !!store.wirFounder && !!a && a.id === store.wirFounder; }
function founderView() {
  const me = meAdult(), others = store.profile.adults.filter(a => a.admin && a.account && a.id !== meId());
  if (!isFounder(me)) return `${head(tl('Wir übergeben'))}<div class="empty"><b>${tl('Das kann nur die Person, die das Wir angelegt hat.')}</b></div>`;
  const pick = W.founderPick && others.some(a => a.id === W.founderPick) ? W.founderPick : '';
  return `${head(tl('Wir übergeben'))}
    <p class="text">${tl('Du hast dieses Wir angelegt. Darum kann dich niemand entfernen oder dir die Admin-Rechte nehmen. Diese Rolle kannst du an eine andere Person übergeben, die Admin ist. Du bleibst danach Admin.')}</p>
    ${others.length ? `<div class="radiocards">${others.map(a => `<button type="button" class="radiocard${pick === a.id ? ' on' : ''}" data-founderpick="${esc(a.id)}">${avatarHtml(members().find(m => m.id === a.id) || a)}<span class="navtx"><b>${esc(a.name)}</b><small>${tl('Admin')}</small></span><i class="radio"></i></button>`).join('')}</div>
      <div class="stick"><button type="button" class="btn big primary" data-founderdo="1"${pick && !W.busy ? '' : ' disabled'}>${tl('Übergeben')}</button></div>`
    : `<div class="empty"><b>${tl('Dazu braucht es einen zweiten Admin.')}</b>${tl('Mach unter Personen jemanden aus der Familie mit eigenem Zugang zum Admin. Dann kannst du übergeben.')}</div>`}`;
}
async function handOver(id) {
  const a = adultById(id);
  if (!a || !confirm(tl('Das Wir an {name} übergeben? Danach kann {name} nicht mehr entfernt werden, du schon.', { name: a.name }))) return;
  W.busy = true; renderPanel();
  try { await api('POST', '/api/djuu/founder', { member: id }); store.wirFounder = id; saveLocal(); W.founderPick = ''; toast(tl('Übergeben an {name}.', { name: a.name })); back(); }
  catch (e) { toast(e.status === 404 && !e.code ? tl('Das geht gerade noch nicht.') : accountError(e)); }
  W.busy = false; renderPanel();
}

// ---------- Emergency information per child (kid_care): admins write it with consent, everyone active in the Wir reads it ----------
// The consent texts (Art. 9 (2) a and Art. 7 GDPR): who gives it (a holder of parental responsibility, or with their
// agreement), what is stored, who sees it, and how to take it back.
const CARE_CONSENT = name => tl('Ich bin für {name} sorgeberechtigt oder trage dies mit Zustimmung der Sorgeberechtigten ein. Ich willige ein, dass diese Gesundheitsangaben im Wir verschlüsselt gespeichert und für die Personen sichtbar sind, denen der Admin die Notfall-Infos freigibt (zum Beispiel Babysitter). Widerrufen kann ich jederzeit mit „Löschen“.', { name });
const U_CONSENT = name => tl('Ich bin für {name} sorgeberechtigt oder trage dies mit Zustimmung der Sorgeberechtigten ein. Ich willige ein, dass im Wir verschlüsselt gespeichert wird, welche Vorsorgeuntersuchungen (Kinderarzt und Zahnarzt) erledigt sind und wann. Das sehen nur Erwachsene der Familie, keine Helfer:innen. Widerrufen kann ich jederzeit hier; dann werden diese Angaben gelöscht.', { name });
// who reads and writes it: admins always, everyone else by "Notfall-Infos" in their access (members.perm_care), while it runs
function careSee() {
  const me = meAdult();
  return signedIn() && !(typeof MISSING !== 'undefined' && MISSING.has('kid_care')) && !!me && !expired(me) && (me.admin || perm('care') !== 'none');
}
const careEditOk = () => careSee() && perm('care') === 'edit';
const careOf = kidId => (store.kidCare || []).find(c => c.kid === kidId);
function careKidsText() { return (store.kidCare || []).map(c => kidById(c.kid)?.name).filter(Boolean).join(', '); }
const telOf = p => String(p || '').replace(/[^0-9+]/g, '');
// a phone number inside a text becomes a link (doctor: "Dr. Weiß, 040 123456")
const telLinks = t => esc(t).replace(/(\+?\d[\d ()/-]{4,}\d)/g, m => `<a class="tel" href="tel:${telOf(m)}">${m}</a>`);
function careCard(c, withName) {
  const kid = kidById(c.kid);
  const line = (label, html) => html ? `<div class="careline"><small>${label}</small><span>${html}</span></div>` : '';
  const contacts = (c.contacts || []).map(x => line(esc(x.rel || tl('Notfallkontakt')), `${esc(x.name || '')}${x.phone ? ` <a class="tel" href="tel:${esc(telOf(x.phone))}">${svg('phone')}${esc(x.phone)}</a>` : ''}`)).join('');
  return `<div class="card carecard">${withName ? `<h4 class="cardtitle">${esc(kid?.name || tl('Kind'))}</h4>` : ''}${line(tl('Allergien'), esc(c.allergies))}${line(tl('Medikamente'), esc(c.meds))}${line(tl('Kinderarzt oder Kinderärztin'), telLinks(c.doctor))}${contacts}${line(tl('Hinweise'), esc(c.notes))}</div>`;
}
// on the child's page (also the helper's short child page)
function careKidHtml(k) {
  if (!careSee()) return '';
  const c = careOf(k.id), edit = careEditOk();
  if (!c && !edit) return '';
  return `<div class="sec"><h4>${tl('Für Notfälle')}<small>${tl('Sehen alle im Wir, denen der Admin es freigibt')}</small></h4>
    ${c ? careCard(c, false) : `<p class="muted text">${tl('Noch nichts eingetragen: Allergien, Medikamente, Kinderarzt, Notfallkontakte.')}</p>`}
    ${edit ? `<button type="button" class="linkbtn plus" data-careedit="${esc(k.id)}">${svg(c ? 'edit' : 'plus')}${c ? tl('Notfall-Infos bearbeiten') : tl('Notfall-Infos eintragen')}</button>` : ''}</div>`;
}
// Wir › Notfall-Infos: all children at a glance (for the babysitter)
function careListView() {
  if (!careSee()) return `${head(tl('Notfall-Infos'))}<div class="empty"><b>${tl('Die Notfall-Infos sind für dich nicht freigegeben.')}</b></div>`;
  const list = (store.kidCare || []).filter(c => kidById(c.kid));
  return `${head(tl('Notfall-Infos'), tl('Allergien, Medikamente, Kontakte'))}
    ${list.length ? list.map(c => careCard(c, true) + (careEditOk() ? `<p><button type="button" class="linkbtn" data-careedit="${esc(c.kid)}">${svg('edit')}${tl('Bearbeiten')}</button></p>` : '')).join('') : `<div class="empty"><b>${tl('Noch nichts eingetragen.')}</b></div>`}
    <p class="note">${tl('Im Notfall immer zuerst 112 anrufen.')}</p>`;
}
function careEditView() {
  const k = kidById(view().id);
  if (!k || !careEditOk()) return `${head(tl('Notfall-Infos'))}<div class="empty"><b>${tl('Dazu fehlt dir die Berechtigung.')}</b></div>`;
  const c = careOf(k.id);
  const D = W.care && W.care.kid === k.id ? W.care : (W.care = { kid: k.id, allergies: c?.allergies || '', meds: c?.meds || '', doctor: c?.doctor || '', notes: c?.notes || '', contacts: (c?.contacts || []).map(x => ({ ...x })) });
  if (!D.contacts.length) D.contacts.push({ name: '', phone: '', rel: '' });
  const by = c?.consentBy && adultById(c.consentBy)?.name, at = c?.consentAt ? new Date(String(c.consentAt).replace(' ', 'T')).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const area = (id, label, key, max, ph) => `<div class="field"><label for="${id}">${label} <small class="muted">${tl('freiwillig')}</small></label><textarea id="${id}" data-caref="${key}" maxlength="${max}" rows="2" placeholder="${esc(ph)}">${esc(D[key])}</textarea></div>`;
  return `${head(tl('Notfall-Infos für {name}', { name: esc(k.name || tl('Kind')) }))}
    <p class="text">${tl('Damit Babysitter, Großeltern und andere Helfer:innen im Notfall Bescheid wissen. Wer es sieht, bestimmt der Admin unter Personen bei „Notfall-Infos“, solange der Zugang der Person läuft.')}</p>
    ${area('careAll', tl('Allergien'), 'allergies', 300, tl('z. B. Erdnüsse'))}
    ${area('careMeds', tl('Medikamente'), 'meds', 300, tl('z. B. Notfallspray, im Rucksack'))}
    ${area('careDoc', tl('Kinderarzt oder Kinderärztin'), 'doctor', 200, tl('Name und Telefon'))}
    <div class="field"><label>${tl('Notfallkontakte')} <small class="muted">${tl('bis zu 5')}</small></label>
      ${D.contacts.map((x, i) => `<div class="carecontact"><input data-carec="${i}|name" maxlength="60" value="${esc(x.name)}" placeholder="${tl('Name')}" aria-label="${tl('Name')}">
        <input data-carec="${i}|phone" maxlength="30" inputmode="tel" value="${esc(x.phone)}" placeholder="${tl('Telefon')}" aria-label="${tl('Telefon')}">
        <input data-carec="${i}|rel" maxlength="40" value="${esc(x.rel)}" placeholder="${tl('z. B. Oma')}" aria-label="${tl('Wer ist das?')}">
        ${D.contacts.length > 1 ? `<button type="button" class="round sm" data-carecdel="${i}" aria-label="${tl('Entfernen')}">${svg('close')}</button>` : ''}</div>`).join('')}
      ${D.contacts.length < 5 ? `<button type="button" class="linkbtn plus" data-carecadd="1">${svg('plus')}${tl('Weiterer Kontakt')}</button>` : ''}</div>
    ${area('careNotes', tl('Hinweise'), 'notes', 500, tl('z. B. Mittagsschlaf, Einschlafritual'))}
    <label class="consent"><input type="checkbox" id="careOk"> <span>${esc(CARE_CONSENT(k.name || tl('Kind')))} <a href="legal.html#datenschutz" target="_blank" rel="noopener">${tl('Datenschutz')}</a></span></label>
    ${c ? `<p class="note">${by ? tl('Zuletzt gespeichert am {date} von {name}.', { date: at, name: by }) : tl('Zuletzt gespeichert am {date}.', { date: at })}</p>` : ''}
    <div class="stick"><button type="button" class="btn big primary" data-caresave="1"${W.busy ? ' disabled' : ''}>${tl('Speichern')}</button>${c ? `<button type="button" class="btn ghost" data-caredel="${esc(c.id)}">${tl('Löschen')}</button>` : ''}</div>`;
}
// what is typed stays when a contact row is added or removed
function careRead() {
  const D = W.care; if (!D) return;
  for (const el of document.querySelectorAll('[data-caref]')) D[el.dataset.caref] = el.value;
  for (const el of document.querySelectorAll('[data-carec]')) { const [i, k] = el.dataset.carec.split('|'); if (D.contacts[+i]) D.contacts[+i][k] = el.value; }
}
// saved directly (not through the outbox): the consent belongs to this moment, and the server notes its time
async function saveCare() {
  careRead();
  const D = W.care; if (!D) return;
  if (!$('#careOk')?.checked) return toast(tl('Bitte setz den Haken bei der Einwilligung. Ohne sie speichert Djuu die Angaben nicht.'));
  const t = (v, n) => String(v || '').trim().slice(0, n);
  const body = { allergies: t(D.allergies, 300), meds: t(D.meds, 300), doctor: t(D.doctor, 200), notes: t(D.notes, 500), consent_by: auth.member,
    emergency_contacts: D.contacts.map(x => ({ name: t(x.name, 60), phone: t(x.phone, 30), rel: t(x.rel, 40) })).filter(x => x.name || x.phone).slice(0, 5) };
  const cur = careOf(D.kid);
  W.busy = true; renderPanel();
  try {
    const rec = cur ? await api('PATCH', `/api/collections/kid_care/records/${cur.id}`, body) : await api('POST', '/api/collections/kid_care/records', { ...body, family: auth.family, kid: D.kid });
    if (!RECS.kid_care) RECS.kid_care = [];
    storeRec('kid_care', rec); settle('kid_care'); saveLocal();
    W.care = null; toast(tl('Gespeichert.')); W.busy = false; back(); return;
  } catch (e) { toast(accountError(e)); }
  W.busy = false; renderPanel();
}
async function deleteCare(id) {
  if (!confirm(tl('Die Notfall-Infos für dieses Kind löschen?'))) return;
  try { await api('DELETE', `/api/collections/kid_care/records/${id}`); storeRec('kid_care', { id, _deleted: true }); settle('kid_care'); saveLocal(); W.care = null; toast(tl('Gelöscht.')); back(); }
  catch (e) { toast(accountError(e)); }
}

// the hub row for admins: a child without Notfall-Infos yet; closable for good (store.prompted.careRow[kid])
function careRowHtml() {
  if (!isAdmin() || !careEditOk() || typeof RECS === 'undefined' || !RECS.kid_care) return '';
  const gone = store.prompted?.careRow || {};
  const k = store.profile.kids.find(x => !x.remote && isPbId(x.id) && !careOf(x.id) && !gone[x.id]);
  if (!k) return '';
  return `<div class="navrow closable"><button type="button" class="rowmain" data-careedit="${esc(k.id)}"><span class="navic">${svg('heart')}</span><span class="navtx"><b>${esc(tl('Notfall-Infos für {name} anlegen', { name: k.name || tl('Kind') }))}</b><small>${tl('Allergien, Medikamente, Kinderarzt, Notfallkontakte')}</small></span></button>
    <button type="button" class="round sm" data-carerowx="${esc(k.id)}" aria-label="${tl('Ausblenden')}">${svg('close')}</button></div>`;
}

// ---------- Vorsorge per child: U1–U9 at the paediatrician (G-BA Kinder-Richtlinie § 2) and Z1–Z6 at the dentist (G-BA
// FU-Richtlinie §§ 4 and 9, in force since 1 Jan 2026). Windows from the birth date, "erledigt" in members.checkups ----------
// [key, unit (b birth, d day, w week, m month of life), from, to]
const Z_VISITS = [['Z1', 'm', 6, 9], ['Z2', 'm', 10, 20], ['Z3', 'm', 21, 33], ['Z4', 'm', 34, 48], ['Z5', 'm', 49, 60], ['Z6', 'm', 61, 72]];
// the two groups: which visits, the practice (Wichtige Kontakte, role), how an appointment is called
const V_GROUPS = () => [
  { id: 'u', list: U_VISITS, role: 'arzt', icon: 'cross', title: tl('Kinderarzt (U1–U9, J1)'), doc: tl('Kinderarzt'), add: tl('Kinderarztpraxis eintragen') },
  { id: 'z', list: Z_VISITS, role: 'zahnarzt', icon: 'tooth', title: tl('Zahnarzt (Z1–Z6)'), doc: tl('Zahnarzt'), add: tl('Zahnarztpraxis eintragen') },
];
const vGroupOf = key => V_GROUPS().find(g => g.list.some(u => u[0] === key)) || V_GROUPS()[0];
// the practice of a child: a contact with that role for this child, else one for everyone
function practiceOf(k, role) {
  const l = (store.contacts || []).filter(c => c.role === role);
  return l.find(c => c.kid === k.id) || l.find(c => !c.kid) || null;
}
function practiceHtml(c, icon) {
  return `<div class="upraxis"><span class="navic">${svg(icon)}</span><span class="navtx"><b>${esc(c.name)}</b>
    ${c.phone ? `<a class="tel" href="tel:${esc(telOf(c.phone))}">${svg('phone')}${esc(c.phone)}</a>` : ''}
    ${c.address ? `<a class="tel" href="${esc(mapsUrl(c.address))}" target="_blank" rel="noopener">${svg('pin')}${esc(c.address)}</a>` : ''}</span></div>`;
}
// an appointment for this visit in the calendar (an event of this child whose title starts with the key, today or later)
const apptOf = (k, key) => (store.cal || []).filter(e => e.kind === 'event' && !e.repeat && (e.kids || []).includes(k.id) && e.date >= kOf(today0()) && String(e.title || '').split(' ')[0] === key)
  .sort((a, b) => a.date.localeCompare(b.date))[0] || null;
// "Termin eintragen": a new calendar entry, filled in: "U7 Kinderarzt", the child, me, "Wichtig", the practice
function uAppt(kidId, key) {
  const k = kidById(kidId); if (!k || typeof calDraft !== 'function' || !calEdit()) return;
  const g = vGroupOf(key), x = uList(k, g.list).find(y => y.key === key), pr = practiceOf(k, g.role), t = today0();
  const from = x?.w && x.w.from > t ? x.w.from : t;
  CAL.edit = calDraft('event', { title: `${key} ${g.doc}`, date: kOf(from), kids: [k.id], who: meId() ? [meId()] : [], pin: calPinsComing().length < PIN_MAX,
    place: String(pr?.address || pr?.name || '').slice(0, 80), note: pr ? [pr.name, pr.phone].filter(Boolean).join(', ').slice(0, 200) : '' });
  CAL.series = null; go({ type: 'wir', page: 'calentry' });
}
// the 5th value: the end of the Toleranzgrenze (Kinder-Richtlinie § 2): until then the U can still be done
const U_VISITS = [['U1', 'b', 1, 1], ['U2', 'd', 3, 10, 14], ['U3', 'w', 4, 5, 8], ['U4', 'm', 3, 4, 4.5], ['U5', 'm', 6, 7, 8], ['U6', 'm', 10, 12, 14], ['U7', 'm', 21, 24, 27], ['U7a', 'm', 34, 36, 38], ['U8', 'm', 46, 48, 50], ['U9', 'm', 60, 64, 66],
  ['J1', 'a', 13, 14]]; // J1: between the 13th and the 14th birthday (Jugendgesundheitsuntersuchungs-Richtlinie, new version in force since 25 Nov 2026)
const addMonthsDay = (d, n) => { const y = d.getFullYear(), m = d.getMonth() + n; return new Date(y, m, Math.min(d.getDate(), new Date(y, m + 1, 0).getDate())); };
function uSpan(B, [, unit, a, b]) {
  if (unit === 'b') return [B, B];
  if (unit === 'a') return [addMonthsDay(B, 12 * a), addDays(addMonthsDay(B, 12 * b), -1)];
  if (unit === 'd') return [addDays(B, a - 1), addDays(B, b - 1)];
  if (unit === 'w') return [addDays(B, 7 * (a - 1)), addDays(B, 7 * b - 1)];
  return [addMonthsDay(B, a - 1), addDays(addMonthsDay(B, b), -1)]; // "n. Lebensmonat" starts at n-1 months of age
}
// { from, to, exact }: days with a full birth date; whole months with year and month only (from the earliest to the latest
// birth day of that month); null with the year only
function uWindow(k, u) {
  const [y, m] = String(k.ym || '').split('-').map(Number), d = +k.d;
  if (!y || !m) return null;
  if (d) { const [from, to] = uSpan(new Date(y, m - 1, d), u); return { from, to, exact: true }; }
  const [from] = uSpan(new Date(y, m - 1, 1), u), [, to] = uSpan(new Date(y, m, 0), u);
  return { from: new Date(from.getFullYear(), from.getMonth(), 1), to: new Date(to.getFullYear(), to.getMonth() + 1, 0), exact: false };
}
// the last day of the Toleranzgrenze (null: none)
function uTolEnd(k, [, unit, , , tol]) {
  if (!tol) return null;
  const [y, m] = String(k.ym || '').split('-').map(Number), d = +k.d || new Date(y, m, 0).getDate();
  if (!y || !m) return null;
  const B = new Date(y, m - 1, d);
  if (unit === 'd') return addDays(B, tol - 1);
  if (unit === 'w') return addDays(B, 7 * tol - 1);
  const full = Math.floor(tol), half = tol - full;
  return addDays(addMonthsDay(B, full), half ? 14 : -1);
}
const uLabel = ([, unit, a, b]) => unit === 'a' ? tl('zwischen {a}. und {b}. Geburtstag', { a, b }) : unit === 'b' ? tl('bei der Geburt') : unit === 'd' ? tl('{a}. bis {b}. Lebenstag', { a, b }) : unit === 'w' ? tl('{a}. bis {b}. Lebenswoche', { a, b }) : tl('{a}. bis {b}. Lebensmonat', { a, b });
function uRange(w) {
  const o = w.exact ? { day: 'numeric', month: 'long' } : { month: 'long' }, oy = { ...o, year: 'numeric' }, sameY = w.from.getFullYear() === w.to.getFullYear();
  const to = w.to.toLocaleDateString(LOCALE, oy);
  if (+w.from === +w.to || (!w.exact && sameY && w.from.getMonth() === w.to.getMonth())) return to;
  return tl('{from} bis {to}', { from: w.from.toLocaleDateString(LOCALE, sameY ? o : oy), to });
}
// every U of a child with its window and state: done, now (window open), later, missed (over, not entered)
function uList(k, visits = U_VISITS) {
  const t = today0(), done = (typeof checkupsOf === 'function' ? checkupsOf(k.checkups) : k.checkups) || {};
  return visits.map(u => {
    const w = uWindow(k, u), d = done[u[0]] || null, tol = w && uTolEnd(k, u);
    return { key: u[0], u, w, tol, done: d, state: !w ? '' : d ? 'done' : w.to < t ? (tol && tol >= t ? 'late' : 'missed') : w.from <= t ? 'now' : 'later' };
  });
}
const uNext = (k, visits = U_VISITS) => uList(k, visits).find(x => x.w && (x.state === 'late' || x.state === 'now' || x.state === 'later'));
const uTolText = x => tl('noch möglich bis {date}', { date: x.tol.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' }) });
const uText = x => tl('{u}: {when}, also {range}', { u: x.key, when: uLabel(x.u), range: uRange(x.w) });
const uDoneText = d => (d === true ? tl('erledigt') : tl('erledigt am {date}', { date: new Date(d + 'T12:00').toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) }));
// the child's page: the next one with its window, the ones whose window has begun with "erledigt" or "nicht eingetragen"
function uVisitsHtml(k) {
  if (k.remote || !k.id) return '';
  const t = today0();
  const edit = canEditFamily() && typeof auth !== 'undefined' && !!auth?.family && isPbId(k.id), ok = !!k.uConsentAt;
  const top = `<div class="sec uvisits"><h4>${tl('Vorsorge')}<small>${tl('Sieht nur die Familie, nicht Helfer:innen')}</small></h4>`;
  // what this is and what it is not; in Hamburg the written invitation to the U6 and U7 (Zentrale Stelle)
  const hh = (store.profile.state || 'DE-HH') === 'DE-HH';
  const note = `<div class="unote"><p>${tl('Djuu zeigt die gesetzlichen Früherkennungsuntersuchungen nach den Richtlinien des G-BA (Stand November 2026). Das sind nicht alle: Dazu kommen zum Beispiel die Impfungen nach der STIKO, und manche Krankenkassen zahlen weitere Untersuchungen. Die U10 mit 9 und 10 Jahren ist beschlossen, gilt aber noch nicht.')}</p>
    ${hh ? `<p>${tl('In Hamburg lädt die Zentrale Stelle schriftlich zur U6 und zur U7 ein.')}</p>` : ''}
    <p><b>${tl('Was für euer Kind richtig ist, sagt euch eure Kinderarzt- und Zahnarztpraxis. Djuu ersetzt keine ärztliche Beratung.')}</b></p></div></div>`;
  if (!uList(k).some(x => x.w)) return `${top}<p class="muted text">${tl('Mit dem Geburtsmonat zeigt Djuu hier, wann welche Untersuchung beim Kinderarzt und beim Zahnarzt ansteht.')}</p>${note}`;
  const state = x => (x.state === 'done' ? uDoneText(x.done) : x.state === 'now' ? tl('jetzt') : x.state === 'late' ? uTolText(x) : tl('nicht eingetragen'));
  const row = x => `<li><button type="button" class="prow urow ${x.state}" data-uopen="${esc(k.id)}|${x.key}"${edit ? '' : ' disabled'}><span class="ukey">${esc(x.key)}</span><span class="navtx"><b>${esc(uLabel(x.u))}</b><small>${esc(uRange(x.w))}</small><small class="ustate">${esc(state(x))}</small></span></button></li>
    ${W.uOpen === `${k.id}|${x.key}` && edit ? `<li class="uedit">${ok ? '' : `<label class="consent ucons"><input type="checkbox" id="uOk"> <span>${esc(U_CONSENT(k.name || tl('Kind')))} <a href="legal.html#datenschutz" target="_blank" rel="noopener">${tl('Datenschutz')}</a></span></label>`}
      <label class="small" for="uDate">${tl('Wann?')} <small class="muted">${tl('freiwillig')}</small></label>
      <div class="calwhen"><input id="uDate" type="date" max="${ymd(t)}" min="${ymd(x.w.from)}" value="${x.done && x.done !== true ? esc(x.done) : ''}"><button type="button" class="chip on" data-udone="${esc(k.id)}|${x.key}"${W.busy ? ' disabled' : ''}>${tl('Erledigt')}</button>
      ${x.done ? `<button type="button" class="chip" data-uundo="${esc(k.id)}|${x.key}">${tl('Nicht erledigt')}</button>` : ''}</div></li>` : ''}`;
  const by = k.uConsentBy && adultById(k.uConsentBy)?.name, at = k.uConsentAt ? new Date(String(k.uConsentAt).replace(' ', 'T')).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const consent = ok && canEditFamily() ? `<p class="note ucons">${esc(by ? tl('Einwilligung vom {date} ({name}).', { date: at, name: by }) : tl('Einwilligung vom {date}.', { date: at }))} <button type="button" class="linkbtn" data-urevoke="${esc(k.id)}">${tl('Widerrufen')}</button></p>` : '';
  const canCal = typeof calEdit === 'function' && calEdit() && typeof auth !== 'undefined' && !!auth?.family;
  const group = g => {
    const list = uList(k, g.list), next = uNext(k, g.list), begun = list.filter(x => x.w && x.w.from <= t), pr = practiceOf(k, g.role);
    const appt = next && apptOf(k, next.key);
    const when = e => `${dOf(e.date).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'long' })}${e.from ? ` ${e.from}` : ''}`;
    const act = !next ? '' : appt ? `<button type="button" class="linkbtn uappt" data-calhub="${esc(appt.date)}">${svg('cal')}${esc(tl('Termin: {when}', { when: when(appt) }))}</button>`
      : canCal ? `<button type="button" class="linkbtn plus uappt" data-uappt="${esc(k.id)}|${next.key}">${svg('plus')}${tl('Termin eintragen')}</button>` : '';
    const after = g.id === 'z' && !next && list.every(x => x.w && x.w.to < t) ? `<p class="muted text">${tl('Ab 6 Jahren: zweimal im Jahr zur Kontrolle beim Zahnarzt (Individualprophylaxe).')}</p>` : '';
    return `<h5 class="ugroup">${svg(g.icon)}${esc(g.title)}</h5>
      ${next ? `<div class="card unext"><small>${next.state === 'now' || next.state === 'late' ? tl('Jetzt dran') : tl('Als Nächstes')}</small><b>${esc(uText(next))}</b>${next.state === 'late' ? `<span class="ulate">${esc(uTolText(next))}</span>` : ''}${act}</div>` : after}
      ${pr ? practiceHtml(pr, g.icon) : contactsEdit() ? `<button type="button" class="linkbtn plus" data-ctpraxis="${esc(k.id)}|${g.role}">${svg('plus')}${esc(g.add)}</button>` : ''}
      ${begun.length ? `<ol class="card plist ulist">${begun.map(row).join('')}</ol>` : ''}`;
  };
  return `${top}${V_GROUPS().map(group).join('')}${consent}${note}`;
}
// Wir reminders (app.js wirRemindCard): the next U and the next Z of each child when its window opens, and again two weeks
// before it closes; with the practice (name, phone). Not when an appointment for it is in the calendar.
function uReminders(t) {
  const out = [];
  for (const k of store.profile.kids || []) {
    if (k.remote || !k.id) continue;
    for (const g of V_GROUPS()) {
      const x = uNext(k, g.list); if (!x || (x.state !== 'now' && x.state !== 'late') || apptOf(k, x.key)) continue;
      const { from } = x.w, to = x.state === 'late' ? x.tol : x.w.to, closeFrom = addDays(to, -13);
      const phase = x.state === 'late' ? (t >= closeFrom ? 'late' : '') : t >= closeFrom ? 'close' : t <= addDays(from, 13) ? 'open' : '';
      if (!phase) continue;
      const until = to.toLocaleDateString(LOCALE, x.w.exact ? { day: 'numeric', month: 'long' } : { month: 'long' });
      const pr = practiceOf(k, g.role), title = g.id === 'z' ? tl('{u} für {name}: bis {date} beim Zahnarzt', { u: x.key, name: k.name || tl('Kind'), date: until }) : tl('{u} für {name}: bis {date} beim Kinderarzt', { u: x.key, name: k.name || tl('Kind'), date: until });
      out.push({ at: phase === 'open' ? from : to, key: `u:${k.id}:${x.key}:${phase}`,
        html: key => remindHtml(key, title, [uLabel(x.u), pr?.name, pr?.phone].filter(Boolean).join(' · '), `data-wirperson="${esc(k.id)}"`) });
    }
  }
  return out;
}
// the first "erledigt" of a child goes straight to the server together with the consent (the server notes its moment)
async function consentCheckup(kidId, key, value) {
  const k = kidById(kidId); if (!k || !canEditFamily() || !auth?.family || !isPbId(k.id)) return;
  if (!$('#uOk')?.checked) return toast(tl('Bitte setz den Haken bei der Einwilligung. Ohne sie speichert Djuu die Angaben nicht.'));
  const c = checkupsOf(k.checkups); c[key] = value;
  W.busy = true; renderPanel();
  try {
    const rec = await api('PATCH', `/api/collections/members/records/${k.id}`, { checkups: c, checkups_consent_by: auth.member });
    storeRec('members', rec); settle('members'); saveShadow(); saveLocal(); W.uOpen = null;
    toast(tl('{u} ist eingetragen.', { u: key }));
  } catch (e) { toast(accountError(e)); }
  W.busy = false; renderPanel();
}
// taking the consent back deletes every entry of this child's Vorsorge on the server and on this phone
async function revokeCheckups(kidId) {
  const k = kidById(kidId); if (!k || !canEditFamily() || !auth?.family) return;
  if (!confirm(tl('Einwilligung widerrufen? Djuu löscht dann alle eingetragenen Vorsorgeuntersuchungen von {name}.', { name: k.name || tl('Kind') }))) return;
  W.busy = true; renderPanel();
  try {
    const rec = await api('PATCH', `/api/collections/members/records/${k.id}`, { checkups_consent_by: '' });
    storeRec('members', rec); settle('members'); saveShadow(); saveLocal(); W.uOpen = null;
    toast(tl('Widerrufen. Die Angaben sind gelöscht.'));
  } catch (e) { toast(accountError(e)); }
  W.busy = false; renderPanel();
}
function setCheckup(kidId, key, value) {
  const k = kidById(kidId); if (!k || !canEditFamily()) return;
  const c = typeof checkupsOf === 'function' ? checkupsOf(k.checkups) : { ...(k.checkups || {}) };
  if (value) c[key] = value; else delete c[key];
  k.checkups = c; W.uOpen = null; save(); renderPanel();
}

// ---------- Wichtige Kontakte (contacts): everyone in the Wir reads them, helpers too; the family group changes them ----------
const CONTACT_ROLES = () => [['kita', tl('Kita'), 'house'], ['arzt', tl('Kinderarzt'), 'cross'], ['zahnarzt', tl('Zahnarzt'), 'tooth'], ['babysitter', tl('Babysitter'), 'heart'], ['familie', tl('Großeltern und Familie'), 'people'], ['other', tl('Sonstiges'), 'phone']];
const contactsSee = () => signedIn() && !!meAdult() && !expired(meAdult()) && !(typeof MISSING !== 'undefined' && MISSING.has('contacts'));
const contactsEdit = () => contactsSee() && canEditFamily();
const roleOf = c => CONTACT_ROLES().find(r => r[0] === c.role) || CONTACT_ROLES()[4];
const contactsSorted = list => list.slice().sort((a, b) => CONTACT_ROLES().indexOf(roleOf(a)) - CONTACT_ROLES().indexOf(roleOf(b)) || (a.sort || 0) - (b.sort || 0) || (a.at || 0) - (b.at || 0));
const contactsSub = () => { const l = contactsSorted(store.contacts || []); return l.length ? l.slice(0, 3).map(c => c.name).join(', ') + (l.length > 3 ? ' …' : '') : tl('Kita, Kinderarzt, Babysitter …'); };
const CT_MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function contactCard(c, edit) {
  const r = roleOf(c), kid = c.kid && kidById(c.kid);
  return `<li class="ctcard"><div class="cthead"><span class="navic">${svg(r[2])}</span><span class="navtx"><b>${esc(c.name)}${unsavedMark(c)}</b><small>${esc([r[1], kid ? tl('für {name}', { name: kid.name || tl('Kind') }) : ''].filter(Boolean).join(' · '))}</small></span>
      ${edit ? `<button type="button" class="round sm" data-ctedit="${esc(c.id)}" aria-label="${tl('Bearbeiten')}">${svg('edit')}</button>` : ''}</div>
    ${c.phone || c.email ? `<div class="ctacts">${c.phone ? `<a class="tel" href="tel:${esc(telOf(c.phone))}">${svg('phone')}${esc(c.phone)}</a>` : ''}${c.email && CT_MAIL.test(c.email) ? `<a class="tel" href="mailto:${esc(c.email)}">${svg('mail')}${esc(c.email)}</a>` : ''}</div>` : ''}
    ${c.address ? `<p class="ctline"><a class="tel" href="${esc(mapsUrl(c.address))}" target="_blank" rel="noopener">${svg('pin')}${esc(c.address)}</a></p>` : ''}${c.note ? `<p class="ctline muted">${esc(c.note)}</p>` : ''}</li>`;
}
function contactsView() {
  if (!contactsSee()) return `${head(tl('Wichtige Kontakte'))}<div class="empty"><b>${tl('Die Kontakte sind für dich nicht freigegeben.')}</b></div>`;
  const list = contactsSorted(store.contacts || []), edit = contactsEdit();
  return `${head(tl('Wichtige Kontakte'), tl('Kita, Kinderarzt, Babysitter, Großeltern'))}
    ${list.length ? `<ol class="card ctlist">${list.map(c => contactCard(c, edit)).join('')}</ol>` : `<div class="empty"><b>${tl('Noch keine Kontakte.')}</b>${tl('Telefonnummern, Öffnungszeiten und Türcodes an einem Ort, für alle im Wir.')}</div>`}
    ${edit ? `<button type="button" class="linkbtn plus" data-ctnew="1">${svg('plus')}${tl('Kontakt hinzufügen')}</button>` : ''}
    <p class="note">${tl('Alle im Wir sehen diese Kontakte, auch Helfer:innen. Ändern kann die Familie.')}</p>
`;
}
// the child's page: the contacts for this child
function kidContactsHtml(k) {
  if (!contactsSee()) return '';
  const list = contactsSorted((store.contacts || []).filter(c => c.kid === k.id)), edit = contactsEdit();
  if (!list.length && !edit) return '';
  return `<div class="sec"><h4>${tl('Wichtige Kontakte')}<small>${tl('Für {name}, sehen alle im Wir', { name: esc(k.name || tl('Kind')) })}</small></h4>
    ${list.length ? `<ol class="card ctlist">${list.map(c => contactCard(c, edit)).join('')}</ol>` : ''}
    ${edit ? `<button type="button" class="linkbtn plus" data-ctnew="${esc(k.id)}">${svg('plus')}${tl('Kontakt hinzufügen')}</button>` : ''}</div>`;
}
function contactEditView() {
  const D = W.ct;
  if (!D || !contactsEdit()) return contactsView();
  const kids = store.profile.kids.filter(k => k.id && !k.remote);
  const f = (id, k, label, max, extra = '') => `<div class="field"><label for="${id}">${label} <small class="muted">${tl('freiwillig')}</small></label><input id="${id}" data-ctf="${k}" maxlength="${max}" value="${esc(D[k] || '')}"${extra}></div>`;
  return `${head(D.id ? tl('Kontakt bearbeiten') : tl('Kontakt hinzufügen'))}
    <div class="field"><label for="ctRole">${tl('Wer ist das?')}</label><select id="ctRole" data-ctf="role">${CONTACT_ROLES().map(([r, l]) => `<option value="${r}"${D.role === r ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
    <div class="field"><label for="ctName">${tl('Name')}</label><input id="ctName" data-ctf="name" maxlength="60" value="${esc(D.name || '')}" placeholder="${tl('z. B. Kita Sonnenschein')}"></div>
    ${kids.length ? `<div class="field"><label>${tl('Für welches Kind?')} <small class="muted">${tl('freiwillig')}</small></label><div class="fgrid">${[{ id: '', name: tl('Für alle') }].concat(kids).map(k => `<button type="button" class="chip${(D.kid || '') === k.id ? ' on' : ''}" data-ctkid="${esc(k.id)}">${(D.kid || '') === k.id ? svg('check') : ''}${esc(k.name || tl('Kind'))}</button>`).join('')}</div></div>` : ''}
    ${f('ctPhone', 'phone', tl('Telefon'), 40, ' type="tel" inputmode="tel" autocomplete="off"')}
    ${f('ctMail', 'email', tl('E-Mail'), 120, ' type="email" inputmode="email" autocomplete="off"')}
    ${f('ctAddr', 'address', tl('Adresse'), 160)}
    <div class="field"><label for="ctNote">${tl('Hinweise')} <small class="muted">${tl('freiwillig')}</small></label><textarea id="ctNote" data-ctf="note" maxlength="300" rows="2" placeholder="${tl('z. B. Öffnungszeiten, Türcode')}">${esc(D.note || '')}</textarea></div>
    <p class="note">${tl('Alle im Wir sehen diesen Kontakt, auch Helfer:innen.')}</p>
    <div class="stick"><button type="button" class="btn big primary" data-ctsave="1">${tl('Speichern')}</button>${D.id ? `<button type="button" class="btn ghost" data-ctdel="${esc(D.id)}">${tl('Löschen')}</button>` : ''}</div>`;
}
function ctRead() { const D = W.ct; if (!D) return; for (const el of document.querySelectorAll('[data-ctf]')) D[el.dataset.ctf] = el.value; }
function ctSave() {
  ctRead();
  const D = W.ct; if (!D || !contactsEdit()) return;
  const t = (v, n) => String(v || '').trim().slice(0, n);
  const c = { name: t(D.name, 60), role: D.role || 'other', phone: t(D.phone, 40), email: t(D.email, 120), address: t(D.address, 160), note: t(D.note, 300), kid: D.kid || '' };
  if (!c.name) return toast(tl('Bitte gib einen Namen an.'));
  if (c.email && !CT_MAIL.test(c.email)) return toast(tl('Bitte eine gültige E-Mail eingeben.'));
  store.contacts = store.contacts || [];
  const cur = D.id && store.contacts.find(x => x.id === D.id);
  if (cur) Object.assign(cur, c);
  else store.contacts.push({ id: pbId(), ...c, sort: 0, at: Date.now() });
  W.ct = null; save(); toast(tl('Gespeichert.')); back();
}

// ---------- The child's wish lists (links, and "Wunschliste anlegen") ----------
function kidWishHtml(k) {
  if (typeof listsSee !== 'function' || !listsSee() || perm('shop') === 'none') return '';
  const ls = (store.lists || []).filter(l => l.kind === 'wish' && l.kid === k.id && !l.archived), can = typeof wishCan === 'function' && wishCan() && !k.remote;
  if (!ls.length && !can) return '';
  const occ = today0().getMonth() >= 10 ? 'xmas' : 'birthday';
  return `<div class="sec"><h4>${tl('Wunschlisten')}<small>${esc(LIST_LINES().wish)}</small></h4>
    ${ls.length ? `<ol class="card plist">${ls.map(l => `<li><button type="button" class="prow" data-listopen="${esc(l.id)}"><span class="navic">${svg('gift')}</span><span class="navtx"><b>${esc(l.name)}</b><small>${esc(listSub(l))}</small></span>${svg('next')}</button></li>`).join('')}</ol>` : ''}
    ${can ? `<button type="button" class="linkbtn plus" data-wishnew="${esc(k.id)}|${occ}">${svg('plus')}${tl('Wunschliste anlegen')}</button>` : ''}</div>`;
}

// ---------- "Was ist neu": what others changed since my last visit of the Wir page (kept per device) ----------
// One visit = one hub view object; the moment of the last visit and the taken-over days seen then stay on this device.
const WN_SEEN = 'djuu.wirSeen', WN_SNAP = 'djuu.wirSnap';
function wirNewsVisit() {
  if (typeof SY === 'undefined' || !SY.loadedAt || typeof RECS === 'undefined') return false;
  if (W.newsView !== W.curView) { W.newsView = W.curView; W.newsBase = +readJson(WN_SEEN, 0) || 0; W.newsSnap = readJson(WN_SNAP, {}) || {}; }
  return true;
}
function wirNewsMark() {
  writeJson(WN_SEEN, Date.now());
  writeJson(WN_SNAP, Object.fromEntries((RECS.cal_entries || []).filter(e => e.kind === 'pickup' || e.kind === 'dropoff').map(e => [e.id, e.overrides || {}])));
}
// "heute", "morgen", "am Dienstag", "am 12. Dez."
function dayWord(k) {
  const d = new Date(k + 'T12:00'), n = Math.round((new Date(k + 'T00:00') - today0()) / 864e5);
  return n === 0 ? tl('heute') : n === 1 ? tl('morgen') : n > 1 && n < 7 ? tl('am {day}', { day: d.toLocaleDateString(LOCALE, { weekday: 'long' }) }) : tl('am {day}', { day: d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }) });
}
function wirNewsParts() {
  const base = W.newsBase, me = meId(), parts = [];
  if (!base) return parts;
  const nm = id => (id && id !== me && memberById(id)?.name) || '';
  const after = r => when(r.created) > base;
  // entries added by others, per person and list
  const groups = new Map();
  for (const r of RECS.shop_items || []) {
    if (!after(r) || !nm(r.added_by)) continue;
    const l = r.list ? listById(r.list) : null;
    if (r.list ? !l || listPerm(l) === 'none' : perm('shop') === 'none') continue;
    const k = r.added_by + '|' + (r.list || ''), g = groups.get(k) || { by: r.added_by, l, n: 0, t: 0 };
    g.n++; g.t = Math.max(g.t, when(r.created)); groups.set(k, g);
  }
  for (const g of groups.values()) {
    const name = nm(g.by), n = g.n;
    parts.push({ t: g.t, attrs: g.l ? `data-listopen="${esc(g.l.id)}"` : 'data-wir="shop"',
      text: g.l ? (n === 1 ? tl('{name} hat eine Sache auf „{list}“ gesetzt', { name, list: g.l.name }) : tl('{name} hat {n} Sachen auf „{list}“ gesetzt', { name, n, list: g.l.name }))
        : n === 1 ? tl('{name} hat eine Sache auf Einkauf gesetzt', { name }) : tl('{name} hat {n} Sachen auf Einkauf gesetzt', { name, n }) });
  }
  if (perm('errands') !== 'none') {
    const eg = new Map();
    for (const r of RECS.errands || []) if (after(r) && nm(r.added_by)) { const g = eg.get(r.added_by) || { n: 0, t: 0 }; g.n++; g.t = Math.max(g.t, when(r.created)); eg.set(r.added_by, g); }
    for (const [by, g] of eg) parts.push({ t: g.t, attrs: 'data-wir="errands"', text: g.n === 1 ? tl('{name} hat eine Besorgung eingetragen', { name: nm(by) }) : tl('{name} hat {n} Besorgungen eingetragen', { name: nm(by), n: g.n }) });
  }
  if (typeof calSee === 'function' && calSee()) {
    const k0 = ymd(today0()), snap = W.newsSnap || {};
    for (const e of RECS.cal_entries || []) {
      // taken-over days (Bringen / Abholen) that others took since the last visit
      if ((e.kind === 'pickup' || e.kind === 'dropoff') && snap[e.id] && when(e.updated) > base) {
        const ov = e.overrides || {}, was = snap[e.id];
        const day = Object.keys(ov).filter(d => d >= k0 && ov[d] && was[d] !== ov[d] && nm(ov[d])).sort()[0];
        if (day) { parts.push({ t: when(e.updated), attrs: `data-calhub="${day}"`, text: e.kind === 'pickup' ? tl('{name} holt {day} ab', { name: nm(ov[day]), day: dayWord(day) }) : tl('{name} bringt {day}', { name: nm(ov[day]), day: dayWord(day) }) }); continue; }
      }
      // new entries of others
      if (after(e) && nm(e.added_by) && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) {
        const title = e.title || (CAL_KINDS().find(x => x[0] === e.kind) || [, tl('Termin')])[1], day = e.date >= k0 ? e.date : k0;
        parts.push({ t: when(e.created), attrs: `data-calhub="${day}"`, text: e.date >= k0 ? tl('{name} hat „{title}“ {day} eingetragen', { name: nm(e.added_by), title, day: dayWord(e.date) }) : tl('{name} hat „{title}“ eingetragen', { name: nm(e.added_by), title }) });
      }
    }
  }
  return parts.sort((a, b) => b.t - a.t);
}
// one calm line in the hub: at most two parts, nothing when there is nothing
function wirNewsHtml() {
  if (!wirNewsVisit()) return '';
  const parts = wirNewsParts().slice(0, 2);
  wirNewsMark();
  if (!parts.length) return '';
  return `<div class="card wirnews"><small>${tl('Seit deinem letzten Besuch')}</small><p>${parts.map(x => `<button type="button" class="linkbtn" ${x.attrs}>${esc(x.text)}</button>`).join('')}</p></div>`;
}

document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.carerowx) { store.prompted = store.prompted || {}; (store.prompted.careRow = store.prompted.careRow || {})[d.carerowx] = Date.now(); save(); renderPanel(); }
  else if (d.uopen) { W.uOpen = W.uOpen === d.uopen ? null : d.uopen; renderPanel(); }
  else if (d.udone) {
    const [kid, key] = d.udone.split('|'), v = $('#uDate')?.value || '', val = /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= ymd(today0()) ? v : true;
    if (!kidById(kid)?.uConsentAt) consentCheckup(kid, key, val);
    else { setCheckup(kid, key, val); toast(tl('{u} ist eingetragen.', { u: key })); }
  }
  else if (d.urevoke) revokeCheckups(d.urevoke);
  else if (d.uundo) { const [kid, key] = d.uundo.split('|'); setCheckup(kid, key, null); }
  else if (d.ctnew) { W.ct = { id: '', role: 'kita', name: '', kid: d.ctnew === '1' ? '' : d.ctnew }; go({ type: 'wir', page: 'contact' }); }
  else if (d.ctpraxis) { const [kid, role] = d.ctpraxis.split('|'); W.ct = { id: '', role: role === 'zahnarzt' ? 'zahnarzt' : 'arzt', name: '', kid: kid || '' }; go({ type: 'wir', page: 'contact' }); }
  else if (d.uappt) { const [kid, key] = d.uappt.split('|'); uAppt(kid, key); }
  else if (d.ctedit) { const c = (store.contacts || []).find(x => x.id === d.ctedit); if (c) { W.ct = { ...c }; go({ type: 'wir', page: 'contact' }); } }
  else if (d.ctrole) { ctRead(); W.ct.role = d.ctrole; renderPanel(); }
  else if ('ctkid' in d) { ctRead(); W.ct.kid = d.ctkid; renderPanel(); }
  else if (d.ctsave) ctSave();
  else if (d.ctdel) {
    if (!confirm(tl('Diesen Kontakt löschen?'))) return;
    store.contacts = (store.contacts || []).filter(x => x.id !== d.ctdel); W.ct = null; save(); toast(tl('Gelöscht.')); back();
  }
});

// ---------- Ich & Einstellungen › Mitteilungen aufs Handy: push messages on this phone, per topic, all off until switched on ----------
const PUSH_TOPICS = () => [['cal', tl('Kalender-Erinnerungen'), tl('Zu Einträgen mit Erinnerung, die dich betreffen')],
  ['pickup', tl('Abholen und Bringen'), tl('Wenn jemand übernimmt oder sich etwas ändert, das dich betrifft')],
  ['lists', tl('Listen'), tl('Neue Einträge in Listen, denen du folgst. Folgen schaltest du in der Liste ein.')],
  ['wish', tl('Wunschlisten'), tl('Erinnerung an Wunschlisten (Geburtstage, Weihnachten)')],
  ['ask', tl('Wo bist du?'), tl('Wenn jemand fragt, wo du bist, und die Antwort auf deine Frage')]].filter(([k]) => k !== 'wish' || meAdult()?.grp !== 'helper');
const pushOk = () => !!window.djuuPush && window.djuuPush.supported();
async function loadPushState() {
  if (W.pushLoading || !pushOk()) return;
  W.pushLoading = true;
  try { const st = await window.djuuPush.state(); W.pushState = { on: !!st?.on, topics: Array.isArray(st?.topics) ? st.topics : [] }; }
  catch (e) { W.pushState = { on: false, topics: [] }; }
  W.pushLoading = false; if (view().page === 'push') renderPanel();
}
function pushView() {
  const ok = pushOk(), st = W.pushState;
  if (ok && !st) loadPushState();
  const on = k => !!st?.on && st.topics.includes(k);
  return `${head(tl('Mitteilungen aufs Handy'))}
    <p class="text">${tl('Djuu kann dir eine kurze Mitteilung aufs Handy schicken. Alles ist aus, bis du es einschaltest, und gilt nur für dieses Gerät.')}</p>
    ${!ok ? `<p class="hintbox">${typeof pushUnsupportedText === 'function' ? pushUnsupportedText(true) : tl('Dieser Browser kann keine Mitteilungen anzeigen.')}</p>`
      : !st ? `<p class="muted text">${tl('Einen Moment …')}</p>`
      : `<div class="card navlist">${PUSH_TOPICS().map(([k, l, s]) => `<label class="navrow switchrow"><span class="navtx"><b>${l}</b><small>${s}</small></span>
        <span class="tglr"><small class="${on(k) ? '' : 'off'}">${on(k) ? tl('Ein') : tl('Aus')}</small><span class="tglbox"><input type="checkbox" role="switch" data-pushtopic="${k}" aria-label="${esc(l)}"${on(k) ? ' checked' : ''}${W.busy ? ' disabled' : ''}></span></span></label>`).join('')}</div>`}
    ${ok ? `<p class="note">${tl('Beim ersten Einschalten fragt dein Browser, ob Djuu Mitteilungen schicken darf. Ausschalten geht jederzeit hier.')}</p>` : ''}`;
}
async function setPushTopic(k, wanted) {
  const P = window.djuuPush, st = W.pushState || { on: false, topics: [] };
  const next = wanted ? [...new Set(st.topics.concat(k))] : st.topics.filter(x => x !== k);
  W.busy = true; renderPanel();
  try {
    if (!next.length) await P.disable();
    else if (!st.on) await P.enable(next);
    else await P.setTopics(next);
  } catch (e) {
    // a refused browser permission is not a network problem
    toast(e?.code === 'denied' || (typeof Notification !== 'undefined' && Notification.permission === 'denied') ? tl('Mitteilungen sind im Browser blockiert. Du kannst sie in den Einstellungen des Browsers für Djuu erlauben.')
      : e?.code === 'offline' ? tl('Das hat nicht geklappt. Bitte mit Netz noch einmal versuchen.') : tl('Mitteilungen lassen sich auf diesem Gerät gerade nicht einschalten.'));
  }
  W.pushState = null; W.busy = false; await loadPushState(); renderPanel();
}

document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.founderpick) { W.founderPick = d.founderpick; renderPanel(); }
  else if (d.founderdo && W.founderPick) handOver(W.founderPick);
  else if (d.careedit) { W.care = null; go({ type: 'wir', page: 'care', id: d.careedit }); }
  else if (d.carecadd) { careRead(); if (W.care.contacts.length < 5) W.care.contacts.push({ name: '', phone: '', rel: '' }); renderKeep(); }
  else if (d.carecdel) { careRead(); W.care.contacts.splice(+d.carecdel, 1); renderKeep(); }
  else if (d.caresave) saveCare();
  else if (d.caredel) deleteCare(d.caredel);
  else if (d.mydata) {
    W.busy = true; renderPanel();
    downloadMyData().then(() => toast(tl('Die Datei „djuu-daten.json“ ist heruntergeladen.')),
      x => toast(x.status === 404 && !x.code ? tl('Das geht gerade noch nicht.') : accountError(x))).finally(() => { W.busy = false; renderPanel(); });
  }
});
document.addEventListener('change', e => { if (e.target.dataset?.pushtopic) setPushTopic(e.target.dataset.pushtopic, e.target.checked); });
// links into the Wir (push messages): #wir=shop, #wir=cal, #wir=lists, #wir=list-<id>
function openDeepLink() {
  const m = location.hash.match(/^#wir=([a-z]+)(?:-([a-z0-9]{15}))?$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  store.welcomed = true; save();
  setTimeout(() => {
    $('#welcome')?.remove();
    if (!auth?.family) return openWir(hasToken() ? null : 'login');
    if (m[1] === 'list' && m[2]) { openWir(null); go({ type: 'wir', page: 'list', id: m[2] }); }
    else openWir(['shop', 'errands', 'cal', 'lists', 'push', 'carelist'].includes(m[1]) ? m[1] : null);
  }, 900);
}
window.addEventListener('hashchange', openDeepLink);

// ---------- Rendering ----------
const WIR_PAGES = { news: () => newsView(), wirname: wirNameView, dog: dogView, guest: guestInfoView, register: registerView, verify: verifyView, verifyfail: verifyFailView, login: loginView, forgot: forgotView, newpw: newPwView, invite: inviteView, join: joinView,
  pwchange: pwChangeView, emailchange: emailChangeView, emailconfirm: emailConfirmView, delete: deleteView, people: peopleView, add: addPersonView, places: placesView, place: placeEditView, fit: fitView, settings: settingsView, bell: bellView, mapset: mapSetView, lang: langView, calsub: calSubView, account: accountView, about: aboutView, push: pushView, addwho: addWhoView, contacts: contactsView, contact: contactEditView, founder: founderView, care: careEditView, carelist: careListView, shop: () => listView_('shop'), errands: () => listView_('errands') };
// every page fills the sheet, so the main button sits at the bottom like on the phone screens
function wirRender(v) {
  // pages that need an account show the sign-in instead (for example after signing out on another page)
  const needsAccount = v.type === 'person' || ['news', 'wirname', 'dog', 'people', 'add', 'places', 'place', 'fit', 'shop', 'errands', 'calsub', 'cal', 'calentry', 'calplan', 'calcals', 'callink', 'calext', 'calinfo', 'pwchange', 'emailchange', 'delete', 'lists', 'list', 'listnew', 'listedit', 'push', 'founder', 'care', 'carelist', 'addwho', 'contacts', 'contact'].includes(v.page);
  W.curView = v; // "Was ist neu": one visit of the hub is one view object (wirNewsVisit)
  const html = needsAccount && !auth?.family && !(hasToken() && ['pwchange', 'emailchange', 'delete'].includes(v.page)) ? loginView()
    : v.type === 'me' ? wirHub() : v.type === 'favs' ? gemerktView() : v.type === 'person' ? personView(v.id) : (WIR_PAGES[v.page] || wirHub)();
  return `<div class="pagewrap">${html}</div>`;
}

// ---------- Access changes: with an account through the server (admin only), else on this device ----------
async function setAccess(id, body) {
  const a = adultById(id);
  if (!a) return;
  // the other areas go along unchanged, so changing one never resets the others
  if (body.perms) body = { ...body, perms: { ...Object.fromEntries(Object.entries(a.perms || {}).filter(([k, v]) => PERM_KEY[k] && ['none', 'view', 'edit'].includes(v)).map(([k, v]) => [PERM_KEY[k], v])), ...body.perms } };
  if (signedIn() && a.account !== undefined && isPbId(id)) {
    try { await api('POST', '/api/djuu/member', { id, ...body }); }
    catch (e) {
      // taking the admin rights from the founder has its own words (removing has others)
      toast(!e.status ? tl('Das hat nicht geklappt. Bitte mit Netz noch einmal versuchen.') : accountError(e));
      return renderPanel();
    }
  }
  if (body.perms) a.perms = { ...a.perms, ...Object.fromEntries(Object.entries(body.perms).map(([k, v]) => [k.replace('perm_', ''), v])) };
  if ('until' in body) a.until = body.until || '';
  if ('admin' in body) a.admin = !!body.admin;
  saveLocal ? saveLocal() : save(); renderPanel();
}
const PERM_KEY = { shop: 'perm_shop', errands: 'perm_errands', cal: 'perm_cal', saved: 'perm_saved', care: 'perm_care' };
async function sendInvite() {
  const A = W.add;
  const name = ($('#addName')?.value ?? A.name ?? '').trim().slice(0, 30); // only for the list of open invites (read before the page redraws)
  A.name = name;
  W.busy = true; renderPanel();
  try {
    const perms = Object.fromEntries(Object.entries(A.perms).map(([k, v]) => [PERM_KEY[k], v]));
    const r = await api('POST', '/api/djuu/invite', { grp: A.grp, role: A.role, perms, until: A.grp === 'helper' ? A.until : '', ...(name ? { name } : {}), ...(A.grp === 'family' && A.admin ? { admin: true } : {}) });
    const url = `${location.origin}${location.pathname}#join=${r.token}`;
    const who = meAdult()?.name || '';
    const text = A.grp === 'helper' ? tl('{name} lädt dich ins Wir bei Djuu ein. Der Link gilt 7 Tage.', { name: who }) : tl('Komm in unser Wir bei Djuu: gemeinsamer Einkauf, Besorgungen und Kalender. Der Link gilt 7 Tage.');
    if (navigator.share) await navigator.share({ title: tl('Einladung zu Djuu'), text, url }).catch(() => {});
    else await navigator.clipboard?.writeText(text + ' ' + url).then(() => toast(tl('Einladungslink kopiert.')), () => toast(url));
    W.add = { grp: 'family', role: '', perms: null, until: '', name: '' }; W.invFresh = false; back();
  } catch (e) { toast(e.status ? accountError(e) : tl('Einladen hat nicht geklappt. Bitte mit Netz noch einmal versuchen.')); }
  W.busy = false; renderPanel();
}
async function removePerson(id) {
  const a = adultById(id);
  if (!a || !confirm(tl('{name} aus eurem Wir entfernen? Das Konto der Person bleibt bestehen.', { name: a.name || tl('Diese Person') }))) return;
  if (signedIn() && a.account) {
    try { await api('POST', '/api/djuu/remove', { id }); } catch (e) { return toast(e.status ? accountError(e) : tl('Entfernen hat nicht geklappt.')); }
  }
  store.profile.adults = store.profile.adults.filter(x => x.id !== id);
  save(); back();
}
function finishOnboarding() { store.onboarded = true; save(); W.onb = 1; renderPanel(); }

// ---------- Interaction ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.wir) {
    if (['register', 'login', 'forgot', 'verify'].includes(d.wir)) { W.err = ''; if (d.wir !== 'verify') W.notice = ''; }
    if (d.wir === 'add') { W.add = { grp: 'family', role: '', perms: null, until: '', name: '' }; }
    if (d.wir === 'shop' || d.wir === 'errands') SH.menu = SH.pending = SH.editing = null;
    if (d.wir === 'people') W.invFresh = false; // the open invites are fetched again
    go({ type: 'wir', page: d.wir });
  }
  else if (d.wirperson) go({ type: 'person', id: d.wirperson });
  else if (d.addwho) { W.add = { grp: d.addwho, role: '', perms: null, until: '', name: '' }; go({ type: 'wir', page: 'add' }); }
  else if (d.gonenew) { if (auth) { auth.wasGone = auth.gone || null; delete auth.gone; writeJson(AUTH_KEY, auth); } store.onboarded = false; W.onb = 1; renderPanel(); }
  else if (d.addkidpage) { W.add = { grp: 'kid', role: '', perms: null, until: '', name: '' }; go({ type: 'wir', page: 'add' }); }
  else if (d.lookphoto) openLooksPhoto(d.lookphoto);
  else if (d.color) {
    const [key, c] = d.color.split('|');
    if (key === 'new') { if (isAdmin()) { keepAdd(); W.add.color = c; renderPanel(); } return; }
    const dog = dogs().find(y => y.id === key), x = key === 'me' ? ensureMe() : adultById(key) || kidById(key) || dog;
    if (x && (key === 'me' || (dog ? isAdmin() : canEditLooks(x)))) { x.color = c; save(); renderPanel(); }
  }
  else if (d.looksave) saveLooksPage();
  else if (d.wirdog) go({ type: 'wir', page: 'dog', id: d.wirdog });
  else if (d.adddog) {
    if (d.adddog === 'inline') { store.profile.dogList.push({ id: pbId(), name: '' }); save(); renderPanel(); }
    else { W.add = { grp: 'dog', role: '', perms: null, until: '', name: '' }; go({ type: 'wir', page: 'add' }); }
  }
  else if (d.dogdel) {
    if (view().page === 'dog' && !confirm(tl('Diesen Eintrag entfernen?'))) return;
    store.profile.dogList = dogs().filter(x => x.id !== d.dogdel); save();
    if (view().page === 'dog') back(); else renderPanel();
  }
  else if (d.welcome) closeWelcome(d.welcome);
  else if (d.wage) { const on = t.getAttribute('aria-pressed') !== 'true'; t.setAttribute('aria-pressed', on); t.classList.toggle('on', on); }
  else if (d.onb) {
    if (W.onb === 1) {
      const name = $('#onbName').value.trim();
      if (!name) { toast(tl('Bitte gib deinen Vornamen oder Spitznamen an.')); return $('#onbName').focus(); }
      ensureMe().name = name; save();
      // a new account: the first step creates the Wir, the lists and everything from this phone go into it
      if (hasToken() && !auth.family) {
        W.busy = true; renderPanel();
        createFamily(name, 'Wir', meAdult()?.role).then(() => { W.busy = false; W.onb = 2; renderPanel(); runPending(); },
          x => { W.busy = false; toast(accountError(x)); renderPanel(); });
        return;
      }
    }
    if (W.onb === 2 && !d.skip && store.profile.kids.some(k => k.name && !k.ym)) return toast(tl('Bitte bei jedem Kind mindestens das Geburtsjahr angeben.'));
    if (W.onb === 2 && !d.skip && $('#onbWirName') && $('#onbWirName').value.trim() !== ownWirName()) setWirLooks({ name: $('#onbWirName').value.trim().slice(0, 60) || 'Wir' });
    if (W.onb === 2 && !d.skip) { const plz = $('#onbPlz').value.trim(); if (plz && !setPlzPlace(plz)) return toast(tl('Bitte eine Hamburger Postleitzahl eingeben.')); save(); }
    if (d.onb === 'done') return finishOnboarding();
    if (d.onb === 'invite') { const g = W.add.grp; finishOnboarding(); W.add = { grp: g, role: '', perms: null, until: '', name: '' }; return go({ type: 'wir', page: 'add' }); }
    W.onb = +d.onb; renderPanel();
  }
  else if (d.onbpick) { W.onbPick = true; W.add.grp = d.onbpick; renderPanel(); }
  else if (d.addgrp) { W.add = { grp: d.addgrp, role: '', perms: null, until: '', name: W.add.name }; renderPanel(); }
  else if (d.addsave) {
    const A = W.add, name = $('#addName')?.value.trim() || '';
    if (d.addsave === 'kid') {
      A.name = name;
      if (!name) return toast(tl('Bitte gib einen Namen an.'));
      if (!A.ym) return toast(tl('Bitte mindestens das Geburtsjahr angeben.'));
      keepAdd();
      const looks = isAdmin() ? { color: A.color || freeColor(), photo: A.photo || '' } : {};
      store.profile.kids.push({ id: A.id || pbId(), name, ym: A.ym, d: A.d || '', size: A.size || '', shoe: A.shoe || '', school: A.school || '', ...looks }); save(); back(); return;
    }
    if (d.addsave === 'dog') { store.profile.dogList.push({ id: A.id || pbId(), name, ...(isAdmin() ? { color: A.color || '', photo: A.photo || '' } : {}) }); save(); back(); return; }
    if (d.addsave === 'invite') return sendInvite();
    if (!name) return toast(tl('Bitte gib einen Namen an.'));
    store.profile.adults.push({ id: pbId(), name, work: '', role: A.role, grp: A.grp, perms: { ...A.perms }, until: A.grp === 'helper' ? A.until : '', at: Date.now() });
    save(); back();
  }
  else if (d.premove) removePerson(d.premove);
  else if (d.invrevoke) revokeInvite(d.invrevoke);
  else if (d.kidremove) { if (!confirm(tl('Diesen Eintrag entfernen?'))) return; store.profile.kids = store.profile.kids.filter(k => k.id !== d.kidremove); save(); back(); }
  else if (d.placeedit) {
    const p = store.places.find(x => x.id === d.placeedit);
    W.place = p ? { ...p, point: placeExact(p) ? { lat: p.lat, lon: p.lon } : null } : { id: '', point: null, name: store.places.some(x => x.name === tl('Zuhause')) ? '' : tl('Zuhause'), plz: '', address: '', shared: false, def: !store.places.some(x => x.def) };
    go({ type: 'wir', page: 'place' });
  }
  else if (d.pname) { W.place.name = d.pname; W.place.plz = $('#plPlz').value.trim(); renderPanel(); }
  else if (d.plshowaddr) { W.place.showAddr = true; W.place.name = $('#plName').value; W.place.plz = $('#plPlz').value.trim(); renderPanel(); setTimeout(() => $('#plAddr')?.focus(), 30); }
  else if (d.plgps) {
    if (!navigator.geolocation) return toast(tl('Dieses Gerät kann den Standort nicht bestimmen.'));
    navigator.geolocation.getCurrentPosition(p => {
      const near = GEO.plz.map(x => [dist([p.coords.latitude, p.coords.longitude], [x[1], x[2]]), x]).sort((a, b) => a[0] - b[0])[0];
      if (!near || near[0] > 15000) return toast(tl('Du bist gerade nicht in Hamburg.'));
      W.place.name = $('#plName').value; W.place.plz = near[1][0];
      if (W.place.point) W.place.point = { lat: p.coords.latitude, lon: p.coords.longitude }; // the point follows when it is in use
      renderPanel(); toast(`${tl('Postleitzahl:')} ${near[1][0]} ${near[1][3]}`);
    }, () => toast(tl('Standort nicht verfügbar. Bitte im Browser erlauben.')), { timeout: 10000, maximumAge: 300000 });
  }
  else if (d.plsym) { keepPlace(); W.place.icon = d.plsym; renderPanel(); }
  else if (d.plpoint) { keepPlace(); const g = plzAt(W.place.plz), c = g ? [g[1], g[2]] : state.me || [map.getCenter().lat, map.getCenter().lng]; W.place.point = { lat: c[0], lon: c[1] }; renderPanel(); }
  else if (d.plpointx) { keepPlace(); W.place.point = null; renderPanel(); }
  else if (d.plsave) savePlace();
  else if (d.pldel) { if (!confirm(tl('Diesen Ort löschen?'))) return; const wasDef = W.place.def; store.places = store.places.filter(p => p.id !== W.place.id); if (wasDef) { const n = store.places.find(p => p.mine !== false); if (n) n.def = true; } W.place = null; save(); back(); refresh(); }
  else if (d.fit) { const D = W.fitDraft; D.tags.has(d.fit) ? D.tags.delete(d.fit) : D.tags.add(d.fit); renderPanel(); }
  else if (d.fitsave) {
    const D = W.fitDraft;
    if (D.tags.size && !$('#fitOk')?.checked) return toast(tl('Bitte stimme zu, damit Djuu die Angaben speichern darf. Oder lass alles leer.'));
    store.fit = D.tags.size ? { tags: [...D.tags], at: Date.now() } : null; W.fitDraft = null; save(); toast(D.tags.size ? tl('Gespeichert. Nur auf diesem Gerät.') : tl('Nichts gespeichert.')); back();
  }
  else if (d.fitclear) { store.fit = null; W.fitDraft = null; save(); toast(tl('Gelöscht.')); renderPanel(); }
  else if (d.savedtab) { W.savedTab = d.savedtab; renderPanel(); }
  else if (d.savedwho != null && 'savedwho' in d) { W.savedWho = d.savedwho; renderPanel(); }
  else if (d.remind) { W.remind = W.remind === d.remind ? null : d.remind; renderPanel(); }
  else if (d.remindat) { const [id, at] = d.remindat.split('|'); downloadIcs([OFFER_BY_ID.get(id)], 'djuu-erinnerung.ics', at); W.remind = null; renderPanel(); }
  else if (d.setlang) { store.lang = d.setlang; save(); location.reload(); }
});
// "Speichern" on a person's or child's page: takes what is in the fields (also when a field still has the focus), then back
function saveLooksPage() {
  for (const el of document.querySelectorAll('#panelBody input[data-adult][data-k], #panelBody input[data-kid][data-k]')) {
    const x = el.dataset.adult != null ? store.profile.adults[+el.dataset.adult] : store.profile.kids[+el.dataset.kid], v = el.value.trim();
    if (!x || (el.dataset.k === 'name' && !v)) continue;
    x[el.dataset.k] = v;
  }
  save(); if (typeof renderTop === 'function') renderTop(); back(); toast(tl('Gespeichert.'));
}
// the photo sheet for the Wir, my own entry (first step) or a person, child or dog
function openLooksPhoto(key) {
  const [kind, id] = key.split('|');
  if (kind === 'wir') {
    return photoSheet({ title: tl('Foto des Wir'), hint: tl('Alle im Wir sehen es'), avatar: wirAvatar('md'), hasPhoto: !!store.wirPhoto,
      onPhoto: url => setWirLooks({ photo: url }), onRemove: () => setWirLooks({ photo: '' }) });
  }
  if (kind === 'new') { // a child or dog on the add page, before it is saved
    const A = W.add, dog = A.grp === 'dog';
    return photoSheet({ title: tl('Foto hinzufügen'), hint: tl('Nur die Familie sieht es'), avatar: dog ? dogAv({ ...A, color: A.color || '#FFD166' }, 'md') : avatarHtml({ name: A.name || '?', color: A.color || freeColor(), photo: A.photo }, 'md'),
      hasPhoto: !!A.photo, onPhoto: url => { keepAdd(); A.photo = url; renderPanel(); }, onRemove: () => { keepAdd(); A.photo = ''; renderPanel(); } });
  }
  const x = kind === 'me' ? ensureMe() : kind === 'dog' ? dogs().find(y => y.id === id) : adultById(id) || kidById(id);
  if (!x) return;
  const name = kind === 'dog' ? dogName(x) : x.name || '';
  const av = kind === 'dog' ? dogAv(x, 'md') : avatarHtml(members().find(y => y.id === x.id) || { ...x, color: x.color || MEMBER_COLORS[0] }, 'md');
  photoSheet({ title: kind === 'me' ? tl('Dein Foto') : tl('Foto von {name}', { name }), hint: kind === 'kid' || kind === 'dog' ? tl('Nur die Familie sieht es') : tl('Alle im Wir sehen es'),
    avatar: av, hasPhoto: !!x.photo, selfie: kind === 'me' || x.id === meId(),
    onPhoto: url => { x.photo = url; save(); renderPanel(); }, onRemove: () => { x.photo = ''; save(); renderPanel(); } });
}
// photo and name of the Wir live on the server (only the admin may change them)
async function setWirLooks(body) {
  try { await api('PATCH', `/api/collections/families/records/${auth.family}`, body); }
  catch (e) { return toast(!e.status ? tl('Keine Verbindung. Bitte später noch einmal.') : [400, 403, 404].includes(e.status) ? tl('Nur der Admin kann das ändern.') : tl('Das hat nicht geklappt.')); }
  if ('photo' in body) store.wirPhoto = body.photo;
  if ('name' in body) { auth.familyName = body.name; writeJson(AUTH_KEY, auth); }
  save(); renderPanel();
}

// the add page: what was typed so far, kept when the page is drawn again
function keepAdd() {
  const A = W.add, v = s => $(s) ? $(s).value.trim() : undefined;
  for (const [k, s] of [['name', '#addName'], ['size', '#addSize'], ['shoe', '#addShoe'], ['school', '#addSchool']]) { const x = v(s); if (x !== undefined) A[k] = x; }
  if ($('#addMore')) A.more = $('#addMore').open;
}
// the first colour nobody in the Wir has yet (as members() would give a person without one)
const freeColor = () => { const used = new Set(members().map(m => m.color)); return MEMBER_COLORS.find(c => !used.has(c)) || MEMBER_COLORS[0]; };
// the person using this phone: created on the first step if there is none yet
function ensureMe() {
  let me = meAdult();
  if (!me) { me = { id: pbId(), name: '', work: '', grp: 'family', perms: { ...DEFAULT_PERMS.family }, admin: true }; store.profile.adults.unshift(me); store.profile.me = me.id; }
  return me;
}
document.addEventListener('submit', e => {
  if (e.target.id !== 'wirNameForm') return;
  e.preventDefault();
  const n = $('#wirNameIn').value.trim();
  setWirLooks({ name: n.slice(0, 60) || 'Wir' }).then(() => back());
});
document.addEventListener('input', e => {
  if (e.target.id !== 'onbName') return;
  const box = $('#onbAv .av:not(.ring)');
  if (box) box.textContent = (e.target.value.trim() || '?').slice(0, 1).toUpperCase();
  ensureMe().name = e.target.value.trim(); // the person exists from the first letter on, so tapping a role or colour keeps the name
});
document.addEventListener('change', e => {
  const el = e.target, d = el.dataset;
  if (d.savedsort) { store.savedSort = { ...store.savedSort, [d.savedsort]: el.value }; save(); renderPanel(); return; }
  if (d.onbrole) { ensureMe().role = el.value; save(); return; }
  if (d.addrole) { W.add.role = el.value; return; }
  if (d.prole) { const a = adultById(view().id); if (a) { a.role = el.value; save(); } return; }
  if (d.joinrole) { W.joinRole = el.value; return; }
  if (d.perm) {
    const [id, area] = d.perm.split('|');
    if (id === 'new') { W.add.perms[area] = el.value; return; }
    setAccess(id, { perms: { [PERM_KEY[area]]: el.value } });
  }
  else if (d.adduntil) { W.add.name = $('#addName')?.value.trim() ?? W.add.name; W.add.until = el.checked ? ymd(addDays(today0(), 14)) : ''; renderPanel(); }
  else if (d.addadmin) { W.add.name = $('#addName')?.value.trim() ?? W.add.name; W.add.admin = el.checked; renderPanel(); }
  else if (el.id === 'addUntil') W.add.until = el.value;
  else if (d.puntil) setAccess(d.puntil, { until: el.checked ? ymd(addDays(today0(), 14)) : '' });
  else if (d.puntildate) setAccess(d.puntildate, { until: el.value });
  else if (d.padmin) { if (el.checked || confirm(d.padmin === meId() ? tl('Deine Admin-Rechte wirklich abgeben?') : tl('Admin-Rechte wirklich wegnehmen?'))) setAccess(d.padmin, { admin: el.checked }); else el.checked = true; }
  else if (d.dogname != null) { const x = dogs()[+d.dogname]; if (x) { x.name = el.value.trim(); save(); } }
  else if (d.plshare) { W.place.shared = el.value !== 'me'; W.place.helpers = el.value === 'all'; keepPlace(); renderPanel(); }
  else if (d.pldef) W.place.def = el.checked;
  else if (d.birth) {
    const [key, part] = d.birth.split('|'), k = key === 'new' ? W.add : store.profile.kids[+key];
    if (key === 'new') keepAdd();
    if (k && setBirth(k, part, el.value) && key !== 'new') { save(); renderTop(); }
    renderPanel();
  }
  else if (el.id === 'plName' && W.place) W.place.name = el.value.trim();
  else if (el.id === 'plPlz' && W.place) W.place.plz = el.value.trim();
  else if (el.id === 'plAddr' && W.place) W.place.address = el.value.trim();
});
// ---------- Account pages: guest, register, confirm e-mail, sign in, passwords, invite ----------
const hasToken = () => typeof auth !== 'undefined' && !!auth?.token;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(navigator.userAgent);
const mailAppUrl = () => isIOS() ? 'message://' : isAndroid() ? 'intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.APP_EMAIL;end' : '';
const PW_MAX = 64;
const pwField = (id, label, auto, extra = '') => `<div class="field"><label for="${id}">${label}</label><div class="pwbox"><input id="${id}" type="password" autocomplete="${auto}" minlength="8" required${extra}>
  <button type="button" class="pweye" data-pweye="${id}" aria-label="${tl('Passwort zeigen')}">${svg('eye')}</button></div></div>`;
const emailField = (id, value = '') => `<div class="field"><label for="${id}">${tl('E-Mail')}</label><input id="${id}" type="email" autocomplete="email" inputmode="email" required value="${esc(value)}" placeholder="anna@beispiel.de"></div>`;
const errHtml = () => W.err ? `<p class="error" role="alert">${W.err}</p>` : '';
const noticeHtml = () => W.notice ? `<p class="okbox" role="status">${svg('check')} ${esc(W.notice)}</p>` : '';
const consentBox = id => `<label class="consent"><input type="checkbox" id="${id}" required> <span>${tl('Ich akzeptiere die')} <a href="legal.html#agb" target="_blank" rel="noopener"><b>${tl('Nutzungsbedingungen')}</b></a>.</span></label>
  <p class="note">${tl('Wie wir mit deinen Daten umgehen, steht im')} <a href="legal.html#datenschutz" target="_blank" rel="noopener">${tl('Datenschutz')}</a>.</p>`;
const pendingEmail = () => { try { return localStorage.getItem('djuu.pendingEmail') || ''; } catch (e) { return ''; } };

function guestHub() {
  return `<div class="wirhead guest"><span class="av lg ghost">${svg('user')}</span><h2>${tl('Wir')}</h2></div>
    <div class="card hero"><h4>${tl('Konto erstellen')}</h4><p class="text">${tl('Mit E-Mail und Passwort bleiben deine Infos auf allen Geräten und du kannst deine Familie verbinden.')}</p>
      <button type="button" class="btn big primary" data-wir="register">${tl('Registrieren')}</button>
      <button type="button" class="btn big" data-wir="login">${tl('Ich habe schon ein Konto')}</button>
      <button type="button" class="linkbtn plus center" data-wir="guest">${tl('Als Gast weiter')}</button></div>
    <div class="card"><h4 class="cardtitle">${tl('Deine Familie')}</h4><p class="note">${tl('Nach der Anmeldung kannst du Partner:in, Großeltern und andere verbinden und Einkauf und Termine teilen.')}</p></div>
    <div class="card navlist">
      <button type="button" class="navrow" data-lock="people"><span class="navic">${svg('user')}</span><span class="navtx"><b>${tl('Personen')}</b><small>${tl('Personen, Orte, Vorschläge')}</small></span>${svg('next')}</button>
      ${navRow('settings', 'gear', tl('Einstellungen'), tl('Karte, Sprache'))}
      ${navRow('login', 'card', tl('Konto'), tl('Anmelden oder registrieren'))}
      ${navRow('about', 'info', tl('Über Djuu'), tl('Feedback, Rechtliches, Version'))}</div>`;
}
function guestInfoView() {
  const ok = [[tl('Karte, Suche und Termine'), tl('Alle Orte, Kurse und Filter')], [tl('Details und Anmeldung'), tl('Öffnungszeiten, Infos, Kontakt')]];
  const more = [[tl('Einkauf und Besorgungen'), tl('Gemeinsame Listen im Wir')], [tl('Gemerkt'), tl('Orte und Termine speichern')], [tl('Personen einladen'), tl('Einkauf, Besorgungen und Kalender teilen')],
    [tl('Meine Orte und Vorschläge'), tl('Umkreis-Suche, passende Termine')], [tl('Auf allen Geräten'), tl('Nichts geht verloren')]];
  const row = (ic, cls) => ([t, s]) => `<div class="navrow static"><span class="navic ${cls}">${svg(ic)}</span><span class="navtx"><b>${t}</b><small>${s}</small></span></div>`;
  return `${head(tl('Gast'), tl('Du nutzt Djuu ohne Konto'))}
    <div class="card navlist"><h4 class="cardtitle in">${tl('Das geht ohne Konto')}</h4>${ok.map(row('check', 'green')).join('')}</div>
    <div class="card navlist"><h4 class="cardtitle in">${tl('Mit Konto zusätzlich')}</h4>${more.map(row('lock', '')).join('')}</div>
    <div class="stick"><button type="button" class="btn big primary" data-wir="register">${tl('Konto erstellen')}</button><p class="note center">${tl('Kostenlos · nur E-Mail und Passwort')}</p></div>`;
}
function registerView() {
  if (hasToken()) return `${head(tl('Konto erstellen'))}<div class="empty"><b>${tl('Du bist schon angemeldet.')}</b>${esc(auth.email || '')}</div>
    ${auth.family ? '' : `<div class="stick"><button type="button" class="btn big primary" data-lockgo="wir">${tl('Wir anlegen')}</button></div>`}`;
  return `${head(tl('Konto erstellen'), tl('Kostenlos · dauert eine Minute'))}
    <form id="regForm" novalidate>${emailField('regEmail', W.email || '')}${pwField('regPw', tl('Passwort'), 'new-password')}<p class="note">${tl('8 bis 64 Zeichen.')}</p>
      ${consentBox('regOk')}${errHtml()}
      <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Registrieren')}</button></form>
    <p class="note center">${tl('Schon ein Konto?')} <button type="button" class="linkbtn strong" data-wir="login">${tl('Anmelden')}</button></p>
    ${hint(tl('Mehr brauchen wir nicht. Name, Kinder und Orte trägst du später selbst und freiwillig ein.'))}`;
}
function verifyView() {
  const left = Math.max(0, Math.ceil(((W.resendAt || 0) - Date.now()) / 1000)), app = mailAppUrl(), email = W.email || pendingEmail();
  return `${head('', '')}<div class="verify"><span class="bigic">${svg('mail')}</span><h2 class="big">${tl('Bestätige deine E-Mail')}</h2>
      <p class="muted">${tl('Wir haben dir einen Link geschickt an')}</p><p><b>${esc(email)}</b></p>
      <p class="muted small">${tl('Tippe auf den Link in der E-Mail. Erst danach ist dein Konto aktiv. Schau auch im Spam-Ordner nach.')}</p></div>
    ${noticeHtml()}${errHtml()}
    ${app ? `<a class="btn big primary wide" href="${app}">${svg('mail')}${tl('E-Mail-App öffnen')}</a>` : ''}
    <button type="button" class="btn big wide" id="resendBtn" data-resend="1"${left ? ' disabled' : ''}>${tl('Link erneut senden')}</button>
    <p class="note center" id="resendNote">${left ? tl('Du kannst in {n} Sekunden einen neuen Link anfordern.', { n: left }) : tl('Kein Link angekommen? Fordere einen neuen an.')}</p>
    <p class="center"><button type="button" class="linkbtn strong" data-wir="register">${tl('Falsche Adresse? E-Mail ändern')}</button></p>
    ${W.pw ? `<p class="note center">${tl('Sobald du bestätigt hast, geht es hier automatisch weiter.')}</p>` : `<p class="center"><button type="button" class="linkbtn strong" data-wir="login">${tl('Schon bestätigt? Anmelden')}</button></p>`}`;
}
function loginView() {
  const O = W.otherUser;
  return `${head(tl('Anmelden'))}${noticeHtml()}${auth?.ended ? `<p class="hintbox">${tl('Bitte melde dich neu an.')} ${unsentCount() ? tl('Noch nicht gesendete Änderungen: {n}. Sie werden danach gesendet.', { n: unsentCount() }) : ''}</p>` : ''}
    ${O ? `<div class="warnbox choice"><p>${O.other ? tl('Auf diesem Gerät sind noch Daten von {email}.', { email: esc(O.other) }) : tl('Auf diesem Gerät sind noch Daten von einem anderen Konto.')}${O.n ? ' ' + tl('Noch nicht gesendete Änderungen: {n}.', { n: O.n }) : ''} ${tl('Wenn du dich mit diesem Konto anmeldest, werden sie von diesem Gerät gelöscht.')}</p>
      <div class="twobtns"><button type="button" class="btn danger" data-signdiscard="1"${W.busy ? ' disabled' : ''}>${tl('Löschen und anmelden')}</button><button type="button" class="btn" data-signkeep="1">${tl('Abbrechen')}</button></div></div>` : ''}
    <form id="loginForm" novalidate>${emailField('loginEmail', W.email || (auth?.ended ? auth.email : '') || pendingEmail())}${pwField('loginPw', tl('Passwort'), 'current-password')}
      <p><button type="button" class="linkbtn strong" data-wir="forgot">${tl('Passwort vergessen?')}</button></p>${errHtml()}
      ${W.unverified ? `<p class="note">${tl('Noch nicht bestätigt?')} <button type="button" class="linkbtn strong" data-resend="login">${tl('Bestätigungslink erneut senden')}</button></p>` : ''}
      <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Anmelden')}</button></form>
    <p class="note center">${tl('Neu hier?')} <button type="button" class="linkbtn strong" data-wir="register">${tl('Konto erstellen')}</button></p>`;
}
// the e-mail address inside a link's token (the token is a signed JWT; only read here, never trusted)
function emailFromToken(t) {
  try { const p = JSON.parse(decodeURIComponent(escape(atob(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); return typeof p.email === 'string' ? p.email : ''; } catch (e) { return ''; }
}
function verifyFailView() {
  return `${head(tl('E-Mail bestätigen'))}<div class="verify"><span class="bigic">${svg('mail')}</span><h2 class="big">${tl('Der Link ist abgelaufen')}</h2>
      <p class="muted">${tl('Oder er wurde schon benutzt. Wir schicken dir gern einen neuen.')}</p></div>
    <form id="verifyFailForm" novalidate>${emailField('vfEmail', W.email || pendingEmail())}${noticeHtml()}${errHtml()}
      <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Neuen Link senden')}</button></form>
    <p class="center"><button type="button" class="linkbtn strong" data-wir="login">${tl('Schon bestätigt? Anmelden')}</button></p>`;
}
function forgotView() {
  return `${head(tl('Passwort vergessen?'))}<p class="text">${tl('Gib deine E-Mail ein. Wir schicken dir einen Link, mit dem du ein neues Passwort wählst.')}</p>
    <form id="forgotForm" novalidate>${emailField('forgotEmail', W.email || pendingEmail())}${noticeHtml()}${errHtml()}
      <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Link senden')}</button></form>`;
}
function newPwView() {
  return `${head(tl('Neues Passwort'))}<form id="newpwForm" novalidate>${pwField('newPw', tl('Neues Passwort'), 'new-password')}<p class="note">${tl('8 bis 64 Zeichen.')}</p>${errHtml()}
    <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Speichern')}</button></form>`;
}
const peopleDots = list => `<div class="avrow center">${(list || []).slice(0, 6).map((l, i) => `<span class="av" style="--c:${MEMBER_COLORS[i % MEMBER_COLORS.length]}">${esc(l)}</span>`).join('')}</div>`;
function inviteView() {
  const I = W.inviteInfo;
  if (!I) { loadInviteInfo(); return `${head('')}<div class="empty"><b>${tl('Einladung wird geladen …')}</b></div>`; }
  if (I.error) return `${head(tl('Einladung'))}<div class="empty"><b>${esc(I.error)}</b>${tl('Bitte die Person, dir einen neuen Link zu schicken.')}</div><button type="button" class="btn wide" data-invitedrop="1">${tl('Schließen')}</button>`;
  return `<div class="invitehead">${peopleDots(I.people)}<h2 class="big center">${I.inviter ? tl('{name} lädt dich ins Wir ein', { name: esc(I.inviter) }) : tl('Du wurdest in ein Wir eingeladen')}</h2>
      <p class="muted center">${tl('Zusammen seht ihr Einkauf, Besorgungen und Kalender. Du bekommst deinen eigenen Zugang.')}</p></div>
    <form id="inviteForm" novalidate>${emailField('invEmail', W.email || '')}${pwField('invPw', tl('Passwort'), 'new-password')}<p class="note">${tl('8 bis 64 Zeichen.')}</p>
      ${consentBox('invOk')}${errHtml()}
      <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Konto erstellen und beitreten')}</button></form>
    <p class="note center">${tl('Schon ein Konto?')} <button type="button" class="linkbtn strong" data-wir="login">${tl('Anmelden und beitreten')}</button></p>
    <p class="center"><button type="button" class="linkbtn" data-invitedrop="1">${tl('Nein danke')}</button></p>`;
}
async function loadInviteInfo() {
  if (W.inviteLoading || !SY.invite) return;
  W.inviteLoading = true;
  try { W.inviteInfo = await inviteInfo(SY.invite); } catch (e) { W.inviteInfo = { error: e.status === 404 ? (e.data?.message || tl('Diese Einladung gibt es nicht mehr.')) : tl('Keine Verbindung. Bitte später noch einmal.') }; }
  W.inviteLoading = false; renderPanel();
}
const ROLES_JOIN = [tl('Elternteil'), tl('Oma / Opa'), tl('Tante / Onkel'), tl('Babysitter:in'), tl('Anderes …')];
function joinView() {
  const I = W.inviteInfo;
  if (!I) loadInviteInfo();
  return `${peopleDots(I?.people)}<h2 class="big">${I?.inviter ? tl('Du trittst dem Wir von {name} bei', { name: esc(I.inviter) }) : tl('Du trittst dem Wir bei')}</h2>
    <p class="muted text">${I?.admin ? `${tl('Du wirst Admin, mit den gleichen Rechten wie die anderen Admins.')} ` : ''}${tl('Wie sollen wir dich nennen?')}</p>
    <form id="joinForm" novalidate><div class="field"><label for="joinName">${tl('Vorname oder Spitzname')}</label><input id="joinName" maxlength="30" autocomplete="given-name" required value="${esc(W.joinName || '')}"></div>
      <div class="field"><label>${tl('Deine Rolle')} <small class="muted">${tl('Freiwillig')}</small></label>${roleSelect(ROLES_JOIN, W.joinRole, 'data-joinrole', tl('Deine Rolle'))}</div>${errHtml()}
      <div class="stick"><button type="submit" class="btn big primary"${W.busy ? ' disabled' : ''}>${tl('Beitreten')}</button></div></form>`;
}
function accountSignedIn() {
  const n = unsentCount();
  return `${head(tl('Konto'))}
    <div class="card navlist acct"><div class="acctrow"><span class="navtx"><small>${tl('E-Mail')}</small><b>${esc(auth.email)}</b></span><span class="pill green">${tl('Bestätigt')}</span></div>
      <button type="button" class="navrow" data-wir="emailchange"><span class="navic">${svg('mail')}</span><span class="navtx"><b>${tl('E-Mail ändern')}</b></span>${svg('next')}</button>
      <button type="button" class="navrow" data-wir="pwchange"><span class="navic">${svg('gear')}</span><span class="navtx"><b>${tl('Passwort ändern')}</b></span>${svg('next')}</button></div>
    ${auth.family ? `<p class="note">${SY.online ? `<span class="syok">●</span> ${tl('Verbunden mit')} ${esc(ownWirName() || tl('eurem Wir'))}` : `<span class="syoff">●</span> ${tl('Offline, Änderungen werden nachgereicht')}`}${n ? ` · ${tl('{n} noch nicht gesendet', { n })}` : ''}</p>` : ''}
    <div class="card navlist"><button type="button" class="navrow" data-mydata="1"${W.busy ? ' disabled' : ''}><span class="navic">${svg('share')}</span><span class="navtx"><b>${tl('Meine Daten herunterladen')}</b><small>${tl('Alles, was Djuu über dich speichert, als Datei')}</small></span></button></div>
    ${typeof commIsMod === 'function' && commIsMod() ? `<div class="card navlist"><a class="navrow" href="mod.html"><span class="navic">${svg('check')}</span><span class="navtx"><b>${tl('Beiträge prüfen')}</b><small>${tl('Ergänzungen, neue Orte und Bewertungen freigeben')}</small></span></a></div>` : ''}
    <button type="button" class="btn big wide" data-sylogout="1">${tl('Abmelden')}</button>
    <p class="center"><button type="button" class="linkbtn" data-logoutall="1">${tl('Auf allen anderen Geräten abmelden')}</button></p>
    ${auth.family && canLeave() ? `<p class="center"><button type="button" class="linkbtn" data-leavewir="1">${tl('Wir verlassen')}</button></p>` : ''}
    <p class="center"><button type="button" class="linkbtn danger" data-wir="delete">${tl('Konto löschen')}</button></p>`;
}
// leaving keeps the account; the last admin cannot leave (first make someone else admin, or delete the Wir with the account)
const canLeave = () => !isAdmin() || store.profile.adults.some(a => a.admin && a.account && a.id !== auth?.member);
function pwChangeView() {
  return `${head(tl('Passwort ändern'))}<form id="pwForm" novalidate>${pwField('pwOld', tl('Aktuelles Passwort'), 'current-password')}${pwField('pwNew', tl('Neues Passwort'), 'new-password')}
    <p class="note">${tl('8 bis 64 Zeichen. Andere Geräte musst du danach neu anmelden.')}</p>${errHtml()}
    <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Speichern')}</button></form>`;
}
function emailChangeView() {
  return `${head(tl('E-Mail ändern'))}${noticeHtml()}<form id="emailForm" novalidate>${emailField('emNew')}${pwField('emPw', tl('Dein Passwort'), 'current-password')}
    <p class="note">${tl('Wir schicken einen Link an die neue Adresse. Erst wenn du ihn öffnest, gilt sie.')}</p>${errHtml()}
    <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Link senden')}</button></form>`;
}
function emailConfirmView() {
  return `${head(tl('Neue E-Mail bestätigen'))}<p class="text">${tl('Gib zur Sicherheit dein Passwort ein.')}</p>
    <form id="emailConfirmForm" novalidate>${pwField('ecPw', tl('Passwort'), 'current-password')}${errHtml()}
    <button type="submit" class="btn big primary wide"${W.busy ? ' disabled' : ''}>${tl('Bestätigen')}</button></form>`;
}
function deleteView() {
  const me = meAdult(), others = members().filter(m => m.id !== auth?.member);
  const otherAdmin = store.profile.adults.some(a => a.admin && a.account && a.id !== auth?.member);
  // the Wir goes only with its last admin; everyone else leaves it, and what they entered stays for the others
  const text = !auth?.family || !others.length ? tl('Dein Konto und alle deine Daten werden gelöscht. Das lässt sich nicht rückgängig machen.')
    : me?.admin && !otherAdmin
      ? tl('Du bist der letzte Admin: das ganze Wir wird gelöscht für {names}, mit Einkauf, Listen, Besorgungen, Kalender, Notfall-Infos, Gemerktem und Orten. Das lässt sich nicht rückgängig machen.', { names: others.map(m => m.name).join(', ') })
      : tl('Dein Konto wird gelöscht. Du verlässt das Wir; eure gemeinsamen Einträge bleiben. Das lässt sich nicht rückgängig machen.');
  return `${head(tl('Konto löschen'))}<p class="warnbox">${svg('info')} ${esc(text)}</p>
    <form id="delForm" novalidate>${pwField('delPw', tl('Passwort zur Bestätigung'), 'current-password')}${errHtml()}
      <button type="submit" class="btn big wide danger"${W.busy ? ' disabled' : ''}>${tl('Konto endgültig löschen')}</button></form>
    <button type="button" class="btn ghost wide" data-back="1">${tl('Abbrechen')}</button>`;
}

// the sheet a guest sees on a locked feature; after signing in the action continues
const LOCKS = {
  merken: ['heart', tl('Zum Merken brauchst du ein Konto'), tl('Dann findest du deine Lieblingsorte und Termine auf jedem Gerät wieder.')],
  people: ['user', tl('Dafür brauchst du ein Konto'), tl('Mit Konto verbindest du deine Familie, trägst eure Orte ein und bekommst passende Vorschläge.')],
};
function lockSheet(kind) {
  document.getElementById('lock')?.remove();
  const noWir = hasToken() && !auth?.family; // signed in, but no Wir yet: the next step is the Wir, not an account
  const [ic, title, text] = noWir ? [kind === 'merken' ? 'heart' : 'user', tl('Dafür braucht ihr ein Wir'), tl('Leg euer Wir an, dann merkt ihr Orte und Termine gemeinsam und findet sie auf jedem Gerät wieder.')] : LOCKS[kind] || LOCKS.people;
  const el = document.createElement('div');
  el.id = 'lock'; el.className = 'lockwrap';
  el.innerHTML = `<div class="lockbg" data-lockclose="1"></div><div class="locksheet" role="dialog" aria-modal="true" aria-labelledby="lockT"><i class="lockgrip"></i>
    <span class="bigic">${svg(ic)}</span><h3 id="lockT">${title}</h3><p class="muted">${text}</p>
    ${noWir ? `<button type="button" class="btn big primary wide" data-lockgo="wir">${tl('Wir anlegen')}</button>` : `<button type="button" class="btn big primary wide" data-lockgo="register">${tl('Konto erstellen')}</button>
    <button type="button" class="btn big wide" data-lockgo="login">${tl('Anmelden')}</button>`}
    <button type="button" class="linkbtn center" data-lockclose="1">${tl('Später')}</button></div>`;
  document.body.appendChild(el);
  el.querySelector('[data-lockgo]').focus();
}
const closeLock = () => document.getElementById('lock')?.remove();
function openWir(page) { closeLock(); stack = [{ type: 'list' }]; go({ type: 'me' }, 'full'); setTab('me'); if (page) go({ type: 'wir', page }); }
// after signing in: join the Wir from the invite, or create one (first step), or straight into the Wir
function afterSignIn() {
  W.err = ''; W.notice = ''; W.pw = null; W.unverified = false;
  if (!auth.family) store.onboarded = false; else store.onboarded = true;
  W.onb = 1; save();
  openWir(!auth.family && SY.invite ? 'join' : null);
  runPending();
}
function runPending() {
  const P = W.pendingAction;
  if (!P || !auth?.family) return;
  W.pendingAction = null;
  if (P.offer && !isSaved(P.offer) && OFFER_BY_ID.get(P.offer)) toggleSaved(P.offer);
  if (P.place && !store.favorites.includes(P.place)) { store.favorites.push(P.place); store.favBy[P.place] = meId(); save(); toast(tl('Gemerkt. Du findest es unter „Gemerkt“.')); }
}
// friendly words for what the server says
// error codes of the Djuu routes (server field "code"); see NOTES for the list agreed with the server
const ROUTE_ERRORS = () => ({
  name_required: tl('Bitte gib deinen Namen an.'), already_member: tl('Du bist schon in einem Wir.'), not_member: tl('Du bist in keinem Wir.'),
  admin_only: tl('Das kann nur der Admin.'), invite_limit: tl('Es gibt schon 20 offene Einladungen. Bitte warte, bis welche benutzt oder abgelaufen sind.'),
  invite_invalid: tl('Diese Einladung gibt es nicht oder sie wurde schon benutzt.'), invite_expired: tl('Diese Einladung ist abgelaufen. Bitte um eine neue.'),
  no_calendar_access: tl('Kein Zugriff auf den Kalender.'), calendar_not_found: tl('Diesen Kalender gibt es nicht mehr.'), member_not_found: tl('Diese Person gibt es nicht mehr.'),
  kid_no_access: tl('Kinder haben keinen Zugang.'), admin_not_helper: tl('Ein Admin gehört immer zur Familie.'),
  admin_needs_account: tl('Admin kann nur ein Erwachsener aus der Familie mit eigenem Zugang sein.'), last_admin: tl('Es muss immer mindestens einen Admin geben.'),
  cannot_remove_self: tl('Du kannst dich nicht selbst entfernen. Dafür gibt es „Wir verlassen“ unter Konto.'), wrong_password: tl('Das Passwort stimmt nicht.'),
  too_many_attempts: tl('Zu viele falsche Versuche. Bitte warte eine Viertelstunde.'), upstream: tl('Die KI-Suche ist gerade nicht erreichbar.'),
  limit_reached: tl('Das Limit für diesen Bereich ist erreicht.'), invalid_date: tl('Ungültiges Datum.'), entry_not_found: tl('Diesen Eintrag gibt es nicht mehr.'),
  founder: tl('Die Person, die das Wir angelegt hat, kann nicht entfernt werden.'), admin_equal: tl('Admins sind gleichberechtigt. Admin-Rechte abgeben oder das Wir verlassen kann nur die Person selbst.'), founder_only: tl('Das kann nur die Person, die das Wir angelegt hat.'),
  not_allowed: tl('Dazu fehlt dir die Berechtigung.'),
  founder_needs_admin: tl('Übergeben geht nur an einen Admin mit eigenem Zugang.'), already_founder: tl('Das Wir gehört schon dir.'),
  invite_revoked: tl('Diese Einladung wurde zurückgezogen. Bitte um eine neue.'), invite_not_found: tl('Diese Einladung gibt es nicht mehr.'),
});
// German texts from the server are shown as they are; English technical messages never reach the page
const looksGerman = m => /[äöüß]|\b(bitte|nicht|kein|keine|ist|der|die|das|du|dein|deine)\b/i.test(m);
function accountError(e, kind) {
  if (!e.status) return tl('Keine Verbindung. Bitte später noch einmal.');
  const code = e.code || e.data?.code || e.data?.data?.code, known = code && ROUTE_ERRORS()[code];
  if (e.status === 429) return known || tl('Zu viele Versuche. Bitte warte kurz.');
  if (known) return known;
  // signing in with the right password before the e-mail is confirmed
  if (kind === 'login' && e.status === 403) return tl('Deine E-Mail ist noch nicht bestätigt. Tippe auf den Link in der E-Mail, die wir dir geschickt haben.');
  const f = e.data?.data || {};
  if (f.email?.code === 'validation_not_unique' || f.newEmail?.code === 'validation_not_unique' || f.newEmail?.code === 'validation_record_email_exists') return tl('Diese E-Mail hat schon ein Konto. Melde dich an.');
  if (f.newEmail) return f.newEmail.code === 'validation_same_email' ? tl('Das ist schon deine E-Mail.') : tl('Bitte eine gültige E-Mail eingeben.');
  if (f.email) return tl('Bitte eine gültige E-Mail eingeben.');
  if (f.oldPassword || (kind === 'pw' && f.password && /old/i.test(f.password.message || ''))) return tl('Das aktuelle Passwort stimmt nicht.');
  if (f.password || f.passwordConfirm) return /max|long|less/i.test((f.password || f.passwordConfirm).code + (f.password || f.passwordConfirm).message) ? tl('Das Passwort darf höchstens 64 Zeichen haben.') : tl('Das Passwort braucht mindestens 8 Zeichen.');
  if (f.token) return tl('Der Link ist abgelaufen oder wurde schon benutzt. Fordere einen neuen an.');
  if (kind === 'login') return tl('E-Mail oder Passwort stimmt nicht.');
  if (kind === 'check') return tl('Das Passwort stimmt nicht.');
  const m = String(e.data?.message || '');
  return m && looksGerman(m) ? esc(m) : tl('Das hat nicht geklappt. Bitte versuch es noch einmal.');
}
// re-render the page but keep what was typed (password, consent box) after an error
function renderKeep() {
  const vals = [...document.querySelectorAll('#panelBody input[id]')].map(i => [i.id, i.type === 'checkbox' ? i.checked : i.value]);
  renderPanel();
  for (const [id, v] of vals) { const i = document.getElementById(id); if (!i) continue; if (i.type === 'checkbox') i.checked = v; else if (!i.value) i.value = v; }
}
const pwTooLong = pw => pw.length > PW_MAX;
async function busy(fn) { W.busy = true; W.err = ''; renderKeep(); try { await fn(); } finally { W.busy = false; renderKeep(); } }
const val = id => ($('#' + id)?.value || '').trim();

document.addEventListener('submit', async e => {
  const id = e.target.id;
  if (!['regForm', 'loginForm', 'forgotForm', 'newpwForm', 'inviteForm', 'joinForm', 'pwForm', 'emailForm', 'emailConfirmForm', 'delForm', 'verifyFailForm'].includes(id)) return;
  e.preventDefault();
  const fail = msg => { W.err = msg; renderKeep(); };
  if (id === 'regForm' || id === 'inviteForm') {
    const p = id === 'regForm' ? 'reg' : 'inv', email = val(p + 'Email'), pw = $('#' + p + 'Pw').value;
    W.email = email;
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail(tl('Bitte eine gültige E-Mail eingeben.'));
    if (pw.length < 8) return fail(tl('Das Passwort braucht mindestens 8 Zeichen.'));
    if (pwTooLong(pw)) return fail(tl('Das Passwort darf höchstens 64 Zeichen haben.'));
    if (!$('#' + p + 'Ok').checked) return fail(tl('Bitte akzeptiere die Nutzungsbedingungen.'));
    await busy(async () => {
      try { await register(email, pw); W.pw = pw; W.resendAt = Date.now() + 30000; W.notice = ''; stack.pop(); go({ type: 'wir', page: 'verify' }); }
      catch (x) { W.err = accountError(x, 'reg'); }
    });
  }
  else if (id === 'loginForm') {
    const email = val('loginEmail'), pw = $('#loginPw').value;
    W.email = email;
    W.otherUser = null;
    await busy(async () => {
      try { await signIn(email, pw); afterSignIn(); toast(tl('Angemeldet.')); }
      catch (x) {
        if (x.code === 'other_user') { W.otherUser = { other: x.other, n: x.n }; return; }
        W.err = accountError(x, 'login'); W.unverified = x.status === 403;
      }
    });
  }
  else if (id === 'forgotForm') {
    const email = val('forgotEmail'); W.email = email;
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail(tl('Bitte eine gültige E-Mail eingeben.'));
    await busy(async () => { try { await requestReset(email); W.notice = tl('Wenn es ein Konto mit dieser E-Mail gibt, ist der Link unterwegs. Schau auch im Spam-Ordner nach.'); } catch (x) { W.err = accountError(x); } });
  }
  else if (id === 'newpwForm') {
    const pw = $('#newPw').value;
    if (pw.length < 8) return fail(tl('Das Passwort braucht mindestens 8 Zeichen.'));
    if (pwTooLong(pw)) return fail(tl('Das Passwort darf höchstens 64 Zeichen haben.'));
    await busy(async () => {
      try { await confirmReset(W.resetToken, pw); W.resetToken = null; W.notice = tl('Neues Passwort gespeichert. Melde dich jetzt an.'); stack.pop(); go({ type: 'wir', page: 'login' }); }
      catch (x) { W.err = accountError(x); }
    });
  }
  else if (id === 'joinForm') {
    const name = val('joinName');
    W.joinName = name;
    if (!name) return fail(tl('Bitte gib deinen Vornamen oder Spitznamen an.'));
    await busy(async () => {
      try { await joinFamily(SY.invite, name, W.joinRole || ''); store.onboarded = true; save(); W.inviteInfo = null; openWir(); toast(tl('Willkommen in eurem Wir!')); runPending(); }
      catch (x) { W.err = accountError(x); }
    });
  }
  else if (id === 'pwForm') {
    const old = $('#pwOld').value, pw = $('#pwNew').value;
    if (pw.length < 8) return fail(tl('Das Passwort braucht mindestens 8 Zeichen.'));
    if (pwTooLong(pw)) return fail(tl('Das Passwort darf höchstens 64 Zeichen haben.'));
    await busy(async () => { try { await changePassword(old, pw); back(); toast(tl('Passwort geändert.')); } catch (x) { W.err = accountError(x, 'pw'); } });
  }
  else if (id === 'emailForm') {
    const email = val('emNew'), pw = $('#emPw').value;
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail(tl('Bitte eine gültige E-Mail eingeben.'));
    await busy(async () => {
      try { await requestEmailChange(pw, email); W.notice = tl('Link an {email} geschickt. Bis du ihn öffnest, bleibt deine bisherige E-Mail gültig.', { email }); }
      catch (x) { W.err = accountError(x, 'check'); }
    });
  }
  else if (id === 'emailConfirmForm') {
    const pw = $('#ecPw').value;
    await busy(async () => {
      try { await confirmEmailChange(W.emailToken, pw); W.emailToken = null; if (hasToken()) logout(true); W.notice = tl('Neue E-Mail gespeichert. Bitte melde dich damit an.'); stack.pop(); go({ type: 'wir', page: 'login' }); }
      catch (x) { W.err = accountError(x, 'check'); }
    });
  }
  else if (id === 'verifyFailForm') {
    const email = val('vfEmail'); W.email = email;
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail(tl('Bitte eine gültige E-Mail eingeben.'));
    await busy(async () => {
      try { await resendVerification(email); try { localStorage.setItem('djuu.pendingEmail', email); } catch (x) { /* storage blocked */ } W.notice = tl('Neuer Link ist unterwegs. Schau auch im Spam-Ordner nach.'); }
      catch (x) { W.err = accountError(x); }
    });
  }
  else if (id === 'delForm') {
    const pw = $('#delPw').value;
    await busy(async () => {
      try { await deleteAccount(pw); home(); toast(tl('Dein Konto ist gelöscht.')); }
      catch (x) { W.err = x.status === 400 && !x.code ? tl('Das Passwort stimmt nicht.') : accountError(x, 'check'); }
    });
  }
});
// guests: the heart and the places of the Wir need an account
document.addEventListener('click', e => {
  if (auth?.family) return;
  const t = e.target.closest('[data-saveoffer], [data-fav], [data-lock]');
  if (!t) return;
  e.stopImmediatePropagation(); e.preventDefault();
  if (t.dataset.lock) return lockSheet(t.dataset.lock);
  W.pendingAction = t.dataset.saveoffer ? { offer: t.dataset.saveoffer } : { place: t.dataset.fav };
  lockSheet('merken');
}, true);
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.lockclose) { closeLock(); W.pendingAction = null; }
  else if (d.lockgo) openWir(d.lockgo === 'wir' ? null : d.lockgo);
  else if (d.pweye) { const i = $('#' + d.pweye); i.type = i.type === 'password' ? 'text' : 'password'; t.classList.toggle('on', i.type === 'text'); }
  else if (d.resend) {
    const email = d.resend === 'login' ? val('loginEmail') : (W.email || pendingEmail());
    if (!email) return;
    try { await resendVerification(email); W.notice = tl('Neuer Link ist unterwegs.'); W.resendAt = Date.now() + 30000; } catch (x) { W.err = accountError(x); }
    renderPanel();
  }
  else if (d.signdiscard && SY.pendingSignIn) {
    W.busy = true; renderPanel();
    try { await adoptSignIn(SY.pendingSignIn, true); W.otherUser = null; afterSignIn(); toast(tl('Angemeldet.')); }
    catch (x) { W.err = accountError(x, 'login'); }
    W.busy = false; renderPanel();
  }
  else if (d.signkeep) { W.otherUser = null; SY.pendingSignIn = null; renderPanel(); }
  else if (d.leavewir) {
    if (!confirm(tl('Das Wir verlassen? Dein Konto bleibt. Was du gemerkt und eingetragen hast, bleibt für die anderen.'))) return;
    try { await leaveWir(); store.onboarded = false; W.onb = 1; openWir(); } // the Wir page says it (no toast on top)
    catch (x) { toast(x.code === 'last_admin' ? tl('Du bist der einzige Admin. Mach zuerst jemand anderen zum Admin.') : accountError(x)); }
  }
  else if (d.logoutall) {
    if (!confirm(tl('Auf allen anderen Geräten abmelden? Dort musst du dich danach neu anmelden. Hier bleibst du angemeldet.'))) return;
    try { await logoutAll(); toast(tl('Auf allen anderen Geräten abgemeldet.')); renderPanel(); }
    catch (x) { toast(x.status === 404 ? tl('Das geht gerade noch nicht.') : accountError(x)); }
  }
  else if (d.invitedrop) { try { localStorage.removeItem('djuu.join'); } catch (x) { /* storage blocked */ } SY.invite = null; W.inviteInfo = null; home(); }
});
// the confirmation link was opened (maybe in another app): this page notices and continues by itself
setInterval(async () => {
  const v = view();
  if (v.type !== 'wir' || v.page !== 'verify') return;
  const left = Math.max(0, Math.ceil(((W.resendAt || 0) - Date.now()) / 1000)), b = $('#resendBtn'), n = $('#resendNote');
  if (b) b.disabled = !!left;
  if (n) n.textContent = left ? tl('Du kannst in {n} Sekunden einen neuen Link anfordern.', { n: left }) : tl('Kein Link angekommen? Fordere einen neuen an.');
  if (!W.pw || W.trying || document.visibilityState !== 'visible' || (Date.now() / 1000 | 0) % 5) return;
  W.trying = true;
  try { await signIn(W.email || pendingEmail(), W.pw); afterSignIn(); toast(tl('E-Mail bestätigt. Willkommen bei Djuu!')); }
  catch (x) { if (x.code === 'other_user') { W.otherUser = { other: x.other, n: x.n }; W.pw = null; stack.pop(); go({ type: 'wir', page: 'login' }); } /* else: not confirmed yet */ }
  W.trying = false;
}, 1000);
// links from the mails: #verify=, #reset=, #email=; an invite link (sync.js) opens its page
(() => {
  const m = location.hash.match(/^#(verify|reset|email)=([\w.-]+)/);
  if (!m) { if (SY.invite && !auth?.family) { store.welcomed = true; setTimeout(() => { $('#welcome')?.remove(); openWir(hasToken() ? null : 'invite'); }, 900); } return; }
  history.replaceState(null, '', location.pathname);
  store.welcomed = true; save();
  const [, kind, token] = m;
  setTimeout(async () => {
    $('#welcome')?.remove();
    if (kind === 'verify') {
      try { await confirmVerification(token); W.notice = tl('E-Mail bestätigt. Du kannst dich jetzt anmelden.'); }
      catch (e) { W.email = emailFromToken(token) || W.email || ''; W.err = ''; W.notice = ''; return openWir(hasToken() ? null : 'verifyfail'); }
      openWir(hasToken() ? null : 'login');
    } else if (kind === 'reset') { W.resetToken = token; openWir('newpw'); }
    else { W.emailToken = token; openWir('emailconfirm'); }
  }, 900);
})();

openDeepLink();
showWelcome();
