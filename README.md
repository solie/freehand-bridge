# FreeHand Bridge

Chat with OpenAI GPT in an Obsidian desktop sidebar through [Microsoft FreeHand](https://github.com/microsoft/FreeHand). Stream replies, stop a run, resume saved sessions, and export Markdown snapshots. No server or JavaScript build required.

## Install

1. Install FreeHand following the upstream instructions. This plugin targets FreeHand 0.1.2's `-p - --json` protocol. Run `freehand login`, then `freehand status` in a terminal. Authentication stays with FreeHand.
2. In Obsidian desktop 1.7.2 or newer, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/freehand-bridge/`. Use your actual configuration folder if customized.
3. Reload Obsidian and enable **FreeHand Bridge** in **Settings → Community plugins**.
4. Set **FreeHand executable** to the absolute executable path if the desktop app cannot find `freehand`. Use `command -v freehand` on macOS/Linux or `where.exe freehand` on Windows. Enter the path without quotes or arguments. Optionally enter a GPT model ID from `freehand models`.

## Use

Run **FreeHand Bridge: Open GPT chat**. Chat opens as a full-height right sidebar tab. In a saved split layout, **Show panes** restores neighboring panes without closing chat; **Full height** hides them again. Send with Ctrl/Cmd+Enter. **Add active note** and **Add selection to GPT draft** put text in the draft for review; neither sends it automatically. Use a selection for notes longer than 30,000 characters. **New** starts a separate conversation. **Save note** creates a Markdown snapshot in `FreeHand Chats/` by default. Set **Settings → FreeHand Bridge → Chat export folder** to a vault-relative path such as `Chats/FreeHand`. Missing folders are created on export. Clear the setting to restore the default. Existing notes are not moved.

## Privacy

FreeHand runs with your desktop user's permissions in the vault directory. It can run commands, read and modify files, and send context to OpenAI even without a note attachment. Use only in trusted workspaces. Stop does not undo changes. FreeHand stores its own sessions; this plugin also stores completed conversations in `data.json`. Keep that file out of public repositories and check your sync settings.
