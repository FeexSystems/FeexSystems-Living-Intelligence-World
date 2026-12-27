import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { Inbox } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

describe('EmptyState', () => {
  it('renders title and description', () => {
    render(<EmptyState title="Nothing here" description="Add items to get started" />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByText('Add items to get started')).toBeInTheDocument();
  });

  it('renders icon decoratively (aria-hidden)', () => {
    const { container } = render(<EmptyState icon={Inbox} title="T" />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('fires action onClick', async () => {
    const onClick = vi.fn();
    render(<EmptyState title="T" action={{ label: 'Retry', onClick }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('renders action as link when href provided', () => {
    render(<EmptyState title="T" action={{ label: 'Go', href: '/x' }} />);
    expect(screen.getByRole('link', { name: 'Go' })).toHaveAttribute('href', '/x');
  });
});
