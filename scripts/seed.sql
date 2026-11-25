-- Local development seed. Run with: pnpm db:seed:local

INSERT OR IGNORE INTO countries (id, iso2, name, phone_code, default_distance_unit, currency)
VALUES ('01COUNTRY0000000000000000', 'US', 'United States', '+1', 'mi', 'USD');

INSERT OR IGNORE INTO states (id, country_id, name, code, lat, lng)
VALUES ('01STATE000000000000000000', '01COUNTRY0000000000000000', 'California', 'CA', 36.7783, -119.4179);

INSERT OR IGNORE INTO cities (id, state_id, country_id, name, lat, lng, timezone, population)
VALUES ('01CITY0000000000000000000', '01STATE000000000000000000', '01COUNTRY0000000000000000', 'Los Angeles', 34.0522, -118.2437, 'America/Los_Angeles', 3898747);

INSERT OR IGNORE INTO users (id, google_sub, email, email_verified, created_at, last_active_at, status, is_admin) VALUES
  ('01USER00000000000000000001', 'seed-google-01', 'person01@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000002', 'seed-google-02', 'person02@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000003', 'seed-google-03', 'person03@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000004', 'seed-google-04', 'person04@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000005', 'seed-google-05', 'person05@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000006', 'seed-google-06', 'person06@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000007', 'seed-google-07', 'person07@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000008', 'seed-google-08', 'person08@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000009', 'seed-google-09', 'person09@example.com', 1, 1763664000, 1763664000, 'active', 0),
  ('01USER00000000000000000010', 'seed-google-10', 'person10@example.com', 1, 1763664000, 1763664000, 'active', 0);

INSERT OR IGNORE INTO profiles
  (user_id, display_name, dob, gender, bio, language_codes, country_code, state_id, city_id, lat_coarse, lng_coarse, geohash6, timezone, distance_unit, onboarding_step, onboarding_done_at)
SELECT id, 'Person ' || substr(id, -2), '1995-06-15', 'unspecified', 'Local seed profile', '["en"]', 'US', '01STATE000000000000000000', '01CITY0000000000000000000', 34.0522, -118.2437, '9qh0', 'America/Los_Angeles', 'mi', 5, 1763664000
FROM users WHERE google_sub LIKE 'seed-google-%';

INSERT OR IGNORE INTO preferences
  (user_id, seeking_genders, age_min, age_max, max_distance_km, same_country_only, intent, intent_note, availability_mask, can_host, vibe_tags, dealbreakers, visibility)
SELECT id, '["any"]', 18, 99, 50, 1, 'flexible', 'Open to meeting locally', 0, NULL, '["easygoing"]', '[]', 'everyone'
FROM users WHERE google_sub LIKE 'seed-google-%';

INSERT OR IGNORE INTO user_signals
  (user_id, pref_vector, impressions_today, impressions_day, likes_sent_today, response_rate, updated_at)
SELECT id, '[0.5,0.5,0.5]', 0, '2026-11-21', 0, 0.0, 1763664000
FROM users WHERE google_sub LIKE 'seed-google-%';
