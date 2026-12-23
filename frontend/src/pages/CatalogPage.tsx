import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { HeaderBar } from '../components/HeaderBar';
import { useAuth } from '../context/AuthContext';
import {
  Search,
  Clock,
  PlusCircle,
  XCircle,
  Users,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { io, Socket } from 'socket.io-client';
import { MAX_CREDITS, creditsOf, overlaps, type MyEnrollment } from '../lib/schedule';

interface Section {
  id: string;
  sectionCode: string;
  instructorName?: string;
  dayTime?: string;
  maxCapacity: number;
  remainingSeats?: number;
  registrationOpenAt: string;
  registrationCloseAt: string;
}

interface Course {
  id: string;
  courseCode: string;
  courseName: string;
  credits: number;
  sections: Section[];
}

const formatRemainingDays = (closeAtStr?: string) => {
  if (!closeAtStr) return null;
  const now = new Date();
  const closeAt = new Date(closeAtStr);
  const diffMs = closeAt.getTime() - now.getTime();

  if (diffMs <= 0) {
    return { isClosed: true, text: 'ปิดลงทะเบียนแล้ว', colorClass: 'text-red-500 bg-red-50 border-red-100' };
  }

  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays >= 1) {
    return {
      isClosed: false,
      text: `เหลืออีก ${diffDays} วัน ถึงปิดลงทะเบียน`,
      colorClass: 'text-amber-700 bg-amber-50 border-amber-100',
    };
  } else if (diffHours >= 1) {
    return {
      isClosed: false,
      text: `เหลืออีก ${diffHours} ชั่วโมง ถึงปิดลงทะเบียน`,
      colorClass: 'text-orange-700 bg-orange-50 border-orange-100',
    };
  } else {
    const diffMinutes = Math.max(1, Math.floor(diffMs / (1000 * 60)));
    return {
      isClosed: false,
      text: `เหลืออีก ${diffMinutes} นาที ถึงปิดลงทะเบียน`,
      colorClass: 'text-red-600 bg-red-50 border-red-200 animate-pulse',
    };
  }
};

const PAGE_SIZE = 20;
const FILTERS = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'available', label: 'ยังมีที่ว่าง' },
  { key: 'noclash', label: 'ไม่ชนตารางฉัน' },
];

export const CatalogPage: React.FC = () => {
  const [courses, setCourses] = useState<Course[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [openCourseId, setOpenCourseId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const latestRequest = useRef(0);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [enrollments, setEnrollments] = useState<MyEnrollment[]>([]);
  // Requests waiting in the queue, and the last failure message, per section
  const [pending, setPending] = useState<Record<string, string>>({});
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  const { user } = useAuth();

  const fetchUserEnrollments = async () => {
    if (!user) return;
    try {
      const res = await api.get('/registrations/my-enrollments');
      setEnrollments(res.data);
    } catch (err) {
      console.error('Error fetching user enrollments:', err);
    }
  };

  // Show a queued request's outcome on its own card. Safe to call twice.
  const finishRequest = (sectionId: string, status: string, reason?: string, position?: number) => {
    setPending((prev) => {
      const next = { ...prev };
      delete next[sectionId];
      return next;
    });
    if (status === 'rejected') {
      setFailures((prev) => ({ ...prev, [sectionId]: reason || 'ลงทะเบียนไม่สำเร็จ' }));
      setToast({ ok: false, text: reason || 'ลงทะเบียนไม่สำเร็จ' });
    } else {
      setToast({
        ok: true,
        text: status === 'waitlisted' ? `เต็มแล้ว คุณอยู่คิวสำรองอันดับ ${position ?? ''}` : 'ลงทะเบียนสำเร็จ ได้ที่นั่งแล้ว',
      });
    }
    fetchUserEnrollments();
  };

  // Search, filter and paging all happen on the server
  const fetchCourses = async () => {
    const request = ++latestRequest.current;
    try {
      const { data } = await api.get('/courses/search', {
        params: { q: searchQuery, filter, limit },
      });
      if (request !== latestRequest.current) return; // a newer search is running
      setCourses(data.items);
      setTotal(data.total);
      setLoadError(false);
    } catch (err) {
      console.error('Error fetching courses:', err);
      if (request === latestRequest.current) setLoadError(true);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    // Wait for typing to pause before searching
    const timer = setTimeout(fetchCourses, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, filter, limit]);

  useEffect(() => {
    fetchUserEnrollments();
  }, [user]);

  const sectionIds = courses.flatMap((c) => c.sections.map((x) => x.id)).join(',');

  // Listen to Real-time WebSocket for Seat Updates & Personal Registration Result
  useEffect(() => {
    if (!user) return;

    const socket: Socket = io('http://localhost:3000');

    socket.on('connect', () => {
      // Join student personal room
      socket.emit('join_student', { studentId: user.id });

      // Join section rooms for seat updates
      sectionIds
        .split(',')
        .filter(Boolean)
        .forEach((sectionId) => socket.emit('join_section', { sectionId }));
    });

    // Handle Seat Updates
    socket.on('seat_count_updated', (data: { sectionId: string; remainingSeats: number }) => {
      setCourses((prevCourses) =>
        prevCourses.map((c) => ({
          ...c,
          sections: c.sections.map((s) =>
            s.id === data.sectionId ? { ...s, remainingSeats: data.remainingSeats } : s,
          ),
        })),
      );
      fetchUserEnrollments();
    });

    // Handle Personal Registration Result
    socket.on('registration_result', (data: any) => {
      finishRequest(data.sectionId, data.status, data.reason, data.waitlistPosition);
    });

    return () => {
      socket.disconnect();
    };
  }, [user, sectionIds]);

  // Fallback in case the WebSocket result never arrives
  useEffect(() => {
    const waiting = Object.entries(pending);
    if (waiting.length === 0) return;
    const timer = setInterval(() => {
      waiting.forEach(async ([sectionId, requestId]) => {
        if (!requestId) return;
        try {
          const { data } = await api.get(`/registrations/${requestId}/status`);
          if (data.status !== 'queued') {
            finishRequest(sectionId, data.status, data.detail?.reason, data.detail?.waitlistPosition);
          }
        } catch {
          // try again on the next tick
        }
      });
    }, 3000);
    return () => clearInterval(timer);
  }, [pending]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleRegister = async (sectionId: string) => {
    setConfirmingId(null);
    setPending((prev) => ({ ...prev, [sectionId]: '' }));
    setFailures((prev) => ({ ...prev, [sectionId]: '' }));
    try {
      const res = await api.post('/registrations', { sectionId });
      // Skip if the WebSocket result already cleared it
      setPending((prev) => (sectionId in prev ? { ...prev, [sectionId]: res.data.requestId } : prev));
    } catch (err: any) {
      const reason =
        err.response?.status === 429
          ? 'กดเร็วเกินไป รอ 1 วินาทีแล้วกดใหม่'
          : err.response?.data?.message || 'ส่งคำขอไม่สำเร็จ';
      finishRequest(sectionId, 'rejected', reason);
    }
  };

  const usedCredits = creditsOf(enrollments);
  const confirmedCount = enrollments.filter((e) => e.status === 'confirmed').length;
  const waitingCount = enrollments.length - confirmedCount;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* Top Header Bar */}
      <HeaderBar />

      {/* Page Title Section */}
      <div className="mb-8">
        <h1 className="text-3xl font-black text-gray-900 tracking-tight">ค้นหารายชื่อวิชา</h1>
        <p className="text-sm text-gray-500 mt-1">
          ค้นหาวิชา กดที่ชื่อวิชาเพื่อดูกลุ่มเรียน แล้วกด "ลงทะเบียน"
        </p>
      </div>

      {/* Registration summary */}
      <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100 mb-4 flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex-1">
          <div className="flex items-baseline justify-between text-sm mb-2">
            <span className="font-bold text-gray-900">
              หน่วยกิตที่ใช้ {usedCredits} / {MAX_CREDITS}
            </span>
            <span className="text-xs text-gray-500">
              ได้ที่นั่ง {confirmedCount} วิชา · คิวสำรอง {waitingCount} วิชา
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#b83a00] transition-all"
              style={{ width: `${Math.min(100, (usedCredits / MAX_CREDITS) * 100)}%` }}
            />
          </div>
        </div>
        <Link
          to="/registrations"
          className="shrink-0 py-2.5 px-4 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#b83a00] text-sm font-bold flex items-center justify-center gap-2"
        >
          <CalendarDays className="w-4 h-4" />
          ดูตารางเรียน
        </Link>
      </div>

      {/* Search first, then open one course */}
      <div className="relative mb-3">
        <input
          type="search"
          aria-label="ค้นหาวิชา"
          placeholder="ค้นหารหัสวิชา ชื่อวิชา หรืออาจารย์"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setLimit(PAGE_SIZE);
          }}
          className="w-full bg-white text-sm rounded-2xl border border-gray-200 py-3.5 pl-11 pr-4 focus:outline-none focus:ring-2 focus:ring-[#b83a00]"
        />
        <Search className="w-4 h-4 text-gray-400 absolute left-4 top-4" />
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            aria-pressed={filter === f.key}
            onClick={() => {
              setFilter(f.key);
              setLimit(PAGE_SIZE);
            }}
            className={`px-4 py-1.5 rounded-full text-sm font-bold border ${
              filter === f.key
                ? 'bg-[#b83a00] border-[#b83a00] text-white'
                : 'bg-white border-gray-200 text-gray-700 hover:bg-orange-50'
            }`}
          >
            {f.label}
          </button>
        ))}
        <span role="status" className="text-xs text-gray-500 ml-auto">
          {loading ? '' : `พบ ${total} วิชา`}
        </span>
      </div>
      {loadError && (
        <p role="alert" className="mb-3 rounded-2xl bg-red-50 border border-red-100 p-4 text-sm font-semibold text-red-700">
          โหลดรายวิชาไม่สำเร็จ ลองรีเฟรชหน้า
        </p>
      )}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-8 h-8 text-[#b83a00] animate-spin" />
        </div>
      ) : (
        /* One line per course; its sections open on demand */
        <div className="space-y-3">
          {courses.map((course) => {
            const badgeColorClass =
              course.courseCode === 'CS101'
                ? 'bg-blue-600 text-white'
                : course.courseCode === 'CS201'
                ? 'bg-orange-500 text-white'
                : course.courseCode === 'CS301'
                ? 'bg-purple-600 text-white'
                : 'bg-[#b83a00] text-white';
            const mine = enrollments.find((e) => e.section.course.courseCode === course.courseCode);
            const overLimit = usedCredits + course.credits > MAX_CREDITS;
            const open = courses.length === 1 || openCourseId === course.id;
            const freeSeats = course.sections.reduce((sum, x) => sum + Math.max(0, x.remainingSeats ?? x.maxCapacity), 0);
            const Chevron = open ? ChevronUp : ChevronDown;

            return (
              <section
                key={course.id}
                className={`bg-white rounded-2xl border shadow-sm ${open ? 'border-[#eda482]' : 'border-gray-100'}`}
              >
                <button
                  aria-expanded={open}
                  onClick={() => setOpenCourseId(open ? null : course.id)}
                  className="w-full flex items-center gap-3 p-4 text-left rounded-2xl hover:bg-orange-50/50"
                >
                  <span className={`shrink-0 px-3 py-1 rounded-xl text-xs font-extrabold ${badgeColorClass}`}>
                    {course.courseCode}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-bold text-gray-900">{course.courseName}</span>
                    <span className="block text-xs text-gray-500">
                      {course.credits} หน่วยกิต · {course.sections.length} กลุ่ม ·{' '}
                      {freeSeats > 0 ? `ว่าง ${freeSeats} ที่` : 'เต็ม'}
                    </span>
                  </span>
                  {mine && (
                    <span
                      className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-lg ${
                        mine.status === 'confirmed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {mine.status === 'confirmed' ? 'ได้ที่นั่งแล้ว' : 'อยู่ในคิว'}
                    </span>
                  )}
                  <Chevron className="w-5 h-5 shrink-0 text-[#b83a00]" />
                </button>

                {open && (
                <ul className="divide-y divide-gray-100 border-t border-gray-100 px-4">
                  {course.sections.map((section) => {
                    const countdown = formatRemainingDays(section.registrationCloseAt);
                    const isClosed = countdown?.isClosed ?? false;
                    const remaining = section.remainingSeats ?? section.maxCapacity;
                    const isFull = remaining <= 0;
                    const enrolled = enrollments.find((e) => e.sectionId === section.id);
                    const clash = enrollments.find(
                      (e) =>
                        e.section.course.courseCode !== course.courseCode &&
                        overlaps(e.section.dayTime, section.dayTime),
                    );
                    const blocked = isClosed
                      ? 'ปิดลงทะเบียนแล้ว'
                      : mine
                      ? `ลงกลุ่ม ${mine.section.sectionCode} ไว้แล้ว`
                      : overLimit
                      ? `หน่วยกิตจะเกิน ${MAX_CREDITS}`
                      : null;
                    const isPending = section.id in pending;
                    const failure = failures[section.id];

                    return (
                      <li
                        key={section.id}
                        className="py-3 grid gap-2 sm:grid-cols-[1.4fr_1.4fr_1fr_13rem] sm:items-center sm:gap-4 text-sm"
                      >
                        <div>
                          <p className="font-bold text-gray-900">กลุ่ม {section.sectionCode}</p>
                          <p className="text-xs text-gray-500">{section.instructorName || 'อาจารย์ประจำภาควิชา'}</p>
                        </div>
                        <div>
                          <p className="flex items-center gap-2 text-gray-700">
                            <Clock className="w-4 h-4 shrink-0 text-orange-500" />
                            {section.dayTime || 'ยังไม่ระบุเวลาเรียน'}
                          </p>
                          {!enrolled && !blocked && clash && (
                            <p className="flex items-center gap-2 text-xs font-semibold text-amber-800 mt-1">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              เวลาชนกับ {clash.section.course.courseCode}
                            </p>
                          )}
                        </div>
                        <div>
                          <p className={`flex items-center gap-2 font-bold ${isFull ? 'text-red-600' : 'text-emerald-700'}`}>
                            <Users className="w-4 h-4 shrink-0" />
                            {isFull ? 'เต็ม' : `เหลือ ${remaining}/${section.maxCapacity}`}
                          </p>
                          {countdown && <p className="text-xs text-gray-500">{countdown.text}</p>}
                        </div>

                        <div>
                          {enrolled ? (
                            <Link
                              to="/my-courses"
                              className={`w-full py-2.5 rounded-xl border font-bold text-sm flex items-center justify-center gap-2 ${
                                enrolled.status === 'confirmed'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              {enrolled.status === 'confirmed' ? 'ได้ที่นั่งแล้ว' : `คิวที่ ${enrolled.waitlistPosition}`}
                            </Link>
                          ) : isPending ? (
                            <p role="status" className="w-full py-2.5 rounded-xl bg-orange-50 text-[#b83a00] font-bold flex items-center justify-center gap-2">
                              <Loader2 className="w-4 h-4 animate-spin" />
                              กำลังเข้าคิว…
                            </p>
                          ) : blocked ? (
                            <p className="w-full py-2.5 px-2 rounded-xl bg-gray-100 text-gray-600 font-bold text-xs flex items-center justify-center gap-2 text-center">
                              <XCircle className="w-4 h-4 shrink-0" />
                              {blocked}
                            </p>
                          ) : confirmingId === section.id ? (
                            <div role="group" aria-label="ยืนยันการลงทะเบียน" className="rounded-xl border border-orange-200 bg-orange-50 p-2.5">
                              <p className="text-xs font-bold text-[#8c2800] mb-2 text-center">
                                {isFull ? 'ต่อคิวสำรอง' : 'ลงทะเบียน'} {course.courseCode} กลุ่ม {section.sectionCode}?
                              </p>
                              <div className="flex gap-2">
                                <button
                                  autoFocus
                                  onClick={() => handleRegister(section.id)}
                                  className="flex-1 py-2 rounded-lg bg-[#b83a00] hover:bg-[#992d00] text-white text-xs font-bold"
                                >
                                  ยืนยัน
                                </button>
                                <button
                                  onClick={() => setConfirmingId(null)}
                                  className="flex-1 py-2 rounded-lg bg-white border border-gray-200 text-gray-700 text-xs font-bold"
                                >
                                  ยกเลิก
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmingId(section.id)}
                              aria-label={`ลงทะเบียน ${course.courseCode} กลุ่ม ${section.sectionCode}`}
                              className={`w-full py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 ${
                                isFull
                                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                                  : 'bg-gradient-to-r from-[#b83a00] to-[#992d00] hover:from-[#a03200] hover:to-[#802400] text-white'
                              }`}
                            >
                              <PlusCircle className="w-4 h-4" />
                              {isFull ? 'ต่อคิวสำรอง' : 'ลงทะเบียน'}
                            </button>
                          )}
                          {failure && !enrolled && (
                            <p role="alert" className="mt-1 text-xs font-semibold text-red-700">{failure}</p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {!loading && !loadError && courses.length === 0 && (
        <p className="bg-white rounded-3xl p-8 text-center text-sm text-gray-500 border border-gray-100">
          ไม่พบวิชา ลองเปลี่ยนคำค้นหาหรือตัวกรอง
        </p>
      )}
      {!loading && courses.length < total && (
        <button
          onClick={() => setLimit(limit + PAGE_SIZE)}
          className="w-full mt-3 py-3 rounded-2xl text-sm font-bold text-[#b83a00] hover:bg-orange-50"
        >
          แสดงเพิ่มอีก {Math.min(PAGE_SIZE, total - courses.length)} วิชา
        </button>
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 left-6 sm:left-auto z-50 max-w-sm rounded-2xl px-5 py-3.5 text-sm font-bold text-white shadow-xl ${
            toast.ok ? 'bg-emerald-700' : 'bg-red-700'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};
