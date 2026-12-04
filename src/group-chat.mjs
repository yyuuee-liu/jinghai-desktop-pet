import { buildSystemPrompt, localDateKey } from './core.mjs';

export const GROUP_PRESETS = Object.freeze([
  Object.freeze({ id: 'lan_lin', name: '观澜台小休', relation: '爱侣', participantIds: ['lan_qingqiu', 'lin_cang'] }),
  Object.freeze({ id: 'xu_karlie', name: '战术休息室', relation: '爱侣', participantIds: ['xu_tuan', 'karlie_bernadotte'] }),
  Object.freeze({ id: 'shiliu_thirty_seven', name: '日出路线休息站', relation: '爱侣', participantIds: ['shiliu', 'thirty_seven'] }),
  Object.freeze({ id: 'lin_ji', name: '师兄妹茶桌', relation: '师兄妹', participantIds: ['lin_cang', 'ji_fengzhi'] }),
  Object.freeze({ id: 'mirror_lounge', name: '镜海公共休息室', relation: '全员大群', large: true, participantIds: ['lan_qingqiu', 'lin_cang', 'karlie_bernadotte', 'xu_tuan', 'ji_fengzhi', 'shiliu', 'thirty_seven'] })
]);

const MENTION_PATTERNS = Object.freeze({
  lan_qingqiu: /兰擎秋|兰总|菲茨威廉|菲茨/,
  lin_cang: /林苍|苍苍|苍猫|林首席/,
  karlie_bernadotte: /卡尔利|贝尔纳多特/,
  xu_tuan: /徐湍/,
  ji_fengzhi: /季冯之|季老板|师兄/,
  shiliu: /石榴|O0016|十六/,
  thirty_seven: /H1337|三十七|37/
});

export const GROUP_LIFE_DAILY_LIMIT = 8;
const GROUP_LIFE_INTERVALS = Object.freeze({
  quiet: Object.freeze({ initial: [8, 15], repeat: [90, 180] }),
  normal: Object.freeze({ initial: [3, 8], repeat: [35, 90] }),
  lively: Object.freeze({ initial: [1, 3], repeat: [15, 40] })
});

export const GROUP_LIFE_SCENES = Object.freeze([
  Object.freeze({ id: 'report_page_seven', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '这份报告第七页的数据对不上。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '看到了，已经让人重做。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '你们两个看文件的速度，多少有点不给普通人活路。' })
  ]) }),
  Object.freeze({ id: 'mystery_drink', kind: '吐槽', messages: Object.freeze([
    Object.freeze({ characterId: 'karlie_bernadotte', text: '徐湍，你已经盯着那杯东西看五分钟了。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '我在判断它是不是饮料。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '喝一口就知道了。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '那是风险最高的判断方法。' })
  ]) }),
  Object.freeze({ id: 'coffee_swapped', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'ji_fengzhi', text: '谁把我的咖啡换成养生茶了？' }),
    Object.freeze({ characterId: 'lin_cang', text: '师兄，猜猜看。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '如果我说很好喝，能换回来吗？' }),
    Object.freeze({ characterId: 'lin_cang', text: '不能。' })
  ]) }),
  Object.freeze({ id: 'route_photo', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'thirty_seven', text: '［图片］明早的路线。' }),
    Object.freeze({ characterId: 'shiliu', text: '你至少应该说明这是去看日出，不然很像任务现场。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '是去看日出。' })
  ]) }),
  Object.freeze({ id: 'stuck_talisman', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'shiliu', text: '这个结卡住了。37，帮我一下。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '给我。拆掉重装。' }),
    Object.freeze({ characterId: 'shiliu', text: '等一下，我说的是帮忙，不是彻底消灭它。' })
  ]) }),
  Object.freeze({ id: 'meeting_length', kind: '吐槽', messages: Object.freeze([
    Object.freeze({ characterId: 'lan_qingqiu', text: '会议比预计多开了四十分钟。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '看来“最后补充一点”仍然是某种时间法术。' }),
    Object.freeze({ characterId: 'lin_cang', text: '而且通常不止一点。' })
  ]) }),
  Object.freeze({ id: 'lunch_vote', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'karlie_bernadotte', text: '午饭投票。先说好，“都可以”算弃权。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '我都——' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '你已弃权。下一位。' }),
    Object.freeze({ characterId: 'shiliu', text: '这套规则意外地有效。' })
  ]) }),
  Object.freeze({ id: 'wrong_group', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'ji_fengzhi', text: '刚才那条不是发给这个群的。诸位当没看见。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '看见了。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '已读。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '这个群最缺的就是善意。' })
  ]) }),
  Object.freeze({ id: 'lost_file', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '有人看见我刚才整理的记录吗？' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '在你左手边，被茶杯压住了。' }),
    Object.freeze({ characterId: 'lin_cang', text: '找到了。谢谢。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '远程寻物成功，建议兰总开个收费项目。' })
  ]) }),
  Object.freeze({ id: 'quiet_check', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'shiliu', text: '今天群里怎么这么安静？' }),
    Object.freeze({ characterId: 'xu_tuan', text: '都在。只是不需要持续确认。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '这句话很有徐湍风格。' })
  ]) }),
  Object.freeze({ id: 'equipment_label', kind: '吐槽', messages: Object.freeze([
    Object.freeze({ characterId: 'thirty_seven', text: '谁在我的工具箱上贴了“禁止暴力维修”？' }),
    Object.freeze({ characterId: 'shiliu', text: '这是善意提醒。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '字是卡尔利写的。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '但意见是全票通过的。' })
  ]) }),
  Object.freeze({ id: 'late_snack', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'karlie_bernadotte', text: '有人要夜宵吗？我只问一次。' }),
    Object.freeze({ characterId: 'lin_cang', text: '现在已经很晚了。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '她没有问时间，她问的是立场。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '少量。不要太甜。' })
  ]) }),
  Object.freeze({ id: 'umbrella_count', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '外面在下雨。门边只有六把伞。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '我的给你。我和你一起走。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '明白了，缺的不是伞，是我不该留在这里。' })
  ]) }),
  Object.freeze({ id: 'music_volume', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'shiliu', text: '我在改新段落。音量会不会太大？' }),
    Object.freeze({ characterId: 'xu_tuan', text: '当前不影响工作。可以继续。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '翻译：好听，再放大一点。' })
  ]) }),
  Object.freeze({ id: 'unread_99', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'lan_qingqiu', text: '谁在十分钟内发了九十九条消息？' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '纠正一下，其中八十六条是表情。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '没有区别。' })
  ]) }),
  Object.freeze({ id: 'chair_repair', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'ji_fengzhi', text: '这把椅子好像快散了。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '别动。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '你说晚了一秒。' }),
    Object.freeze({ characterId: 'shiliu', text: '［图片］留档了。' })
  ]) }),
  Object.freeze({ id: 'window_seat', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '今天窗边的光很好。' }),
    Object.freeze({ characterId: 'shiliu', text: '给我留个位子，我带吃的过去。' }),
    Object.freeze({ characterId: 'lin_cang', text: '好。别带太甜的。' })
  ]) }),
  Object.freeze({ id: 'password_hint', kind: '吐槽', messages: Object.freeze([
    Object.freeze({ characterId: 'karlie_bernadotte', text: '谁把共享文件的提示写成“你肯定猜得到”？' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '这是一种对默契的美好期待。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '改掉。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '美好期待结束了。' })
  ]) }),
  Object.freeze({ id: 'plant_duty', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'xu_tuan', text: '窗边那盆植物需要浇水。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '你怎么连这个都做了状态监测？' }),
    Object.freeze({ characterId: 'xu_tuan', text: '因为上次交给你之后，它差点淹死。' })
  ]) }),
  Object.freeze({ id: 'photo_blur', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'thirty_seven', text: '［图片］' }),
    Object.freeze({ characterId: 'shiliu', text: '这张照片里唯一清楚的是你的手指。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '路况很清楚。' }),
    Object.freeze({ characterId: 'shiliu', text: '你对“清楚”的定义需要维修。' })
  ]) }),
  Object.freeze({ id: 'temperature_vote', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'lan_qingqiu', text: '室温需要调整吗？' }),
    Object.freeze({ characterId: 'lin_cang', text: '再高一度。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '我反对，但少数服从猫。' })
  ]) }),
  Object.freeze({ id: 'delivery_owner', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'shiliu', text: '门口有一个没有署名的巨大包裹。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '先声明，不是危险古董。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '你这句话没有降低风险。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '拆。兰总不在的时候拆。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '我在。' })
  ]) }),
  Object.freeze({ id: 'data_backup', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '今天的记录已经做了两份备份。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '第三份在离线设备里。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '和你们合作最大的安全感，是丢东西都很困难。' })
  ]) }),
  Object.freeze({ id: 'shoe_mud', kind: '吐槽', messages: Object.freeze([
    Object.freeze({ characterId: 'lan_qingqiu', text: '谁把泥带进了休息室？' }),
    Object.freeze({ characterId: 'thirty_seven', text: '我。会处理。' }),
    Object.freeze({ characterId: 'shiliu', text: '他已经拿着清洁工具站起来了，你甚至没来得及训人。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '我没有打算训人。' })
  ]) }),
  Object.freeze({ id: 'book_recommendation', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '有人想看这篇新论文吗？结论很有意思。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '你说“有意思”的东西，通常需要我先补三门课。' }),
    Object.freeze({ characterId: 'lin_cang', text: '我可以给你写摘要。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '那我现在就有兴趣了。' })
  ]) }),
  Object.freeze({ id: 'alarm_owner', kind: '搞笑', messages: Object.freeze([
    Object.freeze({ characterId: 'karlie_bernadotte', text: '谁的闹钟响了三遍还没人认领？' }),
    Object.freeze({ characterId: 'shiliu', text: '季冯之。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '不可能，我给它设置的是温柔提醒。' }),
    Object.freeze({ characterId: 'thirty_seven', text: '第四遍了。' })
  ]) }),
  Object.freeze({ id: 'tea_strength', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'ji_fengzhi', text: '林苍，茶放你桌上了。今天泡得淡。' }),
    Object.freeze({ characterId: 'lin_cang', text: '谢谢师兄。你自己的那杯呢？' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '被某位战术指挥官征用了。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '这是物资合理调配。' })
  ]) }),
  Object.freeze({ id: 'map_annotation', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'thirty_seven', text: '路线图更新了。红色区域不要走。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '备用路线已补在右侧。' }),
    Object.freeze({ characterId: 'shiliu', text: '你们两个合作时，连迷路都显得很没礼貌。' })
  ]) }),
  Object.freeze({ id: 'silent_typing', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'lan_qingqiu', text: '刚才是谁一直显示“正在输入”？' }),
    Object.freeze({ characterId: 'shiliu', text: '我。想说的话太多，最后删了。' }),
    Object.freeze({ characterId: 'lin_cang', text: '没关系。想好再说。' })
  ]) }),
  Object.freeze({ id: 'recipe_math', kind: '吐槽', messages: Object.freeze([
    Object.freeze({ characterId: 'karlie_bernadotte', text: '食谱写“盐适量”，适量到底是多少？' }),
    Object.freeze({ characterId: 'xu_tuan', text: '取决于总质量和目标浓度。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '我问的是做饭，不是武器配比。' }),
    Object.freeze({ characterId: 'xu_tuan', text: '原理相同。' })
  ]) }),
  Object.freeze({ id: 'borrowed_jacket', kind: '交流', messages: Object.freeze([
    Object.freeze({ characterId: 'shiliu', text: '谁的外套落在沙发上了？' }),
    Object.freeze({ characterId: 'thirty_seven', text: '我的。你冷就穿。' }),
    Object.freeze({ characterId: 'karlie_bernadotte', text: '收到，我们都没看见这段。' }),
    Object.freeze({ characterId: 'shiliu', text: '你最好真的没看见。' })
  ]) }),
  Object.freeze({ id: 'five_minute_break', kind: '互助', messages: Object.freeze([
    Object.freeze({ characterId: 'lin_cang', text: '大家都看屏幕太久了。休息五分钟。' }),
    Object.freeze({ characterId: 'lan_qingqiu', text: '同意。手上的内容先保存。' }),
    Object.freeze({ characterId: 'ji_fengzhi', text: '难得是你们主动宣布休息，我已经站起来了。' })
  ]) })
]);

export function ensureGroupChat(state) {
  state.groupChat ||= { activePresetId: null, rooms: {}, totalUserTurns: 0 };
  state.groupChat.rooms ||= {};
  state.groupChat.totalUserTurns = Math.max(0, Number(state.groupChat.totalUserTurns || 0));
  return state.groupChat;
}

export function groupPreset(presetId) {
  return GROUP_PRESETS.find((preset) => preset.id === presetId) || null;
}

export function ensureGroupRoom(state, presetId, now = Date.now()) {
  const preset = groupPreset(presetId);
  if (!preset) return null;
  const group = ensureGroupChat(state);
  group.rooms[preset.id] ||= { presetId: preset.id, participantIds: [...preset.participantIds], messages: [], userTurns: 0, createdAt: now, updatedAt: now };
  return group.rooms[preset.id];
}

export function openGroupRoom(state, presetId, now = Date.now()) {
  const room = ensureGroupRoom(state, presetId, now);
  if (room) ensureGroupChat(state).activePresetId = room.presetId;
  return room;
}

export function activeGroupRoom(state) {
  const group = ensureGroupChat(state);
  return group.activePresetId ? group.rooms[group.activePresetId] || null : null;
}

export function addGroupMessage(state, presetId, role, text, options = {}) {
  const room = options.activate === false
    ? ensureGroupRoom(state, presetId, options.createdAt || Date.now())
    : openGroupRoom(state, presetId, options.createdAt || Date.now());
  if (!room) return null;
  const message = { id: crypto.randomUUID(), role, text: String(text || '').slice(0, 500), createdAt: options.createdAt || Date.now() };
  if (options.characterId) message.characterId = options.characterId;
  room.messages.push(message);
  room.messages = room.messages.slice(-400);
  room.updatedAt = message.createdAt;
  if (role === 'user') {
    room.userTurns += 1;
    state.groupChat.totalUserTurns += 1;
  }
  return message;
}

export function selectGroupResponders(room, userText = '', random = Math.random) {
  if (!room?.participantIds?.length) return [];
  const turn = Math.max(0, Number(room.userTurns || 1) - 1);
  const first = turn % room.participantIds.length;
  const mentioned = room.participantIds.filter((id) => MENTION_PATTERNS[id]?.test(String(userText || '')));
  const rotated = Array.from({ length: room.participantIds.length }, (_item, offset) => room.participantIds[(first + offset) % room.participantIds.length]);
  if (!room.participantIds.length || !room.presetId) return [];
  if (room.presetId !== 'mirror_lounge') return [...new Set([...mentioned, ...rotated])].slice(0, Math.min(2, room.participantIds.length));
  const roll = Number(random());
  const count = mentioned.length
    ? Math.min(3, Math.max(1, mentioned.length), room.participantIds.length)
    : roll < 0.18 ? 0 : roll < 0.65 ? 1 : roll < 0.92 ? 2 : 3;
  return [...new Set([...mentioned, ...rotated])].slice(0, count);
}

export function planGroupResponses(room, userText = '', random = Math.random) {
  const responders = selectGroupResponders(room, userText, random);
  return responders.map((characterId, index) => {
    const styleRoll = Number(random());
    return {
      characterId,
      delayMs: Math.round(900 + Number(random()) * 5200 + index * 700),
      style: styleRoll > 0.92 ? 'burst' : styleRoll > 0.78 ? 'long' : 'brief'
    };
  });
}

export function effectiveGroupLifeLimit(state) {
  const participantIds = groupPreset('mirror_lounge').participantIds;
  const trustValues = participantIds.map((id) => Math.max(0, Math.min(100, Number(state.bonds?.[id]?.trust || 0))));
  const averageTrust = trustValues.reduce((sum, value) => sum + value, 0) / Math.max(1, trustValues.length);
  const trustBonus = Math.min(10, Math.floor(averageTrust / 20) * 2);
  const baseLimit = Math.max(1, Math.min(20, Number(state.settings?.groupLife?.dailyLimitBase || GROUP_LIFE_DAILY_LIMIT)));
  return { baseLimit, trustBonus, averageTrust, total: Math.min(30, baseLimit + trustBonus) };
}

function groupLifeInterval(state, phase, random) {
  const frequency = ['quiet', 'normal', 'lively'].includes(state.settings?.groupLife?.frequency) ? state.settings.groupLife.frequency : 'normal';
  const [minimum, maximum] = GROUP_LIFE_INTERVALS[frequency][phase];
  return Math.round((minimum + Number(random()) * (maximum - minimum)) * 60_000);
}

export function scheduleGroupLife(state, now = Date.now(), random = Math.random) {
  const room = ensureGroupRoom(state, 'mirror_lounge', now);
  room.life ||= { date: localDateKey(now), count: 0, nextAt: now + groupLifeInterval(state, 'initial', random), recentSceneIds: [] };
  if (room.life.date !== localDateKey(now)) room.life = { date: localDateKey(now), count: 0, nextAt: now + groupLifeInterval(state, 'initial', random), recentSceneIds: [] };
  return room.life;
}

export function emitDueGroupLife(state, now = Date.now(), random = Math.random) {
  const room = ensureGroupRoom(state, 'mirror_lounge', now);
  const life = scheduleGroupLife(state, now, random);
  if (state.settings?.groupLife?.enabled === false || life.count >= effectiveGroupLifeLimit(state).total || now < Number(life.nextAt || 0)) return null;
  const available = GROUP_LIFE_SCENES.filter((scene) => !life.recentSceneIds.includes(scene.id));
  const pool = available.length ? available : GROUP_LIFE_SCENES;
  const scene = pool[Math.min(pool.length - 1, Math.floor(Number(random()) * pool.length))];
  const startAt = now - Math.max(0, scene.messages.length - 1) * 4500;
  scene.messages.forEach((message, index) => addGroupMessage(state, 'mirror_lounge', 'assistant', message.text, {
    characterId: message.characterId,
    createdAt: startAt + index * 4500,
    activate: false
  }));
  life.count += 1;
  life.nextAt = now + groupLifeInterval(state, 'repeat', random);
  life.recentSceneIds = [...life.recentSceneIds, scene.id].slice(-6);
  return { sceneId: scene.id, kind: scene.kind, messages: scene.messages, room };
}

function relationshipSummary(state, participantIds) {
  const names = Object.fromEntries((state.characters || []).map((character) => [character.id, character.name]));
  return (state.relationships || [])
    .filter((edge) => participantIds.includes(edge.sourceId) && participantIds.includes(edge.targetId))
    .map((edge) => `${names[edge.sourceId] || edge.sourceId}与${names[edge.targetId] || edge.targetId}的固定关系为${edge.type}`)
    .slice(0, 14)
    .join('；') || '除既有人物设定外没有新增关系。';
}

export function buildGroupCharacterPrompt(state, room, characterId, options = {}) {
  const names = Object.fromEntries((state.characters || []).map((character) => [character.id, character.name]));
  const transcript = (room.messages || []).slice(-12).map((message) => {
    const speaker = message.role === 'user' ? (state.userProfile?.displayName || '用户') : (names[message.characterId] || '角色');
    return `[${speaker}] ${message.text}`;
  }).join('\n') || '暂无群聊记录';
  const styleInstruction = options.style === 'burst'
    ? '这次可以连续发送 2～3 条很短的消息，每条单独一行；仍然只能扮演当前角色。'
    : options.style === 'long'
      ? '这次可以少见地认真说一大段，控制在 160 个汉字以内，但不要替其他角色发言。'
      : '本轮发言控制在 60 个汉字以内。若不需要长篇解释，优先给一句自然、有角色辨识度的回应。';
  return [
    buildSystemPrompt(state, characterId),
    `你正在多人房间中。参与者：${room.participantIds.map((id) => names[id] || id).join('、')}，以及用户${state.userProfile?.displayName || '你'}。`,
    `参与角色的固定关系：${relationshipSummary(state, room.participantIds)}。固定关系不可改变。`,
    '你只能写当前角色自己的一条发言，不得代替其他角色说话，不得输出角色名标签，不得让对话自动延续。可以回应上一位角色，但不要复述其台词。',
    styleInstruction,
    `最近的房间记录：\n${transcript}`
  ].join('\n');
}
