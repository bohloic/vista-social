'use client';

import React, { useState } from 'react';
import { Post, SocialAccount } from '@/lib/types';
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  isSameDay,
  addMonths,
  subMonths,
} from 'date-fns';
import { fr } from 'date-fns/locale';
import { ChevronLeft, ChevronRight, Plus, Clock } from 'lucide-react';

interface CalendarViewProps {
  posts: Post[];
  accounts: SocialAccount[];
  onNewPostWithDate: (date: Date) => void;
  onSelectPost: (post: Post) => void;
}

export function CalendarView({ posts, accounts, onNewPostWithDate, onSelectPost }: CalendarViewProps) {
  const [currentDate, setCurrentDate] = useState(new Date());

  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(monthStart);
  const startDate = startOfWeek(monthStart, { weekStartsOn: 1 });
  const endDate = endOfWeek(monthEnd, { weekStartsOn: 1 });

  const days = eachDayOfInterval({ start: startDate, end: endDate });

  const getPlatformBadge = (platform: string) => {
    switch (platform) {
      case 'instagram':
        return 'bg-gradient-to-r from-amber-500 to-pink-500 text-white';
      case 'linkedin':
        return 'bg-sky-600 text-white';
      case 'facebook':
        return 'bg-blue-600 text-white';
      case 'twitter':
        return 'bg-slate-800 text-white';
      case 'tiktok':
        return 'bg-emerald-600 text-white';
      default:
        return 'bg-[#7C3AED] text-white';
    }
  };

  const scheduledCount = posts.filter((p) => p.status === 'scheduled' || p.status === 'approved').length;

  return (
    <div className="clay-card p-5 sm:p-6 text-slate-800">
      {/* Calendar Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-5 border-b border-violet-100 gap-4">
        <div className="flex items-center gap-3">
          <h3 className="text-xl font-black text-[#1E1B4B] capitalize tracking-tight font-fredoka" suppressHydrationWarning={true}>
            {format(currentDate, 'MMMM yyyy', { locale: fr })}
          </h3>
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-violet-50 text-[#7C3AED] font-bold border border-violet-200">
            {scheduledCount} en file
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCurrentDate(new Date())}
            className="px-3 py-1.5 text-xs font-bold rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-[#7C3AED] transition-colors cursor-pointer"
          >
            Aujourd&apos;hui
          </button>
          <div className="flex items-center rounded-xl border border-slate-200 overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setCurrentDate(subMonths(currentDate, 1))}
              className="p-1.5 hover:bg-slate-100 text-slate-600 hover:text-[#1E1B4B] transition-colors cursor-pointer"
              aria-label="Mois précédent"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCurrentDate(addMonths(currentDate, 1))}
              className="p-1.5 hover:bg-slate-100 text-slate-600 hover:text-[#1E1B4B] transition-colors cursor-pointer"
              aria-label="Mois suivant"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Weekdays row */}
      <div className="grid grid-cols-7 gap-px pt-4 text-center text-[11px] font-extrabold text-slate-500 uppercase tracking-wider mb-2">
        <span>Lun</span>
        <span>Mar</span>
        <span>Mer</span>
        <span>Jeu</span>
        <span>Ven</span>
        <span>Sam</span>
        <span>Dim</span>
      </div>

      {/* Days Grid (High-contrast Light Claymorphic Theme) */}
      <div className="grid grid-cols-7 gap-2">
        {days.map((day) => {
          const isSelectedMonth = isSameMonth(day, monthStart);
          const isToday = isSameDay(day, new Date());
          const dayPosts = posts.filter((p) => isSameDay(new Date(p.scheduled_for), day));

          return (
            <div
              key={day.toISOString()}
              className={`min-h-[120px] p-2 rounded-2xl border transition-all flex flex-col group relative ${
                isSelectedMonth
                  ? isToday
                    ? 'border-[#7C3AED] bg-violet-50/70 shadow-sm'
                    : 'border-slate-200/80 bg-white hover:border-violet-300 text-slate-800'
                  : 'border-slate-100 bg-slate-50/70 text-slate-400 opacity-75'
              }`}
            >
              {/* Day Header */}
              <div className="flex items-center justify-between mb-1.5">
                <span
                  className={`text-xs font-bold w-6 h-6 rounded-full flex items-center justify-center ${
                    isToday
                      ? 'bg-[#7C3AED] text-white shadow-xs font-black'
                      : 'text-slate-700'
                  }`}
                >
                  {format(day, 'd')}
                </span>

                <button
                  type="button"
                  onClick={() => onNewPostWithDate(day)}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white transition-all shadow-xs active:scale-95 cursor-pointer"
                  title="Planifier pour ce jour"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              {/* Scheduled Posts in Cell */}
              <div className="flex-1 space-y-1 overflow-y-auto max-h-[85px]">
                {dayPosts.map((post) => {
                  const targets = post.target_accounts || [];
                  const targetAccounts = accounts.filter((a) => targets.includes(a.id));
                  const plannedPlatforms = targets
                    .filter((t) => t.startsWith('platform:'))
                    .map((t) => t.replace('platform:', ''));

                  const badgePlatforms = [
                    ...targetAccounts.map((a) => ({ key: a.id, plat: a.platform, title: a.account_name })),
                    ...plannedPlatforms.map((p) => ({ key: `pl-${p}`, plat: p, title: p })),
                  ];
                  if (badgePlatforms.length === 0) {
                    if (post.target_snapshots && post.target_snapshots.length > 0) {
                      for (const s of post.target_snapshots) {
                        badgePlatforms.push({ key: `snap-${s.id}`, plat: s.platform, title: s.account_name });
                      }
                    } else if (post.target_platforms && post.target_platforms.length > 0) {
                      for (const p of post.target_platforms) {
                        badgePlatforms.push({ key: `tp-${p}`, plat: p, title: p });
                      }
                    }
                  }

                  return (
                    <div
                      key={post.id}
                      onClick={() => onSelectPost(post)}
                      className={`p-1.5 rounded-xl text-[10px] cursor-pointer transition-all border ${
                        post.status === 'published'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:border-emerald-400'
                          : post.status === 'failed'
                            ? 'bg-rose-50 border-rose-200 text-rose-900 hover:border-rose-400'
                            : post.status === 'draft'
                              ? 'bg-slate-100 border-slate-200 text-slate-700 hover:border-slate-400'
                              : 'bg-violet-50 border-violet-200 text-[#1E1B4B] hover:border-[#7C3AED]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-0.5 gap-1">
                        <span className="font-bold flex items-center gap-1 text-slate-700" suppressHydrationWarning={true}>
                          <Clock className="w-2.5 h-2.5 text-[#7C3AED]" />
                          {format(new Date(post.scheduled_for), 'HH:mm')}
                        </span>
                        <div className="flex items-center gap-0.5 flex-wrap justify-end">
                          {badgePlatforms.slice(0, 3).map((b) => (
                            <span
                              key={b.key}
                              className={`px-1 h-3.5 rounded flex items-center justify-center text-[7px] font-extrabold ${getPlatformBadge(
                                b.plat
                              )}`}
                              title={b.title}
                            >
                              {b.plat === 'twitter' ? 'X' : b.plat.slice(0, 2).toUpperCase()}
                            </span>
                          ))}
                        </div>
                      </div>
                      <p className="truncate font-semibold">{post.content}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
