import { useState } from 'react';
import { Icon } from './icons/Icon';
import type { AppState } from '../hooks/useAppState';
import type { FeedTestSession, RoomFeedStatus } from '../api/types';

const MAPPING_NOTE: Record<FeedTestSession['mapping'], string | null> = {
  mapped: null,
  unmapped: 'No room uses this space',
  ignored: 'Ignored',
};

/** Shown here and on the Rooms screen. */
export function FeedProblem({ feed }: { feed: RoomFeedStatus }) {
  if (!feed.stale) return null;
  return (
    <div className="dialog-warning">
      <Icon name="alertTriangle" size={16} />
      <span>
        {feed.lastSuccessAt ? `The booking feed hasn't answered since ${new Date(feed.lastSuccessAt).toLocaleString()}.` : "The booking feed hasn't answered yet."}
        {feed.lastSuccessAt && ' Rooms are still going live from the last known bookings, but new bookings and changes are being missed.'}
        {feed.lastError && ` ${feed.lastError}.`}
      </span>
    </div>
  );
}

/** Settings' "Room bookings" card: the iVvy feed address, and a way to check it works. */
export function RoomFeedSettings({ app }: { app: AppState }) {
  const { roomsData: { feed }, setRoomFeedUrl, testRoomFeed } = app;
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState<FeedTestSession[] | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const test = async () => {
    setBusy(true);
    setSessions(null);
    setTestError(null);
    try {
      setSessions(await testRoomFeed());
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Could not reach the feed');
    } finally {
      setBusy(false);
    }
  };

  const save = async (url: string | null) => {
    setBusy(true);
    const saved = await setRoomFeedUrl(url);
    setBusy(false);
    if (!saved) return;
    setDraft('');
    setSessions(null);
    setTestError(null);
    if (url) await test();
  };

  return (
    <div className="card" style={{ gap: 10 }}>
      <div className="card-kicker">Room bookings</div>
      <p className="card-body" style={{ margin: 0 }}>
        The iVvy feed that says which rooms are booked today. Its address works like a password, so once saved it's never shown in full again.
      </p>
      {feed.configured && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="tag tag-neutral">{feed.maskedUrl}</span>
          <span className="text-muted" style={{ fontSize: 12, flex: '1 1 160px' }}>
            {feed.lastSuccessAt ? `Last fetched ${new Date(feed.lastSuccessAt).toLocaleString()}` : 'Not fetched yet'}
            {feed.lastError && ` · ${feed.lastError}`}
          </span>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void test()}>Test</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void save(null)}>Remove</button>
        </div>
      )}
      <FeedProblem feed={feed} />
      <div className="field">
        <label htmlFor="room-feed-url">{feed.configured ? 'Replace with a different address' : 'Feed address'}</label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" id="room-feed-url" type="password" autoComplete="off" placeholder="https://…" style={{ flex: 1 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy || !draft.trim()} onClick={() => void save(draft.trim())}>Save</button>
        </div>
      </div>
      {testError && <p style={{ margin: 0, fontSize: 13, color: 'var(--color-danger, #c0392b)' }}>{testError}</p>}
      {sessions && (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="card-title">Today: {sessions.length} booking{sessions.length === 1 ? '' : 's'}</div>
          {sessions.map((s, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, padding: '6px 0', borderTop: '1px solid var(--color-divider)', fontSize: 13, flexWrap: 'wrap' }}>
              <span style={{ width: 92, flexShrink: 0 }}>{s.startTime}–{s.endTime}</span>
              <span style={{ flex: '1 1 220px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {s.space}
                {!s.visible && <span className="tag tag-neutral">Hidden in iVvy</span>}
                {MAPPING_NOTE[s.mapping] && <span className={`tag ${s.mapping === 'unmapped' ? 'tag-warning' : 'tag-neutral'}`}>{MAPPING_NOTE[s.mapping]}</span>}
              </span>
              <span className="text-muted" style={{ flex: '1 1 220px' }}>{[s.event, s.sessionName].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
