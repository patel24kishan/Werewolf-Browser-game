'use client';
/**
 * The game-code pill. It is a button: tapping it opens the session's join QR code full
 * screen so any phone can let a latecomer join. The QR encodes only `joinUrl(code)`.
 */
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { joinUrl } from '@/net';

export interface CodePillProps {
  code: string;
  /** True while the room is in the lobby and new players can join. */
  joinOpen: boolean;
}

function QrGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v1" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function CodePill({ code, joinOpen }: CodePillProps) {
  const [open, setOpen] = useState(false);
  const pillRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();

  const close = () => {
    setOpen(false);
    pillRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        pillRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button ref={pillRef} type="button" className="pill pill--button" aria-label={`Game code ${code}. Show QR code`} onClick={() => setOpen(true)}>
        <span>{code}</span>
        <QrGlyph />
      </button>
      {open
        ? createPortal(
            <div className="qr-view" role="dialog" aria-modal="true" aria-labelledby={headingId}>
              <div className="qr-view__bar">
                <button ref={closeRef} type="button" className="icon-btn" aria-label="Close" onClick={close}>
                  <CloseGlyph />
                </button>
              </div>
              <div className="qr-view__body">
                <h2 id={headingId} className="title title--md">
                  Scan to join
                </h2>
                <p className="code-big" aria-label={`Game code ${code.split('').join(' ')}`}>
                  {code}
                </p>
                <div className="qr">
                  <QRCodeSVG value={joinUrl(code)} size={240} level="M" bgColor="transparent" fgColor="currentColor" />
                </div>
                <p className="caption center">{joinOpen ? 'Point a phone camera at this code to join.' : 'New players can join when the next game is set up.'}</p>
              </div>
              <div className="qr-view__foot">
                <button type="button" className="btn btn--secondary" onClick={close}>
                  Close
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
