CREATE TABLE IF NOT EXISTS urls (
  id UUID PRIMARY KEY,
  short_url TEXT UNIQUE NOT NULL,
  long_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'urls'::regclass AND attname = 'id' AND atttypid = 'bigint'::regtype
  ) THEN
    ALTER TABLE urls ALTER COLUMN id DROP DEFAULT;
    ALTER TABLE urls ALTER COLUMN id TYPE UUID USING gen_random_uuid();
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'urls'::regclass AND attname = 'code' AND NOT attisdropped
  ) THEN
    ALTER TABLE urls RENAME COLUMN code TO short_url;
    ALTER TABLE urls RENAME CONSTRAINT urls_code_key TO urls_short_url_key;
    ALTER INDEX IF EXISTS urls_code_idx RENAME TO urls_short_url_idx;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'urls'::regclass AND attname = 'original_url' AND NOT attisdropped
  ) THEN
    ALTER TABLE urls RENAME COLUMN original_url TO long_url;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'urls'::regclass AND attname = 'is_active' AND NOT attisdropped
  ) THEN
    ALTER TABLE urls RENAME COLUMN is_active TO status;
  END IF;
END;
$$;

ALTER TABLE urls
  ADD COLUMN IF NOT EXISTS status BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

UPDATE urls SET updated_at = created_at WHERE updated_at IS NULL;

ALTER TABLE urls
  ALTER COLUMN id DROP DEFAULT,
  ALTER COLUMN short_url TYPE TEXT,
  ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN updated_at SET NOT NULL;

CREATE OR REPLACE FUNCTION set_urls_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := statement_timestamp();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER urls_set_updated_at
BEFORE UPDATE ON urls
FOR EACH ROW
EXECUTE FUNCTION set_urls_updated_at();
