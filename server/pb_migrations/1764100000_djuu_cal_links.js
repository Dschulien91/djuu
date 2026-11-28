/// <reference path="../pb_data/types.d.ts" />
// Linked calendars (28 Nov 2026): a person shows one of their own calendars (Google, iCloud, Outlook, Proton) read only in
// Wir › Kalender, for themselves ('me') or for everyone in the Wir who sees the calendar ('wir').
// - url: the secret iCal address. A hidden field: never in an API answer (also not to the owner), not usable in filters;
//   PocketBase drops hidden fields from a request body, so the app sends the address as `set_url`; the hook
//   (pb_hooks/djuu_cal_links.pb.js) checks it and stores it here. The owner can only replace it.
// - status ('pending', 'ok', 'error'), last_ok, last_error and events are written by the server only (the rules refuse them
//   in a request). events: the occurrences of −30 … +200 days, at most 1500 of { s, e, allDay, title, loc } (djuu_ics.js).
// - Rules: the owner (member) creates, changes and deletes; a 'wir' link needs "Kalender: Bearbeiten". Reading: the owner,
//   and for 'wir' links every active person of the Wir with calendar access (not 'none') while the owner's access runs.
//   At most 5 links per person (hook). A person who leaves takes their links along (cascade with the person record).
migrate((app) => {
  const families = app.findCollectionByNameOrId("families");
  const members = app.findCollectionByNameOrId("members");
  const ME = "@request.auth.member";
  const ACTIVE = `${ME}.family = family && (${ME}.access_until = '' || ${ME}.access_until > @now)`;
  const SEES = `${ME}.perm_cal != 'none' && ${ME}.perm_cal != ''`;
  const OWNER_ACTIVE = "(member.access_until = '' || member.access_until > @now)";
  const SERVER_ONLY = ["status", "last_ok", "last_error", "events"].map((f) => `@request.body.${f}:isset = false`).join(" && ");
  const WIR_NEEDS_EDIT = `(@request.body.scope:isset = false || @request.body.scope != 'wir' || ${ME}.perm_cal = 'edit')`;
  const links = new Collection({
    type: "base", name: "cal_links",
    fields: [
      { name: "family", type: "relation", collectionId: families.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "member", type: "relation", collectionId: members.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: "name", type: "text", max: 40, required: true },
      { name: "color", type: "text", max: 7, pattern: "^(#[0-9a-fA-F]{6})?$" },
      { name: "scope", type: "select", values: ["me", "wir"], maxSelect: 1, required: true },
      { name: "url", type: "text", max: 1000, required: true, hidden: true },
      { name: "status", type: "select", values: ["pending", "ok", "error"], maxSelect: 1 },
      { name: "last_ok", type: "date" },
      { name: "last_error", type: "text", max: 200 },
      { name: "events", type: "json", maxSize: 400000 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE INDEX idx_cal_links_family ON cal_links (family)", "CREATE INDEX idx_cal_links_member ON cal_links (member)"],
  });
  links.listRule = `${ACTIVE} && (member = ${ME} || (scope = 'wir' && ${SEES} && ${OWNER_ACTIVE}))`;
  links.viewRule = links.listRule;
  links.createRule = `${ACTIVE} && ${SEES} && @request.body.member = ${ME} && ${WIR_NEEDS_EDIT} && ${SERVER_ONLY}`;
  links.updateRule = `member = ${ME} && ${ACTIVE} && ${SEES} && @request.body.family:changed = false && @request.body.member:changed = false && ${WIR_NEEDS_EDIT} && ${SERVER_ONLY}`;
  links.deleteRule = `member = ${ME}`;
  app.save(links);
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("cal_links")); } catch (e) { /* already gone */ }
});
