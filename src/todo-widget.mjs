const api = window.desktopPet;
const $ = (selector) => document.querySelector(selector);
let todos = [];
let editingId = null;
const expandedTodos = new Set();

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
}

function sortOpen(items) {
  return items.filter((todo) => !todo.completed).sort((a, b) => {
    if (!a.dueAt && !b.dueAt) return Number(b.createdAt || 0) - Number(a.createdAt || 0);
    if (!a.dueAt) return 1;
    if (!b.dueAt) return -1;
    return new Date(a.dueAt) - new Date(b.dueAt);
  });
}

function dueLabel(todo) {
  if (!todo.dueAt) return '未设截止时间';
  const due = new Date(todo.dueAt);
  if (!Number.isFinite(due.getTime())) return '未设截止时间';
  return `${due.getTime() < Date.now() ? '已逾期' : '截止'} · ${due.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}

function toDateTimeLocal(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function subtaskMarkup(todo) {
  const subtasks = Array.isArray(todo.subtasks) ? todo.subtasks : [];
  const completedCount = subtasks.filter((item) => item.completed).length;
  const open = expandedTodos.has(todo.id);
  if (!subtasks.length && !open) return `<button class="note-expand" data-expand="${escapeHtml(todo.id)}" aria-expanded="false"><i>›</i> 添加小待办</button>`;
  return `<button class="note-expand" data-expand="${escapeHtml(todo.id)}" aria-expanded="${open}"><i>›</i> 小待办 ${completedCount}/${subtasks.length}</button>
    <section class="subtask-area" ${open ? '' : 'hidden'}>
      ${subtasks.map((item) => `<div class="subtask-row ${item.completed ? 'done' : ''}"><button class="subtask-check" data-subtask-toggle="${escapeHtml(todo.id)}:${escapeHtml(item.id)}">${item.completed ? '✓' : ''}</button><span title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</span><button class="subtask-delete" data-subtask-delete="${escapeHtml(todo.id)}:${escapeHtml(item.id)}" title="删除小待办">×</button></div>`).join('')}
      <form class="subtask-form" data-subtask-form="${escapeHtml(todo.id)}"><input maxlength="80" placeholder="添加小待办…" autocomplete="off"><button type="submit" title="添加小待办">+</button></form>
    </section>`;
}

function todoMarkup(todo) {
  const overdue = todo.dueAt && new Date(todo.dueAt).getTime() < Date.now();
  return `<article class="note-card ${overdue ? 'overdue' : ''}"><div class="task-row"><button class="note-check" data-toggle="${escapeHtml(todo.id)}" title="标记完成"></button><div class="todo-copy"><strong>${escapeHtml(todo.title)}</strong><small>${dueLabel(todo)}</small></div><button class="note-edit" data-edit="${escapeHtml(todo.id)}" title="编辑标题与截止时间" aria-label="编辑待办">✎</button><button class="note-delete" data-delete="${escapeHtml(todo.id)}" title="删除待办" aria-label="删除待办">×</button></div>${subtaskMarkup(todo)}</article>`;
}

function render() {
  const open = sortOpen(todos);
  const today = new Date();
  $('#note-date').textContent = today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
  $('#note-count').textContent = open.length;
  $('#note-status').textContent = open.length ? `今天还有 ${open.length} 件事，慢慢来。` : '今天的清单已清空，可以安心休息。';
  $('#note-list').innerHTML = open.length ? open.map(todoMarkup).join('') : '<p class="note-empty">没有急着要完成的事。<br>给自己留一点空白。</p>';
}

function leaveEditMode() {
  editingId = null;
  $('#note-form').reset();
  $('#note-submit').textContent = '添加';
  $('#note-cancel').hidden = true;
  $('#note-title').placeholder = '写下一件要做的事…';
}

function editTodo(id) {
  const todo = todos.find((item) => item.id === id);
  if (!todo) return;
  editingId = id;
  $('#note-title').value = todo.title;
  $('#note-due').value = toDateTimeLocal(todo.dueAt);
  $('#note-submit').textContent = '保存';
  $('#note-cancel').hidden = false;
  $('#note-title').placeholder = '修改标题…';
  $('#note-title').focus();
}

async function mutate(action) {
  try {
    todos = await api.mutateWidgetTodos(action);
    render();
  } catch (error) {
    $('#note-status').textContent = error.message || '保存失败，请重试。';
  }
}

$('#note-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = $('#note-title').value.trim();
  if (!title) return;
  await mutate(editingId
    ? { type: 'update', id: editingId, title, dueAt: $('#note-due').value }
    : { type: 'create', title, dueAt: $('#note-due').value });
  leaveEditMode();
});

$('#note-cancel').addEventListener('click', leaveEditMode);
$('#note-hide').addEventListener('click', () => api.hideTodoWidget());
$('#note-list').addEventListener('submit', (event) => {
  const form = event.target.closest('[data-subtask-form]');
  if (!form) return;
  event.preventDefault();
  const input = form.querySelector('input');
  const title = input.value.trim();
  if (title) mutate({ type: 'create-subtask', id: form.dataset.subtaskForm, title });
});
document.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-toggle]');
  const edit = event.target.closest('[data-edit]');
  const remove = event.target.closest('[data-delete]');
  const expand = event.target.closest('[data-expand]');
  const subtaskToggle = event.target.closest('[data-subtask-toggle]');
  const subtaskDelete = event.target.closest('[data-subtask-delete]');
  if (toggle) mutate({ type: 'toggle', id: toggle.dataset.toggle });
  if (edit) editTodo(edit.dataset.edit);
  if (remove) mutate({ type: 'delete', id: remove.dataset.delete });
  if (expand) {
    const id = expand.dataset.expand;
    if (expandedTodos.has(id)) expandedTodos.delete(id); else expandedTodos.add(id);
    render();
  }
  if (subtaskToggle) {
    const [id, subtaskId] = subtaskToggle.dataset.subtaskToggle.split(':');
    mutate({ type: 'toggle-subtask', id, subtaskId });
  }
  if (subtaskDelete) {
    const [id, subtaskId] = subtaskDelete.dataset.subtaskDelete.split(':');
    mutate({ type: 'delete-subtask', id, subtaskId });
  }
});

api.onTodosChanged?.((nextTodos) => {
  if (!Array.isArray(nextTodos)) return;
  todos = nextTodos;
  render();
});

api.loadWidgetTodos().then((storedTodos) => {
  todos = Array.isArray(storedTodos) ? storedTodos : [];
  render();
});
