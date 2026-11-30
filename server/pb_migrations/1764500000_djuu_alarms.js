/// <reference path="../pb_data/types.d.ts" />
// 30 Nov 2026 (v0.85): reminders like Google Calendar. cal_entries.alarm holds up to 3 of "zum Beginn", 5, 10, 15, 30
// minutes, 1, 2 hours, 1, 2 days, 1 week before (entries without a time: from 09:00 of their day). Single values become a
// list of one (PocketBase converts the column when maxSelect changes). Down: back to one value of the old three.
const OLD = ["PT15M", "PT1H", "P1D"];
const NEW = ["PT0M", "PT5M", "PT10M", "PT15M", "PT30M", "PT1H", "PT2H", "P1D", "P2D", "P1W"];
migrate((app) => {
  const cal = app.findCollectionByNameOrId("cal_entries");
  const f = cal.fields.getByName("alarm");
  f.values = NEW;
  f.maxSelect = 3;
  app.save(cal);
}, (app) => {
  // keep the first of the old values per entry, written with plain SQL (no record hooks)
  const rows = arrayOf(new DynamicModel({ id: "", alarm: "" }));
  app.db().newQuery("SELECT id, alarm FROM cal_entries WHERE alarm != '' AND alarm != '[]'").all(rows);
  for (const r of rows) {
    let list = [];
    try { list = JSON.parse(r.alarm); } catch (e) { list = [r.alarm]; }
    const keep = (Array.isArray(list) ? list : [list]).find((c) => OLD.includes(c));
    app.db().newQuery("UPDATE cal_entries SET alarm = {:a} WHERE id = {:id}").bind({ a: keep ? JSON.stringify([keep]) : "[]", id: r.id }).execute();
  }
  const cal = app.findCollectionByNameOrId("cal_entries");
  const f = cal.fields.getByName("alarm");
  f.values = OLD;
  f.maxSelect = 1;
  app.save(cal);
});
