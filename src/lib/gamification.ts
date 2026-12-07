import type { ReaderTheme } from '../types/book';
import {
  evaluateBookCompletion,
  evaluateReadingPace,
  type ReadingMetricsSnapshot,
} from './readingMetrics';

export type AgeGroup = 'junior' | 'middle' | 'senior';
export type RewardCategory = 'frame' | 'theme' | 'perk';
export type ProgressionStage = 1 | 2 | 3;

export const PROGRESSION_STAGES: readonly ProgressionStage[] = [1, 2, 3] as const;

export interface StageMeta {
  stage: ProgressionStage;
  roman: 'I' | 'II' | 'III';
  shortLabel: string;
  title: string;
  subtitle: string;
  icon: string;
  badgeClass: string;
  headerBgClass: string;
  accentBarClass: string;
}

export const STAGE_META: Record<ProgressionStage, StageMeta> = {
  1: {
    stage: 1,
    roman: 'I',
    shortLabel: 'I этап',
    title: 'I этап — Путь читателя',
    subtitle: 'Базовые звания, первые стили, темы читалки и аватарки',
    icon: '📘',
    badgeClass:
      'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200 border-indigo-200/80 dark:border-indigo-800/70',
    headerBgClass:
      'bg-gradient-to-r from-indigo-50/90 via-blue-50/70 to-white dark:from-indigo-950/35 dark:via-slate-900/50 dark:to-[#1C1F26] border-indigo-200/70 dark:border-indigo-800/50',
    accentBarClass: 'bg-gradient-to-r from-indigo-500 to-sky-500',
  },
  2: {
    stage: 2,
    roman: 'II',
    shortLabel: 'II этап',
    title: 'II этап — Мастерство и упорство',
    subtitle: 'Повышенная сложность для тех, кто читает регулярно и много',
    icon: '⚔️',
    badgeClass:
      'bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-200 border-purple-200/80 dark:border-purple-800/70',
    headerBgClass:
      'bg-gradient-to-r from-purple-50/90 via-fuchsia-50/60 to-white dark:from-purple-950/35 dark:via-fuchsia-950/20 dark:to-[#1C1F26] border-purple-200/70 dark:border-purple-800/50',
    accentBarClass: 'bg-gradient-to-r from-purple-500 via-fuchsia-500 to-rose-500',
  },
  3: {
    stage: 3,
    roman: 'III',
    shortLabel: 'III этап',
    title: 'III этап — Зал Легенд',
    subtitle: 'Высшая лига: чтобы добраться до Легенды, придётся по-настоящему попотеть',
    icon: '👑',
    badgeClass:
      'bg-gradient-to-r from-amber-300 via-yellow-200 to-emerald-200 text-amber-950 dark:from-amber-500/30 dark:via-yellow-500/25 dark:to-emerald-500/30 dark:text-amber-200 border-amber-300/90 dark:border-amber-600/60',
    headerBgClass:
      'bg-gradient-to-r from-amber-50/90 via-emerald-50/60 to-white dark:from-amber-950/30 dark:via-emerald-950/25 dark:to-[#1C1F26] border-amber-300/80 dark:border-amber-700/50',
    accentBarClass: 'bg-gradient-to-r from-amber-400 via-yellow-400 to-emerald-500',
  },
};

export interface RankTier {
  level: number;
  stage: ProgressionStage;
  title: string;
  icon: string;
  minPoints: number;
}

export interface FrameVisualStyle {
  ringClass: string;
  avatarBg: string;
  bannerGradient: string;
  badgeIcon: string;
  badgeText: string;
}

export interface UnlockableReward {
  id: string;
  stage: ProgressionStage;
  category: RewardCategory;
  title: string;
  description: string;
  icon: string;
  requiredPoints: number;
  themeValue?: ReaderTheme;
  themePreviewBg?: string;
  themePreviewText?: string;
  frameStyle?: FrameVisualStyle;
  perkType?: 'certificate' | 'curator';
}

export interface PointsBreakdown {
  totalPoints: number;
  timePoints: number;
  honestPagePoints: number;
  completionPoints: number;
  bonusPoints: number;
  totalReadingSeconds: number;
  honestPagesCount: number;
  fastPagesIgnored: number;
  honestCompletedBooks: number;
  suspiciousBooksCount: number;
  completionBonusPerBook: number;
}

export interface RankProgress {
  current: RankTier;
  next: RankTier | null;
  progressPercent: number;
  pointsToNext: number;
}

export function parseStudentGrade(gradeClass?: string | null): number {
  const match = String(gradeClass || '').match(/\d{1,2}/);
  if (!match) return 8;
  const num = parseInt(match[0], 10);
  if (Number.isNaN(num)) return 8;
  return Math.max(1, Math.min(11, num));
}

export function getAgeGroup(gradeClass?: string | null): AgeGroup {
  const grade = parseStudentGrade(gradeClass);
  if (grade <= 6) return 'junior';
  if (grade <= 9) return 'middle';
  return 'senior';
}

export function getAgeGroupMeta(ageGroup: AgeGroup): {
  label: string;
  subtitle: string;
  completionBonus: number;
} {
  if (ageGroup === 'junior') {
    return {
      label: '1–6 классы',
      subtitle: 'Приключенческая лига читателей',
      completionBonus: 50,
    };
  }
  if (ageGroup === 'middle') {
    return {
      label: '7–9 классы',
      subtitle: 'Лига исследователей и библиофилов',
      completionBonus: 60,
    };
  }
  return {
    label: '10–11 классы',
    subtitle: 'Академическая лига старшеклассников',
    completionBonus: 75,
  };
}

const RANKS_BY_AGE: Record<AgeGroup, RankTier[]> = {
  junior: [
    // I этап — Путь читателя
    { level: 1, stage: 1, title: 'Новичок-читатель', icon: '🌱', minPoints: 0 },
    { level: 2, stage: 1, title: 'Искатель историй', icon: '🧭', minPoints: 50 },
    { level: 3, stage: 1, title: 'Хранитель сказок', icon: '🦊', minPoints: 150 },
    { level: 4, stage: 1, title: 'Повелитель книг', icon: '🐉', minPoints: 300 },
    { level: 5, stage: 1, title: 'Чемпион чтения', icon: '🏅', minPoints: 500 },
    // II этап — Мастерство и упорство
    { level: 6, stage: 2, title: 'Мастер приключений', icon: '⚔️', minPoints: 1200 },
    { level: 7, stage: 2, title: 'Рыцарь библиотеки', icon: '🛡️', minPoints: 2200 },
    { level: 8, stage: 2, title: 'Архимаг страниц', icon: '🔮', minPoints: 3500 },
    { level: 9, stage: 2, title: 'Хранитель хроник', icon: '🦅', minPoints: 5000 },
    // III этап — Зал Легенд
    { level: 10, stage: 3, title: 'Герой Александрии', icon: '🌟', minPoints: 7500 },
    { level: 11, stage: 3, title: 'Мифический мудрец', icon: '🔥', minPoints: 11000 },
    { level: 12, stage: 3, title: 'Легенда библиотеки', icon: '👑', minPoints: 15000 },
  ],
  middle: [
    // I этап — Путь читателя
    { level: 1, stage: 1, title: 'Читатель', icon: '📖', minPoints: 0 },
    { level: 2, stage: 1, title: 'Исследователь', icon: '⚡', minPoints: 60 },
    { level: 3, stage: 1, title: 'Библиофил', icon: '🔥', minPoints: 180 },
    { level: 4, stage: 1, title: 'Мастер слова', icon: '💎', minPoints: 350 },
    { level: 5, stage: 1, title: 'Наставник чтения', icon: '🏅', minPoints: 600 },
    // II этап — Мастерство и упорство
    { level: 6, stage: 2, title: 'Хроникёр NGS', icon: '📜', minPoints: 1400 },
    { level: 7, stage: 2, title: 'Стратег знаний', icon: '⚔️', minPoints: 2500 },
    { level: 8, stage: 2, title: 'Архитектор смыслов', icon: '🌌', minPoints: 3900 },
    { level: 9, stage: 2, title: 'Грандмастер NGS', icon: '🏆', minPoints: 5500 },
    // III этап — Зал Легенд
    { level: 10, stage: 3, title: 'Титан литературы', icon: '🌠', minPoints: 8000 },
    { level: 11, stage: 3, title: 'Хранитель Александрии', icon: '🔱', minPoints: 11500 },
    { level: 12, stage: 3, title: 'Легенда библиотеки', icon: '👑', minPoints: 15000 },
  ],
  senior: [
    // I этап — Путь читателя
    { level: 1, stage: 1, title: 'Абитуриент', icon: '📚', minPoints: 0 },
    { level: 2, stage: 1, title: 'Эссеист', icon: '🖋️', minPoints: 80 },
    { level: 3, stage: 1, title: 'Эрудит', icon: '🏛️', minPoints: 220 },
    { level: 4, stage: 1, title: 'Лауреат NGS', icon: '🎖️', minPoints: 420 },
    { level: 5, stage: 1, title: 'Стипендиат NGS', icon: '🏅', minPoints: 700 },
    // II этап — Мастерство и упорство
    { level: 6, stage: 2, title: 'Почётный академик', icon: '🎓', minPoints: 1600 },
    { level: 7, stage: 2, title: 'Философ слова', icon: '⚖️', minPoints: 2800 },
    { level: 8, stage: 2, title: 'Магистр литературы', icon: '🔮', minPoints: 4300 },
    { level: 9, stage: 2, title: 'Декан библиотеки', icon: '🏛️', minPoints: 6000 },
    // III этап — Зал Легенд
    { level: 10, stage: 3, title: 'Сенатор Александрии', icon: '🌠', minPoints: 8500 },
    { level: 11, stage: 3, title: 'Бессмертный классик', icon: '🔱', minPoints: 12000 },
    { level: 12, stage: 3, title: 'Легенда библиотеки', icon: '👑', minPoints: 15000 },
  ],
};

const REWARDS_BY_AGE: Record<AgeGroup, UnlockableReward[]> = {
  junior: [
    // === I ЭТАП ===
    {
      id: 'jr_frame_star',
      stage: 1,
      category: 'frame',
      title: 'Звёздный искатель',
      description: 'Золотая звёздная рамка аватара и яркая обложка профиля',
      icon: '✨',
      requiredPoints: 50,
      frameStyle: {
        ringClass: 'ring-2 ring-amber-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)',
        bannerGradient: 'linear-gradient(135deg, #78350F 0%, #B45309 50%, #F59E0B 100%)',
        badgeIcon: '✨',
        badgeText: 'Звёздный искатель',
      },
    },
    {
      id: 'jr_theme_ocean',
      stage: 1,
      category: 'theme',
      title: 'Тема «Морская лагуна»',
      description: 'Свежая морская тема для комфортного чтения книг',
      icon: '🌊',
      requiredPoints: 100,
      themeValue: 'ocean',
      themePreviewBg: '#EEF7FB',
      themePreviewText: '#133142',
    },
    {
      id: 'jr_frame_dragon',
      stage: 1,
      category: 'frame',
      title: 'Дракон знаний',
      description: 'Изумрудная рамка аватара со значком дракона и обложка',
      icon: '🐉',
      requiredPoints: 150,
      frameStyle: {
        ringClass: 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #059669 0%, #0D9488 100%)',
        bannerGradient: 'linear-gradient(135deg, #064E3B 0%, #047857 50%, #10B981 100%)',
        badgeIcon: '🐉',
        badgeText: 'Дракон знаний',
      },
    },
    {
      id: 'jr_perk_curator',
      stage: 1,
      category: 'perk',
      title: 'Выбор «Книги недели»',
      description: 'Право предложить любимую книгу библиотекарю в раздел «Книга недели»',
      icon: '🎟️',
      requiredPoints: 200,
      perkType: 'curator',
    },
    {
      id: 'jr_theme_starry',
      stage: 1,
      category: 'theme',
      title: 'Тема «Звёздная ночь»',
      description: 'Тёмная космическая тема читалки для вечернего чтения',
      icon: '🌌',
      requiredPoints: 250,
      themeValue: 'starry',
      themePreviewBg: '#13162B',
      themePreviewText: '#E3E7FF',
    },
    {
      id: 'jr_frame_space',
      stage: 1,
      category: 'frame',
      title: 'Космонавт чтения',
      description: 'Неоновая галактическая рамка аватара и звёздная шапка профиля',
      icon: '🚀',
      requiredPoints: 300,
      frameStyle: {
        ringClass: 'ring-2 ring-violet-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #6366F1 0%, #9333EA 50%, #06B6D4 100%)',
        bannerGradient: 'linear-gradient(135deg, #1E1B4B 0%, #4C1D95 55%, #0E7490 100%)',
        badgeIcon: '🚀',
        badgeText: 'Космонавт чтения',
      },
    },
    {
      id: 'jr_perk_cert',
      stage: 1,
      category: 'perk',
      title: 'Грамота «Лучший читатель»',
      description: 'Именная электронная грамота с твоими достижениями (можно распечатать)',
      icon: '🏅',
      requiredPoints: 400,
      perkType: 'certificate',
    },
    {
      id: 'jr_frame_crown',
      stage: 1,
      category: 'frame',
      title: 'Корона сказок',
      description: 'Королевский золотой стиль профиля для чемпиона I этапа',
      icon: '👑',
      requiredPoints: 500,
      frameStyle: {
        ringClass: 'ring-2 ring-yellow-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #EAB308 0%, #EA580C 100%)',
        bannerGradient: 'linear-gradient(135deg, #451A03 0%, #9A3412 50%, #D97706 100%)',
        badgeIcon: '👑',
        badgeText: 'Корона сказок',
      },
    },

    // === II ЭТАП ===
    {
      id: 'jr_s2_frame_aurora',
      stage: 2,
      category: 'frame',
      title: 'Северное сияние',
      description: 'Мерцающий бирюзово-фиолетовый стиль профиля II этапа',
      icon: '❄️',
      requiredPoints: 1000,
      frameStyle: {
        ringClass: 'ring-2 ring-cyan-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #0891B2 0%, #10B981 55%, #6366F1 100%)',
        bannerGradient: 'linear-gradient(135deg, #042F2E 0%, #0E7490 50%, #3730A3 100%)',
        badgeIcon: '❄️',
        badgeText: 'Северное сияние',
      },
    },
    {
      id: 'jr_s2_theme_aurora',
      stage: 2,
      category: 'theme',
      title: 'Тема «Северное сияние»',
      description: 'Спокойная глубокая изумрудно-ледяная палитра для долгого чтения',
      icon: '🌌',
      requiredPoints: 1600,
      themeValue: 'aurora',
      themePreviewBg: '#0B1D26',
      themePreviewText: '#DCF5F2',
    },
    {
      id: 'jr_s2_frame_phoenix',
      stage: 2,
      category: 'frame',
      title: 'Пламя Феникса',
      description: 'Огненно-золотая рамка и горящая обложка для неутомимого читателя',
      icon: '🔥',
      requiredPoints: 2400,
      frameStyle: {
        ringClass: 'ring-2 ring-orange-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #DC2626 0%, #F97316 55%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #450A0A 0%, #B91C1C 50%, #EA580C 100%)',
        badgeIcon: '🔥',
        badgeText: 'Пламя Феникса',
      },
    },
    {
      id: 'jr_s2_perk_honor',
      stage: 2,
      category: 'perk',
      title: 'Почётный читатель II этапа',
      description: 'Особый статус в библиотеке и право предложить подборку книг месяца',
      icon: '🌟',
      requiredPoints: 3200,
      perkType: 'curator',
    },
    {
      id: 'jr_s2_theme_crimson',
      stage: 2,
      category: 'theme',
      title: 'Тема «Королевский рубин»',
      description: 'Тёплая бархатная тёмно-рубиновая тема читалки с мягким контрастом',
      icon: '🍷',
      requiredPoints: 4100,
      themeValue: 'crimson',
      themePreviewBg: '#1C0E14',
      themePreviewText: '#F7E8EC',
    },
    {
      id: 'jr_s2_frame_eclipse',
      stage: 2,
      category: 'frame',
      title: 'Лунное затмение',
      description: 'Редкий сапфирово-золотой стиль мастера II этапа',
      icon: '🌒',
      requiredPoints: 5000,
      frameStyle: {
        ringClass: 'ring-2 ring-indigo-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_14px_rgba(129,140,248,0.6)]',
        avatarBg: 'linear-gradient(135deg, #0F172A 0%, #312E81 55%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #020617 0%, #1E1B4B 55%, #78350F 100%)',
        badgeIcon: '🌒',
        badgeText: 'Лунное затмение',
      },
    },

    // === III ЭТАП — ЗАЛ ЛЕГЕНД ===
    {
      id: 'jr_s3_frame_celestial',
      stage: 3,
      category: 'frame',
      title: 'Звёздный трон',
      description: 'Небесно-золотой стиль профиля для покорителей III этапа',
      icon: '🌠',
      requiredPoints: 6500,
      frameStyle: {
        ringClass: 'ring-2 ring-sky-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_16px_rgba(56,189,248,0.65)]',
        avatarBg: 'linear-gradient(135deg, #0369A1 0%, #4F46E5 50%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #0C4A6E 0%, #312E81 55%, #B45309 100%)',
        badgeIcon: '🌠',
        badgeText: 'Звёздный трон',
      },
    },
    {
      id: 'jr_s3_theme_parchment',
      stage: 3,
      category: 'theme',
      title: 'Тема «Свиток Александрии»',
      description: 'Античный золотистый пергамент — коллекционная светлая тема III этапа',
      icon: '📜',
      requiredPoints: 8000,
      themeValue: 'parchment',
      themePreviewBg: '#F5ECD7',
      themePreviewText: '#2B1F14',
    },
    {
      id: 'jr_s3_frame_amethyst',
      stage: 3,
      category: 'frame',
      title: 'Аметистовый владыка',
      description: 'Сияющий королевский пурпурно-золотой стиль профиля',
      icon: '🔮',
      requiredPoints: 9500,
      frameStyle: {
        ringClass: 'ring-2 ring-fuchsia-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_16px_rgba(232,121,249,0.65)]',
        avatarBg: 'linear-gradient(135deg, #581C87 0%, #A855F7 50%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #2E1065 0%, #7E22CE 55%, #A16207 100%)',
        badgeIcon: '🔮',
        badgeText: 'Аметистовый владыка',
      },
    },
    {
      id: 'jr_s3_perk_legend_cert',
      stage: 3,
      category: 'perk',
      title: 'Диплом Легенды NGS',
      description: 'Высший именной диплом Зала Легенд с твоими рекордами чтения',
      icon: '🏆',
      requiredPoints: 11500,
      perkType: 'certificate',
    },
    {
      id: 'jr_s3_theme_emerald',
      stage: 3,
      category: 'theme',
      title: 'Тема «Нефритовая легенда»',
      description: 'Мифическая глубокая нефритовая тема для истинных легенд чтения',
      icon: '💚',
      requiredPoints: 13200,
      themeValue: 'emerald_legend',
      themePreviewBg: '#071A15',
      themePreviewText: '#D7F5EA',
    },
    {
      id: 'jr_s3_frame_legend',
      stage: 3,
      category: 'frame',
      title: 'Аура Легенды',
      description: 'Высший нефритово-золотой стиль Зала Легенд — вершина III этапа',
      icon: '👑',
      requiredPoints: 15000,
      frameStyle: {
        ringClass: 'ring-2 ring-emerald-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_20px_rgba(16,185,129,0.85)]',
        avatarBg: 'linear-gradient(135deg, #065F46 0%, #10B981 45%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #022C22 0%, #047857 48%, #B45309 100%)',
        badgeIcon: '👑',
        badgeText: 'Аура Легенды',
      },
    },
  ],

  middle: [
    // === I ЭТАП ===
    {
      id: 'md_frame_neon',
      stage: 1,
      category: 'frame',
      title: 'Неон Индиго',
      description: 'Неоновая рамка аватара и градиентная шапка профиля',
      icon: '⚡',
      requiredPoints: 60,
      frameStyle: {
        ringClass: 'ring-2 ring-cyan-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #2563EB 0%, #06B6D4 100%)',
        bannerGradient: 'linear-gradient(135deg, #0F172A 0%, #1D4ED8 55%, #0891B2 100%)',
        badgeIcon: '⚡',
        badgeText: 'Неон Индиго',
      },
    },
    {
      id: 'md_theme_coffee',
      stage: 1,
      category: 'theme',
      title: 'Тема «Кофейный винтаж»',
      description: 'Тёплая атмосферная палитра читалки в стиле книжной кофейни',
      icon: '☕',
      requiredPoints: 120,
      themeValue: 'coffee',
      themePreviewBg: '#EFE5D5',
      themePreviewText: '#3B2818',
    },
    {
      id: 'md_frame_cyber',
      stage: 1,
      category: 'frame',
      title: 'Кибер-огонь',
      description: 'Контрастный рубиново-янтарный стиль профиля и значок огня',
      icon: '🔥',
      requiredPoints: 180,
      frameStyle: {
        ringClass: 'ring-2 ring-rose-500 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #E11D48 0%, #F97316 100%)',
        bannerGradient: 'linear-gradient(135deg, #4C0519 0%, #BE123C 55%, #EA580C 100%)',
        badgeIcon: '🔥',
        badgeText: 'Кибер-огонь',
      },
    },
    {
      id: 'md_perk_curator',
      stage: 1,
      category: 'perk',
      title: 'Рекомендация недели',
      description: 'Право предложить новую книгу в каталог или в блок «Книга недели»',
      icon: '🎯',
      requiredPoints: 250,
      perkType: 'curator',
    },
    {
      id: 'md_theme_starry',
      stage: 1,
      category: 'theme',
      title: 'Тема «Кибер-ночь»',
      description: 'Глубокая ночная индиго-тема для чтения без усталости глаз',
      icon: '🌌',
      requiredPoints: 280,
      themeValue: 'starry',
      themePreviewBg: '#13162B',
      themePreviewText: '#E3E7FF',
    },
    {
      id: 'md_frame_galaxy',
      stage: 1,
      category: 'frame',
      title: 'Галактика',
      description: 'Премиальный космический градиент профиля и рамка аватара',
      icon: '🌌',
      requiredPoints: 350,
      frameStyle: {
        ringClass: 'ring-2 ring-purple-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #4F46E5 0%, #9333EA 50%, #EC4899 100%)',
        bannerGradient: 'linear-gradient(135deg, #0F172A 0%, #4C1D95 50%, #831843 100%)',
        badgeIcon: '🌌',
        badgeText: 'Галактика',
      },
    },
    {
      id: 'md_perk_cert',
      stage: 1,
      category: 'perk',
      title: 'Сертификат «Топ-читатель»',
      description: 'Именной сертификат достижений с часами чтения и списком книг',
      icon: '📜',
      requiredPoints: 500,
      perkType: 'certificate',
    },
    {
      id: 'md_frame_platinum',
      stage: 1,
      category: 'frame',
      title: 'Платина NGS',
      description: 'Эксклюзивный изумрудно-платиновый стиль лидера I этапа',
      icon: '💎',
      requiredPoints: 600,
      frameStyle: {
        ringClass: 'ring-2 ring-teal-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #0F766E 0%, #10B981 50%, #38BDF8 100%)',
        bannerGradient: 'linear-gradient(135deg, #042F2E 0%, #0F766E 50%, #0369A1 100%)',
        badgeIcon: '💎',
        badgeText: 'Платина NGS',
      },
    },

    // === II ЭТАП ===
    {
      id: 'md_s2_frame_aurora',
      stage: 2,
      category: 'frame',
      title: 'Неон Аврора',
      description: 'Холодное неоновое сияние и глубокий градиент II этапа',
      icon: '❄️',
      requiredPoints: 1200,
      frameStyle: {
        ringClass: 'ring-2 ring-cyan-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #0891B2 0%, #10B981 55%, #6366F1 100%)',
        bannerGradient: 'linear-gradient(135deg, #042F2E 0%, #0E7490 50%, #3730A3 100%)',
        badgeIcon: '❄️',
        badgeText: 'Неон Аврора',
      },
    },
    {
      id: 'md_s2_theme_aurora',
      stage: 2,
      category: 'theme',
      title: 'Тема «Северное сияние»',
      description: 'Глубокая изумрудно-бирюзовая тема читалки для длинных сессий',
      icon: '🌌',
      requiredPoints: 1900,
      themeValue: 'aurora',
      themePreviewBg: '#0B1D26',
      themePreviewText: '#DCF5F2',
    },
    {
      id: 'md_s2_frame_titan',
      stage: 2,
      category: 'frame',
      title: 'Алый титан',
      description: 'Дерзкий багрово-золотой стиль профиля для лидеров рейтинга',
      icon: '🔥',
      requiredPoints: 2800,
      frameStyle: {
        ringClass: 'ring-2 ring-orange-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #991B1B 0%, #EF4444 50%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #450A0A 0%, #991B1B 50%, #B45309 100%)',
        badgeIcon: '🔥',
        badgeText: 'Алый титан',
      },
    },
    {
      id: 'md_s2_perk_honor',
      stage: 2,
      category: 'perk',
      title: 'Эксперт каталога II этапа',
      description: 'Право предложить подборку месяца и попасть на доску почёта',
      icon: '🌟',
      requiredPoints: 3700,
      perkType: 'curator',
    },
    {
      id: 'md_s2_theme_crimson',
      stage: 2,
      category: 'theme',
      title: 'Тема «Королевский рубин»',
      description: 'Тёмная рубиновая палитра с бархатным контрастом для вечера',
      icon: '🍷',
      requiredPoints: 4600,
      themeValue: 'crimson',
      themePreviewBg: '#1C0E14',
      themePreviewText: '#F7E8EC',
    },
    {
      id: 'md_s2_frame_quantum',
      stage: 2,
      category: 'frame',
      title: 'Квантовый шторм',
      description: 'Премиальный сапфирово-янтарный стиль грандмастера II этапа',
      icon: '⚡',
      requiredPoints: 5500,
      frameStyle: {
        ringClass: 'ring-2 ring-indigo-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_14px_rgba(129,140,248,0.6)]',
        avatarBg: 'linear-gradient(135deg, #0F172A 0%, #312E81 55%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #020617 0%, #1E1B4B 55%, #78350F 100%)',
        badgeIcon: '⚡',
        badgeText: 'Квантовый шторм',
      },
    },

    // === III ЭТАП — ЗАЛ ЛЕГЕНД ===
    {
      id: 'md_s3_frame_supernova',
      stage: 3,
      category: 'frame',
      title: 'Сверхновая',
      description: 'Космический сапфирово-золотой стиль для героев III этапа',
      icon: '🌠',
      requiredPoints: 7000,
      frameStyle: {
        ringClass: 'ring-2 ring-sky-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_16px_rgba(56,189,248,0.65)]',
        avatarBg: 'linear-gradient(135deg, #0369A1 0%, #4F46E5 50%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #0C4A6E 0%, #312E81 55%, #B45309 100%)',
        badgeIcon: '🌠',
        badgeText: 'Сверхновая',
      },
    },
    {
      id: 'md_s3_theme_parchment',
      stage: 3,
      category: 'theme',
      title: 'Тема «Свиток Александрии»',
      description: 'Благородный золотистый пергамент — коллекционная тема III этапа',
      icon: '📜',
      requiredPoints: 8500,
      themeValue: 'parchment',
      themePreviewBg: '#F5ECD7',
      themePreviewText: '#2B1F14',
    },
    {
      id: 'md_s3_frame_astral',
      stage: 3,
      category: 'frame',
      title: 'Астральный владыка',
      description: 'Пурпурно-золотая аура для сильнейших читателей школы',
      icon: '🔮',
      requiredPoints: 10000,
      frameStyle: {
        ringClass: 'ring-2 ring-fuchsia-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_16px_rgba(232,121,249,0.65)]',
        avatarBg: 'linear-gradient(135deg, #581C87 0%, #A855F7 50%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #2E1065 0%, #7E22CE 55%, #A16207 100%)',
        badgeIcon: '🔮',
        badgeText: 'Астральный владыка',
      },
    },
    {
      id: 'md_s3_perk_legend_cert',
      stage: 3,
      category: 'perk',
      title: 'Диплом Легенды NGS',
      description: 'Высший именной диплом Зала Легенд с печатью библиотеки',
      icon: '🏆',
      requiredPoints: 11800,
      perkType: 'certificate',
    },
    {
      id: 'md_s3_theme_emerald',
      stage: 3,
      category: 'theme',
      title: 'Тема «Нефритовая легенда»',
      description: 'Мифическая нефритовая палитра для избранных читателей III этапа',
      icon: '💚',
      requiredPoints: 13500,
      themeValue: 'emerald_legend',
      themePreviewBg: '#071A15',
      themePreviewText: '#D7F5EA',
    },
    {
      id: 'md_s3_frame_legend',
      stage: 3,
      category: 'frame',
      title: 'Аура Легенды',
      description: 'Высший нефритово-золотой стиль Зала Легенд — вершина III этапа',
      icon: '👑',
      requiredPoints: 15000,
      frameStyle: {
        ringClass: 'ring-2 ring-emerald-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_20px_rgba(16,185,129,0.85)]',
        avatarBg: 'linear-gradient(135deg, #065F46 0%, #10B981 45%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #022C22 0%, #047857 48%, #B45309 100%)',
        badgeIcon: '👑',
        badgeText: 'Аура Легенды',
      },
    },
  ],

  senior: [
    // === I ЭТАП ===
    {
      id: 'sr_frame_classic',
      stage: 1,
      category: 'frame',
      title: 'Классик',
      description: 'Сдержанный тёмно-синий стиль профиля с золотым акцентом',
      icon: '🖋️',
      requiredPoints: 80,
      frameStyle: {
        ringClass: 'ring-2 ring-amber-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #1E3A8A 0%, #312E81 100%)',
        bannerGradient: 'linear-gradient(135deg, #0F172A 0%, #1E3A8A 60%, #3730A3 100%)',
        badgeIcon: '🖋️',
        badgeText: 'Классик',
      },
    },
    {
      id: 'sr_theme_coffee',
      stage: 1,
      category: 'theme',
      title: 'Тема «Пергамент Оксфорда»',
      description: 'Тёплая академическая бумажная тема для долгого чтения',
      icon: '📜',
      requiredPoints: 150,
      themeValue: 'coffee',
      themePreviewBg: '#EFE5D5',
      themePreviewText: '#3B2818',
    },
    {
      id: 'sr_frame_oxford',
      stage: 1,
      category: 'frame',
      title: 'Оксфорд',
      description: 'Строгий университетский изумрудно-золотой стиль профиля',
      icon: '🏛️',
      requiredPoints: 220,
      frameStyle: {
        ringClass: 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #12372A 0%, #065F46 100%)',
        bannerGradient: 'linear-gradient(135deg, #0B241B 0%, #12372A 55%, #1E5641 100%)',
        badgeIcon: '🏛️',
        badgeText: 'Оксфорд',
      },
    },
    {
      id: 'sr_perk_curator',
      stage: 1,
      category: 'perk',
      title: 'Статус «Куратор полки»',
      description: 'Право предложить книгу или цитату дня библиотекарю NGS',
      icon: '⭐',
      requiredPoints: 300,
      perkType: 'curator',
    },
    {
      id: 'sr_theme_obsidian',
      stage: 1,
      category: 'theme',
      title: 'Тема «Обсидиан OLED»',
      description: 'Минималистичная глубокая чёрная тема для чтения ночью',
      icon: '🖤',
      requiredPoints: 320,
      themeValue: 'obsidian',
      themePreviewBg: '#0B0C10',
      themePreviewText: '#E8EAF0',
    },
    {
      id: 'sr_frame_midnight',
      stage: 1,
      category: 'frame',
      title: 'Полуночный эрудит',
      description: 'Элегантный обсидианово-индиговый стиль профиля',
      icon: '🌌',
      requiredPoints: 420,
      frameStyle: {
        ringClass: 'ring-2 ring-indigo-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #18181B 0%, #4338CA 100%)',
        bannerGradient: 'linear-gradient(135deg, #09090B 0%, #1E1B4B 55%, #312E81 100%)',
        badgeIcon: '🌌',
        badgeText: 'Полуночный эрудит',
      },
    },
    {
      id: 'sr_perk_cert',
      stage: 1,
      category: 'perk',
      title: 'Именной сертификат NGS',
      description: 'Официальный электронный сертификат читателя для портфолио (с печатью/PDF)',
      icon: '🎓',
      requiredPoints: 600,
      perkType: 'certificate',
    },
    {
      id: 'sr_frame_laureate',
      stage: 1,
      category: 'frame',
      title: 'Лауреат NGS',
      description: 'Золотой статус почётного читателя I этапа старшей школы',
      icon: '🎖️',
      requiredPoints: 700,
      frameStyle: {
        ringClass: 'ring-2 ring-amber-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #92400E 0%, #D97706 50%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #1C1917 0%, #78350F 55%, #B45309 100%)',
        badgeIcon: '🎖️',
        badgeText: 'Лауреат NGS',
      },
    },

    // === II ЭТАП ===
    {
      id: 'sr_s2_frame_sapphire',
      stage: 2,
      category: 'frame',
      title: 'Полярный сапфир',
      description: 'Академический сапфирово-изумрудный стиль II этапа',
      icon: '💠',
      requiredPoints: 1400,
      frameStyle: {
        ringClass: 'ring-2 ring-cyan-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #0C4A6E 0%, #0E7490 55%, #3730A3 100%)',
        bannerGradient: 'linear-gradient(135deg, #042F2E 0%, #0E7490 50%, #1E1B4B 100%)',
        badgeIcon: '💠',
        badgeText: 'Полярный сапфир',
      },
    },
    {
      id: 'sr_s2_theme_aurora',
      stage: 2,
      category: 'theme',
      title: 'Тема «Северное сияние»',
      description: 'Сдержанная глубокая бирюзово-графитовая тема для чтения',
      icon: '🌌',
      requiredPoints: 2200,
      themeValue: 'aurora',
      themePreviewBg: '#0B1D26',
      themePreviewText: '#DCF5F2',
    },
    {
      id: 'sr_s2_frame_cardinal',
      stage: 2,
      category: 'frame',
      title: 'Кардинал',
      description: 'Благородный бордово-золотой стиль профиля II этапа',
      icon: '⚜️',
      requiredPoints: 3200,
      frameStyle: {
        ringClass: 'ring-2 ring-rose-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318]',
        avatarBg: 'linear-gradient(135deg, #7F1D1D 0%, #BE123C 55%, #D97706 100%)',
        bannerGradient: 'linear-gradient(135deg, #3B0719 0%, #881337 55%, #92400E 100%)',
        badgeIcon: '⚜️',
        badgeText: 'Кардинал',
      },
    },
    {
      id: 'sr_s2_perk_honor',
      stage: 2,
      category: 'perk',
      title: 'Редактор подборки II этапа',
      description: 'Право составить авторскую подборку книг и цитат для школы',
      icon: '🌟',
      requiredPoints: 4100,
      perkType: 'curator',
    },
    {
      id: 'sr_s2_theme_crimson',
      stage: 2,
      category: 'theme',
      title: 'Тема «Королевский рубин»',
      description: 'Камерная тёмно-вишнёвая тема читалки для вечернего чтения',
      icon: '🍷',
      requiredPoints: 5100,
      themeValue: 'crimson',
      themePreviewBg: '#1C0E14',
      themePreviewText: '#F7E8EC',
    },
    {
      id: 'sr_s2_frame_marble',
      stage: 2,
      category: 'frame',
      title: 'Имперский мрамор',
      description: 'Престижный обсидианово-золотой стиль выпускника II этапа',
      icon: '🏛️',
      requiredPoints: 6000,
      frameStyle: {
        ringClass: 'ring-2 ring-indigo-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_14px_rgba(129,140,248,0.6)]',
        avatarBg: 'linear-gradient(135deg, #0F172A 0%, #312E81 55%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #020617 0%, #1E1B4B 55%, #78350F 100%)',
        badgeIcon: '🏛️',
        badgeText: 'Имперский мрамор',
      },
    },

    // === III ЭТАП — ЗАЛ ЛЕГЕНД ===
    {
      id: 'sr_s3_frame_antique',
      stage: 3,
      category: 'frame',
      title: 'Античное золото',
      description: 'Роскошный стиль античной академии для покорителей III этапа',
      icon: '🌠',
      requiredPoints: 7500,
      frameStyle: {
        ringClass: 'ring-2 ring-sky-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_16px_rgba(56,189,248,0.65)]',
        avatarBg: 'linear-gradient(135deg, #0369A1 0%, #4F46E5 50%, #F59E0B 100%)',
        bannerGradient: 'linear-gradient(135deg, #0C4A6E 0%, #312E81 55%, #B45309 100%)',
        badgeIcon: '🌠',
        badgeText: 'Античное золото',
      },
    },
    {
      id: 'sr_s3_theme_parchment',
      stage: 3,
      category: 'theme',
      title: 'Тема «Свиток Александрии»',
      description: 'Благородный золотистый пергамент — коллекционная тема III этапа',
      icon: '📜',
      requiredPoints: 9000,
      themeValue: 'parchment',
      themePreviewBg: '#F5ECD7',
      themePreviewText: '#2B1F14',
    },
    {
      id: 'sr_s3_frame_senate',
      stage: 3,
      category: 'frame',
      title: 'Аметистовый сенат',
      description: 'Королевский пурпурно-золотой стиль профиля сенатора Александрии',
      icon: '🔮',
      requiredPoints: 10500,
      frameStyle: {
        ringClass: 'ring-2 ring-fuchsia-400 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_16px_rgba(232,121,249,0.65)]',
        avatarBg: 'linear-gradient(135deg, #581C87 0%, #A855F7 50%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #2E1065 0%, #7E22CE 55%, #A16207 100%)',
        badgeIcon: '🔮',
        badgeText: 'Аметистовый сенат',
      },
    },
    {
      id: 'sr_s3_perk_legend_cert',
      stage: 3,
      category: 'perk',
      title: 'Диплом Легенды NGS',
      description: 'Высший диплом Зала Легенд для академического портфолио',
      icon: '🏆',
      requiredPoints: 12000,
      perkType: 'certificate',
    },
    {
      id: 'sr_s3_theme_emerald',
      stage: 3,
      category: 'theme',
      title: 'Тема «Нефритовая легенда»',
      description: 'Глубокая нефритовая коллекционная тема для мастеров III этапа',
      icon: '💚',
      requiredPoints: 13500,
      themeValue: 'emerald_legend',
      themePreviewBg: '#071A15',
      themePreviewText: '#D7F5EA',
    },
    {
      id: 'sr_s3_frame_legend',
      stage: 3,
      category: 'frame',
      title: 'Аура Легенды',
      description: 'Высший нефритово-золотой стиль Зала Легенд — вершина III этапа',
      icon: '👑',
      requiredPoints: 15000,
      frameStyle: {
        ringClass: 'ring-2 ring-emerald-300 ring-offset-2 ring-offset-white dark:ring-offset-[#111318] shadow-[0_0_20px_rgba(16,185,129,0.85)]',
        avatarBg: 'linear-gradient(135deg, #065F46 0%, #10B981 45%, #FACC15 100%)',
        bannerGradient: 'linear-gradient(135deg, #022C22 0%, #047857 48%, #B45309 100%)',
        badgeIcon: '👑',
        badgeText: 'Аура Легенды',
      },
    },
  ],
};

export function getRanksForAgeGroup(ageGroup: AgeGroup): RankTier[] {
  return RANKS_BY_AGE[ageGroup];
}

export function getRewardsForAgeGroup(ageGroup: AgeGroup): UnlockableReward[] {
  return REWARDS_BY_AGE[ageGroup];
}

export function getUnlockableThemesForAgeGroup(ageGroup: AgeGroup): UnlockableReward[] {
  return REWARDS_BY_AGE[ageGroup].filter((r) => r.category === 'theme' && r.themeValue);
}

export function getFrameRewardById(frameId?: string | null): UnlockableReward | null {
  if (!frameId) return null;
  for (const group of Object.values(REWARDS_BY_AGE)) {
    const found = group.find((r) => r.id === frameId && r.category === 'frame');
    if (found) return found;
  }
  return null;
}

export const POINTS_PER_HONEST_PAGE = 3;

export interface SingleBookPointsResult {
  honestPages: number;
  ignoredPages: number;
  pagePoints: number;
  completionPoints: number;
  totalBookPoints: number;
  completedCounted: boolean;
  isSuspicious: boolean;
}

/**
 * Расчёт баллов за одну книгу по актуальным правилам античита.
 * Подозрительные книги (перескок глав / пролистывание / нереальное время) дают 0 баллов.
 */
export function calculateSingleBookPoints(
  item: ReadingMetricsSnapshot,
  completionBonus: number
): SingleBookPointsResult {
  const turns = Math.max(0, Number(item.pagesTurned || 0));
  const fast = Math.min(turns, Math.max(0, Number(item.fastTurnsCount || 0)));
  const percent = Math.max(0, Number(item.progressPercent || 0));

  const pace = evaluateReadingPace(item);
  const completion = evaluateBookCompletion(item);

  if (pace.status === 'suspicious') {
    return {
      honestPages: 0,
      ignoredPages: turns,
      pagePoints: 0,
      completionPoints: 0,
      totalBookPoints: 0,
      completedCounted: false,
      isSuspicious: true,
    };
  }

  const honestPages = Math.max(0, turns - fast);
  const pagePoints = honestPages * POINTS_PER_HONEST_PAGE;
  const completedCounted = percent >= 95 && completion.counted;
  const completionPoints = completedCounted ? completionBonus : 0;

  return {
    honestPages,
    ignoredPages: fast,
    pagePoints,
    completionPoints,
    totalBookPoints: pagePoints + completionPoints,
    completedCounted,
    isSuspicious: false,
  };
}

/**
 * Расчёт баллов по прежним мягким правилам (до усиления античита) —
 * используется в «Аудите накруток», чтобы показать, сколько лишних баллов давала запись.
 */
export function calculateLegacyBookPoints(
  item: ReadingMetricsSnapshot,
  completionBonus: number
): number {
  const seconds = Math.max(0, Number(item.readingSeconds || 0));
  const turns = Math.max(0, Number(item.pagesTurned || 0));
  const fast = Math.min(turns, Math.max(0, Number(item.fastTurnsCount || 0)));
  const avg = Math.max(0, Number(item.avgSecondsPerPage || 0));
  const percent = Math.max(0, Number(item.progressPercent || 0));
  const fastRatio = turns > 0 ? fast / turns : 0;

  const honestPages = Math.max(0, turns - fast);
  const pagePoints = honestPages * POINTS_PER_HONEST_PAGE;

  const legacySuspicious =
    (turns >= 3 && fast >= 3 && fastRatio >= 0.4) ||
    (turns >= 3 && avg > 0 && avg < 10) ||
    (percent >= 25 && seconds < 60 && turns <= 2);

  const legacyCompletionCounted = !legacySuspicious && seconds >= 90 && percent >= 95;
  const completionPoints = legacyCompletionCounted ? completionBonus : 0;

  return pagePoints + completionPoints;
}

/**
 * Честный расчёт баллов на основе реального прогресса чтения (Вариант А).
 * Само по себе время на открытой вкладке баллов НЕ даёт (защита от AFK-накрутки) —
 * оно используется только для проверки темпа перелистывания и честного дочитывания книги.
 * Быстрые клики (< порога), повторное листание туда-сюда и подозрительные книги не дают баллов.
 */
export function calculateStudentPoints(
  entries: ReadingMetricsSnapshot[],
  gradeClass?: string | null,
  bonusPoints = 0
): PointsBreakdown {
  const ageGroup = getAgeGroup(gradeClass);
  const { completionBonus } = getAgeGroupMeta(ageGroup);

  let totalReadingSeconds = 0;
  let honestPagesCount = 0;
  let fastPagesIgnored = 0;
  let honestCompletedBooks = 0;
  let suspiciousBooksCount = 0;

  for (const item of entries) {
    const sec = Math.max(0, Number(item.readingSeconds || 0));
    totalReadingSeconds += sec;

    const single = calculateSingleBookPoints(item, completionBonus);
    honestPagesCount += single.honestPages;
    fastPagesIgnored += single.ignoredPages;
    if (single.isSuspicious) {
      suspiciousBooksCount += 1;
    } else if (single.completedCounted) {
      honestCompletedBooks += 1;
    }
  }

  // Время не приносит отдельных баллов — используется только как античит-фильтр
  const timePoints = 0;
  // +3 балла за каждую честно прочитанную (не быструю и не повторную) страницу
  const honestPagePoints = honestPagesCount * POINTS_PER_HONEST_PAGE;
  // Бонус за честно дочитанную книгу (зависит от возраста)
  const completionPoints = honestCompletedBooks * completionBonus;
  // Ручная корректировка баллов от администратора/куратора
  const safeBonusPoints = Math.trunc(Number(bonusPoints) || 0);

  return {
    totalPoints: Math.max(0, honestPagePoints + completionPoints + safeBonusPoints),
    timePoints,
    honestPagePoints,
    completionPoints,
    bonusPoints: safeBonusPoints,
    totalReadingSeconds,
    honestPagesCount,
    fastPagesIgnored,
    honestCompletedBooks,
    suspiciousBooksCount,
    completionBonusPerBook: completionBonus,
  };
}

export function getStudentRank(points: number, ageGroup: AgeGroup): RankProgress {
  const tiers = RANKS_BY_AGE[ageGroup];
  let current = tiers[0];
  let next: RankTier | null = tiers[1] || null;

  for (let i = 0; i < tiers.length; i++) {
    if (points >= tiers[i].minPoints) {
      current = tiers[i];
      next = tiers[i + 1] || null;
    }
  }

  if (!next) {
    return {
      current,
      next: null,
      progressPercent: 100,
      pointsToNext: 0,
    };
  }

  const span = Math.max(1, next.minPoints - current.minPoints);
  const gained = Math.max(0, points - current.minPoints);
  const progressPercent = Math.min(100, Math.round((gained / span) * 100));

  return {
    current,
    next,
    progressPercent,
    pointsToNext: Math.max(0, next.minPoints - points),
  };
}
