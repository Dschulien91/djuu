/// <reference path="../pb_data/types.d.ts" />
// Linked calendars (migration 1764100000; shared code in djuu_cal_links.js, the iCalendar reader in djuu_ics.js).
// - Saving a link through the API: the address comes as `set_url` in the request body (PocketBase drops hidden fields from
//   a request body), is checked (https, known calendar hosts only) and stored in the hidden field `url` (nobody ever gets
//   it back); the calendar is read at once (at most 12 times an hour per
//   account, else by the next job). At most 5 links per person. Status, events and times are written by the server only.
// - Every 30 minutes a job reads all links again; a failed read keeps the last good occurrences.
// - last_error is shown to the owner only (hidden in everyone else's answers).
// - POST /api/djuu/push/cal-links-test: for the tests only, with the sender's secret and not through the proxy (404 for
//   everyone else, like /api/djuu/push/wish-scan). { ics, now } → the parser's result; { id, ics | fail, now } → as if that
//   link had been read; { refresh: true, now } → the job for all links at once; { check: url } → the address check.

const calLinkSave = (e) => {
  const u = require(`${__hooks}/djuu_utils.js`);
  const L = require(`${__hooks}/djuu_cal_links.js`);
  return u.handle(e, () => {
    const r = e.record, isNew = r.isNew(), body = e.requestInfo().body || {}, now = Date.now();
    // the rules decide again inside e.next(); these checks only keep a request that will be refused from reading anything
    if (!e.hasSuperuserAuth()) {
      if (!e.auth || e.auth.collection().name !== "users") throw u.fail(403, "forbidden", "Kein Zugriff.");
      const me = u.memberOf(e.app, e.auth.id);
      if (!me || !u.canSee(me, "perm_cal")) throw u.fail(403, "no_calendar_access", "Kein Zugriff auf den Kalender.");
      if ((isNew ? String(body.member || "") : r.original().getString("member")) !== me.id) throw u.fail(403, "forbidden", "Kein Zugriff.");
      if (r.getString("scope") === "wir" && me.getString("perm_cal") !== "edit") throw u.fail(403, "no_calendar_access", "Kein Zugriff auf den Kalender.");
      if (isNew && e.app.countRecords("cal_links", $dbx.hashExp({ member: me.id })) >= L.MAX_PER_PERSON) {
        throw u.fail(400, "limit_reached", "Du kannst höchstens 5 Kalender verbinden.");
      }
    }
    if (isNew || body.name !== undefined) {
      const name = L.cleanName(r.getString("name"));
      if (!name) throw u.fail(400, "name_required", "Bitte gib dem Kalender einen Namen.");
      r.set("name", name);
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(r.getString("color"))) r.set("color", "#0E8F84");
    if (isNew && body.set_url === undefined) throw u.fail(400, "cal_url", L.T.empty);
    if (body.set_url !== undefined) {
      const c = L.checkUrl(body.set_url);
      if (!c.ok) throw u.fail(400, "cal_url", c.reason);
      r.set("url", c.url);
      // a new address is a new calendar: nothing of the old one stays
      r.set("events", []); r.set("last_ok", ""); r.set("last_error", "");
      if (L.mayFetch(e.app, e.auth ? e.auth.id : "superuser", now)) L.apply(r, L.load(c.url, now), now);
      else r.set("status", "pending");
    }
    return e.next();
  });
};
onRecordCreateRequest(calLinkSave, "cal_links");
onRecordUpdateRequest(calLinkSave, "cal_links");

// the reason of a failed read is for the owner; the address is a hidden field anyway (never in an answer)
onRecordEnrich((e) => {
  const a = e.requestInfo ? e.requestInfo.auth : null;
  const mine = !!a && a.collection().name === "users" && !!a.getString("member") && a.getString("member") === e.record.getString("member");
  if (!mine) e.record.hide("last_error");
  e.record.hide("url");
  return e.next();
}, "cal_links");

// every 30 minutes (at :11 and :41)
cronAdd("djuu_cal_links", "11,41 * * * *", () => {
  try { require(`${__hooks}/djuu_cal_links.js`).refreshAll($app, Date.now(), false); }
  catch (x) { $app.logger().warn("djuu cal links", "error", String(x)); }
});

routerAdd("POST", "/api/djuu/push/cal-links-test", (e) => {
  const s = String($os.getenv("DJUU_PUSH_SECRET") || "");
  if (s.length < 32 || e.request.header.get("X-Forwarded-For") || !$security.equal(String(e.request.header.get("X-Djuu-Push") || ""), s)) {
    return e.json(404, { status: 404, message: "The requested resource wasn't found.", data: {} });
  }
  const L = require(`${__hooks}/djuu_cal_links.js`), ics = require(`${__hooks}/djuu_ics.js`);
  const body = e.requestInfo().body || {};
  const now = body.now ? Date.parse(String(body.now)) : Date.now();
  if (!isFinite(now)) return e.json(400, { status: 400, message: "now", data: {} });
  if (body.check !== undefined) return e.json(200, L.checkUrl(body.check));
  if (body.refresh) return e.json(200, { n: L.refreshAll(e.app, now, true) });
  const res = body.fail ? { ok: false, reason: String(body.fail) } : ics.parse(String(body.ics || ""), now);
  if (!body.id) return e.json(200, res);
  let r;
  try { r = e.app.findRecordById("cal_links", String(body.id)); } catch (x) { return e.json(404, { status: 404, message: "link", data: {} }); }
  L.apply(r, res, now);
  e.app.save(r);
  return e.json(200, { status: r.getString("status"), n: res.ok ? res.events.length : 0 });
});
