'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { compareBookGrades, fetchRawBooksMetadataForAdmin, invalidateBooksCache } from '@/lib/booksService';
import type { Chapter, GradeFilter } from '@/types/book';
import { getBookFrontMatterInfo } from '@/lib/frontMatter';
import { computeBookVolumeStats } from '@/lib/bookPagination';
import {
  Upload, CheckCircle2, FileText, Sparkles, Palette,
  Search, Trash2, Edit3, X, Plus, BookOpen, AlertTriangle,
  Quote, GraduationCap, Users, Lock, LogOut,
  Shield, ShieldAlert, RefreshCw, MessageSquare, Send, Filter
} from 'lucide-react';
import { AdminsManagerTab } from '@/components/AdminsManagerTab';
import { AdminCheatAuditTab } from '@/components/AdminCheatAuditTab';
import {
  AdminStudentsTab,
  type AdminStudentMessageItem,
  type AdminStudentRow,
} from '@/components/AdminStudentsTab';
import { AdminProgressEditorModal } from '@/components/AdminProgressEditorModal';
import { saveResetBackup, type AdminProgressRow } from '@/lib/progressBackups';
import {
  ADMIN_ROLE_LABELS,
  canAdminAccessClass,
  formatAdminSenderName,
  hasClassRestrictions,
  normalizeAssignedClasses,
  type AdminSessionUser,
} from '@/lib/adminTypes';
import type { StudentPointAdjustment } from '@/lib/pointAdjustments';

const COVER_GRADIENTS = [
  { name: 'Индиго', value: 'linear-gradient(135deg, #1E1B4B 0%, #4338CA 50%, #6366F1 100%)' },
  { name: 'Бордовый', value: 'linear-gradient(135deg, #881337 0%, #E11D48 50%, #FB7185 100%)' },
  { name: 'Изумруд', value: 'linear-gradient(135deg, #064E3B 0%, #059669 50%, #10B981 100%)' },
  { name: 'Янтарный', value: 'linear-gradient(135deg, #7C2D12 0%, #EA580C 50%, #FBBF24 100%)' },
  { name: 'Пурпурный', value: 'linear-gradient(135deg, #581C87 0%, #9333EA 50%, #C084FC 100%)' },
  { name: 'Сапфир', value: 'linear-gradient(135deg, #0F172A 0%, #1E3A8A 50%, #0284C7 100%)' },
  { name: 'Малахит', value: 'linear-gradient(135deg, #134E4A 0%, #0D9488 50%, #2DD4BF 100%)' },
  { name: 'Шоколад', value: 'linear-gradient(135deg, #451A03 0%, #78350F 50%, #B45309 100%)' },
];

const CATEGORY_MAP: Record<string, string> = {
  classic: 'Русская классика',
  scifi: 'Фантастика',
  adventure: 'Приключения',
  fairy: 'Сказки и притчи',
  drama: 'Драматургия',
};

interface DbBook {
  id: string;
  title: string;
  author: string;
  grade: string;
  category: string;
  category_name: string;
  synopsis: string;
  cover_gradient: string;
  curriculum?: boolean;
  chapters?: any[];
  total_pages?: number | null;
  total_chapters?: number | null;
  created_at?: string;
}

interface DbQuote {
  id: string;
  text: string;
  author: string;
  work: string;
  book_id: string | null;
}

const MESSAGE_TEMPLATES = [
  'Пожалуйста, читай внимательнее — замечено слишком быстрое пролистывание страниц.',
  'Обрати внимание: прогресс чтения высокий, но времени на чтение потрачено мало. Постарайся прочитать внимательно.',
  'Замечен перескок по главам. Вернись и прочитай пропущенные главы.',
  'Отличная работа и внимательное чтение! Так держать!',
];

type StudentMessageItem = AdminStudentMessageItem;
type StudentRow = AdminStudentRow;

export default function AdminDashboardPage() {
  // Авторизация админа
  const [currentAdmin, setCurrentAdmin] = useState<AdminSessionUser | null>(null);
  const [isBootingAuth, setIsBootingAuth] = useState(true);
  const [adminPassword, setAdminPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [isCheckingAuth, setIsCheckingAuth] = useState(false);
  const [adminsCount, setAdminsCount] = useState<number | null>(null);

  const isAuthorized = Boolean(currentAdmin);
  const isSuperadmin = currentAdmin?.role === 'superadmin';
  const canManageLibrary =
    currentAdmin?.role === 'superadmin' || currentAdmin?.role === 'admin';
  const isClassRestrictedCurator = hasClassRestrictions(currentAdmin);

  // Вкладки
  const [activeMode, setActiveMode] = useState<'manage' | 'add' | 'quotes' | 'students' | 'audit' | 'admins'>('manage');
  const [auditFlaggedCount, setAuditFlaggedCount] = useState<number | null>(null);

  // Книги
  const [booksList, setBooksList] = useState<DbBook[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [bookGradeFilter, setBookGradeFilter] = useState<GradeFilter>('all');
  const [bookCategoryFilter, setBookCategoryFilter] = useState<'all' | 'classic' | 'scifi' | 'adventure' | 'fairy' | 'drama'>('all');
  const [bookCurriculumFilter, setBookCurriculumFilter] = useState<'all' | 'curriculum' | 'extra'>('all');
  const [bookSortBy, setBookSortBy] = useState<'newest' | 'title' | 'author' | 'grade'>('newest');
  const [editingBook, setEditingBook] = useState<DbBook | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [deletingBook, setDeletingBook] = useState<DbBook | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Добавление книги
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [grade, setGrade] = useState('10-11');
  const [category, setCategory] = useState('classic');
  const [synopsis, setSynopsis] = useState('');
  const [isCurriculum, setIsCurriculum] = useState(false);
  const [selectedGradient, setSelectedGradient] = useState(COVER_GRADIENTS[0].value);
  const [parsedChapters, setParsedChapters] = useState<Chapter[]>([]);
  const [showParsedChapters, setShowParsedChapters] = useState(false);
  const [fileName, setFileName] = useState('');
  const [loadingUpload, setLoadingUpload] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'success' | 'error'>('idle');

  // Цитаты
  const [quotesList, setQuotesList] = useState<DbQuote[]>([]);
  const [quoteText, setQuoteText] = useState('');
  const [quoteAuthor, setQuoteAuthor] = useState('');
  const [quoteWork, setQuoteWork] = useState('');
  const [isAddingQuote, setIsAddingQuote] = useState(false);

  // Ученики и прогресс
  const [studentsList, setStudentsList] = useState<StudentRow[]>([]);

  // Сообщения ученикам и ручные начисления баллов
  const [messagesByStudent, setMessagesByStudent] = useState<Record<string, StudentMessageItem[]>>({});
  const [adjustmentsByStudent, setAdjustmentsByStudent] = useState<
    Record<string, StudentPointAdjustment[]>
  >({});
  const [messageTarget, setMessageTarget] = useState<{
    student: StudentRow;
    bookId: string | null;
    bookTitle: string | null;
  } | null>(null);
  const [messageDraft, setMessageDraft] = useState('');
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [messageError, setMessageError] = useState('');
  const [progressEditorTarget, setProgressEditorTarget] = useState<{
    student: StudentRow;
    row: AdminProgressRow | null;
  } | null>(null);

  const fetchBooks = async () => {
    setIsLoadingList(true);
    try {
      const data = await fetchRawBooksMetadataForAdmin();
      setBooksList(data as unknown as DbBook[]);
    } catch (err) {
      console.error('Ошибка загрузки списка книг в админке:', err);
    } finally {
      setIsLoadingList(false);
    }
  };

  const fetchQuotes = async () => {
    const { data } = await supabase
      .from('quotes')
      .select('*')
      .order('created_at', { ascending: false });
    if (data) setQuotesList(data);
  };

  const fetchActivity = async () => {
    const { data } = await supabase
      .from('students')
      .select('*, reading_progress(*)')
      .order('created_at', { ascending: false });
    if (data) setStudentsList(data);

    try {
      const { data: msgData, error: msgError } = await supabase
        .from('student_messages')
        .select('*')
        .order('created_at', { ascending: false });
      if (!msgError && msgData) {
        const grouped: Record<string, StudentMessageItem[]> = {};
        for (const m of msgData as StudentMessageItem[]) {
          if (!grouped[m.student_id]) grouped[m.student_id] = [];
          grouped[m.student_id].push(m);
        }
        setMessagesByStudent(grouped);
      }
    } catch {
      // Таблица student_messages ещё не создана
    }

    try {
      const { data: adjData, error: adjError } = await supabase
        .from('student_point_adjustments')
        .select('id, student_id, points, reason, sender_name, created_at')
        .order('created_at', { ascending: false });
      if (!adjError && adjData) {
        const groupedAdj: Record<string, StudentPointAdjustment[]> = {};
        for (const row of adjData as StudentPointAdjustment[]) {
          if (!groupedAdj[row.student_id]) groupedAdj[row.student_id] = [];
          groupedAdj[row.student_id].push(row);
        }
        setAdjustmentsByStudent(groupedAdj);
      }
    } catch {
      // Таблица student_point_adjustments ещё не создана
    }
  };

  const openMessageModal = (
    student: StudentRow,
    bookId: string | null = null,
    bookTitle: string | null = null,
    initialText = ''
  ) => {
    setMessageTarget({ student, bookId, bookTitle });
    setMessageDraft(initialText);
    setMessageError('');
  };

  const handleSendStudentMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageTarget || !messageDraft.trim()) return;
    if (!canAdminAccessClass(currentAdmin, messageTarget.student.grade_class)) {
      setMessageError('Нет доступа к ученику из другого класса.');
      return;
    }

    setIsSendingMessage(true);
    setMessageError('');
    try {
      const { error } = await supabase.from('student_messages').insert([
        {
          student_id: messageTarget.student.id,
          book_id: messageTarget.bookId,
          book_title: messageTarget.bookTitle,
          sender_name: formatAdminSenderName(currentAdmin),
          message: messageDraft.trim(),
          is_read: false,
        },
      ]);

      if (error) throw error;

      setMessageTarget(null);
      setMessageDraft('');
      await fetchActivity();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || '');
      if (msg.includes('student_messages') || msg.includes('relation') || msg.includes('schema cache')) {
        setMessageError(
          'Таблица student_messages ещё не создана в Supabase. Выполните SQL из файла supabase_student_messages.sql.'
        );
      } else {
        setMessageError('Не удалось отправить сообщение. Проверьте подключение к Supabase.');
      }
    } finally {
      setIsSendingMessage(false);
    }
  };

  const handleDeleteStudentMessage = async (msgId: string) => {
    await supabase.from('student_messages').delete().eq('id', msgId);
    await fetchActivity();
  };

  const handleResetBookProgress = async (
    student: StudentRow,
    row: StudentRow['reading_progress'][number],
    bookTitle: string
  ) => {
    const ok = window.confirm(
      `Сбросить прогресс и обнулить время/клики ученика «${student.full_name}» по книге «${bookTitle}»?\nСнимок прогресса сохранится в списке отката в профиле ученика — вы сможете вернуть его в 1 клик.`
    );
    if (!ok) return;

    try {
      const res = await fetch('/api/student-progress', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          progressId: row.id,
          studentId: student.id,
          bookId: row.book_id,
          keepBookmark: row.is_bookmarked,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        alert(data?.error || 'Не удалось сбросить прогресс');
        return;
      }

      const snapshotRow = data?.previousRow || row;
      saveResetBackup({
        studentId: student.id,
        studentName: student.full_name,
        bookId: row.book_id,
        bookTitle,
        snapshot: {
          book_id: row.book_id,
          is_bookmarked: Boolean(snapshotRow.is_bookmarked),
          current_chapter: Number(snapshotRow.current_chapter || 0),
          current_page: Number(snapshotRow.current_page || 0),
          progress_percent: Number(snapshotRow.progress_percent || 0),
          reading_seconds: Number(snapshotRow.reading_seconds || 0),
          pages_turned: Number(snapshotRow.pages_turned || 0),
          fast_turns_count: Number(snapshotRow.fast_turns_count || 0),
          avg_seconds_per_page: Number(snapshotRow.avg_seconds_per_page || 0),
          min_seconds_per_page:
            snapshotRow.min_seconds_per_page !== null && snapshotRow.min_seconds_per_page !== undefined
              ? Number(snapshotRow.min_seconds_per_page)
              : null,
          last_read_at: snapshotRow.last_read_at || null,
          started_at: snapshotRow.started_at || null,
          last_opened_at: snapshotRow.last_opened_at || null,
          last_closed_at: snapshotRow.last_closed_at || null,
          completed_at: snapshotRow.completed_at || null,
        },
      });

      await fetchActivity();
    } catch {
      alert('Ошибка сети при сбросе прогресса.');
    }
  };

  const resolveAllowedTab = (
    role: AdminSessionUser['role'],
    requestedTab: string | null
  ): 'manage' | 'add' | 'quotes' | 'students' | 'audit' | 'admins' => {
    if (role === 'supervisor') {
      return requestedTab === 'audit' ? 'audit' : 'students';
    }
    if (requestedTab === 'admins' && role === 'superadmin') return 'admins';
    if (
      requestedTab === 'students' ||
      requestedTab === 'audit' ||
      requestedTab === 'manage' ||
      requestedTab === 'add' ||
      requestedTab === 'quotes'
    ) {
      return requestedTab;
    }
    return 'manage';
  };

  useEffect(() => {
    let cancelled = false;
    const checkSession = async () => {
      try {
        const res = await fetch('/api/admin-auth', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data?.authenticated && data?.admin) {
          const adminUser = data.admin as AdminSessionUser;
          setCurrentAdmin(adminUser);
          const tab = new URLSearchParams(window.location.search).get('tab');
          setActiveMode(resolveAllowedTab(adminUser.role, tab));
        } else if (!cancelled) {
          try {
            sessionStorage.removeItem('ngs_admin_auth');
          } catch {}
        }
      } catch {
        // Оставляем экран входа
      } finally {
        if (!cancelled) setIsBootingAuth(false);
      }
    };
    checkSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!currentAdmin) return;
    fetchBooks();
    fetchActivity();
    if (currentAdmin.role === 'superadmin' || currentAdmin.role === 'admin') {
      fetchQuotes();
    }
    if (currentAdmin.role === 'superadmin') {
      fetch('/api/admins', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.admins)) {
            setAdminsCount(data.admins.length);
          }
        })
        .catch(() => {});
    }
  }, [currentAdmin]);

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = booksList.filter((b) => {
      if (bookGradeFilter !== 'all' && b.grade !== bookGradeFilter) return false;
      if (bookCategoryFilter !== 'all' && (b.category || 'classic') !== bookCategoryFilter) return false;
      if (bookCurriculumFilter === 'curriculum' && !b.curriculum) return false;
      if (bookCurriculumFilter === 'extra' && b.curriculum) return false;
      if (q) {
        const matches =
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          (b.synopsis && b.synopsis.toLowerCase().includes(q));
        if (!matches) return false;
      }
      return true;
    });

    if (bookSortBy === 'title') return [...list].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    if (bookSortBy === 'author') return [...list].sort((a, b) => a.author.localeCompare(b.author, 'ru'));
    if (bookSortBy === 'grade') return [...list].sort((a, b) => compareBookGrades(a.grade, b.grade));
    return list;
  }, [booksList, searchQuery, bookGradeFilter, bookCategoryFilter, bookCurriculumFilter, bookSortBy]);

  const hasActiveBookFilters =
    Boolean(searchQuery.trim()) ||
    bookGradeFilter !== 'all' ||
    bookCategoryFilter !== 'all' ||
    bookCurriculumFilter !== 'all' ||
    bookSortBy !== 'newest';

  const allStudentClasses = useMemo(
    () => normalizeAssignedClasses(studentsList.map((s) => s.grade_class)),
    [studentsList]
  );

  const visibleStudents = useMemo(() => {
    if (!isClassRestrictedCurator) return studentsList;
    return studentsList.filter((st) => canAdminAccessClass(currentAdmin, st.grade_class));
  }, [studentsList, isClassRestrictedCurator, currentAdmin]);

  const resetBookFilters = () => {
    setSearchQuery('');
    setBookGradeFilter('all');
    setBookCategoryFilter('all');
    setBookCurriculumFilter('all');
    setBookSortBy('newest');
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCheckingAuth(true);
    setAuthError('');

    try {
      const res = await fetch('/api/admin-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPassword }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.admin) {
        const adminUser = data.admin as AdminSessionUser;
        setCurrentAdmin(adminUser);
        const tab = new URLSearchParams(window.location.search).get('tab');
        setActiveMode(resolveAllowedTab(adminUser.role, tab));
        setAdminPassword('');
      } else {
        setAuthError(data?.error || 'Неверный пароль администратора');
      }
    } catch {
      setAuthError('Ошибка сети при проверке пароля');
    } finally {
      setIsCheckingAuth(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await fetch('/api/admin-auth', { method: 'DELETE' });
    } catch {}
    try {
      sessionStorage.removeItem('ngs_admin_auth');
    } catch {}
    setCurrentAdmin(null);
    setAdminsCount(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    const randomGrad = COVER_GRADIENTS[Math.floor(Math.random() * COVER_GRADIENTS.length)].value;
    setSelectedGradient(randomGrad);

    const text = await file.text();

    if (file.name.endsWith('.fb2') || text.includes('<?xml') || text.includes('<FictionBook')) {
      try {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(text, 'text/xml');

        const titleInfo = xmlDoc.querySelector('description > title-info');
        const bookTitle = titleInfo?.querySelector('book-title')?.textContent?.trim() || file.name.replace(/\.[^/.]+$/, '');

        const authorEl = titleInfo?.querySelector('author');
        const firstName = authorEl?.querySelector('first-name')?.textContent?.trim() || '';
        const middleName = authorEl?.querySelector('middle-name')?.textContent?.trim() || '';
        const lastName = authorEl?.querySelector('last-name')?.textContent?.trim() || '';
        const bookAuthor = [firstName, middleName, lastName].filter(Boolean).join(' ') || 'Классик литературы';

        const annotation = titleInfo?.querySelector('annotation')?.textContent?.trim() || '';

        setTitle(bookTitle);
        setAuthor(bookAuthor);
        if (annotation) setSynopsis(annotation.slice(0, 300) + '...');

        const allBodies = Array.from(xmlDoc.querySelectorAll('FictionBook > body'));
        const mainBody = allBodies.find(b => !b.getAttribute('name') || b.getAttribute('name') !== 'notes') || allBodies[0];

        if (!mainBody) return;

        const topSections = Array.from(mainBody.querySelectorAll(':scope > section'));
        const extractedChapters: { title: string; paragraphs: string[] }[] = [];

        topSections.forEach((topSec, topIdx) => {
          const topTitle = topSec.querySelector(':scope > title')?.textContent?.trim() || '';
          const subSections = Array.from(topSec.querySelectorAll(':scope > section'));

          if (subSections.length > 0) {
            subSections.forEach((subSec, subIdx) => {
              const subTitle = subSec.querySelector(':scope > title')?.textContent?.trim() || `Часть ${subIdx + 1}`;
              const pElements = Array.from(subSec.querySelectorAll('p'))
                .map(p => p.textContent?.trim() || '')
                .filter(p => p.length > 0);

              if (pElements.length > 0) {
                extractedChapters.push({
                  title: topTitle ? `${topTitle} • ${subTitle}` : subTitle,
                  paragraphs: pElements
                });
              }
            });
          } else {
            const pElements = Array.from(topSec.querySelectorAll('p'))
              .map(p => p.textContent?.trim() || '')
              .filter(p => p.length > 0);

            if (pElements.length > 0) {
              extractedChapters.push({
                title: topTitle || `Глава ${topIdx + 1}`,
                paragraphs: pElements
              });
            }
          }
        });

        const detectedFrontMatter = getBookFrontMatterInfo(extractedChapters);
        const annotatedChapters: Chapter[] = extractedChapters.map((ch, idx) => ({
          ...ch,
          isFrontMatter: detectedFrontMatter.frontMatterIndices.has(idx),
        }));
        setParsedChapters(annotatedChapters);
        setShowParsedChapters(detectedFrontMatter.frontMatterIndices.size > 0);
      } catch (err) {
        console.error('Ошибка парсинга FB2:', err);
      }
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title || !author || parsedChapters.length === 0) return;

    setLoadingUpload(true);
    setUploadStatus('idle');

    try {
      const volume = computeBookVolumeStats(parsedChapters);
      const baseBookRow = {
        title,
        author,
        grade,
        category,
        category_name: CATEGORY_MAP[category] || 'Русская классика',
        synopsis: synopsis || `Произведение «${title}» автора ${author}`,
        curriculum: isCurriculum,
        chapters: parsedChapters,
        cover_gradient: selectedGradient,
      };

      const { error: dbError } = await supabase.from('books').insert([
        {
          ...baseBookRow,
          total_pages: volume.mainContentPages,
          total_chapters: volume.totalChapters,
        },
      ]);

      if (dbError) {
        const msg = String(dbError.message || '').toLowerCase();
        if (dbError.code === '42703' || dbError.code === 'PGRST204' || msg.includes('column')) {
          const { error: fallbackErr } = await supabase.from('books').insert([baseBookRow]);
          if (fallbackErr) throw fallbackErr;
        } else {
          throw dbError;
        }
      }

      setUploadStatus('success');
      setTitle('');
      setAuthor('');
      setSynopsis('');
      setIsCurriculum(false);
      setParsedChapters([]);
      setShowParsedChapters(false);
      setFileName('');
      invalidateBooksCache();
      await fetchBooks();
    } catch (err) {
      console.error(err);
      setUploadStatus('error');
    } finally {
      setLoadingUpload(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBook) return;

    setIsSavingEdit(true);
    try {
      const { error } = await supabase
        .from('books')
        .update({
          title: editingBook.title,
          author: editingBook.author,
          synopsis: editingBook.synopsis,
          grade: editingBook.grade,
          category: editingBook.category,
          category_name: CATEGORY_MAP[editingBook.category] || 'Русская классика',
          curriculum: Boolean(editingBook.curriculum),
          cover_gradient: editingBook.cover_gradient,
        })
        .eq('id', editingBook.id);

      if (error) throw error;

      setEditingBook(null);
      invalidateBooksCache();
      await fetchBooks();
    } catch (err) {
      console.error('Ошибка при обновлении:', err);
      alert('Не удалось сохранить изменения.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingBook) return;

    setIsDeleting(true);
    try {
      const { error } = await supabase
        .from('books')
        .delete()
        .eq('id', deletingBook.id);

      if (error) throw error;

      setDeletingBook(null);
      invalidateBooksCache();
      await fetchBooks();
    } catch (err) {
      console.error('Ошибка при удалении:', err);
      alert('Не удалось удалить книгу.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAddQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quoteText.trim() || !quoteAuthor.trim()) return;

    setIsAddingQuote(true);
    try {
      const { error } = await supabase.from('quotes').insert([
        {
          text: quoteText.trim(),
          author: quoteAuthor.trim(),
          work: quoteWork.trim() || 'Литературное наследие',
          book_id: null,
        },
      ]);
      if (error) throw error;

      setQuoteText('');
      setQuoteAuthor('');
      setQuoteWork('');
      await fetchQuotes();
    } catch (err) {
      console.error('Ошибка добавления цитаты:', err);
    } finally {
      setIsAddingQuote(false);
    }
  };

  const handleDeleteQuote = async (id: string) => {
    await supabase.from('quotes').delete().eq('id', id);
    await fetchQuotes();
  };

  // ЭКРАН ПРОВЕРКИ СЕССИИ И БЛОКИРОВКИ АДМИНКИ (ПОСЛЕ ВСЕХ ХУКОВ)
  if (isBootingAuth) {
    return (
      <div className="min-h-screen bg-[#F8F9FE] dark:bg-[#111318] flex items-center justify-center p-4">
        <div className="bg-white dark:bg-[#1C1F26] px-6 py-5 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 text-xs font-bold text-gray-500 flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 animate-spin text-[#3F51B5]" />
          <span>Проверка доступа...</span>
        </div>
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#F8F9FE] dark:bg-[#111318] flex items-center justify-center p-4">
        <div className="bg-white dark:bg-[#1C1F26] w-full max-w-sm rounded-[28px] p-8 shadow-xl border border-gray-200 dark:border-gray-800 space-y-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-[#3F51B5] dark:text-[#A5B4FC] flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-gray-900 dark:text-white">Вход в админ-панель</h1>
            <p className="text-xs text-gray-500 mt-1">
              Введите пароль администратора или куратора NGS Библиотеки
            </p>
          </div>
          <form onSubmit={handleAdminLogin} className="space-y-4 text-left">
            <input
              type="password"
              required
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Пароль..."
              className="w-full px-4 py-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm outline-none focus:border-indigo-500"
            />
            {authError && (
              <p className="text-xs font-bold text-red-600 text-center">{authError}</p>
            )}
            <button
              type="submit"
              disabled={isCheckingAuth}
              className="w-full py-3 rounded-2xl bg-[#3F51B5] hover:bg-[#303F9F] text-white font-bold text-sm shadow-md transition-all"
            >
              {isCheckingAuth ? 'Проверка...' : 'Войти'}
            </button>
          </form>
          <a href="/" className="inline-block text-xs text-gray-400 hover:text-indigo-600">
            ← Вернуться в библиотеку
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FE] dark:bg-[#111318] p-4 sm:p-8">
      <div
        className={`mx-auto space-y-6 transition-all ${
          activeMode === 'students' || activeMode === 'audit' ? 'max-w-7xl' : 'max-w-5xl'
        }`}
      >

        {/* Шапка админки */}
        <header className="bg-white dark:bg-[#1C1F26] p-6 rounded-[28px] shadow-sm border border-gray-200/80 dark:border-gray-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  currentAdmin?.role === 'supervisor'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300'
                }`}
              >
                {currentAdmin ? ADMIN_ROLE_LABELS[currentAdmin.role].shortLabel : 'ADMIN PANEL'}
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900 dark:text-white">
                {canManageLibrary ? 'Управление NGS Библиотекой' : 'Контроль чтения учеников'}
              </h1>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Вы вошли как: <b className="text-gray-700 dark:text-gray-200">{currentAdmin?.name}</b>
              {currentAdmin?.note && currentAdmin.role !== 'superadmin' ? ` (${currentAdmin.note})` : ''}
              {isClassRestrictedCurator && currentAdmin?.assigned_classes?.length
                ? ` • Классы: ${currentAdmin.assigned_classes.join(', ')}`
                : ''}
              {' • '}
              {canManageLibrary
                ? `Книг: ${booksList.length} • Цитат: ${quotesList.length} • Учеников: ${visibleStudents.length}`
                : isClassRestrictedCurator
                ? `Моих учеников: ${visibleStudents.length}`
                : `Учеников: ${visibleStudents.length}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManageLibrary && (
              <>
                <button
                  onClick={() => setActiveMode('manage')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    activeMode === 'manage'
                      ? 'bg-[#3F51B5] text-white shadow-md'
                      : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  Фонд ({booksList.length})
                </button>

                <button
                  onClick={() => setActiveMode('add')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    activeMode === 'add'
                      ? 'bg-[#3F51B5] text-white shadow-md'
                      : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  Загрузить
                </button>

                <button
                  onClick={() => setActiveMode('quotes')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    activeMode === 'quotes'
                      ? 'bg-[#3F51B5] text-white shadow-md'
                      : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200'
                  }`}
                >
                  <Quote className="w-4 h-4" />
                  Цитаты
                </button>
              </>
            )}

            <button
              onClick={() => { setActiveMode('students'); fetchActivity(); }}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeMode === 'students'
                  ? 'bg-[#3F51B5] text-white shadow-md'
                  : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200'
              }`}
            >
              <Users className="w-4 h-4" />
              {isClassRestrictedCurator ? `Мои ученики (${visibleStudents.length})` : `Ученики (${visibleStudents.length})`}
            </button>

            <button
              onClick={() => setActiveMode('audit')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeMode === 'audit'
                  ? 'bg-red-600 text-white shadow-md'
                  : 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              <span>Аудит накруток</span>
              {auditFlaggedCount !== null && auditFlaggedCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                    activeMode === 'audit'
                      ? 'bg-white/20 text-white'
                      : 'bg-red-600 text-white'
                  }`}
                >
                  {auditFlaggedCount}
                </span>
              )}
            </button>

            {isSuperadmin && (
              <button
                onClick={() => setActiveMode('admins')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeMode === 'admins'
                    ? 'bg-[#3F51B5] text-white shadow-md'
                    : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200'
                }`}
              >
                <Shield className="w-4 h-4" />
                Админы{adminsCount !== null ? ` (${adminsCount})` : ''}
              </button>
            )}

            <a
              href="/"
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-indigo-600 bg-indigo-50 dark:bg-indigo-950/30 hover:bg-indigo-100 transition-colors"
            >
              На сайт →
            </a>

            <button
              onClick={handleAdminLogout}
              className="p-2 rounded-xl text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
              title="Выйти из админки"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* ВКЛАДКА 1: УПРАВЛЕНИЕ КНИГАМИ */}
        {canManageLibrary && activeMode === 'manage' && (
          <div className="bg-white dark:bg-[#1C1F26] p-6 rounded-[28px] shadow-sm border border-gray-200/80 dark:border-gray-800 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-4 top-3.5 text-gray-400" />
              <input
                type="text"
                placeholder="Поиск книги по названию, автору или описанию..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-10 py-3 rounded-2xl bg-[#F8F9FE] dark:bg-[#14161C] border border-gray-200 dark:border-gray-700 text-sm outline-none focus:border-indigo-500 transition-colors"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-4 top-3.5 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Панель фильтров и сортировки фонда */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <select
                value={bookGradeFilter}
                onChange={(e) => setBookGradeFilter(e.target.value as GradeFilter)}
                className="px-3 py-2 rounded-xl bg-[#F8F9FE] dark:bg-[#14161C] border border-gray-200 dark:border-gray-700 text-xs font-semibold outline-none focus:border-indigo-500"
              >
                <option value="all">Все классы</option>
                <option value="1-4">1–4 класс</option>
                <option value="5-7">5–7 класс</option>
                <option value="8-9">8–9 класс</option>
                <option value="10-11">10–11 класс</option>
              </select>

              <select
                value={bookCategoryFilter}
                onChange={(e) =>
                  setBookCategoryFilter(
                    e.target.value as 'all' | 'classic' | 'scifi' | 'adventure' | 'fairy' | 'drama'
                  )
                }
                className="px-3 py-2 rounded-xl bg-[#F8F9FE] dark:bg-[#14161C] border border-gray-200 dark:border-gray-700 text-xs font-semibold outline-none focus:border-indigo-500"
              >
                <option value="all">Все жанры</option>
                <option value="classic">Русская классика</option>
                <option value="scifi">Фантастика</option>
                <option value="adventure">Приключения</option>
                <option value="fairy">Сказки и притчи</option>
                <option value="drama">Драматургия</option>
              </select>

              <select
                value={bookCurriculumFilter}
                onChange={(e) => setBookCurriculumFilter(e.target.value as 'all' | 'curriculum' | 'extra')}
                className="px-3 py-2 rounded-xl bg-[#F8F9FE] dark:bg-[#14161C] border border-gray-200 dark:border-gray-700 text-xs font-semibold outline-none focus:border-indigo-500"
              >
                <option value="all">Любая программа</option>
                <option value="curriculum">Школьная программа</option>
                <option value="extra">Внеклассное чтение</option>
              </select>

              <select
                value={bookSortBy}
                onChange={(e) => setBookSortBy(e.target.value as 'newest' | 'title' | 'author' | 'grade')}
                className="px-3 py-2 rounded-xl bg-[#F8F9FE] dark:bg-[#14161C] border border-gray-200 dark:border-gray-700 text-xs font-semibold outline-none focus:border-indigo-500"
              >
                <option value="newest">Сначала новые</option>
                <option value="title">По названию (А–Я)</option>
                <option value="author">По автору (А–Я)</option>
                <option value="grade">По классу</option>
              </select>
            </div>

            <div className="flex items-center justify-between text-xs text-gray-500">
              <span className="inline-flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-indigo-500" />
                <span>
                  Показано: <b className="text-gray-800 dark:text-gray-200">{filteredBooks.length}</b> из {booksList.length}
                </span>
              </span>
              {hasActiveBookFilters && (
                <button
                  type="button"
                  onClick={resetBookFilters}
                  className="text-indigo-600 dark:text-indigo-400 hover:underline font-bold"
                >
                  Сбросить фильтры
                </button>
              )}
            </div>

            {isLoadingList ? (
              <div className="py-12 text-center text-xs text-gray-400">Загрузка книг...</div>
            ) : filteredBooks.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-sm font-bold text-gray-600 dark:text-gray-400">Книги не найдены</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {filteredBooks.map((book) => (
                  <div
                    key={book.id}
                    className="p-4 rounded-2xl border border-gray-100 dark:border-gray-800 bg-[#F8F9FE]/60 dark:bg-[#16181F] flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-indigo-200 transition-all"
                  >
                    <div className="flex items-center gap-4">
                      <div
                        style={{ background: book.cover_gradient || COVER_GRADIENTS[0].value }}
                        className="w-12 h-16 rounded-r-md rounded-l-sm shrink-0 shadow-md flex items-center justify-center text-white text-[9px] font-serif font-bold text-center p-1 leading-tight"
                      >
                        {book.title.slice(0, 14)}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-sm text-gray-900 dark:text-white">{book.title}</h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800">
                            {book.grade} кл
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">
                            {book.category_name || CATEGORY_MAP[book.category] || 'Классика'}
                          </span>
                          {book.curriculum && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 flex items-center gap-1">
                              <GraduationCap className="w-3 h-3" /> Программа
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500 font-medium">{book.author}</div>
                        <p className="text-[11px] text-gray-400 line-clamp-1 max-w-xl">{book.synopsis}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <button
                        onClick={() => setEditingBook(book)}
                        className="px-3.5 py-2 rounded-xl bg-white dark:bg-[#232630] border border-gray-200 dark:border-gray-700 hover:border-indigo-500 text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5 shadow-sm"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Изменить</span>
                      </button>

                      <button
                        onClick={() => setDeletingBook(book)}
                        className="px-3.5 py-2 rounded-xl bg-red-50 dark:bg-red-950/30 hover:bg-red-100 text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Удалить</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ВКЛАДКА 2: ДОБАВЛЕНИЕ КНИГИ */}
        {canManageLibrary && activeMode === 'add' && (
          <div className="bg-white dark:bg-[#1C1F26] p-8 rounded-[28px] shadow-sm border border-gray-200/80 dark:border-gray-800">
            <form onSubmit={handleAddSubmit} className="space-y-5">
              <div className="border-2 border-dashed border-indigo-200 dark:border-indigo-900/50 rounded-2xl p-6 text-center bg-indigo-50/30 dark:bg-indigo-950/10">
                <input
                  type="file"
                  id="bookFileInput"
                  accept=".fb2,.txt,text/xml"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <label htmlFor="bookFileInput" className="cursor-pointer flex flex-col items-center gap-2">
                  <div className="w-12 h-12 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow-md">
                    <FileText className="w-6 h-6" />
                  </div>
                  <span className="font-bold text-sm text-indigo-700 dark:text-indigo-400">
                    {fileName ? fileName : 'Нажмите, чтобы выбрать файл .fb2'}
                  </span>
                </label>
              </div>

              {parsedChapters.length > 0 && (() => {
                const frontMatterCount = parsedChapters.filter((ch) => ch.isFrontMatter).length;
                return (
                  <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200 text-xs border border-emerald-200 dark:border-emerald-900/50 overflow-hidden">
                    <div className="p-4 font-semibold flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          Распознано глав/произведений: <b>{parsedChapters.length}</b>
                        </span>
                        {frontMatterCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-[11px] font-bold">
                            Предисловие: {frontMatterCount}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowParsedChapters((prev) => !prev)}
                        className="px-2.5 py-1 rounded-xl bg-white/80 dark:bg-black/25 border border-emerald-300/70 dark:border-emerald-800 text-[11px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-white transition-colors"
                      >
                        {showParsedChapters ? 'Скрыть главы' : 'Настроить предисловие / главы'}
                      </button>
                    </div>

                    {showParsedChapters && (
                      <div className="px-4 pb-4 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/40 space-y-2">
                        <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                          Главы с отметкой «Предисловие» можно пропускать при старте чтения без предупреждения о перескоке.
                        </p>
                        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                          {parsedChapters.map((ch, idx) => (
                            <div
                              key={`${idx}-${ch.title}`}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/85 dark:bg-[#16181F] border border-emerald-200/60 dark:border-gray-800"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span className="text-[10px] font-mono text-gray-400 shrink-0">
                                  #{idx + 1}
                                </span>
                                <span className="truncate font-semibold text-gray-800 dark:text-gray-200">
                                  {ch.title}
                                </span>
                                <span className="text-[10px] text-gray-400 shrink-0">
                                  ({ch.paragraphs.length} абз.)
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setParsedChapters((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, isFrontMatter: !item.isFrontMatter } : item
                                      )
                                    )
                                  }
                                  className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                                    ch.isFrontMatter
                                      ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700'
                                      : 'bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-amber-50'
                                  }`}
                                  title="Отметить главу как предисловие (пропуск не вызовет предупреждение)"
                                >
                                  {ch.isFrontMatter ? '✓ Предисловие' : 'Предисловие'}
                                </button>
                                {parsedChapters.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setParsedChapters((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                    className="p-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                                    title="Удалить эту секцию из книги"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-gray-600 dark:text-gray-400">Название книги</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 dark:text-gray-400">Автор</label>
                  <input
                    type="text"
                    required
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-gray-600 dark:text-gray-400">Класс</label>
                  <select
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  >
                    <option value="1-4">1–4 класс</option>
                    <option value="5-7">5–7 класс</option>
                    <option value="8-9">8–9 класс</option>
                    <option value="10-11">10–11 класс</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 dark:text-gray-400">Жанр</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  >
                    <option value="classic">Русская классика</option>
                    <option value="scifi">Фантастика</option>
                    <option value="adventure">Приключения</option>
                    <option value="fairy">Сказки и притчи</option>
                    <option value="drama">Драматургия</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-gray-600 dark:text-gray-400">Описание</label>
                <textarea
                  rows={2}
                  value={synopsis}
                  onChange={(e) => setSynopsis(e.target.value)}
                  className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCurriculum}
                  onChange={(e) => setIsCurriculum(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                  Входит в школьную программу (показывается во вкладке «Школьная программа»)
                </span>
              </label>

              <div className="space-y-2 pt-1">
                <label className="text-xs font-bold text-gray-600 dark:text-gray-400 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-indigo-600" /> Цвет обложки:
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {COVER_GRADIENTS.map((g) => {
                    const isSelected = selectedGradient === g.value;
                    return (
                      <button
                        key={g.name}
                        type="button"
                        onClick={() => setSelectedGradient(g.value)}
                        style={{ background: g.value }}
                        className={`h-9 px-3.5 rounded-xl text-white text-[11px] font-bold transition-all shadow-sm flex items-center gap-1.5 ${
                          isSelected ? 'ring-2 ring-indigo-600 ring-offset-2 scale-105' : 'opacity-85 hover:opacity-100'
                        }`}
                      >
                        {isSelected && <span>✓</span>}
                        <span>{g.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={loadingUpload || parsedChapters.length === 0}
                className="w-full py-3.5 rounded-2xl bg-[#3F51B5] text-white font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-md disabled:opacity-40"
              >
                <Upload className="w-4 h-4" />
                {loadingUpload ? 'Публикация...' : 'Опубликовать книгу'}
              </button>

              {uploadStatus === 'success' && (
                <div className="p-3 rounded-xl bg-emerald-50 text-emerald-800 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Книга успешно добавлена в базу!
                </div>
              )}
            </form>
          </div>
        )}

        {/* ВКЛАДКА 3: ЦИТАТЫ ДНЯ */}
        {canManageLibrary && activeMode === 'quotes' && (
          <div className="bg-white dark:bg-[#1C1F26] p-6 sm:p-8 rounded-[28px] shadow-sm border border-gray-200/80 dark:border-gray-800 space-y-6">
            <form onSubmit={handleAddQuote} className="p-5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/10 border border-amber-200/70 dark:border-amber-900/30 space-y-4">
              <h3 className="font-bold text-sm text-amber-900 dark:text-amber-300">Добавить новую цитату</h3>
              <div>
                <textarea
                  rows={2}
                  required
                  value={quoteText}
                  onChange={(e) => setQuoteText(e.target.value)}
                  placeholder="Текст цитаты (без кавычек)..."
                  className="w-full px-4 py-2.5 rounded-xl border border-amber-200 dark:border-gray-700 bg-white dark:bg-[#16181F] text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={quoteAuthor}
                  onChange={(e) => setQuoteAuthor(e.target.value)}
                  placeholder="Автор (напр. А.С. Пушкин)"
                  className="px-4 py-2 rounded-xl border border-amber-200 dark:border-gray-700 bg-white dark:bg-[#16181F] text-sm"
                />
                <input
                  type="text"
                  value={quoteWork}
                  onChange={(e) => setQuoteWork(e.target.value)}
                  placeholder="Произведение (напр. «Евгений Онегин»)"
                  className="px-4 py-2 rounded-xl border border-amber-200 dark:border-gray-700 bg-white dark:bg-[#16181F] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={isAddingQuote}
                className="px-5 py-2.5 rounded-xl bg-amber-800 hover:bg-amber-900 text-white text-xs font-bold transition-colors"
              >
                {isAddingQuote ? 'Сохранение...' : '+ Добавить цитату'}
              </button>
            </form>

            <div className="space-y-2.5">
              {quotesList.map((q) => (
                <div key={q.id} className="p-4 rounded-2xl border border-gray-100 dark:border-gray-800 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-serif italic text-sm text-gray-800 dark:text-gray-200">«{q.text}»</p>
                    <p className="text-xs text-gray-500 mt-1 font-bold">
                      {q.author} <span className="font-normal">• {q.work}</span>
                    </p>
                  </div>
                  <button
                    onClick={() => handleDeleteQuote(q.id)}
                    className="p-2 rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                    title="Удалить цитату"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ВКЛАДКА 4: ТАБЛИЦА УЧЕНИКОВ И КОМПАКТНЫЙ ПРОГРЕСС */}
        {activeMode === 'students' && (
          <AdminStudentsTab
            students={visibleStudents}
            books={booksList.map((b) => ({
              id: b.id,
              title: b.title,
              author: b.author,
              total_pages: b.total_pages ?? null,
              total_chapters: b.total_chapters ?? null,
            }))}
            messagesByStudent={messagesByStudent}
            adjustmentsByStudent={adjustmentsByStudent}
            messageTemplates={MESSAGE_TEMPLATES}
            restrictedClasses={
              isClassRestrictedCurator ? currentAdmin?.assigned_classes : undefined
            }
            onRefresh={fetchActivity}
            onOpenMessageModal={openMessageModal}
            onDeleteStudentMessage={handleDeleteStudentMessage}
            onOpenProgressEditor={(student, row) =>
              setProgressEditorTarget({ student, row })
            }
            onResetBookProgress={handleResetBookProgress}
          />
        )}

        {/* ВКЛАДКА 4.5: АУДИТ НАКРУТОК И МАССОВЫЙ ОТКАТ */}
        {activeMode === 'audit' && (
          <AdminCheatAuditTab
            canSyncBookStats={canManageLibrary}
            onFlaggedCountChange={setAuditFlaggedCount}
            onDataChanged={async () => {
              invalidateBooksCache();
              await Promise.all([fetchActivity(), fetchBooks()]);
            }}
          />
        )}

        {/* ВКЛАДКА 5: УПРАВЛЕНИЕ АДМИНИСТРАТОРАМИ (ТОЛЬКО ГЛАВНЫЙ АДМИН) */}
        {isSuperadmin && activeMode === 'admins' && (
          <AdminsManagerTab
            onAdminsCountChange={setAdminsCount}
            availableClasses={allStudentClasses}
          />
        )}

      </div>

      {/* МОДАЛКА РЕДАКТИРОВАНИЯ КНИГИ */}
      {editingBook && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1C1F26] w-full max-w-lg rounded-[28px] p-6 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-3">
              <h3 className="font-extrabold text-lg">Редактировать книгу</h3>
              <button onClick={() => setEditingBook(null)} className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-gray-100 dark:hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-gray-500">Название</label>
                <input
                  type="text"
                  required
                  value={editingBook.title}
                  onChange={(e) => setEditingBook({ ...editingBook, title: e.target.value })}
                  className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-gray-500">Автор</label>
                  <input
                    type="text"
                    required
                    value={editingBook.author}
                    onChange={(e) => setEditingBook({ ...editingBook, author: e.target.value })}
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-500">Класс</label>
                  <select
                    value={editingBook.grade}
                    onChange={(e) => setEditingBook({ ...editingBook, grade: e.target.value })}
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  >
                    <option value="1-4">1–4 класс</option>
                    <option value="5-7">5–7 класс</option>
                    <option value="8-9">8–9 класс</option>
                    <option value="10-11">10–11 класс</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-500">Жанр</label>
                  <select
                    value={editingBook.category || 'classic'}
                    onChange={(e) =>
                      setEditingBook({
                        ...editingBook,
                        category: e.target.value,
                        category_name: CATEGORY_MAP[e.target.value] || 'Русская классика',
                      })
                    }
                    className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                  >
                    <option value="classic">Русская классика</option>
                    <option value="scifi">Фантастика</option>
                    <option value="adventure">Приключения</option>
                    <option value="fairy">Сказки и притчи</option>
                    <option value="drama">Драматургия</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-gray-500">Описание</label>
                <textarea
                  rows={3}
                  value={editingBook.synopsis}
                  onChange={(e) => setEditingBook({ ...editingBook, synopsis: e.target.value })}
                  className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingBook.curriculum)}
                  onChange={(e) => setEditingBook({ ...editingBook, curriculum: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                  Входит в школьную программу
                </span>
              </label>

              <div className="space-y-2">
                <label className="text-xs font-bold text-gray-500">Цвет обложки:</label>
                <div className="flex flex-wrap gap-2">
                  {COVER_GRADIENTS.map((g) => {
                    const isSelected = editingBook.cover_gradient === g.value;
                    return (
                      <button
                        key={g.name}
                        type="button"
                        onClick={() => setEditingBook({ ...editingBook, cover_gradient: g.value })}
                        style={{ background: g.value }}
                        className={`h-8 px-3 rounded-lg text-white text-[11px] font-bold transition-all ${
                          isSelected ? 'ring-2 ring-indigo-600 ring-offset-2 scale-105' : 'opacity-80'
                        }`}
                      >
                        {isSelected && '✓ '} {g.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingBook(null)}
                  className="flex-1 py-2.5 rounded-xl border border-gray-300 text-xs font-bold"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
                >
                  {isSavingEdit ? 'Сохранение...' : 'Сохранить'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* МОДАЛКА ОТПРАВКИ СООБЩЕНИЯ УЧЕНИКУ */}
      {messageTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1C1F26] w-full max-w-lg rounded-[28px] p-6 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-3">
              <div>
                <h3 className="font-extrabold text-base text-gray-900 dark:text-white flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#3F51B5]" />
                  <span>Сообщение ученику</span>
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Кому: <b>{messageTarget.student.full_name}</b> ({messageTarget.student.grade_class})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMessageTarget(null)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-gray-100 dark:hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {messageTarget.bookTitle && (
              <div className="px-3 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 text-xs font-semibold flex items-center justify-between gap-2">
                <span>📖 Книга: {messageTarget.bookTitle}</span>
                <button
                  type="button"
                  onClick={() =>
                    setMessageTarget({ ...messageTarget, bookId: null, bookTitle: null })
                  }
                  className="text-[11px] opacity-70 hover:opacity-100"
                >
                  Убрать
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-gray-500">Быстрые шаблоны:</div>
              <div className="flex flex-wrap gap-1.5">
                {MESSAGE_TEMPLATES.map((tpl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setMessageDraft(tpl)}
                    className="px-2.5 py-1 rounded-xl bg-gray-100 dark:bg-white/10 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-[11px] text-left text-gray-700 dark:text-gray-200 transition-colors"
                  >
                    {tpl.slice(0, 48)}…
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleSendStudentMessage} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-gray-500">Текст сообщения</label>
                <textarea
                  rows={4}
                  required
                  value={messageDraft}
                  onChange={(e) => setMessageDraft(e.target.value)}
                  placeholder="Напишите замечание или комментарий ученику — оно появится у него в личном профиле..."
                  className="mt-1 w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent text-sm outline-none focus:border-indigo-500"
                />
              </div>

              {messageError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs font-semibold">
                  {messageError}
                </div>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setMessageTarget(null)}
                  className="flex-1 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 text-xs font-bold"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={isSendingMessage || !messageDraft.trim()}
                  className="flex-1 py-2.5 rounded-xl bg-[#3F51B5] hover:bg-[#303F9F] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSendingMessage ? 'Отправка...' : 'Отправить ученику'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* МОДАЛКА РЕДАКТИРОВАНИЯ / ВОССТАНОВЛЕНИЯ ПРОГРЕССА УЧЕНИКА */}
      {progressEditorTarget && (
        <AdminProgressEditorModal
          studentId={progressEditorTarget.student.id}
          studentName={progressEditorTarget.student.full_name}
          studentGradeClass={progressEditorTarget.student.grade_class}
          books={booksList.map((b) => ({
            id: b.id,
            title: b.title,
            author: b.author,
          }))}
          existingRows={progressEditorTarget.student.reading_progress || []}
          initialRow={progressEditorTarget.row}
          onClose={() => setProgressEditorTarget(null)}
          onSaved={fetchActivity}
        />
      )}

      {/* МОДАЛКА УДАЛЕНИЯ КНИГИ */}
      {deletingBook && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1C1F26] w-full max-w-sm rounded-[28px] p-6 shadow-2xl border border-red-200 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-base">Удалить книгу?</h3>
              <p className="text-xs text-gray-500 mt-1">
                Вы действительно хотите удалить <b>«{deletingBook.title}»</b>?
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setDeletingBook(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-300 text-xs font-bold"
              >
                Отмена
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700"
              >
                {isDeleting ? 'Удаление...' : 'Да, удалить'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
