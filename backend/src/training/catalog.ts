// Built-in equipment, exercises and the default PPL template (S01 stage doc).
// Built-in exercises use fixed UUIDs so history and later stages can refer to them stably.

export type WeightMode = 'machine_display' | 'dumbbell_each' | 'external_total' | 'bodyweight' | 'assisted';
export type Scale = 'kg' | 'level' | 'none';
export type DayKey = 'push' | 'pull' | 'legs' | 'rest';

export type EquipmentSeed = {
  code: string;
  name: string;
  kind: 'machine' | 'free_weight' | 'cable' | 'bodyweight' | 'cardio' | 'accessory';
  available: boolean; // confirmed at the gym; unconfirmed capabilities start disabled
  scale: Scale;
};

export const EQUIPMENT: EquipmentSeed[] = [
  { code: 'dumbbells', name: '哑铃', kind: 'free_weight', available: true, scale: 'kg' },
  { code: 'chest_press_machine', name: '固定器械坐姿推胸', kind: 'machine', available: true, scale: 'level' },
  { code: 'pec_deck', name: '蝴蝶机（夹胸/反向飞鸟）', kind: 'machine', available: true, scale: 'level' },
  { code: 'lat_pulldown', name: '高位下拉（单根绳索）', kind: 'cable', available: true, scale: 'level' },
  { code: 'seated_row', name: '坐姿绳索划船', kind: 'cable', available: true, scale: 'level' },
  { code: 'leg_press', name: '水平坐姿蹬腿', kind: 'machine', available: true, scale: 'level' },
  { code: 'leg_curl', name: '俯卧腿弯举', kind: 'machine', available: true, scale: 'level' },
  { code: 'leg_extension', name: '坐姿腿屈伸', kind: 'machine', available: true, scale: 'level' },
  { code: 'treadmill', name: '跑步机', kind: 'cardio', available: true, scale: 'none' },
  { code: 'bike', name: '固定自行车', kind: 'cardio', available: true, scale: 'none' },
  { code: 'pull_up_bar', name: '单杠', kind: 'bodyweight', available: true, scale: 'none' },
  // Not confirmed yet: off until the user enables them.
  { code: 'adjustable_bench', name: '可调节卧推凳', kind: 'accessory', available: false, scale: 'none' },
  { code: 'low_pulley', name: '低位/可调滑轮', kind: 'cable', available: false, scale: 'level' },
  { code: 'triceps_attachment', name: '高位三头下压附件', kind: 'accessory', available: false, scale: 'none' },
  { code: 'crunch_attachment', name: '跪姿卷腹附件与空间', kind: 'accessory', available: false, scale: 'none' },
  // S05: needed only by 直臂下拉; unconfirmed, so the exercise stays unavailable until the user enables it.
  { code: 'straight_bar', name: '高位直杆/长杆附件', kind: 'accessory', available: false, scale: 'none' },
];

/**
 * S07 default smallest load step of an equipment kind (user-editable afterwards).
 * Twin of the backfill in backend/migrations/0008_s07_progression_drop_kcal.sql (keep in step).
 */
export function defaultIncrement(kind: EquipmentSeed['kind']): { incrementG: number | null; incrementLevel: number | null } {
  if (kind === 'machine' || kind === 'cable') return { incrementG: 5000, incrementLevel: 1 };
  if (kind === 'free_weight') return { incrementG: 2000, incrementLevel: null }; // per dumbbell
  if (kind === 'cardio') return { incrementG: null, incrementLevel: null };
  return { incrementG: 2500, incrementLevel: null };
}

export type ExerciseSeed = {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  primary: string[];
  secondary: string[];
  equipment: string | null; // equipment whose settings/scale the sets use
  requires: string | null; // extra capability that must be available
  weightMode: WeightMode;
  multiplier: 1 | 2;
  measure?: Measure; // default 'reps'
};

export type Measure = 'reps' | 'duration';

const uid = (n: number) => `0e000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

export const EXERCISES: ExerciseSeed[] = [
  { id: uid(1), code: 'machine_chest_press', name: '固定器械坐姿推胸', aliases: ['坐姿推胸'], primary: ['胸'], secondary: ['三头', '肩前束'], equipment: 'chest_press_machine', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(2), code: 'pec_deck_fly', name: '蝴蝶机夹胸', aliases: ['夹胸'], primary: ['胸'], secondary: [], equipment: 'pec_deck', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(3), code: 'db_lateral_raise', name: '哑铃侧平举', aliases: ['侧平举'], primary: ['肩中束'], secondary: [], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(4), code: 'db_overhead_triceps_ext', name: '哑铃过头臂屈伸', aliases: ['过头臂屈伸'], primary: ['三头'], secondary: [], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 1 },
  { id: uid(5), code: 'lat_pulldown', name: '高位下拉', aliases: ['下拉'], primary: ['背阔'], secondary: ['二头'], equipment: 'lat_pulldown', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(6), code: 'seated_cable_row', name: '坐姿绳索划船', aliases: ['坐姿划船'], primary: ['背'], secondary: ['二头'], equipment: 'seated_row', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(7), code: 'reverse_pec_deck', name: '反向蝴蝶机飞鸟', aliases: ['反向飞鸟'], primary: ['肩后束'], secondary: [], equipment: 'pec_deck', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(8), code: 'db_curl', name: '哑铃弯举', aliases: ['弯举'], primary: ['二头'], secondary: [], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(9), code: 'seated_leg_press', name: '坐姿蹬腿', aliases: ['蹬腿'], primary: ['股四头', '臀'], secondary: [], equipment: 'leg_press', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(10), code: 'db_rdl', name: '双哑铃罗马尼亚硬拉', aliases: ['RDL', '罗马尼亚硬拉'], primary: ['腘绳', '臀'], secondary: [], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(11), code: 'lying_leg_curl', name: '俯卧腿弯举', aliases: ['腿弯举'], primary: ['腘绳'], secondary: [], equipment: 'leg_curl', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(12), code: 'db_standing_calf_raise', name: '哑铃站姿提踵', aliases: ['提踵'], primary: ['小腿'], secondary: [], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(13), code: 'floor_crunch', name: '地面卷腹', aliases: ['卷腹'], primary: ['腹'], secondary: [], equipment: null, requires: null, weightMode: 'bodyweight', multiplier: 1 },
  // Replacements, only offered when their capability is confirmed.
  { id: uid(14), code: 'incline_db_press', name: '上斜哑铃卧推', aliases: ['上斜卧推'], primary: ['上胸'], secondary: ['三头', '肩前束'], equipment: 'dumbbells', requires: 'adjustable_bench', weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(15), code: 'low_to_high_cable_fly', name: '单臂低位向上夹胸', aliases: ['低位夹胸'], primary: ['上胸'], secondary: [], equipment: 'low_pulley', requires: null, weightMode: 'machine_display', multiplier: 1 },
  { id: uid(16), code: 'cable_triceps_pushdown', name: '绳索三头下压', aliases: ['三头下压'], primary: ['三头'], secondary: [], equipment: 'lat_pulldown', requires: 'triceps_attachment', weightMode: 'machine_display', multiplier: 1 },
  { id: uid(17), code: 'kneeling_cable_crunch', name: '跪姿绳索卷腹', aliases: ['跪姿卷腹'], primary: ['腹'], secondary: [], equipment: 'lat_pulldown', requires: 'crunch_attachment', weightMode: 'machine_display', multiplier: 1 },
  { id: uid(18), code: 'pull_up', name: '引体向上', aliases: ['引体'], primary: ['背阔'], secondary: ['二头'], equipment: 'pull_up_bar', requires: null, weightMode: 'bodyweight', multiplier: 1 },
  { id: uid(19), code: 'seated_leg_extension', name: '坐姿腿屈伸', aliases: ['腿屈伸'], primary: ['股四头'], secondary: [], equipment: 'leg_extension', requires: null, weightMode: 'machine_display', multiplier: 1 },
  // S05 additions (fit the confirmed equipment; nothing uses a double cable or an unconfirmed device by default).
  { id: uid(20), code: 'push_up', name: '俯卧撑', aliases: ['标准俯卧撑'], primary: ['胸'], secondary: ['三头', '肩前束', '腹'], equipment: null, requires: null, weightMode: 'bodyweight', multiplier: 1 },
  { id: uid(21), code: 'db_shoulder_press', name: '哑铃肩推', aliases: ['哑铃推举', '肩推'], primary: ['肩前束'], secondary: ['肩中束', '三头'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(22), code: 'db_hammer_curl', name: '锤式弯举', aliases: ['哑铃锤式弯举'], primary: ['二头'], secondary: ['前臂'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(23), code: 'db_one_arm_row', name: '哑铃单臂划船', aliases: ['单臂划船'], primary: ['背阔'], secondary: ['二头', '肩后束'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 1 },
  { id: uid(24), code: 'db_shrug', name: '哑铃耸肩', aliases: ['耸肩'], primary: ['斜方'], secondary: ['前臂'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(25), code: 'db_bent_over_reverse_fly', name: '俯身哑铃反向飞鸟', aliases: ['俯身飞鸟', '哑铃反向飞鸟'], primary: ['肩后束'], secondary: ['斜方'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(26), code: 'goblet_squat', name: '高脚杯深蹲', aliases: ['杯式深蹲'], primary: ['股四头', '臀'], secondary: ['腹'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 1 },
  { id: uid(27), code: 'db_split_squat', name: '哑铃分腿蹲', aliases: ['分腿蹲', '保加利亚前身'], primary: ['股四头', '臀'], secondary: ['腘绳'], equipment: 'dumbbells', requires: null, weightMode: 'dumbbell_each', multiplier: 2 },
  { id: uid(28), code: 'glute_bridge', name: '臀桥', aliases: ['地面臀桥'], primary: ['臀'], secondary: ['腘绳'], equipment: null, requires: null, weightMode: 'bodyweight', multiplier: 1 },
  { id: uid(29), code: 'plank', name: '平板支撑', aliases: ['平板'], primary: ['腹'], secondary: ['肩前束', '臀'], equipment: null, requires: null, weightMode: 'bodyweight', multiplier: 1, measure: 'duration' },
  { id: uid(30), code: 'dead_bug', name: '死虫', aliases: ['死虫式'], primary: ['腹'], secondary: [], equipment: null, requires: null, weightMode: 'bodyweight', multiplier: 1 },
  { id: uid(31), code: 'reverse_crunch', name: '反向卷腹', aliases: ['仰卧举腿卷腹'], primary: ['腹'], secondary: [], equipment: null, requires: null, weightMode: 'bodyweight', multiplier: 1 },
  { id: uid(32), code: 'hanging_knee_raise', name: '悬垂举膝', aliases: ['悬垂提膝'], primary: ['腹'], secondary: ['前臂'], equipment: 'pull_up_bar', requires: null, weightMode: 'bodyweight', multiplier: 1 },
  { id: uid(33), code: 'straight_arm_pulldown', name: '直臂下拉', aliases: ['直臂压'], primary: ['背阔'], secondary: ['三头'], equipment: 'lat_pulldown', requires: 'straight_bar', weightMode: 'machine_display', multiplier: 1 },
];

/** The last built-in id: when it is missing, an older database gets the new catalogue rows (idempotent). */
export const LAST_BUILTIN_ID = EXERCISES[EXERCISES.length - 1].id;

export const exerciseByCode = (code: string) => {
  const e = EXERCISES.find((x) => x.code === code);
  if (!e) throw new Error('unknown exercise ' + code);
  return e;
};

export type SlotSeed = {
  slot: string;
  exercise: string; // default exercise code
  alternatives: string[]; // other exercise codes allowed in this slot
  sets: number;
  repMin: number;
  repMax: number;
  rest: number;
  enabled?: boolean; // default true; optional slots start disabled
  // When the slot switches to this exercise, it moves before the slot named here.
  moveBefore?: Record<string, string>;
  // S05 templates: when copying, use the first of these that is available (e.g. 已启用的上斜卧推), else the default.
  prefer?: string[];
};

export type DaySeed = { key: DayKey | 'train'; name: string; slots: SlotSeed[]; cardio?: boolean };

export const PPL_TEMPLATE_CODE = 'ppl_default';
export const PPL_NAME = '推拉腿三分化';

export const PPL_DAYS: DaySeed[] = [
  {
    key: 'push',
    name: '推',
    cardio: true,
    slots: [
      { slot: 'push_press', exercise: 'machine_chest_press', alternatives: [], sets: 4, repMin: 8, repMax: 12, rest: 120 },
      {
        slot: 'push_fly',
        exercise: 'pec_deck_fly',
        alternatives: ['incline_db_press', 'low_to_high_cable_fly'],
        sets: 3,
        repMin: 10,
        repMax: 15,
        rest: 75,
        moveBefore: { incline_db_press: 'push_press' },
      },
      { slot: 'push_lateral', exercise: 'db_lateral_raise', alternatives: [], sets: 4, repMin: 12, repMax: 15, rest: 75 },
      { slot: 'push_triceps', exercise: 'db_overhead_triceps_ext', alternatives: ['cable_triceps_pushdown'], sets: 4, repMin: 10, repMax: 15, rest: 75 },
    ],
  },
  {
    key: 'pull',
    name: '拉',
    cardio: true,
    slots: [
      { slot: 'pull_vertical', exercise: 'lat_pulldown', alternatives: ['pull_up'], sets: 4, repMin: 8, repMax: 12, rest: 120 },
      { slot: 'pull_row', exercise: 'seated_cable_row', alternatives: [], sets: 4, repMin: 8, repMax: 12, rest: 120 },
      { slot: 'pull_rear_delt', exercise: 'reverse_pec_deck', alternatives: [], sets: 4, repMin: 12, repMax: 15, rest: 75 },
      { slot: 'pull_biceps', exercise: 'db_curl', alternatives: [], sets: 4, repMin: 10, repMax: 12, rest: 75 },
    ],
  },
  {
    key: 'legs',
    name: '腿',
    slots: [
      { slot: 'legs_press', exercise: 'seated_leg_press', alternatives: [], sets: 4, repMin: 8, repMax: 12, rest: 150 },
      { slot: 'legs_hinge', exercise: 'db_rdl', alternatives: [], sets: 3, repMin: 8, repMax: 12, rest: 120 },
      { slot: 'legs_curl', exercise: 'lying_leg_curl', alternatives: [], sets: 3, repMin: 10, repMax: 15, rest: 75 },
      { slot: 'legs_calf', exercise: 'db_standing_calf_raise', alternatives: [], sets: 4, repMin: 12, repMax: 20, rest: 60 },
      { slot: 'legs_abs', exercise: 'floor_crunch', alternatives: ['kneeling_cable_crunch'], sets: 4, repMin: 12, repMax: 15, rest: 60 },
      // Optional only: present but off by default.
      { slot: 'legs_extension', exercise: 'seated_leg_extension', alternatives: [], sets: 3, repMin: 10, repMax: 15, rest: 75, enabled: false },
    ],
  },
  { key: 'rest', name: '休息', slots: [] },
];

/** Rough duration estimate: ~40 s per set of work plus the rest after it, plus 5 min of setup. */
export function estimateMinutes(items: { sets: number; rest: number }[]): number {
  const sec = items.reduce((a, x) => a + x.sets * (40 + x.rest), 0);
  return items.length === 0 ? 0 : Math.round(sec / 60 + 5);
}
