-- 02/12/2026 (after parkingorly.fr, choice A): the « Comparatif » look for a parking's site.
ALTER TABLE "operator_sites" DROP CONSTRAINT "operator_sites_theme";
ALTER TABLE "operator_sites"
  ADD CONSTRAINT "operator_sites_theme" CHECK ("theme" IN ('simple', 'showcase', 'night', 'postcard', 'home', 'express', 'park', 'valet', 'prestige', 'compare'));
