'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellRing, MessageCircle, Monitor, Send, Smartphone } from 'lucide-react';
import { api } from '@/lib/api';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime } from '@/lib/money';
import { useClubMutation } from '@/lib/queries';
import type { ChatMessageView, ChatThreadView } from '@/lib/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { Badge, Button, Card, Empty, ErrorBox, Input, PageHeader, Spinner } from '@/components/ui';

function threadTitle(th: ChatThreadView): string {
  if (th.user) return th.user.firstName ?? th.user.phone ?? t('chat.customer');
  return th.pc ? t('chat.pc', { n: th.pc.number }) : t('chat.customer');
}

function messageText(m: ChatMessageView): string {
  if (m.isCall) return m.body ? t('chat.callWith', { text: m.body }) : t('chat.call');
  return m.body;
}

/** Mijozlar bilan suhbatlar: Mini App va kompyuter ekranidan ("admin chaqirish" ham) */
export default function ChatPage() {
  const { club, base } = useClub();
  const [selected, setSelected] = useState<string | null>(null);
  const threads = useQuery({
    queryKey: clubKey(club.id, 'chats'),
    queryFn: () => api<ChatThreadView[]>(base + '/chats'),
    refetchInterval: 30_000,
  });
  const current = threads.data?.find((th) => th.id === selected) ?? null;

  return (
    <>
      <PageHeader title={t('chat.title')} icon={MessageCircle} />
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card className="overflow-hidden">
          {threads.isPending && <Spinner className="h-40" />}
          {threads.isError && (
            <div className="p-4">
              <ErrorBox error={threads.error} />
            </div>
          )}
          {threads.data?.length === 0 && <Empty>{t('chat.empty')}</Empty>}
          <ul className="divide-border max-h-[70vh] divide-y overflow-y-auto">
            {threads.data?.map((th) => (
              <li key={th.id}>
                <button
                  type="button"
                  onClick={() => setSelected(th.id)}
                  className={cn(
                    'hover:bg-muted flex w-full items-start gap-3 px-4 py-3 text-left',
                    selected === th.id && 'bg-primary/8',
                  )}
                >
                  <span className="bg-muted text-muted-foreground mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full">
                    {th.user ? <Smartphone className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{threadTitle(th)}</span>
                      {th.unread > 0 && <Badge tone="red">{th.unread}</Badge>}
                    </span>
                    {th.last && (
                      <span className="text-muted-foreground flex items-center gap-1 truncate text-xs">
                        {th.last.isCall && <BellRing className="text-danger h-3 w-3 shrink-0" />}
                        {th.last.sender === 'STAFF' && t('chat.you') + ': '}
                        {messageText(th.last)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        {current ? (
          <Conversation thread={current} />
        ) : (
          <Card className="text-muted-foreground grid min-h-64 place-items-center p-8 text-sm">
            {t('chat.pick')}
          </Card>
        )}
      </div>
    </>
  );
}

function Conversation({ thread }: { thread: ChatThreadView }) {
  const { club, base } = useClub();
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const messages = useQuery({
    queryKey: clubKey(club.id, 'chat', thread.id),
    queryFn: () => api<ChatMessageView[]>(base + '/chats/' + thread.id + '/messages'),
  });
  const send = useClubMutation<void>(
    () => ({ path: `/chats/${thread.id}/messages`, body: { body: text.trim() } }),
    { invalidate: ['chats', 'chat'], onSuccess: () => setText('') },
  );
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.data]);

  return (
    <Card className="flex max-h-[70vh] min-h-[50vh] flex-col overflow-hidden">
      <div className="border-border flex items-center gap-2 border-b px-5 py-3">
        <span className="font-semibold">{threadTitle(thread)}</span>
        {thread.user?.phone && (
          <span className="text-muted-foreground text-sm">{thread.user.phone}</span>
        )}
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-5 py-4">
        {messages.isPending && <Spinner />}
        {messages.data?.map((m) => (
          <div
            key={m.id}
            className={cn('flex', m.sender === 'STAFF' ? 'justify-end' : 'justify-start')}
          >
            <div
              className={cn(
                'max-w-[75%] rounded-2xl px-3.5 py-2 text-sm',
                m.sender === 'STAFF'
                  ? 'bg-primary text-primary-foreground'
                  : m.isCall
                    ? 'bg-danger/12 text-danger font-semibold'
                    : 'bg-muted',
              )}
            >
              <div className="whitespace-pre-line">
                {m.isCall && <BellRing className="mr-1 inline h-3.5 w-3.5" />}
                {messageText(m)}
              </div>
              <div
                className={cn(
                  'mt-0.5 text-[10px]',
                  m.sender === 'STAFF' ? 'text-white/70' : 'text-muted-foreground',
                )}
              >
                {formatDateTime(m.createdAt)}
              </div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form
        className="border-border flex gap-2 border-t p-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (text.trim()) send.mutate();
        }}
      >
        <Input
          value={text}
          maxLength={1000}
          placeholder={t('chat.placeholder')}
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          type="submit"
          disabled={!text.trim()}
          loading={send.isPending}
          aria-label={t('chat.send')}
          variant="blue"
        >
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </Card>
  );
}
