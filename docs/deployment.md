# Deployment

Plato runs on a Mac, as a service that is always on. It keeps everything in one folder, `~/Library/Application Support/Plato/`. A LaunchAgent starts it again after a restart or a crash.

**v3 does not run in Docker**, because the teacher cannot run or sign in there. Do not upgrade a Docker install to v3: its first start would remove the old subjects, and no message would get an answer.

The steps are in the README:

- [Always-on service on a Mac](../README.md#always-on-service-on-a-mac): install, the teacher, stop and start, upgrade and go back;
- [Backups](../README.md#backups) and [Restore](../README.md#restore);
- [Environment](../README.md#environment): every environment variable.

## What to know about the install

- **The teacher.** Plato starts without one, but then no message gets an answer. The README says which three things it needs.
- **The passcode.** `bash scripts/mac/service.sh install` asks for it in the terminal, twice, and shows nothing as you type. It needs at least 20 characters, and the script never makes one up: with no terminal and no `PLATO_PASSCODE=` line on its standard input it stops before it builds or writes anything. It is kept only in `env` (mode 600), never in the plist, the log or the shell's history.
- **`Plato.app`.** `bash scripts/mac/make-app.sh /Applications` compiles a small app that opens `http://127.0.0.1:3000/` in your default browser, with Plato's icon. Drag it to the Dock. Use `127.0.0.1`: some browsers drop the login cookie on `localhost`.
- **Other data is left alone.** The install writes only into `~/Library/Application Support/Plato/` and the plist. To undo it, run `service.sh uninstall`, which keeps the folder, and delete `Plato.app`. The folder holds your learning record and the passcode, so do not delete it: rename it (for example to `Plato-old`) and delete the renamed folder only when you are sure you do not want the record.
