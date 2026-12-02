import type { NextConfig } from 'next';

/** API'ga so'rovlar Next orqali proksi qilinadi (/api/* → API_URL/*), shuning uchun CORS kerak emas. */
const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@clubpass/shared'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: apiUrl + '/:path*' }];
  },
};

export default config;
