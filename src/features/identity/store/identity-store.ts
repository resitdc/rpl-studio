import { create } from 'zustand';
import { eventBus } from '@/core/events';
import type { IdentityState } from '../types/identity.types';

const UUID_KEY = 'identity_uuid';
const NAME_KEY = 'identity_name';
const AVATAR_KEY = 'identity_avatar';

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rpl-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function getDicebearAvatarUrl(seed: string): string {
  const safeSeed = seed.trim() || '🐼';
  return `https://api.dicebear.com/9.x/adventurer/png?seed=${encodeURIComponent(safeSeed)}`;
}

export const useIdentityStore = create<IdentityState>((set, get) => ({
  uuid: '',
  name: '',
  avatar: '🐼',
  hasIdentity: false,
  isDialogOpen: false,
  isCancellable: false,

  initIdentity: () => {
    let uuid = readStorage(UUID_KEY);
    if (!uuid) {
      uuid = generateUuid();
      writeStorage(UUID_KEY, uuid);
    }
    const name = readStorage(NAME_KEY);
    const avatar = readStorage(AVATAR_KEY) || name || '🐼';
    const hasIdentity = name.trim().length > 0;

    set({
      uuid,
      name,
      avatar,
      hasIdentity,
      isDialogOpen: !hasIdentity,
      isCancellable: false,
    });

    if (hasIdentity) {
      eventBus.emit('identity:updated', { uuid, name, avatar });
    }
  },

  openDialog: (cancellable = true) =>
    set({
      isDialogOpen: true,
      isCancellable: cancellable,
    }),

  closeDialog: () => {
    if (!get().isCancellable) return;
    set({ isDialogOpen: false });
  },

  saveIdentity: (displayName) => {
    const trimmed = displayName.trim();
    if (!trimmed) return false;

    const uuid = get().uuid || generateUuid();
    writeStorage(UUID_KEY, uuid);
    writeStorage(NAME_KEY, trimmed);
    writeStorage(AVATAR_KEY, trimmed);

    set({
      uuid,
      name: trimmed,
      avatar: trimmed,
      hasIdentity: true,
      isDialogOpen: false,
      isCancellable: true,
    });

    eventBus.emit('identity:updated', {
      uuid,
      name: trimmed,
      avatar: trimmed,
    });
    return true;
  },
}));
