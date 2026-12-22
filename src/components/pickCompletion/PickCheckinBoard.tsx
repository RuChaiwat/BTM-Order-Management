'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal, ModalFooter } from '../Modal'
import { Spinner } from '../Spinner'
import { HANDHELD_BUSY_ATTR } from '../handheld/HandheldNav'
import { PICK_AGE_COLOR } from '../../lib/alertColors'
import { pickAgeBand, type PickAgeThresholds } from '../../lib/pickSlaBand'

interface Picker {
  picker_id: string
  name_en: string
  name_th: string | null
}
interface PickerOrder {
  order_id: string
  order_no: string
  store_code: string
  planned_pieces: number
  status: string
  assigned_time: string | null
  consolidation_batch_id: string | null
}
interface ScannedOrder {
  order_id: string
  order_no: string
  store_code: string
  planned_pieces: number
  assigned_time: string | null
}

const CHECKIN_API = '/api/handheld/pick-checkin'
const SCAN_ORDER_API = '/api/handheld/pick-checkin/scan-order'
const COMPLETION_API = '/api/handheld/picker-completions'
const MESSAGES_API = '/api/handheld/pick-checkin/messages'
const MESSAGE_POLL_MS = 15_000

function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Pick Check-in: Scan employee code ("ตกลง") -> the picker's overall status shows right away (top
 * colour band + a running age timer, off the OLDEST of their currently open orders' own
 * assigned_time -- order_sla.*, the exact same thresholds/colours Live Picking Monitor's tile
 * already uses, excluding Consolidation Batch orders the same way that tile does -- so what a
 * picker sees on their own screen never disagrees with what a Supervisor sees on the monitor) ->
 * Scan an Order number one at a time (same shape as Pack Handheld's own scan-order step) -> that
 * order's own detail + Completed / Completed with Short -> back to the order-scan field, remaining
 * count down, until none are left. This is its own, Handheld-only component rather than a third
 * mode bolted onto PickCompletionBoard, so the minimum-duration gate can't leak into the
 * office-operated /pick-completion page -- same reasoning PackHandheldBoard is its own component,
 * separate from Pack's admin screens. No tracked session of any kind (removed along with GPS-stall
 * detection) -- Live Picking Monitor reads directly off which pickers currently have an open
 * order. HANDHELD_BUSY_ATTR is held for as long as the round is open, so the Handheld
 * idle-return-to-menu feature doesn't kick a picker back to the menu mid-round.
 */
export function PickCheckinBoard({ ageThresholds, minDurationMinutes }: { ageThresholds: PickAgeThresholds; minDurationMinutes: number }) {
  const scanInputRef = useRef<HTMLInputElement>(null)
  const orderInputRef = useRef<HTMLInputElement>(null)
  const [scanValue, setScanValue] = useState('')
  const [scanError, setScanError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const [picker, setPicker] = useState<Picker | null>(null)
  const [orders, setOrders] = useState<PickerOrder[]>([])
  const [orderScanValue, setOrderScanValue] = useState('')
  const [orderScanError, setOrderScanError] = useState<string | null>(null)
  const [orderScanning, setOrderScanning] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<ScannedOrder | null>(null)

  const [pending, setPending] = useState<'100_percent' | 'short' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [done, setDone] = useState(false)
  const [incomingMessage, setIncomingMessage] = useState<string | null>(null)

  const messageTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    if (!picker) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [picker])

  useEffect(() => {
    if (scanError) {
      scanInputRef.current?.focus()
      scanInputRef.current?.select()
    }
  }, [scanError])

  useEffect(() => {
    if (picker && !selectedOrder && !done) {
      orderInputRef.current?.focus()
      orderInputRef.current?.select()
    }
  }, [picker, selectedOrder, done, orderScanError])

  // Holds HANDHELD_BUSY_ATTR for as long as the round is open, not just while a submit is in
  // flight, so the idle guard never fires mid-round -- same pattern as PackHandheldBoard's own
  // timer screen.
  useEffect(() => {
    if (picker && !done) document.documentElement.setAttribute(HANDHELD_BUSY_ATTR, '1')
    else document.documentElement.removeAttribute(HANDHELD_BUSY_ATTR)
    return () => document.documentElement.removeAttribute(HANDHELD_BUSY_ATTR)
  }, [picker, done])

  // Poll for a short message from a Supervisor watching Live Picking Monitor -- delivered this
  // way (not true push), so it can take up to MESSAGE_POLL_MS to show up. Only once a Picker has
  // scanned in -- nothing to poll for before that.
  useEffect(() => {
    if (!picker || done) return
    async function poll() {
      try {
        const res = await fetch(`${MESSAGES_API}?picker_id=${encodeURIComponent(picker!.picker_id)}`, { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as { messages: { id: string; message: string }[] }
        if (body.messages?.length > 0) setIncomingMessage(body.messages[body.messages.length - 1].message)
      } catch {
        /* offline -- try again next tick */
      }
    }
    poll()
    messageTimer.current = setInterval(poll, MESSAGE_POLL_MS)
    return () => {
      if (messageTimer.current) clearInterval(messageTimer.current)
      messageTimer.current = null
    }
  }, [picker, done])

  async function checkIn() {
    const value = scanValue.trim().toUpperCase()
    if (!value) return
    setLoading(true)
    setScanError(null)
    const res = await fetch(CHECKIN_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picker_id: value }) })
    const body = await res.json()
    setLoading(false)
    if (!res.ok) {
      setScanError(body.error)
      return
    }
    setPicker(body.picker)
    setOrders(body.orders)
    setSelectedOrder(null)
    setOrderScanValue('')
    setOrderScanError(null)
    setDone(false)
    setIncomingMessage(null)
    setScanValue('')
  }

  function resetToScan() {
    setPicker(null)
    setOrders([])
    setSelectedOrder(null)
    setOrderScanValue('')
    setOrderScanError(null)
    setPending(null)
    setSubmitError(null)
    setDone(false)
    setIncomingMessage(null)
  }

  async function scanOrder() {
    const value = orderScanValue.trim()
    if (!value || !picker) return
    setOrderScanning(true)
    setOrderScanError(null)
    const res = await fetch(SCAN_ORDER_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picker_id: picker.picker_id, order_no: value }) })
    const body = await res.json()
    setOrderScanning(false)
    if (!res.ok) {
      setOrderScanError(body.error)
      return
    }
    setSelectedOrder(body.order)
    setOrderScanValue('')
  }

  async function submit(result: '100_percent' | 'short') {
    if (!picker || !selectedOrder) return
    setSubmitting(true)
    setSubmitError(null)
    const res = await fetch(COMPLETION_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order_id: selectedOrder.order_id, picker_id: picker.picker_id, result }) })
    const body = await res.json()
    if (!res.ok) {
      setSubmitting(false)
      setPending(null)
      setSubmitError(body.error)
      return
    }
    const refreshRes = await fetch(`${COMPLETION_API}?picker_id=${encodeURIComponent(picker.picker_id)}`)
    const refreshBody = await refreshRes.json()
    const refreshedOrders: PickerOrder[] = refreshRes.ok ? refreshBody.orders : []
    setOrders(refreshedOrders)
    setSelectedOrder(null)
    setSubmitting(false)
    setPending(null)
    if (refreshedOrders.length === 0) setDone(true)
  }

  const displayName = picker ? picker.name_th || picker.name_en : ''
  // Oldest currently-open order's own assigned_time, excluding Consolidation Batch orders -- same
  // exclusion, same figure Live Picking Monitor's tile ages a picker by (src/lib/queries/pickMonitor.ts).
  const oldestAssignedTime = useMemo(() => {
    let oldest: string | null = null
    for (const o of orders) {
      if (o.consolidation_batch_id || !o.assigned_time) continue
      if (!oldest || o.assigned_time < oldest) oldest = o.assigned_time
    }
    return oldest
  }, [orders])
  const ageMinutes = oldestAssignedTime ? Math.max(0, (now - new Date(oldestAssignedTime).getTime()) / 60_000) : null
  const band = pickAgeBand(ageMinutes, ageThresholds)
  const bandColor = PICK_AGE_COLOR[band]

  if (!picker) {
    return (
      <div className="page-body" style={{ gap: 16 }}>
        <div className="card">
          <div className="card-title">Scan รหัสพนักงาน</div>
          <div className="card-subtitle" style={{ marginBottom: 12 }}>
            ตรวจสอบสิทธิ์ + แสดงงานที่มอบหมายอัตโนมัติ
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              ref={scanInputRef}
              className="control"
              placeholder="Scan หรือพิมพ์รหัสพนักงาน…"
              value={scanValue}
              onChange={(e) => setScanValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && checkIn()}
              style={{ flex: '1 1 240px', maxWidth: 320, fontSize: 16, padding: '12px 14px' }}
              autoFocus
            />
            <button className="btn btn-primary" style={{ padding: '12px 24px', fontSize: 15 }} disabled={loading} onClick={checkIn}>
              {loading && <Spinner />}
              {loading ? 'กำลังตรวจสอบ…' : 'ตกลง'}
            </button>
          </div>
          {scanError && <div style={{ marginTop: 10, fontSize: 12, color: 'var(--color-danger)' }}>{scanError}</div>}
        </div>
      </div>
    )
  }

  if (done) {
    return (
      <div className="page-body" style={{ gap: 16 }}>
        <div className="card" style={{ background: 'var(--color-success-bg)', borderColor: 'var(--color-success-border)' }}>
          <div style={{ fontWeight: 700, color: 'var(--color-success-dark)' }}>✓ ปิดงานครบทุก Order ในรอบนี้แล้ว</div>
        </div>
        <button className="btn btn-secondary" onClick={resetToScan}>
          ↩ Scan รหัสพนักงานใหม่
        </button>
      </div>
    )
  }

  return (
    <div className="page-body" style={{ gap: 12 }}>
      {/* Box 1: picker + remaining order count, left-banded by the same colour as the timer below. */}
      <div className="card" style={{ borderLeft: `8px solid ${bandColor}`, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 17, fontWeight: 700 }}>
          {displayName} <span style={{ fontWeight: 400, color: '#6B7280', fontSize: 13 }}>({picker.picker_id})</span>
        </div>
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--color-text-secondary)' }}>เหลือ {orders.length} order</span>
      </div>

      {incomingMessage && (
        <div className="card" style={{ background: 'var(--color-info-bg)', borderColor: 'var(--color-info)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, fontSize: 13.5 }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>ข้อความจาก Supervisor</div>
            {incomingMessage}
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => setIncomingMessage(null)}>
            ปิด
          </button>
        </div>
      )}

      {submitError && (
        <div className="card" style={{ padding: '10px 14px', color: 'var(--color-danger)', fontSize: 12.5 }}>
          {submitError}
        </div>
      )}

      {/* Box 2: age timer only, not tied to whichever order is currently scanned. */}
      <div className="card" style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 44, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: band === 'green' ? 'var(--color-text)' : bandColor }}>{ageMinutes === null ? '—' : mmss(ageMinutes * 60)}</div>
        <div style={{ fontSize: 12.5, color: 'var(--color-text-secondary)' }}>ต้องผ่านอย่างน้อย {minDurationMinutes} นาทีนับจากเวลาที่มอบหมายงาน จึงจะปิด Order ได้</div>
      </div>

      {!selectedOrder && (
        <div className="card">
          <div className="card-title">Scan Order</div>
          <div className="card-subtitle" style={{ marginBottom: 12 }}>
            สแกนเลข order ที่จะปิดงาน
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              ref={orderInputRef}
              className="control"
              placeholder="Scan หรือพิมพ์เลข order…"
              value={orderScanValue}
              onChange={(e) => setOrderScanValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && scanOrder()}
              style={{ flex: '1 1 240px', maxWidth: 320, fontSize: 16, padding: '12px 14px', borderColor: orderScanError ? 'var(--color-danger)' : undefined, background: orderScanError ? 'var(--color-danger-bg)' : undefined }}
              disabled={orderScanning}
            />
            <button className="btn btn-primary" style={{ padding: '12px 24px', fontSize: 15 }} disabled={orderScanning || !orderScanValue.trim()} onClick={scanOrder}>
              {orderScanning && <Spinner />}
              {orderScanning ? 'กำลังตรวจสอบ…' : 'ตกลง'}
            </button>
          </div>
          {orderScanError && <div style={{ marginTop: 10, fontSize: 12, color: 'var(--color-danger)' }}>{orderScanError}</div>}
        </div>
      )}

      {/* Box 3: the scanned order's own detail + actions. */}
      {selectedOrder && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 20, fontWeight: 700 }}>{selectedOrder.order_no}</span>
            <span style={{ color: 'var(--color-text-secondary)', fontSize: 14 }}>{selectedOrder.store_code}</span>
          </div>
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 14 }}>{selectedOrder.planned_pieces.toLocaleString()} ชิ้นตามแผน</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button className="btn btn-success" style={{ height: 50, fontSize: 15 }} disabled={submitting} onClick={() => setPending('100_percent')}>
              Completed
            </button>
            <button className="btn btn-warning" style={{ height: 50, fontSize: 15 }} disabled={submitting} onClick={() => setPending('short')}>
              Completed with Short
            </button>
            <button className="btn btn-secondary" disabled={submitting} onClick={() => setSelectedOrder(null)}>
              ← เปลี่ยน Order (ยังไม่ปิดงาน)
            </button>
          </div>
        </div>
      )}

      <button className="btn btn-secondary" onClick={resetToScan}>
        ↩ Scan รหัสพนักงานใหม่
      </button>

      {pending && selectedOrder && (
        <Modal title={pending === '100_percent' ? 'Confirm Completed?' : 'Confirm Completed with Short?'} subtitle="ยืนยันผลการหยิบ" onSubmit={() => submit(pending)}>
          <div className="modal-body">
            Order {selectedOrder.order_no}
            {pending === '100_percent' ? ' จะถูกบันทึกว่าหยิบครบ และส่งต่อไปหน้า Admin Verification' : ' จะถูกบันทึกว่าหยิบไม่ครบ และส่งต่อไปหน้า Admin Verification เพื่อบันทึกจำนวนและสาเหตุที่ไม่ครบ'} · แก้ไขภายหลังไม่ได้
          </div>
          <ModalFooter>
            <button type="button" className="modal-footer-btn btn-secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button type="submit" className={`modal-footer-btn ${pending === '100_percent' ? 'btn-success' : 'btn-warning'}`} style={{ minWidth: 190, border: 0 }} disabled={submitting} autoFocus>
              {submitting && <Spinner />}
              {submitting ? 'Submitting…' : 'Confirm & submit'}
            </button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}
