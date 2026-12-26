import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import DebugPerformanceCharts from '../DebugPerformanceCharts'

// The memory chart drew "warn 6 GB" and "limit 7.6 GB" for every server,
// whatever its maximum memory. recharts draws nothing in jsdom (no size), so
// its parts are plain elements here and a reference line shows its label.

vi.mock('recharts', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  const None = () => null
  return {
    ResponsiveContainer: Box, AreaChart: Box, LineChart: Box,
    Area: None, Line: None, CartesianGrid: None, Tooltip: None, XAxis: None, YAxis: None,
    ReferenceLine: ({ y, label }: { y: number; label?: { value: string } }) => label ? <span data-y={y}>{label.value}</span> : null,
  }
})

afterEach(cleanup)

const history = [{ time: '12:00', pzMemMB: 9000 }]

describe('DebugPerformanceCharts memory lines', () => {
  it('draws the given limits, on the chart\'s MB scale', () => {
    render(<DebugPerformanceCharts performanceHistory={history} memoryLines={{ warnGB: 12, limitGB: 15.2 }} />)
    expect(screen.getByText('warn 12 GB')).toHaveAttribute('data-y', String(12 * 1024))
    expect(screen.getByText('limit 15.2 GB')).toHaveAttribute('data-y', String(15.2 * 1024))
  })

  it('draws none while the maximum memory is unknown', () => {
    render(<DebugPerformanceCharts performanceHistory={history} memoryLines={null} />)
    expect(screen.getByText('PZ Server Memory (JVM)')).toBeInTheDocument()
    expect(screen.queryByText(/^(warn|limit) /)).not.toBeInTheDocument()
  })
})
