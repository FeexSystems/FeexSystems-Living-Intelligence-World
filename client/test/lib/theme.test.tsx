/**
 * Theme provider tests — ui-ux-design-refinement Phase 1 (P1.1–P1.3).
 *
 * Verifies the dark-first default, `.dark` class toggling on <html>,
 * localStorage/URL precedence, and the ThemeToggleButton cycle.
 */

import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ThemeProvider, ThemeToggleButton, useTheme } from '@/lib/theme';

const Probe = () => {
  const { theme, setTheme } = useTheme();
  return (
    <button data-testid="probe" onClick={() => setTheme('light')}>
      {theme}
    </button>
  );
};

const renderWithTheme = (ui: React.ReactElement) =>
  render(<ThemeProvider>{ui}</ThemeProvider>);

describe('ThemeProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
  });

  it('defaults to dark on fresh load (no storage, no query)', () => {
    renderWithTheme(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('restores stored theme from localStorage', () => {
    localStorage.setItem('feex-theme', 'light');
    renderWithTheme(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('reads ?theme= query param and persists it', () => {
    window.history.replaceState({}, '', '/?theme=high-contrast');
    renderWithTheme(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('high-contrast');
    expect(localStorage.getItem('feex-theme')).toBe('high-contrast');
    // high-contrast intentionally removes .dark — handled by forced-colors
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('localStorage takes precedence over query param', () => {
    localStorage.setItem('feex-theme', 'dark');
    window.history.replaceState({}, '', '/?theme=light');
    renderWithTheme(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('dark');
  });

  it('toggles .dark class when theme changes', async () => {
    const user = userEvent.setup();
    renderWithTheme(<Probe />);
    await user.click(screen.getByTestId('probe'));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});

describe('ThemeToggleButton', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('cycles light → dark → high-contrast → light with aria-label', async () => {
    const user = userEvent.setup();
    localStorage.setItem('feex-theme', 'light');
    renderWithTheme(<ThemeToggleButton />);

    const btn = screen.getByRole('button');
    expect(btn).toHaveAttribute('aria-label', 'Switch to dark theme');
    await user.click(btn); // light → dark
    expect(btn).toHaveAttribute('aria-label', 'Switch to high-contrast theme');
    await user.click(btn); // dark → high-contrast
    expect(btn).toHaveAttribute('aria-label', 'Switch to light theme');
    await user.click(btn); // high-contrast → light
    expect(btn).toHaveAttribute('aria-label', 'Switch to dark theme');
  });
});
