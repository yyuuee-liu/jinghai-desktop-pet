export const ACHIEVEMENT_CATEGORIES = Object.freeze({
  focus: '工作与专注', todo: '待办与 DDL', routine: '作息与健康',
  interaction: '互动与聊天', device: '设备与代币', character: '角色专属', hidden: '隐藏成就'
});

const DAY = 86_400_000;
const dateKey = (value) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function facts(state) {
  const focus = (state.activityLog || []).filter((item) => item.type === 'focus');
  const tasks = (state.todos || []).filter((item) => item.completed && item.completedAt);
  const chats = Object.values(state.conversation || {}).flat();
  const groupRooms = Object.values(state.groupChat?.rooms || {});
  const groupMessages = groupRooms.flatMap((room) => room.messages || []);
  const usedDates = new Set([
    ...Object.entries(state.usageStats || {}).filter(([, item]) => item?.petOpened).map(([key]) => key),
    ...(state.activityLog || []).filter((item) => item.createdAt).map((item) => dateKey(item.createdAt))
  ]);
  const totalKeys = Object.values(state.usageStats || {}).reduce((sum, item) => sum + Number(item?.keyCount || 0), 0);
  const maxDailyKeys = Math.max(0, ...Object.values(state.usageStats || {}).map((item) => Number(item?.keyCount || 0)));
  const routineByDate = {};
  for (const item of state.activityLog || []) {
    if (!['hydrate', 'move', 'break'].includes(item.type)) continue;
    (routineByDate[dateKey(item.createdAt)] ||= new Set()).add(item.type);
  }
  return {
    focus, tasks, chats, groupRooms, groupMessages, usedDates, totalKeys, maxDailyKeys, routineByDate,
    focusMinutes: Math.round(focus.reduce((sum, item) => sum + Number(item.durationMs || 0), 0) / 60000),
    maxFocusMinutes: Math.round(Math.max(0, ...focus.map((item) => Number(item.durationMs || 0))) / 60000),
    earlyTasks: tasks.filter((item) => item.dueAt && new Date(item.dueAt).getTime() - item.completedAt >= DAY).length,
    lastMinuteTasks: tasks.filter((item) => item.dueAt && new Date(item.dueAt).getTime() >= item.completedAt && new Date(item.dueAt).getTime() - item.completedAt <= 10 * 60_000).length,
    recoveredTasks: tasks.filter((item) => item.dueAt && item.completedAt > new Date(item.dueAt).getTime()).length,
    readArchives: Object.values(state.archiveProgress || {}).filter((item) => item.firstReadAt).length,
    chattedCharacters: Object.values(state.conversation || {}).filter((items) => items?.length).length,
    visitedCharacters: Object.keys(state.profileMetrics?.characterVisits || {}).length,
    lateFocus: focus.filter((item) => { const hour = new Date(item.createdAt || 0).getHours(); return hour >= 0 && hour < 5; }).length
  };
}

const a = (id, name, category, description, test, options = {}) => Object.freeze({ id, name, category, description, test, icon: options.icon || category, hidden: Boolean(options.hidden), reward: options.reward || null });

export const ACHIEVEMENTS = Object.freeze([
  a('first_focus', '开工仪式', 'focus', '完成第一次工作计时', (_s, f) => f.focus.length >= 1),
  a('focus_120', '今天很稳', 'focus', '累计完成 120 分钟工作计时', (_s, f) => f.focusMinutes >= 120),
  a('meeting_survivor', '会议幸存者', 'focus', '完成一次至少 90 分钟的计时', (_s, f) => f.maxFocusMinutes >= 90),
  a('tomato_wholesale', '番茄批发商', 'focus', '累计完成 50 次工作计时', (_s, f) => f.focus.length >= 50),
  a('focus_1000', '时间留下了痕迹', 'focus', '累计专注 1,000 分钟', (_s, f) => f.focusMinutes >= 1000, { reward: { type: 'title', id: '时间管理见习员', label: '时间管理见习员' } }),
  a('focus_3000', '与时间长期合作', 'focus', '累计专注 3,000 分钟', (_s, f) => f.focusMinutes >= 3000, { reward: { type: 'title', id: '镜海长期驻留者', label: '镜海长期驻留者' } }),
  a('owl_shift', '猫头鹰不打卡', 'focus', '在凌晨完成一次工作计时', (_s, f) => f.lateFocus >= 1, { hidden: true, reward: { type: 'title', id: '夜班临时工', label: '夜班临时工' } }),
  a('first_todo', '写下来就算开始', 'todo', '创建第一条待办', (s) => (s.todos || []).length >= 1),
  a('first_done', '划掉了', 'todo', '完成第一条待办', (_s, f) => f.tasks.length >= 1),
  a('todo_10', '清单驯养员', 'todo', '累计完成 10 条待办', (_s, f) => f.tasks.length >= 10),
  a('todo_50', '清单管理员', 'todo', '累计完成 50 条待办', (_s, f) => f.tasks.length >= 50),
  a('todo_100', 'DDL 谈判专家', 'todo', '累计完成 100 条待办', (_s, f) => f.tasks.length >= 100, { reward: { type: 'title', id: 'DDL 谈判专家', label: 'DDL 谈判专家' } }),
  a('early_finish', '提前交卷', 'todo', '提前至少一天完成一次 DDL', (_s, f) => f.earlyTasks >= 1),
  a('last_ten_minutes', '最后十分钟奇迹', 'todo', '在 DDL 前十分钟内完成', (_s, f) => f.lastMinuteTasks >= 1, { hidden: true }),
  a('overdue_recovery', '失而复得', 'todo', '完成一条已经逾期的待办', (_s, f) => f.recoveredTasks >= 1),
  a('first_water', '真的去喝了', 'routine', '记录第一次喝水', (s) => (s.activityLog || []).some((item) => item.type === 'hydrate')),
  a('first_break', '人类需要充电', 'routine', '主动记录一次休息', (s) => (s.activityLog || []).some((item) => item.type === 'break')),
  a('capybara_day', '水豚行为', 'routine', '同一天记录喝水、活动与休息', (_s, f) => Object.values(f.routineByDate).some((set) => set.size === 3), { reward: { type: 'title', id: '水豚观察对象', label: '水豚观察对象' } }),
  a('seven_days', '七日生存报告', 'routine', '在七个不同日期使用桌宠', (_s, f) => f.usedDates.size >= 7),
  a('first_click', '你好，桌面居民', 'interaction', '第一次点击角色', (s) => Number(s.profileMetrics?.clickCount || 0) >= 1),
  a('first_drag', '确认不是贴图', 'interaction', '第一次拖动桌宠', (s) => Number(s.profileMetrics?.dragCount || 0) >= 1),
  a('poke_five', '你是不是在戳我', 'interaction', '短时间内连续打扰角色', (s) => Boolean(s.profileMetrics?.rapidPokeUnlocked), { hidden: true }),
  a('chat_10', '开始熟悉', 'interaction', '累计发送与收到 10 条消息', (_s, f) => f.chats.length >= 10),
  a('chat_100', '话题很长', 'interaction', '累计保存 100 条聊天记录', (_s, f) => f.chats.length >= 100),
  a('seven_chats', '七人聊天室', 'interaction', '与七位角色都留下聊天记录', (_s, f) => f.chattedCharacters >= 7),
  a('first_group_chat', '人一多就热闹了', 'interaction', '在多人房间发送第一条消息', (s) => Number(s.groupChat?.totalUserTurns || 0) >= 1),
  a('group_chat_20', '临时群主', 'interaction', '在多人房间累计发言 20 次', (s) => Number(s.groupChat?.totalUserTurns || 0) >= 20, { reward: { type: 'title', id: '镜海群聊主持人', label: '镜海群聊主持人' } }),
  a('all_group_rooms', '五张长期座位票', 'interaction', '在五个常驻多人房间都留下记录', (_s, f) => f.groupRooms.filter((room) => Number(room.userTurns || 0) > 0).length >= 5),
  a('keyboard_warmup', '键盘热身', 'device', '累计记录 1,000 次按键', (_s, f) => f.totalKeys >= 1000),
  a('keyboard_fire', '键盘疑似起火', 'device', '单日记录 10,000 次按键（记录型成就）', (_s, f) => f.maxDailyKeys >= 10000),
  a('keyboard_100k', '字很多，事也很多', 'device', '累计记录 100,000 次按键', (_s, f) => f.totalKeys >= 100000),
  a('first_purchase', '挣了就花', 'device', '完成第一次收藏品购买', (s) => (s.tokenLedger || []).some((item) => item.type === 'purchase')),
  a('first_rename', '重新认识一下', 'device', '设置自己的用户名', (s) => Number(s.userProfile?.renameCount || 0) >= 1),
  a('theme_collector', '桌面换季', 'device', '拥有三套完整界面主题', (s) => (s.collection?.unlocked || []).filter((id) => id.startsWith('theme_')).length >= 3),
  a('all_visited', '所有人都来过', 'character', '让七位角色都担任过当前角色', (_s, f) => f.visitedCharacters >= 7, { reward: { type: 'prop', id: 'mirror_wave', label: '镜海波晶摆件' } }),
  a('archive_reader', '档案管理员', 'character', '阅读 10 份角色档案', (_s, f) => f.readArchives >= 10),
  a('archive_30', '档案室常驻人口', 'character', '阅读 30 份角色档案', (_s, f) => f.readArchives >= 30, { reward: { type: 'title', id: '档案室常驻人口', label: '档案室常驻人口' } }),
  a('trust_50', '长期协作者', 'character', '任意角色亲密度达到 50', (s) => Object.values(s.bonds || {}).some((bond) => bond.trust >= 50)),
  a('trust_100', '数值之外', 'character', '任意角色亲密度达到 100', (s) => Object.values(s.bonds || {}).some((bond) => bond.trust >= 100), { reward: { type: 'title', id: '数值之外的同行者', label: '数值之外的同行者' } }),
  a('trust_all_10', '稳定的七人小组', 'character', '七位角色亲密度均达到 10', (s) => Object.values(s.bonds || {}).length >= 7 && Object.values(s.bonds).every((bond) => bond.trust >= 10)),
  a('trust_all_25', '七份长期通行证', 'character', '七位角色亲密度均达到 25', (s) => Object.values(s.bonds || {}).length >= 7 && Object.values(s.bonds).every((bond) => bond.trust >= 25), { reward: { type: 'title', id: '镜海特别通行者', label: '镜海特别通行者' } }),
  a('panel_wanderer', '门把手成精', 'hidden', '频繁打开不同功能面板', (s) => Number(s.profileMetrics?.panelOpenCount || 0) >= 30, { hidden: true }),
  a('just_passing', '你只是路过', 'hidden', '这里似乎没有发生任何事', () => false, { hidden: true })
]);

export const COLLECTIBLES = Object.freeze([
  { id: 'theme_mirror_dark', type: 'theme', name: '镜海深色', cost: 0, currency: 'keyCount', preview: '深海蓝灰 · 系统无衬线', themeClass: 'theme-mirror-dark' },
  { id: 'theme_mist_lab', type: 'theme', name: '雾白研究室', cost: 4500, currency: 'keyCount', preview: '雾白冰蓝 · 清爽无衬线', themeClass: 'theme-mist-lab' },
  { id: 'theme_warm_archive', type: 'theme', name: '暖灯档案馆', cost: 7500, currency: 'keyCount', preview: '奶油棕金 · 档案宋体', themeClass: 'theme-warm-archive' },
  { id: 'theme_hanguang_lab', type: 'theme', name: '含光实验室', cost: 9500, currency: 'keyCount', preview: '墨绿鎏金 · 研究终端', themeClass: 'theme-hanguang-lab' },
  { id: 'theme_night_terminal', type: 'theme', name: '夜航终端', cost: 12000, currency: 'keyCount', preview: '深紫电蓝 · 等宽数字', themeClass: 'theme-night-terminal' },
  { id: 'title_observer', type: 'title', name: '摸鱼观察员', cost: 3500, currency: 'keyCount', preview: '个人称号' },
  { id: 'title_time_apprentice', type: 'title', name: '时间管理见习员', cost: 5000, currency: 'keyCount', preview: '也可以通过专注成就获得' },
  { id: 'title_capybara', type: 'title', name: '水豚观察对象', cost: 4200, currency: 'keyCount', preview: '看起来非常稳定' },
  { id: 'title_ddl', type: 'title', name: 'DDL 谈判专家', cost: 6800, currency: 'keyCount', preview: '截止日期暂时同意了' },
  { id: 'title_night_shift', type: 'title', name: '夜班临时工', cost: 5200, currency: 'keyCount', preview: '凌晨限定但不鼓励熬夜' },
  { id: 'title_archive_resident', type: 'title', name: '档案室常驻人口', cost: 7200, currency: 'keyCount', preview: '纸页翻动声爱好者' },
  { id: 'title_group_host', type: 'title', name: '镜海群聊主持人', cost: 7600, currency: 'keyCount', preview: '负责防止所有人同时说话' },
  { id: 'title_mirror_guest', type: 'title', name: '镜海特别通行者', cost: 10000, currency: 'keyCount', preview: '七位角色共同认证' },
  { id: 'title_beyond_numbers', type: 'title', name: '数值之外的同行者', cost: 12000, currency: 'keyCount', preview: '关系不再需要数字证明' },
  { id: 'title_long_stay', type: 'title', name: '镜海长期驻留者', cost: 9000, currency: 'keyCount', preview: '已经留下了很久' },
  { id: 'mirror_wave', type: 'prop', name: '镜海波晶摆件', cost: 12000, currency: 'keyCount', preview: '简约桌面摆件', art: './assets/collectibles/mirror-wave-prop.png' }
]);

export function ensureProfileSystems(state) {
  state.achievements ||= {};
  state.profileMetrics ||= { clickCount: 0, dragCount: 0, panelOpenCount: 0, characterVisits: {} };
  state.profileMetrics.characterVisits ||= {};
  state.profileMetrics.characterVisits[state.activeCharacterId] ||= Date.now();
  state.collection ||= { unlocked: [], equippedTheme: 'theme_mirror_dark', equippedProp: null, titles: [], currentTitle: '' };
  state.collection.unlocked ||= [];
  state.collection.titles ||= [];
  if (!state.collection.unlocked.includes('theme_mirror_dark')) state.collection.unlocked.unshift('theme_mirror_dark');
  state.collection.equippedTheme ||= 'theme_mirror_dark';
  state.tokenLedger ||= [];
}

export function evaluateAchievements(state, now = Date.now()) {
  ensureProfileSystems(state);
  const currentFacts = facts(state);
  const unlocked = [];
  for (const achievement of ACHIEVEMENTS) {
    if (state.achievements[achievement.id] || !achievement.test(state, currentFacts)) continue;
    state.achievements[achievement.id] = { unlockedAt: now, seenAt: null };
    const reward = achievement.reward;
    if (reward?.type === 'title' && !state.collection.titles.includes(reward.id)) state.collection.titles.push(reward.id);
    if (reward?.type === 'prop' && !state.collection.unlocked.includes(reward.id)) state.collection.unlocked.push(reward.id);
    unlocked.push(achievement);
  }
  return unlocked;
}

export function purchaseCollectible(state, collectibleId, now = Date.now()) {
  ensureProfileSystems(state);
  const item = COLLECTIBLES.find((entry) => entry.id === collectibleId);
  if (!item) return { ok: false, reason: 'not_found' };
  if (state.collection.unlocked.includes(item.id)) return { ok: false, reason: 'owned', item };
  state.deviceBondPool ||= { workSeconds: 0, keyCount: 0 };
  if (Number(state.deviceBondPool[item.currency] || 0) < item.cost) return { ok: false, reason: 'insufficient', item };
  state.deviceBondPool[item.currency] -= item.cost;
  state.collection.unlocked.push(item.id);
  if (item.type === 'title' && !state.collection.titles.includes(item.name)) state.collection.titles.push(item.name);
  state.tokenLedger.unshift({ id: crypto.randomUUID(), type: 'purchase', collectibleId: item.id, currency: item.currency, amount: item.cost, createdAt: now });
  state.tokenLedger = state.tokenLedger.slice(0, 300);
  return { ok: true, item };
}

export function profileSummary(state) {
  const f = facts(state);
  return { focusMinutes: f.focusMinutes, completedTodos: f.tasks.length, activeDays: f.usedDates.size, chatMessages: f.chats.length + f.groupMessages.length, unlockedAchievements: Object.keys(state.achievements || {}).length };
}
