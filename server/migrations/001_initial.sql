CREATE TABLE IF NOT EXISTS radicado_sequences (
  year SMALLINT UNSIGNED PRIMARY KEY,
  last_sequence BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS requests (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  year SMALLINT UNSIGNED NOT NULL,
  sequence BIGINT UNSIGNED NOT NULL,
  reference VARCHAR(40) NOT NULL,
  document VARCHAR(15) NOT NULL,
  applicant_name VARCHAR(200) NOT NULL,
  applicant_email VARCHAR(254) NOT NULL,
  owner_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotency_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  payload JSON NOT NULL,
  answers JSON NOT NULL,
  questions JSON NOT NULL,
  registered_at DATETIME(3) NOT NULL,
  email_status ENUM('pending','sending','sent','failed') NOT NULL DEFAULT 'pending',
  email_sent_at DATETIME(3) NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL,
  lease_token CHAR(36) NULL,
  lease_until DATETIME(3) NULL,
  last_error_code VARCHAR(40) NULL,
  UNIQUE KEY uq_reference (reference),
  UNIQUE KEY uq_year_sequence (year, sequence),
  UNIQUE KEY uq_idempotency (idempotency_key),
  KEY ix_owner (owner_hash, registered_at),
  KEY ix_outbox (email_status, next_attempt_at),
  CONSTRAINT fk_sequence_year FOREIGN KEY (year) REFERENCES radicado_sequences(year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS email_attempts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  started_at DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NULL,
  outcome ENUM('sending','sent','failed','expired','manual_retry') NOT NULL,
  error_code VARCHAR(40) NULL,
  lease_token CHAR(36) NULL,
  KEY ix_request_attempts (request_id, started_at),
  FOREIGN KEY (request_id) REFERENCES requests(id)
) ENGINE=InnoDB;
