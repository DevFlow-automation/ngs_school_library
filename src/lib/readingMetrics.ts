export interface ReadingMetricsSnapshot {
  progressPercent: number;
  readingSeconds: number;
  pagesTurned: number;
  fastTurnsCount: number;
  avgSecondsPerPage: number;
  minSecondsPerPage?: number | null;
  /** 0-based индекс текущей главы (для выявления перескока глав) */
  currentChapter?: number | null;
  /** 0-based индекс текущей страницы в главе */
  currentPage?: number | null;
  /** Реальное количество страниц основного текста книги (если известно) */
  totalBookPages?: number | null;
  /** Реальное количество глав книги (если известно) */
  totalBookChapters?: number | null;
  /** Точное число перелистываний от начала основного текста до текущей позиции (если известно) */
  expectedTurnsToPosition?: number | null;
}

export type ReadingPaceStatus = 'suspicious' | 'fast' | 'normal' | 'none';

export interface ReadingPaceEvaluation {
  status: ReadingPaceStatus;
  label: string;
  reason: string;
}

export interface BookCompletionCheck {
  counted: boolean;
  reason: string;
}

export const MIN_COMPLETION_READING_SECONDS = 90;
/** Минимум секунд на 1 страницу основного текста для честного зачёта всей книги */
export const MIN_SECONDS_PER_BOOK_PAGE_FOR_COMPLETION = 12;
/** Минимальная доля честно прочитанных страниц от объёма книги для зачёта 100% */
export const MIN_BOOK_COVERAGE_FOR_COMPLETION = 0.6;
/** Пауза таймера при отсутствии действий (скролл, клик, клавиатура, мышь) */
export const AFK_PAUSE_TIMEOUT_MS = 120_000;
/** Максимум активного времени, засчитываемого на одну страницу (3 минуты) */
export const MAX_ACTIVE_SECONDS_PER_PAGE = 180;
export const MAX_ACTIVE_MS_PER_PAGE = MAX_ACTIVE_SECONDS_PER_PAGE * 1000;

/**
 * Порог "слишком быстрого" перелистывания страницы в секундах.
 * Для стандартной страницы (~1100 символов) составляет 9-10 сек,
 * для короткой последней страницы главы снижается пропорционально (минимум 2 сек).
 */
export function getFastTurnThresholdSeconds(pageCharCount: number): number {
  return Math.min(10, Math.max(2, Math.round(pageCharCount / 120)));
}

/**
 * Минимальное время чтения новой (ещё не открытой) страницы в секундах,
 * в течение которого кнопка «Следующая страница» / «След. глава» заблокирована.
 * Для стандартной страницы (~1100 символов) — 11 сек, для короткой — от 3 сек, максимум 12 сек.
 */
export function getMinPageReadSeconds(pageCharCount: number): number {
  return Math.min(12, Math.max(3, Math.round(pageCharCount / 100)));
}

/**
 * Порог "слишком быстрого" перелистывания главы в секундах.
 * Для обычной главы составляет до 15 сек, для короткой — снижается пропорционально (минимум 4 сек).
 */
export function getFastChapterThresholdSeconds(chapterCharCount: number): number {
  return Math.min(15, Math.max(4, Math.round(chapterCharCount / 120)));
}

/** Формат таймера в шапке читалки: MM:SS или H:MM:SS */
export function formatReadingTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

/** Человекочитаемая длительность чтения для отчёта админа */
export function formatReadingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  if (safe < 60) return `${safe} сек`;

  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours} ч ${minutes} мин` : `${hours} ч`;
  }
  return seconds > 0 ? `${minutes} мин ${seconds} сек` : `${minutes} мин`;
}

/** Формат средней скорости перелистывания */
export function formatTurnSpeed(secondsPerPage: number): string {
  if (!secondsPerPage || secondsPerPage <= 0) return '—';
  if (secondsPerPage < 10) return `${secondsPerPage.toFixed(1)} сек/стр`;
  if (secondsPerPage < 60) return `${Math.round(secondsPerPage)} сек/стр`;
  const mins = Math.floor(secondsPerPage / 60);
  const secs = Math.round(secondsPerPage % 60);
  return secs > 0 ? `${mins} м ${secs} с/стр` : `${mins} мин/стр`;
}

/** Компактный формат даты и времени чтения для админ-панели (например: 04.12, 19:25) */
export function formatReadingDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const now = new Date();
  const sameYear = dt.getFullYear() === now.getFullYear();
  return dt.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    ...(sameYear ? {} : { year: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Полный формат даты и времени чтения с секундами (для подсказок title) */
export function formatReadingDateTimeFull(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** Компактный диапазон времени сессии: "04.12, 14:05–14:27" или "04.12 23:50 – 05.12 00:15" */
export function formatReadingSessionRange(
  openedAt?: string | null,
  closedAt?: string | null
): string {
  const openDt = openedAt ? new Date(openedAt) : null;
  const closeDt = closedAt ? new Date(closedAt) : null;
  const hasOpen = Boolean(openDt && !Number.isNaN(openDt.getTime()));
  const hasClose = Boolean(closeDt && !Number.isNaN(closeDt.getTime()));

  if (hasOpen && hasClose && openDt && closeDt) {
    const sameDay =
      openDt.getFullYear() === closeDt.getFullYear() &&
      openDt.getMonth() === closeDt.getMonth() &&
      openDt.getDate() === closeDt.getDate();

    if (sameDay) {
      const openStr = formatReadingDateTime(openedAt);
      const closeTime = closeDt.toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      });
      return `${openStr}–${closeTime}`;
    }
    return `${formatReadingDateTime(openedAt)} – ${formatReadingDateTime(closedAt)}`;
  }

  if (hasOpen) return `открыл ${formatReadingDateTime(openedAt)}`;
  if (hasClose) return `посл. ${formatReadingDateTime(closedAt)}`;
  return '—';
}

/** Проверяет, отличаются ли две метки времени заметно (по умолчанию > 2 минут) */
export function areTimestampsDistinct(
  firstIso?: string | null,
  secondIso?: string | null,
  thresholdMs = 120_000
): boolean {
  if (!firstIso || !secondIso) return false;
  const t1 = Date.parse(firstIso);
  const t2 = Date.parse(secondIso);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return false;
  return Math.abs(t2 - t1) > thresholdMs;
}

function resolveOptionalNonNegInt(val?: number | null): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.trunc(n);
}

/** Минимальное время чтения для честного зачёта книги с учётом её объёма */
export function getMinCompletionSecondsForBook(totalBookPages?: number | null): number {
  const pages = resolveOptionalNonNegInt(totalBookPages);
  if (pages && pages > 0) {
    return Math.max(
      MIN_COMPLETION_READING_SECONDS,
      Math.round(pages * MIN_SECONDS_PER_BOOK_PAGE_FOR_COMPLETION)
    );
  }
  return MIN_COMPLETION_READING_SECONDS;
}

/** Оценка честности чтения на основе времени, скорости и соответствия позиции объёму книги */
export function evaluateReadingPace(m: ReadingMetricsSnapshot): ReadingPaceEvaluation {
  const seconds = Math.max(0, Number(m.readingSeconds || 0));
  const turns = Math.max(0, Number(m.pagesTurned || 0));
  const fastTurns = Math.min(turns, Math.max(0, Number(m.fastTurnsCount || 0)));
  const honestTurns = Math.max(0, turns - fastTurns);
  const avg = Math.max(0, Number(m.avgSecondsPerPage || 0));
  const percent = Math.max(0, Number(m.progressPercent || 0));

  const currentChapter = resolveOptionalNonNegInt(m.currentChapter);
  const currentPage = resolveOptionalNonNegInt(m.currentPage);
  const totalBookPages = resolveOptionalNonNegInt(m.totalBookPages);
  const expectedTurnsToPos = resolveOptionalNonNegInt(m.expectedTurnsToPosition);

  if (seconds === 0 && turns === 0) {
    if (percent >= 25 || (currentChapter !== null && currentChapter >= 4)) {
      return {
        status: 'none',
        label: 'Нет данных таймера',
        reason: 'Прогресс записан до включения таймера или без перелистывания',
      };
    }
    return { status: 'none', label: '—', reason: '' };
  }

  // 1. Ноль перелистываний при высоком прогрессе — классический прыжок через оглавление
  if (percent >= 25 && turns === 0) {
    return {
      status: 'suspicious',
      label: 'Перескок по главам',
      reason: `Прогресс ${percent}% без единого перелистывания (время ${formatReadingDuration(seconds)})`,
    };
  }

  // 2. Почти нет перелистываний при высоком прогрессе (вне зависимости от того, сколько минут сидел)
  const isTinyBook = totalBookPages !== null && totalBookPages > 0 && totalBookPages <= 5;
  if (
    !isTinyBook &&
    percent >= 25 &&
    turns <= 2 &&
    (seconds < 60 ||
      (currentChapter !== null && currentChapter >= 2) ||
      (totalBookPages !== null && totalBookPages >= 6))
  ) {
    return {
      status: 'suspicious',
      label: 'Перескок по главам',
      reason: `Прогресс ${percent}% при всего ${turns} перелистываниях (${formatReadingDuration(seconds)})`,
    };
  }

  // 3. Проверка по точному объёму книги (если известны totalBookPages или expectedTurnsToPosition)
  const expectedTurns =
    expectedTurnsToPos !== null && expectedTurnsToPos > 0
      ? expectedTurnsToPos
      : totalBookPages !== null && totalBookPages >= 8 && percent >= 20
      ? Math.round(totalBookPages * (percent / 100))
      : null;

  if (expectedTurns !== null && expectedTurns >= 8) {
    const minRequiredTurnsForPos = Math.max(3, Math.floor(expectedTurns * 0.45));
    if (turns < minRequiredTurnsForPos) {
      return {
        status: 'suspicious',
        label: 'Перескок по главам',
        reason: `Пролистано ${turns} из ~${expectedTurns} стр. до текущей позиции (пропуск глав)`,
      };
    }
  }

  // 4. Проверка по номеру главы/страницы (работает даже без загрузки текста книги!)
  // Даём запас в 3 главы на предисловие и минимум 1 страницу на главу.
  if (currentChapter !== null && currentChapter >= 4) {
    const minPossibleByCursor = Math.max(0, currentChapter - 3) + (currentPage ?? 0);
    if (minPossibleByCursor >= 5 && turns < Math.max(3, Math.floor(minPossibleByCursor * 0.75))) {
      return {
        status: 'suspicious',
        label: 'Перескок по главам',
        reason: `Открыта гл. ${currentChapter + 1}, стр. ${(currentPage ?? 0) + 1} при всего ${turns} перелистываниях`,
      };
    }
    if (minPossibleByCursor >= 10 && honestTurns < Math.floor(minPossibleByCursor * 0.6)) {
      return {
        status: 'suspicious',
        label: 'Перескок по главам',
        reason: `До гл. ${currentChapter + 1}, стр. ${(currentPage ?? 0) + 1} засчитано только ${honestTurns} честных стр.`,
      };
    }
  }

  // 5. Проверка скорости перелистывания и доли быстрых кликов
  const fastRatio = turns > 0 ? fastTurns / turns : 0;

  if (turns >= 3 && fastTurns >= 3 && fastRatio >= 0.3) {
    return {
      status: 'suspicious',
      label: 'Подозрение на пролистывание',
      reason: `Быстрых кликов: ${fastTurns} из ${turns} (${Math.round(fastRatio * 100)}%)`,
    };
  }

  if (turns >= 10 && fastTurns >= 6 && fastRatio >= 0.25 && avg > 0 && avg < 18) {
    return {
      status: 'suspicious',
      label: 'Подозрение на пролистывание',
      reason: `${fastTurns} быстрых кликов из ${turns} (${Math.round(fastRatio * 100)}%) при темпе ${formatTurnSpeed(avg)}`,
    };
  }

  if (turns >= 3 && avg > 0 && avg < 11) {
    return {
      status: 'suspicious',
      label: 'Подозрение на пролистывание',
      reason: `Средняя скорость ${formatTurnSpeed(avg)}`,
    };
  }

  // 6. Если книга отмечена как 95–100%, но время критически меньше объёма книги
  if (percent >= 95 && totalBookPages !== null && totalBookPages >= 15) {
    const minSecForVolume = getMinCompletionSecondsForBook(totalBookPages);
    if (seconds < Math.floor(minSecForVolume * 0.6)) {
      return {
        status: 'suspicious',
        label: 'Нереальное время чтения',
        reason: `Прогресс ${percent}% книги (${totalBookPages} стр.) за ${formatReadingDuration(seconds)}`,
      };
    }
  }

  if ((turns >= 3 && avg >= 11 && avg < 18) || fastTurns >= 2) {
    return {
      status: 'fast',
      label: 'Быстрый темп',
      reason: fastTurns >= 2 ? `Быстрых перелистываний: ${fastTurns}` : `Среднее: ${formatTurnSpeed(avg)}`,
    };
  }

  return {
    status: 'normal',
    label: 'Нормальное чтение',
    reason: avg > 0 ? `Среднее: ${formatTurnSpeed(avg)}` : `Время: ${formatReadingDuration(seconds)}`,
  };
}

/**
 * Проверяет, можно ли засчитать книгу как 100% прочитанную.
 * Если книга пролистана слишком быстро, открыта сразу в конце или не хватает страниц/времени под её объём — не засчитывается.
 */
export function evaluateBookCompletion(m: ReadingMetricsSnapshot): BookCompletionCheck {
  const seconds = Math.max(0, Number(m.readingSeconds || 0));
  const turns = Math.max(0, Number(m.pagesTurned || 0));
  const fastTurns = Math.min(turns, Math.max(0, Number(m.fastTurnsCount || 0)));
  const honestTurns = Math.max(0, turns - fastTurns);
  const avg = Math.max(0, Number(m.avgSecondsPerPage || 0));
  const fastRatio = turns > 0 ? fastTurns / turns : 0;

  const currentChapter = resolveOptionalNonNegInt(m.currentChapter);
  const currentPage = resolveOptionalNonNegInt(m.currentPage);
  const totalBookPages = resolveOptionalNonNegInt(m.totalBookPages);
  const expectedTurnsToPos = resolveOptionalNonNegInt(m.expectedTurnsToPosition);

  if (turns >= 3 && fastTurns >= 3 && fastRatio >= 0.3) {
    return {
      counted: false,
      reason: `Слишком быстрое пролистывание страниц: ${fastTurns} из ${turns} перелистываний были быстрее нормы (среднее ${formatTurnSpeed(avg)}).`,
    };
  }

  if (turns >= 10 && fastTurns >= 6 && fastRatio >= 0.25 && avg > 0 && avg < 18) {
    return {
      counted: false,
      reason: `Слишком много быстрых кликов (${fastTurns} из ${turns}) при быстром темпе (${formatTurnSpeed(avg)}).`,
    };
  }

  if (turns >= 3 && avg > 0 && avg < 11) {
    return {
      counted: false,
      reason: `Слишком высокая скорость перелистывания страниц (${formatTurnSpeed(avg)}).`,
    };
  }

  if (turns >= 1 && fastTurns === turns && seconds < MIN_COMPLETION_READING_SECONDS) {
    return {
      counted: false,
      reason: `Все страницы были пролистаны слишком быстро (время чтения: ${formatReadingDuration(seconds)}).`,
    };
  }

  // Проверка покрытия книги по реальному числу страниц (если известно)
  const bookPagesRef =
    totalBookPages && totalBookPages > 0
      ? totalBookPages
      : expectedTurnsToPos && expectedTurnsToPos > 0
      ? expectedTurnsToPos + 1
      : null;

  if (bookPagesRef !== null && bookPagesRef >= 6) {
    const minHonestPages = Math.max(3, Math.ceil(bookPagesRef * MIN_BOOK_COVERAGE_FOR_COMPLETION));
    if (honestTurns < minHonestPages) {
      return {
        counted: false,
        reason: `Прочитана только часть книги: ${honestTurns} честных стр. из ${bookPagesRef} (для зачёта нужно минимум ${minHonestPages} стр.).`,
      };
    }
  } else if (currentChapter !== null && currentChapter >= 4) {
    const minCursorHonest = Math.max(3, Math.max(0, currentChapter - 3) + (currentPage ?? 0));
    if (honestTurns < minCursorHonest) {
      return {
        counted: false,
        reason: `Перескок по главам: до гл. ${currentChapter + 1}, стр. ${(currentPage ?? 0) + 1} засчитано только ${honestTurns} честных перелистываний.`,
      };
    }
  }

  // Проверка минимального времени с учётом объёма книги
  const minRequiredSeconds = getMinCompletionSecondsForBook(bookPagesRef);
  if (seconds < minRequiredSeconds) {
    if (turns <= 2 && (!bookPagesRef || bookPagesRef > 5)) {
      return {
        counted: false,
        reason: `Перескок по главам без последовательного чтения (время чтения: ${formatReadingDuration(seconds)}).`,
      };
    }
    return {
      counted: false,
      reason: `Слишком малое время чтения книги (${formatReadingDuration(seconds)} при минимуме ${formatReadingDuration(minRequiredSeconds)}${bookPagesRef ? ` для ${bookPagesRef} стр.` : ''}).`,
    };
  }

  const pace = evaluateReadingPace({ ...m, progressPercent: 100 });
  if (pace.status === 'suspicious') {
    return {
      counted: false,
      reason: pace.reason || 'Зафиксировано подозрительно быстрое чтение.',
    };
  }

  return { counted: true, reason: '' };
}
