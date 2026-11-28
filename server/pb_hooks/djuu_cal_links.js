// Linked calendars (collection cal_links, migration 1764100000): a person links the secret iCal address of one of their
// calendars (Google, iCloud, Outlook, Proton); the server reads it every 30 minutes (and right after it is saved) and keeps
// only the occurrences of the next weeks (djuu_ics.js: start, end, all day, title, place). The address itself never leaves
// the server: the field is hidden, the app can only replace it.
// Fetching is limited to https on the hosts below (port 443, no IP addresses, no user names in the address); every request
// has 15 seconds and at most 2 MB. PocketBase's $http.send follows redirects by itself (Go's default client, at most 10)
// and has no way to stop or check them: only the first address is checked here. Nothing of an answer is ever passed on
// except the parsed occurrences, so a redirect elsewhere cannot show anything.
// Loaded with require() from djuu_cal_links.pb.js.

const ics = require(`${__hooks}/djuu_ics.js`);
const MAX_PER_PERSON = 5;
const MAX_BYTES = 2 * 1024 * 1024;
const FETCH_PER_HOUR = 12;     // fetches one account can start by saving links (the 30-minute job is not counted)
const REFRESH_EVERY = 25 * 60e3; // the job skips links read (or saved) less than 25 minutes ago
// host → the only path (and query) shape of that service's calendar addresses. $http.send follows redirects on its own and
// cannot be told not to, so only real calendar paths are allowed: none of them is a redirector (no open redirect to reach
// an internal address through an allowed host).
const SVC = [
  [/^calendar\.google\.com$/, /^\/calendar\/ical\/[A-Za-z0-9._%@+-]+\/(private-[0-9a-f]+|public)\/basic\.ics$/],
  [/^p\d{1,3}-caldav\.icloud\.com$/, /^\/published\/\d+\/[A-Za-z0-9_-]+$/],
  [/^outlook\.office365\.com$/, /^\/owa\/calendar\/[A-Za-z0-9._%@+-]+(\/[A-Za-z0-9._%@+-]+)*\/(calendar|reachcalendar)\.ics$/],
  [/^outlook\.live\.com$/, /^\/owa\/calendar\/[A-Za-z0-9._%@+-]+(\/[A-Za-z0-9._%@+-]+)*\/(calendar|reachcalendar)\.ics$/],
  [/^calendar\.proton\.me$/, /^\/api\/calendar\/v1\/url\/[A-Za-z0-9_=-]+\/calendar\.ics(\?[A-Za-z0-9_=&%.-]*)?$/],
];
const HOSTS = SVC.map(([h]) => h);
// a common browser's User-Agent (no product name of ours)
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// the texts the owner sees (the app has them in its language files)
const T = {
  empty: "Bitte die Adresse des Kalenders einfügen.",
  form: "Das ist keine Kalender-Adresse. Sie beginnt mit https:// oder webcal://.",
  https: "Bitte eine sichere Adresse verwenden (https:// oder webcal://).",
  ip: "Adressen mit IP-Nummern sind nicht erlaubt.",
  port: "Adressen mit eigenem Port sind nicht erlaubt.",
  host: "Djuu kann Kalender von Google, Apple (iCloud), Outlook und Proton verbinden. Diese Adresse gehört zu keinem davon.",
  test: "Testbetrieb: Der Server holt gerade keine Kalender.",
  unreachable: "Der Kalender war nicht erreichbar. Djuu versucht es in 30 Minuten wieder.",
  gone: "Diese Kalender-Adresse gibt es nicht (mehr). Bitte im Kalender eine neue kopieren und hier ersetzen.",
  denied: "Der Kalender ist nicht freigegeben. Bitte die Freigabe prüfen oder die Adresse neu kopieren.",
  server: "Der Kalender-Server antwortet gerade nicht richtig. Djuu versucht es in 30 Minuten wieder.",
  big: "Der Kalender ist zu groß (mehr als 2 MB).",
};
const no = (reason) => ({ ok: false, reason });

// the address as typed or pasted → { ok, url } (webcal:// becomes https://) or { ok: false, reason }
function checkUrl(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s) return no(T.empty);
  if (s.length > 1000 || /[\s\u0000-\u001f\u007f\\<>"'`{}|^]/.test(s)) return no(T.form);
  s = s.replace(/^webcals?:\/\//i, "https://");
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)([\/?#][\s\S]*)?$/i.exec(s);
  if (!m) return no(T.form);
  if (m[1].toLowerCase() !== "https") return no(T.https);
  const authority = m[2];
  if (authority.indexOf("@") >= 0) return no(T.form);
  if (authority[0] === "[") return no(T.ip);
  const hp = /^([^:]+)(?::(\d{0,5}))?$/.exec(authority);
  if (!hp) return no(T.form);
  const host = hp[1].toLowerCase();
  if (hp[2] !== undefined && hp[2] !== "443") return no(T.port);
  if (/^[0-9.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return no(T.ip);
  const svc = SVC.find(([rx]) => rx.test(host));
  if (!svc) return no(T.host);
  const rest = (m[3] || "/").replace(/#[\s\S]*$/, "");
  if (!svc[1].test(rest)) return no(T.form);
  return { ok: true, url: "https://" + host + rest };
}

// read the calendar → { ok: true, events } or { ok: false, reason }
function load(url, now) {
  const c = checkUrl(url);
  if (!c.ok) return c;
  if (String($os.getenv("DJUU_CAL_NOFETCH") || "") === "1") return no(T.test); // local tests: no requests to the internet
  let res;
  try {
    res = $http.send({ url: c.url, method: "GET", timeout: 15, headers: { "User-Agent": UA, "Accept": "text/calendar, text/plain;q=0.9, */*;q=0.1" } });
  } catch (x) { return no(T.unreachable); }
  const st = res.statusCode;
  if (st === 404 || st === 410) return no(T.gone);
  if (st === 401 || st === 403) return no(T.denied);
  if (st !== 200) return no(T.server);
  if (res.body && res.body.length > MAX_BYTES) return no(T.big);
  return ics.parse(toString(res.body), now);
}

const pbTime = (ms) => new Date(ms).toISOString().replace("T", " ");
// the result of a read on the record (not saved here). A failed read keeps the last good occurrences.
function apply(rec, res, now) {
  if (res.ok) {
    rec.set("events", res.events);
    rec.set("status", "ok");
    rec.set("last_ok", pbTime(now));
    rec.set("last_error", "");
  } else {
    rec.set("status", "error");
    rec.set("last_error", String(res.reason || T.server).slice(0, 200));
    if (!rec.getString("events") || rec.getString("events") === "null") rec.set("events", []);
  }
}

// saving a link may start a read at once, at most FETCH_PER_HOUR an hour per account; otherwise the job reads it
function mayFetch(app, who, now) {
  const store = app.store(), key = "callink:fetch:" + who;
  const [n, t] = String(store.get(key) || "0|0").split("|").map(Number);
  const fresh = now - t < 3600e3;
  if (fresh && n >= FETCH_PER_HOUR) return false;
  store.set(key, fresh ? `${n + 1}|${t}` : `1|${now}`);
  return true;
}

const updatedMs = (r) => { try { return Date.parse(r.getDateTime("updated").string().replace(" ", "T")); } catch (x) { return 0; } };
const expired = (m) => !!m.getString("access_until") && m.getDateTime("access_until").before(new DateTime());
// every link, oldest read first; links of people whose access ended are not read. force (tests): all, at once.
function refreshAll(app, now, force) {
  const store = app.store(), started = Date.now();
  if (!force && Number(store.get("callinks:busy") || 0) > started) return 0;
  store.set("callinks:busy", started + 28 * 60e3);
  let n = 0;
  try {
    const ids = app.findRecordsByFilter("cal_links", "id != ''", "updated", 3000, 0).map((r) => r.id);
    for (const id of ids) {
      if (!force && Date.now() - started > 20 * 60e3) break; // the next run goes on with the rest
      let r, m;
      try { r = app.findRecordById("cal_links", id); m = app.findRecordById("members", r.getString("member")); } catch (x) { continue; }
      if (expired(m) || (!force && now - updatedMs(r) < REFRESH_EVERY)) continue;
      try { apply(r, load(r.getString("url"), now), now); app.save(r); n++; }
      catch (x) { app.logger().warn("djuu cal link", "id", id, "error", String(x)); }
    }
  } finally { store.remove("callinks:busy"); }
  return n;
}

// a name: one line, no control characters, at most 40 characters
const cleanName = (s) => Array.from(String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, 40).join("");

module.exports = { checkUrl, load, apply, mayFetch, refreshAll, cleanName, MAX_PER_PERSON, T };
