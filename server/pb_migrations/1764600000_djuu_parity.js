/// <reference path="../pb_data/types.d.ts" />
// 4 Dec 2026 (v0.95):
// - Admins are equal: an admin's own person record (name, photo, colour, phone, …) is changed by that admin only, and no admin
//   removes or demotes another admin (djuu.pb.js /member, /remove). Before, only the founder had this protection.
// - invites.admin: an adult invited as admin joins as admin (only for the family group).
// - members.phone: an optional phone number of an adult, seen by everyone in the Wir (helpers too). Set by the person
//   (or by an admin for an adult without an account); children and dogs have none (djuu.pb.js clears it).
// - places.helpers: a shared place can also be shown to the helpers (e.g. the Kita or the home address for the babysitter).
//   The owner decides per place; shared places stay hidden from helpers unless this is on.
const ME = "@request.auth.member";
const FIXED = "@request.body.family:changed = false";
const SAME = `family = ${ME}.family && (${ME}.access_until = '' || ${ME}.access_until > @now)`;
const managed = ["user", "grp", "is_admin", "access_until", "email", "cal_token", "perm_shop", "perm_errands", "perm_cal", "perm_saved", "perm_care"]
  .map((f) => `@request.body.${f}:isset = false`).join(" && ");
const looks = `((@request.body.photo:changed = false && @request.body.color:changed = false) || id = ${ME}.id || (${ME}.is_admin = true && (user = '' || grp = 'helper')))`;
const founderOwn = `(family.founder = '' || family.founder != id || id = ${ME}.id)`;
const adminOwn = `(is_admin = false || id = ${ME}.id)`;
const who = `(${ME}.is_admin = true || id = ${ME}.id || (${ME}.grp = 'family' && kind != 'adult'))`;
const rule = (own) => `${SAME} && ${managed} && ${FIXED} && @request.body.kind:changed = false && ${who} && ${looks} && ${own}`;
const PLACES_OLD = `owner = @request.auth.id || (shared = true && family != '' && family = ${ME}.family && ${ME}.grp != 'helper')`;
const PLACES_NEW = `owner = @request.auth.id || (shared = true && family != '' && family = ${ME}.family && (${ME}.grp != 'helper' || (helpers = true && (${ME}.access_until = '' || ${ME}.access_until > @now))))`;

migrate((app) => {
  const invites = app.findCollectionByNameOrId("invites");
  invites.fields.add(new BoolField({ name: "admin" }));
  app.save(invites);
  const members = app.findCollectionByNameOrId("members");
  members.fields.add(new TextField({ name: "phone", max: 40 }));
  members.updateRule = rule(adminOwn);
  app.save(members);
  const places = app.findCollectionByNameOrId("places");
  places.fields.add(new BoolField({ name: "helpers" }));
  places.listRule = PLACES_NEW;
  places.viewRule = PLACES_NEW;
  app.save(places);
}, (app) => {
  const places = app.findCollectionByNameOrId("places");
  places.fields.removeByName("helpers");
  places.listRule = PLACES_OLD;
  places.viewRule = PLACES_OLD;
  app.save(places);
  const members = app.findCollectionByNameOrId("members");
  members.fields.removeByName("phone");
  members.updateRule = rule(founderOwn);
  app.save(members);
  const invites = app.findCollectionByNameOrId("invites");
  invites.fields.removeByName("admin");
  app.save(invites);
});
