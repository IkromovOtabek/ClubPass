import { notFound } from 'next/navigation';
import { Legacy } from './legacy';

/** Dev: Windows agentining hozirgi (WPF) ko'rinishi — XAML asosida qayta chizilgan. */
export default function LegacyPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Legacy />;
}
