'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  Clock,
  Database,
  ExternalLink,
  Filter,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { formatReadingDuration, formatTurnSpeed } from '@/lib/readingMetrics';
import { saveResetBackup, type AdminProgressRow } from '@/lib/progressBackups';
import type {
  AuditFlaggedRow,
  AuditViolationKind,
} from '@/app/api/anti-cheat-audit/route';

interface AuditSummary {
  totalRecordsScanned: number;
  booksScanned: number;
  flaggedCount: number;
  criticalCount: number;
  warningCount: number;
  affectedStudentsCount: number;
  totalInflatedPoints: number;
  bookStatsColumnsExist: boolean;
  booksNeedingStatsSync: number;
}

interface AdminCheatAuditTabProps {
  canSyncBookStats: boolean;
  onDataChanged?: () => Promise<void> | void;
  onFlaggedCountChange?: (count: number) => void;
}

const VIOLATION_META: Record<
  AuditViolationKind,
  { label: string; badgeClass: string }
> = {
  chapter_jump: {
    label: 'Перескок глав',
    badgeClass:
      'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border-red-200 dark:border-red-900/60',
  },
  fast_skimming: {
    label: 'Быстрое листание',
    badgeClass:
      'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-900/60',
  },
  unrealistic_time: {
    label: 'Нереальное время',
    badgeClass:
      'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300 border-orange-200 dark:border-orange-900/60',
  },
  unverified_completion: {
    label: 'Неподтв. 100%',
    badgeClass:
      'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-900/60',
  },
  zero_timer_high_progress: {
    label: 'Нет таймера',
    badgeClass:
      'bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-300 border-gray-200 dark:border-white/15',
  },
};

export const AdminCheatAuditTab: React.FC<AdminCheatAuditTabProps> = ({
  canSyncBookStats,
  onDataChanged,
  onFlaggedCountChange,
}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [items, setItems] = useState<AuditFlaggedRow[]>([]);

  // Фильтры
  const [searchQuery, setSearchQuery] = useState('');
  const [classFilter, setClassFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState<'all' | AuditViolationKind>('all');
  const [onlyCompleted, setOnlyCompleted] = useState(false);

  // Выделение и массовые действия
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [notifyStudents, setNotifyStudents] = useState(true);
  const [customReason, setCustomReason] = useState('');
  const [isRollingBack, setIsRollingBack] = useState(false);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Синхронизация объёма книг в БД
  const [isSyncingStats, setIsSyncingStats] = useState(false);

  const runAudit = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/anti-cheat-audit', {
        method: 'GET',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Не удалось выполнить аудит накруток');
        return;
      }
      const nextSummary = data.summary as AuditSummary;
      const nextItems = (data.items || []) as AuditFlaggedRow[];
      setSummary(nextSummary);
      setItems(nextItems);
      setSelectedIds(new Set());
      onFlaggedCountChange?.(nextSummary.flaggedCount);
    } catch {
      setErrorMsg('Ошибка сети при загрузке аудита накруток.');
    } finally {
      setIsLoading(false);
    }
  }, [onFlaggedCountChange]);

  useEffect(() => {
    void runAudit();
  }, [runAudit]);

  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.studentClass) set.add(item.studentClass);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (classFilter !== 'all' && item.studentClass !== classFilter) return false;
      if (kindFilter !== 'all' && item.violationKind !== kindFilter) return false;
      if (onlyCompleted && item.progressPercent < 94) return false;
      if (q) {
        const hay = `${item.studentName} ${item.studentClass} ${item.bookTitle} ${item.bookAuthor} ${item.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, searchQuery, classFilter, kindFilter, onlyCompleted]);

  const allFilteredSelected =
    filteredItems.length > 0 && filteredItems.every((it) => selectedIds.has(it.progressId));

  const selectedItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.progressId)),
    [items, selectedIds]
  );

  const toggleSelectOne = (progressId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(progressId)) next.delete(progressId);
      else next.add(progressId);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const it of filteredItems) next.delete(it.progressId);
      } else {
        for (const it of filteredItems) next.add(it.progressId);
      }
      return next;
    });
  };

  const executeRollback = async (
    targets: AuditFlaggedRow[],
    mode: 'full_reset' | 'trim_to_honest'
  ) => {
    if (targets.length === 0 || isRollingBack) return;

    const actionLabel =
      mode === 'full_reset'
        ? `Полностью сбросить прогресс, время и клики по ${targets.length} зап.`
        : `Откатить ${targets.length} зап. к реально честно прочитанным страницам (снять фейковый перескок и 100%)`;

    const confirmed = window.confirm(
      `${actionLabel}?\n\nСнимки всех изменённых записей сохранятся в локальном откате админа (можно восстановить на странице ученика).`
    );
    if (!confirmed) return;

    setIsRollingBack(true);
    setActionBanner(null);

    try {
      const res = await fetch('/api/anti-cheat-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'rollback',
          mode,
          notifyStudents,
          customReason: customReason.trim() || undefined,
          items: targets.map((t) => ({
            progressId: t.progressId,
            studentId: t.studentId,
            studentName: t.studentName,
            bookId: t.bookId,
            bookTitle: t.bookTitle,
          })),
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setActionBanner({
          type: 'error',
          text: data?.error || 'Не удалось выполнить откат записей.',
        });
        return;
      }

      // Сохраняем локальные бэкапы для 1-клик восстановления на странице ученика
      if (Array.isArray(data.backups)) {
        for (const b of data.backups) {
          if (b?.snapshot && b?.studentId && b?.bookId) {
            saveResetBackup({
              studentId: b.studentId,
              studentName: b.studentName || 'Ученик',
              bookId: b.bookId,
              bookTitle: b.bookTitle || b.bookId,
              snapshot: b.snapshot as AdminProgressRow,
            });
          }
        }
      }

      setActionBanner({
        type: 'success',
        text:
          mode === 'full_reset'
            ? `Полный сброс выполнен: обработано ${data.processedCount} зап. (бэкапы сохранены для отката).`
            : `Прогресс откачен к честным страницам: обработано ${data.processedCount} зап.`,
      });

      await runAudit();
      await onDataChanged?.();
    } catch {
      setActionBanner({
        type: 'error',
        text: 'Ошибка сети при выполнении отката.',
      });
    } finally {
      setIsRollingBack(false);
    }
  };

  const handleSyncBookStats = async () => {
    if (isSyncingStats) return;
    setIsSyncingStats(true);
    setActionBanner(null);
    try {
      const res = await fetch('/api/anti-cheat-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_book_stats' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setActionBanner({
          type: 'error',
          text: data?.error || 'Не удалось синхронизировать объём книг.',
        });
        return;
      }
      setActionBanner({
        type: 'success',
        text: `Объём страниц и глав сохранён в БД для ${data.updatedCount} книг! Теперь рейтинг и профили учитывают точный объём каждой книги.`,
      });
      await runAudit();
      await onDataChanged?.();
    } catch {
      setActionBanner({
        type: 'error',
        text: 'Ошибка сети при синхронизации объёма книг.',
      });
    } finally {
      setIsSyncingStats(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Шапка и пояснение */}
      <div className="bg-white dark:bg-[#1C1F26] p-5 sm:p-6 rounded-[28px] shadow-sm border border-gray-200/80 dark:border-gray-800 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-2xl bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">
                  Аудит накруток и массовый откат
                </h2>
                <p className="text-xs text-gray-500">
                  Сравнивает прогресс каждого ученика с реальным количеством страниц в книге, выявляет перескоки глав и быстрое листание
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canSyncBookStats && (
              <button
                type="button"
                onClick={handleSyncBookStats}
                disabled={isSyncingStats || isLoading}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                title="Записать реальное число страниц и глав каждой книги в таблицу books (для быстрого расчёта в рейтинге)"
              >
                {isSyncingStats ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5" />
                )}
                <span>
                  {summary?.booksNeedingStatsSync
                    ? `Синхр. объём книг (${summary.booksNeedingStatsSync})`
                    : 'Синхр. объём книг в БД'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void runAudit()}
              disabled={isLoading}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-gray-100 dark:bg-white/10 text-gray-800 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Пересканировать</span>
            </button>
          </div>
        </div>

        {/* Подсказка про SQL-колонку total_pages */}
        {summary && !summary.bookStatsColumnsExist && canSyncBookStats && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <div className="space-y-1">
              <div className="font-bold">
                Рекомендация: кэшировать объём книг в таблице <code className="font-mono">books</code>
              </div>
              <p className="opacity-90 leading-relaxed">
                Сам аудит уже проверяет <b>точный</b> объём каждой книги по её главам. Чтобы общий рейтинг «Топ читателей» и профили учеников тоже знали точное число страниц каждой книги, выполните 1 раз SQL из файла <code className="font-mono font-bold">supabase_book_stats.sql</code> и нажмите «Синхр. объём книг в БД».
              </p>
            </div>
          </div>
        )}

        {/* Сводка */}
        {summary && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-2xl bg-red-50/70 dark:bg-red-950/25 border border-red-200/70 dark:border-red-900/50">
              <div className="text-[11px] font-bold text-red-700/80 dark:text-red-300/80 flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Найдено нарушений</span>
              </div>
              <div className="text-2xl font-extrabold text-red-700 dark:text-red-300 mt-1">
                {summary.flaggedCount}
              </div>
              <div className="text-[11px] text-red-700/70 dark:text-red-300/70 mt-0.5">
                критичных: {summary.criticalCount} · прочих: {summary.warningCount}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-900/50">
              <div className="text-[11px] font-bold text-amber-800/80 dark:text-amber-300/80 flex items-center gap-1">
                <Zap className="w-3.5 h-3.5" />
                <span>Лишних баллов снято</span>
              </div>
              <div className="text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-1">
                −{summary.totalInflatedPoints} б.
              </div>
              <div className="text-[11px] text-amber-800/70 dark:text-amber-300/70 mt-0.5">
                по новым правилам античита
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-900/50">
              <div className="text-[11px] font-bold text-indigo-700/80 dark:text-indigo-300/80 flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                <span>Затронуто учеников</span>
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-1">
                {summary.affectedStudentsCount}
              </div>
              <div className="text-[11px] text-indigo-700/70 dark:text-indigo-300/70 mt-0.5">
                проверено записей: {summary.totalRecordsScanned}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-gray-50 dark:bg-white/[0.03] border border-gray-200/80 dark:border-gray-800">
              <div className="text-[11px] font-bold text-gray-600 dark:text-gray-400 flex items-center gap-1">
                <BookOpen className="w-3.5 h-3.5" />
                <span>Книг проанализировано</span>
              </div>
              <div className="text-2xl font-extrabold text-gray-900 dark:text-white mt-1">
                {summary.booksScanned}
              </div>
              <div className="text-[11px] text-gray-500 mt-0.5">
                точный расчёт страниц по главам
              </div>
            </div>
          </div>
        )}

        {actionBanner && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center gap-2 ${
              actionBanner.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200'
            }`}
          >
            {actionBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionBanner.text}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 text-xs font-semibold text-red-800 dark:text-red-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Панель фильтров и массового отката */}
      <div className="bg-white dark:bg-[#1C1F26] p-4 sm:p-5 rounded-[28px] shadow-sm border border-gray-200/80 dark:border-gray-800 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="relative md:col-span-5">
            <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по ученику, книге, причине..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-transparent text-xs outline-none focus:border-indigo-500"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#16181F] text-xs font-semibold outline-none focus:border-indigo-500"
            >
              <option value="all">Все классы</option>
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as 'all' | AuditViolationKind)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#16181F] text-xs font-semibold outline-none focus:border-indigo-500"
            >
              <option value="all">Все типы нарушений</option>
              <option value="chapter_jump">Перескок глав</option>
              <option value="fast_skimming">Быстрое листание</option>
              <option value="unrealistic_time">Нереальное время</option>
              <option value="unverified_completion">Неподтверждённые 100%</option>
              <option value="zero_timer_high_progress">Нет данных таймера</option>
            </select>
          </div>

          <label className="md:col-span-2 flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-xs font-semibold cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyCompleted}
              onChange={(e) => setOnlyCompleted(e.target.checked)}
              className="rounded accent-indigo-600"
            />
            <span className="truncate">Только 94–100%</span>
          </label>
        </div>

        {/* Блок массового отката */}
        <div className="p-3.5 rounded-2xl bg-[#F8F9FE] dark:bg-[#15171E] border border-gray-200/80 dark:border-gray-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                disabled={filteredItems.length === 0}
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#1C1F26] border border-gray-200 dark:border-gray-700 text-xs font-bold inline-flex items-center gap-1.5 hover:border-indigo-400 disabled:opacity-40"
              >
                {allFilteredSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-gray-400" />
                )}
                <span>
                  {allFilteredSelected
                    ? 'Снять выделение'
                    : `Выбрать все (${filteredItems.length})`}
                </span>
              </button>

              <span className="text-xs text-gray-500">
                Выбрано: <b className="text-gray-900 dark:text-white">{selectedItems.length}</b>
                {selectedItems.length > 0 && (
                  <span className="ml-1.5 text-amber-700 dark:text-amber-300 font-bold">
                    (лишних баллов: −{selectedItems.reduce((acc, it) => acc + it.inflatedPoints, 0)} б.)
                  </span>
                )}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedItems.length === 0 || isRollingBack}
                onClick={() => void executeRollback(selectedItems, 'trim_to_honest')}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-40 transition-colors"
                title="Оставить реально честно прочитанные страницы и откатить главу/процент к ним"
              >
                {isRollingBack ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>Откатить к честным стр. ({selectedItems.length})</span>
              </button>

              <button
                type="button"
                disabled={selectedItems.length === 0 || isRollingBack}
                onClick={() => void executeRollback(selectedItems, 'full_reset')}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-40 transition-colors"
                title="Обнулить прогресс, время и клики по выбранным книгам"
              >
                {isRollingBack ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Полный сброс ({selectedItems.length})</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1 border-t border-gray-200/70 dark:border-gray-800">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={notifyStudents}
                onChange={(e) => setNotifyStudents(e.target.checked)}
                className="rounded accent-indigo-600"
              />
              <span>Уведомить учеников в профиле</span>
            </label>
            {notifyStudents && (
              <input
                type="text"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Необязательный комментарий к уведомлению (например: Прочитай книгу по порядку с 1-й главы)"
                className="flex-1 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1C1F26] text-xs outline-none focus:border-indigo-500"
              />
            )}
          </div>
        </div>

        {/* Список нарушений */}
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-gray-500">
            <Loader2 className="w-7 h-7 animate-spin text-indigo-600" />
            <div className="text-xs font-semibold">
              Анализируем книги и записи прогресса учеников…
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-14 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
            <div className="text-sm font-extrabold text-gray-900 dark:text-white">
              {items.length === 0
                ? 'Подозрительных накруток не обнаружено!'
                : 'По выбранным фильтрам записей нет'}
            </div>
            <p className="text-xs text-gray-500">
              {items.length === 0
                ? 'Все записи чтения соответствуют объёму книг и нормальному темпу.'
                : 'Попробуйте сбросить фильтры поиска.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredItems.map((item) => {
              const isSelected = selectedIds.has(item.progressId);
              const meta = VIOLATION_META[item.violationKind];

              return (
                <div
                  key={item.progressId}
                  className={`p-3.5 sm:p-4 rounded-2xl border transition-all ${
                    isSelected
                      ? 'border-indigo-400 dark:border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/20'
                      : item.severity === 'critical'
                      ? 'border-red-200/80 dark:border-red-900/50 bg-red-50/25 dark:bg-red-950/10'
                      : 'border-gray-200/80 dark:border-gray-800 bg-white dark:bg-[#181B22]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleSelectOne(item.progressId)}
                      className="mt-0.5 shrink-0 text-gray-400 hover:text-indigo-600"
                      title={isSelected ? 'Снять выбор' : 'Выбрать для отката'}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-4.5 h-4.5 text-indigo-600" />
                      ) : (
                        <Square className="w-4.5 h-4.5" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0 space-y-2">
                      {/* Верхняя строка: ученик, книга, бейджи, кнопки */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/admin/students/${item.studentId}`}
                              className="font-extrabold text-sm text-gray-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 inline-flex items-center gap-1"
                            >
                              <span>{item.studentName}</span>
                              <ExternalLink className="w-3 h-3 opacity-50" />
                            </Link>
                            <span className="px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-white/10 text-[11px] font-bold text-gray-700 dark:text-gray-300">
                              {item.studentClass}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          </div>

                          <div className="text-xs font-bold text-indigo-700 dark:text-indigo-400">
                            {item.bookTitle}
                            {item.bookAuthor && (
                              <span className="text-gray-500 font-normal ml-1.5">
                                • {item.bookAuthor}
                              </span>
                            )}
                            <span className="text-gray-500 font-normal ml-2">
                              Гл. {item.currentChapter + 1}, стр. {item.currentPage + 1}
                              {item.bookTotalChapters ? ` из ${item.bookTotalChapters} гл.` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <span className="px-2.5 py-1 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 text-xs font-extrabold">
                            {item.progressPercent}%
                          </span>

                          {item.inflatedPoints > 0 && (
                            <span
                              className="px-2.5 py-1 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-extrabold"
                              title={`По старым правилам начислялось +${item.oldPoints} б., по новым: +${item.newPoints} б.`}
                            >
                              Было +{item.oldPoints} б. → {item.newPoints} б.
                            </span>
                          )}

                          {item.suggestedTrim && item.honestTurnsCount > 0 && (
                            <button
                              type="button"
                              disabled={isRollingBack}
                              onClick={() => void executeRollback([item], 'trim_to_honest')}
                              className="px-2.5 py-1 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-40"
                              title={`Откатить к честным стр.: Гл. ${item.suggestedTrim.chapterIndex + 1}, стр. ${item.suggestedTrim.pageIndex + 1} (${item.suggestedTrim.progressPercent}%)`}
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                До Гл.{item.suggestedTrim.chapterIndex + 1} ({item.suggestedTrim.progressPercent}%)
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isRollingBack}
                            onClick={() => void executeRollback([item], 'full_reset')}
                            className="px-2.5 py-1 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/60 hover:bg-red-100 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-40"
                            title="Полностью сбросить эту книгу ученику"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Сбросить</span>
                          </button>
                        </div>
                      </div>

                      {/* Метрики и сравнение с объёмом книги */}
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-bold inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatReadingDuration(item.readingSeconds)}
                          {item.bookTotalPages ? (
                            <span className="opacity-70 font-normal">
                              (мин. {formatReadingDuration(item.minCompletionSeconds)})
                            </span>
                          ) : null}
                        </span>

                        <span className="px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-white/10 text-gray-800 dark:text-gray-200 font-semibold">
                          Кликов: <b>{item.pagesTurned}</b>
                          {item.fastTurnsCount > 0 && (
                            <span className="text-red-600 dark:text-red-400 font-bold">
                              {' '}
                              / {item.fastTurnsCount} быстр.
                            </span>
                          )}
                          {item.bookTotalPages && (
                            <span className="text-gray-500 ml-1">
                              (в книге {item.bookTotalPages} стр.
                              {item.coveragePercent !== null ? ` · охват ${item.coveragePercent}%` : ''})
                            </span>
                          )}
                        </span>

                        <span className="px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 font-semibold">
                          {item.pagesTurned > 0
                            ? formatTurnSpeed(item.avgSecondsPerPage)
                            : 'Нет кликов'}
                          {item.minSecondsPerPage !== null && (
                            <span className="opacity-70"> · мин {item.minSecondsPerPage}с</span>
                          )}
                        </span>
                      </div>

                      {/* Причина */}
                      <div className="text-xs text-red-700 dark:text-red-300/90 font-medium flex items-start gap-1.5">
                        <Filter className="w-3.5 h-3.5 shrink-0 mt-0.5 opacity-70" />
                        <span>{item.reason}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
