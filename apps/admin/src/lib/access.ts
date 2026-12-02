import type { ClubAccessState } from './types';

/** Klub holati belgisi rangi */
export const accessTone: Record<ClubAccessState, 'green' | 'amber' | 'red'> = {
  ACTIVE: 'green',
  TRIAL: 'amber',
  TRIAL_EXPIRED: 'red',
  SUSPENDED: 'red',
};
