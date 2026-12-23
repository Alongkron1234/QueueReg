import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { Loader2 } from 'lucide-react';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { HeaderBar } from '../components/HeaderBar';
import { DAYS, MAX_CREDITS, creditsOf, overlaps, parseDayTime, type MyEnrollment } from '../lib/schedule';

const HOUR_PX = 56;

export const SchedulePage: React.FC = () => {
  const { user } = useAuth();
  const [items, setItems] = useState<MyEnrollment[]>([]);
  const [queued, setQueued] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = async () => {
    try {
      const [mine, queue] = await Promise.all([
        api.get('/registrations/my-enrollments'),
        api.get('/registrations/active-queue'),
      ]);
      setItems(mine.data);
      setQueued(queue.data.filter((e: any) => e.eventType === 'queued'));
      setError(false);
    } catch (err) {
      console.error('Error loading schedule:', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!user) return;
    const socket: Socket = io('http://localhost:3000');
    socket.on('connect', () => socket.emit('join_student', { studentId: user.id }));
    socket.on('registration_result', () => load());
    return () => {
      socket.disconnect();
    };
  }, [user]);

  const timed = items.flatMap((e) => {
    const slot = parseDayTime(e.section.dayTime);
    return slot ? [{ e, slot }] : [];
  });
  const untimed = items.filter((e) => !parseDayTime(e.section.dayTime));
  const days = DAYS.filter((d, i) => i < 5 || timed.some((t) => t.slot.days.includes(d.key)));
  const first = Math.min(8, ...timed.map((t) => Math.floor(t.slot.start / 60)));
  const last = Math.max(17, ...timed.map((t) => Math.ceil(t.slot.end / 60)));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const hasClash = timed.some((a) =>
    timed.some((b) => a.e.id !== b.e.id && overlaps(a.e.section.dayTime, b.e.section.dayTime)),
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <HeaderBar />

      <div className="mb-6">
        <h1 className="text-3xl font-black text-gray-900 tracking-tight">ตารางเรียน</h1>
        <p className="text-sm text-gray-500 mt-1">
          {creditsOf(items)} / {MAX_CREDITS} หน่วยกิต · กรอบเส้นประคือคิวสำรอง
        </p>
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-2xl bg-red-50 border border-red-100 p-4 text-sm font-semibold text-red-700">
          โหลดตารางเรียนไม่สำเร็จ ลองรีเฟรชหน้า
        </p>
      )}
      {queued.length > 0 && (
        <p role="status" className="mb-4 flex items-center gap-2 rounded-2xl bg-orange-50 border border-orange-100 p-4 text-sm font-semibold text-[#b83a00]">
          <Loader2 className="w-4 h-4 animate-spin" />
          รอประมวลผล {queued.length} คำขอ: {queued.map((q) => q.section?.course?.courseCode).join(', ')}
        </p>
      )}
      {hasClash && (
        <p className="mb-4 rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm font-semibold text-amber-800">
          มีวิชาที่เวลาเรียนชนกัน ตรวจสอบและถอนได้ที่หน้า "วิชาของฉัน"
        </p>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-8 h-8 text-[#b83a00] animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 text-center border border-gray-100 shadow-sm">
          <p className="text-sm text-gray-500 mb-4">ยังไม่มีวิชาในตาราง</p>
          <Link to="/courses" className="inline-block py-3 px-5 rounded-xl bg-[#b83a00] text-white text-sm font-bold">
            ไปเลือกวิชา
          </Link>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-4 overflow-x-auto">
          <div className="flex min-w-[40rem]">
            <div className="w-14 shrink-0 pt-9">
              {hours.map((h) => (
                <div key={h} style={{ height: HOUR_PX }} className="text-xs text-gray-400">
                  {String(h).padStart(2, '0')}:00
                </div>
              ))}
            </div>
            {days.map((day) => {
              const blocks = timed
                .filter((t) => t.slot.days.includes(day.key))
                .sort((a, b) => a.slot.start - b.slot.start);
              return (
                <div key={day.key} className="flex-1 border-l border-gray-100">
                  <h2 className="h-9 text-center text-sm font-bold text-gray-700">{day.label}</h2>
                  <div className="relative" style={{ height: hours.length * HOUR_PX }}>
                    {hours.map((h) => (
                      <div key={h} style={{ height: HOUR_PX }} className="border-t border-gray-100" />
                    ))}
                    {blocks.map(({ e, slot }, index) => {
                      // Overlapping classes share the column side by side
                      const group = blocks.filter((o) => o.slot.start < slot.end && slot.start < o.slot.end);
                      const position = group.findIndex((o) => o.e.id === e.id);
                      const waiting = e.status === 'waitlisted';
                      return (
                        <div
                          key={`${e.id}-${index}`}
                          title={`${e.section.course.courseName} · ${e.section.dayTime}`}
                          className={`absolute overflow-hidden rounded-lg border p-1 text-[11px] leading-tight break-all ${
                            waiting
                              ? 'border-dashed border-amber-400 bg-amber-50 text-amber-900'
                              : 'border-orange-200 bg-orange-50 text-[#8c2800]'
                          }`}
                          style={{
                            top: ((slot.start - first * 60) / 60) * HOUR_PX,
                            height: ((slot.end - slot.start) / 60) * HOUR_PX,
                            left: `${(position / group.length) * 100}%`,
                            width: `${100 / group.length}%`,
                          }}
                        >
                          <p className="font-bold">{e.section.course.courseCode}</p>
                          <p>กลุ่ม {e.section.sectionCode}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {untimed.length > 0 && (
        <p className="mt-4 text-sm text-gray-500">
          ยังไม่ระบุเวลาเรียน: {untimed.map((e) => e.section.course.courseCode).join(', ')}
        </p>
      )}
    </div>
  );
};
