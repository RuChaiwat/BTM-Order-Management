/**
 * Admin-facing catalog for the `configuration` table, redesigned so a business Admin can read and
 * edit these without knowing the underlying key names or JSON shape (previous UI: a raw key/value
 * table + a free-text "value (JSON)" field). Deliberately covers ONLY the keys actually read by
 * the app (see getActiveConfig() callers across src/lib/queries and app/api) -- `configuration`
 * also holds several keys seeded per spec but never wired to any live calculation (assignment.*,
 * operational_day_cutoff, report.barcode_symbology, export.weekly_productivity_enabled/
 * drive_folder_naming, retention.active_warehouse_codes). Showing those here as editable would
 * silently do nothing when changed, which is worse than not showing them.
 *
 * order_sla.* and admin_verification.* WERE in that dead-key list too until src/lib/orderAlerts.ts
 * started reading them (previously order_alerts' own SQL view hardcoded 45/60/120 directly,
 * ignoring these seeded-but-unused rows entirely -- see migration 0031).
 *
 * retention.transaction_days WAS wrongly left out of that dead-key list in an earlier pass -- it's
 * read directly (not via getActiveConfig()) by both app/api/cron/purge and its own safety gate, so
 * it's very much live; added back here once that was caught.
 *
 * Percent fields are stored as a 0-1 decimal (matching.p2_match_pct = 0.8) but shown/edited as a
 * whole percent (80) -- toDisplay/fromDisplay below do that conversion so nothing downstream of
 * getActiveConfig() has to change.
 */

export type ConfigFieldKind = 'integer' | 'percent' | 'nullable_integer' | 'choice'

export interface ConfigChoiceOption {
  value: string
  labelEn: string
  labelTh: string
}

export interface ConfigFieldMeta {
  key: string
  category: string
  labelEn: string
  labelTh: string
  descriptionEn: string
  descriptionTh: string
  kind: ConfigFieldKind
  unit: string
  min?: number
  max?: number
  step?: number
  /** kind 'choice' only: the allowed values (shown as a dropdown). */
  options?: ConfigChoiceOption[]
  /** Display value used while no configuration row exists yet for this key (what the app falls
   * back to), so the editor never shows a blank for a setting that is actually in effect. */
  defaultValue?: string
}

export interface ConfigCategoryMeta {
  id: string
  labelEn: string
  labelTh: string
}

export const CONFIG_CATEGORIES: ConfigCategoryMeta[] = [
  { id: 'matching', labelEn: 'Order Matching', labelTh: 'การจับคู่ออเดอร์' },
  { id: 'consolidation', labelEn: 'Order Consolidation', labelTh: 'การรวมออเดอร์' },
  { id: 'order_complexity', labelEn: 'Order Complexity', labelTh: 'ความซับซ้อนของออเดอร์' },
  { id: 'order_sla', labelEn: 'Picking SLA & Alerts', labelTh: 'เกณฑ์เวลาแจ้งเตือน (ขั้น Picking)' },
  { id: 'admin_verification', labelEn: 'Verification SLA & Alerts', labelTh: 'เกณฑ์เวลาแจ้งเตือน (ขั้น Verification)' },
  { id: 'picker_productivity', labelEn: 'Picker Productivity', labelTh: 'ประสิทธิผลพนักงานหยิบสินค้า' },
  { id: 'housekeeping', labelEn: 'Data Retention', labelTh: 'ระยะเวลาเก็บข้อมูล' },
  { id: 'printing', labelEn: 'Printing', labelTh: 'การพิมพ์เอกสาร' },
  { id: 'auto_refresh', labelEn: 'Dashboard Auto-Refresh', labelTh: 'รีเฟรชข้อมูลอัตโนมัติของแดชบอร์ด' },
  { id: 'packing', labelEn: 'Packing', labelTh: 'งานแพ็กสินค้า' },
  { id: 'picking_checkin', labelEn: 'Pick Check-in', labelTh: 'Check-in งานหยิบ' },
  { id: 'handheld', labelEn: 'Handheld', labelTh: 'เครื่อง Handheld' },
  { id: 'capacity_forecast', labelEn: 'Capacity Forecast', labelTh: 'พยากรณ์กำลังคน' },
]

/** Pick Check-in: shortest time (minutes) allowed between Check-in and closing (Completed /
 * Completed with Short) any order in that round. Same anti-gaming purpose as
 * packing.min_duration_minutes, enforced in submitPickerCompletion. */
export const PICKING_MIN_DURATION_KEY = 'picking.min_duration_minutes'
export const PICKING_MIN_DURATION_DEFAULT = 5

/** Handheld: minutes without a tap or scan before a Pick/Pack screen goes back to the Handheld
 * menu (0 = never). Not while a pack timer is running. */
export const HANDHELD_IDLE_KEY = 'handheld.idle_return_minutes'
export const HANDHELD_IDLE_DEFAULT = 60

/** Packing: whether Final Close (Admin Verification) hands an order on to the Pack queue
 * (orders.pack_status = 'pending') or leaves it alone (pack_status stays NULL, same as any order
 * packed outside this system -- see migration 0035's go-live note). Read by
 * /api/admin-verifications. Turning this off only stops NEW Final Closes from entering the queue;
 * it never pulls orders already in Pack back out, and turning it back on later never backfills
 * orders Final Closed while it was off. */
export const PACKING_ENABLED_KEY = 'packing.enabled'
export const PACKING_ENABLED_DEFAULT = 'enabled'

/** Packing: shortest time (minutes) allowed between the start scan and finishing an order on the
 * Pack Handheld, for both Completed and Completed with Short. Read by /api/handheld/pack. */
export const PACKING_MIN_DURATION_KEY = 'packing.min_duration_minutes'
export const PACKING_MIN_DURATION_DEFAULT = 5
/** Live Packing Monitor flags an order still being packed after this many minutes (red). */
/** Packing time bands used everywhere a pack timer is coloured (Packing Dashboard, Live Packing
 * Monitor, Pack Handheld): green below the yellow threshold, yellow from it, red from the red
 * threshold. The yellow key keeps its original name ("long session") so values already set apply. */
export const PACKING_LONG_SESSION_KEY = 'packing.long_session_minutes'
export const PACKING_LONG_SESSION_DEFAULT = 30
export const PACKING_RED_KEY = 'packing.red_minutes'
export const PACKING_RED_DEFAULT = 60
/** Packing Productivity: one target speed (pieces per hour) for every packer. */
export const PACKING_TARGET_KEY = 'packing.target_pcs_per_hour'
export const PACKING_TARGET_DEFAULT = 100

/** Auto-refresh interval (minutes) per dashboard page -- read by getRefreshIntervalMs(). */
export const AUTO_REFRESH_KEYS = {
  operationsDashboard: 'auto_refresh.operations_dashboard_minutes',
  zoneDashboard: 'auto_refresh.zone_dashboard_minutes',
  matchingDashboard: 'auto_refresh.matching_dashboard_minutes',
  controlTower: 'auto_refresh.control_tower_minutes',
  packingDashboard: 'auto_refresh.packing_dashboard_minutes',
  livePackingMonitor: 'auto_refresh.live_packing_monitor_minutes',
  livePickingMonitor: 'auto_refresh.live_picking_monitor_minutes',
} as const

/** Which document Work Assignment opens for printing right after Confirm Assignment. One global
 * setting (scope 'global'), not per user -- read by app/(app)/assignment/page.tsx. */
export const WORK_ASSIGNMENT_PRINT_KEY = 'work_assignment.print_document'
export type WorkAssignmentPrintDocument = 'pick_slip' | 'pick_sheet'

/** Capacity and forecast (Operations Dashboard): clock hour (Bangkok time, 0-23) the workday ends
 * -- "hours remaining" for the headcount forecast counts down to this. */
export const CAPACITY_FORECAST_END_HOUR_KEY = 'capacity_forecast.workday_end_hour'
export const CAPACITY_FORECAST_END_HOUR_DEFAULT = 18
/** Standard per-person rate (pieces/person/hour) used until today's own actual rate has at least
 * 60 minutes of real work behind it, then the actual rate takes over -- same today's-actual-rate
 * figures already shown as "AVG PCS / HOUR" above. */
export const CAPACITY_FORECAST_PICK_RATE_KEY = 'capacity_forecast.pick_rate_per_person'
export const CAPACITY_FORECAST_PICK_RATE_DEFAULT = 200
export const CAPACITY_FORECAST_PACK_RATE_KEY = 'capacity_forecast.pack_rate_per_person'
export const CAPACITY_FORECAST_PACK_RATE_DEFAULT = 250

export const CONFIG_FIELDS: ConfigFieldMeta[] = [
  {
    key: 'matching.p1_min_pieces',
    category: 'matching',
    labelEn: 'Priority 1 — minimum pieces',
    labelTh: 'Priority 1 — จำนวนชิ้นขั้นต่ำ',
    descriptionEn: 'Orders with an identical item list are grouped automatically. This sets the minimum total pieces for that group to qualify as Priority 1 (highest priority).',
    descriptionTh: 'ออเดอร์ที่มีรายการสินค้าเหมือนกันทุกชิ้นจะถูกจัดกลุ่มอัตโนมัติ ค่านี้กำหนดจำนวนชิ้นรวมขั้นต่ำของกลุ่ม เพื่อจัดเป็น Priority 1 (สำคัญสูงสุด)',
    kind: 'integer',
    unit: 'ชิ้น',
    min: 0,
  },
  {
    key: 'matching.p2_match_pct',
    category: 'matching',
    labelEn: 'Priority 2 — match threshold',
    labelTh: 'Priority 2 — เกณฑ์สินค้าตรงกัน',
    descriptionEn: 'Minimum percentage of shared items between orders to group them as Priority 2.',
    descriptionTh: 'เปอร์เซ็นต์ขั้นต่ำของสินค้าที่ตรงกันระหว่างออเดอร์ เพื่อจัดกลุ่มเป็น Priority 2',
    kind: 'percent',
    unit: '%',
    min: 0,
    max: 100,
  },
  {
    key: 'matching.p2_min_pieces',
    category: 'matching',
    labelEn: 'Priority 2 — minimum pieces',
    labelTh: 'Priority 2 — จำนวนชิ้นขั้นต่ำ',
    descriptionEn: 'Minimum total pieces for a Priority 2 group to be created.',
    descriptionTh: 'จำนวนชิ้นรวมขั้นต่ำของกลุ่ม เพื่อสร้างเป็น Priority 2',
    kind: 'integer',
    unit: 'ชิ้น',
    min: 0,
  },
  {
    key: 'matching.p3_match_pct',
    category: 'matching',
    labelEn: 'Priority 3 — match threshold',
    labelTh: 'Priority 3 — เกณฑ์สินค้าตรงกัน',
    descriptionEn: 'Minimum percentage of shared items between orders to group them as Priority 3.',
    descriptionTh: 'เปอร์เซ็นต์ขั้นต่ำของสินค้าที่ตรงกันระหว่างออเดอร์ เพื่อจัดกลุ่มเป็น Priority 3',
    kind: 'percent',
    unit: '%',
    min: 0,
    max: 100,
  },
  {
    key: 'matching.p3_min_pieces',
    category: 'matching',
    labelEn: 'Priority 3 — minimum pieces',
    labelTh: 'Priority 3 — จำนวนชิ้นขั้นต่ำ',
    descriptionEn: 'Minimum total pieces for a Priority 3 group to be created.',
    descriptionTh: 'จำนวนชิ้นรวมขั้นต่ำของกลุ่ม เพื่อสร้างเป็น Priority 3',
    kind: 'integer',
    unit: 'ชิ้น',
    min: 0,
  },
  {
    key: 'matching.p4_match_pct',
    category: 'matching',
    labelEn: 'Priority 4 — match threshold',
    labelTh: 'Priority 4 — เกณฑ์สินค้าตรงกัน',
    descriptionEn: 'Minimum percentage of shared items between orders to group them as Priority 4 (lowest match threshold).',
    descriptionTh: 'เปอร์เซ็นต์ขั้นต่ำของสินค้าที่ตรงกันระหว่างออเดอร์ เพื่อจัดกลุ่มเป็น Priority 4 (เกณฑ์จับคู่ต่ำสุด)',
    kind: 'percent',
    unit: '%',
    min: 0,
    max: 100,
  },
  {
    key: 'matching.p4_min_pieces',
    category: 'matching',
    labelEn: 'Priority 4 — minimum pieces',
    labelTh: 'Priority 4 — จำนวนชิ้นขั้นต่ำ',
    descriptionEn: 'Minimum total pieces for a Priority 4 group. Also used on the Matching Dashboard to flag unusually large ("oversized") orders.',
    descriptionTh: 'จำนวนชิ้นรวมขั้นต่ำของกลุ่ม Priority 4 และใช้เป็นเกณฑ์แจ้งเตือนออเดอร์ขนาดใหญ่ผิดปกติในหน้า Matching Dashboard ด้วย',
    kind: 'integer',
    unit: 'ชิ้น',
    min: 0,
  },
  {
    key: 'consolidation.min_stores',
    category: 'consolidation',
    labelEn: 'Minimum stores per batch',
    labelTh: 'จำนวนร้านค้าขั้นต่ำต่อ Batch',
    descriptionEn: 'Minimum number of different stores that must be in a group before it can be consolidated into one batch.',
    descriptionTh: 'จำนวนร้านค้าขั้นต่ำที่ต้องอยู่ในกลุ่ม ก่อนจะรวมเป็น 1 Batch ได้',
    kind: 'integer',
    unit: 'ร้าน',
    min: 1,
  },
  {
    key: 'consolidation.target_stores',
    category: 'consolidation',
    labelEn: 'Preferred stores per batch',
    labelTh: 'จำนวนร้านค้าที่ต้องการต่อ Batch',
    descriptionEn: 'Preferred number of stores per consolidated batch — a large group is split into batches of about this size.',
    descriptionTh: 'จำนวนร้านค้าต่อ Batch ที่ต้องการโดยประมาณ หากกลุ่มใหญ่เกินไปจะถูกแบ่งเป็นหลาย Batch ตามจำนวนนี้',
    kind: 'integer',
    unit: 'ร้าน',
    min: 1,
  },
  {
    key: 'consolidation.max_stores',
    category: 'consolidation',
    labelEn: 'Maximum stores per batch',
    labelTh: 'จำนวนร้านค้าสูงสุดต่อ Batch',
    descriptionEn: 'Maximum number of stores allowed in a single consolidated batch.',
    descriptionTh: 'จำนวนร้านค้าสูงสุดที่อนุญาตให้อยู่ใน 1 Batch',
    kind: 'integer',
    unit: 'ร้าน',
    min: 1,
  },
  {
    key: 'consolidation.max_orders',
    category: 'consolidation',
    labelEn: 'Maximum orders per batch',
    labelTh: 'จำนวนออเดอร์สูงสุดต่อ Batch',
    descriptionEn: 'Maximum number of orders allowed in a single consolidated batch. Leave blank for no limit.',
    descriptionTh: 'จำนวนออเดอร์สูงสุดที่อนุญาตให้อยู่ใน 1 Batch เว้นว่างไว้หากไม่ต้องการจำกัด',
    kind: 'nullable_integer',
    unit: 'order',
    min: 1,
  },
  {
    key: 'consolidation.max_unique_sku',
    category: 'consolidation',
    labelEn: 'Maximum items per order',
    labelTh: 'จำนวนรายการสินค้าสูงสุดต่อออเดอร์',
    descriptionEn: 'Orders with more unique items (SKUs) than this are excluded from consolidation and picked individually instead.',
    descriptionTh: 'ออเดอร์ที่มีจำนวนรายการสินค้า (SKU) มากกว่าค่านี้ จะไม่ถูกนำไปรวม และจะถูกหยิบแยกเป็นออเดอร์เดี่ยวแทน',
    kind: 'integer',
    unit: 'รายการ',
    min: 1,
  },
  {
    key: 'order_complexity.green_min_pcs_per_sku',
    category: 'order_complexity',
    labelEn: 'Simple order threshold',
    labelTh: 'เกณฑ์ออเดอร์ง่าย',
    descriptionEn: 'Orders averaging at least this many pieces per item are marked Simple (green) on the Order Pool.',
    descriptionTh: 'ออเดอร์ที่มีจำนวนชิ้นเฉลี่ยต่อรายการสินค้าอย่างน้อยเท่านี้ จะถูกจัดเป็นออเดอร์ง่าย (สีเขียว) ในหน้า Order Pool',
    kind: 'integer',
    unit: 'ชิ้น/รายการ',
    min: 0,
  },
  {
    key: 'order_complexity.red_max_pcs_per_sku',
    category: 'order_complexity',
    labelEn: 'Complex order threshold',
    labelTh: 'เกณฑ์ออเดอร์ซับซ้อน',
    descriptionEn: 'Orders averaging this many pieces per item or fewer are marked Complex (red) on the Order Pool.',
    descriptionTh: 'ออเดอร์ที่มีจำนวนชิ้นเฉลี่ยต่อรายการสินค้าเท่านี้หรือน้อยกว่า จะถูกจัดเป็นออเดอร์ซับซ้อน (สีแดง) ในหน้า Order Pool',
    kind: 'integer',
    unit: 'ชิ้น/รายการ',
    min: 0,
  },
  {
    key: 'order_sla.warning_minutes',
    category: 'order_sla',
    labelEn: 'Warning threshold',
    labelTh: 'เกณฑ์แจ้งเตือน Warning',
    descriptionEn: 'An order still being picked this long after assignment is flagged Warning on Pending Action Monitor, the Operations Dashboard, and Control Tower.',
    descriptionTh: 'ออเดอร์ที่ยังอยู่ระหว่าง Picking นานเกินเวลานี้นับจากมอบหมายงาน จะถูกตั้งค่าสถานะ Warning ในหน้า Pending Action Monitor, Operations Dashboard และ Control Tower',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
  },
  {
    key: 'order_sla.overdue_minutes',
    category: 'order_sla',
    labelEn: 'Overdue threshold',
    labelTh: 'เกณฑ์แจ้งเตือน Overdue',
    descriptionEn: 'An order still being picked this long after assignment is flagged Overdue.',
    descriptionTh: 'ออเดอร์ที่ยังอยู่ระหว่าง Picking นานเกินเวลานี้นับจากมอบหมายงาน จะถูกตั้งค่าสถานะ Overdue',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
  },
  {
    key: 'order_sla.critical_minutes',
    category: 'order_sla',
    labelEn: 'Critical threshold',
    labelTh: 'เกณฑ์แจ้งเตือน Critical',
    descriptionEn: 'An order still being picked this long after assignment is flagged Critical -- the highest-priority alert.',
    descriptionTh: 'ออเดอร์ที่ยังอยู่ระหว่าง Picking นานเกินเวลานี้นับจากมอบหมายงาน จะถูกตั้งค่าสถานะ Critical ซึ่งเป็นระดับแจ้งเตือนสูงสุด',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
  },
  {
    key: 'admin_verification.warning_minutes',
    category: 'admin_verification',
    labelEn: 'Warning threshold',
    labelTh: 'เกณฑ์แจ้งเตือน Warning',
    descriptionEn: 'An order still waiting on Admin Verification this long after the picker submitted it is flagged Warning.',
    descriptionTh: 'ออเดอร์ที่รอ Admin ตรวจสอบนานเกินเวลานี้นับจาก Picker ส่งงาน จะถูกตั้งค่าสถานะ Warning',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
  },
  {
    key: 'admin_verification.overdue_minutes',
    category: 'admin_verification',
    labelEn: 'Overdue threshold',
    labelTh: 'เกณฑ์แจ้งเตือน Overdue',
    descriptionEn: 'An order still waiting on Admin Verification this long after the picker submitted it is flagged Overdue.',
    descriptionTh: 'ออเดอร์ที่รอ Admin ตรวจสอบนานเกินเวลานี้นับจาก Picker ส่งงาน จะถูกตั้งค่าสถานะ Overdue',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
  },
  {
    key: 'admin_verification.critical_minutes',
    category: 'admin_verification',
    labelEn: 'Critical threshold',
    labelTh: 'เกณฑ์แจ้งเตือน Critical',
    descriptionEn: 'An order still waiting on Admin Verification this long after the picker submitted it is flagged Critical -- the highest-priority alert.',
    descriptionTh: 'ออเดอร์ที่รอ Admin ตรวจสอบนานเกินเวลานี้นับจาก Picker ส่งงาน จะถูกตั้งค่าสถานะ Critical ซึ่งเป็นระดับแจ้งเตือนสูงสุด',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
  },
  {
    key: 'picker_productivity.target_pcs_per_hour',
    category: 'picker_productivity',
    labelEn: 'Target picking speed',
    labelTh: 'เป้าหมายความเร็วในการหยิบ',
    descriptionEn: 'Target picking speed used to rate picker productivity (Picker Management) and to rank Top/Bottom pickers on the Productivity page.',
    descriptionTh: 'เป้าหมายความเร็วในการหยิบสินค้า ใช้ให้คะแนนประสิทธิผลพนักงาน (หน้าจัดการพนักงานหยิบสินค้า) และจัดอันดับ Top/Bottom Pickers ในหน้า Productivity',
    kind: 'integer',
    unit: 'ชิ้น/ชม.',
    min: 0,
    step: 50,
  },
  {
    key: 'retention.transaction_days',
    category: 'housekeeping',
    labelEn: 'Data retention window',
    labelTh: 'ระยะเวลาเก็บข้อมูล',
    descriptionEn:
      'Closed/cancelled orders older than this many days (and everything recorded against them) can be permanently purged — only after a weekly export has already covered that period (Housekeeping, below).',
    descriptionTh: 'ออเดอร์ที่ปิดงาน/ยกเลิกแล้ว ซึ่งเก่ากว่าจำนวนวันนี้ (และข้อมูลที่บันทึกไว้กับออเดอร์นั้น) จะถูกลบถาวรได้ — ก็ต่อเมื่อมี Weekly Export ที่ครอบคลุมช่วงเวลานั้นแล้วเท่านั้น (ดู Housekeeping ด้านล่าง)',
    kind: 'integer',
    unit: 'วัน',
    min: 1,
  },
  {
    key: WORK_ASSIGNMENT_PRINT_KEY,
    category: 'printing',
    labelEn: 'Document printed after Confirm Assignment',
    labelTh: 'เอกสารที่พิมพ์หลังกด Confirm Assignment',
    descriptionEn: 'Work Assignment prints this document automatically once an assignment is confirmed. Applies to every user. Either document can still be (re)printed any time from Print & Reprint.',
    descriptionTh: 'หน้า Work Assignment จะพิมพ์เอกสารนี้อัตโนมัติหลังยืนยันการมอบหมายงาน ใช้กับผู้ใช้ทุกคน · พิมพ์ซ้ำได้ทั้ง 2 แบบจากหน้า Print & Reprint',
    kind: 'choice',
    unit: '',
    options: [
      { value: 'pick_slip', labelEn: 'Pick Slip (80mm thermal slip)', labelTh: 'Pick Slip (ใบเล็ก 80 มม.)' },
      { value: 'pick_sheet', labelEn: 'Pick Sheet (item list by pick sequence)', labelTh: 'Pick Sheet (รายการสินค้าตามลำดับหยิบ)' },
    ],
    defaultValue: 'pick_slip',
  },
  {
    key: 'auto_refresh.operations_dashboard_minutes',
    category: 'auto_refresh',
    labelEn: 'Operations Dashboard',
    labelTh: 'แดชบอร์ดปฏิบัติการ',
    descriptionEn: 'How often an open Operations Dashboard page re-loads its data by itself (no full page reload; selections and filters stay). Applies to every user.',
    descriptionTh: 'หน้า Operations Dashboard ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที (ไม่โหลดหน้าใหม่ทั้งหน้า สิ่งที่เลือกไว้ไม่หาย) ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '5',
  },
  {
    key: 'auto_refresh.zone_dashboard_minutes',
    category: 'auto_refresh',
    labelEn: 'Zone Dashboard',
    labelTh: 'แดชบอร์ดโซน',
    descriptionEn: 'How often an open Zone Dashboard page re-loads its data by itself (no full page reload; selections and filters stay). Applies to every user.',
    descriptionTh: 'หน้า Zone Dashboard ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที (ไม่โหลดหน้าใหม่ทั้งหน้า สิ่งที่เลือกไว้ไม่หาย) ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '5',
  },
  {
    key: 'auto_refresh.matching_dashboard_minutes',
    category: 'auto_refresh',
    labelEn: 'Matching Dashboard',
    labelTh: 'แดชบอร์ดการจับคู่',
    descriptionEn: 'How often an open Matching Dashboard page re-loads its data by itself (no full page reload; selections and filters stay). Applies to every user.',
    descriptionTh: 'หน้า Matching Dashboard ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที (ไม่โหลดหน้าใหม่ทั้งหน้า สิ่งที่เลือกไว้ไม่หาย) ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '5',
  },
  {
    key: 'auto_refresh.control_tower_minutes',
    category: 'auto_refresh',
    labelEn: 'Control Tower',
    labelTh: 'ศูนย์ควบคุม',
    descriptionEn: 'How often an open Control Tower page re-loads its data by itself (no full page reload; selections and filters stay). Applies to every user.',
    descriptionTh: 'หน้า Control Tower ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที (ไม่โหลดหน้าใหม่ทั้งหน้า สิ่งที่เลือกไว้ไม่หาย) ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '5',
  },
  {
    key: PACKING_ENABLED_KEY,
    category: 'packing',
    labelEn: 'Pack queue',
    labelTh: 'ส่งงานต่อให้ Pack',
    descriptionEn:
      'Whether Final Close (Admin Verification) sends an order on to the Pack queue. Turn off for go-live phases where only Picking is live yet -- Final Closed orders are simply not queued for Pack (packed outside this system instead). Turning this back on only affects orders Final Closed afterward; nothing already Final Closed is pulled in retroactively.',
    descriptionTh:
      'กำหนดว่าเมื่อ Final Close (Admin Verification) แล้ว จะส่งออเดอร์ต่อเข้าคิว Pack หรือไม่ ปิดไว้ได้ในช่วง go-live ที่เปิดใช้งานเฉพาะฝั่ง Picking — ออเดอร์ที่ Final Close จะไม่ถูกส่งเข้าคิว Pack (ไปแพ็กนอกระบบแทน) หากเปิดกลับมาทีหลัง จะมีผลเฉพาะออเดอร์ที่ Final Close หลังจากเปิดเท่านั้น ออเดอร์เก่าที่ Final Close ไปแล้วตอนปิดอยู่จะไม่ถูกดึงเข้าคิวย้อนหลัง',
    kind: 'choice',
    unit: '',
    options: [
      { value: 'enabled', labelEn: 'Send to Pack', labelTh: 'ส่งต่อให้ Pack' },
      { value: 'disabled', labelEn: 'Do not send to Pack', labelTh: 'ไม่ส่งต่อให้ Pack' },
    ],
    defaultValue: PACKING_ENABLED_DEFAULT,
  },
  {
    key: PACKING_MIN_DURATION_KEY,
    category: 'packing',
    labelEn: 'Minimum packing time per order',
    labelTh: 'เวลาแพ็กขั้นต่ำต่อออเดอร์',
    descriptionEn:
      'On the Pack Handheld, an order can only be finished (Completed or Completed with Short) once at least this long has passed since its start scan -- stops a packer from scanning start and finish back to back.',
    descriptionTh: 'บนหน้า Handheld แพ็ก จะปิดงาน (Completed หรือ Completed with Short) ได้ก็ต่อเมื่อผ่านเวลานี้แล้วนับจากการ scan เริ่ม — กันการ scan เปิดแล้วปิดทันที',
    kind: 'integer',
    unit: 'นาที',
    min: 0,
    max: 120,
    defaultValue: String(5),
  },
  {
    key: HANDHELD_IDLE_KEY,
    category: 'handheld',
    labelEn: 'Return to menu when idle for',
    labelTh: 'กลับหน้าเมนูเมื่อไม่มีการใช้งานนาน',
    descriptionEn:
      'A Pick or Pack screen on a Handheld that has had no tap or scan for this long goes back to the Handheld menu, so the next person to pick up the device starts from the menu and scans their own ID. Never while a pack timer is running. 0 = off. (Screens also go back to the menu on a new day.)',
    descriptionTh:
      'หน้า Pick หรือ Pack บนเครื่อง Handheld ที่ไม่มีการแตะหรือ scan นานเท่านี้ จะกลับไปหน้าเมนูเอง คนที่มารับเครื่องต่อจะเริ่มจากเมนูและ scan รหัสของตัวเอง — ไม่กลับระหว่างกำลังจับเวลาแพ็ก · 0 = ปิด (ข้ามวันก็กลับเมนูเช่นกัน)',
    kind: 'integer',
    unit: 'นาที',
    min: 0,
    max: 480,
    defaultValue: String(HANDHELD_IDLE_DEFAULT),
  },
  {
    key: PACKING_LONG_SESSION_KEY,
    category: 'packing',
    labelEn: 'Packing time turns yellow at',
    labelTh: 'เวลาแพ็กเริ่มเป็นสีเหลืองเมื่อ',
    descriptionEn: 'Green below this, yellow from this. Used on Packing Dashboard, Live Packing Monitor and the Pack Handheld timer.',
    descriptionTh: 'ต่ำกว่าค่านี้ = สีเขียว · ตั้งแต่ค่านี้ = สีเหลือง · ใช้กับ Packing Dashboard, Live Packing Monitor และแถบเวลาบน Handheld',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 480,
    defaultValue: String(PACKING_LONG_SESSION_DEFAULT),
  },
  {
    key: PACKING_RED_KEY,
    category: 'packing',
    labelEn: 'Packing time turns red at',
    labelTh: 'เวลาแพ็กเริ่มเป็นสีแดงเมื่อ',
    descriptionEn: 'Red from this. Must be more than the yellow threshold.',
    descriptionTh: 'ตั้งแต่ค่านี้ = สีแดง · ต้องมากกว่าค่าสีเหลือง',
    kind: 'integer',
    unit: 'นาที',
    min: 2,
    max: 1440,
    defaultValue: String(PACKING_RED_DEFAULT),
  },
  {
    key: PACKING_TARGET_KEY,
    category: 'packing',
    labelEn: 'Target packing speed',
    labelTh: 'เป้าหมายความเร็วในการแพ็ก',
    descriptionEn: 'One target for every packer. Packing Productivity compares each packer against it (pieces packed per hour of packing time; pieces reported as a problem are not counted).',
    descriptionTh: 'เป้าหมายเดียวใช้กับพนักงานแพ็กทุกคน หน้า Packing Productivity เทียบผลงานแต่ละคนกับค่านี้ (ชิ้นต่อชั่วโมงของเวลาแพ็กจริง ไม่นับชิ้นที่แจ้งปัญหา)',
    kind: 'integer',
    unit: 'ชิ้น/ชม.',
    min: 0,
    step: 10,
    defaultValue: String(100),
  },
  {
    key: 'auto_refresh.packing_dashboard_minutes',
    category: 'auto_refresh',
    labelEn: 'Packing Dashboard',
    labelTh: 'แดชบอร์ดงานแพ็ก',
    descriptionEn: 'How often an open Packing Dashboard page re-loads its data by itself. Applies to every user.',
    descriptionTh: 'หน้า Packing Dashboard ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '5',
  },
  {
    key: 'auto_refresh.live_packing_monitor_minutes',
    category: 'auto_refresh',
    labelEn: 'Live Packing Monitor',
    labelTh: 'ติดตามการแพ็กแบบเรียลไทม์',
    descriptionEn: 'How often an open Live Packing Monitor re-loads who is packing what (the elapsed timers tick every second regardless). Applies to every user.',
    descriptionTh: 'หน้า Live Packing Monitor ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที (ตัวนับเวลาเดินทุกวินาทีอยู่แล้ว) ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '1',
  },
  {
    key: PICKING_MIN_DURATION_KEY,
    category: 'picking_checkin',
    labelEn: 'Minimum time before closing an order',
    labelTh: 'เวลาขั้นต่ำก่อนปิดงานได้',
    descriptionEn: 'On the Handheld, a Picker can only mark an order Completed / Completed with Short once at least this long has passed since Check-in -- stops scanning in and immediately closing out.',
    descriptionTh: 'บนหน้า Handheld จะปิดงาน (Completed หรือ Completed with Short) ได้ก็ต่อเมื่อผ่านเวลานี้แล้วนับจาก Check-in — กันการ Check-in แล้วปิดงานทันที',
    kind: 'integer',
    unit: 'นาที',
    min: 0,
    max: 120,
    defaultValue: String(PICKING_MIN_DURATION_DEFAULT),
  },
  {
    key: 'auto_refresh.live_picking_monitor_minutes',
    category: 'auto_refresh',
    labelEn: 'Live Picking Monitor',
    labelTh: 'ติดตามการหยิบแบบเรียลไทม์',
    descriptionEn: 'How often an open Live Picking Monitor re-loads who is checked in and where. Applies to every user.',
    descriptionTh: 'หน้า Live Picking Monitor ที่เปิดค้างไว้จะดึงข้อมูลใหม่เองทุก ๆ กี่นาที ใช้กับผู้ใช้ทุกคน',
    kind: 'integer',
    unit: 'นาที',
    min: 1,
    max: 60,
    defaultValue: '1',
  },
  {
    key: CAPACITY_FORECAST_END_HOUR_KEY,
    category: 'capacity_forecast',
    labelEn: 'Workday ends at',
    labelTh: 'เวลาสิ้นสุดวันทำงาน',
    descriptionEn: 'Clock hour (24h, Bangkok time) the Operations Dashboard counts down to for "people needed to finish today".',
    descriptionTh: 'ชั่วโมงตามเวลาประเทศไทย (24 ชม.) ที่หน้า Operations Dashboard ใช้นับถอยหลัง เพื่อคำนวณ "คนที่ต้องใช้ให้เสร็จภายในวันนี้"',
    kind: 'integer',
    unit: 'นาฬิกา',
    min: 0,
    max: 23,
    defaultValue: String(CAPACITY_FORECAST_END_HOUR_DEFAULT),
  },
  {
    key: CAPACITY_FORECAST_PICK_RATE_KEY,
    category: 'capacity_forecast',
    labelEn: 'Standard picking rate',
    labelTh: 'อัตราหยิบมาตรฐานต่อคน',
    descriptionEn: 'Pieces per picker per hour used for the headcount forecast until today has enough of its own actual data, then the actual rate takes over.',
    descriptionTh: 'จำนวนชิ้นต่อ Picker ต่อชั่วโมง ใช้คำนวณคนที่ต้องใช้ จนกว่าวันนี้จะมีข้อมูลจริงมากพอ จากนั้นจะใช้อัตราจริงแทน',
    kind: 'integer',
    unit: 'ชิ้น/คน/ชม.',
    min: 1,
    step: 10,
    defaultValue: String(CAPACITY_FORECAST_PICK_RATE_DEFAULT),
  },
  {
    key: CAPACITY_FORECAST_PACK_RATE_KEY,
    category: 'capacity_forecast',
    labelEn: 'Standard packing rate',
    labelTh: 'อัตราแพ็กมาตรฐานต่อคน',
    descriptionEn: 'Pieces per packer per hour used for the headcount forecast until today has enough of its own actual data, then the actual rate takes over.',
    descriptionTh: 'จำนวนชิ้นต่อพนักงานแพ็กต่อชั่วโมง ใช้คำนวณคนที่ต้องใช้ จนกว่าวันนี้จะมีข้อมูลจริงมากพอ จากนั้นจะใช้อัตราจริงแทน',
    kind: 'integer',
    unit: 'ชิ้น/คน/ชม.',
    min: 1,
    step: 10,
    defaultValue: String(CAPACITY_FORECAST_PACK_RATE_DEFAULT),
  },
]

export const CONFIG_FIELD_BY_KEY = new Map(CONFIG_FIELDS.map((f) => [f.key, f]))

/** Raw stored value -> what the input box shows. */
export function toDisplayValue(kind: ConfigFieldKind, raw: unknown): string {
  if (kind === 'choice') return typeof raw === 'string' ? raw : ''
  if (raw === null || raw === undefined) return ''
  const n = Number(raw)
  if (Number.isNaN(n)) return ''
  return kind === 'percent' ? String(Math.round(n * 1000) / 10) : String(n)
}

/** What the input box shows -> the value sent back to the API (nullable_integer allows blank). */
export function fromDisplayValue(kind: ConfigFieldKind, display: string): { ok: true; value: number | string | null } | { ok: false } {
  const trimmed = display.trim()
  if (kind === 'choice') return trimmed ? { ok: true, value: trimmed } : { ok: false }
  if (trimmed === '') {
    return kind === 'nullable_integer' ? { ok: true, value: null } : { ok: false }
  }
  const n = Number(trimmed)
  if (Number.isNaN(n)) return { ok: false }
  return { ok: true, value: kind === 'percent' ? Math.round((n / 100) * 10000) / 10000 : Math.round(n) }
}

/** Human-readable value for read-only displays (history): a choice shows its option label, a
 * number its display value plus unit. A choice with no stored row yet reads as its default. */
export function formatConfigValue(field: ConfigFieldMeta, raw: unknown): string {
  const v = toDisplayValue(field.kind, raw) || field.defaultValue || ''
  if (field.kind === 'choice') return field.options?.find((o) => o.value === v)?.labelTh ?? v
  return `${v} ${field.unit}`.trim()
}
