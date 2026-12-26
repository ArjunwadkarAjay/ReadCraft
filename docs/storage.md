# Connecting Google Drive and GitHub

ReadCraft keeps the library on the device first and, when you connect Google Drive or
GitHub, saves the same `readcraft/` tree there automatically. Users only click
**Sign in**. This page explains how connecting and syncing work for users.

**Setting up the sign-in (one time, for whoever hosts this copy): see
[sign-in-setup.md](sign-in-setup.md).** Without it the app still works on the device,
and GitHub can still be connected with an access token.

## Google Drive

- **Website**: *Sign in with Google* opens Google's own consent popup (Google Identity
  Services). The app gets a one-hour token for the `drive.file` permission and reads
  and writes the files itself.
- **Desktop**: the system browser opens Google's sign-in; the refresh token is kept
  encrypted by the OS.

### What `drive.file` means for users

ReadCraft can see only the `readcraft` folder it created and files the user picks in
Google's picker. It cannot list the rest of the Drive. So:

- Everything ReadCraft saves, and everything inside its folder, syncs both ways.
- A PDF the user uploads into the folder through drive.google.com is a file ReadCraft did
  not create, so it isn't visible until it's picked once. **Add → Drive → Choose from
  Google Drive** does that (and copies it into the library). This is the price of not
  asking for access to the whole Drive, which would need Google's restricted-scope review.
- On the website, Google tokens last an hour and are renewed silently. If the browser
  blocks that (third-party cookies off), the top bar asks to **Sign in again**.

## GitHub

GitHub sign-in uses a **GitHub App** (not an OAuth App): users choose which repositories
it may touch.

### How users connect

- **Desktop**: *Sign in with GitHub* shows a short code and opens github.com/login/device
  (device flow, no client secret). The token is stored encrypted on the computer.
- **Website**: GitHub's sign-in endpoints don't allow calls from web pages, and ReadCraft
  has no server to finish a sign-in, so the website connects with a token: *Use an
  access token* opens GitHub's fine-grained token page already filled in (name, one-year
  expiry, *Contents* and *Administration* write). The user picks the repository and
  pastes the token. It's kept in that browser only (encrypted when a passphrase is set).

Then they pick a repository from the list, or **Create** a new private one
(`readcraft-library` by default). If the app wasn't granted the repository, the dialog
links to the app's installation page to add it.

### Why a GitHub App and not "a repo per user" created silently

Creating the repo for the user is offered (one click) but not forced: many people already
keep notes in a repo, and some organizations don't allow apps to create repositories. The
same folder layout works in a dedicated repo or in a `readcraft/` folder of an existing
one.

## How syncing works

- The device copy is the working copy. Changes are saved to the connected storage about
  three seconds after they happen (one commit per save on GitHub), and pulled when the app
  starts, when it comes back to the foreground, when it comes back online, and on
  **Sync now**.
- ReadCraft remembers what it last saved (path → content hash), so it uploads only what
  changed, turns a folder move into a move, and deletes only files it saved itself. Files
  you add by hand are never deleted by the app.
- Each book's data is one JSON file in `.readcraft/books/`; when the same book changed on
  two devices, the newer change wins. The folder layout is merged on the first connection
  and newest-wins after that.
- Reading position stays on each device and is not synced.
