'use client';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { joinUrl } from '@/net';
import { HelpButton } from '@/guide/HelpButton';
import { Button, PageShell, TopBar } from '@/ui/components';

export interface SessionStepProps {
  code: string;
  origin: string;
  onNext: () => void;
  onBack: () => void;
}

/** Step 1: the code, the QR and sharing. The host only moderates: no card, not counted as a player. */
export function SessionStep({ code, origin, onNext, onBack }: SessionStepProps) {
  const url = joinUrl(code, origin);
  const [shareNote, setShareNote] = useState<string | null>(null);

  async function share() {
    setShareNote(null);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({
          title: 'Werewolf',
          text: `Join my Werewolf game: ${code}`,
          url,
        });
        return;
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return; // the host closed the share sheet
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareNote('Link copied');
    } catch {
      setShareNote(`Couldn't copy. Share this link by hand: ${url}`);
    }
  }

  return (
    <PageShell
      footer={
        <Button onClick={onNext}>
          Next: choose players &amp; cards
        </Button>
      }
    >
      <TopBar onBack={onBack}>
        <span className="topbar__end">
          <span className="step-label">You are the host</span>
          <HelpButton />
        </span>
      </TopBar>
      <div className="panel">
        <p className="lede lede--sm">Players join with this code</p>
        <p className="code-big" aria-label={`Game code ${code.split('').join(' ')}`}>
          {code}
        </p>
        <div className="qr" role="img" aria-label={`QR code to join game ${code}`}>
          <QRCodeSVG value={url} size={150} level="M" bgColor="transparent" fgColor="currentColor" />
        </div>
        <button type="button" className="btn btn--small" onClick={() => void share()}>
          Share invite link
        </button>
        <p className="caption center" role="status" style={{ overflowWrap: 'anywhere' }}>
          {shareNote}
        </p>
      </div>
      <p className="caption center">You moderate this game: no card for you. You see every role and narrate.</p>
    </PageShell>
  );
}
