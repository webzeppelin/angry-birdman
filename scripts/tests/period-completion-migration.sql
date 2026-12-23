DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_name IN ('month_complete', 'year_complete')
  ) THEN
    RAISE EXCEPTION 'Period completion columns remain after migration';
  END IF;
END
$$;
