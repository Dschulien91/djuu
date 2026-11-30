/// <reference path="../pb_data/types.d.ts" />
// Health data at rest: sealed right before it is written, opened for every answer (see djuu_seal.js).
// After the write the record in memory is opened again, so later hooks and the answer see the plain values.
const sealWrite = (e) => {
  const s = require(`${__hooks}/djuu_seal.js`);
  s.seal(e.record);
  try { return e.next(); } finally { s.open(e.record); }
};
onRecordCreateExecute(sealWrite, "kid_care", "members");
onRecordUpdateExecute(sealWrite, "kid_care", "members");
onRecordEnrich((e) => { require(`${__hooks}/djuu_seal.js`).open(e.record); return e.next(); }, "kid_care", "members");
