import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, authApi, usersApi } from '../api'
import { clearAccessToken, setAccessToken } from '../authToken'

// Authentication replay and transport retries are deliberately separate.
// TOKEN_EXPIRED permits one replay after refresh, but the replay is never
// followed by another automatic send because the request may be a mutation.

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('fetchWithRetry: TOKEN_EXPIRED allows exactly one authentication replay', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setAccessToken('expired-token')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    clearAccessToken()
  })

  it('returns a transient 5xx from the post-refresh replay without sending again', async () => {
    let targetCallCount = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/auth/refresh')) {
        return jsonResponse(200, { accessToken: 'fresh-token' })
      }
      targetCallCount++
      if (targetCallCount === 1) return jsonResponse(401, { code: 'TOKEN_EXPIRED', error: 'expired' })
      if (targetCallCount === 2) return jsonResponse(503, { error: 'temporarily unavailable' })
      return jsonResponse(200, { ok: true })
    })
    vi.stubGlobal('fetch', fetchMock)

    const promise = apiFetch('/some/protected/endpoint')
    // Let the 401 -> refresh -> retry(503) chain settle, then advance past
    // the backoff delay so the retry loop's next iteration actually fires.
    await vi.advanceTimersByTimeAsync(3000)
    const response = await promise

    expect(response.status).toBe(503)
    expect(targetCallCount).toBe(2)
  })

  it('still returns a non-retryable status from the post-refresh retry immediately (unchanged behavior)', async () => {
    let targetCallCount = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/auth/refresh')) {
        return jsonResponse(200, { accessToken: 'fresh-token' })
      }
      targetCallCount++
      if (targetCallCount === 1) return jsonResponse(401, { code: 'TOKEN_EXPIRED', error: 'expired' })
      return jsonResponse(403, { error: 'forbidden' })
    })
    vi.stubGlobal('fetch', fetchMock)

    const promise = apiFetch('/some/protected/endpoint')
    await vi.advanceTimersByTimeAsync(3000)
    const response = await promise

    expect(response.status).toBe(403)
    // No backoff retry for a genuinely non-retryable status -- this proves
    // the fix didn't turn every post-refresh-retry response into a retry,
    // only the transient ones the normal (non-401) path already retries.
    expect(targetCallCount).toBe(2)
  })

  it('still force-reloads when the refreshed token itself still 401s (unchanged behavior)', async () => {
    // jsdom's window.location.reload is non-configurable, so it can't be
    // spied on directly (Object.defineProperty/vi.spyOn both throw) -- the
    // standard workaround is redefining the `location` property on
    // `window` itself, which jsdom DOES allow, with a stand-in object.
    const originalLocation = window.location
    const reloadSpy = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    })

    let targetCallCount = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/auth/refresh')) {
        return jsonResponse(200, { accessToken: 'fresh-token' })
      }
      targetCallCount++
      return jsonResponse(401, { code: 'TOKEN_EXPIRED', error: 'expired' })
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      const promise = apiFetch('/some/protected/endpoint')
      await vi.advanceTimersByTimeAsync(3000)
      const response = await promise

      expect(response.status).toBe(401)
      expect(targetCallCount).toBe(2)
      expect(reloadSpy).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      })
    }
  })

  describe('the account routes under /api/auth/', () => {
    const originalLocation = window.location
    const reload = vi.fn()
    beforeEach(() => {
      reload.mockClear()
      Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } })
    })
    afterEach(() => {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
    })

    function stub(refresh: () => Response, target: (call: number) => Response) {
      const calls = { refresh: 0, target: 0 }
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/api/auth/refresh')) {
          calls.refresh++
          return refresh()
        }
        calls.target++
        return target(calls.target)
      }))
      return calls
    }
    const expired = () => jsonResponse(401, { code: 'TOKEN_EXPIRED', error: 'expired' })
    const renewed = () => jsonResponse(200, { accessToken: 'fresh-token' })

    it('renews an expired sign-in and replays once', async () => {
      const calls = stub(renewed, (call) => (call === 1 ? expired() : jsonResponse(200, { users: [] })))
      await expect(usersApi.list()).resolves.toEqual({ users: [] })
      expect(calls).toEqual({ refresh: 1, target: 2 })
      expect(reload).not.toHaveBeenCalled()
    })

    it('still reports a wrong current password as that, before and after a renewal', async () => {
      const wrong = () => jsonResponse(400, { code: 'CURRENT_PASSWORD_INCORRECT', error: 'Current password is incorrect' })
      let calls = stub(renewed, wrong)
      await expect(authApi.changePassword('x', 'yyyyyyyy')).rejects.toMatchObject({ status: 400, code: 'CURRENT_PASSWORD_INCORRECT' })
      expect(calls).toEqual({ refresh: 0, target: 1 })

      calls = stub(renewed, (call) => (call === 1 ? expired() : wrong()))
      await expect(authApi.changePassword('x', 'yyyyyyyy')).rejects.toMatchObject({ status: 400, code: 'CURRENT_PASSWORD_INCORRECT' })
      expect(calls).toEqual({ refresh: 1, target: 2 })
      expect(reload).not.toHaveBeenCalled()
    })

    it('a failed renewal is tried once and reloads once', async () => {
      const calls = stub(() => jsonResponse(401, { code: 'INVALID_REFRESH_TOKEN', error: 'Invalid refresh token' }), expired)
      await expect(authApi.changePassword('x', 'yyyyyyyy')).rejects.toMatchObject({ status: 401 })
      expect(calls).toEqual({ refresh: 1, target: 1 })
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('a refused sign-in is not taken for an expired session', async () => {
      const calls = stub(renewed, () => jsonResponse(401, { error: 'Invalid username or password' }))
      expect((await apiFetch('/auth/login', { method: 'POST' })).status).toBe(401)
      expect(calls).toEqual({ refresh: 0, target: 1 })
      expect(reload).not.toHaveBeenCalled()
    })
  })
})
