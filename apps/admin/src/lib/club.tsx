'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Club, StaffRole } from './types';

const CLUB_KEY = 'clubpass.admin.club';

interface ClubContextValue {
  club: Club;
  clubs: Club[];
  setClubId: (id: string) => void;
  /** Klub API yo'li: /clubs/<id> */
  base: string;
  can: (...roles: StaffRole[]) => boolean;
  isManager: boolean;
}

const ClubContext = createContext<ClubContextValue | null>(null);

function storedClubId(): string | null {
  try {
    return sessionStorage.getItem(CLUB_KEY);
  } catch {
    return null;
  }
}

export function useClubsQuery() {
  return useQuery({ queryKey: ['clubs'], queryFn: () => api<Club[]>('/clubs') });
}

export function ClubProvider({ clubs, children }: { clubs: Club[]; children: ReactNode }) {
  const [clubId, setClubIdState] = useState<string | null>(storedClubId);
  const club = clubs.find((c) => c.id === clubId) ?? clubs[0]!;
  const value = useMemo<ClubContextValue>(
    () => ({
      club,
      clubs,
      setClubId: (id) => {
        try {
          sessionStorage.setItem(CLUB_KEY, id);
        } catch {
          // ahamiyatsiz
        }
        setClubIdState(id);
      },
      base: '/clubs/' + club.id,
      can: (...roles) => roles.includes(club.role),
      isManager: club.role === 'OWNER' || club.role === 'ADMIN',
    }),
    [club, clubs],
  );
  return <ClubContext.Provider value={value}>{children}</ClubContext.Provider>;
}

export function useClub(): ClubContextValue {
  const ctx = useContext(ClubContext);
  if (!ctx) throw new Error('useClub: ClubProvider tashqarisida');
  return ctx;
}

/** Klubga tegishli so'rov kaliti */
export function clubKey(clubId: string, ...parts: unknown[]) {
  return ['club', clubId, ...parts];
}
