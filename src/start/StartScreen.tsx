'use client';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createRoom, getBackend } from '@/net';
import { HelpButton } from '@/guide/HelpButton';
import { Button, PageShell, TopBar } from '@/ui/components';
import { saveLastHostRoom } from '@/ui/lastHostRoom';
import { useRejoinableRoom } from '@/ui/useRejoinableRoom';
import { backendErrorMessage } from '@/ui/useRoom';
import { VisitsPill } from './VisitsPill';

/** The developer's LinkedIn profile, linked from the Start screen. */
const FOLLOW_URL = 'https://www.linkedin.com/in/kishankahodariya/';

/** `/`: create a session or join one. */
export function StartScreen() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rejoinCode = useRejoinableRoom();

  async function create() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const backend = getBackend();
      const hostId = await backend.signIn();
      const code = await createRoom(backend, hostId);
      saveLastHostRoom(code);
      router.push(`/host?code=${code}`);
    } catch (e) {
      setError(backendErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <PageShell center>
      <div style={{ width: '100%' }}>
        <TopBar left={<VisitsPill />}>
          <HelpButton />
        </TopBar>
      </div>
      <Image className="start__art" src="/cards/card-back.png" width={230} height={230} alt="Card back: a wolf paw print on the full moon" priority />
      <div className="start__head">
        <h1 className="title title--lg">WEREWOLF</h1>
        <p className="start__follow">
          <span className="start__follow-verb">Follow</span>{' '}
          <a className="start__follow-link" href={FOLLOW_URL} target="_blank" rel="noopener noreferrer">
            @Kishan-Kahodariya{' '}
            <span className="sr-only">on LinkedIn (opens in a new tab)</span>
          </a>
        </p>
      </div>
      <div className="shell__spacer" />
      <div className="start__actions">
        {error ? (
          <p className="notice" role="alert">
            {error}
          </p>
        ) : null}
        {rejoinCode ? (
          <Button variant="surface" onClick={() => router.push(`/host?code=${rejoinCode}`)}>
            Rejoin game <span className="btn__code">{rejoinCode}</span>
          </Button>
        ) : null}
        <Button busy={busy} busyLabel="Creating…" onClick={() => void create()}>
          Create session
        </Button>
        <Button variant="secondary" onClick={() => router.push('/join')}>
          Join game
        </Button>
      </div>
      <p className="caption start__footer-note" style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}>
        No cards tonight? No Problem. Tap &amp; Play
      </p>
    </PageShell>
  );
}
