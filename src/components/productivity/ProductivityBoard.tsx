'use client'

import { useMemo, useState } from 'react'
import { formatDate } from '@/lib/formatDate'
import { Pagination } from '@/components/Pagination'
import { ExportExcelButton } from '@/components/ExportExcelButton'
import { PeopleSearch } from '@/components/packing/PackProductivityTables'

interface PickerRow {
  user_id: string
  name: string
  employmentType: string | null
  rounds: number
  pcsPerHour: number | null
  avgIdleMinutes: number | null
  completed: number
  piecesCompleted: number
  piecesShort: number
  shortRate: number | null
  slaPct: number | null
  stallAlertsToday: number
}

const PAGE_SIZE = 20

interface LeaderboardRow {
  user_id: string
  name: string
  employmentType: string | null
  rounds: number
  pcsPerHour: number
  completed: number
  piecesCompleted: number
}

type PickerSortKey = 'name' | 'employmentType' | 'pcsPerHour' | 'completed' | 'rounds' | 'avgIdleMinutes' | 'piecesCompleted' | 'slaPct' | 'shortRate' | 'stallAlertsToday'

function sortRows<T, K extends string>(rows: T[], key: K, dir: 'asc' | 'desc', pick: (row: T, key: K) => string | number | null): T[] {
  const copy = [...rows]
  copy.sort((a, b) => {
    const av = pick(a, key)
    const bv = pick(b, key)
    if (av === null && bv === null) return 0
    if (av === null) return 1
    if (bv === null) return -1
    const cmp = typeof av === 'string' ? av.localeCompare(bv as string) : (av as number) - (bv as number)
    return dir === 'asc' ? cmp : -cmp
  })
  return copy
}

function SortHeader<K extends string>({ label, sortKey, sort, onSort }: { label: React.ReactNode; sortKey: K; sort: { key: K; dir: 'asc' | 'desc' }; onSort: (key: K) => void }) {
  const active = sort.key === sortKey
  return (
    <th style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => onSort(sortKey)}>
      {label} <span style={{ opacity: active ? 1 : 0.3 }}>{active ? (sort.dir === 'asc' ? '▲' : '▼') : '▲'}</span>
    </th>
  )
}

function Leaderboard({ title, subtitle, rows, valueColor, emptyText }: { title: string; subtitle: string; rows: LeaderboardRow[]; valueColor: string; emptyText: string }) {
  return (
    <div className="card">
      <div className="card-header" style={{ marginBottom: 10 }}>
        <span className="card-title">{title}</span>
        <span className="card-subtitle">{subtitle}</span>
      </div>
      <table className="table" style={{ tableLayout: 'fixed', width: '100%' }}>
        <colgroup>
          <col style={{ width: '6%' }} />
          <col style={{ width: '38%' }} />
          <col style={{ width: '14%' }} />
          <col style={{ width: '14%' }} />
          <col style={{ width: '14%' }} />
          <col style={{ width: '14%' }} />
        </colgroup>
        <thead>
          <tr>
            <th>#</th>
            <th>PICKER</th>
            <th>PCS / HR</th>
            <th>ORDERS</th>
            <th>ROUND</th>
            <th>PIECES</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => (
            <tr key={p.user_id}>
              <td>{i + 1}</td>
              <td style={{ fontWeight: 700, overflowWrap: 'break-word' }}>
                {p.name} <span style={{ fontWeight: 400, color: '#6B7280' }}>({p.user_id})</span>
                {p.employmentType && <div style={{ fontSize: 11, fontWeight: 400, color: '#6B7280' }}>{p.employmentType}</div>}
              </td>
              <td style={{ fontWeight: 700, color: valueColor }}>{p.pcsPerHour.toLocaleString()}</td>
              <td>{p.completed}</td>
              <td>{p.rounds}</td>
              <td>{p.piecesCompleted.toLocaleString()}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} style={{ color: 'var(--color-text-secondary)' }}>
                {emptyText}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

export function ProductivityBoard({
  pickerRows,
  topAboveTarget,
  bottomPerformers,
  targetPcsPerHour,
  date,
  warehouseCode,
}: {
  pickerRows: PickerRow[]
  topAboveTarget: LeaderboardRow[]
  bottomPerformers: LeaderboardRow[]
  targetPcsPerHour: number
  date: string
  warehouseCode: string
}) {
  const [pickerSort, setPickerSort] = useState<{ key: PickerSortKey; dir: 'asc' | 'desc' }>({ key: 'pcsPerHour', dir: 'desc' })
  const [pickerPage, setPickerPage] = useState(1)
  const [query, setQuery] = useState('')

  function togglePickerSort(key: PickerSortKey) {
    setPickerSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' || key === 'employmentType' ? 'asc' : 'desc' }))
    setPickerPage(1)
  }

  // Same search as Packing Productivity: a suggestion fills "ID · name", either part matches.
  const filteredPickers = useMemo(() => {
    const terms = query.trim().toLowerCase().split('·').map((t) => t.trim()).filter(Boolean)
    if (!terms.length) return pickerRows
    return pickerRows.filter((p) => terms.every((t) => p.user_id.toLowerCase().includes(t) || p.name.toLowerCase().includes(t)))
  }, [pickerRows, query])
  const sortedPickers = useMemo(
    () =>
      sortRows(filteredPickers, pickerSort.key, pickerSort.dir, (row, key) => {
        if (key === 'name') return row.name
        if (key === 'employmentType') return row.employmentType
        return row[key]
      }),
    [filteredPickers, pickerSort],
  )
  const pickerTotalPages = Math.max(1, Math.ceil(sortedPickers.length / PAGE_SIZE))
  const pickerPageRows = sortedPickers.slice((pickerPage - 1) * PAGE_SIZE, pickerPage * PAGE_SIZE)
  const productivityExportHref = `/api/productivity/export?date=${date}`

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <Leaderboard
          title="Top 10 Above Target"
          subtitle={`Picker ที่เกินเป้า · ${formatDate(date)} · เป้า ${targetPcsPerHour.toLocaleString()} ชิ้น/ชม.`}
          rows={topAboveTarget}
          valueColor="#16A34A"
          emptyText="ไม่มี Picker ที่เกินเป้าในวันนี้"
        />
        <Leaderboard
          title="Bottom 10 Pickers"
          subtitle={`Picker ที่อัตราหยิบต่ำสุด · ${formatDate(date)}`}
          rows={bottomPerformers}
          valueColor="#DC2626"
          emptyText="ยังไม่มีงานที่เสร็จในวันนี้"
        />
      </div>

      <div className="card" style={{ flex: 1 }}>
        <div className="card-header" style={{ marginBottom: 10 }}>
          <span className="card-title">Picker Productivity</span>
          <span className="card-subtitle">ประสิทธิผลผู้หยิบสินค้า · {formatDate(date)}</span>
          <ExportExcelButton href={productivityExportHref} style={{ marginLeft: 'auto' }} />
        </div>
        <PeopleSearch
          id="picker-suggest"
          query={query}
          onChange={(q) => {
            setQuery(q)
            setPickerPage(1)
          }}
          options={pickerRows.map((p) => `${p.user_id} · ${p.name}`)}
          shown={filteredPickers.length}
          total={pickerRows.length}
        />
        <table className="table" style={{ tableLayout: 'fixed', width: '100%' }}>
          <colgroup>
            <col style={{ width: '3%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '7%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '8%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '8%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>#</th>
              <SortHeader label="PICKER" sortKey="name" sort={pickerSort} onSort={togglePickerSort} />
              <SortHeader label="TYPE" sortKey="employmentType" sort={pickerSort} onSort={togglePickerSort} />
              <SortHeader label="PCS / HR" sortKey="pcsPerHour" sort={pickerSort} onSort={togglePickerSort} />
              <SortHeader
                label={
                  <>
                    ORDERS
                    <br />
                    COMPLETED
                  </>
                }
                sortKey="completed"
                sort={pickerSort}
                onSort={togglePickerSort}
              />
              <SortHeader label="ROUND" sortKey="rounds" sort={pickerSort} onSort={togglePickerSort} />
              <SortHeader
                label={
                  <>
                    AVG IDLE
                    <br />
                    (MIN)
                  </>
                }
                sortKey="avgIdleMinutes"
                sort={pickerSort}
                onSort={togglePickerSort}
              />
              <SortHeader
                label={
                  <>
                    PIECES
                    <br />
                    COMPLETED
                  </>
                }
                sortKey="piecesCompleted"
                sort={pickerSort}
                onSort={togglePickerSort}
              />
              <SortHeader label="SLA %" sortKey="slaPct" sort={pickerSort} onSort={togglePickerSort} />
              <SortHeader
                label={
                  <>
                    SHORT
                    <br />
                    PICK %
                  </>
                }
                sortKey="shortRate"
                sort={pickerSort}
                onSort={togglePickerSort}
              />
              <SortHeader
                label={
                  <>
                    STALL
                    <br />
                    ALERTS
                  </>
                }
                sortKey="stallAlertsToday"
                sort={pickerSort}
                onSort={togglePickerSort}
              />
            </tr>
          </thead>
          <tbody>
            {pickerPageRows.map((p, i) => (
              <tr key={p.user_id}>
                <td>{(pickerPage - 1) * PAGE_SIZE + i + 1}</td>
                <td style={{ fontWeight: 700, overflowWrap: 'break-word' }}>
                  {p.name} <span style={{ fontWeight: 400, color: '#6B7280' }}>({p.user_id})</span>
                </td>
                <td style={{ overflowWrap: 'break-word' }}>{p.employmentType ?? <span style={{ color: '#9CA3AF' }}>—</span>}</td>
                <td style={{ fontWeight: p.pcsPerHour ? 700 : 400, color: p.pcsPerHour ? undefined : '#6B7280' }}>{p.pcsPerHour ?? '—'}</td>
                <td>{p.completed}</td>
                <td>{p.rounds}</td>
                <td>{p.avgIdleMinutes !== null ? `${p.avgIdleMinutes} นาที` : '—'}</td>
                <td>{p.piecesCompleted.toLocaleString()}</td>
                <td>{p.slaPct !== null ? `${p.slaPct}%` : '—'}</td>
                <td>{p.shortRate !== null ? `${p.shortRate}%` : '—'}</td>
                <td style={{ fontWeight: p.stallAlertsToday > 0 ? 700 : 400, color: p.stallAlertsToday > 0 ? '#DC2626' : undefined }}>{p.stallAlertsToday}</td>
              </tr>
            ))}
            {pickerPageRows.length === 0 && (
              <tr>
                <td colSpan={11} style={{ color: 'var(--color-text-secondary)' }}>
                  {pickerRows.length ? 'ไม่พบพนักงานที่ค้นหา' : `ไม่พบ Picker ที่ใช้งานอยู่ใน ${warehouseCode}`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {sortedPickers.length > 0 && <Pagination page={pickerPage} totalPages={pickerTotalPages} onChange={setPickerPage} />}
      </div>
    </div>
  )
}
