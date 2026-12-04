import { supabase } from '@/lib/supabase';

export interface ReadingSessionItem {
  id: string;
  student_id: string;
  book_id: string;
  opened_at: string;
  closed_at: string | null;
  duration_seconds: number;
  pages_turned: number;
  start_chapter: number;
  start_page: number;
  end_chapter: number;
  end_page: number;
  progress_percent: number;
  created_at?: string;
}

export interface StartReadingSessionParams {
  studentId: string;
  bookId: string;
  openedAt: string;
  chapterIndex: number;
  pageIndex: number;
  progressPercent: number;
}

export interface UpdateReadingSessionParams {
  sessionId: string | null;
  studentId: string;
  bookId: string;
  closedAt: string;
  durationSeconds: number;
  pagesTurned: number;
  endChapter: number;
  endPage: number;
  progressPercent: number;
}

let sessionsTableUnsupported = false;

export function isMissingReadingSessionsTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string; details?: string };
  const msg = `${err.code || ''} ${err.message || ''} ${err.details || ''}`.toLowerCase();
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    msg.includes('reading_sessions') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

/** Создаёт запись новой сессии чтения при открытии книги */
export async function startReadingSession(
  params: StartReadingSessionParams
): Promise<string | null> {
  if (sessionsTableUnsupported || !params.studentId || !params.bookId) {
    return null;
  }

  try {
    const { data, error } = await supabase
      .from('reading_sessions')
      .insert([
        {
          student_id: params.studentId,
          book_id: params.bookId,
          opened_at: params.openedAt,
          closed_at: params.openedAt,
          duration_seconds: 0,
          pages_turned: 0,
          start_chapter: Math.max(0, Math.trunc(params.chapterIndex || 0)),
          start_page: Math.max(0, Math.trunc(params.pageIndex || 0)),
          end_chapter: Math.max(0, Math.trunc(params.chapterIndex || 0)),
          end_page: Math.max(0, Math.trunc(params.pageIndex || 0)),
          progress_percent: Math.max(0, Math.min(100, Math.trunc(params.progressPercent || 0))),
        },
      ])
      .select('id')
      .single();

    if (error) {
      if (isMissingReadingSessionsTableError(error)) {
        sessionsTableUnsupported = true;
      } else {
        console.error('Ошибка создания сессии чтения:', error);
      }
      return null;
    }

    return typeof data?.id === 'string' ? data.id : null;
  } catch {
    return null;
  }
}

/** Обновляет время завершения и показатели текущей сессии чтения */
export async function updateReadingSession(
  params: UpdateReadingSessionParams
): Promise<void> {
  if (sessionsTableUnsupported || !params.sessionId || !params.studentId || !params.bookId) {
    return;
  }

  try {
    const { error } = await supabase
      .from('reading_sessions')
      .update({
        closed_at: params.closedAt,
        duration_seconds: Math.max(0, Math.round(params.durationSeconds || 0)),
        pages_turned: Math.max(0, Math.trunc(params.pagesTurned || 0)),
        end_chapter: Math.max(0, Math.trunc(params.endChapter || 0)),
        end_page: Math.max(0, Math.trunc(params.endPage || 0)),
        progress_percent: Math.max(0, Math.min(100, Math.trunc(params.progressPercent || 0))),
      })
      .eq('id', params.sessionId)
      .eq('student_id', params.studentId);

    if (error) {
      if (isMissingReadingSessionsTableError(error)) {
        sessionsTableUnsupported = true;
      } else {
        console.error('Ошибка обновления сессии чтения:', error);
      }
    }
  } catch {
    // Игнорируем сетевые сбои при фоновом обновлении сессии
  }
}

/** Надёжно отправляет время завершения сессии при закрытии вкладки (sendBeacon / keepalive) */
export function sendReadingCloseBeacon(params: UpdateReadingSessionParams): void {
  if (typeof window === 'undefined' || !params.studentId || !params.bookId) {
    return;
  }

  const body = JSON.stringify({
    sessionId: params.sessionId,
    studentId: params.studentId,
    bookId: params.bookId,
    closedAt: params.closedAt,
    durationSeconds: Math.max(0, Math.round(params.durationSeconds || 0)),
    pagesTurned: Math.max(0, Math.trunc(params.pagesTurned || 0)),
    endChapter: Math.max(0, Math.trunc(params.endChapter || 0)),
    endPage: Math.max(0, Math.trunc(params.endPage || 0)),
    progressPercent: Math.max(0, Math.min(100, Math.trunc(params.progressPercent || 0))),
  });

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      const queued = navigator.sendBeacon('/api/reading-sessions', blob);
      if (queued) return;
    }
  } catch {
    // Переходим к fetch keepalive
  }

  try {
    void fetch('/api/reading-sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    });
  } catch {
    // Игнорируем ошибки при выгрузке страницы
  }
}
