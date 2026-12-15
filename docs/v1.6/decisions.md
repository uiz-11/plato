# Decisions: Plato v1.6

Decisions made while doing the tasks, one line each. Spec changes go to the maintainer first; plan and task edits only fix mistakes.

- **D1** (T001) The lock file is named after the database: `plato.lock` for `plato.db`, `x.lock` for `x.db` beside it, with a link to a database followed first. Why: two databases in one folder must both run, as the e2e servers' do, and two paths to one database must not.
- **D2** (T001) A server waits up to 2 s for the lock, then exits. Why: a server that is being replaced may still be exiting; 2 s leaves the rest of the 10 s for starting.
- **D3** (T001) Any other failure to take the lock, such as a folder that cannot be written, also exits with status 1, with its own message. Why: running without the lock would break FR-004 silently.
- **D4** (T001) The code that runs in the server never opens or copies the lock file. Why: on POSIX systems, closing any other handle to the file in the same process drops the lock.
