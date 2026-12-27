import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Badge } from '@/components/ui/badge';

describe('Badge', () => {
  it('renders children', () => {
    render(<Badge>Active</Badge>);
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('renders all variants without crashing', () => {
    const variants = ['default', 'secondary', 'destructive', 'outline'] as const;
    for (const v of variants) {
      const { unmount, container } = render(<Badge variant={v}>V</Badge>);
      expect(container.firstChild).toBeInTheDocument();
      unmount();
    }
  });

  it('spreads extra props', () => {
    render(<Badge data-testid="b" aria-label="status">x</Badge>);
    expect(screen.getByTestId('b')).toHaveAttribute('aria-label', 'status');
  });
});
