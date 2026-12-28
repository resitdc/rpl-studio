import styles from './WelcomeSidebar.module.scss';

export function WelcomeSidebar() {
  return (
    <div className={styles.wrapper}>
      <p className={styles.text}>
        Selamat datang di RPL Studio v2. Tambahkan fitur baru secara terisolasi di{' '}
        <code className={styles.code}>src/features/</code>.
      </p>
    </div>
  );
}
