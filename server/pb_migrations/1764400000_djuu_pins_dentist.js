/// <reference path="../pb_data/types.d.ts" />
// 30 Nov 2026 (v0.84):
// - cal_entries.pin ("Wichtig"): a single event shown at the top of Wir and reminded (the day before at 18:00 and one hour
//   before) to the people who take care of it (`who`) and the admins (djuu_push.js). Only on events without repeat, at
//   most 3 coming ones per Wir (djuu_family.pb.js). Someone named in `who` of a pinned entry reads that entry even without
//   calendar access (a helper, e.g. the grandmother going to the Christmas market): one entry, never the calendar.
// - contacts.role "zahnarzt" (the Vorsorge of the dentist, Z1–Z6, shows the practice).
// - members.checkups also takes Z1–Z6 (djuu_utils.js cleanCheckups; the JSON field needs no change).
const ME = "@request.auth.member";
const ACTIVE = `${ME}.family = family && (${ME}.access_until = '' || ${ME}.access_until > @now)`;
const CAN_READ = `${ACTIVE} && ${ME}.perm_cal != 'none' && ${ME}.perm_cal != ''`;
const ROLES = ["kita", "arzt", "babysitter", "familie", "other"];

migrate((app) => {
  const cal = app.findCollectionByNameOrId("cal_entries");
  cal.fields.add(new BoolField({ name: "pin" }));
  cal.listRule = `(${CAN_READ}) || (${ACTIVE} && pin = true && who ~ ${ME})`;
  cal.viewRule = cal.listRule;
  app.save(cal);
  const ct = app.findCollectionByNameOrId("contacts");
  ct.fields.getByName("role").values = ["kita", "arzt", "zahnarzt", "babysitter", "familie", "other"];
  app.save(ct);
}, (app) => {
  app.db().newQuery("UPDATE contacts SET role = 'arzt' WHERE role = 'zahnarzt'").execute();
  const ct = app.findCollectionByNameOrId("contacts");
  ct.fields.getByName("role").values = ROLES;
  app.save(ct);
  const cal = app.findCollectionByNameOrId("cal_entries");
  cal.fields.removeByName("pin");
  cal.listRule = CAN_READ;
  cal.viewRule = CAN_READ;
  app.save(cal);
});
