# Project Harness (Worktree Full)

Mode ini memberi coding agent akses penuh **di dalam git worktree terpisah**:
baca, edit, shell, test, dan build. Folder project utama tidak dipakai sebagai
working directory agent.

## Usage

```powershell
npm run harness:project -- "tambahkan test untuk pagination chat"
```

Pilih model:

```powershell
npm run harness:project -- --model opencode/deepseek-v4.1-flash-free "perbaiki bug sync inbox"
```

Hapus worktree setelah selesai:

```powershell
npm run harness:project -- --cleanup "refactor auth middleware"
```

Default worktree disimpan supaya bisa direview. Path worktree dicetak di akhir
output, bersama status dan diff stat.

## Review dan apply

```powershell
git -C "<path-worktree>" status
git -C "<path-worktree>" diff
```

Perubahan agent belum masuk ke project utama. Setelah review, pilih salah satu:

- Commit di worktree, lalu cherry-pick commit itu ke project utama.
- Copy file yang berubah secara manual.
- Jalankan ulang dengan `--cleanup` jika tidak dipakai.

## Batas keamanan

- Dibuat dari git worktree baru, bukan dari root project produksi.
- Perubahan yang belum di-commit ikut disalin, tetapi hanya file yang tidak
  di-ignore.
- `.env`, `.env.*` (kecuali `.env.example`), `profiles/`, `data/`, `assets/`,
  dan `node_modules/` tidak disalin. Jika file sensitif itu pernah ter-commit,
  file tersebut dihapus dari worktree sebelum baseline dibuat.
- OpenCode berjalan dengan private server (`--standalone`) dan auto-approve
  (`--auto`). Tool baca/edit menolak `.env` dan path di luar worktree.
- **Worktree bukan sandbox OS.** Shell berjalan sebagai user yang sama dan tetap
  bisa membaca path absolut di luar worktree, termasuk `.env` project utama.
  Mode ini untuk agent/project tepercaya. Untuk isolasi nyata, jalankan di
  container/VM dengan hanya worktree yang di-mount.
- Baseline di-commit di worktree, jadi diff hanya berisi perubahan agent.
- Agent diminta tidak commit; perubahan tetap untuk direview.

## Batasan saat ini

- Hanya engine `opencode`.
- Worktree tidak memiliki `.env`, database, cookie, atau asset produksi. Test
  yang membutuhkan data live harus dijalankan di project utama.
- Chat Marketplace tetap dijalankan lewat app dan approval queue. Mode ini untuk
  pekerjaan coding, bukan untuk mengirim pesan Facebook.
