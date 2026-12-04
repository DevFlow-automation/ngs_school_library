'use client';

import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useReadingStore } from '@/store/useReadingStore';
import { fetchBookWithChapters, getCachedBookById } from '@/lib/booksService';
import { 
  ArrowLeft, Sliders, Bookmark, Search, 
  ChevronLeft, ChevronRight, CheckCircle2, ListFilter, X, Clock, Lock, AlertTriangle,
  Loader2, RefreshCw, BookOpen, Pause, ShieldCheck
} from 'lucide-react';
import { Book, ReaderTheme } from '@/types/book';
import {
  AFK_PAUSE_TIMEOUT_MS,
  MAX_ACTIVE_MS_PER_PAGE,
  MAX_ACTIVE_SECONDS_PER_PAGE,
  evaluateBookCompletion,
  evaluateReadingPace,
  formatReadingTimer,
  getFastChapterThresholdSeconds,
  getFastTurnThresholdSeconds,
  getMinPageReadSeconds,
} from '@/lib/readingMetrics';
import {
  generateReadingCheckQuestion,
  type ReadingCheckQuestion,
} from '@/lib/readingCheck';
import {
  sendAutoReadingWarning,
  type AutoWarningParams,
} from '@/lib/autoWarnings';
import {
  calculateStudentPoints,
  getAgeGroup,
  getUnlockableThemesForAgeGroup,
} from '@/lib/gamification';
import { computeBookVolumeStats, paginateChapterParagraphs } from '@/lib/bookPagination';
import { getBookFrontMatterInfo } from '@/lib/frontMatter';
import {
  sendReadingCloseBeacon,
  startReadingSession,
  updateReadingSession,
} from '@/lib/readingSessions';

const AUTO_FLUSH_MS = 15000;
const CHECK_MIN_PAGES = 10;
const CHECK_MAX_PAGES = 14;
const CHECK_MAX_INTERVAL_MS = 15 * 60 * 1000;
const SAME_PIXEL_STREAK_TRIGGER = 5;
const ROBOTIC_INTERVAL_COUNT = 6;
const ROBOTIC_INTERVAL_MAX_SPREAD_SEC = 1.5;

const pickNextCheckPageThreshold = () =>
  CHECK_MIN_PAGES + Math.floor(Math.random() * (CHECK_MAX_PAGES - CHECK_MIN_PAGES + 1));

type TimerPauseReason = 'none' | 'blur' | 'afk' | 'page_limit' | 'check';

interface PendingCheckAdvance {
  kind: 'next_page' | 'next_chapter';
  pageKey: string;
  alreadyCredited: boolean;
  elapsedSec: number;
  isFastTurn: boolean;
  chapterElapsedSec?: number;
  isFastChapter?: boolean;
}

interface LivePaceWarning {
  severity: 'warning' | 'danger';
  title: string;
  message: string;
  sentToProfile?: boolean;
}

export const ReaderModal: React.FC = () => {
  const { 
    student,
    activeBookId, 
    activeChapterIndex, 
    closeReader, 
    setChapterIndex,
    readingProgress,
    bonusPoints,
    markReadingOpened,
    markReadingClosed,
    saveProgress,
    recordReadingMetrics,
    fetchUnreadMessagesCount,
    readerFontSize,
    readerFontFamily,
    readerTheme,
    setReaderFontSize,
    setReaderFontFamily,
    setReaderTheme,
    toggleShelf,
    myShelfIds
  } = useReadingStore();

  const [showSettings, setShowSettings] = useState(false);
  const [showMobileToc, setShowMobileToc] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [maxUnlockedChapter, setMaxUnlockedChapter] = useState(0);
  const [maxUnlockedPage, setMaxUnlockedPage] = useState(0);
  const [pageActiveSec, setPageActiveSec] = useState(0);
  const [chapterSearch, setChapterSearch] = useState('');
  const [liveExtraSec, setLiveExtraSec] = useState(0);
  const [loadedBook, setLoadedBook] = useState<Book | null>(null);
  const [isLoadingBook, setIsLoadingBook] = useState(false);
  const [isSlowBookLoad, setIsSlowBookLoad] = useState(false);
  const [bookLoadError, setBookLoadError] = useState(false);
  const [readyBookId, setReadyBookId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [liveWarning, setLiveWarning] = useState<LivePaceWarning | null>(null);
  const [timerPauseReason, setTimerPauseReason] = useState<TimerPauseReason>('none');
  const [activeCheck, setActiveCheck] = useState<ReadingCheckQuestion | null>(null);
  const [checkWrongIndices, setCheckWrongIndices] = useState<number[]>([]);
  const [checkWrongCount, setCheckWrongCount] = useState(0);
  const textScrollRef = useRef<HTMLDivElement>(null);

  // Рефы для точного подсчёта активного времени чтения, AFK-паузы, лимита на страницу и античита
  const unsavedReadingMsRef = useRef(0);
  const pageActiveMsRef = useRef(0);
  const chapterActiveMsRef = useRef(0);
  const activeSinceRef = useRef<number | null>(null);
  const lastActivityAtRef = useRef<number>(0);
  const pageLimitReachedRef = useRef(false);
  const activeCheckRef = useRef<ReadingCheckQuestion | null>(null);
  const pendingCheckAdvanceRef = useRef<PendingCheckAdvance | null>(null);
  const pagesSinceLastCheckRef = useRef(0);
  const readingMsSinceLastCheckRef = useRef(0);
  const nextCheckAfterPagesRef = useRef(pickNextCheckPageThreshold());
  const lastNextClickPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const hadHumanMoveSinceLastTurnRef = useRef(true);
  const samePixelClickStreakRef = useRef(0);
  const recentTurnIntervalsRef = useRef<number[]>([]);
  const fastPageStreakRef = useRef(0);
  const fastChapterStreakRef = useRef(0);
  const repeatTurnStreakRef = useRef(0);
  const chapterSkipCountRef = useRef(0);
  const maxVisitedChapterRef = useRef(0);
  const warningHideTimerRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionBookIdRef = useRef<string | null>(null);
  const sessionStartSecondsRef = useRef(0);
  const sessionStartPagesRef = useRef(0);
  const sessionLatestChapterRef = useRef(0);
  const sessionLatestPageRef = useRef(0);

  const dismissLiveWarning = useCallback(() => {
    if (warningHideTimerRef.current !== null) {
      window.clearTimeout(warningHideTimerRef.current);
      warningHideTimerRef.current = null;
    }
    setLiveWarning(null);
  }, []);

  const showLiveWarning = useCallback((warning: LivePaceWarning, autoHideMs = 10000) => {
    if (warningHideTimerRef.current !== null) {
      window.clearTimeout(warningHideTimerRef.current);
      warningHideTimerRef.current = null;
    }
    setLiveWarning(warning);
    warningHideTimerRef.current = window.setTimeout(() => {
      setLiveWarning(null);
      warningHideTimerRef.current = null;
    }, autoHideMs);
  }, []);

  const captureActiveSlice = useCallback((keepRunning: boolean) => {
    const now = performance.now();
    if (activeSinceRef.current !== null) {
      const afkCapEnd =
        lastActivityAtRef.current > 0
          ? Math.min(now, lastActivityAtRef.current + AFK_PAUSE_TIMEOUT_MS)
          : now;
      const rawElapsed = Math.max(0, afkCapEnd - activeSinceRef.current);
      const remainingPageAllowance = Math.max(0, MAX_ACTIVE_MS_PER_PAGE - pageActiveMsRef.current);
      const credited = Math.min(rawElapsed, remainingPageAllowance);

      unsavedReadingMsRef.current += credited;
      pageActiveMsRef.current += credited;
      chapterActiveMsRef.current += credited;
      readingMsSinceLastCheckRef.current += credited;

      if (pageActiveMsRef.current >= MAX_ACTIVE_MS_PER_PAGE) {
        pageLimitReachedRef.current = true;
      }
    }
    activeSinceRef.current =
      keepRunning && !pageLimitReachedRef.current && !activeCheckRef.current ? now : null;
  }, []);

  const syncSessionProgress = useCallback(
    (bookId: string, opts?: { useBeacon?: boolean; closedAt?: string }) => {
      const currentStudent = useReadingStore.getState().student;
      if (!currentStudent?.id) return;
      const latestProg = useReadingStore.getState().readingProgress[bookId];
      const closedAt = opts?.closedAt || new Date().toISOString();
      const durationSeconds = Math.max(
        0,
        Math.round((latestProg?.readingSeconds || 0) - sessionStartSecondsRef.current)
      );
      const pagesTurned = Math.max(
        0,
        (latestProg?.pagesTurned || 0) - sessionStartPagesRef.current
      );
      const payload = {
        sessionId: sessionBookIdRef.current === bookId ? sessionIdRef.current : null,
        studentId: currentStudent.id,
        bookId,
        closedAt,
        durationSeconds,
        pagesTurned,
        endChapter: latestProg?.chapterIndex ?? sessionLatestChapterRef.current,
        endPage: latestProg?.pageIndex ?? sessionLatestPageRef.current,
        progressPercent: latestProg?.percent ?? 0,
      };

      if (opts?.useBeacon) {
        sendReadingCloseBeacon(payload);
      } else if (payload.sessionId) {
        void updateReadingSession(payload);
      }
    },
    []
  );

  const flushReadingMetrics = useCallback(
    (
      bookId: string,
      opts?: {
        pageTurnElapsedSec?: number;
        isFastTurn?: boolean;
        creditedPageKey?: string;
        skipSync?: boolean;
      }
    ) => {
      const isRunning = activeSinceRef.current !== null;
      captureActiveSlice(isRunning);

      const wholeSeconds = Math.floor(unsavedReadingMsRef.current / 1000);
      if (wholeSeconds > 0) {
        unsavedReadingMsRef.current -= wholeSeconds * 1000;
        setLiveExtraSec(0);
      }

      if (wholeSeconds > 0 || typeof opts?.pageTurnElapsedSec === 'number') {
        recordReadingMetrics(bookId, {
          deltaSeconds: wholeSeconds,
          pageTurnElapsedSec: opts?.pageTurnElapsedSec,
          isFastTurn: opts?.isFastTurn,
          creditedPageKey: opts?.creditedPageKey,
          skipSync: opts?.skipSync,
        });
      }

      if (!opts?.skipSync) {
        syncSessionProgress(bookId);
      }
    },
    [captureActiveSlice, recordReadingMetrics, syncSessionProgress]
  );

  // Ленивая подгрузка текста (chapters) только для открытой книги
  useEffect(() => {
    if (!activeBookId) {
      setLoadedBook(null);
      setIsLoadingBook(false);
      setIsSlowBookLoad(false);
      setBookLoadError(false);
      setReadyBookId(null);
      return;
    }

    let cancelled = false;
    const cached = getCachedBookById(activeBookId);

    if (cached && cached.chaptersLoaded && cached.chapters.length > 0) {
      setLoadedBook(cached);
      setIsLoadingBook(false);
      setIsSlowBookLoad(false);
      setBookLoadError(false);
      return;
    }

    // Сразу показываем метаданные книги в шапке читалки, пока подгружается текст
    setLoadedBook(cached || null);
    setIsLoadingBook(true);
    setIsSlowBookLoad(false);
    setBookLoadError(false);
    setReadyBookId(null);

    const slowTimer = window.setTimeout(() => {
      if (!cancelled) setIsSlowBookLoad(true);
    }, 3500);

    fetchBookWithChapters(activeBookId)
      .then((fullBook) => {
        if (cancelled) return;
        if (fullBook) {
          setLoadedBook(fullBook);
          setBookLoadError(false);
        } else {
          setBookLoadError(true);
        }
      })
      .catch((err) => {
        console.error('Ошибка загрузки текста книги:', err);
        if (!cancelled) setBookLoadError(true);
      })
      .finally(() => {
        window.clearTimeout(slowTimer);
        if (!cancelled) {
          setIsLoadingBook(false);
          setIsSlowBookLoad(false);
        }
      });

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
    };
  }, [activeBookId, reloadNonce]);

  const book = loadedBook && loadedBook.id === activeBookId ? loadedBook : null;
  const isBookReady = Boolean(
    activeBookId && book && book.chaptersLoaded && book.chapters.length > 0 && !isLoadingBook
  );

  const currentChapter = useMemo(() => {
    if (!book || !book.chapters || book.chapters.length === 0) {
      return { title: 'Глава I', paragraphs: ['Текст произведения готовится к публикации.'] };
    }
    return book.chapters[activeChapterIndex] || book.chapters[0];
  }, [book, activeChapterIndex]);

  const pages: string[][] = useMemo(
    () => paginateChapterParagraphs(currentChapter.paragraphs),
    [currentChapter]
  );

  const totalChapters = book?.chapters?.length || 0;
  const totalPages = pages.length;

  const frontMatterInfo = useMemo(
    () => getBookFrontMatterInfo(book?.chapters),
    [book?.chapters]
  );
  const mainContentStartIndex = frontMatterInfo.mainContentStartIndex;
  const bookVolumeStats = useMemo(
    () => computeBookVolumeStats(book?.chapters),
    [book?.chapters]
  );

  useEffect(() => {
    if (activeBookId && isBookReady && readyBookId !== activeBookId) {
      const savedProgress = readingProgress[activeBookId];
      const savedCh = savedProgress?.chapterIndex || 0;
      const savedPage = savedProgress?.pageIndex || 0;
      const initialPage = savedPage < totalPages ? savedPage : 0;
      const initialUnlockedCh = Math.max(mainContentStartIndex, savedCh, activeChapterIndex);
      const initialUnlockedPg = initialUnlockedCh === activeChapterIndex ? initialPage : 0;
      setCurrentPage(initialPage);
      setMaxUnlockedChapter(initialUnlockedCh);
      setMaxUnlockedPage(initialUnlockedPg);
      setPageActiveSec(0);
      setShowMobileToc(false);
      fastPageStreakRef.current = 0;
      fastChapterStreakRef.current = 0;
      repeatTurnStreakRef.current = 0;
      chapterSkipCountRef.current = 0;
      chapterActiveMsRef.current = 0;
      pageLimitReachedRef.current = false;
      activeCheckRef.current = null;
      pendingCheckAdvanceRef.current = null;
      pagesSinceLastCheckRef.current = 0;
      readingMsSinceLastCheckRef.current = 0;
      nextCheckAfterPagesRef.current = pickNextCheckPageThreshold();
      lastNextClickPosRef.current = null;
      lastPointerPosRef.current = null;
      hadHumanMoveSinceLastTurnRef.current = true;
      samePixelClickStreakRef.current = 0;
      recentTurnIntervalsRef.current = [];
      setActiveCheck(null);
      setCheckWrongIndices([]);
      setCheckWrongCount(0);
      setTimerPauseReason('none');
      maxVisitedChapterRef.current = Math.max(
        mainContentStartIndex,
        savedProgress?.chapterIndex || 0,
        activeChapterIndex
      );
      dismissLiveWarning();

      // Фиксируем время открытия книги и запускаем запись сессии чтения
      const openedAt = new Date().toISOString();
      sessionIdRef.current = null;
      sessionBookIdRef.current = activeBookId;
      sessionStartSecondsRef.current = savedProgress?.readingSeconds || 0;
      sessionStartPagesRef.current = savedProgress?.pagesTurned || 0;
      sessionLatestChapterRef.current = activeChapterIndex;
      sessionLatestPageRef.current = initialPage;
      markReadingOpened(activeBookId, openedAt);

      const currentStudent = useReadingStore.getState().student;
      if (currentStudent?.id) {
        const targetBookId = activeBookId;
        void startReadingSession({
          studentId: currentStudent.id,
          bookId: targetBookId,
          openedAt,
          chapterIndex: activeChapterIndex,
          pageIndex: initialPage,
          progressPercent: savedProgress?.percent || 0,
        }).then((createdId) => {
          if (!createdId) return;
          if (sessionBookIdRef.current === targetBookId) {
            sessionIdRef.current = createdId;
          } else {
            // Если ученик успел закрыть книгу до ответа Supabase, сразу фиксируем время закрытия
            const latestProg = useReadingStore.getState().readingProgress[targetBookId];
            void updateReadingSession({
              sessionId: createdId,
              studentId: currentStudent.id,
              bookId: targetBookId,
              closedAt: latestProg?.lastClosedAt || new Date().toISOString(),
              durationSeconds: Math.max(
                0,
                Math.round((latestProg?.readingSeconds || 0) - sessionStartSecondsRef.current)
              ),
              pagesTurned: Math.max(
                0,
                (latestProg?.pagesTurned || 0) - sessionStartPagesRef.current
              ),
              endChapter: latestProg?.chapterIndex ?? activeChapterIndex,
              endPage: latestProg?.pageIndex ?? initialPage,
              progressPercent: latestProg?.percent ?? 0,
            });
          }
        });
      }

      setReadyBookId(activeBookId);
    }
  }, [
    activeBookId,
    isBookReady,
    totalPages,
    readyBookId,
    activeChapterIndex,
    mainContentStartIndex,
    dismissLiveWarning,
    markReadingOpened,
  ]);

  useEffect(() => {
    sessionLatestChapterRef.current = activeChapterIndex;
    sessionLatestPageRef.current = currentPage;
  }, [activeChapterIndex, currentPage]);

  useEffect(() => {
    if (textScrollRef.current) {
      textScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [currentPage, activeChapterIndex]);

  useEffect(() => {
    if (activeBookId && readyBookId === activeBookId && book && totalChapters > 0) {
      saveProgress(
        activeBookId,
        activeChapterIndex,
        currentPage,
        totalChapters,
        totalPages,
        mainContentStartIndex,
        bookVolumeStats.mainContentPages
      );
    }
  }, [
    activeBookId,
    readyBookId,
    book,
    activeChapterIndex,
    currentPage,
    totalChapters,
    totalPages,
    mainContentStartIndex,
    bookVolumeStats.mainContentPages,
  ]);

  // Активный таймер чтения: пауза при скрытии вкладки, AFK-пауза (2 мин) и лимит 3 мин/страница
  useEffect(() => {
    if (!activeBookId || readyBookId !== activeBookId) return;

    const startNow = performance.now();
    unsavedReadingMsRef.current = 0;
    pageActiveMsRef.current = 0;
    chapterActiveMsRef.current = 0;
    lastActivityAtRef.current = startNow;
    pageLimitReachedRef.current = false;
    setLiveExtraSec(0);

    const isWindowActive = () =>
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      (typeof document.hasFocus !== 'function' || document.hasFocus());

    const initiallyActive = isWindowActive();
    activeSinceRef.current = initiallyActive ? startNow : null;
    setTimerPauseReason(initiallyActive ? 'none' : 'blur');

    const pauseTimer = (reason: TimerPauseReason) => {
      captureActiveSlice(false);
      if (activeCheckRef.current) {
        setTimerPauseReason('check');
      } else {
        setTimerPauseReason(pageLimitReachedRef.current ? 'page_limit' : reason);
      }
    };

    const resumeTimer = () => {
      const now = performance.now();
      lastActivityAtRef.current = now;
      if (activeCheckRef.current) {
        setTimerPauseReason('check');
        return;
      }
      if (!isWindowActive()) {
        setTimerPauseReason('blur');
        return;
      }
      if (pageLimitReachedRef.current) {
        setTimerPauseReason('page_limit');
        return;
      }
      if (activeSinceRef.current === null) {
        activeSinceRef.current = now;
      }
      setTimerPauseReason('none');
    };

    const handleUserActivity = (event: Event) => {
      const now = performance.now();

      if (event.type === 'mousemove') {
        const me = event as MouseEvent;
        if (lastPointerPosRef.current) {
          const dx = me.clientX - lastPointerPosRef.current.x;
          const dy = me.clientY - lastPointerPosRef.current.y;
          if (Math.hypot(dx, dy) > 20) {
            hadHumanMoveSinceLastTurnRef.current = true;
            lastPointerPosRef.current = { x: me.clientX, y: me.clientY };
          }
        } else {
          lastPointerPosRef.current = { x: me.clientX, y: me.clientY };
        }
        if (activeSinceRef.current !== null && now - lastActivityAtRef.current < 1000) {
          return;
        }
      } else if (
        event.type === 'wheel' ||
        event.type === 'scroll' ||
        event.type === 'touchstart' ||
        event.type === 'keydown'
      ) {
        hadHumanMoveSinceLastTurnRef.current = true;
      }

      // Если открыта проверка чтения — не возобновляем таймер до ответа
      if (activeCheckRef.current) {
        return;
      }

      // Если между действиями был длительный простой (например, сон ноутбука), не засчитываем его
      if (activeSinceRef.current !== null && now - lastActivityAtRef.current >= AFK_PAUSE_TIMEOUT_MS) {
        captureActiveSlice(false);
      }

      lastActivityAtRef.current = now;

      if (activeSinceRef.current === null && isWindowActive() && !pageLimitReachedRef.current) {
        activeSinceRef.current = now;
        setTimerPauseReason('none');
      }
    };

    const handleBlur = () => pauseTimer('blur');

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        resumeTimer();
      } else {
        pauseTimer('blur');
        const closedAt = new Date().toISOString();
        flushReadingMetrics(activeBookId);
        markReadingClosed(activeBookId, closedAt);
        syncSessionProgress(activeBookId, { closedAt });
      }
    };

    const handlePageHide = () => {
      pauseTimer('blur');
      const closedAt = new Date().toISOString();
      flushReadingMetrics(activeBookId);
      markReadingClosed(activeBookId, closedAt);
      syncSessionProgress(activeBookId, { useBeacon: true, closedAt });
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'pointerdown',
      'mousemove',
      'keydown',
      'wheel',
      'touchstart',
      'scroll',
    ];
    activityEvents.forEach((evt) =>
      window.addEventListener(evt, handleUserActivity, { capture: true, passive: true })
    );

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', resumeTimer);
    window.addEventListener('pagehide', handlePageHide);

    const intervalId = window.setInterval(() => {
      const now = performance.now();
      if (activeSinceRef.current === null) {
        setPageActiveSec(pageActiveMsRef.current / 1000);
        return;
      }

      const afkCapEnd = Math.min(now, lastActivityAtRef.current + AFK_PAUSE_TIMEOUT_MS);
      const rawLiveMs = Math.max(0, afkCapEnd - activeSinceRef.current);
      const remainingPageAllowance = Math.max(0, MAX_ACTIVE_MS_PER_PAGE - pageActiveMsRef.current);
      const liveMs = Math.min(rawLiveMs, remainingPageAllowance);

      setPageActiveSec((pageActiveMsRef.current + liveMs) / 1000);

      if (pageActiveMsRef.current + liveMs >= MAX_ACTIVE_MS_PER_PAGE) {
        captureActiveSlice(false);
        pageLimitReachedRef.current = true;
        setTimerPauseReason('page_limit');
        flushReadingMetrics(activeBookId);
        return;
      }

      if (now - lastActivityAtRef.current >= AFK_PAUSE_TIMEOUT_MS) {
        captureActiveSlice(false);
        setTimerPauseReason('afk');
        flushReadingMetrics(activeBookId);
        return;
      }

      const totalUnsavedMs = unsavedReadingMsRef.current + liveMs;
      if (totalUnsavedMs >= AUTO_FLUSH_MS) {
        flushReadingMetrics(activeBookId);
      } else {
        setLiveExtraSec(Math.floor(totalUnsavedMs / 1000));
      }
    }, 250);

    return () => {
      window.clearInterval(intervalId);
      activityEvents.forEach((evt) =>
        window.removeEventListener(evt, handleUserActivity, { capture: true })
      );
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', resumeTimer);
      window.removeEventListener('pagehide', handlePageHide);
      const closedAt = new Date().toISOString();
      flushReadingMetrics(activeBookId);
      markReadingClosed(activeBookId, closedAt);
      syncSessionProgress(activeBookId, { closedAt });
      if (sessionBookIdRef.current === activeBookId) {
        sessionBookIdRef.current = null;
        sessionIdRef.current = null;
      }
      activeSinceRef.current = null;
      dismissLiveWarning();
    };
  }, [
    activeBookId,
    readyBookId,
    captureActiveSlice,
    flushReadingMetrics,
    dismissLiveWarning,
    markReadingClosed,
    syncSessionProgress,
  ]);

  // Авто-предупреждение в профиль, если ученик дошёл до конца книги, но она не засчитана из-за темпа/перескока
  useEffect(() => {
    if (!student?.id || !book || !isBookReady || readyBookId !== book.id) return;
    const isLastPage = currentPage === totalPages - 1;
    const hasNextCh = activeChapterIndex < totalChapters - 1;
    if (!isLastPage || hasNextCh) return;

    const prog = readingProgress[book.id];
    if (!prog) return;

    const check = evaluateBookCompletion({
      progressPercent: 100,
      readingSeconds: prog.readingSeconds || 0,
      pagesTurned: prog.pagesTurned || 0,
      fastTurnsCount: prog.fastTurnsCount || 0,
      avgSecondsPerPage: prog.avgSecondsPerPage || 0,
      minSecondsPerPage: prog.minSecondsPerPage ?? null,
      currentChapter: activeChapterIndex,
      currentPage,
      totalBookPages: bookVolumeStats.mainContentPages,
      totalBookChapters: totalChapters,
    });

    if (!check.counted) {
      void sendAutoReadingWarning({
        studentId: student.id,
        bookId: book.id,
        bookTitle: book.title,
        reason: 'unverified_completion',
        readingSeconds: prog.readingSeconds || 0,
        pagesTurned: prog.pagesTurned || 0,
        fastTurnsCount: prog.fastTurnsCount || 0,
        avgSecondsPerPage: prog.avgSecondsPerPage || 0,
        completionReason: check.reason,
      }).then((sent) => {
        if (sent) {
          void fetchUnreadMessagesCount();
        }
      });
    }
  }, [
    student?.id,
    book,
    isBookReady,
    readyBookId,
    currentPage,
    totalPages,
    activeChapterIndex,
    totalChapters,
    readingProgress,
    fetchUnreadMessagesCount,
  ]);

  if (!activeBookId) return null;

  if (isLoadingBook || !isBookReady || !book) {
    return (
      <div className={`fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#16171D] select-none transition-colors reader-theme-${readerTheme}`}>
        <header className="h-14 px-3 sm:px-6 flex items-center justify-between border-b border-current/10 shrink-0 bg-white/80 dark:bg-black/30 backdrop-blur-md z-30 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={closeReader}
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
              title="Закрыть книгу"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="text-xs font-bold truncate">
              {book ? (
                <>
                  {book.title}{' '}
                  <span className="hidden sm:inline opacity-70 font-normal">• {book.author}</span>
                </>
              ) : (
                'Открываем книгу…'
              )}
            </div>
          </div>
        </header>

        <div className="flex-1 flex items-center justify-center p-6">
          {bookLoadError ? (
            <div className="max-w-sm w-full rounded-[28px] border border-current/15 bg-black/[0.02] dark:bg-white/[0.04] p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-extrabold">Не удалось загрузить текст книги</h3>
                <p className="text-xs opacity-75">
                  Проверьте подключение к интернету и попробуйте открыть книгу ещё раз.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Попробовать снова</span>
                </button>
                <button
                  type="button"
                  onClick={closeReader}
                  className="px-4 py-2.5 rounded-xl border border-current/20 text-xs font-bold hover:bg-black/5 dark:hover:bg-white/10"
                >
                  В каталог
                </button>
              </div>
            </div>
          ) : (
            <div className="max-w-sm w-full rounded-[28px] border border-current/15 bg-black/[0.02] dark:bg-white/[0.04] p-7 text-center space-y-3.5">
              <div className="w-14 h-14 rounded-2xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                <BookOpen className="w-7 h-7" />
              </div>
              <div className="flex items-center justify-center gap-2 text-sm font-extrabold">
                <Loader2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
                <span>Открываем книгу, пожалуйста, подождите…</span>
              </div>
              <p className="text-xs opacity-75 leading-relaxed">
                {isSlowBookLoad
                  ? 'Книга объёмная или интернет немного медленный — ещё пару секунд, текст уже загружается…'
                  : 'Загружаем главы и подготавливаем страницы для удобного чтения.'}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  const currentParagraphs = pages[currentPage] || [];
  const isLastPageOfChapter = currentPage === totalPages - 1;
  const hasNextChapter = activeChapterIndex < totalChapters - 1;
  const isEndOfBook = isLastPageOfChapter && !hasNextChapter;
  const isBookmarked = myShelfIds.includes(book.id);
  const currentBookProgress = readingProgress[book.id];
  const totalDisplaySeconds = (currentBookProgress?.readingSeconds || 0) + liveExtraSec;
  const maxSelectableChapter = Math.max(maxUnlockedChapter, mainContentStartIndex);
  const isFrontMatterChapter = activeChapterIndex < mainContentStartIndex;
  const isBeforeUnlockedFrontier =
    activeChapterIndex < maxUnlockedChapter ||
    (activeChapterIndex === maxUnlockedChapter && currentPage < maxUnlockedPage);
  const currentPageKey = `${activeChapterIndex}:${currentPage}`;
  const isCurrentPageCredited = Boolean(
    currentBookProgress?.creditedPages?.includes(currentPageKey)
  );
  const requiresReadTimer =
    !isFrontMatterChapter && !isBeforeUnlockedFrontier && !isCurrentPageCredited;
  const currentPageChars = currentParagraphs.join(' ').length;
  const requiredPageSeconds = requiresReadTimer ? getMinPageReadSeconds(currentPageChars) : 0;
  const remainingReadSec = Math.max(0, Math.ceil(requiredPageSeconds - pageActiveSec));
  const isAdvanceLocked = requiresReadTimer && remainingReadSec > 0;
  const pageUnlockProgressPct =
    requiredPageSeconds > 0
      ? Math.min(100, Math.round((pageActiveSec / requiredPageSeconds) * 100))
      : 100;

  const completionCheck = isEndOfBook
    ? evaluateBookCompletion({
        progressPercent: 100,
        readingSeconds: totalDisplaySeconds,
        pagesTurned: currentBookProgress?.pagesTurned || 0,
        fastTurnsCount: currentBookProgress?.fastTurnsCount || 0,
        avgSecondsPerPage: currentBookProgress?.avgSecondsPerPage || 0,
        minSecondsPerPage: currentBookProgress?.minSecondsPerPage ?? null,
        currentChapter: activeChapterIndex,
        currentPage,
        totalBookPages: bookVolumeStats.mainContentPages,
        totalBookChapters: totalChapters,
      })
    : null;
  const studentAgeGroup = getAgeGroup(student?.gradeClass);
  const studentPoints = calculateStudentPoints(
    Object.entries(readingProgress).map(([bId, p]) => {
      const bMeta = bId === book.id ? book : getCachedBookById(bId);
      return {
        progressPercent: p.percent || 0,
        readingSeconds: p.readingSeconds || 0,
        pagesTurned: p.pagesTurned || 0,
        fastTurnsCount: p.fastTurnsCount || 0,
        avgSecondsPerPage: p.avgSecondsPerPage || 0,
        minSecondsPerPage: p.minSecondsPerPage ?? null,
        currentChapter: p.chapterIndex ?? null,
        currentPage: p.pageIndex ?? null,
        totalBookPages:
          bId === book.id ? bookVolumeStats.mainContentPages : bMeta?.totalPages ?? null,
        totalBookChapters: bId === book.id ? totalChapters : bMeta?.totalChapters ?? null,
      };
    }),
    student?.gradeClass,
    bonusPoints
  ).totalPoints;
  const unlockableThemes = getUnlockableThemesForAgeGroup(studentAgeGroup);

  const filteredChapters = (book.chapters || [])
    .map((ch, idx) => ({ ...ch, index: idx }))
    .filter(
      (ch) =>
        ch.title.toLowerCase().includes(chapterSearch.toLowerCase()) ||
        String(ch.index + 1).includes(chapterSearch)
    );

  const isPageAlreadyCredited = (bookId: string, chapterIdx: number, pageIdx: number): boolean => {
    const progress = useReadingStore.getState().readingProgress[bookId];
    const pageKey = `${chapterIdx}:${pageIdx}`;
    if (progress?.creditedPages?.includes(pageKey)) {
      return true;
    }
    const baseline = progress?.syncedBaseline;
    if (
      baseline &&
      (chapterIdx < baseline.chapterIndex ||
        (chapterIdx === baseline.chapterIndex && pageIdx < baseline.pageIndex))
    ) {
      return true;
    }
    return false;
  };

  const resetPageTimerForNavigation = () => {
    const now = performance.now();
    pageActiveMsRef.current = 0;
    pageLimitReachedRef.current = false;
    lastActivityAtRef.current = now;
    setPageActiveSec(0);

    const windowActive =
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      (typeof document.hasFocus !== 'function' || document.hasFocus());

    if (windowActive) {
      activeSinceRef.current = now;
      setTimerPauseReason('none');
    } else {
      activeSinceRef.current = null;
      setTimerPauseReason('blur');
    }
  };

  const measureCurrentPageTurn = () => {
    const isRunning = activeSinceRef.current !== null;
    captureActiveSlice(isRunning);
    const elapsedSec = Math.max(0.1, Math.round((pageActiveMsRef.current / 1000) * 10) / 10);
    const pageChars = currentParagraphs.join(' ').length;
    const fastThresholdSec = getFastTurnThresholdSeconds(pageChars);
    pageActiveMsRef.current = 0;
    pageLimitReachedRef.current = false;
    return { elapsedSec, isFastTurn: elapsedSec < fastThresholdSec };
  };

  const dispatchProfileAutoWarning = (
    params: Omit<AutoWarningParams, 'studentId' | 'bookId' | 'bookTitle'>
  ) => {
    if (!student?.id) return;
    void sendAutoReadingWarning({
      ...params,
      studentId: student.id,
      bookId: book.id,
      bookTitle: book.title,
    }).then((sent) => {
      if (sent) {
        void fetchUnreadMessagesCount();
        setLiveWarning((prev) => (prev ? { ...prev, sentToProfile: true } : prev));
      }
    });
  };

  const evaluateFastPageWarning = (isFastTurn: boolean) => {
    const latest = useReadingStore.getState().readingProgress[book.id];
    const turns = latest?.pagesTurned || 0;
    const fastTurns = latest?.fastTurnsCount || 0;
    const avgSec = latest?.avgSecondsPerPage || 0;
    const readingSec = latest?.readingSeconds || 0;

    if (!isFastTurn) {
      fastPageStreakRef.current = 0;
      if (liveWarning?.severity === 'warning') {
        dismissLiveWarning();
      }
      return;
    }

    fastPageStreakRef.current += 1;
    const pace = evaluateReadingPace({
      progressPercent: latest?.percent || 0,
      readingSeconds: readingSec,
      pagesTurned: turns,
      fastTurnsCount: fastTurns,
      avgSecondsPerPage: avgSec,
      minSecondsPerPage: latest?.minSecondsPerPage ?? null,
      currentChapter: activeChapterIndex,
      currentPage,
      totalBookPages: bookVolumeStats.mainContentPages,
      totalBookChapters: totalChapters,
    });

    if (fastPageStreakRef.current >= 3 || pace.status === 'suspicious') {
      const detail =
        fastPageStreakRef.current >= 3
          ? `Ты пролистал(а) ${fastPageStreakRef.current} стр. подряд быстрее нормы.`
          : `Зафиксирована слишком высокая скорость перелистывания (${pace.reason}).`;

      showLiveWarning(
        {
          severity: 'danger',
          title: 'Слишком быстрое перелистывание страниц',
          message: `${detail} Читай внимательнее — такие страницы не приносят баллы, и книга может не засчитаться.`,
        },
        12000
      );

      dispatchProfileAutoWarning({
        reason: 'fast_pages',
        fastStreak: fastPageStreakRef.current,
        pagesTurned: turns,
        fastTurnsCount: fastTurns,
        avgSecondsPerPage: avgSec,
        readingSeconds: readingSec,
      });
    } else if (fastPageStreakRef.current === 2) {
      showLiveWarning(
        {
          severity: 'warning',
          title: 'Сбавь темп чтения',
          message:
            'Ты перелистываешь страницы быстрее нормы. Пожалуйста, читай внимательно — быстрые клики не засчитываются в баллы.',
        },
        8000
      );
    }
  };

  const handleCloseReader = () => {
    dismissLiveWarning();
    const closedAt = new Date().toISOString();
    flushReadingMetrics(book.id);
    markReadingClosed(book.id, closedAt);
    syncSessionProgress(book.id, { closedAt });
    closeReader();
  };

  const handleSelectChapter = (idx: number) => {
    if (activeCheckRef.current) return;
    if (idx === activeChapterIndex) {
      setShowMobileToc(false);
      return;
    }

    // Вариант А: строгая последовательность глав.
    // Вперёд можно переходить только в пределах уже открытых глав (и пропускать предисловия).
    if (idx > maxSelectableChapter) {
      chapterSkipCountRef.current += 1;
      showLiveWarning(
        {
          severity: 'warning',
          title: `Глава #${idx + 1} пока закрыта`,
          message: `Главы открываются последовательно по мере чтения. Дочитайте главу #${maxSelectableChapter + 1} до конца, чтобы перейти дальше.`,
        },
        7000
      );
      return;
    }

    flushReadingMetrics(book.id, { skipSync: true });
    chapterActiveMsRef.current = 0;
    fastChapterStreakRef.current = 0;
    resetPageTimerForNavigation();

    setChapterIndex(idx);
    setCurrentPage(0);
    setShowMobileToc(false);
  };

  const openReadingCheck = (
    reason: 'periodic' | 'autoclicker',
    pending: PendingCheckAdvance | null,
    excludeWord?: string
  ) => {
    const recentParas: string[] = [];
    for (let p = Math.max(0, currentPage - 2); p <= currentPage; p++) {
      if (pages[p]) {
        recentParas.push(...pages[p]);
      }
    }
    if (recentParas.length < 3 && activeChapterIndex > 0) {
      const prevCh = book.chapters[activeChapterIndex - 1];
      if (prevCh?.paragraphs?.length) {
        recentParas.push(...prevCh.paragraphs.slice(-4));
      }
    }

    const poolParas: string[] = [...(currentChapter.paragraphs || [])];
    if (poolParas.length < 15 && book.chapters.length > 1) {
      if (activeChapterIndex > 0) {
        poolParas.push(...(book.chapters[activeChapterIndex - 1]?.paragraphs || []));
      }
      if (activeChapterIndex + 1 < book.chapters.length) {
        poolParas.push(...(book.chapters[activeChapterIndex + 1]?.paragraphs || []));
      }
    }

    const question = generateReadingCheckQuestion({
      recentParagraphs: recentParas,
      poolParagraphs: poolParas,
      reason,
      excludeWord,
    });

    captureActiveSlice(false);
    setTimerPauseReason('check');
    pendingCheckAdvanceRef.current = pending;
    activeCheckRef.current = question;
    setActiveCheck(question);
    setCheckWrongIndices([]);
    setCheckWrongCount(0);
  };

  const inspectClickForAutoclicker = (
    e: React.MouseEvent<HTMLButtonElement>,
    elapsedSec: number,
    isFastTurn: boolean
  ): { blockedScript: boolean; suspiciousDetail: string | null } => {
    if (!e.isTrusted) {
      showLiveWarning(
        {
          severity: 'danger',
          title: 'Автоматический клик заблокирован',
          message:
            'Перелистывание программным скриптом не допускается. Используйте кнопки чтения вручную.',
        },
        12000
      );
      dispatchProfileAutoWarning({
        reason: 'autoclicker',
        autoclickerDetail: 'программный клик скриптом',
        readingSeconds: useReadingStore.getState().readingProgress[book.id]?.readingSeconds || 0,
      });
      return { blockedScript: true, suspiciousDetail: null };
    }

    if (e.clientX > 0 || e.clientY > 0) {
      const prev = lastNextClickPosRef.current;
      if (
        prev &&
        Math.abs(e.clientX - prev.x) <= 2 &&
        Math.abs(e.clientY - prev.y) <= 2 &&
        !hadHumanMoveSinceLastTurnRef.current
      ) {
        samePixelClickStreakRef.current += 1;
      } else {
        samePixelClickStreakRef.current = 1;
      }
      lastNextClickPosRef.current = { x: e.clientX, y: e.clientY };
      hadHumanMoveSinceLastTurnRef.current = false;
    }

    if (!isFastTurn && elapsedSec >= 10) {
      const nextIntervals = [...recentTurnIntervalsRef.current, elapsedSec].slice(-ROBOTIC_INTERVAL_COUNT);
      recentTurnIntervalsRef.current = nextIntervals;
    }

    if (samePixelClickStreakRef.current >= SAME_PIXEL_STREAK_TRIGGER) {
      return {
        blockedScript: false,
        suspiciousDetail: `${samePixelClickStreakRef.current} кликов подряд в одну точку без движения мыши и прокрутки`,
      };
    }

    if (recentTurnIntervalsRef.current.length >= ROBOTIC_INTERVAL_COUNT) {
      const min = Math.min(...recentTurnIntervalsRef.current);
      const max = Math.max(...recentTurnIntervalsRef.current);
      if (max - min <= ROBOTIC_INTERVAL_MAX_SPREAD_SEC) {
        return {
          blockedScript: false,
          suspiciousDetail: `${ROBOTIC_INTERVAL_COUNT} перелистываний подряд с одинаковым интервалом ~${Math.round(
            (min + max) / 2
          )} сек`,
        };
      }
    }

    return { blockedScript: false, suspiciousDetail: null };
  };

  const commitPageAdvance = (pending: PendingCheckAdvance) => {
    const { kind, pageKey, alreadyCredited, elapsedSec, isFastTurn, isFastChapter } = pending;

    if (alreadyCredited) {
      flushReadingMetrics(book.id, { skipSync: true });
      repeatTurnStreakRef.current += 1;
      if (repeatTurnStreakRef.current >= 2) {
        showLiveWarning(
          {
            severity: 'warning',
            title: 'Страница уже засчитана',
            message:
              kind === 'next_chapter'
                ? 'Повторное перелистывание уже прочитанных страниц не приносит дополнительных баллов. Продолжайте читать новые главы.'
                : 'Повторное перелистывание страниц туда-сюда не приносит дополнительных баллов. Переходите к новым страницам книги.',
          },
          7000
        );
      }
    } else {
      repeatTurnStreakRef.current = 0;
      if (!isFastTurn) {
        pagesSinceLastCheckRef.current += 1;
      }
      flushReadingMetrics(book.id, {
        pageTurnElapsedSec: elapsedSec,
        isFastTurn,
        creditedPageKey: pageKey,
        skipSync: true,
      });

      if (kind === 'next_chapter') {
        maxVisitedChapterRef.current = Math.max(maxVisitedChapterRef.current, activeChapterIndex + 1);

        if (isFastChapter) {
          fastChapterStreakRef.current += 1;
        } else {
          fastChapterStreakRef.current = 0;
        }

        if (fastChapterStreakRef.current >= 3) {
          if (isFastTurn) {
            fastPageStreakRef.current += 1;
          } else {
            fastPageStreakRef.current = 0;
          }
          showLiveWarning(
            {
              severity: 'danger',
              title: 'Слишком быстрое перелистывание глав',
              message: `Ты пролистал(а) ${fastChapterStreakRef.current} главы подряд слишком быстро. Пожалуйста, читай главы целиком и в спокойном темпе.`,
            },
            12000
          );
          dispatchProfileAutoWarning({
            reason: 'fast_chapters',
            fastStreak: fastChapterStreakRef.current,
            readingSeconds: useReadingStore.getState().readingProgress[book.id]?.readingSeconds || 0,
          });
        } else if (fastChapterStreakRef.current === 2) {
          if (isFastTurn) {
            fastPageStreakRef.current += 1;
          } else {
            fastPageStreakRef.current = 0;
          }
          showLiveWarning(
            {
              severity: 'warning',
              title: 'Слишком быстрый переход между главами',
              message:
                'Ты переходишь к следующим главам слишком быстро. Постарайся внимательно дочитывать каждую главу.',
            },
            8000
          );
        } else {
          evaluateFastPageWarning(isFastTurn);
        }
      } else {
        evaluateFastPageWarning(isFastTurn);
      }
    }

    resetPageTimerForNavigation();
    if (kind === 'next_chapter') {
      const nextCh = Math.min(totalChapters - 1, activeChapterIndex + 1);
      chapterActiveMsRef.current = 0;
      if (nextCh > maxUnlockedChapter) {
        setMaxUnlockedChapter(nextCh);
        setMaxUnlockedPage(0);
      }
      setChapterIndex(nextCh);
      setCurrentPage(0);
      setShowMobileToc(false);
    } else {
      const nextPg = Math.min(totalPages - 1, currentPage + 1);
      if (
        activeChapterIndex > maxUnlockedChapter ||
        (activeChapterIndex === maxUnlockedChapter && nextPg > maxUnlockedPage)
      ) {
        setMaxUnlockedChapter(activeChapterIndex);
        setMaxUnlockedPage(nextPg);
      }
      setCurrentPage(nextPg);
    }
  };

  const handleAnswerCheckOption = (
    optionIndex: number,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    if (!e.isTrusted || !activeCheck) return;

    if (optionIndex === activeCheck.correctIndex) {
      activeCheckRef.current = null;
      setActiveCheck(null);
      setCheckWrongIndices([]);
      setCheckWrongCount(0);
      pagesSinceLastCheckRef.current = 0;
      readingMsSinceLastCheckRef.current = 0;
      nextCheckAfterPagesRef.current = pickNextCheckPageThreshold();
      samePixelClickStreakRef.current = 0;
      recentTurnIntervalsRef.current = [];
      hadHumanMoveSinceLastTurnRef.current = true;

      const pending = pendingCheckAdvanceRef.current;
      pendingCheckAdvanceRef.current = null;
      if (pending) {
        commitPageAdvance(pending);
      } else {
        resetPageTimerForNavigation();
      }
      return;
    }

    setCheckWrongIndices((prev) => (prev.includes(optionIndex) ? prev : [...prev, optionIndex]));
    setCheckWrongCount((c) => c + 1);
  };

  const handleRefreshCheckQuestion = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!e.isTrusted || !activeCheck) return;
    const prevCorrect = activeCheck.options[activeCheck.correctIndex];
    openReadingCheck(activeCheck.reason, pendingCheckAdvanceRef.current, prevCorrect);
  };

  const handlePrevPage = () => {
    if (activeCheckRef.current) return;
    flushReadingMetrics(book.id, { skipSync: true });
    resetPageTimerForNavigation();
    setCurrentPage((prev) => Math.max(0, prev - 1));
  };

  const getCurrentPageLiveSeconds = () => {
    const now = performance.now();
    let liveSlice = 0;
    if (activeSinceRef.current !== null && !activeCheckRef.current && !pageLimitReachedRef.current) {
      const afkCapEnd =
        lastActivityAtRef.current > 0
          ? Math.min(now, lastActivityAtRef.current + AFK_PAUSE_TIMEOUT_MS)
          : now;
      liveSlice = Math.max(0, afkCapEnd - activeSinceRef.current);
    }
    return (pageActiveMsRef.current + liveSlice) / 1000;
  };

  const handleNextPage = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (activeCheckRef.current) return;

    if (requiresReadTimer) {
      const liveSec = getCurrentPageLiveSeconds();
      if (liveSec < requiredPageSeconds - 0.15) {
        const left = Math.max(1, Math.ceil(requiredPageSeconds - liveSec));
        showLiveWarning(
          {
            severity: 'warning',
            title: 'Сначала дочитай страницу',
            message: `Переход на следующую страницу откроется через ${left} сек. Читай текст внимательно.`,
          },
          4000
        );
        return;
      }
    }

    const pageKey = `${activeChapterIndex}:${currentPage}`;
    const alreadyCredited = isPageAlreadyCredited(book.id, activeChapterIndex, currentPage);
    const { elapsedSec, isFastTurn } = measureCurrentPageTurn();

    const inspection = inspectClickForAutoclicker(e, elapsedSec, isFastTurn);
    if (inspection.blockedScript) {
      return;
    }

    const pending: PendingCheckAdvance = {
      kind: 'next_page',
      pageKey,
      alreadyCredited,
      elapsedSec,
      isFastTurn,
    };

    if (inspection.suspiciousDetail) {
      dispatchProfileAutoWarning({
        reason: 'autoclicker',
        autoclickerDetail: inspection.suspiciousDetail,
        readingSeconds: useReadingStore.getState().readingProgress[book.id]?.readingSeconds || 0,
      });
      openReadingCheck('autoclicker', pending);
      return;
    }

    const needsPeriodicCheck =
      !alreadyCredited &&
      !isFastTurn &&
      (pagesSinceLastCheckRef.current + 1 >= nextCheckAfterPagesRef.current ||
        (pagesSinceLastCheckRef.current >= 3 &&
          readingMsSinceLastCheckRef.current >= CHECK_MAX_INTERVAL_MS));

    if (needsPeriodicCheck) {
      openReadingCheck('periodic', pending);
      return;
    }

    commitPageAdvance(pending);
  };

  const handleNextChapter = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (activeCheckRef.current) return;

    if (requiresReadTimer) {
      const liveSec = getCurrentPageLiveSeconds();
      if (liveSec < requiredPageSeconds - 0.15) {
        const left = Math.max(1, Math.ceil(requiredPageSeconds - liveSec));
        showLiveWarning(
          {
            severity: 'warning',
            title: 'Сначала дочитай страницу',
            message: `Переход к следующей главе откроется через ${left} сек. Читай текст внимательно.`,
          },
          4000
        );
        return;
      }
    }

    const pageKey = `${activeChapterIndex}:${currentPage}`;
    const alreadyCredited = isPageAlreadyCredited(book.id, activeChapterIndex, currentPage);
    const { elapsedSec, isFastTurn } = measureCurrentPageTurn();
    const chapterElapsedSec = Math.max(0.1, Math.round((chapterActiveMsRef.current / 1000) * 10) / 10);
    const chapterChars = (currentChapter.paragraphs || []).join(' ').length;
    const fastChapterThreshold = getFastChapterThresholdSeconds(chapterChars);
    const isFastChapter =
      activeChapterIndex < mainContentStartIndex
        ? false
        : chapterElapsedSec < fastChapterThreshold;

    const inspection = inspectClickForAutoclicker(e, elapsedSec, isFastTurn);
    if (inspection.blockedScript) {
      return;
    }

    const pending: PendingCheckAdvance = {
      kind: 'next_chapter',
      pageKey,
      alreadyCredited,
      elapsedSec,
      isFastTurn,
      chapterElapsedSec,
      isFastChapter,
    };

    if (inspection.suspiciousDetail) {
      dispatchProfileAutoWarning({
        reason: 'autoclicker',
        autoclickerDetail: inspection.suspiciousDetail,
        readingSeconds: useReadingStore.getState().readingProgress[book.id]?.readingSeconds || 0,
      });
      openReadingCheck('autoclicker', pending);
      return;
    }

    const needsPeriodicCheck =
      !alreadyCredited &&
      !isFastTurn &&
      (pagesSinceLastCheckRef.current + 1 >= nextCheckAfterPagesRef.current ||
        (pagesSinceLastCheckRef.current >= 3 &&
          readingMsSinceLastCheckRef.current >= CHECK_MAX_INTERVAL_MS));

    if (needsPeriodicCheck) {
      openReadingCheck('periodic', pending);
      return;
    }

    commitPageAdvance(pending);
  };

  return (
    <div className={`fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#16171D] select-none transition-colors reader-theme-${readerTheme}`}>
      
      {/* Верхний тулбар */}
      <header className="h-14 px-3 sm:px-6 flex items-center justify-between border-b border-current/10 shrink-0 bg-white/80 dark:bg-black/30 backdrop-blur-md z-30 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button 
            onClick={handleCloseReader}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
            title="Закрыть книгу"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {/* Кнопка вызова оглавления на мобильном */}
          <button
            onClick={() => setShowMobileToc(true)}
            className="md:hidden px-2.5 py-1.5 rounded-xl bg-black/5 dark:bg-white/10 text-xs font-bold flex items-center gap-1 shrink-0"
          >
            <ListFilter className="w-4 h-4" />
            <span>Главы</span>
          </button>
          
          <div className="text-xs font-bold truncate">
            {book.title} <span className="hidden sm:inline opacity-70 font-normal">• {book.author}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div
            className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-bold flex items-center gap-1.5 transition-colors ${
              timerPauseReason === 'afk' ||
              timerPauseReason === 'page_limit' ||
              timerPauseReason === 'check'
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
            }`}
            title={
              timerPauseReason === 'check'
                ? 'Таймер на паузе до прохождения короткой проверки чтения'
                : timerPauseReason === 'afk'
                ? 'Таймер на паузе из-за бездействия (2 мин). Прокрутите текст или перелистните страницу.'
                : timerPauseReason === 'page_limit'
                ? `Достигнут лимит ${Math.round(MAX_ACTIVE_SECONDS_PER_PAGE / 60)} мин на одну страницу. Перейдите на следующую страницу, чтобы таймер продолжился.`
                : 'Активное время чтения (пауза при бездействии 2 мин и лимит 3 мин/стр)'
            }
          >
            {timerPauseReason === 'afk' ||
            timerPauseReason === 'page_limit' ||
            timerPauseReason === 'check' ? (
              <Pause className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Clock className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{formatReadingTimer(totalDisplaySeconds)}</span>
            {timerPauseReason === 'check' && (
              <span className="hidden sm:inline font-sans text-[10px] font-extrabold">· Проверка</span>
            )}
            {timerPauseReason === 'afk' && (
              <span className="hidden sm:inline font-sans text-[10px] font-extrabold">· Пауза</span>
            )}
            {timerPauseReason === 'page_limit' && (
              <span className="hidden sm:inline font-sans text-[10px] font-extrabold">· Лимит 3м/стр</span>
            )}
          </div>

          <button 
            onClick={() => setShowSettings(!showSettings)}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            title="Шрифт и темы"
          >
            <Sliders className="w-4 h-4" />
          </button>

          <button 
            onClick={() => toggleShelf(book.id)}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            title={isBookmarked ? 'Удалить из закладок' : 'Добавить в закладки'}
          >
            <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-indigo-600 text-indigo-600' : ''}`} />
          </button>
        </div>
      </header>

      {/* Сайдбар + Страница */}
      <div className="flex-1 flex overflow-hidden relative">
        
        {/* Затемнение под шторкой на мобильном */}
        {showMobileToc && (
          <div 
            onClick={() => setShowMobileToc(false)}
            className="fixed inset-0 bg-black/50 z-30 md:hidden"
          />
        )}

        {/* Сайдбар со списком глав (шторка на телефоне, колонка на ПК) */}
        <aside className={`
          fixed md:static inset-y-0 left-0 z-40 w-72 md:w-72 lg:w-80 
          border-r border-current/10 bg-white dark:bg-[#1A1C23] md:bg-black/[0.02] md:dark:bg-white/[0.02] 
          flex flex-col shrink-0 transition-transform duration-200
          ${showMobileToc ? 'translate-x-0 shadow-2xl' : '-translate-x-full md:translate-x-0'}
        `}>
          <div className="p-3 border-b border-current/10 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold px-1">
              <span className="opacity-75">Содержание ({totalChapters})</span>
              <button 
                onClick={() => setShowMobileToc(false)} 
                className="md:hidden p-1 rounded-lg hover:bg-black/5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 opacity-40" />
              <input
                type="text"
                placeholder="Найти главу..."
                value={chapterSearch}
                onChange={(e) => setChapterSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-current/15 bg-transparent text-xs outline-none focus:border-indigo-600"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredChapters.map((ch) => {
              const isSelected = ch.index === activeChapterIndex;
              const isFrontMatter = frontMatterInfo.frontMatterIndices.has(ch.index);
              const isLockedChapter = ch.index > maxSelectableChapter;
              return (
                <button
                  key={ch.index}
                  type="button"
                  onClick={() => handleSelectChapter(ch.index)}
                  title={
                    isLockedChapter
                      ? `Закрыто: сначала дочитайте главу #${maxSelectableChapter + 1}`
                      : ch.title
                  }
                  className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-indigo-600 text-white font-bold shadow-sm'
                      : isLockedChapter
                        ? 'opacity-45 cursor-not-allowed bg-black/[0.02] dark:bg-white/[0.02]'
                        : isFrontMatter
                          ? 'hover:bg-black/5 dark:hover:bg-white/5 opacity-65'
                          : 'hover:bg-black/5 dark:hover:bg-white/5 opacity-85'
                  }`}
                >
                  <span className="truncate flex items-center gap-1.5 min-w-0">
                    {isLockedChapter && <Lock className="w-3 h-3 shrink-0 opacity-75" />}
                    <span className="truncate">{ch.title}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {isFrontMatter && (
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded-md font-semibold ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : 'bg-black/5 dark:bg-white/10 opacity-75'
                        }`}
                      >
                        Вступл.
                      </span>
                    )}
                    <span className={`text-[10px] font-mono ${isSelected ? 'text-indigo-200' : 'opacity-40'}`}>
                      #{ch.index + 1}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Правая область чтения (на телефоне занимает 100% ширины) */}
        <main className="flex-1 flex flex-col justify-between p-4 sm:p-8 max-w-3xl mx-auto w-full overflow-hidden select-text">
          
          <div className="flex items-center justify-between gap-2 text-xs font-mono opacity-75 border-b border-current/10 pb-2 mb-3 select-none">
            <span className="font-bold text-indigo-700 dark:text-indigo-400 truncate">
              {currentChapter.title}
            </span>
            <span className="shrink-0 font-bold bg-black/5 dark:bg-white/10 px-2.5 py-1 rounded-full text-[11px]">
              Стр. {currentPage + 1}/{totalPages}
            </span>
          </div>

          {liveWarning && (
            <div
              role="alert"
              className={`mb-3 p-3 rounded-2xl border text-xs flex items-start justify-between gap-2.5 select-none transition-all ${
                liveWarning.severity === 'danger'
                  ? 'bg-red-50 dark:bg-red-950/55 border-red-300 dark:border-red-800/70 text-red-900 dark:text-red-100'
                  : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800/70 text-amber-950 dark:text-amber-100'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    liveWarning.severity === 'danger'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <div className="space-y-0.5 min-w-0">
                  <div className="font-extrabold leading-snug">{liveWarning.title}</div>
                  <div className="text-[11.5px] opacity-90 leading-snug">{liveWarning.message}</div>
                  {liveWarning.sentToProfile && (
                    <div className="text-[10.5px] font-semibold opacity-75 pt-0.5">
                      Предупреждение также сохранено в разделе «Сообщения» вашего профиля.
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={dismissLiveWarning}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Скрыть предупреждение"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div ref={textScrollRef} className="flex-1 overflow-y-auto pr-1 sm:pr-2 py-1">
            <article 
              className={`space-y-4 sm:space-y-5 leading-relaxed ${
                readerFontFamily === 'serif' ? 'font-serif' : 'font-sans'
              }`}
              style={{ 
                fontSize: `${readerFontSize}px`, 
                lineHeight: `${Math.round(readerFontSize * 1.65)}px` 
              }}
            >
              {currentParagraphs.map((para, idx) => (
                <p key={idx} className="indent-5 sm:indent-8">
                  {para}
                </p>
              ))}
            </article>
          </div>

          {isEndOfBook && completionCheck && !completionCheck.counted && (
            <div className="mb-2.5 p-3 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800/70 text-red-900 dark:text-red-100 text-xs flex items-start gap-2.5 select-none">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-extrabold">
                  Книга не засчитана как прочитанная на 100%
                </div>
                <div className="text-[11.5px] opacity-90">
                  <b>Причина:</b> {completionCheck.reason}
                </div>
                <div className="text-[11px] opacity-75">
                  Прочитайте книгу внимательно в спокойном темпе, чтобы она засчиталась прочитанной.
                </div>
              </div>
            </div>
          )}

          <footer className="pt-3 border-t border-current/10 flex items-center justify-between gap-2 select-none">
            <button
              onClick={handlePrevPage}
              disabled={currentPage === 0}
              className="px-3 sm:px-4 py-2.5 rounded-xl border border-current/20 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-20 text-xs font-bold flex items-center gap-1 transition-all"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Предыдущая страница</span>
              <span className="sm:hidden">Назад</span>
            </button>

            {isLastPageOfChapter ? (
              hasNextChapter ? (
                <button
                  onClick={handleNextChapter}
                  disabled={Boolean(activeCheck) || isAdvanceLocked}
                  title={
                    isAdvanceLocked
                      ? `Переход к следующей главе откроется через ${remainingReadSec} сек`
                      : 'Перейти к следующей главе'
                  }
                  className={`relative overflow-hidden px-4 sm:px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-all ${
                    isAdvanceLocked
                      ? 'bg-gray-200 dark:bg-white/10 text-gray-600 dark:text-gray-300 cursor-not-allowed'
                      : 'bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white'
                  }`}
                >
                  {isAdvanceLocked && (
                    <span
                      className="absolute inset-y-0 left-0 bg-emerald-500/20 transition-all duration-200 pointer-events-none"
                      style={{ width: `${pageUnlockProgressPct}%` }}
                    />
                  )}
                  <span className="relative flex items-center gap-1.5">
                    {isAdvanceLocked ? (
                      <>
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {timerPauseReason === 'blur'
                            ? `Пауза · ${remainingReadSec} с`
                            : `Дочитай стр. · ${remainingReadSec} с`}
                        </span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>След. глава →</span>
                      </>
                    )}
                  </span>
                </button>
              ) : completionCheck && !completionCheck.counted ? (
                <span className="px-3 py-1.5 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 text-xs font-bold inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Не засчитано</span>
                </span>
              ) : (
                <span className="text-xs font-bold text-emerald-600">Конец книги 🏆</span>
              )
            ) : (
              <button
                onClick={handleNextPage}
                disabled={Boolean(activeCheck) || isAdvanceLocked}
                title={
                  isAdvanceLocked
                    ? `Следующая страница откроется через ${remainingReadSec} сек`
                    : 'Перейти на следующую страницу'
                }
                className={`relative overflow-hidden px-4 sm:px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-all ${
                  isAdvanceLocked
                    ? 'bg-gray-200 dark:bg-white/10 text-gray-600 dark:text-gray-300 cursor-not-allowed'
                    : 'bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white'
                }`}
              >
                {isAdvanceLocked && (
                  <span
                    className="absolute inset-y-0 left-0 bg-indigo-500/20 transition-all duration-200 pointer-events-none"
                    style={{ width: `${pageUnlockProgressPct}%` }}
                  />
                )}
                <span className="relative flex items-center gap-1">
                  {isAdvanceLocked ? (
                    <>
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">
                        {timerPauseReason === 'blur'
                          ? `Вернись на вкладку (${remainingReadSec} с)`
                          : `Читайте страницу… ${remainingReadSec} с`}
                      </span>
                      <span className="sm:hidden">{remainingReadSec} с</span>
                    </>
                  ) : (
                    <>
                      <span className="hidden sm:inline">Следующая страница</span>
                      <span className="sm:hidden">Вперед</span>
                      <ChevronRight className="w-4 h-4" />
                    </>
                  )}
                </span>
              </button>
            )}
          </footer>

        </main>

      </div>

      {/* Меню настроек темы */}
      {showSettings && (
        <div className="absolute right-4 sm:right-6 top-16 w-72 bg-white dark:bg-[#22252F] rounded-3xl shadow-2xl border border-black/10 dark:border-white/10 p-5 z-50 text-xs space-y-4">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm">Параметры текста</span>
            <button onClick={() => setShowSettings(false)} className="p-1 rounded-full hover:bg-black/5">
              <X className="w-4 h-4" />
            </button>
          </div>
          
          <div className="space-y-1">
            <span className="text-[10px] uppercase font-bold opacity-60">Шрифт</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setReaderFontFamily('serif')}
                className={`py-2 px-3 rounded-xl border text-center font-serif text-sm font-bold ${
                  readerFontFamily === 'serif' ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-gray-200'
                }`}
              >
                Антиква
              </button>
              <button
                onClick={() => setReaderFontFamily('sans')}
                className={`py-2 px-3 rounded-xl border text-center font-sans text-sm font-bold ${
                  readerFontFamily === 'sans' ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-gray-200'
                }`}
              >
                Гротеск
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between font-bold text-[10px] uppercase opacity-60">
              <span>Размер шрифта</span>
              <span>{readerFontSize} px</span>
            </div>
            <input
              type="range"
              min={14}
              max={26}
              value={readerFontSize}
              onChange={(e) => setReaderFontSize(Number(e.target.value))}
              className="w-full accent-indigo-600 cursor-pointer"
            />
          </div>

          <div className="space-y-2">
            <span className="text-[10px] uppercase font-bold opacity-60">Тема</span>
            <div className="grid grid-cols-4 gap-2">
              {(['paper', 'sepia', 'night', 'forest'] as ReaderTheme[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setReaderTheme(t)}
                  className={`py-2 rounded-xl text-[10px] font-bold border transition-all ${
                    readerTheme === t ? 'ring-2 ring-indigo-500' : ''
                  } ${
                    t === 'paper' ? 'bg-[#FAF8F5] text-black' :
                    t === 'sepia' ? 'bg-[#F4ECD8] text-amber-950' :
                    t === 'night' ? 'bg-[#16171D] text-white' : 'bg-[#121E1A] text-emerald-100'
                  }`}
                >
                  {t === 'paper' && 'Белая'}
                  {t === 'sepia' && 'Сепия'}
                  {t === 'night' && 'Ночь'}
                  {t === 'forest' && 'Хвоя'}
                </button>
              ))}
            </div>

            {unlockableThemes.length > 0 && (
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[10px] font-bold opacity-60">
                  <span className="uppercase">Наградные темы</span>
                  <span className="font-mono">⭐ {studentPoints} б.</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {unlockableThemes.map((reward) => {
                    const isUnlocked = studentPoints >= reward.requiredPoints;
                    const isActive = readerTheme === reward.themeValue;
                    return (
                      <button
                        key={reward.id}
                        type="button"
                        disabled={!isUnlocked}
                        onClick={() => reward.themeValue && setReaderTheme(reward.themeValue)}
                        style={{
                          backgroundColor: reward.themePreviewBg,
                          color: reward.themePreviewText,
                        }}
                        title={
                          isUnlocked
                            ? reward.description
                            : `Откроется при ${reward.requiredPoints} баллах (сейчас ${studentPoints})`
                        }
                        className={`py-2 px-2 rounded-xl text-[10px] font-bold border border-black/15 flex items-center justify-center gap-1 transition-all ${
                          isActive ? 'ring-2 ring-indigo-500' : ''
                        } ${!isUnlocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer hover:scale-[1.02]'}`}
                      >
                        {!isUnlocked && <Lock className="w-3 h-3 shrink-0" />}
                        <span className="truncate">
                          {reward.icon} {isUnlocked ? reward.title.replace(/^Тема «|»$/g, '') : `${reward.requiredPoints} б.`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Модальное окно проверки реального чтения (Вариант 2 — защита от автокликеров) */}
      {activeCheck && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 select-none">
          <div className="w-full max-w-md rounded-[28px] bg-white dark:bg-[#1E212B] text-[#191C20] dark:text-white border border-black/10 dark:border-white/15 shadow-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                  activeCheck.reason === 'autoclicker'
                    ? 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400'
                    : 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                }`}
              >
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="space-y-0.5">
                <h3 className="text-sm sm:text-base font-extrabold leading-snug">
                  {activeCheck.reason === 'autoclicker'
                    ? 'Подтверди, что читаешь книгу ты'
                    : 'Короткая проверка чтения'}
                </h3>
                <p className="text-xs text-[#5E6270] dark:text-[#A4A8B5] leading-relaxed">
                  {activeCheck.prompt}
                </p>
              </div>
            </div>

            {activeCheck.mode === 'text' && activeCheck.snippet && (
              <div className="p-3.5 rounded-2xl bg-[#F6F7FC] dark:bg-[#151820] border border-[#E0E2EC] dark:border-[#2E323D] text-xs sm:text-sm leading-relaxed font-serif">
                «
                {activeCheck.snippet.split('_____').map((part, i, arr) => (
                  <React.Fragment key={i}>
                    {part}
                    {i < arr.length - 1 && (
                      <span className="inline-block px-2 py-0.5 mx-1 rounded-lg bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-sans font-extrabold text-xs tracking-wider">
                        _____
                      </span>
                    )}
                  </React.Fragment>
                ))}
                »
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {activeCheck.options.map((option, idx) => {
                const isWrong = checkWrongIndices.includes(idx);
                return (
                  <button
                    key={`${activeCheck.id}_${idx}`}
                    type="button"
                    disabled={isWrong}
                    onClick={(e) => handleAnswerCheckOption(idx, e)}
                    className={`px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-all text-center ${
                      isWrong
                        ? 'border-red-300 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-500 line-through opacity-60 cursor-not-allowed'
                        : 'border-[#DCE0EE] dark:border-[#323645] bg-white dark:bg-[#252936] hover:border-indigo-500 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 cursor-pointer active:scale-[0.98]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>

            {checkWrongCount > 0 && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 rounded-xl">
                <span>Не совсем то слово — попробуй выбрать другой вариант.</span>
                {checkWrongCount >= 2 && (
                  <button
                    type="button"
                    onClick={handleRefreshCheckQuestion}
                    className="px-2 py-1 rounded-lg bg-amber-200/80 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100 font-bold shrink-0 hover:opacity-90"
                  >
                    Другой фрагмент
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
};
