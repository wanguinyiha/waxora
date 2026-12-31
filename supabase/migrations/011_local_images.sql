-- ============================================
-- Waxora: Serve the seeded photos from the app
-- Migration: 011_local_images
-- ============================================
-- Run only AFTER deploying a release that contains public/images/studio/,
-- otherwise these images will 404. Only the six seeded photos are repointed.

UPDATE gallery_images
SET src = regexp_replace(
  src,
  'https://images\.unsplash\.com/(photo-(1470259078422-826894b933aa|1487412947147-5cebf100ffc2|1516975080664-ed2fc6a32937|1519415510236-718bdfcd89c8|1522337360788-8b13dee7a37e|1560750588-73207b1ef5b8))[^"]*',
  '/images/studio/\1.jpg',
  'g'
)
WHERE src LIKE 'https://images.unsplash.com/%';

UPDATE site_settings
SET value = regexp_replace(
  value::text,
  'https://images\.unsplash\.com/(photo-(1470259078422-826894b933aa|1487412947147-5cebf100ffc2|1516975080664-ed2fc6a32937|1519415510236-718bdfcd89c8|1522337360788-8b13dee7a37e|1560750588-73207b1ef5b8))[^"]*',
  '/images/studio/\1.jpg',
  'g'
)::jsonb
WHERE key IN ('hero_images', 'about_hero_image');
