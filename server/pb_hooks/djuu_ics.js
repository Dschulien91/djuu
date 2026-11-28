// iCalendar (RFC 5545) reader for linked calendars (cal_links, see djuu_cal_links.js). Plain functions without PocketBase
// calls, so the tests can feed it text (POST /api/djuu/push/cal-links-test).
// Only start, end, all-day flag, title and place of each occurrence leave this module: descriptions, attendees, organizers
// and every other property are never read into the result.
// Times: UTC ("Z"), TZID (Europe/Berlin and the other EU zones with the EU summer time rule, a few US and fixed zones, UTC,
// "(UTC+01:00) …" names; unknown zones count as Europe/Berlin), floating times (X-WR-TIMEZONE, else Europe/Berlin),
// all-day dates (VALUE=DATE). The VTIMEZONE blocks of the file are not read.
// Repeats: RRULE FREQ DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY (with ordinals like 2MO, -1FR),
// BYMONTHDAY, BYMONTH, BYSETPOS, WKST; RDATE, EXDATE; RECURRENCE-ID overrides; STATUS:CANCELLED is left out.
// parse(text, now) → { ok: true, events: [{ s, e, allDay, title, loc }] } within now −30 … +200 days, sorted by start,
// at most MAX_EVENTS and about MAX_JSON bytes. All-day: s/e 'YYYY-MM-DD' (e = the last day, inclusive); timed: s/e in ms
// since 1970 (UTC). Or { ok: false, reason } with a short German reason for the owner.

const DAY = 864e5, HOUR = 36e5;
const MAX_EVENTS = 1500, MAX_JSON = 300000, BACK_DAYS = 30, AHEAD_DAYS = 200;
const MAX_TEXT = 2200000;   // characters of input (the fetch refuses more than 2 MB before)
const MAX_VEVENTS = 20000;  // VEVENT blocks read from one file
const MAX_STEPS = 400000;   // repeat periods worked through for one file (keeps a hostile file cheap)
const WD = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const pad = (n) => String(n).padStart(2, "0");
const ymd = (w) => { const d = new Date(w); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const dow = (w) => (new Date(w).getUTCDay() + 6) % 7; // 0 = Monday
const dayStart = (w) => w - (((w % DAY) + DAY) % DAY);
const monthLen = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

// ---------- time zones ----------
// std: standard offset in hours; rule: 'eu' (last Sunday of March / October, 01:00 UTC), 'us' (second Sunday of March /
// first Sunday of November, 02:00 local) or none
const Z = (std, rule) => ({ std, rule: rule || "" });
const UTC = Z(0), BERLIN = Z(1, "eu");
const ZONES = {};
const zones = (z, names) => { for (const n of names) ZONES[n.toLowerCase()] = z; };
zones(UTC, ["UTC", "Etc/UTC", "Etc/GMT", "GMT", "Z", "Etc/Universal", "Universal", "Coordinated Universal Time", "UTC Standard Time"]);
zones(Z(0, "eu"), ["Europe/London", "Europe/Dublin", "Europe/Lisbon", "Europe/Guernsey", "Europe/Isle_of_Man", "Europe/Jersey", "Atlantic/Canary",
  "Atlantic/Madeira", "Atlantic/Faroe", "WET", "GMT Standard Time"]);
zones(BERLIN, ["Europe/Berlin", "Europe/Amsterdam", "Europe/Andorra", "Europe/Belgrade", "Europe/Bratislava", "Europe/Brussels", "Europe/Budapest",
  "Europe/Busingen", "Europe/Copenhagen", "Europe/Gibraltar", "Europe/Ljubljana", "Europe/Luxembourg", "Europe/Madrid", "Europe/Malta", "Europe/Monaco",
  "Europe/Oslo", "Europe/Paris", "Europe/Podgorica", "Europe/Prague", "Europe/Rome", "Europe/San_Marino", "Europe/Sarajevo", "Europe/Skopje",
  "Europe/Stockholm", "Europe/Tirane", "Europe/Vaduz", "Europe/Vatican", "Europe/Vienna", "Europe/Warsaw", "Europe/Zagreb", "Europe/Zurich", "CET", "MET",
  "W. Europe Standard Time", "Romance Standard Time", "Central Europe Standard Time", "Central European Standard Time"]);
zones(Z(2, "eu"), ["Europe/Athens", "Europe/Bucharest", "Europe/Helsinki", "Europe/Kiev", "Europe/Kyiv", "Europe/Riga", "Europe/Sofia", "Europe/Tallinn",
  "Europe/Vilnius", "Europe/Mariehamn", "Asia/Nicosia", "EET", "GTB Standard Time", "FLE Standard Time", "E. Europe Standard Time"]);
zones(Z(3), ["Europe/Istanbul", "Europe/Moscow", "Europe/Minsk", "Turkey Standard Time", "Russian Standard Time"]);
zones(Z(-5, "us"), ["America/New_York", "America/Detroit", "America/Toronto", "US/Eastern", "Eastern Standard Time"]);
zones(Z(-6, "us"), ["America/Chicago", "US/Central", "Central Standard Time"]);
zones(Z(-7, "us"), ["America/Denver", "US/Mountain", "Mountain Standard Time"]);
zones(Z(-7), ["America/Phoenix", "US Mountain Standard Time"]);
zones(Z(-8, "us"), ["America/Los_Angeles", "America/Vancouver", "US/Pacific", "Pacific Standard Time"]);
zones(Z(4), ["Asia/Dubai", "Arabian Standard Time"]);
zones(Z(5.5), ["Asia/Kolkata", "Asia/Calcutta", "India Standard Time"]);
zones(Z(8), ["Asia/Shanghai", "Asia/Singapore", "Asia/Hong_Kong", "China Standard Time"]);
zones(Z(9), ["Asia/Tokyo", "Tokyo Standard Time"]);
function zoneOf(tzid) {
  const s = String(tzid || "").replace(/^"|"$/g, "").trim();
  if (!s) return BERLIN;
  const hit = ZONES[s.toLowerCase()];
  if (hit) return hit;
  // "/mozilla.org/20050126_1/Europe/Berlin" and similar prefixes
  const tail = /([A-Za-z_]+\/[A-Za-z_]+)$/.exec(s);
  if (tail && ZONES[tail[1].toLowerCase()]) return ZONES[tail[1].toLowerCase()];
  // Outlook style "(UTC+01:00) Amsterdam, Berlin, …"
  const off = /^\(?(?:UTC|GMT)\s*([+-])(\d{1,2}):?(\d{2})?\)?/i.exec(s);
  if (off) {
    const h = (off[1] === "-" ? -1 : 1) * (+off[2] + (+off[3] || 0) / 60);
    if (h === 0) return /dublin|london|lisbon|edinburgh/i.test(s) ? ZONES["europe/london"] : UTC;
    if (h === 1) return BERLIN;
    if (h === 2 && /athens|helsinki|kyiv|kiev|riga|sofia|tallinn|vilnius|bucharest/i.test(s)) return ZONES["europe/athens"];
    return Z(h);
  }
  return BERLIN; // unknown names: most calendars here are in Hamburg
}
function lastSunday(y, m) { const d = new Date(Date.UTC(y, m + 1, 0)); return Date.UTC(y, m, d.getUTCDate() - d.getUTCDay()); }
function nthSunday(y, m, n) { const first = new Date(Date.UTC(y, m, 1)).getUTCDay(); return Date.UTC(y, m, 1 + ((7 - first) % 7) + (n - 1) * 7); }
// the zone's offset (ms) at a moment (UTC ms)
function offsetAt(z, utc) {
  let off = z.std * HOUR;
  if (!z.rule) return off;
  const y = new Date(utc).getUTCFullYear();
  if (z.rule === "eu") { if (utc >= lastSunday(y, 2) + HOUR && utc < lastSunday(y, 9) + HOUR) off += HOUR; }
  else if (z.rule === "us") { if (utc >= nthSunday(y, 2, 2) + 2 * HOUR - z.std * HOUR && utc < nthSunday(y, 10, 1) + 2 * HOUR - (z.std + 1) * HOUR) off += HOUR; }
  return off;
}
// wall clock (its fields read as UTC) → moment, and back
const toUtc = (z, wall) => wall - offsetAt(z, wall - z.std * HOUR);
const toWall = (z, utc) => utc + offsetAt(z, utc);

// ---------- lines and properties ----------
function unfold(text) {
  const raw = String(text).replace(/\r\n?/g, "\n").split("\n"), out = [];
  for (const l of raw) {
    if ((l[0] === " " || l[0] === "\t") && out.length) out[out.length - 1] += l.slice(1);
    else if (l) out.push(l);
  }
  return out;
}
// NAME;PARAM=VALUE;PARAM="quoted:value":VALUE → { name, params, value }
function prop(line) {
  let q = false, colon = -1;
  const semis = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (!q && c === ";") semis.push(i);
    else if (!q && c === ":") { colon = i; break; }
  }
  if (colon <= 0) return null;
  const cut = [0].concat(semis.map((i) => i + 1));
  const ends = semis.concat([colon]);
  const name = line.slice(0, ends[0]).toUpperCase(), params = {};
  for (let i = 1; i < cut.length; i++) {
    const p = line.slice(cut[i], ends[i]), eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name, params, value: line.slice(colon + 1) };
}
// the text of a property: escapes undone, one line, no control characters, at most `max` characters
function text(v, max) {
  const s = String(v || "").replace(/\\[nN]/g, " ").replace(/\\([,;\\:])/g, "$1").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(s).slice(0, max).join("");
}
// a DATE or DATE-TIME value → { allDay, wall, zone, utc } (all-day: wall = the day at 00:00), or null
function when(v, params, defZone) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(v || "").trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2] - 1, d = +m[3];
  if (y < 1900 || y > 2200 || mo > 11 || d < 1 || d > monthLen(y, mo)) return null;
  if (!m[4] || (params && String(params.VALUE || "").toUpperCase() === "DATE")) return { allDay: true, wall: Date.UTC(y, mo, d) };
  if (+m[4] > 23 || +m[5] > 59) return null;
  const wall = Date.UTC(y, mo, d, +m[4], +m[5], +(m[6] || 0));
  const zone = m[7] ? UTC : params && params.TZID ? zoneOf(params.TZID) : defZone;
  return { allDay: false, wall, zone, utc: toUtc(zone, wall), isUtc: !!m[7] };
}
function duration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || "").trim().toUpperCase());
  if (!m) return null;
  const ms = (+m[2] || 0) * 7 * DAY + (+m[3] || 0) * DAY + (+m[4] || 0) * HOUR + (+m[5] || 0) * 6e4 + (+m[6] || 0) * 1e3;
  return m[1] === "-" ? -ms : ms;
}

// ---------- repeats ----------
function rule(v, zone) {
  const r = {};
  for (const part of String(v || "").split(";")) { const eq = part.indexOf("="); if (eq > 0) r[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim(); }
  const freq = String(r.FREQ || "").toUpperCase();
  if (["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].indexOf(freq) < 0) return null;
  const ints = (s, lo, hi) => String(s || "").split(",").map((x) => parseInt(x, 10)).filter((n) => !isNaN(n) && n !== 0 && n >= lo && n <= hi);
  const byday = String(r.BYDAY || "").split(",").map((x) => /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(x.trim().toUpperCase())).filter(Boolean)
    .map((m) => ({ n: m[1] ? parseInt(m[1], 10) : 0, wd: WD.indexOf(m[2]) }));
  const count = r.COUNT != null ? parseInt(r.COUNT, 10) : null;
  return {
    freq, interval: Math.max(1, Math.min(1000, parseInt(r.INTERVAL, 10) || 1)), count: count != null && !isNaN(count) ? Math.max(0, count) : null,
    until: r.UNTIL ? when(r.UNTIL, null, zone) : null, byday, bymonthday: ints(r.BYMONTHDAY, -31, 31), bymonth: ints(r.BYMONTH, 1, 12).map((n) => n - 1),
    bysetpos: ints(r.BYSETPOS, -366, 366), wkst: WD.indexOf(String(r.WKST || "MO").toUpperCase()) >= 0 ? WD.indexOf(String(r.WKST || "MO").toUpperCase()) : 0,
  };
}
// the days of one month a MONTHLY (or YEARLY) rule picks, as day numbers
function monthDays(y, m, R, d0) {
  const len = monthLen(y, m);
  let days = null;
  if (R.bymonthday.length) days = R.bymonthday.map((d) => (d < 0 ? len + 1 + d : d)).filter((d) => d >= 1 && d <= len);
  if (R.byday.length) {
    const first = dow(Date.UTC(y, m, 1)), hit = new Set();
    for (const { n, wd } of R.byday) {
      const all = [];
      for (let d = 1 + ((wd - first + 7) % 7); d <= len; d += 7) all.push(d);
      if (!n) all.forEach((d) => hit.add(d));
      else { const d = n > 0 ? all[n - 1] : all[all.length + n]; if (d) hit.add(d); }
    }
    days = days ? days.filter((d) => hit.has(d)) : Array.from(hit);
  }
  if (!days) days = d0 <= len ? [d0] : []; // a 31st is left out in shorter months (RFC 5545)
  return days;
}
// the start times (wall clock) of a repeating event within lo … hi; DTSTART is always the first one
function expand(st, R, lo, hi, budget) {
  const t0 = st.wall, out = [];
  if (t0 >= lo && t0 <= hi) out.push(t0);
  if (!R) return out;
  const zone = st.zone || UTC, d0 = new Date(t0), y0 = d0.getUTCFullYear(), m0 = d0.getUTCMonth(), day0 = d0.getUTCDate(), tod = t0 - dayStart(t0);
  const untilOk = (w) => {
    const u = R.until;
    if (!u) return true;
    if (u.allDay) return ymd(w) <= ymd(u.wall);
    if (st.allDay) return ymd(w) <= ymd(u.isUtc ? toWall(BERLIN, u.utc) : u.wall);
    return u.isUtc ? toUtc(zone, w) <= u.utc : w <= u.wall;
  };
  let n = 1;
  if (R.count != null && n >= R.count) return out;
  const weekStart0 = dayStart(t0) - ((dow(t0) - R.wkst + 7) % 7) * DAY;
  // without COUNT nothing before the window has to be counted: start just before it
  let k = 0;
  if (R.count == null && lo > t0) {
    const ld = new Date(lo);
    if (R.freq === "DAILY") k = Math.floor((lo - dayStart(t0)) / (R.interval * DAY)) - 1;
    else if (R.freq === "WEEKLY") k = Math.floor((lo - weekStart0) / (R.interval * 7 * DAY)) - 1;
    else if (R.freq === "MONTHLY") k = Math.floor(((ld.getUTCFullYear() - y0) * 12 + ld.getUTCMonth() - m0) / R.interval) - 1;
    else k = Math.floor((ld.getUTCFullYear() - y0) / R.interval) - 1;
    k = Math.max(0, k);
  }
  for (; ; k++) {
    if (--budget.steps < 0) return out;
    let cands = [], periodStart;
    if (R.freq === "DAILY") {
      periodStart = dayStart(t0) + k * R.interval * DAY;
      const dd = new Date(periodStart);
      const ok = (!R.bymonth.length || R.bymonth.indexOf(dd.getUTCMonth()) >= 0)
        && (!R.byday.length || R.byday.some((b) => b.wd === dow(periodStart)))
        && (!R.bymonthday.length || R.bymonthday.some((d) => (d < 0 ? monthLen(dd.getUTCFullYear(), dd.getUTCMonth()) + 1 + d : d) === dd.getUTCDate()));
      if (ok) cands.push(periodStart + tod);
    } else if (R.freq === "WEEKLY") {
      periodStart = weekStart0 + k * R.interval * 7 * DAY;
      const wds = R.byday.length ? R.byday.map((b) => b.wd) : [dow(t0)];
      for (const wd of wds) {
        const w = periodStart + ((wd - R.wkst + 7) % 7) * DAY;
        if (!R.bymonth.length || R.bymonth.indexOf(new Date(w).getUTCMonth()) >= 0) cands.push(w + tod);
      }
    } else if (R.freq === "MONTHLY") {
      const mm = m0 + k * R.interval, y = y0 + Math.floor(mm / 12), m = ((mm % 12) + 12) % 12;
      periodStart = Date.UTC(y, m, 1);
      if (!R.bymonth.length || R.bymonth.indexOf(m) >= 0) for (const d of monthDays(y, m, R, day0)) cands.push(Date.UTC(y, m, d) + tod);
    } else {
      const y = y0 + k * R.interval;
      periodStart = Date.UTC(y, 0, 1);
      for (const m of R.bymonth.length ? R.bymonth : [m0]) {
        const days = R.byday.length || R.bymonthday.length ? monthDays(y, m, R, day0) : (day0 <= monthLen(y, m) ? [day0] : []);
        for (const d of days) cands.push(Date.UTC(y, m, d) + tod);
      }
    }
    if (periodStart > hi + DAY) return out;
    cands = Array.from(new Set(cands)).sort((a, b) => a - b);
    if (R.bysetpos.length) cands = R.bysetpos.map((p) => (p > 0 ? cands[p - 1] : cands[cands.length + p])).filter((x) => x != null).sort((a, b) => a - b);
    for (const w of cands) {
      if (w <= t0) continue;
      if (!untilOk(w)) return out;
      n++;
      if (w > hi) return out;
      if (w >= lo) out.push(w);
      if ((R.count != null && n >= R.count) || out.length > MAX_EVENTS * 2) return out;
    }
  }
}

// ---------- the whole file ----------
function parse(input, now) {
  const src = String(input == null ? "" : input);
  if (src.length > MAX_TEXT) return { ok: false, reason: "Der Kalender ist zu groß (mehr als 2 MB)." };
  if (!/^﻿?\s*BEGIN:VCALENDAR/i.test(src)) return { ok: false, reason: "Unter dieser Adresse ist kein Kalender (keine iCal-Datei)." };
  now = typeof now === "number" && isFinite(now) ? now : Date.now();
  const fromMs = now - BACK_DAYS * DAY, toMs = now + AHEAD_DAYS * DAY;
  const fromDay = ymd(toWall(BERLIN, fromMs)), toDay = ymd(toWall(BERLIN, toMs));
  // read the VEVENT blocks (properties of nested blocks such as VALARM are skipped)
  const evs = [];
  let cur = null, depth = 0, calZone = null;
  const KEEP = { DTSTART: 1, DTEND: 1, DURATION: 1, SUMMARY: 1, LOCATION: 1, RRULE: 1, "RECURRENCE-ID": 1, STATUS: 1, UID: 1 };
  for (const line of unfold(src)) {
    const p = prop(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      if (cur) depth++;
      else if (p.value.trim().toUpperCase() === "VEVENT") { if (evs.length >= MAX_VEVENTS) break; cur = { p: {}, ex: [], rd: [] }; depth = 0; }
      continue;
    }
    if (p.name === "END") {
      if (cur && depth > 0) depth--;
      else if (cur && p.value.trim().toUpperCase() === "VEVENT") { evs.push(cur); cur = null; }
      continue;
    }
    if (!cur) { if (p.name === "X-WR-TIMEZONE") calZone = zoneOf(p.value); continue; }
    if (depth > 0) continue;
    if (p.name === "EXDATE") cur.ex.push(p);
    else if (p.name === "RDATE") cur.rd.push(p);
    else if (KEEP[p.name] && !cur.p[p.name]) cur.p[p.name] = p;
  }
  const defZone = calZone || BERLIN;
  const val = (ev, k) => (ev.p[k] ? ev.p[k].value : "");
  const cancelled = (ev) => val(ev, "STATUS").trim().toUpperCase() === "CANCELLED";
  // keys of one occurrence: by moment ('u:…') and by day ('d:…'), so a DATE-valued RECURRENCE-ID or EXDATE also matches
  const keysOf = (t) => (t.allDay ? ["d:" + ymd(t.wall)] : ["u:" + t.utc, "d:" + ymd(t.wall)]);
  // RECURRENCE-ID overrides per UID
  const moved = {};
  for (const ev of evs) {
    if (!ev.p["RECURRENCE-ID"] || !val(ev, "UID")) continue;
    const rid = when(ev.p["RECURRENCE-ID"].value, ev.p["RECURRENCE-ID"].params, defZone);
    if (!rid) continue;
    const set = moved[val(ev, "UID")] || (moved[val(ev, "UID")] = new Set());
    if (rid.allDay) set.add("d:" + ymd(rid.wall)); else set.add("u:" + rid.utc);
  }
  const out = [], budget = { steps: MAX_STEPS };
  const emit = (st, allDay, durDays, durMs, ev) => {
    const title = text(val(ev, "SUMMARY"), 120), loc = text(val(ev, "LOCATION"), 120);
    if (allDay) {
      const s = ymd(st), e = ymd(st + (durDays - 1) * DAY);
      if (e >= fromDay && s <= toDay) out.push({ s, e, allDay: true, title, loc });
    } else {
      const s = st, e = st + durMs;
      if ((e > fromMs || (e === s && s >= fromMs)) && s < toMs) out.push({ s, e, allDay: false, title, loc });
    }
  };
  for (const ev of evs) {
    if (cancelled(ev)) continue;
    const st = when(val(ev, "DTSTART"), ev.p.DTSTART && ev.p.DTSTART.params, defZone);
    if (!st) continue;
    const allDay = st.allDay;
    let durDays = 1, durMs = 0;
    const en = ev.p.DTEND ? when(ev.p.DTEND.value, ev.p.DTEND.params, st.zone || defZone) : null;
    const du = !en && ev.p.DURATION ? duration(ev.p.DURATION.value) : null;
    if (allDay) {
      if (en) durDays = Math.max(1, Math.round((en.wall - st.wall) / DAY));
      else if (du != null) durDays = Math.max(1, Math.round(du / DAY));
    } else if (en) durMs = Math.max(0, (en.allDay ? toUtc(st.zone, en.wall) : en.utc) - st.utc);
    else if (du != null) durMs = Math.max(0, du);
    durDays = Math.min(durDays, 400); durMs = Math.min(durMs, 400 * DAY);
    if (ev.p["RECURRENCE-ID"]) { // one changed occurrence: shown on its own (its own DTSTART)
      emit(allDay ? st.wall : st.utc, allDay, durDays, durMs, ev);
      continue;
    }
    // the window in wall-clock time, wide enough for long events and zone offsets
    const lo = allDay ? Date.UTC(+fromDay.slice(0, 4), +fromDay.slice(5, 7) - 1, +fromDay.slice(8, 10)) - (durDays - 1) * DAY : fromMs - durMs - 2 * DAY;
    const hi = allDay ? Date.UTC(+toDay.slice(0, 4), +toDay.slice(5, 7) - 1, +toDay.slice(8, 10)) : toMs + 2 * DAY;
    const R = ev.p.RRULE ? rule(ev.p.RRULE.value, st.zone || defZone) : null;
    let starts = expand(st, R, lo, hi, budget);
    // RDATE: extra occurrences (PERIOD values: their start)
    for (const p of ev.rd) for (const v of p.value.split(",")) {
      const t = when(v.split("/")[0], p.params, st.zone || defZone);
      if (!t) continue;
      const w = allDay ? t.wall : t.allDay ? t.wall + (st.wall - dayStart(st.wall)) : toWall(st.zone, t.utc);
      if (w >= lo && w <= hi) starts.push(w);
    }
    starts = Array.from(new Set(starts)).sort((a, b) => a - b);
    // EXDATE and overridden occurrences
    const ex = new Set(), mv = moved[val(ev, "UID")] || null;
    for (const p of ev.ex) for (const v of p.value.split(",")) { const t = when(v, p.params, st.zone || defZone); if (t) for (const k of keysOf(t)) if (t.allDay || k[0] === "u") ex.add(k); }
    for (const w of starts) {
      const t = allDay ? { allDay: true, wall: w } : { allDay: false, wall: w, utc: toUtc(st.zone, w) };
      const keys = keysOf(t);
      if (keys.some((k) => ex.has(k)) || (mv && keys.some((k) => mv.has(k)))) continue;
      emit(allDay ? w : t.utc, allDay, durDays, durMs, ev);
      if (out.length > MAX_EVENTS * 4) break;
    }
    if (budget.steps < 0) break;
  }
  // sorted by start; too many: the past days go first, then the far future
  const key = (x) => (x.allDay ? toUtc(BERLIN, Date.parse(x.s + "T00:00:00Z")) : x.s);
  out.sort((a, b) => key(a) - key(b) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  let list = out;
  if (list.length > MAX_EVENTS) {
    const past = list.filter((x) => key(x) < now - DAY).length, drop = Math.min(past, list.length - MAX_EVENTS);
    list = list.slice(drop, drop + MAX_EVENTS);
  }
  // about MAX_JSON bytes (characters beyond ASCII count twice)
  const size = (x) => JSON.stringify(x).replace(/[^\x00-\x7f]/g, "xx").length + 1;
  let total = 2;
  for (let i = 0; i < list.length; i++) { total += size(list[i]); if (total > MAX_JSON) { list = list.slice(0, i); break; } }
  return { ok: true, events: list };
}

module.exports = { parse, zoneOf, toUtc, toWall, offsetAt, MAX_EVENTS, MAX_JSON };
