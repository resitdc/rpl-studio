import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';

describe('Welcome Screen (Flutter UI Parity)', () => {
  beforeEach(() => {
    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
    });
  });

  it('renders RPL STUDIO branding, 4 action cards, and recent projects section', () => {
    render(<App />);
    expect(screen.getByText('RPL STUDIO')).toBeInTheDocument();
    expect(screen.getByText('IDE Resmi Rakoda Programming Language')).toBeInTheDocument();
    expect(screen.getByText('Buat Project')).toBeInTheDocument();
    expect(screen.getByText('Buka Project')).toBeInTheDocument();
    expect(screen.getByText('Pengelola Runtime')).toBeInTheDocument();
    expect(screen.getByText('Pengaturan')).toBeInTheDocument();
    expect(screen.getByText('PROJECT TERAKHIR')).toBeInTheDocument();
  });
});
