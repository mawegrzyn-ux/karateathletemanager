require("dotenv").config();

const { createHash } = require("crypto");
const pool = require("../src/db/pool");

const migrations = [
  `CREATE TABLE IF NOT EXISTS nk_athletes (
     id              SERIAL PRIMARY KEY,
     first_name      VARCHAR(100) NOT NULL,
     last_name       VARCHAR(100) NOT NULL,
     date_of_birth   DATE,
     email           VARCHAR(200),
     phone           VARCHAR(50),
     emergency_name  VARCHAR(200),
     emergency_phone VARCHAR(50),
     belt            VARCHAR(50) NOT NULL DEFAULT 'white',
     join_date       DATE NOT NULL DEFAULT CURRENT_DATE,
     photo_url       TEXT,
     medical_notes   TEXT,
     is_active       BOOLEAN NOT NULL DEFAULT TRUE,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_coaches (
     id              SERIAL PRIMARY KEY,
     first_name      VARCHAR(100) NOT NULL,
     last_name       VARCHAR(100) NOT NULL,
     email           VARCHAR(200),
     phone           VARCHAR(50),
     qualifications  TEXT,
     role            VARCHAR(50) NOT NULL DEFAULT 'assistant',
     athlete_id      INTEGER REFERENCES nk_athletes(id) ON DELETE SET NULL,
     is_active       BOOLEAN NOT NULL DEFAULT TRUE,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_classes (
     id              SERIAL PRIMARY KEY,
     name            VARCHAR(150) NOT NULL,
     class_type      VARCHAR(50) NOT NULL DEFAULT 'general',
     age_group       VARCHAR(50),
     location        VARCHAR(150),
     max_capacity    INTEGER,
     coach_id        INTEGER REFERENCES nk_coaches(id) ON DELETE SET NULL,
     is_active       BOOLEAN NOT NULL DEFAULT TRUE,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_sessions (
     id              SERIAL PRIMARY KEY,
     class_id        INTEGER NOT NULL REFERENCES nk_classes(id) ON DELETE CASCADE,
     session_date    DATE NOT NULL,
     start_time      TIME,
     end_time        TIME,
     status          VARCHAR(50) NOT NULL DEFAULT 'scheduled',
     substitute_coach_id INTEGER REFERENCES nk_coaches(id) ON DELETE SET NULL,
     notes           TEXT,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_attendance (
     id              SERIAL PRIMARY KEY,
     session_id      INTEGER NOT NULL REFERENCES nk_sessions(id) ON DELETE CASCADE,
     athlete_id      INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     checked_in_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     checked_in_by   VARCHAR(50) NOT NULL DEFAULT 'coach',
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (session_id, athlete_id)
  )`,

  `CREATE TABLE IF NOT EXISTS nk_grades (
     id              SERIAL PRIMARY KEY,
     athlete_id      INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     belt            VARCHAR(50) NOT NULL,
     graded_at       DATE NOT NULL DEFAULT CURRENT_DATE,
     grading_body    VARCHAR(150),
     examiner        VARCHAR(150),
     passed          BOOLEAN NOT NULL DEFAULT TRUE,
     next_grade_due  DATE,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_competitions (
     id              SERIAL PRIMARY KEY,
     name            VARCHAR(200) NOT NULL,
     competition_date DATE NOT NULL,
     location        VARCHAR(200),
     category        VARCHAR(100),
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_competition_entries (
     id              SERIAL PRIMARY KEY,
     competition_id  INTEGER NOT NULL REFERENCES nk_competitions(id) ON DELETE CASCADE,
     athlete_id      INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     category        VARCHAR(100),
     result          VARCHAR(50),
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (competition_id, athlete_id, category)
  )`,

  `CREATE TABLE IF NOT EXISTS nk_announcements (
     id              SERIAL PRIMARY KEY,
     title           VARCHAR(200) NOT NULL,
     body            TEXT NOT NULL,
     published_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_settings (
     key             VARCHAR(100) PRIMARY KEY,
     value           TEXT,
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_users (
     id              SERIAL PRIMARY KEY,
     email           VARCHAR(200) NOT NULL UNIQUE,
     password_hash   TEXT NOT NULL,
     role            VARCHAR(20) CHECK (role IN ('admin', 'coach', 'athlete', 'parent')),
     status          VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
     athlete_id      INTEGER REFERENCES nk_athletes(id) ON DELETE SET NULL,
     coach_id        INTEGER REFERENCES nk_coaches(id) ON DELETE SET NULL,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_parent_athletes (
     user_id         INTEGER NOT NULL REFERENCES nk_users(id) ON DELETE CASCADE,
     athlete_id      INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     PRIMARY KEY (user_id, athlete_id)
  )`,

  `ALTER TABLE nk_users
     ADD COLUMN IF NOT EXISTS first_name VARCHAR(100),
     ADD COLUMN IF NOT EXISTS last_name  VARCHAR(100),
     ADD COLUMN IF NOT EXISTS phone      VARCHAR(50)`,

  `CREATE TABLE IF NOT EXISTS nk_associations (
     id             SERIAL PRIMARY KEY,
     name           VARCHAR(200) NOT NULL,
     description    TEXT,
     contact_email  VARCHAR(200),
     contact_phone  VARCHAR(50),
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_clubs (
     id             SERIAL PRIMARY KEY,
     name           VARCHAR(200) NOT NULL,
     association_id INTEGER REFERENCES nk_associations(id) ON DELETE SET NULL,
     location       VARCHAR(200),
     contact_email  VARCHAR(200),
     contact_phone  VARCHAR(50),
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_athlete_clubs (
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     club_id    INTEGER NOT NULL REFERENCES nk_clubs(id) ON DELETE CASCADE,
     PRIMARY KEY (athlete_id, club_id)
  )`,

  `CREATE TABLE IF NOT EXISTS nk_coach_clubs (
     coach_id INTEGER NOT NULL REFERENCES nk_coaches(id) ON DELETE CASCADE,
     club_id  INTEGER NOT NULL REFERENCES nk_clubs(id) ON DELETE CASCADE,
     PRIMARY KEY (coach_id, club_id)
  )`,

  `ALTER TABLE nk_coach_clubs
     ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE`,

  `CREATE TABLE IF NOT EXISTS nk_coach_associations (
     coach_id       INTEGER NOT NULL REFERENCES nk_coaches(id) ON DELETE CASCADE,
     association_id INTEGER NOT NULL REFERENCES nk_associations(id) ON DELETE CASCADE,
     PRIMARY KEY (coach_id, association_id)
  )`,

  `ALTER TABLE nk_users
     ADD COLUMN IF NOT EXISTS wants_athlete BOOLEAN NOT NULL DEFAULT FALSE,
     ADD COLUMN IF NOT EXISTS wants_coach   BOOLEAN NOT NULL DEFAULT FALSE,
     ADD COLUMN IF NOT EXISTS requested_club_id INTEGER REFERENCES nk_clubs(id) ON DELETE SET NULL`,

  `ALTER TABLE nk_users
     ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE`,

  `UPDATE nk_users SET is_admin = TRUE WHERE role = 'admin'`,

  `UPDATE nk_users SET is_admin = TRUE WHERE email = 'mawegrzyn@gmail.com'`,

  `ALTER TABLE nk_athletes
     ADD COLUMN IF NOT EXISTS link_pin VARCHAR(6),
     ADD COLUMN IF NOT EXISTS link_pin_expires_at TIMESTAMPTZ`,

  `CREATE TABLE IF NOT EXISTS nk_events (
     id          SERIAL PRIMARY KEY,
     title       VARCHAR(200) NOT NULL,
     event_type  VARCHAR(30) NOT NULL CHECK (event_type IN
                   ('competition','squad_session','training','travel',
                    'time_off','seminar','training_camp')),
     start_date  DATE NOT NULL,
     end_date    DATE NOT NULL,
     location    VARCHAR(200),
     notes       TEXT,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_event_athletes (
     event_id   INTEGER NOT NULL REFERENCES nk_events(id) ON DELETE CASCADE,
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     PRIMARY KEY (event_id, athlete_id)
  )`,

  `CREATE TABLE IF NOT EXISTS nk_event_items (
     id          SERIAL PRIMARY KEY,
     event_id    INTEGER NOT NULL REFERENCES nk_events(id) ON DELETE CASCADE,
     item_type   VARCHAR(30) NOT NULL CHECK (item_type IN
                   ('competition','squad_session','training','travel',
                    'time_off','seminar','training_camp','rest','other')),
     title       VARCHAR(200) NOT NULL,
     item_date   DATE NOT NULL,
     start_time  TIME,
     end_time    TIME,
     notes       TEXT,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `UPDATE nk_event_items
     SET start_time = '09:00', end_time = '10:00'
     WHERE start_time IS NULL OR end_time IS NULL`,

  `ALTER TABLE nk_event_items
     ALTER COLUMN start_time SET NOT NULL,
     ALTER COLUMN end_time SET NOT NULL`,

  `CREATE TABLE IF NOT EXISTS nk_training_modules (
     id               SERIAL PRIMARY KEY,
     title            VARCHAR(200) NOT NULL,
     explanation      TEXT,
     video_url        VARCHAR(500),
     duration_seconds INTEGER,
     created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS nk_training_module_sets (
     id        SERIAL PRIMARY KEY,
     module_id INTEGER NOT NULL REFERENCES nk_training_modules(id) ON DELETE CASCADE,
     position  INTEGER NOT NULL,
     reps      INTEGER NOT NULL
  )`,

  `ALTER TABLE nk_event_items
     ADD COLUMN IF NOT EXISTS training_module_id INTEGER
       REFERENCES nk_training_modules(id) ON DELETE SET NULL`,

  `CREATE TABLE IF NOT EXISTS nk_katas (
     id         SERIAL PRIMARY KEY,
     name       VARCHAR(200) NOT NULL UNIQUE,
     style      VARCHAR(50),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // Best-effort starting list of well-known traditional/WKF-style katas
  // across the four major styles. Not guaranteed to exactly match the
  // current official WKF kata list from memory alone — fully editable
  // afterward via the admin Katas page.
  `INSERT INTO nk_katas (name, style) VALUES
     ('Heian Shodan', 'Shotokan'),
     ('Heian Nidan', 'Shotokan'),
     ('Heian Sandan', 'Shotokan'),
     ('Heian Yondan', 'Shotokan'),
     ('Heian Godan', 'Shotokan'),
     ('Tekki Shodan', 'Shotokan'),
     ('Tekki Nidan', 'Shotokan'),
     ('Tekki Sandan', 'Shotokan'),
     ('Bassai Dai', 'Shotokan'),
     ('Bassai Sho', 'Shotokan'),
     ('Kanku Dai', 'Shotokan'),
     ('Kanku Sho', 'Shotokan'),
     ('Empi', 'Shotokan'),
     ('Jion', 'Shotokan'),
     ('Jitte', 'Shotokan'),
     ('Hangetsu', 'Shotokan'),
     ('Gankaku', 'Shotokan'),
     ('Chinte', 'Shotokan'),
     ('Meikyo', 'Shotokan'),
     ('Nijushiho', 'Shotokan'),
     ('Sochin', 'Shotokan'),
     ('Unsu', 'Shotokan'),
     ('Wankan', 'Shotokan'),
     ('Gojushiho Dai', 'Shotokan'),
     ('Gojushiho Sho', 'Shotokan'),
     ('Gekisai Dai Ichi', 'Goju-ryu'),
     ('Gekisai Dai Ni', 'Goju-ryu'),
     ('Saifa', 'Goju-ryu'),
     ('Seiyunchin', 'Goju-ryu'),
     ('Shisochin', 'Goju-ryu'),
     ('Sanseiru', 'Goju-ryu'),
     ('Seipai', 'Goju-ryu'),
     ('Seisan', 'Goju-ryu'),
     ('Suparinpei', 'Goju-ryu'),
     ('Kururunfa', 'Goju-ryu'),
     ('Tensho', 'Goju-ryu'),
     ('Sanchin', 'Goju-ryu'),
     ('Matsukaze', 'Shito-ryu'),
     ('Seienchin', 'Shito-ryu'),
     ('Nipaipo', 'Shito-ryu'),
     ('Chatanyara Kushanku', 'Shito-ryu'),
     ('Rohai', 'Shito-ryu'),
     ('Pinan Shodan', 'Wado-ryu'),
     ('Pinan Nidan', 'Wado-ryu'),
     ('Pinan Sandan', 'Wado-ryu'),
     ('Pinan Yondan', 'Wado-ryu'),
     ('Pinan Godan', 'Wado-ryu'),
     ('Naihanchi', 'Wado-ryu'),
     ('Seishan', 'Wado-ryu'),
     ('Chinto', 'Wado-ryu'),
     ('Niseishi', 'Wado-ryu'),
     ('Kushanku', 'Wado-ryu')
   ON CONFLICT (name) DO NOTHING`,

  `ALTER TABLE nk_katas ADD COLUMN IF NOT EXISTS wkf_number INTEGER`,

  // Best-effort WKF Kata List numbers (numbered within each style, as
  // published on the official WKF kata scoresheet). Not guaranteed to
  // exactly match the current official WKF document from memory alone,
  // especially for the Shito-ryu subset (whose full official list runs
  // to 40+ katas and is only partially seeded here) — fully editable
  // afterward via the admin Katas page.
  `UPDATE nk_katas SET wkf_number = v.num FROM (VALUES
     ('Bassai Dai', 1), ('Bassai Sho', 2), ('Kanku Dai', 3), ('Kanku Sho', 4),
     ('Empi', 5), ('Jion', 6), ('Jitte', 7), ('Hangetsu', 8), ('Gankaku', 9),
     ('Chinte', 10), ('Meikyo', 11), ('Nijushiho', 12), ('Sochin', 13),
     ('Unsu', 14), ('Wankan', 15), ('Gojushiho Sho', 16), ('Gojushiho Dai', 17),
     ('Heian Shodan', 18), ('Heian Nidan', 19), ('Heian Sandan', 20),
     ('Heian Yondan', 21), ('Heian Godan', 22), ('Tekki Shodan', 23),
     ('Tekki Nidan', 24), ('Tekki Sandan', 25)
   ) AS v(name, num) WHERE nk_katas.name = v.name AND nk_katas.style = 'Shotokan'`,

  `UPDATE nk_katas SET wkf_number = v.num FROM (VALUES
     ('Saifa', 1), ('Seiyunchin', 2), ('Shisochin', 3), ('Sanseiru', 4),
     ('Seipai', 5), ('Seisan', 6), ('Suparinpei', 7), ('Kururunfa', 8),
     ('Sanchin', 9), ('Tensho', 10), ('Gekisai Dai Ichi', 11), ('Gekisai Dai Ni', 12)
   ) AS v(name, num) WHERE nk_katas.name = v.name AND nk_katas.style = 'Goju-ryu'`,

  `UPDATE nk_katas SET wkf_number = v.num FROM (VALUES
     ('Pinan Shodan', 1), ('Pinan Nidan', 2), ('Pinan Sandan', 3),
     ('Pinan Yondan', 4), ('Pinan Godan', 5), ('Kushanku', 6),
     ('Naihanchi', 7), ('Seishan', 8), ('Chinto', 9), ('Niseishi', 10)
   ) AS v(name, num) WHERE nk_katas.name = v.name AND nk_katas.style = 'Wado-ryu'`,

  `UPDATE nk_katas SET wkf_number = v.num FROM (VALUES
     ('Matsukaze', 1), ('Seienchin', 2), ('Nipaipo', 3),
     ('Chatanyara Kushanku', 4), ('Rohai', 5)
   ) AS v(name, num) WHERE nk_katas.name = v.name AND nk_katas.style = 'Shito-ryu'`,

  `ALTER TABLE nk_event_items
     ADD COLUMN IF NOT EXISTS kata_id INTEGER
       REFERENCES nk_katas(id) ON DELETE SET NULL`,

  `ALTER TABLE nk_event_items DROP CONSTRAINT IF EXISTS nk_event_items_item_type_check;
   ALTER TABLE nk_event_items ADD CONSTRAINT nk_event_items_item_type_check
     CHECK (item_type IN ('competition','squad_session','training','travel',
       'time_off','seminar','training_camp','rest','other','kata_performance'))`,

  `CREATE TABLE IF NOT EXISTS nk_karate_styles (
     id         SERIAL PRIMARY KEY,
     name       VARCHAR(100) NOT NULL UNIQUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // Seeded to match the style strings already used on nk_katas; admin can
  // add more (Kyokushin, Uechi-ryu, etc.) via the admin Karate Styles page.
  `INSERT INTO nk_karate_styles (name) VALUES
     ('Shotokan'), ('Goju-ryu'), ('Shito-ryu'), ('Wado-ryu')
   ON CONFLICT (name) DO NOTHING`,

  `CREATE TABLE IF NOT EXISTS nk_athlete_styles (
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     style_id   INTEGER NOT NULL REFERENCES nk_karate_styles(id) ON DELETE CASCADE,
     PRIMARY KEY (athlete_id, style_id)
  )`,

  `CREATE TABLE IF NOT EXISTS nk_club_styles (
     club_id  INTEGER NOT NULL REFERENCES nk_clubs(id) ON DELETE CASCADE,
     style_id INTEGER NOT NULL REFERENCES nk_karate_styles(id) ON DELETE CASCADE,
     PRIMARY KEY (club_id, style_id)
  )`,

  // Training modules are now a session plan made of ordered exercise/rest
  // items rather than a single exercise with a flat rep list — those
  // per-exercise fields (video, duration) move onto each item instead.
  `ALTER TABLE nk_training_modules
     DROP COLUMN IF EXISTS video_url,
     DROP COLUMN IF EXISTS duration_seconds`,

  `DROP TABLE IF EXISTS nk_training_module_sets`,

  `CREATE TABLE IF NOT EXISTS nk_training_module_items (
     id               SERIAL PRIMARY KEY,
     module_id        INTEGER NOT NULL REFERENCES nk_training_modules(id) ON DELETE CASCADE,
     position         INTEGER NOT NULL,
     item_type        VARCHAR(20) NOT NULL CHECK (item_type IN ('exercise', 'rest')),
     name             VARCHAR(200),
     explanation      TEXT,
     video_url        VARCHAR(500),
     sets             INTEGER,
     reps             INTEGER,
     duration_seconds INTEGER
  )`,

  `ALTER TABLE nk_events
     ADD COLUMN IF NOT EXISTS start_time TIME,
     ADD COLUMN IF NOT EXISTS end_time TIME`,

  // The earlier wkf_number seed above was wrong: it numbered each style's
  // katas 1..N independently, but the official WKF Kata List (per the
  // reference document supplied 2026-07-10) is a single list of 102
  // katas in alphabetical order, numbered 1-102 across all styles. This
  // replaces those per-style numbers with the correct global numbers,
  // matched by name (including the couple of spelling variants already
  // present in our seed, e.g. "Chatanyara Kushanku" for the official
  // "Chatanyara Kusanku").
  `UPDATE nk_katas SET wkf_number = v.num FROM (VALUES
     ('Anan', 1), ('Anan Dai', 2), ('Ananko', 3), ('Aoyagi', 4), ('Bassai', 5),
     ('Bassai Dai', 6), ('Bassai Sho', 7),
     ('Chatanyara Kusanku', 8), ('Chatanyara Kushanku', 8),
     ('Chibana No Kushanku', 9), ('Chinte', 10), ('Chinto', 11), ('Empi', 12),
     ('Fukyugata Ichi', 13), ('Fukyugata Ni', 14), ('Gankaku', 15), ('Garyu', 16),
     ('Gekisai (Geksai) 1', 17), ('Gekisai Dai Ichi', 17),
     ('Gekisai (Geksai) 2', 18), ('Gekisai Dai Ni', 18),
     ('Gojushiho', 19), ('Gojushiho Dai', 20), ('Gojushiho Sho', 21),
     ('Hakucho', 22), ('Hangetsu', 23), ('Haufa (Haffa)', 24),
     ('Heian Shodan', 25), ('Heian Nidan', 26), ('Heian Sandan', 27),
     ('Heian Yondan', 28), ('Heian Godan', 29), ('Heiku', 30),
     ('Ishimine Bassai', 31), ('Itosu Rohai Shodan', 32),
     ('Itosu Rohai Nidan', 33), ('Itosu Rohai Sandan', 34),
     ('Jiin', 35), ('Jion', 36), ('Jitte', 37), ('Juroku', 38), ('Kanchin', 39),
     ('Kanku Dai', 40), ('Kanku Sho', 41), ('Kanshu', 42),
     ('Kishimoto No Kushanku', 43), ('Kousoukun', 44), ('Kousoukun Dai', 45),
     ('Kousoukun Sho', 46), ('Kururunfa', 47), ('Kusanku', 48), ('Kushanku', 48),
     ('Kyan No Chinto', 49), ('Kyan No Wanshu', 50), ('Matsukaze', 51),
     ('Matsumura Bassai', 52), ('Matsumura Rohai', 53), ('Meikyo', 54),
     ('Myojo', 55), ('Naifanchin Shodan', 56), ('Naifanchin Nidan', 57),
     ('Naifanchin Sandan', 58), ('Naihanchi', 59), ('Nijushiho', 60),
     ('Nipaipo', 61), ('Niseishi', 62), ('Ohan', 63), ('Ohan Dai', 64),
     ('Oyadomari No Passai', 65), ('Pachu', 66), ('Paiku', 67), ('Papuren', 68),
     ('Passai', 69), ('Pinan Shodan', 70), ('Pinan Nidan', 71),
     ('Pinan Sandan', 72), ('Pinan Yondan', 73), ('Pinan Godan', 74),
     ('Rohai', 75), ('Saifa', 76), ('Sanchin', 77), ('Sansai', 78),
     ('Sanseiru', 79), ('Sanseru', 80), ('Seichin', 81),
     ('Seienchin (Seiyunchin)', 82), ('Seienchin', 82), ('Seiyunchin', 82),
     ('Seipai', 83), ('Seiryu', 84), ('Seishan', 85),
     ('Seisan (Sesan)', 86), ('Seisan', 86), ('Shiho Kousoukun', 87),
     ('Shinpa', 88), ('Shinsei', 89), ('Shisochin', 90), ('Sochin', 91),
     ('Suparinpei', 92), ('Tekki Shodan', 93), ('Tekki Nidan', 94),
     ('Tekki Sandan', 95), ('Tensho', 96), ('Tomari Bassai', 97),
     ('Unshu', 98), ('Unsu', 99), ('Useishi', 100), ('Wankan', 101), ('Wanshu', 102)
   ) AS v(name, num) WHERE nk_katas.name = v.name`,

  // Fill in the katas from the official list that our earlier best-effort
  // seed was missing entirely, so the library matches the reference
  // document in full. No style is set for these (the official list
  // isn't organized by style) — admins can tag one via the Katas page.
  `INSERT INTO nk_katas (name, wkf_number) VALUES
     ('Anan', 1), ('Anan Dai', 2), ('Ananko', 3), ('Aoyagi', 4), ('Bassai', 5),
     ('Chibana No Kushanku', 9), ('Fukyugata Ichi', 13), ('Fukyugata Ni', 14),
     ('Garyu', 16), ('Gojushiho', 19), ('Hakucho', 22), ('Haufa (Haffa)', 24),
     ('Heiku', 30), ('Ishimine Bassai', 31), ('Itosu Rohai Shodan', 32),
     ('Itosu Rohai Nidan', 33), ('Itosu Rohai Sandan', 34), ('Jiin', 35),
     ('Juroku', 38), ('Kanchin', 39), ('Kanshu', 42),
     ('Kishimoto No Kushanku', 43), ('Kousoukun', 44), ('Kousoukun Dai', 45),
     ('Kousoukun Sho', 46), ('Kyan No Chinto', 49), ('Kyan No Wanshu', 50),
     ('Matsumura Bassai', 52), ('Matsumura Rohai', 53), ('Myojo', 55),
     ('Naifanchin Shodan', 56), ('Naifanchin Nidan', 57), ('Naifanchin Sandan', 58),
     ('Ohan', 63), ('Ohan Dai', 64), ('Oyadomari No Passai', 65), ('Pachu', 66),
     ('Paiku', 67), ('Papuren', 68), ('Passai', 69), ('Sansai', 78),
     ('Sanseru', 80), ('Seichin', 81), ('Seiryu', 84), ('Shiho Kousoukun', 87),
     ('Shinpa', 88), ('Shinsei', 89), ('Tomari Bassai', 97), ('Unshu', 98),
     ('Useishi', 100), ('Wanshu', 102)
   ON CONFLICT (name) DO NOTHING`,

  `ALTER TABLE nk_training_module_items
     ADD COLUMN IF NOT EXISTS image_url VARCHAR(500)`,

  `CREATE TABLE IF NOT EXISTS nk_coach_roles (
     id         SERIAL PRIMARY KEY,
     name       VARCHAR(100) NOT NULL UNIQUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // Seeded to match the role strings already used on nk_coaches; admin
  // can add more (e.g. "fitness coach") via the admin Coach Roles page.
  `INSERT INTO nk_coach_roles (name) VALUES
     ('head coach'), ('assistant')
   ON CONFLICT (name) DO NOTHING`,

  `CREATE TABLE IF NOT EXISTS nk_coach_styles (
     coach_id INTEGER NOT NULL REFERENCES nk_coaches(id) ON DELETE CASCADE,
     style_id INTEGER NOT NULL REFERENCES nk_karate_styles(id) ON DELETE CASCADE,
     PRIMARY KEY (coach_id, style_id)
  )`,

  // A user account can own more than one athlete/coach profile (e.g. two
  // separate club registrations). nk_users.athlete_id/coach_id remain as
  // the "currently active" profile pointer used everywhere else in the
  // app; these tables hold the full set the user can switch between.
  `CREATE TABLE IF NOT EXISTS nk_user_athletes (
     user_id    INTEGER NOT NULL REFERENCES nk_users(id) ON DELETE CASCADE,
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     PRIMARY KEY (user_id, athlete_id)
  )`,

  `CREATE TABLE IF NOT EXISTS nk_user_coaches (
     user_id  INTEGER NOT NULL REFERENCES nk_users(id) ON DELETE CASCADE,
     coach_id INTEGER NOT NULL REFERENCES nk_coaches(id) ON DELETE CASCADE,
     PRIMARY KEY (user_id, coach_id)
  )`,

  `INSERT INTO nk_user_athletes (user_id, athlete_id)
     SELECT id, athlete_id FROM nk_users WHERE athlete_id IS NOT NULL
     ON CONFLICT DO NOTHING`,

  `INSERT INTO nk_user_coaches (user_id, coach_id)
     SELECT id, coach_id FROM nk_users WHERE coach_id IS NOT NULL
     ON CONFLICT DO NOTHING`,

  `ALTER TABLE nk_coaches
     ADD COLUMN IF NOT EXISTS photo_url TEXT`,

  // A third profile type, parallel to athletes/coaches: officiates
  // competitions rather than competing or coaching. Kept intentionally
  // minimal (no club/style scoping) to match how little of that applies.
  `CREATE TABLE IF NOT EXISTS nk_referees (
     id              SERIAL PRIMARY KEY,
     first_name      VARCHAR(100) NOT NULL,
     last_name       VARCHAR(100) NOT NULL,
     email           VARCHAR(200),
     phone           VARCHAR(50),
     qualifications  TEXT,
     photo_url       TEXT,
     is_active       BOOLEAN NOT NULL DEFAULT TRUE,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `ALTER TABLE nk_users
     ADD COLUMN IF NOT EXISTS referee_id INTEGER REFERENCES nk_referees(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS wants_referee BOOLEAN NOT NULL DEFAULT FALSE,
     ADD COLUMN IF NOT EXISTS photo_url TEXT`,

  `CREATE TABLE IF NOT EXISTS nk_user_referees (
     user_id     INTEGER NOT NULL REFERENCES nk_users(id) ON DELETE CASCADE,
     referee_id  INTEGER NOT NULL REFERENCES nk_referees(id) ON DELETE CASCADE,
     PRIMARY KEY (user_id, referee_id)
  )`,

  `INSERT INTO nk_user_referees (user_id, referee_id)
     SELECT id, referee_id FROM nk_users WHERE referee_id IS NOT NULL
     ON CONFLICT DO NOTHING`,

  // Safe to rerun every deploy: the DROP happens first each time.
  `ALTER TABLE nk_users DROP CONSTRAINT IF EXISTS nk_users_role_check`,
  `ALTER TABLE nk_users ADD CONSTRAINT nk_users_role_check
     CHECK (role IN ('admin', 'coach', 'athlete', 'parent', 'referee'))`,

  // A top-level event of type 'training' can link a module directly,
  // for simple single-session events that don't need an itinerary
  // breakdown into nested items.
  `ALTER TABLE nk_events
     ADD COLUMN IF NOT EXISTS training_module_id INTEGER
       REFERENCES nk_training_modules(id) ON DELETE SET NULL`,

  // Lets whoever the itinerary item belongs to (athlete/coach/admin) mark
  // it done, same trust level as editing its notes.
  `ALTER TABLE nk_event_items
     ADD COLUMN IF NOT EXISTS completed BOOLEAN NOT NULL DEFAULT FALSE`,

  // Completion/notes move from one shared value per item to one per
  // (item, athlete) pair, since a squad-session item is often assigned to
  // several athletes who each need their own checkbox and coach notes.
  `CREATE TABLE IF NOT EXISTS nk_event_item_athlete_status (
     item_id     INTEGER NOT NULL REFERENCES nk_event_items(id) ON DELETE CASCADE,
     athlete_id  INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     completed   BOOLEAN NOT NULL DEFAULT FALSE,
     notes       TEXT,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (item_id, athlete_id)
  )`,

  // Best-effort carry-over of the old shared completed/notes into the new
  // per-athlete table, only for single-athlete events (unambiguous owner).
  // Guarded by information_schema since nk_event_items.completed is
  // dropped by the statement below on a later run of this same script.
  `DO $$
   BEGIN
     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_name = 'nk_event_items' AND column_name = 'completed'
     ) THEN
       INSERT INTO nk_event_item_athlete_status (item_id, athlete_id, completed, notes)
         SELECT i.id, ea.athlete_id, i.completed, i.notes
         FROM nk_event_items i
         JOIN nk_event_athletes ea ON ea.event_id = i.event_id
         WHERE (i.completed = TRUE OR i.notes IS NOT NULL)
           AND (SELECT COUNT(*) FROM nk_event_athletes ea2 WHERE ea2.event_id = i.event_id) = 1
         ON CONFLICT (item_id, athlete_id) DO NOTHING;
     END IF;
   END $$`,

  `ALTER TABLE nk_event_items DROP COLUMN IF EXISTS completed`,

  // Simple single-block events (no itemized itinerary) still need their
  // own per-athlete status/notes record, same shape as items above.
  `CREATE TABLE IF NOT EXISTS nk_event_athlete_status (
     event_id    INTEGER NOT NULL REFERENCES nk_events(id) ON DELETE CASCADE,
     athlete_id  INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     status      VARCHAR(20) NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'completed', 'failed')),
     notes       TEXT,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (event_id, athlete_id)
  )`,

  // Completion moves from a plain boolean to a three-way status so an
  // athlete/coach can flag a task as failed, not just done-or-not.
  //
  // `completed` is intentionally never dropped: an already-shipped
  // migration statement further up unconditionally re-adds
  // nk_event_items.completed every deploy (its own ADD/DROP pair is
  // self-contained) and, whenever that column exists, backfills into
  // nk_event_item_athlete_status.completed as an INSERT target. Since
  // that guard is satisfied on every future deploy, dropping this
  // column here would break that INSERT permanently. The app itself
  // never reads or writes `completed` after this point.
  `ALTER TABLE nk_event_item_athlete_status
     ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'pending'`,

  // One-time backfill, gated on the status check constraint not existing
  // yet (added at the end of this same migration, permanently, right
  // after) rather than on `completed`'s existence, since `completed`
  // itself is never removed and would otherwise re-run this every
  // deploy, clobbering any status change made after the first deploy.
  `DO $$
   BEGIN
     IF NOT EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'nk_event_item_athlete_status_status_check'
     ) THEN
       UPDATE nk_event_item_athlete_status SET status = 'completed' WHERE completed = TRUE;
     END IF;
   END $$`,

  // Safe to rerun every deploy: the DROP happens first each time.
  `ALTER TABLE nk_event_item_athlete_status
     DROP CONSTRAINT IF EXISTS nk_event_item_athlete_status_status_check`,
  `ALTER TABLE nk_event_item_athlete_status
     ADD CONSTRAINT nk_event_item_athlete_status_status_check
     CHECK (status IN ('pending', 'completed', 'failed'))`,

  // Shared by every occurrence generated from one repeat request, so a
  // "delete whole series" action can find its siblings. Null for
  // manually-created (non-repeating) items.
  `ALTER TABLE nk_event_items ADD COLUMN IF NOT EXISTS recurrence_id UUID`,

  // A club-admin-generated, multi-use, no-expiry token for a shareable
  // join link (unlike nk_athletes.link_pin, which is single-use/short-
  // lived). Null means no active join link for that club.
  `ALTER TABLE nk_clubs ADD COLUMN IF NOT EXISTS join_token VARCHAR(64)`,
  // Safe to rerun every deploy: the DROP happens first each time.
  `ALTER TABLE nk_clubs DROP CONSTRAINT IF EXISTS nk_clubs_join_token_unique`,
  `ALTER TABLE nk_clubs ADD CONSTRAINT nk_clubs_join_token_unique UNIQUE (join_token)`,

  // Squads and groups: club-scoped named athlete collections (e.g. a
  // competition squad, a training-level group), managed by that club's
  // admin. Structurally identical - two separate concepts per the
  // domain, not one generic table - so each gets its own table/join
  // table, mirroring nk_karate_styles' global-list + join-table shape
  // but scoped to a single club instead of being shared globally.
  `CREATE TABLE IF NOT EXISTS nk_squads (
     id         SERIAL PRIMARY KEY,
     club_id    INTEGER NOT NULL REFERENCES nk_clubs(id) ON DELETE CASCADE,
     name       VARCHAR(100) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS nk_squad_athletes (
     squad_id   INTEGER NOT NULL REFERENCES nk_squads(id) ON DELETE CASCADE,
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     PRIMARY KEY (squad_id, athlete_id)
   )`,
  `CREATE TABLE IF NOT EXISTS nk_groups (
     id         SERIAL PRIMARY KEY,
     club_id    INTEGER NOT NULL REFERENCES nk_clubs(id) ON DELETE CASCADE,
     name       VARCHAR(100) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS nk_group_athletes (
     group_id   INTEGER NOT NULL REFERENCES nk_groups(id) ON DELETE CASCADE,
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     PRIMARY KEY (group_id, athlete_id)
   )`,

  // Venues: club_id NULL means a global venue (admin-managed, usable by
  // any club/event); club_id set means that club's own venue, managed
  // by that club's admin.
  `CREATE TABLE IF NOT EXISTS nk_venues (
     id         SERIAL PRIMARY KEY,
     club_id    INTEGER REFERENCES nk_clubs(id) ON DELETE CASCADE,
     name       VARCHAR(150) NOT NULL,
     address    VARCHAR(300),
     notes      TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS venue_id INTEGER REFERENCES nk_venues(id) ON DELETE SET NULL`,

  // Grades unify what used to be a free-text `belt` column into a proper,
  // ordered reference list: standard kyu (descending 9th->1st, beginner to
  // advanced) then dan grades, each carrying its conventional belt color.
  // club_id NULL means a standard grade, available everywhere; club_id set
  // means that club's own override list, which takes precedence over the
  // standard list for that club's athletes (management UI decides which
  // list to show, same override-not-merge relationship as club karate
  // styles vs. the global list). rank_order is a flat, ascending
  // beginner->advanced scale spanning both kinds, used for sorting/
  // comparing progression regardless of kind.
  `CREATE TABLE IF NOT EXISTS nk_grade_levels (
     id         SERIAL PRIMARY KEY,
     club_id    INTEGER REFERENCES nk_clubs(id) ON DELETE CASCADE,
     kind       VARCHAR(10) NOT NULL CHECK (kind IN ('kyu', 'dan')),
     rank_order INTEGER NOT NULL,
     name       VARCHAR(100) NOT NULL,
     belt_color VARCHAR(50) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // Two partial unique indexes instead of one plain UNIQUE(club_id, name):
  // Postgres treats NULLs as distinct for uniqueness purposes, so a plain
  // constraint wouldn't stop the standard-grade seed below from
  // duplicating on every migration re-run.
  `CREATE UNIQUE INDEX IF NOT EXISTS nk_grade_levels_global_name_idx
     ON nk_grade_levels (name) WHERE club_id IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS nk_grade_levels_club_name_idx
     ON nk_grade_levels (club_id, name) WHERE club_id IS NOT NULL`,

  `INSERT INTO nk_grade_levels (kind, rank_order, name, belt_color) VALUES
     ('kyu', 1, '9th Kyu', 'white'),
     ('kyu', 2, '8th Kyu', 'yellow'),
     ('kyu', 3, '7th Kyu', 'orange'),
     ('kyu', 4, '6th Kyu', 'green'),
     ('kyu', 5, '5th Kyu', 'blue'),
     ('kyu', 6, '4th Kyu', 'purple'),
     ('kyu', 7, '3rd Kyu', 'brown'),
     ('kyu', 8, '2nd Kyu', 'brown'),
     ('kyu', 9, '1st Kyu', 'brown'),
     ('dan', 10, '1st Dan', 'black'),
     ('dan', 11, '2nd Dan', 'black'),
     ('dan', 12, '3rd Dan', 'black'),
     ('dan', 13, '4th Dan', 'black'),
     ('dan', 14, '5th Dan', 'black'),
     ('dan', 15, '6th Dan', 'black'),
     ('dan', 16, '7th Dan', 'black'),
     ('dan', 17, '8th Dan', 'black'),
     ('dan', 18, '9th Dan', 'black'),
     ('dan', 19, '10th Dan', 'black')
   ON CONFLICT (name) WHERE club_id IS NULL DO NOTHING`,

  `ALTER TABLE nk_athletes ADD COLUMN IF NOT EXISTS grade_id INTEGER REFERENCES nk_grade_levels(id) ON DELETE SET NULL`,
  // Best-effort backfill from the old free-text belt to the lowest-ranked
  // standard grade sharing that belt color (e.g. every "brown" belt maps
  // to 3rd Kyu, the first brown grade) - fully correctable afterward via
  // the athlete's grade picker. Guarded by a column-existence check (not
  // just IF NOT EXISTS on the later DROP) since re-running this same
  // statement after the belt column is gone would otherwise error out on
  // every subsequent deploy.
  `DO $$
   BEGIN
     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_name = 'nk_athletes' AND column_name = 'belt'
     ) THEN
       UPDATE nk_athletes a
       SET grade_id = g.id
       FROM (
         SELECT DISTINCT ON (belt_color) id, belt_color
         FROM nk_grade_levels
         WHERE club_id IS NULL
         ORDER BY belt_color, rank_order
       ) g
       WHERE a.grade_id IS NULL AND a.belt = g.belt_color;
     END IF;
   END $$`,
  `ALTER TABLE nk_athletes DROP COLUMN IF EXISTS belt`,

  // nk_grades already existed (unused) as a per-athlete grading-history
  // table; extended in place rather than replaced, since its shape (one
  // row per grading attempt) is exactly the "coach records a grading
  // against an athlete" record. `belt` (free text) is replaced by
  // `grade_id` (the grade attained), `event_id` optionally links to the
  // Grading event/session it happened at, `recorded_by_coach_id` is who
  // recorded it.
  `ALTER TABLE nk_grades ADD COLUMN IF NOT EXISTS grade_id INTEGER REFERENCES nk_grade_levels(id) ON DELETE SET NULL`,
  `ALTER TABLE nk_grades ADD COLUMN IF NOT EXISTS event_id INTEGER REFERENCES nk_events(id) ON DELETE SET NULL`,
  `ALTER TABLE nk_grades ADD COLUMN IF NOT EXISTS recorded_by_coach_id INTEGER REFERENCES nk_coaches(id) ON DELETE SET NULL`,
  `ALTER TABLE nk_grades DROP COLUMN IF EXISTS belt`,

  // The "Grading" event type needs both the JS-level EVENT_TYPES/ITEM_TYPES
  // arrays (already updated in events.js) and these DB-level CHECK
  // constraints extended - same DROP-then-ADD pattern already used above
  // for item_type when kata_performance was added, safe to rerun every
  // deploy since the DROP happens first each time.
  `ALTER TABLE nk_events DROP CONSTRAINT IF EXISTS nk_events_event_type_check;
   ALTER TABLE nk_events ADD CONSTRAINT nk_events_event_type_check
     CHECK (event_type IN ('competition','squad_session','training','travel',
       'time_off','seminar','training_camp','grading','rest','other','kata_performance'))`,
  `ALTER TABLE nk_event_items DROP CONSTRAINT IF EXISTS nk_event_items_item_type_check;
   ALTER TABLE nk_event_items ADD CONSTRAINT nk_event_items_item_type_check
     CHECK (item_type IN ('competition','squad_session','training','travel',
       'time_off','seminar','training_camp','rest','other','kata_performance','grading'))`,

  // Events and itinerary items now share the exact same type set (a lone
  // event can be a rest day, a one-off note, or a kata performance just
  // like an itinerary item can) - supersedes the grading-only constraint
  // above with the full unified list. Events also gain their own
  // `kata_id` (mirrors `training_module_id`, used when event_type is
  // 'kata_performance') and `recurrence_id` (mirrors
  // nk_event_items.recurrence_id - a whole event can now be generated as
  // part of a repeating series the same way an itinerary item can).
  `ALTER TABLE nk_events DROP CONSTRAINT IF EXISTS nk_events_event_type_check;
   ALTER TABLE nk_events ADD CONSTRAINT nk_events_event_type_check
     CHECK (event_type IN ('competition','squad_session','training','travel',
       'time_off','seminar','training_camp','grading','rest','other','kata_performance'))`,
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS kata_id INTEGER REFERENCES nk_katas(id) ON DELETE SET NULL`,
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS recurrence_id UUID`,

  // A join-link registrant (self-service athlete signup) has no
  // nk_athletes row yet while their account is still 'pending' - this
  // stages their date of birth on nk_users itself, the same way
  // first_name/last_name/phone already do (see activateUser.js), so it
  // can be collected before approval and copied onto the real athlete
  // record once one is created.
  `ALTER TABLE nk_users ADD COLUMN IF NOT EXISTS date_of_birth DATE`,

  // Competition results, captured either from an athlete's own profile
  // or directly off a schedule item (event or itinerary item) of type
  // 'competition'. event_id/event_item_id are both nullable and mutually
  // optional (a result can be entered standalone with no schedule link
  // at all) since a competition can be a whole event or a single day
  // inside a bigger multi-day event - whichever the athlete or coach was
  // looking at when they captured it. final_position is free text
  // ("1st", "Gold", "Round of 16", "DNF", ...) rather than an integer,
  // since karate competition placements aren't a single consistent scale.
  `CREATE TABLE IF NOT EXISTS nk_competition_results (
     id                  SERIAL PRIMARY KEY,
     athlete_id          INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     event_id            INTEGER REFERENCES nk_events(id) ON DELETE SET NULL,
     event_item_id       INTEGER REFERENCES nk_event_items(id) ON DELETE SET NULL,
     competition_name    VARCHAR(200) NOT NULL,
     competition_date    DATE NOT NULL,
     location            VARCHAR(200),
     rounds_completed    INTEGER,
     final_position      VARCHAR(50),
     notes               TEXT,
     recorded_by_user_id INTEGER REFERENCES nk_users(id) ON DELETE SET NULL,
     created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // Athlete social profile: a bio + a self-controlled public/private
  // toggle (no coach/admin approval step - the athlete flips it
  // themselves, like any other self-edit field) and a Facebook-style
  // post feed. A post can be a plain freeform note (body/image_url only)
  // or a share of something from the athlete's own schedule/history -
  // share_kind identifies which of the four nullable share_* columns is
  // populated. Only one athlete_posts table backs all four kinds rather
  // than one table per kind, since a post is a post regardless of what
  // (if anything) it links to.
  `ALTER TABLE nk_athletes ADD COLUMN IF NOT EXISTS bio TEXT`,
  `ALTER TABLE nk_athletes ADD COLUMN IF NOT EXISTS is_public_profile BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS nk_athlete_posts (
     id                          SERIAL PRIMARY KEY,
     athlete_id                  INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     body                        TEXT,
     image_url                   VARCHAR(500),
     share_kind                  VARCHAR(20),
     share_event_id              INTEGER REFERENCES nk_events(id) ON DELETE SET NULL,
     share_event_item_id         INTEGER REFERENCES nk_event_items(id) ON DELETE SET NULL,
     share_grading_id            INTEGER REFERENCES nk_grades(id) ON DELETE SET NULL,
     share_competition_result_id INTEGER REFERENCES nk_competition_results(id) ON DELETE SET NULL,
     created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS nk_athlete_posts_athlete_idx ON nk_athlete_posts (athlete_id, created_at DESC)`,

  // Post editing: a title field alongside the existing body, plus the
  // PATCH endpoint needed to edit a post after it's created.
  `ALTER TABLE nk_athlete_posts ADD COLUMN IF NOT EXISTS title VARCHAR(200)`,

  // Custom + standard schedule types, per club: each club gets its own
  // editable library of event/item types (icon + bg_color, shown in the
  // Day view the same way the overdue "!" marker is), seeded with the
  // previously-hardcoded standard set (is_standard = true, protected from
  // deletion but still restylable) so every existing club starts with the
  // same defaults it already had, then customizable per club from there.
  `CREATE TABLE IF NOT EXISTS nk_event_types (
     id          SERIAL PRIMARY KEY,
     club_id     INTEGER NOT NULL REFERENCES nk_clubs(id) ON DELETE CASCADE,
     key         VARCHAR(50) NOT NULL,
     label       VARCHAR(100) NOT NULL,
     icon        VARCHAR(10) NOT NULL DEFAULT '📌',
     bg_color    VARCHAR(20) NOT NULL DEFAULT '#78716c',
     is_standard BOOLEAN NOT NULL DEFAULT FALSE,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (club_id, key)
  )`,
  `INSERT INTO nk_event_types (club_id, key, label, icon, bg_color, is_standard)
   SELECT c.id, t.key, t.label, t.icon, t.bg_color, true
   FROM nk_clubs c
   CROSS JOIN (VALUES
     ('competition','Competition','🏆','#b91c1c'),
     ('squad_session','Squad session','👥','#2563eb'),
     ('training','Training','💪','#ea580c'),
     ('travel','Travel','✈️','#0891b2'),
     ('time_off','Time off','🌴','#16a34a'),
     ('seminar','Seminar','🎓','#7c3aed'),
     ('training_camp','Training camp','⛺','#a16207'),
     ('grading','Grading','🎖️','#b45309'),
     ('rest','Rest','😴','#64748b'),
     ('other','Other','📌','#78716c'),
     ('kata_performance','Kata performance','🥋','#be185d')
   ) AS t(key, label, icon, bg_color)
   ON CONFLICT (club_id, key) DO NOTHING`,

  // Events now carry the club_id they were scheduled for - needed to know
  // whose type library (standard + custom) an event_type/item_type key
  // resolves against, since the same key string can mean different things
  // (or just look different) at different clubs. Backfilled best-effort
  // from the first assigned athlete's first club for pre-existing events;
  // left NULL where that can't be determined (falls back to matching any
  // is_standard row by key at read time).
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS club_id INTEGER REFERENCES nk_clubs(id) ON DELETE SET NULL`,
  `UPDATE nk_events e SET club_id = sub.club_id
   FROM (
     SELECT DISTINCT ON (ea.event_id) ea.event_id, ac.club_id
     FROM nk_event_athletes ea
     JOIN nk_athlete_clubs ac ON ac.athlete_id = ea.athlete_id
     ORDER BY ea.event_id, ac.club_id
   ) sub
   WHERE e.id = sub.event_id AND e.club_id IS NULL`,

  // event_type/item_type are no longer a fixed global enum now that types
  // are per-club and custom ones can be added - the CHECK constraints are
  // superseded by application-level validation against nk_event_types.
  `ALTER TABLE nk_events DROP CONSTRAINT IF EXISTS nk_events_event_type_check`,
  `ALTER TABLE nk_event_items DROP CONSTRAINT IF EXISTS nk_event_items_item_type_check`,

  // Real referential integrity for events (which do carry club_id): the
  // pair must resolve to a row in nk_event_types, enforced by the DB
  // rather than just at the API layer - and skipped automatically by
  // Postgres for any event whose club_id is still NULL (pre-existing rows
  // the backfill above couldn't attribute to a club). Itinerary items
  // don't get the equivalent constraint since they don't carry their own
  // club_id (only their parent event does); deleting a type still
  // referenced by an item degrades gracefully to the generic default
  // icon/color at read time rather than being blocked.
  `ALTER TABLE nk_events DROP CONSTRAINT IF EXISTS nk_events_type_fk;
   ALTER TABLE nk_events ADD CONSTRAINT nk_events_type_fk
     FOREIGN KEY (club_id, event_type) REFERENCES nk_event_types (club_id, key)`,

  // Multi-day events default to one continuous span (start_time marks
  // when the whole thing begins, end_time when it all wraps up); when
  // daily_times is set, the same start_time-end_time instead applies to
  // every day in the range, rendering as its own timed block each day
  // (like a recurring daily session) rather than one all-day bar.
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS daily_times BOOLEAN NOT NULL DEFAULT false`,

  // A shared post's share_*_id columns originally used ON DELETE SET NULL
  // so deleting the underlying event/item/grading/competition-result left
  // the post itself in place - in practice this just leaves a "blank"
  // post behind (header row, no body, no image, no share badge, since
  // ShareBadge has nothing to render once the joined row is gone) rather
  // than a usable fallback. Switched to CASCADE so deleting the shared
  // record removes the post that shared it instead of orphaning it -
  // constraint names are Postgres's own default (`<table>_<column>_fkey`)
  // for an inline REFERENCES clause, confirmed via pg_constraint, so the
  // DROP below targets the right one; safe to rerun every deploy since
  // the DROP happens before the ADD each time.
  `ALTER TABLE nk_athlete_posts DROP CONSTRAINT IF EXISTS nk_athlete_posts_share_event_id_fkey`,
  `ALTER TABLE nk_athlete_posts ADD CONSTRAINT nk_athlete_posts_share_event_id_fkey
     FOREIGN KEY (share_event_id) REFERENCES nk_events(id) ON DELETE CASCADE`,
  `ALTER TABLE nk_athlete_posts DROP CONSTRAINT IF EXISTS nk_athlete_posts_share_event_item_id_fkey`,
  `ALTER TABLE nk_athlete_posts ADD CONSTRAINT nk_athlete_posts_share_event_item_id_fkey
     FOREIGN KEY (share_event_item_id) REFERENCES nk_event_items(id) ON DELETE CASCADE`,
  `ALTER TABLE nk_athlete_posts DROP CONSTRAINT IF EXISTS nk_athlete_posts_share_grading_id_fkey`,
  `ALTER TABLE nk_athlete_posts ADD CONSTRAINT nk_athlete_posts_share_grading_id_fkey
     FOREIGN KEY (share_grading_id) REFERENCES nk_grades(id) ON DELETE CASCADE`,
  `ALTER TABLE nk_athlete_posts DROP CONSTRAINT IF EXISTS nk_athlete_posts_share_competition_result_id_fkey`,
  `ALTER TABLE nk_athlete_posts ADD CONSTRAINT nk_athlete_posts_share_competition_result_id_fkey
     FOREIGN KEY (share_competition_result_id) REFERENCES nk_competition_results(id) ON DELETE CASCADE`,

  // A venue's on-site contact - who to call/email if something comes up
  // about the space itself (a facility manager, front desk, etc.), not
  // any single event. Kept on nk_venues rather than a separate table
  // since it's one contact per venue, not a list.
  `ALTER TABLE nk_venues
     ADD COLUMN IF NOT EXISTS contact_name  VARCHAR(150),
     ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(50),
     ADD COLUMN IF NOT EXISTS contact_email VARCHAR(200)`,

  // A shared, admin-managed lookup of training module categories (Cardio,
  // Strength, etc.) - same shape as nk_karate_styles: a plain name list a
  // module optionally tags itself with, managed from its own admin page
  // rather than free text so the set stays consistent across modules.
  `CREATE TABLE IF NOT EXISTS nk_training_module_types (
     id         SERIAL PRIMARY KEY,
     name       VARCHAR(100) NOT NULL UNIQUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // Starting list - admin can add more (Mobility, Agility, etc.) via the
  // admin Training Types page.
  `INSERT INTO nk_training_module_types (name) VALUES
     ('Cardio'), ('Strength'), ('Plyometrics'), ('Explosive'),
     ('Flexibility'), ('Balance'), ('Technique'), ('Endurance')
   ON CONFLICT (name) DO NOTHING`,

  `ALTER TABLE nk_training_modules
     ADD COLUMN IF NOT EXISTS type_id INTEGER REFERENCES nk_training_module_types(id) ON DELETE SET NULL`,

  // A user's personally-chosen, ordered bottom-nav tab keys (see
  // app/src/utils/navTabs.ts's NAV_TAB_REGISTRY for the key catalog) -
  // NULL means "use the role-based default". A club can separately force
  // the same tab set on every one of its athlete members via
  // nk_clubs.forced_nav_tabs, which takes priority over the athlete's own
  // nav_tabs when set (resolved server-side into club_forced_nav_tabs on
  // the user object, see userFields.js).
  `ALTER TABLE nk_users ADD COLUMN IF NOT EXISTS nav_tabs JSONB`,
  `ALTER TABLE nk_clubs ADD COLUMN IF NOT EXISTS forced_nav_tabs JSONB`,

  // A training module exercise "measured by" distance instead of sets/reps
  // or time - e.g. a 400m sprint or a 5000m run.
  `ALTER TABLE nk_training_module_items ADD COLUMN IF NOT EXISTS distance_meters INTEGER`,

  // Optional per-event icon override - lets a user pick a custom emoji for
  // one specific schedule entry instead of always showing its event type's
  // shared icon (nk_event_types.icon).
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS icon VARCHAR(8)`,

  // Icon inheritance chain for training-linked schedule entries: a
  // training module type gets a default icon, a module can override it
  // with its own icon, and a schedule event can override both with its
  // own nk_events.icon (already added above) - Schedule.tsx resolves
  // event icon -> module icon -> module type icon -> event type icon.
  `ALTER TABLE nk_training_module_types ADD COLUMN IF NOT EXISTS icon VARCHAR(8)`,
  // Best-effort default icons for the standard seeded types, only
  // backfilled where an admin hasn't already set one of their own.
  `UPDATE nk_training_module_types SET icon = '🏃' WHERE name = 'Cardio' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '🏋️' WHERE name = 'Strength' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '🦘' WHERE name = 'Plyometrics' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '⚡' WHERE name = 'Explosive' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '🤸' WHERE name = 'Flexibility' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '🧘' WHERE name = 'Balance' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '🥋' WHERE name = 'Technique' AND icon IS NULL`,
  `UPDATE nk_training_module_types SET icon = '⏱️' WHERE name = 'Endurance' AND icon IS NULL`,
  `ALTER TABLE nk_training_modules ADD COLUMN IF NOT EXISTS icon VARCHAR(8)`,

  // Profile invites: lets an admin/club-admin generate a shareable link
  // for a specific existing athlete/coach/referee record, so the person
  // it belongs to can create their own login pre-linked to that record
  // (and, optionally, pre-joined to a club) without going through the
  // normal self-registration + pending-approval flow. `profile_id` isn't
  // an FK since it points at one of three different tables depending on
  // `profile_type`; the unique constraint on (profile_type, profile_id)
  // means generating a new invite for the same profile replaces any
  // still-pending one, same "regenerate replaces" convention as
  // nk_clubs.join_token.
  `CREATE TABLE IF NOT EXISTS nk_profile_invites (
     id           SERIAL PRIMARY KEY,
     profile_type VARCHAR(20) NOT NULL CHECK (profile_type IN ('athlete','coach','referee')),
     profile_id   INTEGER NOT NULL,
     email        VARCHAR(200) NOT NULL,
     club_id      INTEGER REFERENCES nk_clubs(id) ON DELETE SET NULL,
     token        VARCHAR(64) NOT NULL,
     expires_at   TIMESTAMPTZ NOT NULL,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE nk_profile_invites DROP CONSTRAINT IF EXISTS nk_profile_invites_token_unique`,
  `ALTER TABLE nk_profile_invites ADD CONSTRAINT nk_profile_invites_token_unique UNIQUE (token)`,
  `ALTER TABLE nk_profile_invites DROP CONSTRAINT IF EXISTS nk_profile_invites_profile_unique`,
  `ALTER TABLE nk_profile_invites ADD CONSTRAINT nk_profile_invites_profile_unique UNIQUE (profile_type, profile_id)`,

  // Archiving a training module hides it from the default list without
  // losing it or its history in any event that links to it - actual
  // deletion stays reachable only from inside the module's own edit
  // drawer.
  `ALTER TABLE nk_training_modules ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false`,

  // Training module types get the same bg_color treatment as event types,
  // so a module's list row can show a colored icon segment (matching
  // Schedule's own icon-capped rows) instead of a flat neutral block.
  // Best-effort distinct defaults for the standard seeded types, only
  // backfilled while still at the schema default - fully editable
  // afterward from admin/TrainingModuleTypes.tsx.
  `ALTER TABLE nk_training_module_types ADD COLUMN IF NOT EXISTS bg_color VARCHAR(7) NOT NULL DEFAULT '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#f97316' WHERE name = 'Cardio' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#b45309' WHERE name = 'Strength' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#16a34a' WHERE name = 'Plyometrics' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#eab308' WHERE name = 'Explosive' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#a855f7' WHERE name = 'Flexibility' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#0ea5e9' WHERE name = 'Balance' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#0d9488' WHERE name = 'Technique' AND bg_color = '#78716c'`,
  `UPDATE nk_training_module_types SET bg_color = '#64748b' WHERE name = 'Endurance' AND bg_color = '#78716c'`,

  // Photos/videos an athlete swipe-captures against a schedule event (see
  // the List view's right-swipe "quick capture" gesture) - a lightweight
  // gallery attached directly to the event, distinct from a `nk_athlete_posts`
  // post: capturing here doesn't publish anything to the athlete's profile,
  // it's just private-to-the-roster documentation of the session. `athlete_id`
  // records who captured it (nullable so a since-removed athlete doesn't
  // block viewing the rest of the gallery); `kind` mirrors the same
  // image/video split `MediaField.allowVideo` already uses client-side.
  `CREATE TABLE IF NOT EXISTS nk_event_media (
     id         SERIAL PRIMARY KEY,
     event_id   INTEGER NOT NULL REFERENCES nk_events(id) ON DELETE CASCADE,
     athlete_id INTEGER REFERENCES nk_athletes(id) ON DELETE SET NULL,
     media_url  TEXT NOT NULL,
     kind       VARCHAR(10) NOT NULL CHECK (kind IN ('image','video')),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // One Google account connected per app user, for the one-way Schedule ->
  // Google Calendar sync (see api/src/utils/googleCalendar.js). Tokens are
  // encrypted at rest (api/src/utils/tokenCrypto.js) - unlike nk_settings'
  // plaintext app-wide API keys, these are live credentials into an
  // individual member's own Google account. calendar_id defaults to
  // 'primary' (syncing onto the user's own primary calendar, not a
  // dedicated one - see the plan notes on Google's restricted vs sensitive
  // scope tiers) but stays a real column so a future dedicated-calendar
  // version needs no migration. needs_reauth/last_error let a broken
  // connection (revoked token, or an admin rotating the OAuth client
  // secret, which invalidates every existing refresh token at once)
  // surface to the user as "reconnect needed" instead of failing silently
  // forever.
  `CREATE TABLE IF NOT EXISTS nk_google_calendar_accounts (
     id                SERIAL PRIMARY KEY,
     user_id           INTEGER NOT NULL UNIQUE REFERENCES nk_users(id) ON DELETE CASCADE,
     google_email      VARCHAR(200),
     access_token      TEXT NOT NULL,
     refresh_token     TEXT NOT NULL,
     token_expires_at  TIMESTAMPTZ NOT NULL,
     calendar_id       VARCHAR(300) NOT NULL DEFAULT 'primary',
     needs_reauth      BOOLEAN NOT NULL DEFAULT FALSE,
     last_error        TEXT,
     created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // Tracks which Google Calendar event a given (user, nk_events row) was
  // synced to, so a later update/delete knows which Google event to touch
  // instead of creating duplicates. One row per user per event they're on -
  // deleted along with the event (or the user's Google connection) via
  // cascade.
  `CREATE TABLE IF NOT EXISTS nk_google_calendar_events (
     id                 SERIAL PRIMARY KEY,
     user_id            INTEGER NOT NULL REFERENCES nk_users(id) ON DELETE CASCADE,
     event_id           INTEGER NOT NULL REFERENCES nk_events(id) ON DELETE CASCADE,
     google_event_id    VARCHAR(300) NOT NULL,
     updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (user_id, event_id)
  )`,

  // Training Programmes: a weekly pattern of training sessions (weekday +
  // which training module) repeated over duration_weeks, that an athlete
  // "enrolls" into from a chosen start date (see nk_training_program_enrollments
  // below) to bulk-generate the individual nk_events rows onto their own
  // schedule. "Training Module" is renamed to "Training Session" in the UI
  // only - this table intentionally keeps the training_module_id/
  // nk_training_modules naming to avoid a large, purely-cosmetic rename
  // across every FK and call site.
  `CREATE TABLE IF NOT EXISTS nk_training_programs (
     id             SERIAL PRIMARY KEY,
     title          VARCHAR(200) NOT NULL,
     explanation    TEXT,
     type_id        INTEGER REFERENCES nk_training_module_types(id) ON DELETE SET NULL,
     icon           VARCHAR(8),
     duration_weeks INTEGER NOT NULL CHECK (duration_weeks BETWEEN 1 AND 52),
     archived       BOOLEAN NOT NULL DEFAULT false,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // The weekly template itself. Multiple rows per weekday are allowed
  // (an AM/PM double session, or a technique session plus a separate
  // conditioning session the same day) - position orders same-day rows.
  // training_module_id is ON DELETE SET NULL, matching how
  // nk_event_items.training_module_id and nk_events.training_module_id
  // already behave (not CASCADE) - a deleted module leaves a visibly-
  // blank slot in the programme rather than silently vanishing.
  `CREATE TABLE IF NOT EXISTS nk_training_program_sessions (
     id                 SERIAL PRIMARY KEY,
     program_id         INTEGER NOT NULL REFERENCES nk_training_programs(id) ON DELETE CASCADE,
     weekday            INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
     training_module_id INTEGER REFERENCES nk_training_modules(id) ON DELETE SET NULL,
     position           INTEGER NOT NULL DEFAULT 0,
     UNIQUE (program_id, weekday, position)
  )`,

  // One row per "athlete X started programme Y on date Z". Deliberately
  // athlete_id (whose schedule) rather than user_id, since a coach can
  // create one of these on an athlete's behalf - "who acted"
  // (created_by_user_id, a nullable audit trail) and "whose calendar"
  // are separate concerns. training_program_id is ON DELETE SET NULL so
  // an enrollment (and the events it already generated) survives the
  // programme definition later being edited or deleted.
  `CREATE TABLE IF NOT EXISTS nk_training_program_enrollments (
     id                  SERIAL PRIMARY KEY,
     training_program_id INTEGER REFERENCES nk_training_programs(id) ON DELETE SET NULL,
     athlete_id          INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     created_by_user_id  INTEGER REFERENCES nk_users(id) ON DELETE SET NULL,
     start_date          DATE NOT NULL,
     created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // program_enrollment_id: ON DELETE CASCADE - deleting an enrollment
  // removes every event it generated for free via the FK, the same
  // "capture Google Calendar links before the cascade, then delete"
  // shape DELETE /:id/series already uses for recurrence_id, just for a
  // heterogeneous set of events instead of repeats of one. sequence_index:
  // generation order (0..N-1), set once at enroll time and never
  // recomputed - this is what keeps "shift from here" well-defined even
  // after some other event in the same enrollment has been individually
  // dragged to an unrelated date.
  `ALTER TABLE nk_events
     ADD COLUMN IF NOT EXISTS program_enrollment_id INTEGER
       REFERENCES nk_training_program_enrollments(id) ON DELETE CASCADE,
     ADD COLUMN IF NOT EXISTS sequence_index INTEGER`,

  // A fifth share_kind for nk_athlete_posts, alongside event/event_item/
  // grading/competition_result: a post logged against a specific kata
  // from the Kata tracker page. Unlike the other four, a kata isn't
  // something the athlete "owns" (it's a shared catalog entry, see
  // nk_katas/katas.js), so there's no per-athlete ownership check at
  // create time - only that the kata id exists. CASCADE matches the
  // other share_* columns (deleting the kata removes posts tagged with
  // it rather than leaving them blank).
  `ALTER TABLE nk_athlete_posts ADD COLUMN IF NOT EXISTS share_kata_id INTEGER
     REFERENCES nk_katas(id) ON DELETE CASCADE`,

  // The Kata tracker page no longer opens onto the entire nk_katas
  // catalog (which can grow to 100+ entries once local variants get
  // added) - an athlete now explicitly picks which katas they're
  // tracking, via a "Track katas" search+add drawer (same shape as the
  // app's other membership pickers). Plain join table, no surrogate id
  // needed since the only thing ever done with a row is add/remove it.
  `CREATE TABLE IF NOT EXISTS nk_athlete_tracked_katas (
     athlete_id INTEGER NOT NULL REFERENCES nk_athletes(id) ON DELETE CASCADE,
     kata_id    INTEGER NOT NULL REFERENCES nk_katas(id) ON DELETE CASCADE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (athlete_id, kata_id)
  )`,

  // An uploaded icon image, admin-swappable per club (event types) or
  // globally (training module types) via the same upload pipeline as
  // photo_url/video_url elsewhere - takes precedence over the plain
  // emoji `icon` column when set (TypeIcon, ui.tsx), which stays as the
  // fallback for spots that can't render an image at all (a native
  // <select><option> can only ever show plain text).
  `ALTER TABLE nk_event_types ADD COLUMN IF NOT EXISTS icon_url VARCHAR(500)`,
  `ALTER TABLE nk_training_module_types ADD COLUMN IF NOT EXISTS icon_url VARCHAR(500)`,

  // A post's optional voice note - recorded in the Composer (MediaRecorder)
  // alongside live browser speech-to-text that fills the note body as the
  // author speaks. This column only stores the playable audio clip itself;
  // there's no separate transcript column since the transcription already
  // lands directly in `body` (the same field a typed note uses), not a
  // second piece of structured data.
  `ALTER TABLE nk_athlete_posts ADD COLUMN IF NOT EXISTS voice_note_url VARCHAR(500)`,

  // Osu's knowledge base: an admin/coach-managed document repository
  // (PDF, Word doc, plain text, HTML, a plain link, or a standalone
  // image) embedded into pgvector so Osu can retrieve grounded context
  // via the search_knowledge_base tool (api/src/mcp/tools.js). Requires
  // the `vector` Postgres extension, which the app's own DB role can't
  // self-provision (needs superuser or a "trusted" extension). So that's a
  // one-time manual step, documented in docs/ARCHITECTURE.md alongside the
  // existing createuser/createdb setup instructions, and the entries below
  // that need it wait until it has been done.
  //
  // Only a document uploaded AS a standalone image gets embedded via
  // Voyage's image mode - extracting images embedded inside a PDF/DOCX
  // is out of scope, hence no separate images-within-a-document table.
  `CREATE TABLE IF NOT EXISTS nk_kb_documents (
     id                  SERIAL PRIMARY KEY,
     title               VARCHAR(300) NOT NULL,
     source_type         VARCHAR(20) NOT NULL
                            CHECK (source_type IN ('pdf','docx','text','html','link','image')),
     source_url          VARCHAR(500),
     raw_text            TEXT,
     uploaded_by_user_id INTEGER REFERENCES nk_users(id) ON DELETE SET NULL,
     status              VARCHAR(20) NOT NULL DEFAULT 'ready'
                            CHECK (status IN ('ready','failed')),
     error_message       TEXT,
     created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  // vector(1024) matches voyage-multimodal-3's output dimension. content
  // is null for an image chunk (image_url set instead); chunk_index is
  // generation order within its document, not meaningful across
  // documents.
  {
    extension: "vector",
    sql: `CREATE TABLE IF NOT EXISTS nk_kb_chunks (
     id            SERIAL PRIMARY KEY,
     document_id   INTEGER NOT NULL REFERENCES nk_kb_documents(id) ON DELETE CASCADE,
     chunk_index   INTEGER NOT NULL,
     content       TEXT,
     image_url     VARCHAR(500),
     embedding     vector(1024) NOT NULL,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (document_id, chunk_index)
  )`,
  },

  {
    extension: "vector",
    sql: `CREATE INDEX IF NOT EXISTS nk_kb_chunks_embedding_idx
     ON nk_kb_chunks USING hnsw (embedding vector_cosine_ops)`,
  },

  // Links an itinerary item to one specific exercise within a training
  // module, as opposed to training_module_id (which links the item to
  // the whole module). copyModuleItemsToEventItems (events.js) sets this
  // on every itinerary item it generates from a module's exercise list,
  // so each becomes independently traceable back to its own exercise's
  // description/measurement/media rather than just a plain title+notes
  // copy of it - see ItemsSection in Schedule.tsx for the itinerary
  // detail view this feeds.
  `ALTER TABLE nk_event_items
     ADD COLUMN IF NOT EXISTS training_module_item_id INTEGER
       REFERENCES nk_training_module_items(id) ON DELETE SET NULL`,

  // Redesigns the old "parent" role as Guardian: rather than a separate
  // role/table, guardian access is now just another nk_user_athletes row
  // (the same table that already lets one account own multiple athlete
  // profiles), flagged with is_guardian_link so it can be told apart from
  // an account's own primary profile for listing/revoking purposes. Once
  // a guardian switches to that athlete profile via the existing
  // switch-role flow, nk_users.role/athlete_id become indistinguishable
  // from being that athlete - every existing self-access check in the
  // app (isEventEditor, the many `role === 'athlete' && athlete_id ===
  // X` checks, etc.) already keys off exactly that pair, so this is full
  // parity access with zero changes to any of them.
  `ALTER TABLE nk_user_athletes
     ADD COLUMN IF NOT EXISTS is_guardian_link BOOLEAN NOT NULL DEFAULT FALSE`,

  `INSERT INTO nk_user_athletes (user_id, athlete_id, is_guardian_link)
     SELECT user_id, athlete_id, true FROM nk_parent_athletes
     ON CONFLICT (user_id, athlete_id) DO NOTHING`,

  // Any account still sitting in role='parent' becomes a plain athlete
  // profile switch away from guarding - same shape as any multi-profile
  // athlete account, just picking whichever linked athlete happens to be
  // the "currently active" one if it didn't already have one of its own.
  `UPDATE nk_users u SET role = 'athlete',
     athlete_id = COALESCE(u.athlete_id, (SELECT athlete_id FROM nk_user_athletes WHERE user_id = u.id LIMIT 1))
     WHERE u.role = 'parent'`,

  `DROP TABLE IF EXISTS nk_parent_athletes`,

  // link_pin was single-use/short-lived (1 hour); guardian_invite_token
  // is a long random, multi-use, no-expiry string embedded in a
  // shareable link - same "regenerate replaces" convention as
  // nk_clubs.join_token, since an athlete may share the same link with
  // more than one guardian (e.g. both parents).
  `ALTER TABLE nk_athletes
     DROP COLUMN IF EXISTS link_pin,
     DROP COLUMN IF EXISTS link_pin_expires_at`,
  `ALTER TABLE nk_athletes ADD COLUMN IF NOT EXISTS guardian_invite_token VARCHAR(64)`,
  `ALTER TABLE nk_athletes DROP CONSTRAINT IF EXISTS nk_athletes_guardian_invite_token_unique`,
  `ALTER TABLE nk_athletes ADD CONSTRAINT nk_athletes_guardian_invite_token_unique UNIQUE (guardian_invite_token)`,

  // Safe to rerun every deploy: the DROP happens first each time.
  `ALTER TABLE nk_users DROP CONSTRAINT IF EXISTS nk_users_role_check`,
  `ALTER TABLE nk_users ADD CONSTRAINT nk_users_role_check
     CHECK (role IN ('admin', 'coach', 'athlete', 'referee'))`,

  // Whoever is in has had what they asked for when they signed up. From here
  // on activateUser() clears these itself.
  `UPDATE nk_users
     SET wants_athlete = FALSE, wants_coach = FALSE, wants_referee = FALSE
     WHERE status = 'active' AND (wants_athlete OR wants_coach OR wants_referee)`,

  // The carry-over of the old shared notes, further up, still runs on every
  // deploy. By now an itinerary item's notes are often a session's own text
  // for the exercise (copyModuleItemsToEventItems, events.js), so it puts
  // the coach's words, code tags and all, into the athlete's own notes. This
  // takes out what is only a copy, also if the coach has since changed the
  // note on the event.
  `UPDATE nk_event_item_athlete_status s SET notes = NULL
     FROM nk_event_items i
     LEFT JOIN nk_training_module_items mi ON mi.id = i.training_module_item_id
     WHERE i.id = s.item_id AND s.notes IN (i.notes, mi.explanation)`,

  // Whether an itinerary item's times are the ones made up to keep a
  // session's exercises in order (copyModuleItemsToEventItems, events.js),
  // which say nothing to an athlete, or a coach's own.
  `ALTER TABLE nk_event_items
     ADD COLUMN IF NOT EXISTS time_is_placeholder BOOLEAN`,

  // Picking another exercise for an item used to leave the former one's text
  // in its notes. Nobody saw that as long as the library's text was shown
  // instead. Once only: the next statement fills the column.
  `UPDATE nk_event_items i SET notes = picked.explanation
     FROM nk_training_module_items picked
     WHERE picked.id = i.training_module_item_id
       AND i.time_is_placeholder IS NULL
       AND i.notes <> '' AND i.notes IS DISTINCT FROM picked.explanation
       AND i.notes IN (SELECT explanation FROM nk_training_module_items)`,

  // For the items from before that column. Copies were made together with
  // their event. Each is as long as its exercise takes ("Warm-up jog —
  // 300s"), or a minute, and starts where the one before it ended. A time
  // that is still like that was made up.
  `WITH copies AS (
     SELECT i.id, i.event_id, i.start_time, i.end_time,
       make_interval(mins => GREATEST(1, CEIL(COALESCE(
         (SELECT duration_seconds FROM nk_training_module_items
            WHERE id = i.training_module_item_id),
         substring(i.title FROM ' (\\d{1,5})s$')::int,
         0
       ) / 60.0))::int) AS length
     FROM nk_event_items i
     JOIN nk_events e ON e.id = i.event_id AND e.created_at = i.created_at
   ), steps AS (
     SELECT *,
       LAG(end_time) OVER in_order AS after_previous,
       FIRST_VALUE(start_time) OVER in_order
         + (SUM(length) OVER in_order - length) AS after_all_before
     FROM copies WINDOW in_order AS (PARTITION BY event_id ORDER BY id)
   )
   UPDATE nk_event_items i SET time_is_placeholder = EXISTS (
       SELECT 1 FROM steps
       WHERE id = i.id AND end_time - start_time = length
         AND start_time IN (after_previous, after_all_before))
     WHERE time_is_placeholder IS NULL`,

  // What the app calls an exercise that it has added itself (addMissing,
  // trainingModules.js).
  `ALTER TABLE nk_training_module_items ADD COLUMN IF NOT EXISTS app_key TEXT`,

  // An athlete's mark for an event with items used to be worked out from the
  // items, while their coach set and saw another one on the event itself. Now
  // the event's is the only one, so it takes over what the athlete saw. Where
  // a coach had marked the event, that stays.
  `INSERT INTO nk_event_athlete_status AS mark (event_id, athlete_id, status)
     SELECT i.event_id, ea.athlete_id,
       CASE WHEN bool_or(s.status = 'failed') THEN 'failed' ELSE 'completed' END
     FROM nk_event_items i
     JOIN nk_event_athletes ea ON ea.event_id = i.event_id
     LEFT JOIN nk_event_item_athlete_status s
       ON s.item_id = i.id AND s.athlete_id = ea.athlete_id
     GROUP BY i.event_id, ea.athlete_id
     HAVING bool_or(s.status = 'failed')
       OR bool_and(COALESCE(s.status, 'pending') = 'completed')
     ON CONFLICT (event_id, athlete_id)
       DO UPDATE SET status = EXCLUDED.status WHERE mark.status = 'pending'`,

  // The schedule types a club wants to see first when something is added to
  // the schedule. The rest are behind "More types".
  `ALTER TABLE nk_event_types ADD COLUMN IF NOT EXISTS show_first BOOLEAN NOT NULL DEFAULT FALSE`,
  `UPDATE nk_event_types SET show_first = true
   WHERE is_standard AND key IN ('training', 'competition', 'grading')`,

  // Who added an event and how it repeats, so that the same thing can be
  // added again. Not known for the events from before.
  `ALTER TABLE nk_events
     ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER REFERENCES nk_users(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS repeat_rule JSONB`,
  `CREATE INDEX IF NOT EXISTS nk_events_created_by_idx ON nk_events (created_by_user_id)`,

  // Those who start a programme together share its events, which are a series
  // like any other. This is how each of them finds their own. It's empty for
  // the programmes from before, where everybody got events of their own
  // (nk_events.program_enrollment_id).
  `ALTER TABLE nk_training_program_enrollments ADD COLUMN IF NOT EXISTS recurrence_id UUID`,

  // Two pairs of standard types said nearly the same, so each is one now:
  // "Squad session" is "Training", and "Rest" is "Time off". folded_from is
  // what an event was before, in case it has to be undone. A club that gave
  // one of these a name of its own means something else by it, and keeps it as
  // a type of its own. An item of type "rest" is the rest between two
  // exercises, and stays one.
  `ALTER TABLE nk_events ADD COLUMN IF NOT EXISTS folded_from VARCHAR(50);
   ALTER TABLE nk_event_items ADD COLUMN IF NOT EXISTS folded_from VARCHAR(50);

   CREATE TEMP TABLE folded ON COMMIT DROP AS
     SELECT old.id, old.club_id, old.key, old.show_first, into_type.key AS into_key
     FROM (VALUES
       ('squad_session', 'Squad session', 'training', 'Training'),
       ('rest', 'Rest', 'time_off', 'Time off')
     ) AS pair (key, label, into_key, into_label)
     JOIN nk_event_types old
       ON old.is_standard AND old.key = pair.key
         AND lower(trim(old.label)) = lower(pair.label)
     JOIN nk_event_types into_type
       ON into_type.club_id = old.club_id AND into_type.key = pair.into_key
         AND lower(trim(into_type.label)) = lower(pair.into_label);

   UPDATE nk_events e SET folded_from = e.event_type, event_type = f.into_key
   FROM folded f WHERE e.club_id = f.club_id AND e.event_type = f.key;
   UPDATE nk_events SET folded_from = event_type, event_type = CASE event_type
     WHEN 'squad_session' THEN 'training' ELSE 'time_off' END
   WHERE club_id IS NULL AND event_type IN ('squad_session', 'rest');

   UPDATE nk_event_types t SET show_first = TRUE
   FROM folded f WHERE t.club_id = f.club_id AND t.key = f.into_key AND f.show_first;
   DELETE FROM nk_event_types WHERE id IN (SELECT id FROM folded);
   UPDATE nk_event_types SET is_standard = FALSE WHERE key IN ('squad_session', 'rest');

   UPDATE nk_event_items i SET folded_from = i.item_type, item_type = 'training'
   FROM nk_events e
   WHERE e.id = i.event_id AND i.item_type = 'squad_session' AND NOT EXISTS (
     SELECT 1 FROM nk_event_types WHERE club_id = e.club_id AND key = i.item_type
   )`,
];

// Runs each entry once per database, in its own transaction, and notes it in
// nk_schema_migrations by its text. The first one that fails ends the run,
// and with it the release (scripts/release.sh): the next ones may need it.
async function migrate(client, entries = migrations) {
  await client.query(
    `CREATE TABLE IF NOT EXISTS nk_schema_migrations (
       id         TEXT PRIMARY KEY,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`
  );
  const idsFrom = async (sql) =>
    new Set((await client.query(sql)).rows.map((row) => row.id));
  const applied = await idsFrom(`SELECT id FROM nk_schema_migrations`);
  const extensions = await idsFrom(`SELECT extname AS id FROM pg_extension`);
  const seen = new Map();
  let ran = 0;

  for (const [index, entry] of entries.entries()) {
    const { sql, extension } = typeof entry === "string" ? { sql: entry } : entry;
    // Some entries say the same as an earlier one, and are needed again.
    seen.set(sql, (seen.get(sql) ?? 0) + 1);
    const id = createHash("sha256").update(`${seen.get(sql)}:${sql}`).digest("hex");
    if (applied.has(id)) continue;

    const start = sql.trim().split("\n")[0].slice(0, 45);
    const name = `Migration ${index + 1} (${start}...)`;
    if (extension && !extensions.has(extension)) {
      console.log(`${name} waits for the "${extension}" extension`);
      continue;
    }
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(`INSERT INTO nk_schema_migrations (id) VALUES ($1)`, [id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`${name} failed: ${err.message}`);
    }
    ran++;
  }
  return ran;
}

async function main() {
  const client = await pool.connect();
  try {
    console.log(`Migrations that ran: ${await migrate(client)}`);
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { migrate };
