import Modal from "./ui/Modal";
import styles from "./ActionModal.module.css";

export default function CommentModal({
  show,
  onClose,
  accounts = [],
  selectedAccountId,
  onSelectedAccountIdChange,
  targetCommentUrl,
  onTargetCommentUrlChange,
  onSubmit,
}) {
  return (
    <Modal
      open={show}
      onClose={onClose}
      size="md"
      title="Komentar Otomatis"
      description="Masukkan link postingan FB yang ingin diberi komentar otomatis."
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className="btn btn-success"
            disabled={!targetCommentUrl.trim() || !selectedAccountId}
            onClick={onSubmit}
          >
            Mulai
          </button>
        </>
      }
    >
      <div className={styles.field}>
        <label htmlFor="comment-account-select" className={styles.label}>
          Pilih Akun Facebook
        </label>
        <select
          id="comment-account-select"
          className={styles.select}
          value={selectedAccountId}
          onChange={(e) => onSelectedAccountIdChange(e.target.value)}
        >
          <option value="">-- Pilih Akun --</option>
          {accounts
            .filter((a) => a.linked && a.isActive)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.fbName || a.name}
              </option>
            ))}
        </select>
      </div>

      <div className={styles.field}>
        <label htmlFor="comment-target-url" className={styles.label}>
          Link Postingan Target
        </label>
        <input
          id="comment-target-url"
          type="text"
          className={styles.input}
          placeholder="https://web.facebook.com/.../posts/..."
          value={targetCommentUrl}
          onChange={(e) => onTargetCommentUrlChange(e.target.value)}
        />
      </div>
    </Modal>
  );
}
