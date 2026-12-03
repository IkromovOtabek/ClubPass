import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, ErrorBox, Loading, Page } from '../components/ui';
import { t } from '../i18n';
import { endpoints } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useRouter } from '../lib/router';
import { tg } from '../lib/telegram';

/** Suhbatlar ro'yxati + yangi suhbat uchun klub tanlash */
export function ChatsPage() {
  const { navigate } = useRouter();
  const threads = useQuery({
    queryKey: ['me', 'chats'],
    queryFn: endpoints.chats,
    refetchInterval: 15_000,
  });
  const clubs = useQuery({ queryKey: ['booking', 'clubs'], queryFn: endpoints.bookingClubs });

  if (threads.isPending) return <Loading />;
  if (threads.isError)
    return <ErrorBox error={threads.error} onRetry={() => void threads.refetch()} />;
  const existing = new Set(threads.data.map((th) => th.clubId));
  const others = (clubs.data ?? []).filter((c) => !existing.has(c.id));

  return (
    <Page title={t('chat.title')}>
      {threads.data.length === 0 && (
        <Card className="hint">
          <p>{t('chat.empty')}</p>
        </Card>
      )}
      {threads.data.length > 0 && (
        <Card className="list">
          {threads.data.map((th) => (
            <button
              key={th.clubId}
              className="list-item list-btn"
              onClick={() => navigate({ name: 'chat', clubId: th.clubId, clubName: th.clubName })}
            >
              <div>
                <div>{th.clubName}</div>
                {th.last && (
                  <div className="muted small one-line">
                    {th.last.sender === 'CUSTOMER' && t('chat.you') + ': '}
                    {th.last.isCall ? t('chat.call') : th.last.body}
                  </div>
                )}
              </div>
              {th.unread > 0 && <span className="pill pill-booked">{th.unread}</span>}
            </button>
          ))}
        </Card>
      )}
      {others.length > 0 && (
        <>
          <h2>{t('chat.newTitle')}</h2>
          <div className="chips">
            {others.map((c) => (
              <button
                key={c.id}
                className="chip"
                onClick={() => navigate({ name: 'chat', clubId: c.id, clubName: c.name })}
              >
                {c.name}
              </button>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}

/** Bitta klub bilan suhbat (15 soniyada yangilanadi) */
export function ChatPage({ clubId, clubName }: { clubId: string; clubName: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const messages = useQuery({
    queryKey: ['me', 'chat', clubId],
    queryFn: () => endpoints.chatMessages(clubId),
    refetchInterval: 5_000,
  });
  const send = useMutation({
    mutationFn: () => endpoints.chatSend(clubId, text.trim()),
    onSuccess: async () => {
      tg.haptic('success');
      setText('');
      await qc.invalidateQueries({ queryKey: ['me', 'chat', clubId] });
      await qc.invalidateQueries({ queryKey: ['me', 'chats'] });
    },
    onError: () => tg.haptic('error'),
  });
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.data?.length]);

  return (
    <Page title={clubName}>
      <p className="muted small chat-hint">{t('chat.hint')}</p>
      {messages.isPending && <Loading />}
      {messages.isError && <ErrorBox error={messages.error} />}
      <div className="chat-list">
        {messages.data?.map((m) => (
          <div key={m.id} className={'bubble ' + (m.sender === 'CUSTOMER' ? 'mine' : 'theirs')}>
            <div>{m.isCall ? m.body || t('chat.call') : m.body}</div>
            <div className="bubble-time">{formatDateTime(m.createdAt)}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {send.isError && <ErrorBox error={send.error} />}
      <form
        className="inline-form chat-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (text.trim() && !send.isPending) send.mutate();
        }}
      >
        <input
          className="input"
          value={text}
          maxLength={1000}
          placeholder={t('chat.placeholder')}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn" disabled={!text.trim() || send.isPending}>
          {t('chat.send')}
        </button>
      </form>
    </Page>
  );
}
