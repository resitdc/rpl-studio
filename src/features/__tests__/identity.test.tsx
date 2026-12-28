import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { commandRegistry } from '@/core/commands';
import { eventBus } from '@/core/events';
import { useIdentityStore } from '@/features/identity/store/identity-store';

describe('Identity Feature (First-Launch Onboarding & Profile Edit)', () => {
  beforeEach(() => {
    localStorage.clear();
    useLayoutStore.setState({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeWorkspaceId: null,
    });
  });

  it('shows non-cancellable onboarding dialog when no profile exists and persists identity', () => {
    const updatedSpy = vi.fn();
    const off = eventBus.on('identity:updated', updatedSpy);

    useIdentityStore.getState().initIdentity();
    render(<App />);

    expect(screen.getByText('Selamat Datang di RPL Studio!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Batal' })).not.toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: 'Simpan & Lanjutkan' });
    expect(submitBtn).toBeDisabled();

    const input = screen.getByPlaceholderText('Masukkan nama Anda...');
    fireEvent.change(input, { target: { value: 'Resi Developer' } });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);

    expect(screen.queryByText('Selamat Datang di RPL Studio!')).not.toBeInTheDocument();
    expect(localStorage.getItem('identity_name')).toBe('Resi Developer');
    expect(localStorage.getItem('identity_avatar')).toBe('Resi Developer');
    expect(localStorage.getItem('identity_uuid')).toBeTruthy();
    expect(updatedSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Resi Developer',
        avatar: 'Resi Developer',
      }),
    );

    off();
  });

  it('opens cancellable profile edit dialog via identity.openDialog command', async () => {
    localStorage.setItem('identity_name', 'Budi');
    localStorage.setItem('identity_avatar', 'Budi');
    useIdentityStore.getState().initIdentity();

    render(<App />);
    expect(screen.queryByText('Ubah Profil')).not.toBeInTheDocument();

    await act(async () => {
      await commandRegistry.execute('identity.openDialog', true);
    });

    expect(screen.getByText('Ubah Profil')).toBeInTheDocument();
    const cancelBtn = screen.getByRole('button', { name: 'Batal' });
    fireEvent.click(cancelBtn);

    expect(screen.queryByText('Ubah Profil')).not.toBeInTheDocument();
  });
});
