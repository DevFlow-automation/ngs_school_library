'use client';

import React, { useEffect, useState } from 'react';
import { Sparkles, Gift, ShieldCheck, X, Megaphone, ChevronRight } from 'lucide-react';
import { useReadingStore } from '@/store/useReadingStore';

const MODAL_SEEN_STORAGE_KEY = 'ngs_alexandria_migration_modal_seen_v1';
const BANNER_DISMISSED_SESSION_KEY = 'ngs_alexandria_migration_banner_hidden_v1';

export const MigrationAnnouncement: React.FC = () => {
  const { activeBookId, isLoginModalOpen } = useReadingStore();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBannerHidden, setIsBannerHidden] = useState(false);

  useEffect(() => {
    try {
      const seenModal = window.localStorage.getItem(MODAL_SEEN_STORAGE_KEY);
      if (seenModal !== '1') {
        setIsModalOpen(true);
      }
      const hiddenBanner = window.sessionStorage.getItem(BANNER_DISMISSED_SESSION_KEY);
      if (hiddenBanner === '1') {
        setIsBannerHidden(true);
      }
    } catch {
      // Игнорируем ограничения доступа к localStorage/sessionStorage
    }
  }, []);

  const handleCloseModal = () => {
    setIsModalOpen(false);
    try {
      window.localStorage.setItem(MODAL_SEEN_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
  };

  const handleHideBanner = () => {
    setIsBannerHidden(true);
    try {
      window.sessionStorage.setItem(BANNER_DISMISSED_SESSION_KEY, '1');
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCloseModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen]);

  const showModal = isModalOpen && !activeBookId && !isLoginModalOpen;

  return (
    <>
      {!isBannerHidden && (
        <section
          aria-label="Объявление о переезде в Alexandria"
          className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#312E81] via-[#3F51B5] to-[#5B21B6] text-white shadow-lg shadow-indigo-500/20 border border-white/15"
        >
          <div className="pointer-events-none absolute -top-12 -right-12 w-48 h-48 rounded-full bg-amber-300/20 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-14 left-1/4 w-44 h-44 rounded-full bg-indigo-300/20 blur-2xl" />

          <div className="relative px-4 py-3.5 sm:px-6 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-white/15 backdrop-blur-sm border border-white/20 flex items-center justify-center shrink-0">
                <Megaphone className="w-5 h-5 text-amber-300" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-extrabold uppercase tracking-wider">
                    <Sparkles className="w-3 h-3" />
                    Важная новость
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-[10px] font-extrabold">
                    <Gift className="w-3 h-3" />
                    +500 баллов каждому
                  </span>
                </div>
                <p className="text-xs sm:text-sm font-bold leading-snug text-white">
                  Библиотека NGS скоро переедет в <span className="text-amber-300">Alexandria</span>! Не переживайте за свои баллы — они полностью сохранятся, а в честь запуска каждый получит дополнительно <span className="underline decoration-amber-300/80 underline-offset-2">+500 баллов</span>.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
              <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-white text-[#312E81] hover:bg-amber-50 text-xs font-extrabold shadow-sm transition-colors"
              >
                <span>Подробнее</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleHideBanner}
                className="p-2 rounded-full text-white/75 hover:text-white hover:bg-white/10 transition-colors"
                title="Скрыть баннер"
                aria-label="Скрыть баннер"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      )}

      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="alexandria-migration-title"
          onClick={handleCloseModal}
        >
          <div
            className="relative w-full max-w-lg overflow-hidden rounded-[28px] bg-white dark:bg-[#181B22] border border-[#E0E2EC] dark:border-[#2F323D] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Шапка модального окна */}
            <div className="relative px-6 pt-6 pb-5 bg-gradient-to-br from-[#312E81] via-[#3F51B5] to-[#6D28D9] text-white">
              <button
                type="button"
                onClick={handleCloseModal}
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[11px] font-extrabold uppercase tracking-wider mb-3">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Скоро большой переезд</span>
              </div>

              <h2
                id="alexandria-migration-title"
                className="text-xl sm:text-2xl font-extrabold tracking-tight leading-tight"
              >
                Библиотека переезжает в <span className="text-amber-300">Alexandria</span>!
              </h2>
              <p className="mt-1.5 text-xs sm:text-sm text-indigo-100/95 leading-relaxed">
                Друзья, школьная библиотека NGS скоро перейдёт на новую современную платформу.
              </p>
            </div>

            {/* Контент */}
            <div className="p-6 space-y-4">
              <div className="space-y-2.5">
                <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="text-xs sm:text-sm leading-relaxed">
                    <div className="font-extrabold text-[#191C20] dark:text-white">
                      Все ваши баллы полностью сохранятся
                    </div>
                    <p className="text-[#44474F] dark:text-[#C4C7D0] mt-0.5">
                      Можете не переживать за свой прогресс и накопленные баллы — они не пропадут и перейдут вместе с вами.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Gift className="w-5 h-5" />
                  </div>
                  <div className="text-xs sm:text-sm leading-relaxed">
                    <div className="font-extrabold text-[#191C20] dark:text-white">
                      Подарок +500 баллов каждому читателю
                    </div>
                    <p className="text-[#44474F] dark:text-[#C4C7D0] mt-0.5">
                      В честь переезда и запуска Alexandria каждый пользователь получит дополнительно по <strong>500 бонусных баллов</strong>!
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-xs text-[#74777F] dark:text-[#90939C] leading-relaxed">
                Продолжайте читать в обычном режиме — мы заранее сообщим точную дату запуска и ссылку на Alexandria.
              </p>

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-[#3F51B5] hover:bg-[#303F9F] text-white text-sm font-extrabold shadow-md shadow-indigo-500/20 transition-colors"
                >
                  Отлично, понятно!
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
