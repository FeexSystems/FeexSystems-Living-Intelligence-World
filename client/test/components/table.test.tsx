import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@/components/ui/table';

describe('Table', () => {
  it('renders rows and cells', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow><TableHead>Name</TableHead><TableHead>Value</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          <TableRow><TableCell>alpha</TableCell><TableCell>1</TableCell></TableRow>
          <TableRow><TableCell>beta</TableCell><TableCell>2</TableCell></TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
  });

  it('renders empty body without crashing', () => {
    render(
      <Table>
        <TableHeader><TableRow><TableHead>H</TableHead></TableRow></TableHeader>
        <TableBody />
      </Table>,
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});
