import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { PcPreview } from './pc-preview';

/**
 * Dev: mijoz kompyuteri ekrani brauzerda (Windows agenti Mac'da ishlamaydi).
 * Haqiqiy agent protokoli bilan serverga ulanadi: `/pc-preview?key=dev-agent-pc-3`.
 * Production yig'ilmasida sahifa yo'q.
 */
export default function PcPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <Suspense>
      <PcPreview />
    </Suspense>
  );
}
