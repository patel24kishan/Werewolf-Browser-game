// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CodePill } from '@/ui/CodePill';

afterEach(cleanup);

function open(joinOpen: boolean) {
  render(<CodePill code="K7QX" joinOpen={joinOpen} />);
  const pill = screen.getByRole('button', { name: /^Game code K7QX/ });
  fireEvent.click(pill);
  return pill;
}

describe('CodePill', () => {
  it('is a button whose name mentions the code and the QR', () => {
    render(<CodePill code="K7QX" joinOpen />);
    expect(screen.getByRole('button', { name: 'Game code K7QX. Show QR code' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens a dialog with the QR code, the code and the lobby caption', () => {
    open(true);
    const dialog = screen.getByRole('dialog', { name: 'Scan to join' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.querySelector('svg')).not.toBeNull();
    expect(dialog.textContent).toContain('K7QX');
    expect(screen.getByText('Point a phone camera at this code to join.')).toBeTruthy();
  });

  it('shows the after-deal caption when joining is closed', () => {
    open(false);
    expect(screen.getByText('New players can join when the next game is set up.')).toBeTruthy();
    expect(screen.queryByText('Point a phone camera at this code to join.')).toBeNull();
  });

  it('moves focus to the close button on open', () => {
    open(true);
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Close' })[0]);
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['icon close button', () => fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])],
    ['bottom Close button', () => fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1])],
  ])('closes with the %s and returns focus to the pill', (_label, close) => {
    const pill = open(true);
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(pill);
  });
});
