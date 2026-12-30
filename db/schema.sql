-- Users: everyone who can log in (admin, receptionist, doctor, patient)
CREATE TABLE IF NOT EXISTS users (
  id                   SERIAL PRIMARY KEY,
  name                 VARCHAR(120) NOT NULL,
  email                VARCHAR(150) NOT NULL,
  password_hash        TEXT NOT NULL,
  role                 VARCHAR(15) NOT NULL CHECK (role IN ('ADMIN','RECEPTIONIST','DOCTOR','PATIENT')),
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  preferred_language   VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en','ta')),
  created_at           TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMP NOT NULL DEFAULT NOW()
);

-- One account per email, ignoring upper/lower case
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (LOWER(email));

-- One-time links for "Forgot password"
CREATE TABLE IF NOT EXISTS password_resets (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(100) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  used_at    TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS departments (
  id   SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE
);

-- Record of who did what and when
CREATE TABLE IF NOT EXISTS audit_logs (
  id         SERIAL PRIMARY KEY,
  user_id    INT REFERENCES users(id) ON DELETE SET NULL,
  action     VARCHAR(60) NOT NULL,
  entity     VARCHAR(40),
  entity_id  INT,
  details    JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE SEQUENCE IF NOT EXISTS mrn_seq START 1;

-- A patient profile. One login can own several profiles (family members).
CREATE TABLE IF NOT EXISTS patients (
  id           SERIAL PRIMARY KEY,
  mrn          VARCHAR(20) NOT NULL UNIQUE DEFAULT ('MRN' || LPAD(nextval('mrn_seq')::text, 6, '0')),
  user_id      INT REFERENCES users(id) ON DELETE SET NULL,
  relationship VARCHAR(20) NOT NULL DEFAULT 'SELF',
  name         VARCHAR(120) NOT NULL,
  dob          DATE,
  gender       VARCHAR(10) CHECK (gender IN ('MALE','FEMALE','OTHER')),
  phone        VARCHAR(20),
  email        VARCHAR(150),
  address      TEXT,
  blood_group  VARCHAR(5),
  allergies    TEXT,
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS patients_user_idx  ON patients (user_id);
CREATE INDEX IF NOT EXISTS patients_phone_idx ON patients (phone);

CREATE TABLE IF NOT EXISTS doctors (id SERIAL PRIMARY KEY, user_id INT NOT NULL UNIQUE REFERENCES users(id),
  department_id INT NOT NULL REFERENCES departments(id), specialization VARCHAR(100),
  consultation_fee NUMERIC(10,2) DEFAULT 0, avg_consult_minutes INT NOT NULL DEFAULT 10);
CREATE TABLE IF NOT EXISTS doctor_schedules (id SERIAL PRIMARY KEY, doctor_id INT NOT NULL REFERENCES doctors(id),
  day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), start_time TIME NOT NULL, end_time TIME NOT NULL,
  max_tokens INT NOT NULL DEFAULT 30, UNIQUE (doctor_id, day_of_week));
CREATE TABLE IF NOT EXISTS doctor_leaves (id SERIAL PRIMARY KEY, doctor_id INT NOT NULL REFERENCES doctors(id),
  leave_date DATE NOT NULL, reason TEXT, UNIQUE (doctor_id, leave_date));
CREATE TABLE IF NOT EXISTS appointments (id SERIAL PRIMARY KEY, patient_id INT NOT NULL REFERENCES patients(id),
  doctor_id INT NOT NULL REFERENCES doctors(id), appointment_date DATE NOT NULL,
  status VARCHAR(15) NOT NULL DEFAULT 'BOOKED', reason TEXT, add_to_calendar BOOLEAN DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS token_counters (doctor_id INT, token_date DATE, last_number INT NOT NULL,
  PRIMARY KEY (doctor_id, token_date));
CREATE TABLE IF NOT EXISTS tokens (id SERIAL PRIMARY KEY, appointment_id INT NOT NULL REFERENCES appointments(id),
  doctor_id INT NOT NULL REFERENCES doctors(id), token_date DATE NOT NULL, token_number INT NOT NULL,
  sort_order NUMERIC NOT NULL, track_code VARCHAR(64) NOT NULL UNIQUE,
  priority VARCHAR(10) NOT NULL DEFAULT 'NORMAL', priority_reason TEXT, priority_set_by INT REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'WAITING', estimated_wait_minutes INT,
  notified_approaching BOOLEAN NOT NULL DEFAULT FALSE, called_at TIMESTAMPTZ, started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ, UNIQUE (doctor_id, token_date, token_number));
CREATE INDEX IF NOT EXISTS tokens_queue_idx ON tokens (doctor_id, token_date, status);
CREATE TABLE IF NOT EXISTS consultations (id SERIAL PRIMARY KEY, token_id INT NOT NULL UNIQUE REFERENCES tokens(id),
  patient_id INT NOT NULL REFERENCES patients(id), doctor_id INT NOT NULL REFERENCES doctors(id),
  symptoms TEXT, diagnosis TEXT, notes TEXT, follow_up_date DATE, created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS prescriptions (id SERIAL PRIMARY KEY,
  consultation_id INT NOT NULL REFERENCES consultations(id), medicine VARCHAR(150) NOT NULL,
  dosage VARCHAR(60), frequency VARCHAR(60), duration VARCHAR(60));
CREATE TABLE IF NOT EXISTS doctor_queue_state (doctor_id INT REFERENCES doctors(id), queue_date DATE,
  is_paused BOOLEAN NOT NULL DEFAULT FALSE, pause_reason TEXT, PRIMARY KEY (doctor_id, queue_date));

ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ;
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS followup_reminder_sent BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS attachments (id SERIAL PRIMARY KEY, consultation_id INT NOT NULL REFERENCES consultations(id),
  file_name TEXT NOT NULL, stored_name TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW());
CREATE OR REPLACE FUNCTION mark_password_change() RETURNS trigger AS $$
BEGIN NEW.password_changed_at = NOW(); RETURN NEW; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS users_password_change ON users;
CREATE TRIGGER users_password_change BEFORE UPDATE OF password_hash ON users
  FOR EACH ROW EXECUTE FUNCTION mark_password_change();
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS late_count INT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS notifications (id SERIAL PRIMARY KEY, email VARCHAR(150), subject TEXT,
  channel VARCHAR(10) NOT NULL DEFAULT 'EMAIL', status VARCHAR(10), sent_at TIMESTAMPTZ DEFAULT NOW());

