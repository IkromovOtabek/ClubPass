import { SetMetadata } from '@nestjs/common';

export const GLAVNIY_ALLOWED_KEY = 'glavniyAllowed';

/** Klub glavniydan boshqarilsa ham bulut panelida o'zgartirish mumkin (faqat bulutda yashaydigan narsalar). */
export const GlavniyAllowed = () => SetMetadata(GLAVNIY_ALLOWED_KEY, true);
