export interface IdentityState {
  uuid: string;
  name: string;
  avatar: string;
  hasIdentity: boolean;
  isDialogOpen: boolean;
  isCancellable: boolean;

  initIdentity: () => void;
  openDialog: (cancellable?: boolean) => void;
  closeDialog: () => void;
  saveIdentity: (displayName: string) => boolean;
}
