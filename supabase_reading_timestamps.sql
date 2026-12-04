-- Добавление времени открытия/завершения чтения в reading_progress и таблицы истории сессий reading_sessions
-- Выполните этот SQL один раз в Supabase Dashboard -> SQL Editor

ALTER TABLE reading_progress
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

-- Заполняем last_closed_at для уже существующих записей из last_read_at (если они были)
UPDATE reading_progress
SET last_closed_at = last_read_at
WHERE last_closed_at IS NULL
  AND last_read_at IS NOT NULL
  AND (progress_percent > 0 OR reading_seconds > 0 OR pages_turned > 0);

-- Таблица подробной истории сессий чтения (каждое открытие и закрытие книги)
CREATE TABLE IF NOT EXISTS reading_sessions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  pages_turned INTEGER NOT NULL DEFAULT 0,
  start_chapter INTEGER NOT NULL DEFAULT 0,
  start_page INTEGER NOT NULL DEFAULT 0,
  end_chapter INTEGER NOT NULL DEFAULT 0,
  end_page INTEGER NOT NULL DEFAULT 0,
  progress_percent INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reading_sessions_student_opened
  ON reading_sessions(student_id, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_reading_sessions_student_book
  ON reading_sessions(student_id, book_id, opened_at DESC);

ALTER TABLE reading_sessions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'reading_sessions'
      AND policyname = 'Allow all operations on reading_sessions'
  ) THEN
    CREATE POLICY "Allow all operations on reading_sessions"
      ON reading_sessions
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
