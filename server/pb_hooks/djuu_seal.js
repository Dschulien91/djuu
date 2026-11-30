/// <reference path="../pb_data/types.d.ts" />
// Health data at rest (Art. 9 and Art. 32 GDPR): the children's emergency information (kid_care: allergies, medicines,
// doctor, notes, emergency contacts) and their Vorsorge (members.checkups) are stored encrypted with AES-256-GCM
// ($security.encrypt). The key is DJUU_DATA_KEY (exactly 32 characters). It lives only in the server's data.env, never
// in the repo, the database or its backups, so a copy of pb_data alone shows "enc1:…" for these fields.
// - seal(): right before a record is written (onRecordCreateExecute / onRecordUpdateExecute, djuu_seal.pb.js);
// - open(): for every answer and realtime message (onRecordEnrich), for the request checks (djuu_family.pb.js) and for
//   the export (djuu_account.pb.js).
// Sealing is idempotent (a sealed value stays as it is), so a record loaded and saved again by other server code keeps
// its sealed values. Without the key nothing health-related is written (fail closed) and sealed values read as empty.
const PREFIX = "enc1:";
const FIELDS = {
  kid_care: { text: ["allergies", "meds", "doctor", "notes"], json: ["emergency_contacts"] },
  members: { text: [], json: ["checkups"] },
};
function key() {
  const k = String($os.getenv("DJUU_DATA_KEY") || "");
  return k.length === 32 ? k : "";
}
const fieldsOf = (rec) => FIELDS[rec.collection().name] || null;
const isSealed = (v) => typeof v === "string" && v.indexOf(PREFIX) === 0;
// a JSON field holding a sealed value reads back as a JSON string ("\"enc1:…\"")
function rawOf(rec, f, json) {
  const s = rec.getString(f);
  if (json && s && s.charAt(0) === '"') {
    try { const v = JSON.parse(s); if (typeof v === "string") return v; } catch (e) { /* not a string */ }
  }
  return s;
}
const emptyJson = (s) => !s || s === "null" || s === "[]" || s === "{}" || s === '""';

function seal(rec) {
  const F = fieldsOf(rec);
  if (!F) return;
  const k = key();
  for (const f of F.text.concat(F.json)) {
    const json = F.json.indexOf(f) >= 0, v = rawOf(rec, f, json);
    if (isSealed(v) || (json ? emptyJson(v) : !v)) continue;
    if (!k) throw new ApiError(503, "Djuu kann diese Angaben gerade nicht sicher speichern.", {});
    rec.set(f, PREFIX + $security.encrypt(v, k));
  }
}

function open(rec) {
  const F = fieldsOf(rec);
  if (!F) return;
  const k = key();
  for (const f of F.text.concat(F.json)) {
    const json = F.json.indexOf(f) >= 0, v = rawOf(rec, f, json);
    if (!isSealed(v)) continue;
    let plain = "";
    if (k) {
      try { plain = toString($security.decrypt(v.slice(PREFIX.length), k)); } catch (e) { plain = ""; }
    }
    if (!json) { rec.set(f, plain); continue; }
    let x = null;
    try { x = JSON.parse(plain || "null"); } catch (e) { x = null; }
    rec.set(f, x);
  }
}

module.exports = { seal, open, isSealed, rawOf, key, FIELDS, PREFIX };
