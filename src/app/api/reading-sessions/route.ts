import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string; details?: string };
  const msg = `${err.code || ''} ${err.message || ''} ${err.details || ''}`.toLowerCase();
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

function clampInt(value: unknown, min: number, max: number, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

/**
 * Принимает beacon-запрос при закрытии вкладки/читалки,
 * чтобы гарантированно зафиксировать время завершения чтения.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const studentId = typeof body.studentId === 'string' ? body.studentId.trim() : '';
    const bookId = typeof body.bookId === 'string' ? body.bookId.trim() : '';
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';

    if (!studentId || !bookId) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const closedAt =
      typeof body.closedAt === 'string' && !Number.isNaN(Date.parse(body.closedAt))
        ? body.closedAt
        : new Date().toISOString();

    const durationSeconds = clampInt(body.durationSeconds, 0, 1_000_000, 0);
    const pagesTurned = clampInt(body.pagesTurned, 0, 100_000, 0);
    const endChapter = clampInt(body.endChapter, 0, 5000, 0);
    const endPage = clampInt(body.endPage, 0, 50000, 0);
    const progressPercent = clampInt(body.progressPercent, 0, 100, 0);

    const supabase = getServerSupabase();

    // 1. Обновляем last_closed_at / last_read_at в reading_progress
    const { error: progErr } = await supabase
      .from('reading_progress')
      .update({
        last_closed_at: closedAt,
        last_read_at: closedAt,
      })
      .eq('student_id', studentId)
      .eq('book_id', bookId);

    if (progErr && isMissingSchemaError(progErr)) {
      await supabase
        .from('reading_progress')
        .update({ last_read_at: closedAt })
        .eq('student_id', studentId)
        .eq('book_id', bookId);
    }

    // 2. Обновляем запись конкретной сессии в reading_sessions (если таблица создана)
    if (sessionId) {
      const { error: sessErr } = await supabase
        .from('reading_sessions')
        .update({
          closed_at: closedAt,
          duration_seconds: durationSeconds,
          pages_turned: pagesTurned,
          end_chapter: endChapter,
          end_page: endPage,
          progress_percent: progressPercent,
        })
        .eq('id', sessionId)
        .eq('student_id', studentId)
        .eq('book_id', bookId);

      if (sessErr && !isMissingSchemaError(sessErr)) {
        console.error('Ошибка обновления reading_sessions (beacon):', sessErr);
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Ошибка обработки beacon закрытия чтения:', err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
