import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { supabase } from '@/lib/supabase';
import { GradeFilter, CategoryFilter, SortOption, ReaderTheme, ReaderFont } from '@/types/book';
import { evaluateBookCompletion } from '@/lib/readingMetrics';
import { computeProgressPercent } from '@/lib/bookPagination';
import { sumPointAdjustments, type StudentPointAdjustment } from '@/lib/pointAdjustments';
import { normalizeStudentClass, normalizeStudentName } from '@/lib/studentNormalize';

export interface StudentProfile {
  id: string;
  fullName: string;
  gradeClass: string;
}

export interface BookPositionBaseline {
  chapterIndex: number;
  pageIndex: number;
}

export interface BookProgress {
  chapterIndex: number;
  pageIndex: number;
  percent: number;
  readingSeconds?: number;
  pagesTurned?: number;
  fastTurnsCount?: number;
  avgSecondsPerPage?: number;
  minSecondsPerPage?: number | null;
  totalTurnSeconds?: number;
  completionRejectedReason?: string | null;
  /** Когда ученик впервые открыл книгу */
  startedAt?: string | null;
  /** Когда ученик открыл книгу в последней сессии */
  lastOpenedAt?: string | null;
  /** Когда ученик завершил/закрыл последнее чтение */
  lastClosedAt?: string | null;
  /** Когда книга была честно дочитана (100%) */
  completedAt?: string | null;
  /** Последняя синхронизация чтения */
  lastReadAt?: string | null;
  /** Ключи страниц ("глава:страница"), за которые уже начислены честные баллы */
  creditedPages?: string[];
  /** Базовая позиция, синхронизированная с БД (защита от повторного фарма при смене устройства/инкогнито) */
  syncedBaseline?: BookPositionBaseline | null;
}

export interface ReadingMetricDelta {
  deltaSeconds?: number;
  pageTurnElapsedSec?: number;
  isFastTurn?: boolean;
  /** Ключ страницы ("глава:страница") для защиты от повторного зачёта туда-сюда */
  creditedPageKey?: string;
  skipSync?: boolean;
}

const MAX_TURN_DURATION_FOR_AVG_SEC = 180;
let timestampColumnsUnsupported = false;
let metricsColumnsUnsupported = false;

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return (
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

async function upsertProgressToSupabase(payload: {
  student_id: string;
  book_id: string;
  is_bookmarked: boolean;
  current_chapter: number;
  current_page: number;
  progress_percent: number;
  reading_seconds: number;
  pages_turned: number;
  fast_turns_count: number;
  avg_seconds_per_page: number;
  min_seconds_per_page: number | null;
  last_read_at: string;
  started_at?: string | null;
  last_opened_at?: string | null;
  last_closed_at?: string | null;
  completed_at?: string | null;
}) {
  const basePayload = {
    student_id: payload.student_id,
    book_id: payload.book_id,
    is_bookmarked: payload.is_bookmarked,
    current_chapter: payload.current_chapter,
    current_page: payload.current_page,
    progress_percent: payload.progress_percent,
    last_read_at: payload.last_read_at,
  };

  const metricsPayload = {
    ...basePayload,
    reading_seconds: payload.reading_seconds,
    pages_turned: payload.pages_turned,
    fast_turns_count: payload.fast_turns_count,
    avg_seconds_per_page: payload.avg_seconds_per_page,
    min_seconds_per_page: payload.min_seconds_per_page,
  };

  const fullPayload = {
    ...metricsPayload,
    started_at: payload.started_at ?? null,
    last_opened_at: payload.last_opened_at ?? null,
    last_closed_at: payload.last_closed_at ?? null,
    completed_at: payload.completed_at ?? null,
  };

  if (metricsColumnsUnsupported) {
    const { error } = await supabase
      .from('reading_progress')
      .upsert(basePayload, { onConflict: 'student_id,book_id' });
    if (error) console.error('Ошибка сохранения прогресса:', error);
    return;
  }

  if (!timestampColumnsUnsupported) {
    const { error } = await supabase
      .from('reading_progress')
      .upsert(fullPayload, { onConflict: 'student_id,book_id' });

    if (!error) return;
    if (!isMissingColumnError(error)) {
      console.error('Ошибка сохранения прогресса:', error);
      return;
    }
    timestampColumnsUnsupported = true;
  }

  const { error: metricsError } = await supabase
    .from('reading_progress')
    .upsert(metricsPayload, { onConflict: 'student_id,book_id' });

  if (metricsError) {
    if (isMissingColumnError(metricsError)) {
      metricsColumnsUnsupported = true;
      const { error: fallbackError } = await supabase
        .from('reading_progress')
        .upsert(basePayload, { onConflict: 'student_id,book_id' });
      if (fallbackError) console.error('Ошибка сохранения прогресса:', fallbackError);
    } else {
      console.error('Ошибка сохранения прогресса:', metricsError);
    }
  }
}

interface ReadingState {
  student: StudentProfile | null;
  isLoginModalOpen: boolean;
  unreadMessagesCount: number;

  activeTab: 'all' | 'curriculum' | 'my-shelf';
  gradeFilter: GradeFilter;
  categoryFilter: CategoryFilter;
  searchQuery: string;
  sortBy: SortOption;
  myShelfIds: string[];
  readingProgress: Record<string, BookProgress>;
  pointAdjustments: StudentPointAdjustment[];
  bonusPoints: number;

  activeBookId: string | null;
  activeChapterIndex: number;
  readerFontSize: number;
  readerFontFamily: ReaderFont;
  readerTheme: ReaderTheme;
  equippedFrameId: string | null;
  equippedAvatarId: string;

  setLoginModalOpen: (open: boolean) => void;
  loginStudent: (fullName: string, gradeClass: string) => Promise<void>;
  logoutStudent: () => void;
  syncFromSupabase: () => Promise<void>;
  fetchUnreadMessagesCount: () => Promise<void>;
  setUnreadMessagesCount: (count: number) => void;

  setActiveTab: (tab: 'all' | 'curriculum' | 'my-shelf') => void;
  setGradeFilter: (grade: GradeFilter) => void;
  setCategoryFilter: (category: CategoryFilter) => void;
  setSearchQuery: (query: string) => void;
  setSortBy: (sort: SortOption) => void;
  toggleShelf: (bookId: string) => void;
  openReader: (bookId: string, chapterIndex?: number) => void;
  closeReader: () => void;
  setChapterIndex: (index: number) => void;
  markReadingOpened: (bookId: string, openedAt?: string) => void;
  markReadingClosed: (bookId: string, closedAt?: string) => void;
  saveProgress: (
    bookId: string,
    chapterIndex: number,
    pageIndex: number,
    totalChapters: number,
    totalPages: number,
    startChapterIndex?: number,
    totalBookPages?: number
  ) => void;
  recordReadingMetrics: (bookId: string, delta: ReadingMetricDelta) => void;
  setReaderFontSize: (size: number) => void;
  setReaderFontFamily: (font: ReaderFont) => void;
  setReaderTheme: (theme: ReaderTheme) => void;
  setEquippedFrameId: (frameId: string | null) => void;
  setEquippedAvatarId: (avatarId: string) => void;
}

export const useReadingStore = create<ReadingState>()(
  persist(
    (set, get) => ({
      student: null,
      isLoginModalOpen: false,
      unreadMessagesCount: 0,

      activeTab: 'all',
      gradeFilter: 'all',
      categoryFilter: 'all',
      searchQuery: '',
      sortBy: 'popular',
      myShelfIds: [],
      readingProgress: {},
      pointAdjustments: [],
      bonusPoints: 0,

      activeBookId: null,
      activeChapterIndex: 0,
      readerFontSize: 19,
      readerFontFamily: 'serif',
      readerTheme: 'paper',
      equippedFrameId: null,
      equippedAvatarId: 'default_reader',

      setLoginModalOpen: (open) => set({ isLoginModalOpen: open }),

      loginStudent: async (fullName, gradeClass) => {
        const cleanName = normalizeStudentName(fullName);
        const cleanClass = normalizeStudentClass(gradeClass);
        if (!cleanName || !cleanClass) return;

        let { data: existing } = await supabase
          .from('students')
          .select('*')
          .eq('full_name', cleanName)
          .eq('grade_class', cleanClass)
          .maybeSingle();

        if (!existing) {
          const { data: created, error } = await supabase
            .from('students')
            .insert([{ full_name: cleanName, grade_class: cleanClass }])
            .select()
            .single();
          if (error) throw error;
          existing = created;
        }

        const prevStudentId = get().student?.id;
        set({
          student: {
            id: existing.id,
            fullName: existing.full_name,
            gradeClass: existing.grade_class,
          },
          isLoginModalOpen: false,
          ...(prevStudentId && prevStudentId !== existing.id
            ? { readingProgress: {}, myShelfIds: [], pointAdjustments: [], bonusPoints: 0 }
            : {}),
        });

        await get().syncFromSupabase();
        await get().fetchUnreadMessagesCount();
      },

      logoutStudent: () =>
        set({
          student: null,
          myShelfIds: [],
          readingProgress: {},
          pointAdjustments: [],
          bonusPoints: 0,
          unreadMessagesCount: 0,
          equippedFrameId: null,
          equippedAvatarId: 'default_reader',
          readerTheme: 'paper',
        }),

      setUnreadMessagesCount: (count) => set({ unreadMessagesCount: Math.max(0, count) }),

      fetchUnreadMessagesCount: async () => {
        const student = get().student;
        if (!student) {
          set({ unreadMessagesCount: 0 });
          return;
        }
        try {
          const { count, error } = await supabase
            .from('student_messages')
            .select('id', { count: 'exact', head: true })
            .eq('student_id', student.id)
            .eq('is_read', false);

          if (!error && typeof count === 'number') {
            set({ unreadMessagesCount: count });
          }
        } catch {
          // Таблица student_messages ещё может быть не создана
        }
      },

      syncFromSupabase: async () => {
        const student = get().student;
        if (!student) return;

        const { data } = await supabase
          .from('reading_progress')
          .select('*')
          .eq('student_id', student.id);

        if (data) {
          const prevProgress = get().readingProgress;
          const shelf: string[] = [];
          const progressMap: Record<string, BookProgress> = {};
          data.forEach((row) => {
            if (row.is_bookmarked) shelf.push(row.book_id);
            const readingSeconds = Number(row.reading_seconds || 0);
            const pagesTurned = Number(row.pages_turned || 0);
            const fastTurnsCount = Number(row.fast_turns_count || 0);
            const avgSecondsPerPage = Number(row.avg_seconds_per_page || 0);
            const minSecondsPerPage =
              row.min_seconds_per_page !== null && row.min_seconds_per_page !== undefined
                ? Number(row.min_seconds_per_page)
                : null;
            const prevLocal = prevProgress[row.book_id];
            const creditedPages = prevLocal?.creditedPages;
            const rowChapter = row.current_chapter || 0;
            const rowPage = row.current_page || 0;

            let syncedBaseline = prevLocal?.syncedBaseline ?? null;
            if (
              !syncedBaseline &&
              (!creditedPages || creditedPages.length === 0) &&
              pagesTurned >= 3 &&
              avgSecondsPerPage >= 10 &&
              (rowChapter > 0 || rowPage > 0)
            ) {
              syncedBaseline = { chapterIndex: rowChapter, pageIndex: rowPage };
            }

            if (
              row.progress_percent > 0 ||
              rowChapter > 0 ||
              rowPage > 0 ||
              readingSeconds > 0 ||
              pagesTurned > 0 ||
              Boolean(row.started_at || row.last_opened_at)
            ) {
              progressMap[row.book_id] = {
                chapterIndex: rowChapter,
                pageIndex: rowPage,
                percent: row.progress_percent || 0,
                readingSeconds,
                pagesTurned,
                fastTurnsCount,
                avgSecondsPerPage,
                minSecondsPerPage,
                totalTurnSeconds: avgSecondsPerPage * pagesTurned,
                startedAt: row.started_at ?? prevLocal?.startedAt ?? null,
                lastOpenedAt: row.last_opened_at ?? prevLocal?.lastOpenedAt ?? null,
                lastClosedAt: row.last_closed_at ?? prevLocal?.lastClosedAt ?? null,
                completedAt: row.completed_at ?? prevLocal?.completedAt ?? null,
                lastReadAt: row.last_read_at ?? prevLocal?.lastReadAt ?? null,
                creditedPages,
                syncedBaseline,
              };
            }
          });
          set({ myShelfIds: shelf, readingProgress: progressMap });
        }

        try {
          const { data: adjData, error: adjError } = await supabase
            .from('student_point_adjustments')
            .select('id, student_id, points, reason, sender_name, created_at')
            .eq('student_id', student.id)
            .order('created_at', { ascending: false });

          if (!adjError && adjData) {
            const rows = adjData as StudentPointAdjustment[];
            set({
              pointAdjustments: rows,
              bonusPoints: sumPointAdjustments(rows),
            });
          }
        } catch {
          // Таблица student_point_adjustments ещё может быть не создана
        }
      },

      setActiveTab: (tab) => set({ activeTab: tab }),
      setGradeFilter: (grade) => set({ gradeFilter: grade }),
      setCategoryFilter: (category) => set({ categoryFilter: category }),
      setSearchQuery: (query) => set({ searchQuery: query }),
      setSortBy: (sort) => set({ sortBy: sort }),

      toggleShelf: (bookId) => {
        const { student, myShelfIds, readingProgress } = get();
        if (!student) {
          set({ isLoginModalOpen: true });
          return;
        }

        const exists = myShelfIds.includes(bookId);
        const nextShelf = exists ? myShelfIds.filter((id) => id !== bookId) : [...myShelfIds, bookId];
        set({ myShelfIds: nextShelf });

        const curr = readingProgress[bookId] || { chapterIndex: 0, pageIndex: 0, percent: 0 };
        void upsertProgressToSupabase({
          student_id: student.id,
          book_id: bookId,
          is_bookmarked: !exists,
          current_chapter: curr.chapterIndex,
          current_page: curr.pageIndex,
          progress_percent: curr.percent,
          reading_seconds: Math.round(curr.readingSeconds || 0),
          pages_turned: curr.pagesTurned || 0,
          fast_turns_count: curr.fastTurnsCount || 0,
          avg_seconds_per_page: Number((curr.avgSecondsPerPage || 0).toFixed(1)),
          min_seconds_per_page: curr.minSecondsPerPage ?? null,
          last_read_at: curr.lastReadAt || new Date().toISOString(),
          started_at: curr.startedAt ?? null,
          last_opened_at: curr.lastOpenedAt ?? null,
          last_closed_at: curr.lastClosedAt ?? null,
          completed_at: curr.completedAt ?? null,
        });
      },

      openReader: (bookId, chapterIndex = 0) =>
        set((state) => ({
          activeBookId: bookId,
          activeChapterIndex: state.readingProgress[bookId]?.chapterIndex ?? chapterIndex,
        })),

      closeReader: () => set({ activeBookId: null }),
      setChapterIndex: (index) => set({ activeChapterIndex: index }),

      markReadingOpened: (bookId, openedAt) => {
        const { student, myShelfIds, readingProgress } = get();
        const now = openedAt || new Date().toISOString();
        const prev = readingProgress[bookId];
        const nextEntry: BookProgress = {
          chapterIndex: prev?.chapterIndex ?? 0,
          pageIndex: prev?.pageIndex ?? 0,
          percent: prev?.percent ?? 0,
          readingSeconds: prev?.readingSeconds ?? 0,
          pagesTurned: prev?.pagesTurned ?? 0,
          fastTurnsCount: prev?.fastTurnsCount ?? 0,
          avgSecondsPerPage: prev?.avgSecondsPerPage ?? 0,
          minSecondsPerPage: prev?.minSecondsPerPage ?? null,
          totalTurnSeconds: prev?.totalTurnSeconds ?? 0,
          completionRejectedReason: prev?.completionRejectedReason ?? null,
          startedAt: prev?.startedAt || now,
          lastOpenedAt: now,
          lastClosedAt: prev?.lastClosedAt ?? now,
          completedAt: prev?.completedAt ?? null,
          lastReadAt: now,
          creditedPages: prev?.creditedPages,
          syncedBaseline: prev?.syncedBaseline ?? null,
        };

        set({
          readingProgress: {
            ...readingProgress,
            [bookId]: nextEntry,
          },
        });

        if (student) {
          void upsertProgressToSupabase({
            student_id: student.id,
            book_id: bookId,
            is_bookmarked: myShelfIds.includes(bookId),
            current_chapter: nextEntry.chapterIndex,
            current_page: nextEntry.pageIndex,
            progress_percent: nextEntry.percent,
            reading_seconds: Math.round(nextEntry.readingSeconds || 0),
            pages_turned: nextEntry.pagesTurned || 0,
            fast_turns_count: nextEntry.fastTurnsCount || 0,
            avg_seconds_per_page: Number((nextEntry.avgSecondsPerPage || 0).toFixed(1)),
            min_seconds_per_page: nextEntry.minSecondsPerPage ?? null,
            last_read_at: now,
            started_at: nextEntry.startedAt ?? now,
            last_opened_at: nextEntry.lastOpenedAt ?? now,
            last_closed_at: nextEntry.lastClosedAt ?? now,
            completed_at: nextEntry.completedAt ?? null,
          });
        }
      },

      markReadingClosed: (bookId, closedAt) => {
        const { student, myShelfIds, readingProgress } = get();
        const prev = readingProgress[bookId];
        if (!prev) return;

        const now = closedAt || new Date().toISOString();
        const nextEntry: BookProgress = {
          ...prev,
          startedAt: prev.startedAt || prev.lastOpenedAt || now,
          lastOpenedAt: prev.lastOpenedAt || prev.startedAt || now,
          lastClosedAt: now,
          lastReadAt: now,
        };

        set({
          readingProgress: {
            ...readingProgress,
            [bookId]: nextEntry,
          },
        });

        if (student) {
          void upsertProgressToSupabase({
            student_id: student.id,
            book_id: bookId,
            is_bookmarked: myShelfIds.includes(bookId),
            current_chapter: nextEntry.chapterIndex,
            current_page: nextEntry.pageIndex,
            progress_percent: nextEntry.percent,
            reading_seconds: Math.round(nextEntry.readingSeconds || 0),
            pages_turned: nextEntry.pagesTurned || 0,
            fast_turns_count: nextEntry.fastTurnsCount || 0,
            avg_seconds_per_page: Number((nextEntry.avgSecondsPerPage || 0).toFixed(1)),
            min_seconds_per_page: nextEntry.minSecondsPerPage ?? null,
            last_read_at: now,
            started_at: nextEntry.startedAt ?? now,
            last_opened_at: nextEntry.lastOpenedAt ?? now,
            last_closed_at: now,
            completed_at: nextEntry.completedAt ?? null,
          });
        }
      },

      saveProgress: (
        bookId,
        chapterIndex,
        pageIndex,
        totalChapters,
        totalPages,
        startChapterIndex = 0,
        totalBookPages
      ) => {
        const { student, myShelfIds, readingProgress } = get();
        const now = new Date().toISOString();
        const rawPercent = computeProgressPercent(
          chapterIndex,
          pageIndex,
          totalChapters,
          totalPages,
          startChapterIndex
        );
        const prev = readingProgress[bookId];

        const readingSeconds = prev?.readingSeconds || 0;
        const pagesTurned = prev?.pagesTurned || 0;
        const fastTurnsCount = prev?.fastTurnsCount || 0;
        const avgSecondsPerPage = prev?.avgSecondsPerPage || 0;
        const minSecondsPerPage = prev?.minSecondsPerPage ?? null;

        let percent = rawPercent;
        let completionRejectedReason: string | null = null;

        if (rawPercent >= 95) {
          const check = evaluateBookCompletion({
            progressPercent: rawPercent,
            readingSeconds,
            pagesTurned,
            fastTurnsCount,
            avgSecondsPerPage,
            minSecondsPerPage,
            currentChapter: chapterIndex,
            currentPage: pageIndex,
            totalBookPages: totalBookPages ?? null,
            totalBookChapters: totalChapters,
          });
          if (!check.counted) {
            percent = 94;
            completionRejectedReason = check.reason;
          }
        }

        const startedAt = prev?.startedAt || prev?.lastOpenedAt || now;
        const lastOpenedAt = prev?.lastOpenedAt || prev?.startedAt || now;
        const completedAt =
          percent >= 95 ? prev?.completedAt || now : prev?.completedAt ?? null;

        const nextEntry: BookProgress = {
          chapterIndex,
          pageIndex,
          percent,
          readingSeconds,
          pagesTurned,
          fastTurnsCount,
          avgSecondsPerPage,
          minSecondsPerPage,
          totalTurnSeconds: prev?.totalTurnSeconds || 0,
          completionRejectedReason,
          startedAt,
          lastOpenedAt,
          lastClosedAt: now,
          completedAt,
          lastReadAt: now,
          creditedPages: prev?.creditedPages,
          syncedBaseline: prev?.syncedBaseline ?? null,
        };

        set({
          readingProgress: {
            ...readingProgress,
            [bookId]: nextEntry,
          },
        });

        if (student) {
          void upsertProgressToSupabase({
            student_id: student.id,
            book_id: bookId,
            is_bookmarked: myShelfIds.includes(bookId),
            current_chapter: chapterIndex,
            current_page: pageIndex,
            progress_percent: percent,
            reading_seconds: Math.round(nextEntry.readingSeconds || 0),
            pages_turned: nextEntry.pagesTurned || 0,
            fast_turns_count: nextEntry.fastTurnsCount || 0,
            avg_seconds_per_page: Number((nextEntry.avgSecondsPerPage || 0).toFixed(1)),
            min_seconds_per_page: nextEntry.minSecondsPerPage ?? null,
            last_read_at: now,
            started_at: startedAt,
            last_opened_at: lastOpenedAt,
            last_closed_at: now,
            completed_at: completedAt,
          });
        }
      },

      recordReadingMetrics: (bookId, delta) => {
        const { student, myShelfIds, readingProgress } = get();
        const now = new Date().toISOString();
        const prev = readingProgress[bookId] || {
          chapterIndex: 0,
          pageIndex: 0,
          percent: 1,
          readingSeconds: 0,
          pagesTurned: 0,
          fastTurnsCount: 0,
          avgSecondsPerPage: 0,
          minSecondsPerPage: null,
          totalTurnSeconds: 0,
          startedAt: now,
          lastOpenedAt: now,
        };

        const addSeconds = Math.max(0, Math.round(delta.deltaSeconds || 0));
        const nextReadingSeconds = (prev.readingSeconds || 0) + addSeconds;

        let nextPagesTurned = prev.pagesTurned || 0;
        let nextFastTurns = prev.fastTurnsCount || 0;
        let nextTotalTurnSeconds = prev.totalTurnSeconds ?? (prev.avgSecondsPerPage || 0) * nextPagesTurned;
        let nextAvg = prev.avgSecondsPerPage || 0;
        let nextMin = prev.minSecondsPerPage ?? null;
        let nextCreditedPages = prev.creditedPages;
        let recordedTurn = false;

        if (typeof delta.pageTurnElapsedSec === 'number' && Number.isFinite(delta.pageTurnElapsedSec)) {
          const isDuplicateCreditedPage =
            Boolean(delta.creditedPageKey) &&
            Array.isArray(prev.creditedPages) &&
            prev.creditedPages.includes(delta.creditedPageKey!);

          if (!isDuplicateCreditedPage) {
            const rawTurnSec = Math.max(0.1, Math.round(delta.pageTurnElapsedSec * 10) / 10);
            const cappedForAvg = Math.min(rawTurnSec, MAX_TURN_DURATION_FOR_AVG_SEC);
            nextPagesTurned += 1;
            if (delta.isFastTurn) {
              nextFastTurns += 1;
            } else if (delta.creditedPageKey) {
              nextCreditedPages = [...(prev.creditedPages || []), delta.creditedPageKey];
            }
            nextTotalTurnSeconds += cappedForAvg;
            nextAvg = Math.round((nextTotalTurnSeconds / nextPagesTurned) * 10) / 10;
            nextMin = nextMin === null ? rawTurnSec : Math.min(nextMin, rawTurnSec);
            recordedTurn = true;
          }
        }

        if (addSeconds === 0 && !recordedTurn) {
          return;
        }

        const startedAt = prev.startedAt || prev.lastOpenedAt || now;
        const lastOpenedAt = prev.lastOpenedAt || prev.startedAt || now;
        const nextEntry: BookProgress = {
          ...prev,
          readingSeconds: nextReadingSeconds,
          pagesTurned: nextPagesTurned,
          fastTurnsCount: nextFastTurns,
          avgSecondsPerPage: nextAvg,
          minSecondsPerPage: nextMin,
          totalTurnSeconds: nextTotalTurnSeconds,
          startedAt,
          lastOpenedAt,
          lastClosedAt: now,
          lastReadAt: now,
          creditedPages: nextCreditedPages,
        };

        set({
          readingProgress: {
            ...readingProgress,
            [bookId]: nextEntry,
          },
        });

        if (student && !delta.skipSync) {
          void upsertProgressToSupabase({
            student_id: student.id,
            book_id: bookId,
            is_bookmarked: myShelfIds.includes(bookId),
            current_chapter: nextEntry.chapterIndex,
            current_page: nextEntry.pageIndex,
            progress_percent: nextEntry.percent,
            reading_seconds: Math.round(nextEntry.readingSeconds || 0),
            pages_turned: nextEntry.pagesTurned || 0,
            fast_turns_count: nextEntry.fastTurnsCount || 0,
            avg_seconds_per_page: Number((nextEntry.avgSecondsPerPage || 0).toFixed(1)),
            min_seconds_per_page: nextEntry.minSecondsPerPage ?? null,
            last_read_at: now,
            started_at: startedAt,
            last_opened_at: lastOpenedAt,
            last_closed_at: now,
            completed_at: nextEntry.completedAt ?? null,
          });
        }
      },

      setReaderFontSize: (size) => set({ readerFontSize: size }),
      setReaderFontFamily: (font) => set({ readerFontFamily: font }),
      setReaderTheme: (theme) => set({ readerTheme: theme }),
      setEquippedFrameId: (frameId) => set({ equippedFrameId: frameId }),
      setEquippedAvatarId: (avatarId) => set({ equippedAvatarId: avatarId }),
    }),
    {
      name: 'ngs-library-storage',
      partialize: (state) => ({
        student: state.student,
        myShelfIds: state.myShelfIds,
        readingProgress: state.readingProgress,
        bonusPoints: state.bonusPoints,
        readerFontSize: state.readerFontSize,
        readerFontFamily: state.readerFontFamily,
        readerTheme: state.readerTheme,
        equippedFrameId: state.equippedFrameId,
        equippedAvatarId: state.equippedAvatarId,
      }),
    }
  )
);
