import { Button, Modal } from '@/components/ui';
import { useRuntimeStore } from '../store/runtime-store';
import styles from './RuntimeDialogs.module.scss';

export function RuntimeDialogs() {
  const versionPicker = useRuntimeStore((s) => s.versionPicker);
  const generatedImage = useRuntimeStore((s) => s.generatedImage);

  const selectVersionAndRun = useRuntimeStore((s) => s.selectVersionAndRun);
  const cancelVersionPicker = useRuntimeStore((s) => s.cancelVersionPicker);
  const closeGeneratedImage = useRuntimeStore((s) => s.closeGeneratedImage);
  const openGeneratedImageInTab = useRuntimeStore(
    (s) => s.openGeneratedImageInTab,
  );

  return (
    <>
      <Modal
        open={Boolean(versionPicker)}
        title={
          versionPicker
            ? `Pilih Versi ${versionPicker.language.toUpperCase()}`
            : 'Pilih Versi Runtime'
        }
        onClose={cancelVersionPicker}
        footer={
          <Button variant="ghost" size="sm" onClick={cancelVersionPicker}>
            Batal
          </Button>
        }
      >
        <div className={styles.optionList}>
          {versionPicker?.options.map((opt) => (
            <button
              key={opt.exePath}
              type="button"
              className={styles.optionItem}
              onClick={() => void selectVersionAndRun(opt.exePath)}
            >
              <span className={styles.optionLabel}>{opt.label}</span>
              <span className={styles.optionPath}>{opt.exePath}</span>
            </button>
          ))}
        </div>
      </Modal>

      <Modal
        open={Boolean(generatedImage)}
        title="Output Gambar"
        onClose={closeGeneratedImage}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={closeGeneratedImage}>
              Tutup
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={openGeneratedImageInTab}
            >
              Buka di Tab
            </Button>
          </>
        }
      >
        {generatedImage ? (
          <div className={styles.imagePreviewWrap}>
            <img
              src={generatedImage.dataUrl}
              alt={generatedImage.fileName}
              className={styles.imagePreview}
            />
            <span className={styles.imageCaption}>
              {generatedImage.fileName}
            </span>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
