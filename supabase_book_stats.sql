-- Кэширование объёма книги (количество страниц основного текста и глав) в таблице books
-- Выполните этот SQL один раз в Supabase Dashboard -> SQL Editor,
-- затем нажмите «Синхронизировать объём книг» во вкладке «Аудит накруток» в админке.

ALTER TABLE books
  ADD COLUMN IF NOT EXISTS total_pages INTEGER,
  ADD COLUMN IF NOT EXISTS total_chapters INTEGER;
