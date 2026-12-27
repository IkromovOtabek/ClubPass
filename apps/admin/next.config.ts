import path from 'node:path';
import type { NextConfig } from 'next';

/** API'ga so'rovlar Next orqali proksi qilinadi (/api/* → API_URL/*), shuning uchun CORS kerak emas. */
const apiUrl = process.env.API_URL ?? 'http://localhost:4000';
/** Kameralar media serveri (MediaMTX WebRTC/WHEP): /media/cam/<id>/whep → MEDIA_URL/cam/<id>/whep */
const mediaUrl = process.env.MEDIA_URL ?? 'http://localhost:8889';

const config: NextConfig = {
  reactStrictMode: true,
  // Glavniy kompyuter to'plami (deploy/windows/build.sh): node_modules'siz mustaqil server
  ...(process.env.NEXT_STANDALONE === '1'
    ? { output: 'standalone' as const, outputFileTracingRoot: path.resolve(process.cwd(), '../..') }
    : {}),
  // Dev: har bir rolni alohida originda ochish uchun (owner.localhost, admin.localhost, ...) — localStorage ajraladi
  allowedDevOrigins: ['*.localhost'],
  transpilePackages: ['@clubpass/shared'],
  async rewrites() {
    return [
      { source: '/api/:path*', destination: apiUrl + '/:path*' },
      { source: '/media/:path*', destination: mediaUrl + '/:path*' },
    ];
  },
};

export default config;
