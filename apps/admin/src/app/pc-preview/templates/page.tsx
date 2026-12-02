import { notFound } from 'next/navigation';
import { Templates } from './templates';

/** Dev: kompyuter ekrani uchun 5 ta dizayn shabloni (qulf va ochiq holat). */
export default function TemplatesPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Templates />;
}
