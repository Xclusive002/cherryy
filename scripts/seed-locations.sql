-- Bootstrap sample only. This intentionally contains no test accounts.
-- It is not the global location catalogue required for production launch.
-- Replace/extend with the approved worldwide city dataset before production seeding.

INSERT OR IGNORE INTO countries (id, iso2, name, default_distance_unit, currency)
VALUES ('01COUNTRY0000000000000000', 'US', 'United States', 'mi', 'USD');

INSERT OR IGNORE INTO states (id, country_id, name, code, lat, lng)
VALUES (
  '01STATE000000000000000000',
  '01COUNTRY0000000000000000',
  'California',
  'CA',
  36.7783,
  -119.4179
);

INSERT OR IGNORE INTO cities (
  id,
  state_id,
  country_id,
  name,
  lat,
  lng,
  timezone,
  population
)
VALUES (
  '01CITY0000000000000000000',
  '01STATE000000000000000000',
  '01COUNTRY0000000000000000',
  'Los Angeles',
  34.0522,
  -118.2437,
  'America/Los_Angeles',
  3898747
);
