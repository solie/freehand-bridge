const { Plugin, ItemView, PluginSettingTab, Setting, MarkdownRenderer, Notice } = require('obsidian');
const { spawn } = require('child_process');
const VIEW = 'freehand-bridge-chat';

const DEFAULT_EXPORT_FOLDER = 'FreeHand Chats';

function exportFolder(value) {
  const folder = (value || '').trim().replace(/\\/g, '/');
  if (!folder) return DEFAULT_EXPORT_FOLDER;
  const parts = folder.replace(/\/+$/, '').split('/');
  if (parts.some(part => !part.trim() || part.trim().startsWith('.') || /[:*?"<>|]/.test(part))) {
    throw new Error('Use a vault-relative folder such as Chats/FreeHand, without hidden folders or ..');
  }
  return parts.map(part => part.trim()).join('/');
}

// FreeHand 0.1.2, headless event schema 1. Never pass prompt text to a shell or argv.
function run(config, cwd, id, prompt, update) {
  const args = ['-p', '-', '--json'];
  if (id) args.push('--resume', id);
  else args.push('--provider', 'openai-responses');
  if (config.model) args.push('--model', config.model);
  const child = spawn(config.binary || 'freehand', args, { cwd, shell: false });
  let buffer = '', stderr = '', result, stopped = false, failure;
  function line(raw) {
    if (stopped || !raw.trim()) return;
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    if (event?.type === 'result') result = event;
    else if (event?.type) update(event);
  }
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.stdin.on('error', err => { failure = err; });
    child.stderr.setEncoding('utf8').on('data', s => { stderr = (stderr + s).slice(-1500); });
    child.stdout.setEncoding('utf8').on('data', s => {
      const lines = (buffer + s).split('\n');
      buffer = lines.pop();
      for (const raw of lines) line(raw);
    });
    child.on('close', code => {
      line(buffer);
      if (stopped) return reject(new Error('Stopped'));
      if (code !== 0 || !result || result.status === 'error') {
        reject(new Error(result?.summary || stderr.trim() || failure?.message || `No FreeHand result (exit ${code})`));
      } else resolve(result);
    });
    child.stdin.end(prompt);
  });
  return { done, stop() { stopped = true; child.kill(); } };
}

class Chat extends ItemView {
  constructor(leaf, bridge) { super(leaf); this.bridge = bridge; }
  getViewType() { return VIEW; }
  getDisplayText() { return 'FreeHand · GPT'; }
  getIcon() { return 'messages-square'; }
  async onOpen() {
    const root = this.contentEl || this.containerEl.children[1];
    root.empty();
    root.addClass('fh-chat');
    // Older layouts can restore the chat in a standalone split. Keep the
    // workspace intact; the stylesheet only hides siblings while chat is shown.
    root.classList.add('fh-full-height');
    const bar = root.createDiv('fh-row');
    this.sessions = bar.createEl('select', { attr: { 'aria-label': 'FreeHand conversations' } });
    this.sessions.onchange = () => this.select(this.sessions.value);
    this.fresh = bar.createEl('button', { text: 'New' });
    this.fresh.onclick = () => this.select('');
    this.save = bar.createEl('button', { text: 'Save note' });
    this.save.onclick = () => this.exportNote().catch(e => new Notice(e.message));
    const panes = bar.createEl('button', { cls: 'fh-panes', text: 'Show panes' });
    panes.onclick = () => {
      const full = root.classList.toggle('fh-full-height');
      panes.textContent = full ? 'Show panes' : 'Full height';
    };
    this.feed = root.createDiv('fh-feed');
    this.status = root.createDiv('fh-status');
    this.input = root.createEl('textarea', { attr: { rows: '4', placeholder: 'Ask GPT…  ⌘/Ctrl + Enter to send' } });
    this.input.onkeydown = e => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.send(); }
    };
    const controls = root.createDiv('fh-row');
    this.attach = controls.createEl('button', { text: 'Add active note' });
    this.attach.onclick = () => this.addNote().catch(e => new Notice(e.message));
    this.stop = controls.createEl('button', { text: 'Stop' });
    this.stop.onclick = () => this.job?.stop();
    this.submit = controls.createEl('button', { text: 'Send', cls: 'mod-cta' });
    this.submit.onclick = () => this.send();
    root.createDiv({ cls: 'fh-hint', text: 'FreeHand can run commands and read or edit files. Prompts and tool context go to OpenAI. Do not share sensitive data.' });
    this.select(this.bridge.data.chats[0]?.id);
  }
  async onClose() { this.job?.stop(); }
  busy(value) {
    for (const el of [this.sessions, this.fresh, this.submit, this.save]) el.disabled = value;
    this.stop.disabled = !value;
    this.save.disabled = value || !this.chat.messages.length;
  }
  select(id) {
    this.chat = this.bridge.data.chats.find(c => c.id === id) || { messages: [] };
    this.status.textContent = this.bridge.data.model || this.chat.model || 'OpenAI · FreeHand default model';
    this.draw();
  }
  draw() {
    this.sessions.empty();
    this.sessions.createEl('option', { text: 'New chat', attr: { value: '' } });
    for (const c of this.bridge.data.chats) {
      this.sessions.createEl('option', { text: c.title, attr: { value: c.id } });
    }
    this.sessions.value = this.chat.id || '';
    this.feed.empty();
    for (const m of this.chat.messages) {
      const body = this.bubble(m.role);
      if (m.role === 'GPT') {
        MarkdownRenderer.render(this.app, m.text, body, '', this)
          .then(() => this.scroll()).catch(() => { body.textContent = m.text; });
      } else body.textContent = m.text;
    }
    this.scroll();
    this.busy(false);
  }
  bubble(role) {
    const block = this.feed.createDiv('fh-message');
    block.createEl('strong', { text: role });
    return block.createDiv('fh-plain');
  }
  scroll() { this.feed.scrollTop = this.feed.scrollHeight; }
  append(text) {
    this.input.value += (this.input.value ? '\n\n' : '') + text;
    this.input.focus();
  }
  async addNote() {
    const file = this.app.workspace.getActiveFile();
    if (file?.extension !== 'md') throw new Error('Open a Markdown note first.');
    const text = await this.app.vault.cachedRead(file);
    if (text.length > 30000) throw new Error('Note exceeds 30,000 characters. Use the selection command instead.');
    this.append(`Note: ${file.path}\n${text}\n`);
  }
  async send() {
    const prompt = this.input.value.trim();
    if (!prompt || this.job) return;
    const { data } = this.bridge;
    const chat = this.chat;
    const adapter = this.app.vault.adapter;
    const cwd = adapter.getBasePath?.() || adapter.basePath || adapter.getFullPath?.('');
    if (!cwd) return new Notice('FreeHand requires a local vault.');
    this.busy(true);
    this.input.value = '';
    this.status.textContent = 'Starting FreeHand…';
    this.bubble('You').textContent = prompt;
    const output = this.bubble('GPT');
    this.scroll();
    let session = chat.id;
    try {
      this.job = run(data, cwd, session, prompt, event => {
        if (event.type === 'session') session = event.id;
        if (event.type === 'model_call') this.status.textContent = 'Thinking…';
        if (event.type === 'tool_start') this.status.textContent = `Running ${event.name}…`;
        if (event.type === 'text') {
          this.status.textContent = 'Writing…';
          output.append(event.delta || '');
          this.scroll();
        }
      });
      const result = await this.job.done;
      const reply = result.summary || output.textContent;
      if (!session || !reply) throw new Error('Incomplete response. Check the FreeHand CLI version.');
      chat.id = session;
      chat.model = result.model;
      chat.title ||= prompt.replace(/\s+/g, ' ').slice(0, 60);
      chat.messages.push({ role: 'You', text: prompt }, { role: 'GPT', text: reply });
      data.chats = [chat, ...data.chats.filter(c => c.id !== session)];
      this.status.textContent = result.model || 'Ready';
      await this.bridge.saveData(data).catch(e => new Notice(`Could not save history: ${e.message}`));
    } catch (error) {
      this.status.textContent = error.code === 'ENOENT' ? 'FreeHand not found. Check the executable path in settings.' : error.message;
      this.input.value = [prompt, this.input.value].filter(Boolean).join('\n\n');
    } finally {
      this.job = null;
      this.draw();
    }
  }
  async exportNote() {
    const vault = this.app.vault;
    const chat = this.chat;
    const folder = exportFolder(this.bridge.data.exportFolder);
    let current = '';
    for (const part of folder.split('/')) {
      current = current ? `${current}/${part}` : part;
      const existing = vault.getAbstractFileByPath(current);
      if (!existing) await vault.createFolder(current);
      else if ('extension' in existing) throw new Error(`${current} is a file, not a folder.`);
    }
    const path = `${folder}/FreeHand-${Date.now()}.md`;
    const text = chat.messages.map(m => `## ${m.role}\n\n${m.text}`).join('\n\n');
    const file = await vault.create(path, `# FreeHand · ${chat.title}\n\n${text}\n`);
    await this.app.workspace.getLeaf(true).openFile(file);
  }
}

class Settings extends PluginSettingTab {
  display() {
    this.containerEl.empty();
    const { data } = this.plugin;
    for (const [key, name, hint] of [
      ['binary', 'FreeHand executable', 'Absolute path to freehand. Run freehand login in Terminal to sign in.'],
      ['model', 'GPT model', 'Leave blank for the FreeHand default. Use freehand models to list available IDs.'],
      ['exportFolder', 'Chat export folder', `Vault-relative path for Save note, e.g. Chats/FreeHand. Leave blank for ${DEFAULT_EXPORT_FOLDER}.`]
    ]) {
      new Setting(this.containerEl).setName(name).setDesc(hint).addText(field => field
        .setValue(data[key] || '').onChange(value => {
          data[key] = value.trim();
          return this.plugin.saveData(data);
        }));
    }
    this.containerEl.createEl('p', { text: 'Completed conversations are stored in plugin data.json and FreeHand keeps its own session files. Save note creates a separate Markdown snapshot. Changing the folder does not move older exports.' });
  }
}

module.exports = class FreeHandBridge extends Plugin {
  async onload() {
    this.data = { chats: [], ...await this.loadData() };
    this.registerView(VIEW, leaf => new Chat(leaf, this));
    this.addRibbonIcon('messages-square', 'FreeHand · GPT', () => this.open());
    this.addCommand({ id: 'open-chat', name: 'Open GPT chat', callback: () => this.open() });
    this.addCommand({ id: 'selection', name: 'Add selection to GPT draft', editorCallback: async editor => {
      const text = editor.getSelection();
      if (!text) return new Notice('Select some text first.');
      (await this.open()).append(text);
    } });
    this.addSettingTab(new Settings(this.app, this));
  }
  async open() {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW)[0];
    if (!leaf) {
      // A new tab, not another vertical subdivision of the right sidebar.
      leaf = ws.getRightLeaf(false);
      if (!leaf) throw new Error('Right sidebar unavailable.');
      await leaf.setViewState({ type: VIEW, active: true });
    }
    await ws.revealLeaf(leaf);
    const view = leaf.view;
    view.contentEl?.classList.add('fh-full-height');
    const panes = view.contentEl?.querySelector('.fh-panes');
    if (panes) panes.textContent = 'Show panes';
    return view;
  }
  onunload() { this.app.workspace.detachLeavesOfType(VIEW); }
};
