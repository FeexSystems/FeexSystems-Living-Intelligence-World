import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

describe('Alert', () => {
  it('has role="alert" for assertive announcement', () => {
    render(<Alert>Something happened</Alert>);
    expect(screen.getByRole('alert')).toHaveTextContent('Something happened');
  });

  it('renders title and description composition', () => {
    render(
      <Alert>
        <AlertTitle>Heads up</AlertTitle>
        <AlertDescription>Details here</AlertDescription>
      </Alert>,
    );
    expect(screen.getByText('Heads up')).toBeInTheDocument();
    expect(screen.getByText('Details here')).toBeInTheDocument();
  });

  it('AlertTitle renders a non-heading element (no hierarchy break)', () => {
    render(<Alert><AlertTitle>T</AlertTitle></Alert>);
    const el = screen.getByText('T');
    expect(['H1','H2','H3','H4','H5','H6']).not.toContain(el.tagName);
  });
});
