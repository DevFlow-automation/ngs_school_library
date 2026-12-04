'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { BookOpen, Search, Moon, Sun, X, User, LogOut, Bell } from 'lucide-react';
import { useReadingStore } from '@/store/useReadingStore';
import { calculateStudentPoints, getAgeGroup, getFrameRewardById } from '@/lib/gamification';
import { getCachedBookById } from '@/lib/booksService';
import { AVATAR_RARITY_META, getAvatarById, resolveEffectiveAvatarId } from '@/lib/avatars';
import { StudentAvatar } from '@/components/StudentAvatar';

export const Header: React.FC = () => {
  const { 
    searchQuery, setSearchQuery, setActiveTab, 
    student, isLoginModalOpen, setLoginModalOpen, 
    loginStudent, logoutStudent, syncFromSupabase,
    unreadMessagesCount, fetchUnreadMessagesCount,
    readingProgress, bonusPoints, equippedFrameId, equippedAvatarId
  } = useReadingStore();
  
  const [isDark, setIsDark] = useState(false);
  const [fullName, setFullName] = useState('');
  const [gradeClass, setGradeClass] = useState('10 «А»');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (student?.id) {
      syncFromSupabase();
      fetchUnreadMessagesCount();
    }
  }, [student?.id, syncFromSupabase, fetchUnreadMessagesCount]);

  const toggleDark = () => {
    setIsDark(!isDark);
    document.documentElement.classList.toggle('dark');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !gradeClass.trim()) return;
    setIsSubmitting(true);
    try {
      await loginStudent(fullName, gradeClass);
      setFullName('');
    } catch {
      alert('Ошибка входа. Проверьте подключение к базе.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const pointsSummary = useMemo(() => {
    if (!student) return null;
    return calculateStudentPoints(
      Object.entries(readingProgress).map(([bookId, p]) => {
        const bookMeta = getCachedBookById(bookId);
        return {
          progressPercent: p.percent || 0,
          readingSeconds: p.readingSeconds || 0,
          pagesTurned: p.pagesTurned || 0,
          fastTurnsCount: p.fastTurnsCount || 0,
          avgSecondsPerPage: p.avgSecondsPerPage || 0,
          minSecondsPerPage: p.minSecondsPerPage ?? null,
          currentChapter: p.chapterIndex ?? null,
          currentPage: p.pageIndex ?? null,
          totalBookPages: bookMeta?.totalPages ?? null,
          totalBookChapters: bookMeta?.totalChapters ?? null,
        };
      }),
      student.gradeClass,
      bonusPoints
    );
  }, [student, readingProgress, bonusPoints]);

  const activeFrame = useMemo(() => {
    const reward = getFrameRewardById(equippedFrameId);
    if (!reward || !pointsSummary || pointsSummary.totalPoints < reward.requiredPoints) return null;
    return reward.frameStyle || null;
  }, [equippedFrameId, pointsSummary]);

  const effectiveAvatar = useMemo(() => {
    const ageGroup = getAgeGroup(student?.gradeClass);
    const effectiveId = resolveEffectiveAvatarId(
      equippedAvatarId,
      pointsSummary?.totalPoints || 0,
      ageGroup
    );
    return getAvatarById(effectiveId, ageGroup);
  }, [equippedAvatarId, pointsSummary, student?.gradeClass]);

  return (
    <>
      <header className="sticky top-0 z-40 bg-[#F8F9FE]/85 dark:bg-[#111318]/85 backdrop-blur-md border-b border-[#E0E2EC]/60 dark:border-[#44474F]/40 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-2 sm:gap-4">
          
          <Link href="/" className="flex items-center gap-2.5 sm:gap-3 cursor-pointer select-none min-w-0" onClick={() => setActiveTab('all')}>
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl sm:rounded-[20px] bg-gradient-to-tr from-[#3F51B5] via-[#5C6BC0] to-[#8C9EFF] flex items-center justify-center text-white shadow-md shadow-indigo-500/20 shrink-0">
              <BookOpen className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-lg sm:text-xl tracking-tight text-[#191C20] dark:text-[#E2E2E9] truncate">
                  <span className="text-[#3F51B5] dark:text-[#A5B4FC]">NGS</span> Библиотека
                </h1>
                <span className="hidden sm:inline-block px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider bg-[#E0E0FF] text-[#00105C] dark:bg-[#283593] dark:text-[#C5CAE9] rounded-full">
                  Медиатека
                </span>
              </div>
              <p className="hidden sm:block text-xs text-[#74777F] dark:text-[#C4C7D0] font-medium">Школьная электронная читальня</p>
            </div>
          </Link>

          {/* Поиск на ПК */}
          <div className="hidden md:flex flex-1 max-w-md mx-6">
            <div className="w-full flex items-center gap-3 bg-[#EEF0FA] dark:bg-[#22252D] rounded-full px-5 py-2.5 focus-within:ring-2 focus-within:ring-[#3F51B5] focus-within:bg-white dark:focus-within:bg-[#1E2028] transition-all shadow-inner">
              <Search className="w-5 h-5 text-[#74777F]" />
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск по автору, книге..." 
                className="bg-transparent border-none outline-none text-sm w-full placeholder-[#74777F] text-[#191C20] dark:text-[#E2E2E9]"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="text-[#74777F] hover:text-black dark:hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button 
              onClick={toggleDark}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-[#44474F] dark:text-[#C4C7D0] hover:bg-[#E0E2EC]/50 dark:hover:bg-[#282B33] transition-colors"
              title="Переключить тему"
            >
              {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            {student ? (
              <div className="flex items-center gap-1.5 sm:gap-2 pl-2 border-l border-[#E0E2EC] dark:border-[#44474F]/40">
                <Link
                  href="/profile"
                  className="flex items-center gap-2 px-2 py-1 rounded-2xl hover:bg-[#EEF0FA] dark:hover:bg-[#22252D] transition-colors group"
                  title="Открыть мой профиль и сообщения"
                >
                  <div className="relative">
                    <StudentAvatar
                      avatarId={effectiveAvatar.id}
                      size={40}
                      className={
                        activeFrame
                          ? activeFrame.ringClass
                          : AVATAR_RARITY_META[effectiveAvatar.rarity].ringClass
                      }
                    />
                    {activeFrame && (
                      <span
                        className="absolute -bottom-1 -left-1 w-4 h-4 rounded-full bg-white dark:bg-[#1C1F26] shadow text-[10px] flex items-center justify-center"
                        title={activeFrame.badgeText}
                      >
                        {activeFrame.badgeIcon}
                      </span>
                    )}
                    {unreadMessagesCount > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white dark:ring-[#111318]">
                        {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
                      </span>
                    )}
                  </div>
                  <div className="hidden sm:block text-left text-xs leading-tight">
                    <div className="font-bold text-[#191C20] dark:text-[#E2E2E9] group-hover:text-[#3F51B5] dark:group-hover:text-[#A5B4FC] transition-colors flex items-center gap-1.5">
                      <span>{student.fullName}</span>
                      {pointsSummary && (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-mono font-extrabold">
                          ⭐ {pointsSummary.totalPoints}
                        </span>
                      )}
                    </div>
                    <div className="text-[#74777F] dark:text-[#90939C] flex items-center gap-1.5">
                      <span>{student.gradeClass} класс</span>
                      <span className="text-[#3F51B5] dark:text-[#A5B4FC] font-semibold">• Профиль</span>
                    </div>
                  </div>
                  {unreadMessagesCount > 0 && (
                    <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-300 text-[10px] font-bold">
                      <Bell className="w-3 h-3" />
                      {unreadMessagesCount}
                    </span>
                  )}
                </Link>
                <button
                  onClick={logoutStudent}
                  className="p-2 rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                  title="Сменить ученика"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setLoginModalOpen(true)}
                className="px-3.5 sm:px-4 py-2 rounded-full bg-[#3F51B5] hover:bg-[#303F9F] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
              >
                <User className="w-4 h-4" />
                <span className="hidden sm:inline">Войти ученику</span>
                <span className="sm:hidden">Войти</span>
              </button>
            )}
          </div>

        </div>

        {/* Поиск на мобильных устройствах */}
        <div className="md:hidden px-4 pb-3">
          <div className="w-full flex items-center gap-2.5 bg-[#EEF0FA] dark:bg-[#22252D] rounded-full px-4 py-2">
            <Search className="w-4 h-4 text-[#74777F]" />
            <input 
              type="text" 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по автору или книге..." 
              className="bg-transparent border-none outline-none text-xs w-full placeholder-[#74777F] text-[#191C20] dark:text-[#E2E2E9]"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="text-[#74777F]">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Модальное окно входа ученика */}
      {isLoginModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1C1F26] w-full max-w-sm rounded-[28px] p-6 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-lg">Вход в читальный зал</h3>
              <button onClick={() => setLoginModalOpen(false)} className="p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-gray-500">
              Представьтесь, чтобы сохранять закладки на «Мою полку» и запоминать страницу, на которой вы остановились.
            </p>
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-gray-500">Имя и Фамилия</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Например: Алишер Каримов"
                  className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-gray-500">Класс</label>
                <input
                  type="text"
                  required
                  value={gradeClass}
                  onChange={(e) => setGradeClass(e.target.value)}
                  placeholder="Например: 10 «А»"
                  className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3 rounded-2xl bg-[#3F51B5] hover:bg-[#303F9F] text-white font-bold text-sm shadow-md"
              >
                {isSubmitting ? 'Вход...' : 'Продолжить чтение'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
