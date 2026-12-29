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