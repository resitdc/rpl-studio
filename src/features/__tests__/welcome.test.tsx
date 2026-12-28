import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/app';

describe('RPL Studio Foundation', () => {
  it('bootstraps registered features and renders the welcome view inside WorkbenchLayout', () => {
    render(<App />);
    expect(screen.getByText('RPL Studio v2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jalankan' })).toBeInTheDocument();
  });
});
