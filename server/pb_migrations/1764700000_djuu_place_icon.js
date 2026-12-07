/// <reference path="../pb_data/types.d.ts" />
// 7 Dec 2026 (v1.00): places.icon, the symbol the owner chose for a place in Meine Orte (house, blocks, bag …), shown on the
// map and in the list, also to the family when the place is shared. Empty = the app picks it from the name. Only short
// lowercase names: the app draws only the symbols it knows.
migrate((app) => {
  const places = app.findCollectionByNameOrId("places");
  places.fields.add(new TextField({ name: "icon", max: 20, pattern: "^[a-z]*$" }));
  app.save(places);
}, (app) => {
  const places = app.findCollectionByNameOrId("places");
  places.fields.removeByName("icon");
  app.save(places);
});
