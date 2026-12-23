import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { GraduationCap, Lock, Mail, ArrowRight, Loader2, BookOpen, AlertCircle } from 'lucide-react';

// Demo accounts seeded by backend/prisma/seed.ts.
const DEMO_PASSWORD = 'password123';
const DEMO_ACCOUNTS = [
  { email: 'somsak@student.ac.th', label: 'นักศึกษาปี 4', name: '🎓 สมศักดิ์', color: 'bg-orange-50 text-[#b83a00] hover:bg-orange-100' },
  { email: 'chujai@student.ac.th', label: 'นักศึกษาปี 1', name: '🎓 ชูใจ', color: 'bg-blue-50 text-blue-700 hover:bg-blue-100' },
  { email: 'admin@coursereg.ac.th', label: 'ผู้ดูแลระบบ', name: '🔑 Admin', color: 'bg-purple-50 text-purple-700 hover:bg-purple-100' },
];

export const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await login(email, password);
      navigate('/courses');
    } catch (err: any) {
      setError(err.response?.data?.message || 'อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickLogin = async (quickEmail: string) => {
    setEmail(quickEmail);
    setPassword(DEMO_PASSWORD);
    setError('');
    setLoading(true);

    try {
      await login(quickEmail, DEMO_PASSWORD);
      navigate('/courses');
    } catch (err: any) {
      setError(err.response?.data?.message || 'เข้าสู่ระบบด้วยบัญชีทดลองไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page flex min-h-screen items-center justify-center bg-[#f4f4f8] p-4 sm:p-6 lg:p-8">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-gray-100 bg-white shadow-xl md:grid-cols-2">
        <section
          aria-label="เกี่ยวกับระบบ"
          className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#f8ede6] via-[#f0dcd0] to-[#e8cbbe] p-12 md:flex"
        >
          <div className="z-10 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#b83a00] text-white shadow-md">
              <GraduationCap className="h-5 w-5" aria-hidden />
            </span>
            <span className="text-xl font-extrabold tracking-tight text-[#b83a00]">QueueReg</span>
          </div>

          <div className="z-10 my-8 flex flex-col items-center text-center">
            <div className="mb-6 flex h-64 w-64 flex-col items-center justify-center rounded-3xl border border-white/60 bg-white/70 p-6 shadow-lg backdrop-blur-md">
              <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-orange-100 text-[#b83a00]">
                <BookOpen className="h-10 w-10" aria-hidden />
              </div>
              <p className="text-lg font-bold text-[#1a1b20]">Academic Portal</p>
              <p className="mt-1 text-xs text-[#5c5f69]">High-Concurrency Registration System</p>
            </div>
            <p className="max-w-xs text-sm font-medium text-[#44464f]">
              ระบบลงทะเบียนเรียนอัจฉริยะ รองรับคำขอพร้อมกัน ไร้กังวลเรื่องค้างหรือเก้าอี้เกิน
            </p>
          </div>

          <p className="z-10 text-center text-xs text-[#5c5f69]">ระบบลงทะเบียนเรียน QueueReg</p>

          <div aria-hidden className="absolute -bottom-12 -left-12 h-48 w-48 rounded-full bg-orange-400/20 blur-2xl" />
          <div aria-hidden className="absolute -top-12 -right-12 h-48 w-48 rounded-full bg-red-400/20 blur-2xl" />
        </section>

        <div className="flex flex-col justify-center p-6 sm:p-10">
          <div className="mb-6 flex items-center gap-2.5 md:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#b83a00] text-white">
              <GraduationCap className="h-5 w-5" aria-hidden />
            </span>
            <span className="text-lg font-bold text-[#1a1b20]">QueueReg</span>
          </div>

          <h1 className="text-2xl font-extrabold tracking-tight text-[#1a1b20] sm:text-3xl">เข้าสู่ระบบ</h1>
          <p className="mt-1.5 text-sm text-[#44464f]">ใช้อีเมลมหาวิทยาลัยและรหัสผ่านของคุณ</p>

          {error && (
            <div className="mt-5">
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-[#f3c1bd] bg-[#fdecea] px-4 py-3 text-sm font-medium text-[#b3261e]"
              >
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
                <p>{error}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-email" className="mb-1.5 block text-sm font-medium text-[#1a1b20]">
                อีเมล
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#5c5f69]"
                  aria-hidden
                />
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="username"
                  placeholder="somsak@student.ac.th"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-transparent bg-[#f3f3f8] py-2.5 pr-3.5 pl-10 text-sm text-[#1a1b20] transition-colors placeholder:text-[#5c5f69] focus:border-[#b83a00] focus:bg-white focus:outline-2 focus:outline-[#b83a00]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="mb-1.5 block text-sm font-medium text-[#1a1b20]">
                รหัสผ่าน
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#5c5f69]"
                  aria-hidden
                />
                <input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-transparent bg-[#f3f3f8] py-2.5 pr-3.5 pl-10 text-sm text-[#1a1b20] transition-colors placeholder:text-[#5c5f69] focus:border-[#b83a00] focus:bg-white focus:outline-2 focus:outline-[#b83a00]"
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#b83a00] to-[#992d00] px-5 py-2 text-base font-bold text-white shadow-md shadow-orange-900/15 transition-all hover:scale-[1.01] hover:from-[#a03200] hover:to-[#802400] active:scale-[0.99] disabled:opacity-55">
              {loading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                  <span>กำลังเข้าสู่ระบบ…</span>
                </>
              ) : (
                <>
                  <span>เข้าสู่ระบบ</span>
                  <ArrowRight className="h-5 w-5" aria-hidden />
                </>
              )}
            </button>
          </form>

          <section aria-labelledby="demo-title" className="mt-8 border-t border-[#ececf1] pt-5">
            <h2 id="demo-title" className="text-sm font-semibold text-[#1a1b20]">
              บัญชีทดลอง
            </h2>
            <p className="mt-0.5 text-xs text-[#5c5f69]">กดเพื่อเข้าสู่ระบบทันที ไม่ต้องกรอกข้อมูล</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickLogin(account.email)}
                  className={`flex flex-col items-center justify-center rounded-xl px-2 py-2.5 font-bold transition-colors disabled:opacity-55 ${account.color}`}
                >
                  <span className="text-sm">{account.name}</span>
                  <span className="text-xs font-normal">{account.label}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
