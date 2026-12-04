const api = window.desktopPet;
const $ = (selector) => document.querySelector(selector);
let portraitFile = null;
let portraitUrl = '';

function setPortrait(file) {
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    showStatus('请选择 PNG、JPG 或 WEBP 图片');
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showStatus('立绘不能超过 15 MB');
    return;
  }
  portraitFile = file;
  if (portraitUrl) URL.revokeObjectURL(portraitUrl);
  portraitUrl = URL.createObjectURL(file);
  $('#portrait-preview').src = portraitUrl;
  $('#portrait-preview').hidden = false;
  $('#portrait-empty').hidden = true;
  $('#mini-portrait').src = portraitUrl;
  $('#mini-portrait').hidden = false;
  showStatus('');
}

function showStatus(message, success = false) {
  $('#workshop-status').textContent = message;
  $('#workshop-status').classList.toggle('success', success);
}

function splitLines(value, separator = /[\n,，]+/) {
  return value.split(separator).map((item) => item.trim()).filter(Boolean);
}

function updatePreview() {
  const name = $('#character-name-input').value.trim() || '新角色';
  $('#mini-name').textContent = name;
  document.documentElement.style.setProperty('--accent', $('#character-color').value);
  const example = splitLines($('#character-examples').value, /\n+/)[0];
  const speaking = $('#character-speaking').value.trim();
  $('#dialogue-preview-text').textContent = '“' + (example || speaking || '等你把基本资料写完，我就能在桌面上和你见面了。') + '”';
}

$('#choose-portrait').addEventListener('click', () => $('#portrait-file').click());
$('#portrait-dropzone').addEventListener('click', () => $('#portrait-file').click());
$('#portrait-dropzone').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('#portrait-file').click(); }
});
$('#portrait-file').addEventListener('change', (event) => setPortrait(event.target.files[0]));
for (const eventName of ['dragenter', 'dragover']) $('#portrait-dropzone').addEventListener(eventName, (event) => {
  event.preventDefault(); $('#portrait-dropzone').classList.add('dragging');
});
for (const eventName of ['dragleave', 'drop']) $('#portrait-dropzone').addEventListener(eventName, (event) => {
  event.preventDefault(); $('#portrait-dropzone').classList.remove('dragging');
});
$('#portrait-dropzone').addEventListener('drop', (event) => setPortrait(event.dataTransfer.files[0]));
$('#character-form').addEventListener('input', updatePreview);
$('#close-workshop').addEventListener('click', () => api.closeCharacterWorkshop());

$('#character-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!portraitFile) { showStatus('请先上传角色立绘'); return; }
  const traits = splitLines($('#character-traits').value);
  if (!traits.length) { showStatus('请至少填写一个性格关键词'); return; }
  const button = $('#save-character');
  button.disabled = true;
  button.textContent = '正在保存…';
  showStatus('正在把立绘与角色档案保存到本地…', true);
  try {
    const bytes = new Uint8Array(await portraitFile.arrayBuffer());
    const stamp = Date.now().toString(36);
    const character = await api.createCustomCharacter({
      id: 'custom_' + stamp,
      name: $('#character-name-input').value,
      gender: $('#character-gender').value,
      pronoun: $('#character-pronoun').value,
      appearance: $('#character-appearance').value,
      color: $('#character-color').value,
      accent: '#b9c8ff',
      userRelationship: $('#character-relationship').value,
      traits,
      speakingStyle: $('#character-speaking').value,
      background: $('#character-background').value,
      exampleDialogues: splitLines($('#character-examples').value, /\n+/),
      boundaries: splitLines($('#character-boundaries').value, /\n+/),
      portraitBytes: bytes
    });
    showStatus(character.name + ' 已经加入角色库。窗口即将关闭。', true);
    button.textContent = '创建完成';
    setTimeout(() => api.closeCharacterWorkshop(), 900);
  } catch (error) {
    showStatus(error.message || '保存失败，请稍后重试');
    button.disabled = false;
    button.textContent = '创建角色';
  }
});
updatePreview();
