// S05 plan templates. Generic programmes (not any creator's original plan). Every template is copied into a
// normal, fully editable plan; the default PPL plan stays the active plan until the user switches.
// Sets are working sets; 1–3 RIR is the default intent, failure is never required.
import { PPL_DAYS, PPL_NAME, PPL_TEMPLATE_CODE, type DaySeed, type SlotSeed } from './catalog';

export type TemplateSeed = {
  code: string;
  name: string;
  frequency: string;
  description: string;
  days: DaySeed[];
};

const REST: DaySeed = { key: 'rest', name: '休息', slots: [] };
const s = (slot: string, exercise: string, sets: number, repMin: number, repMax: number, rest: number, more: Partial<SlotSeed> = {}): SlotSeed => ({
  slot,
  exercise,
  alternatives: [],
  sets,
  repMin,
  repMax,
  rest,
  ...more,
});

export const TEMPLATES: TemplateSeed[] = [
  {
    code: PPL_TEMPLATE_CODE,
    name: PPL_NAME,
    frequency: '推/拉/腿/休循环，每周约 4–6 次',
    description: '默认计划。推日和拉日力量后建议有氧 30 分钟，腿日无默认有氧。',
    days: PPL_DAYS,
  },
  {
    code: 'full_body_ab',
    name: '全身 A/B',
    frequency: '每周 2–3 次，A 与 B 隔日轮换',
    description: '每周只能练三次左右时优先考虑。每次覆盖全身主要肌群，动作少、恢复时间充足。',
    days: [
      {
        key: 'train',
        name: '全身 A',
        slots: [
          s('fb_a_legpress', 'seated_leg_press', 3, 8, 12, 150, { alternatives: ['goblet_squat'] }),
          s('fb_a_press', 'machine_chest_press', 3, 8, 12, 120, { alternatives: ['incline_db_press', 'push_up'] }),
          s('fb_a_row', 'seated_cable_row', 3, 8, 12, 120, { alternatives: ['db_one_arm_row'] }),
          s('fb_a_curl', 'lying_leg_curl', 2, 10, 15, 75),
          s('fb_a_lateral', 'db_lateral_raise', 2, 12, 15, 75),
          s('fb_a_abs', 'floor_crunch', 2, 12, 15, 60, { alternatives: ['kneeling_cable_crunch', 'reverse_crunch'] }),
        ],
      },
      REST,
      {
        key: 'train',
        name: '全身 B',
        slots: [
          s('fb_b_hinge', 'db_rdl', 3, 8, 12, 120),
          s('fb_b_legpress', 'seated_leg_press', 2, 10, 12, 150, { alternatives: ['goblet_squat'] }),
          s('fb_b_vertical', 'lat_pulldown', 3, 8, 12, 120, { alternatives: ['pull_up'] }),
          s('fb_b_press', 'machine_chest_press', 3, 8, 12, 120, { alternatives: ['incline_db_press'], prefer: ['incline_db_press'] }),
          s('fb_b_rear', 'reverse_pec_deck', 2, 12, 15, 75, { alternatives: ['db_bent_over_reverse_fly'] }),
          s('fb_b_calf', 'db_standing_calf_raise', 2, 12, 20, 60),
        ],
      },
      REST,
    ],
  },
  {
    code: 'upper_lower',
    name: '上下肢四分化',
    frequency: '每周 4 次：上 / 下 / 休 / 上 / 下 / 休 / 休',
    description: '上肢与下肢分开练，每个部位每周两次。复合动作 3×8–12，孤立动作 2–3×10–15。',
    days: [
      {
        key: 'train',
        name: '上肢 A',
        slots: [
          s('ul_ua_press', 'machine_chest_press', 3, 8, 12, 120, { alternatives: ['incline_db_press'] }),
          s('ul_ua_vertical', 'lat_pulldown', 3, 8, 12, 120, { alternatives: ['pull_up'] }),
          s('ul_ua_row', 'seated_cable_row', 3, 8, 12, 120, { alternatives: ['db_one_arm_row'] }),
          s('ul_ua_lateral', 'db_lateral_raise', 2, 10, 15, 75),
          s('ul_ua_biceps', 'db_curl', 2, 10, 15, 75, { alternatives: ['db_hammer_curl'] }),
        ],
      },
      {
        key: 'train',
        name: '下肢 A',
        slots: [
          s('ul_la_legpress', 'seated_leg_press', 3, 8, 12, 150),
          s('ul_la_hinge', 'db_rdl', 3, 8, 12, 120),
          s('ul_la_curl', 'lying_leg_curl', 2, 10, 15, 75),
          s('ul_la_calf', 'db_standing_calf_raise', 3, 12, 20, 60),
          s('ul_la_abs', 'floor_crunch', 2, 12, 15, 60, { alternatives: ['kneeling_cable_crunch'] }),
        ],
      },
      REST,
      {
        key: 'train',
        name: '上肢 B',
        slots: [
          s('ul_ub_press', 'machine_chest_press', 3, 8, 12, 120, { alternatives: ['incline_db_press'], prefer: ['incline_db_press'] }),
          s('ul_ub_row', 'seated_cable_row', 3, 8, 12, 120, { alternatives: ['db_one_arm_row'] }),
          s('ul_ub_vertical', 'lat_pulldown', 3, 8, 12, 120, { alternatives: ['pull_up'] }),
          s('ul_ub_rear', 'reverse_pec_deck', 2, 10, 15, 75, { alternatives: ['db_bent_over_reverse_fly'] }),
          s('ul_ub_triceps', 'db_overhead_triceps_ext', 2, 10, 15, 75, { alternatives: ['cable_triceps_pushdown'] }),
        ],
      },
      {
        key: 'train',
        name: '下肢 B',
        slots: [
          s('ul_lb_legpress', 'seated_leg_press', 3, 10, 12, 150),
          s('ul_lb_curl', 'lying_leg_curl', 3, 10, 15, 75),
          s('ul_lb_split', 'db_split_squat', 2, 8, 12, 90),
          s('ul_lb_calf', 'db_standing_calf_raise', 3, 12, 20, 60),
          s('ul_lb_abs', 'reverse_crunch', 2, 12, 15, 60, { alternatives: ['floor_crunch'] }),
        ],
      },
      REST,
      REST,
    ],
  },
  {
    code: 'five_split',
    name: '五分化',
    frequency: '每周 5 次：胸 / 背 / 腿 / 肩 / 臂，按恢复安排休息',
    description: '每天只练一个部位、每个部位每周一次。时间较多时可选；不是默认推荐。',
    days: [
      {
        key: 'train',
        name: '胸',
        slots: [
          s('fs_chest_press', 'machine_chest_press', 3, 8, 12, 120),
          s('fs_chest_fly', 'pec_deck_fly', 3, 10, 15, 75, { alternatives: ['incline_db_press', 'low_to_high_cable_fly'], prefer: ['incline_db_press'] }),
        ],
      },
      {
        key: 'train',
        name: '背',
        slots: [
          s('fs_back_vertical', 'lat_pulldown', 3, 8, 12, 120, { alternatives: ['pull_up'] }),
          s('fs_back_row', 'seated_cable_row', 3, 8, 12, 120),
          s('fs_back_onearm', 'db_one_arm_row', 3, 8, 12, 90),
        ],
      },
      {
        key: 'train',
        name: '腿',
        slots: [
          s('fs_legs_press', 'seated_leg_press', 3, 8, 12, 150),
          s('fs_legs_hinge', 'db_rdl', 3, 8, 12, 120),
          s('fs_legs_curl', 'lying_leg_curl', 3, 10, 15, 75),
          s('fs_legs_calf', 'db_standing_calf_raise', 3, 12, 20, 60),
        ],
      },
      {
        key: 'train',
        name: '肩',
        slots: [
          s('fs_sh_press', 'db_shoulder_press', 3, 8, 12, 120),
          s('fs_sh_lateral', 'db_lateral_raise', 3, 10, 15, 75),
          s('fs_sh_rear', 'reverse_pec_deck', 3, 10, 15, 75, { alternatives: ['db_bent_over_reverse_fly'] }),
        ],
      },
      {
        key: 'train',
        name: '臂',
        slots: [
          s('fs_arm_curl', 'db_curl', 3, 10, 15, 75),
          s('fs_arm_triceps', 'db_overhead_triceps_ext', 3, 10, 15, 75, { alternatives: ['cable_triceps_pushdown'] }),
          s('fs_arm_hammer', 'db_hammer_curl', 2, 10, 15, 75, { enabled: false }),
          s('fs_arm_abs', 'floor_crunch', 2, 12, 15, 60, { alternatives: ['kneeling_cable_crunch', 'plank'] }),
        ],
      },
      REST,
      REST,
    ],
  },
  {
    code: 'quick_30',
    name: '快速训练 25–30 分钟',
    frequency: '推 / 拉 / 腿轮换，时间紧时使用',
    description: '每个动作 3 组、沿用默认次数，只记录实际完成的动作。默认不附加有氧，可在训练日中选择继承原推/拉日的有氧。',
    days: [
      {
        key: 'push',
        name: '快速推',
        slots: [
          s('q_push_press', 'machine_chest_press', 3, 8, 12, 120),
          s('q_push_lateral', 'db_lateral_raise', 3, 12, 15, 75),
          s('q_push_triceps', 'db_overhead_triceps_ext', 3, 10, 15, 75, { alternatives: ['cable_triceps_pushdown'] }),
        ],
      },
      {
        key: 'pull',
        name: '快速拉',
        slots: [
          s('q_pull_vertical', 'lat_pulldown', 3, 8, 12, 120, { alternatives: ['pull_up'] }),
          s('q_pull_row', 'seated_cable_row', 3, 8, 12, 120),
          s('q_pull_rear', 'reverse_pec_deck', 3, 12, 15, 75),
        ],
      },
      {
        key: 'legs',
        name: '快速腿',
        slots: [
          s('q_legs_press', 'seated_leg_press', 3, 8, 12, 150),
          s('q_legs_curl', 'lying_leg_curl', 3, 10, 15, 75),
          s('q_legs_calf', 'db_standing_calf_raise', 3, 12, 20, 60),
          s('q_legs_hinge', 'db_rdl', 2, 8, 12, 120, { enabled: false }),
        ],
      },
    ],
  },
];

export const templateByCode = (code: string) => TEMPLATES.find((t) => t.code === code);

const SLOTS = new Map<string, SlotSeed>();
for (const t of TEMPLATES) for (const d of t.days) for (const x of d.slots) SLOTS.set(x.slot, x);

/** Template slot definition (allowed replacements). Slot 'custom' (user-added rows) is not a template slot. */
export const slotByCode = (slot: string): SlotSeed | undefined => SLOTS.get(slot);
export const CUSTOM_SLOT = 'custom';
