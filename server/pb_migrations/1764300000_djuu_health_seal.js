/// <reference path="../pb_data/types.d.ts" />
// Health data, 30 Nov 2026 (v0.83):
// - Vorsorge needs an explicit consent (Art. 9 (2) a GDPR): members.checkups_consent_by (the adult of the family group who
//   gave it, in person) and members.checkups_consent_at (set by the server only, djuu_family.pb.js). Vorsorge entered
//   before without a consent is deleted here (it was only possible for one day, v0.82).
// - The children's health data is stored encrypted (djuu_seal.js, key DJUU_DATA_KEY): the encrypted form is longer, so
//   the field limits grow here; the limits on the plain values are checked by the hooks (djuu_cal.js cleanCare,
//   djuu_utils.js cleanCheckups). Records already there are encrypted now (when the key is set).
// Down: everything is decrypted again, the consent fields go, the old limits come back.
const SEAL = {
  kid_care: { text: ["allergies", "meds", "doctor", "notes"], json: ["emergency_contacts"] },
  members: { text: [], json: ["checkups"] },
};
const PREFIX = "enc1:";
const dataKey = () => { const k = String($os.getenv("DJUU_DATA_KEY") || ""); return k.length === 32 ? k : ""; };
const rawOf = (rec, f, json) => {
  const s = rec.getString(f);
  if (json && s && s.charAt(0) === '"') { try { const v = JSON.parse(s); if (typeof v === "string") return v; } catch (e) { /* not a string */ } }
  return s;
};
const emptyJson = (s) => !s || s === "null" || s === "[]" || s === "{}" || s === '""';

migrate((app) => {
  const members = app.findCollectionByNameOrId("members");
  members.fields.add(new RelationField({ name: "checkups_consent_by", collectionId: members.id, maxSelect: 1, cascadeDelete: false }));
  members.fields.add(new DateField({ name: "checkups_consent_at" }));
  members.fields.getByName("checkups").maxSize = 6000;
  app.save(members);
  const care = app.findCollectionByNameOrId("kid_care");
  for (const f of SEAL.kid_care.text) care.fields.getByName(f).max = 3000;
  care.fields.getByName("emergency_contacts").maxSize = 6000;
  app.save(care);

  // written with plain SQL: no record hooks run (they would seal or open the values again)
  const put = (name, id, f, v) => app.db().newQuery(`UPDATE ${name} SET ${f} = {:v} WHERE id = {:id}`).bind({ v, id }).execute();
  const k = dataKey();
  if (!k) console.log("djuu migration 1764300000: DJUU_DATA_KEY is not set, health data stays unencrypted until it is saved again");
  for (const name of Object.keys(SEAL)) {
    const F = SEAL[name];
    for (const r of app.findRecordsByFilter(name, name === "members" ? "kind = 'kid'" : "", "", 0, 0)) {
      if (name === "members" && !emptyJson(rawOf(r, "checkups", true)) && !r.getString("checkups_consent_at")) { put(name, r.id, "checkups", "null"); continue; }
      if (!k) continue;
      for (const f of F.text.concat(F.json)) {
        const json = F.json.indexOf(f) >= 0, v = rawOf(r, f, json);
        if (v.indexOf(PREFIX) === 0 || (json ? emptyJson(v) : !v)) continue;
        const sealed = PREFIX + $security.encrypt(v, k);
        put(name, r.id, f, json ? JSON.stringify(sealed) : sealed);
      }
    }
  }
}, (app) => {
  const put = (name, id, f, v) => app.db().newQuery(`UPDATE ${name} SET ${f} = {:v} WHERE id = {:id}`).bind({ v, id }).execute();
  const k = dataKey();
  for (const name of Object.keys(SEAL)) {
    const F = SEAL[name];
    for (const r of app.findRecordsByFilter(name, name === "members" ? "kind = 'kid'" : "", "", 0, 0)) {
      for (const f of F.text.concat(F.json)) {
        const json = F.json.indexOf(f) >= 0, v = rawOf(r, f, json);
        if (v.indexOf(PREFIX) !== 0) continue;
        let plain = "";
        try { plain = k ? toString($security.decrypt(v.slice(PREFIX.length), k)) : ""; } catch (e) { plain = ""; }
        put(name, r.id, f, json ? (plain || "null") : plain);
      }
    }
  }
  const members = app.findCollectionByNameOrId("members");
  members.fields.removeByName("checkups_consent_by");
  members.fields.removeByName("checkups_consent_at");
  members.fields.getByName("checkups").maxSize = 2000;
  app.save(members);
  const care = app.findCollectionByNameOrId("kid_care");
  care.fields.getByName("allergies").max = 300;
  care.fields.getByName("meds").max = 300;
  care.fields.getByName("doctor").max = 200;
  care.fields.getByName("notes").max = 500;
  care.fields.getByName("emergency_contacts").maxSize = 2000;
  app.save(care);
});
