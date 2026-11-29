/// <reference path="../pb_data/types.d.ts" />
// Wir, 30 Nov 2026 (v0.82):
// - `contacts`: the family's important contacts (Kita with phone, hours and door code, Kinderarzt, Babysitter, Großeltern,
//   Sonstiges). Read by every active person of the Wir, helpers included (a babysitter needs the Kita's number). Written by
//   the family group (grp 'family') and admins, never by helpers. `kid` is optional: a child of the same Wir. They go with
//   the Wir (cascade); a deleted child only empties `kid`. At most 100 per Wir (djuu_caps.pb.js).
// - `members.checkups`: the children's Vorsorgeuntersuchungen U1–U9 that are done, { "U7": "YYYY-MM-DD" | true }. The windows
//   are computed in the app from the birth date. Health data: helpers never read it, exactly like the birth date (helpers
//   do not read children's records at all, see the members rules; /api/djuu/kids sends name, age and sizes only). Who may
//   change a child (admins, family group) may change it; only on children, keys and values are cleaned by djuu_family.pb.js.
migrate((app) => {
  const families = app.findCollectionByNameOrId("families");
  const members = app.findCollectionByNameOrId("members");
  const ME = "@request.auth.member";
  const ACTIVE = `${ME}.family = family && (${ME}.access_until = '' || ${ME}.access_until > @now)`;
  const EDIT = `(${ME}.is_admin = true || ${ME}.grp = 'family')`;
  const kidOk = "(@request.body.kid:isset = false || @request.body.kid = '' || (@request.body.kid.family = family && @request.body.kid.kind = 'kid'))";

  const contacts = new Collection({
    type: "base", name: "contacts",
    fields: [
      { name: "family", type: "relation", collectionId: families.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "name", type: "text", max: 60, required: true },
      { name: "role", type: "select", values: ["kita", "arzt", "babysitter", "familie", "other"], maxSelect: 1, required: true },
      { name: "phone", type: "text", max: 40 },
      { name: "email", type: "text", max: 120, pattern: "^([^\\s@]+@[^\\s@]+\\.[^\\s@]+)?$" },
      { name: "address", type: "text", max: 160 },
      { name: "note", type: "text", max: 300 },
      { name: "kid", type: "relation", collectionId: members.id, maxSelect: 1, cascadeDelete: false },
      { name: "sort", type: "number" },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE INDEX idx_contacts_family ON contacts (family)"],
  });
  contacts.listRule = ACTIVE;
  contacts.viewRule = ACTIVE;
  contacts.createRule = `${ACTIVE} && ${EDIT} && ${kidOk}`;
  contacts.updateRule = `${ACTIVE} && ${EDIT} && @request.body.family:changed = false && ${kidOk}`;
  contacts.deleteRule = `${ACTIVE} && ${EDIT}`;
  app.save(contacts);

  members.fields.add(new JSONField({ name: "checkups", maxSize: 2000 }));
  app.save(members);
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("contacts")); } catch (e) { /* already gone */ }
  const members = app.findCollectionByNameOrId("members");
  members.fields.removeByName("checkups");
  app.save(members);
});
