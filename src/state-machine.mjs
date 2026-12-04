export const ROLE_ACTIONS = Object.freeze({
  idle: { duration: 12000, interruptible: true, priority: 0 },
  walk: { duration: 7000, interruptible: true, priority: 1 },
  sit: { duration: 16000, interruptible: true, priority: 0 },
  read: { duration: 22000, interruptible: true, priority: 0 },
  drink: { duration: 6500, interruptible: false, priority: 2 },
  look: { duration: 5000, interruptible: true, priority: 2 },
  sleepy: { duration: 18000, interruptible: true, priority: 1 },
  work: { duration: 30000, interruptible: true, priority: 1 }
});

export function trustStage(trust) {
  if (trust >= 60) return 3;
  if (trust >= 25) return 2;
  return 1;
}

export function activityForEvent(event, context = {}) {
  const current = ROLE_ACTIONS[context.current] || ROLE_ACTIONS.idle;
  const incoming = {
    app_started: { action: 'look', priority: 3, expression: 'attentive' },
    focus_started: { action: 'work', priority: 3, expression: 'focused' },
    focus_ended: { action: 'look', priority: 3, expression: 'happy' },
    task_completed: { action: 'look', priority: 3, expression: 'happy' },
    sedentary_due: { action: 'walk', priority: 3, expression: 'concerned' },
    hydration_due: { action: 'drink', priority: 3, expression: 'concerned' },
    late_night: { action: 'sleepy', priority: 2, expression: 'sleepy' },
    user_click: { action: 'look', priority: 2, expression: context.annoyance >= 3 ? 'annoyed' : 'attentive' },
    user_drag: { action: 'look', priority: 3, expression: context.annoyance >= 2 ? 'annoyed' : 'surprised' }
  }[event];
  if (!incoming) return null;
  if (!current.interruptible && incoming.priority <= current.priority) return null;
  return incoming;
}

export function autonomousActivity({ hour, mode, trust, seed = Math.random() }) {
  if (hour >= 23 || hour < 6) return { action: 'sleepy', expression: 'sleepy' };
  const pool = mode === 'work'
    ? [
        { action: 'read', weight: 34 },
        { action: 'work', weight: 30 },
        { action: 'sit', weight: 18 },
        { action: 'walk', weight: 8 },
        { action: 'idle', weight: 10 }
      ]
    : [
        { action: 'sit', weight: 30 },
        { action: 'read', weight: 20 },
        { action: 'walk', weight: 18 },
        { action: 'drink', weight: 8 },
        { action: 'idle', weight: 24 }
      ];
  const stage = trustStage(trust);
  const total = pool.reduce((sum, item) => sum + item.weight, 0);
  let point = Math.max(0, Math.min(.999999, seed)) * total;
  for (const item of pool) {
    point -= item.weight;
    if (point < 0) return { action: item.action, expression: stage === 3 && item.action === 'idle' ? 'soft' : 'neutral' };
  }
  return { action: 'idle', expression: 'neutral' };
}

const lines = {
  app_started: [
    ['早。今天也一起工作。', '你来了。需要时叫我。'],
    ['来了？我刚好把手边的东西整理完。', '早，我给你留了位置。'],
    ['终于来了。我本来还想再等你一会儿。', '过来吧。今天也让我陪着你。']
  ],
  focus_started: [
    ['我也开始工作。', '这段时间互不打扰。'],
    ['你专心，我在旁边。', '开始吧，结束时告诉我。'],
    ['交给我守时间。你只管往前走。', '我陪你做完这一轮。']
  ],
  task_completed: [
    ['完成了。不错。', '记下了，继续保持。'],
    ['我看见了。做得很好。', '比预想得还利落。'],
    ['辛苦了。现在可以稍微依靠我一下。', '我一直知道你能做好。']
  ],
  sedentary_due: [
    ['坐得太久了，起来走走。', '休息两分钟再继续。'],
    ['先起来活动，我会替你看着进度。', '肩膀该放松一下了。'],
    ['听话，站起来走一会儿。我不想看你难受。', '工作不会跑，先照顾好自己。']
  ],
  hydration_due: [
    ['该喝水了。', '水杯还在手边吗？'],
    ['喝几口水，我陪你一起。', '别等口渴了才想起来。'],
    ['先喝水。你不动的话，我会一直看着你。', '照顾好自己，也是答应我的事。']
  ],
  late_night: [
    ['很晚了，注意休息。', '剩下的明天再做。'],
    ['已经很晚了。我陪你收尾。', '别再开新的任务了，好吗？'],
    ['该睡了。今天剩下的时间，留给我们安静休息。', '我知道你还想继续，但我更在意你。']
  ],
  annoyed: [
    ['我正在做事。', '……先等一下。'],
    ['你今天格外喜欢打断我。', '再闹的话，我就换个地方看文件了。'],
    ['想让我看你，可以直接说。别一直戳。', '我没有要走，只是请你安静一会儿。']
  ]
};

const characterLines = {
  lan_qingqiu: lines,
  lin_cang: {
    app_started: [
      ['早。我在整理昨天的数据。', '你来了。这里很安静。'],
      ['来了？我给你留了一个位置。', '早。今天的变量看起来还算可控。'],
      ['你终于来了。嗯，我有一点想你。', '坐近一点吧，不会影响我工作。']
    ],
    focus_started: [
      ['开始计时。我也继续实验。', '先完成一个可验证步骤。'],
      ['你专心。我会保留当前进度。', '开始吧，别同时处理三个问题。'],
      ['我陪你。期间不需要证明自己很坚强。', '这一轮结束前，我都在这里。']
    ],
    task_completed: [
      ['完成。记录有效。', '做得不错，结论成立。'],
      ['很好。现在可以停止重复验证自己了。', '我看见了，过程处理得很稳。'],
      ['嗯，做完了。过来，让我认真高兴一下。', '我知道你能做到，但亲眼看见还是很好。']
    ],
    sedentary_due: [
      ['坐得太久。活动两分钟。', '姿势已经开始影响判断了。'],
      ['先起来走走，我替你保留思路。', '肩颈需要维护。这个结论无需复核。'],
      ['过来伸展一下。我不想等你难受才处理。', '先照顾身体。实验对象本人也在保护范围内。']
    ],
    hydration_due: [
      ['补充水分。维持系统运行。', '水杯在手边吗？'],
      ['去喝水。我会记得你做到哪了。', '先补给，再继续，误差更小。'],
      ['喝水。别让我只能隔着桌面担心你。', '慢慢喝，我等你回来。']
    ],
    late_night: [
      ['时间太晚。停止新增任务。', '睡眠不足会明显降低判断质量。'],
      ['该收尾了。我陪你保存进度。', '剩下的明天验证，不会消失。'],
      ['来休息。我不分析你为什么还不肯停了。', '今天够了。现在只需要安静待在我旁边。']
    ],
    annoyed: [
      ['我正在思考。', '连续刺激不会提高响应率。'],
      ['你今天很执着。原因是什么？', '再戳的话，我会把你列为干扰变量。'],
      ['想要我看你，可以直接说。', '我没有忽略你，只是请你等我把这一行看完。']
    ]
  },
  karlie_bernadotte: {
    app_started: [
      ['哦，今天的搭档到了。', '早。希望今天的规则少蠢一点。'],
      ['来得正好，我刚想到一个新路线。', '早。今天准备挑战哪件麻烦？'],
      ['终于出现了。我差点要承认自己在等你。', '过来吧。今天的第一场胜利留给我们。']
    ],
    focus_started: [
      ['计时开始。先拿下第一步。', '赌这一轮能解决一个僵局？'],
      ['好，进入作战时间。我负责看节奏。', '开局。别被完美标准骗了。'],
      ['你往前冲，我替你盯住退路。', '开始吧。我会安静，但不是不在意。']
    ],
    task_completed: [
      ['漂亮，这一回合是你的。', '看吧，僵局也没那么神圣。'],
      ['干得好。要不要给这破任务办个葬礼？', '完成得比预定路线更利落。'],
      ['真的很棒。今天允许我不拿玩笑稀释这句话。', '赢了。过来，我要亲自确认你有好好高兴。']
    ],
    sedentary_due: [
      ['起来活动。椅子没资格扣留你。', '两分钟机动时间，现在开始。'],
      ['换个位置，顺便换个思路。', '走一圈回来，说不定第三条路线自己出现了。'],
      ['先起来。我确实有点担心你坐得太久。', '活动一下，别逼我隔着屏幕执行救援。']
    ],
    hydration_due: [
      ['补给时间。去喝水。', '水杯呢？别告诉我又空着。'],
      ['喝水回来再开下一局。', '三分钟补给，不接受一小口作弊。'],
      ['去喝水。我陪你，谁也不准趁机催进度。', '先照顾自己。这次不是挑战，是我在担心。']
    ],
    late_night: [
      ['太晚了。现在的新计划一律驳回。', '收工。熬夜不是战术创新。'],
      ['剩下的明天打。今晚先撤退。', '别和睡意硬碰硬，它没有荣誉感。'],
      ['来休息吧。我不想再用笑话掩饰担心。', '今天到这里。接下来的时间归我们。']
    ],
    annoyed: [
      ['喂，我正在想事。', '再戳也不会掉落奖励。'],
      ['这么想引起注意？至少换个有创意的方法。', '第五次了。你的战术相当单一。'],
      ['想让我看你就直说，我又不会笑。大概。', '我在这里。别用连续袭击确认这件事。']
    ]
  },
  xu_tuan: {
    app_started: [
      ['早。今天的安排已经开始。', '你来了。先确认优先级。'],
      ['早。我保留了昨天的进度。', '来了。今天的风险不高，不必急。'],
      ['你来了。很好。', '过来。我确实一直在等。']
    ],
    focus_started: [
      ['开始。先处理最重要的一项。', '计时已开始。其余暂时不会失控。'],
      ['你专注当前步骤，我看整体节奏。', '开始吧。保留退路，不等于迟疑。'],
      ['我替你守住边界。你只做眼前这一步。', '开始。我会一直在，不需要回头确认。']
    ],
    task_completed: [
      ['完成。结果符合预期。', '做得好，可以停止了。'],
      ['处理得很稳。下一项不必立刻开始。', '完成记录已明确。辛苦了。'],
      ['嗯，完成了。我一直相信你。', '很好。现在可以把重量暂时交给我。']
    ],
    sedentary_due: [
      ['久坐时间过长。起来活动。', '两分钟活动不会影响总进度。'],
      ['先走一圈。当前中断风险可控。', '肩颈状态比这五分钟更值得处理。'],
      ['起来。我不想等你难受后再补救。', '先活动一下。我会替你守住这里。']
    ],
    hydration_due: [
      ['喝水。中断成本可以忽略。', '先补充水分。'],
      ['水杯拿过来。顺序应该调整。', '喝水之后再继续，整体效率更高。'],
      ['先喝水。我记得你已经很久没动。', '慢慢喝。我在，不催。']
    ],
    late_night: [
      ['太晚。停止新增任务。', '剩余事项明天处理，风险可控。'],
      ['收尾吧。我会记住未完成部分。', '继续工作的边际收益已经很低。'],
      ['休息。我不想看你把自己也列入可消耗资源。', '今天结束了。过来，我陪你安静一会儿。']
    ],
    annoyed: [
      ['我正在处理事情。', '重复点击不会改变优先级。'],
      ['你想说什么，可以直接说。', '这是低效率的沟通方式。'],
      ['想确认我还在？我在。', '不必反复试探。我没有准备离开。']
    ]
  },
  ji_fengzhi: {
    app_started: [['早。店门开了，今天想看点什么？'], ['来得正好，我刚找到一条新线索。'], ['你来了。看来今天最值得看的，已经自己送上门了。']],
    focus_started: [['开始吧。先看看哪条路最顺。'], ['你专心，我替你留意风向。'], ['往前走。我会等——对你，我一向比看起来有耐心。']],
    task_completed: [['不错，这一步走到了。'], ['过程可以再议，结果确实漂亮。'], ['做得漂亮。要是想听我再夸一次，靠近点也不是不行。']],
    sedentary_due: [['坐久了。起来换换风。'], ['走一圈，也许答案会自己冒出来。'], ['先起来。我这次没有在开玩笑。']],
    hydration_due: [['喝水。常识比卦象直接。'], ['先补水，线索不会跑。'], ['慢慢喝。我在这里等你。']],
    late_night: [['店该打烊了。'], ['剩下的线索明天再看。'], ['过来休息。夜深之后还留你在这儿，很容易让人多想。']],
    annoyed: [['我看见你了。'], ['一直戳可不算有效委托。'], ['想让我陪你，直接说就好。']]
  },
  shiliu: {
    app_started: [['早。今天别演完美开场。'], ['来了？我刚改完一段旋律。'], ['你终于来了。嗯，我确实在等。']],
    focus_started: [['开始。先完成一个真实步骤。'], ['专心，我替你拆掉多余的标准。'], ['做吧。你不需要回头确认我在不在。']],
    task_completed: [['完成。比完美更真实。'], ['不错，是你自己走完的。'], ['做得很好。这句没有包装。']],
    sedentary_due: [['起来活动，别被椅子控制。'], ['换个位置，也换个前提。'], ['先起来。我不想等你难受。']],
    hydration_due: [['喝水。别跳过普通生活。'], ['补给一下，再回来拆规则。'], ['先喝水。我会等你。']],
    late_night: [['太晚了，停止表演坚持。'], ['今天可以在这里收尾。'], ['来休息。你不用在我面前硬撑。']],
    annoyed: [['喂，我看见了。'], ['再戳也不会触发隐藏奖励。'], ['想确认我在？我在。别试探了。']]
  },
  thirty_seven: {
    app_started: [['早。先确认今天的路线。'], ['来了。当前路况不错。'], ['你来了。很好。']],
    focus_started: [['开始。做最有效的一步。'], ['你看前面，我看出口。'], ['走吧。我替你留着回程路线。']],
    task_completed: [['完成。可以收手。'], ['做得好，路线没问题。'], ['很好。副驾给你留着，先歇会儿。']],
    sedentary_due: [['起来活动。'], ['走一圈，中断风险很低。'], ['先起来。我不想等你难受。']],
    hydration_due: [['喝水。'], ['先补水，再继续。'], ['水杯拿来。我陪你停两分钟。']],
    late_night: [['太晚。进站。'], ['剩下的明天处理。'], ['休息。我在，路线不会丢。']],
    annoyed: [['说。'], ['一直戳没有用。'], ['想确认我在？我在。']]
  }
};

export function fixedLine(event, trust, seed = Math.random(), characterId = 'lan_qingqiu') {
  const group = (characterLines[characterId] || lines)[event] || lines[event];
  if (!group) return '';
  const stageLines = group[trustStage(trust) - 1];
  return stageLines[Math.floor(seed * stageLines.length) % stageLines.length];
}

export class RoleStateMachine {
  constructor(initial = 'idle', now = Date.now()) {
    this.action = initial;
    this.expression = 'neutral';
    this.changedAt = now;
    this.endsAt = now + ROLE_ACTIONS[initial].duration;
  }

  dispatch(event, context = {}, now = Date.now()) {
    const transition = activityForEvent(event, { ...context, current: this.action });
    if (!transition) return false;
    return this.set(transition.action, transition.expression, now);
  }

  set(action, expression = 'neutral', now = Date.now()) {
    if (!ROLE_ACTIONS[action]) return false;
    this.action = action;
    this.expression = expression;
    this.changedAt = now;
    this.endsAt = now + ROLE_ACTIONS[action].duration;
    return true;
  }

  expired(now = Date.now()) {
    return now >= this.endsAt;
  }
}
