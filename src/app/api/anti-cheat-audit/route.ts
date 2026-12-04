import { NextRequest, NextResponse } from 'next/server';
import {
  getAuthenticatedAdmin,
  getServerSupabase,
  verifyAdminCanAccessStudent,
} from '@/lib/adminAuth';
import {
  canAdminAccessClass,
  formatAdminSenderName,
  hasClassRestrictions,
} from '@/lib/adminTypes';
import {
  computeBookPositionStats,
  computeBookVolumeStats,
  resolvePositionFromHonestPages,
} from '@/lib/bookPagination';
import {
  evaluateBookCompletion,
  evaluateReadingPace,
  formatReadingDuration,
  getMinCompletionSecondsForBook,
  type ReadingMetricsSnapshot,
} from '@/lib/readingMetrics';
import {
  calculateLegacyBookPoints,
  calculateSingleBookPoints,
  getAgeGroup,
  getAgeGroupMeta,
} from '@/lib/gamification';
import type { Chapter } from '@/types/book';

export const dynamic = 'force-dynamic';

export type AuditViolationKind =
  | 'chapter_jump'
  | 'fast_skimming'
  | 'unrealistic_time'
  | 'unverified_completion'
  | 'zero_timer_high_progress';

export interface AuditFlaggedRow {
  progressId: string;
  studentId: string;
  studentName: string;
  studentClass: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  currentChapter: number;
  currentPage: number;
  progressPercent: number;
  readingSeconds: number;
  pagesTurned: number;
  fastTurnsCount: number;
  honestTurnsCount: number;
  avgSecondsPerPage: number;
  minSecondsPerPage: number | null;
  bookTotalPages: number | null;
  bookTotalChapters: number | null;
  expectedTurnsToPosition: number | null;
  minCompletionSeconds: number;
  coveragePercent: number | null;
  violationKind: AuditViolationKind;
  severity: 'critical' | 'warning';
  reason: string;
  paceLabel: string;
  oldPoints: number;
  newPoints: number;
  inflatedPoints: number;
  suggestedTrim: {
    chapterIndex: number;
    pageIndex: number;
    progressPercent: number;
    honestPages: number;
  } | null;
  lastReadAt: string | null;
  isBookmarked: boolean;
  snapshot: Record<string, unknown>;
}

interface RawProgressRow {
  id: string;
  student_id: string;
  book_id: string;
  is_bookmarked: boolean;
  current_chapter: number;
  current_page: number;
  progress_percent: number;
  reading_seconds?: number | null;
  pages_turned?: number | null;
  fast_turns_count?: number | null;
  avg_seconds_per_page?: number | null;
  min_seconds_per_page?: number | null;
  last_read_at?: string | null;
  started_at?: string | null;
  last_opened_at?: string | null;
  last_closed_at?: string | null;
  completed_at?: string | null;
}

interface RawStudentWithProgress {
  id: string;
  full_name: string;
  grade_class: string;
  reading_progress: RawProgressRow[];
}

interface RawBookWithChapters {
  id: string;
  title: string;
  author: string;
  chapters?: Chapter[] | null;
  total_pages?: number | null;
  total_chapters?: number | null;
}

function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string };
  const msg = String(err.message || '').toLowerCase();
  return (
    err.code === 'PGRST204' ||
    err.code === '42703' ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

function classifyViolation(params: {
  paceStatus: string;
  paceLabel: string;
  paceReason: string;
  completionCounted: boolean;
  completionReason: string;
  progressPercent: number;
  readingSeconds: number;
  pagesTurned: number;
  fastTurnsCount: number;
  expectedTurnsToPosition: number | null;
  bookTotalPages: number | null;
  minCompletionSeconds: number;
}): { kind: AuditViolationKind; reason: string; severity: 'critical' | 'warning' } {
  const {
    paceLabel,
    paceReason,
    completionCounted,
    completionReason,
    progressPercent,
    readingSeconds,
    pagesTurned,
    fastTurnsCount,
    expectedTurnsToPosition,
    bookTotalPages,
    minCompletionSeconds,
  } = params;

  if (readingSeconds === 0 && pagesTurned === 0 && progressPercent >= 25) {
    return {
      kind: 'zero_timer_high_progress',
      reason: `Прогресс ${progressPercent}% без данных таймера и перелистываний`,
      severity: progressPercent >= 90 ? 'critical' : 'warning',
    };
  }

  const labelLower = paceLabel.toLowerCase();
  const reasonLower = (paceReason || completionReason).toLowerCase();

  if (
    labelLower.includes('перескок') ||
    reasonLower.includes('перескок') ||
    reasonLower.includes('пропуск глав') ||
    reasonLower.includes('прочитана только часть') ||
    (expectedTurnsToPosition !== null &&
      expectedTurnsToPosition >= 8 &&
      pagesTurned < Math.floor(expectedTurnsToPosition * 0.45))
  ) {
    return {
      kind: 'chapter_jump',
      reason: paceReason || completionReason || 'Перескок по главам без чтения',
      severity: 'critical',
    };
  }

  if (
    labelLower.includes('пролистыв') ||
    reasonLower.includes('быстр') ||
    reasonLower.includes('скорость') ||
    (pagesTurned >= 3 && fastTurnsCount >= 3 && fastTurnsCount / pagesTurned >= 0.3)
  ) {
    return {
      kind: 'fast_skimming',
      reason: paceReason || completionReason || 'Слишком быстрое пролистывание страниц',
      severity: 'critical',
    };
  }

  if (
    labelLower.includes('время') ||
    (progressPercent >= 95 &&
      bookTotalPages !== null &&
      bookTotalPages >= 10 &&
      readingSeconds < minCompletionSeconds)
  ) {
    return {
      kind: 'unrealistic_time',
      reason:
        paceReason ||
        completionReason ||
        `Прогресс ${progressPercent}% за ${formatReadingDuration(readingSeconds)} (минимум ${formatReadingDuration(minCompletionSeconds)})`,
      severity: 'critical',
    };
  }

  if (progressPercent >= 94 && !completionCounted) {
    return {
      kind: 'unverified_completion',
      reason: completionReason || 'Книга не прошла проверку на честное дочитывание',
      severity: 'warning',
    };
  }

  return {
    kind: 'unverified_completion',
    reason: paceReason || completionReason || 'Подозрительный прогресс чтения',
    severity: 'warning',
  };
}

export async function GET(req: NextRequest) {
  const admin = await getAuthenticatedAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: 'Требуется авторизация администратора' },
      { status: 401 }
    );
  }

  try {
    const supabase = getServerSupabase();

    // 1. Загружаем учеников и их reading_progress
    const { data: studentsRaw, error: studentsErr } = await supabase
      .from('students')
      .select('id, full_name, grade_class, reading_progress(*)')
      .order('created_at', { ascending: false });

    if (studentsErr) throw studentsErr;

    const allStudents = (studentsRaw || []) as RawStudentWithProgress[];
    const visibleStudents = hasClassRestrictions(admin)
      ? allStudents.filter((s) => canAdminAccessClass(admin, s.grade_class))
      : allStudents;

    // 2. Собираем уникальные book_id из прогресса, чтобы загрузить главы только нужных книг батчами
    const referencedBookIds = Array.from(
      new Set(
        visibleStudents.flatMap((s) => (s.reading_progress || []).map((r) => r.book_id)).filter(Boolean)
      )
    );

    const booksMap = new Map<string, RawBookWithChapters>();
    let bookStatsColumnsExist = true;
    let booksNeedingStatsSync = 0;

    const CHUNK_SIZE = 12;
    for (let i = 0; i < referencedBookIds.length; i += CHUNK_SIZE) {
      const chunk = referencedBookIds.slice(i, i + CHUNK_SIZE);
      let chunkData: RawBookWithChapters[] | null = null;

      if (bookStatsColumnsExist) {
        const res = await supabase
          .from('books')
          .select('id, title, author, chapters, total_pages, total_chapters')
          .in('id', chunk);

        if (res.error) {
          if (isMissingColumnError(res.error)) {
            bookStatsColumnsExist = false;
          } else {
            throw res.error;
          }
        } else {
          chunkData = (res.data || []) as RawBookWithChapters[];
        }
      }

      if (!bookStatsColumnsExist) {
        const fallbackRes = await supabase
          .from('books')
          .select('id, title, author, chapters')
          .in('id', chunk);
        if (fallbackRes.error) throw fallbackRes.error;
        chunkData = (fallbackRes.data || []) as RawBookWithChapters[];
      }

      for (const b of chunkData || []) {
        booksMap.set(b.id, b);
        if (
          bookStatsColumnsExist &&
          (b.total_pages === null || b.total_pages === undefined || b.total_pages <= 0)
        ) {
          booksNeedingStatsSync += 1;
        }
      }
    }

    // 3. Анализируем каждую запись прогресса с точным объёмом книги
    const flagged: AuditFlaggedRow[] = [];
    const affectedStudentIds = new Set<string>();
    let totalRecordsScanned = 0;
    let totalInflatedPoints = 0;
    let criticalCount = 0;
    let warningCount = 0;

    for (const st of visibleStudents) {
      const ageGroup = getAgeGroup(st.grade_class);
      const { completionBonus } = getAgeGroupMeta(ageGroup);

      for (const row of st.reading_progress || []) {
        totalRecordsScanned += 1;
        const book = booksMap.get(row.book_id);
        const chapters =
          book?.chapters && Array.isArray(book.chapters) && book.chapters.length > 0
            ? book.chapters
            : null;

        const posStats = chapters
          ? computeBookPositionStats(chapters, row.current_chapter || 0, row.current_page || 0)
          : null;

        const bookTotalPages = posStats?.mainContentPages ?? book?.total_pages ?? null;
        const bookTotalChapters = posStats?.totalChapters ?? book?.total_chapters ?? null;
        const expectedTurnsToPosition = posStats ? posStats.turnsFromMainStart : null;

        const readingSeconds = Math.max(0, Number(row.reading_seconds || 0));
        const pagesTurned = Math.max(0, Number(row.pages_turned || 0));
        const fastTurnsCount = Math.min(pagesTurned, Math.max(0, Number(row.fast_turns_count || 0)));
        const honestTurnsCount = Math.max(0, pagesTurned - fastTurnsCount);
        const avgSecondsPerPage = Math.max(0, Number(row.avg_seconds_per_page || 0));
        const minSecondsPerPage =
          row.min_seconds_per_page !== null && row.min_seconds_per_page !== undefined
            ? Number(row.min_seconds_per_page)
            : null;
        const progressPercent = Math.max(0, Math.min(100, Number(row.progress_percent || 0)));

        const metrics: ReadingMetricsSnapshot = {
          progressPercent,
          readingSeconds,
          pagesTurned,
          fastTurnsCount,
          avgSecondsPerPage,
          minSecondsPerPage,
          currentChapter: Number(row.current_chapter || 0),
          currentPage: Number(row.current_page || 0),
          totalBookPages: bookTotalPages,
          totalBookChapters: bookTotalChapters,
          expectedTurnsToPosition,
        };

        const pace = evaluateReadingPace(metrics);
        const completion = evaluateBookCompletion(metrics);
        const oldPoints = calculateLegacyBookPoints(metrics, completionBonus);
        const newPoints = calculateSingleBookPoints(metrics, completionBonus).totalBookPoints;
        const inflatedPoints = Math.max(0, oldPoints - newPoints);
        const minCompletionSeconds = getMinCompletionSecondsForBook(bookTotalPages);

        const isZeroTimerHigh =
          readingSeconds === 0 && pagesTurned === 0 && progressPercent >= 25;
        const isUnverifiedCompletion = progressPercent >= 94 && !completion.counted;
        const isSuspicious = pace.status === 'suspicious';

        if (!isSuspicious && !isUnverifiedCompletion && !isZeroTimerHigh && inflatedPoints === 0) {
          continue;
        }

        const classified = classifyViolation({
          paceStatus: pace.status,
          paceLabel: pace.label,
          paceReason: pace.reason,
          completionCounted: completion.counted,
          completionReason: completion.reason,
          progressPercent,
          readingSeconds,
          pagesTurned,
          fastTurnsCount,
          expectedTurnsToPosition,
          bookTotalPages,
          minCompletionSeconds,
        });

        const coveragePercent =
          bookTotalPages && bookTotalPages > 0
            ? Math.min(100, Math.round((honestTurnsCount / bookTotalPages) * 100))
            : null;

        const suggestedTrim = chapters
          ? {
              ...resolvePositionFromHonestPages(chapters, honestTurnsCount),
              honestPages: honestTurnsCount,
            }
          : null;

        affectedStudentIds.add(st.id);
        totalInflatedPoints += inflatedPoints;
        if (classified.severity === 'critical') criticalCount += 1;
        else warningCount += 1;

        flagged.push({
          progressId: row.id,
          studentId: st.id,
          studentName: st.full_name,
          studentClass: st.grade_class,
          bookId: row.book_id,
          bookTitle: book?.title || row.book_id,
          bookAuthor: book?.author || '',
          currentChapter: Number(row.current_chapter || 0),
          currentPage: Number(row.current_page || 0),
          progressPercent,
          readingSeconds,
          pagesTurned,
          fastTurnsCount,
          honestTurnsCount,
          avgSecondsPerPage,
          minSecondsPerPage,
          bookTotalPages,
          bookTotalChapters,
          expectedTurnsToPosition,
          minCompletionSeconds,
          coveragePercent,
          violationKind: classified.kind,
          severity: classified.severity,
          reason: classified.reason,
          paceLabel: pace.label,
          oldPoints,
          newPoints,
          inflatedPoints,
          suggestedTrim,
          lastReadAt: row.last_read_at || null,
          isBookmarked: Boolean(row.is_bookmarked),
          snapshot: row as unknown as Record<string, unknown>,
        });
      }
    }

    flagged.sort((a, b) => {
      if (b.inflatedPoints !== a.inflatedPoints) return b.inflatedPoints - a.inflatedPoints;
      if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
      if (b.progressPercent !== a.progressPercent) return b.progressPercent - a.progressPercent;
      return a.studentName.localeCompare(b.studentName, 'ru');
    });

    return NextResponse.json({
      ok: true,
      summary: {
        totalRecordsScanned,
        booksScanned: booksMap.size,
        flaggedCount: flagged.length,
        criticalCount,
        warningCount,
        affectedStudentsCount: affectedStudentIds.size,
        totalInflatedPoints,
        bookStatsColumnsExist,
        booksNeedingStatsSync,
      },
      items: flagged,
    });
  } catch (err) {
    console.error('Ошибка аудита накруток:', err);
    return NextResponse.json(
      { ok: false, error: 'Не удалось выполнить аудит прогресса чтения' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const admin = await getAuthenticatedAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: 'Требуется авторизация администратора' },
      { status: 401 }
    );
  }

  try {
    const body = await req.json();
    const action = typeof body?.action === 'string' ? body.action : '';
    const supabase = getServerSupabase();

    // Действие 1: синхронизация total_pages и total_chapters в таблице books
    if (action === 'sync_book_stats') {
      if (admin.role !== 'superadmin' && admin.role !== 'admin') {
        return NextResponse.json(
          { ok: false, error: 'Синхронизация объёма книг доступна только администраторам' },
          { status: 403 }
        );
      }

      const { data: idRows, error: idErr } = await supabase.from('books').select('id');
      if (idErr) throw idErr;

      const allBookIds = (idRows || []).map((r: { id: string }) => r.id).filter(Boolean);
      let updatedCount = 0;

      const CHUNK_SIZE = 10;
      for (let i = 0; i < allBookIds.length; i += CHUNK_SIZE) {
        const chunk = allBookIds.slice(i, i + CHUNK_SIZE);
        const { data: chunkBooks, error: chunkErr } = await supabase
          .from('books')
          .select('id, chapters')
          .in('id', chunk);

        if (chunkErr) throw chunkErr;

        for (const book of (chunkBooks || []) as { id: string; chapters?: Chapter[] | null }[]) {
          const volume = computeBookVolumeStats(book.chapters);
          const { error: updErr } = await supabase
            .from('books')
            .update({
              total_pages: volume.mainContentPages,
              total_chapters: volume.totalChapters,
            })
            .eq('id', book.id);

          if (updErr) {
            if (isMissingColumnError(updErr)) {
              return NextResponse.json(
                {
                  ok: false,
                  missingColumns: true,
                  error:
                    'Колонки total_pages / total_chapters ещё не добавлены в таблицу books. Выполните SQL из файла supabase_book_stats.sql в Supabase SQL Editor.',
                },
                { status: 400 }
              );
            }
            throw updErr;
          }
          updatedCount += 1;
        }
      }

      return NextResponse.json({
        ok: true,
        updatedCount,
      });
    }

    // Действие 2: пакетный или точечный откат накрученного прогресса
    if (action === 'rollback') {
      const rawItems = Array.isArray(body?.items) ? body.items : [];
      const mode: 'full_reset' | 'trim_to_honest' =
        body?.mode === 'trim_to_honest' ? 'trim_to_honest' : 'full_reset';
      const notifyStudents = Boolean(body?.notifyStudents);
      const customReason = typeof body?.customReason === 'string' ? body.customReason.trim() : '';

      if (rawItems.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'Не выбрано ни одной записи для отката' },
          { status: 400 }
        );
      }

      const senderName = formatAdminSenderName(admin);
      const uniqueBookIds = Array.from(
        new Set(
          rawItems
            .map((it: { bookId?: string }) => (typeof it?.bookId === 'string' ? it.bookId.trim() : ''))
            .filter(Boolean)
        )
      ) as string[];

      const bookChaptersMap = new Map<string, { title: string; chapters: Chapter[] }>();
      if (mode === 'trim_to_honest' && uniqueBookIds.length > 0) {
        const CHUNK_SIZE = 10;
        for (let i = 0; i < uniqueBookIds.length; i += CHUNK_SIZE) {
          const chunk = uniqueBookIds.slice(i, i + CHUNK_SIZE);
          const { data: bData } = await supabase
            .from('books')
            .select('id, title, chapters')
            .in('id', chunk);
          for (const b of (bData || []) as { id: string; title?: string; chapters?: Chapter[] | null }[]) {
            if (b.chapters && Array.isArray(b.chapters) && b.chapters.length > 0) {
              bookChaptersMap.set(b.id, { title: b.title || b.id, chapters: b.chapters });
            }
          }
        }
      }

      let processedCount = 0;
      let skippedCount = 0;
      const backups: Array<{
        studentId: string;
        studentName: string;
        bookId: string;
        bookTitle: string;
        snapshot: Record<string, unknown>;
      }> = [];

      const checkedAccessByStudent = new Map<string, boolean>();

      for (const rawItem of rawItems) {
        const progressId = typeof rawItem?.progressId === 'string' ? rawItem.progressId.trim() : '';
        const studentId = typeof rawItem?.studentId === 'string' ? rawItem.studentId.trim() : '';
        const studentName = typeof rawItem?.studentName === 'string' ? rawItem.studentName.trim() : '';
        const bookId = typeof rawItem?.bookId === 'string' ? rawItem.bookId.trim() : '';
        const bookTitle = typeof rawItem?.bookTitle === 'string' ? rawItem.bookTitle.trim() : bookId;

        if (!studentId || !bookId) {
          skippedCount += 1;
          continue;
        }

        let allowed = checkedAccessByStudent.get(studentId);
        if (allowed === undefined) {
          const access = await verifyAdminCanAccessStudent(admin, studentId);
          allowed = access.allowed;
          checkedAccessByStudent.set(studentId, allowed);
        }
        if (!allowed) {
          skippedCount += 1;
          continue;
        }

        let q = supabase.from('reading_progress').select('*');
        if (progressId) q = q.eq('id', progressId);
        else q = q.eq('student_id', studentId).eq('book_id', bookId);
        const { data: existingRow } = await q.maybeSingle();

        if (!existingRow) {
          skippedCount += 1;
          continue;
        }

        backups.push({
          studentId,
          studentName,
          bookId,
          bookTitle,
          snapshot: existingRow as Record<string, unknown>,
        });

        const targetId = existingRow.id as string;

        if (mode === 'trim_to_honest') {
          const turns = Math.max(0, Number(existingRow.pages_turned || 0));
          const fast = Math.min(turns, Math.max(0, Number(existingRow.fast_turns_count || 0)));
          const honestPages = Math.max(0, turns - fast);
          const bookInfo = bookChaptersMap.get(bookId);

          if (honestPages === 0 || !bookInfo) {
            // Если честных страниц 0 — делаем полный сброс этой книги
            const zeroFull = {
              current_chapter: 0,
              current_page: 0,
              progress_percent: 0,
              reading_seconds: 0,
              pages_turned: 0,
              fast_turns_count: 0,
              avg_seconds_per_page: 0,
              min_seconds_per_page: null,
              started_at: null,
              last_opened_at: null,
              last_closed_at: null,
              completed_at: null,
            };
            const { error: zErr } = await supabase
              .from('reading_progress')
              .update(zeroFull)
              .eq('id', targetId);
            if (zErr && isMissingColumnError(zErr)) {
              await supabase
                .from('reading_progress')
                .update({
                  current_chapter: 0,
                  current_page: 0,
                  progress_percent: 0,
                  reading_seconds: 0,
                  pages_turned: 0,
                  fast_turns_count: 0,
                  avg_seconds_per_page: 0,
                  min_seconds_per_page: null,
                })
                .eq('id', targetId);
            }
            if (!existingRow.is_bookmarked) {
              await supabase.from('reading_progress').delete().eq('id', targetId);
            }
          } else {
            const honestPos = resolvePositionFromHonestPages(bookInfo.chapters, honestPages);
            const safeSeconds = Math.max(0, Number(existingRow.reading_seconds || 0));
            const nextAvg =
              honestPages > 0
                ? Math.round(Math.min(180, Math.max(12, safeSeconds / honestPages)) * 10) / 10
                : 0;

            const trimPayload = {
              current_chapter: honestPos.chapterIndex,
              current_page: honestPos.pageIndex,
              progress_percent: honestPos.progressPercent,
              pages_turned: honestPages,
              fast_turns_count: 0,
              avg_seconds_per_page: nextAvg,
              completed_at: null,
            };

            const { error: trimErr } = await supabase
              .from('reading_progress')
              .update(trimPayload)
              .eq('id', targetId);

            if (trimErr && isMissingColumnError(trimErr)) {
              await supabase
                .from('reading_progress')
                .update({
                  current_chapter: honestPos.chapterIndex,
                  current_page: honestPos.pageIndex,
                  progress_percent: honestPos.progressPercent,
                  pages_turned: honestPages,
                  fast_turns_count: 0,
                  avg_seconds_per_page: nextAvg,
                })
                .eq('id', targetId);
            }
          }
        } else {
          // Полный сброс записи
          const zeroFull = {
            current_chapter: 0,
            current_page: 0,
            progress_percent: 0,
            reading_seconds: 0,
            pages_turned: 0,
            fast_turns_count: 0,
            avg_seconds_per_page: 0,
            min_seconds_per_page: null,
            started_at: null,
            last_opened_at: null,
            last_closed_at: null,
            completed_at: null,
          };
          const { error: updErr } = await supabase
            .from('reading_progress')
            .update(zeroFull)
            .eq('id', targetId);

          if (updErr && isMissingColumnError(updErr)) {
            await supabase
              .from('reading_progress')
              .update({
                current_chapter: 0,
                current_page: 0,
                progress_percent: 0,
                reading_seconds: 0,
                pages_turned: 0,
                fast_turns_count: 0,
                avg_seconds_per_page: 0,
                min_seconds_per_page: null,
              })
              .eq('id', targetId);
          }

          if (!existingRow.is_bookmarked) {
            await supabase.from('reading_progress').delete().eq('id', targetId);
          }
        }

        if (notifyStudents) {
          const defaultMsg =
            mode === 'trim_to_honest'
              ? `📖 Прогресс по книге «${bookTitle}» скорректирован до реально прочитанных страниц (зафиксирован перескок глав или слишком быстрое пролистывание). Пожалуйста, читай книгу по порядку.`
              : `📖 Прогресс по книге «${bookTitle}» сброшен после проверки античита (перескок по главам или слишком быстрое пролистывание). Пожалуйста, читай книгу последовательно с самого начала.`;
          const message = customReason
            ? `${defaultMsg}\nКомментарий: ${customReason}`
            : defaultMsg;
          try {
            await supabase.from('student_messages').insert([
              {
                student_id: studentId,
                book_id: bookId,
                book_title: bookTitle,
                sender_name: senderName,
                message,
                is_read: false,
              },
            ]);
          } catch {
            // Таблица student_messages может отсутствовать
          }
        }

        processedCount += 1;
      }

      return NextResponse.json({
        ok: true,
        processedCount,
        skippedCount,
        backups,
      });
    }

    return NextResponse.json({ ok: false, error: 'Неизвестное действие' }, { status: 400 });
  } catch (err) {
    console.error('Ошибка выполнения действия аудита накруток:', err);
    return NextResponse.json(
      { ok: false, error: 'Не удалось выполнить операцию аудита' },
      { status: 500 }
    );
  }
}
