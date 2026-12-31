-- ============================================
-- Waxora: Prevent overlapping active bookings
-- Migration: 009_prevent_double_booking
-- ============================================
-- The app checks availability before inserting, but two simultaneous requests
-- can both pass that check. This makes the database reject the second one.
--
-- Adding the constraint fails if overlapping active bookings already exist.
-- Find them first:
--
--   SELECT a.id, b.id, a.appointment_date, a.start_time, b.start_time
--   FROM bookings a
--   JOIN bookings b
--     ON a.appointment_date = b.appointment_date AND a.id < b.id
--    AND a.start_time < b.end_time AND b.start_time < a.end_time
--   WHERE a.status IN ('pending', 'confirmed')
--     AND b.status IN ('pending', 'confirmed');

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_no_overlap;

ALTER TABLE bookings
  ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (
    tsrange(appointment_date + start_time, appointment_date + end_time) WITH &&
  )
  WHERE (status IN ('pending', 'confirmed'));
