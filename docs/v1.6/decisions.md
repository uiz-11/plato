# Decisions: Plato v1.6

Decisions made while doing the tasks, one line each. Spec changes go to the maintainer first; plan and task edits only fix mistakes.

- **D1** (T001) The lock file is named after the database: `plato.lock` for `plato.db`, `x.lock` for `x.db`, beside the path in `PLATO_DB_PATH`. Why: two databases in one folder must both run, as the e2e servers' do. A folder reached through a link holds the same lock file. Known gap: a link to the database file alone, from another folder, has its own lock. It is not followed, because a restore replaces the link with a file, and the name would change under the running server.
- **D2** (T001) A server waits up to 2 s for the lock, then exits. Why: a server that is being replaced may still be exiting; 2 s leaves the rest of the 10 s for starting.
- **D3** (T001) Any other failure to take the lock, such as a folder or a lock file that cannot be written, also exits with status 1, with its own message. Why: running without the lock would break FR-004 silently.
- **D4** (T001) The code that runs in the server never opens or copies the lock file. Why: on POSIX systems, closing any other handle to the file in the same process drops the lock.
- **D75** (T010) The icon is a hand-drawn lower-case p, white with a black outline on white, the maintainer's pick. Its sources stay in `scripts/mac/`: `plato-icon.svg` for pictures above 64 px, and `plato-icon-48.svg`, `-32.svg` and `-16.svg` with a heavier outline for the small pictures in `favicon.ico` and `Plato.icns`. Why: a shrunk copy of the large drawing goes thin and grey in a browser tab.
