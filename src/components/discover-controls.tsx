'use client'

import Image from 'next/image'
import Link from 'next/link'
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { z } from 'zod'
import {
  createDebouncedAction,
  defaultDiscoverFilters,
  readDiscoverFilters,
  type DiscoverFilters,
} from '../shared/discover-ui'
import { vibeTags } from '../shared/onboarding'
import NavigationIcon from './navigation-icon'

const filtersStorageKey = 'cherryy_discover_filters'
const recentSearchesStorageKey = 'cherryy_discover_recent_searches'

const searchResponseSchema = z.object({
  people: z.array(
    z.object({
      id: z.string().min(1),
      displayName: z.string(),
      age: z.number().int().min(18),
      location: z.object({
        cityName: z.string(),
        stateName: z.string().nullable(),
        countryName: z.string(),
      }),
      photos: z.array(z.object({ thumbnailUrl: z.string().url() })),
    }),
  ),
  matches: z.array(
    z.object({
      id: z.string().uuid(),
      displayName: z.string(),
      photoUrl: z.string().url().nullable(),
    }),
  ),
})

type SearchResults = z.infer<typeof searchResponseSchema>
type DiscoverOverlay = 'search' | 'filters' | null

interface DiscoverControlsValue {
  filters: DiscoverFilters
  draftFilters: DiscoverFilters
  distanceUnit: 'km' | 'mi' | null
  distanceUnitError: string
  filterStorageError: string
  updateDraft: (update: Partial<DiscoverFilters>) => void
  resetDraft: () => void
  applyDraft: () => void
  openSearch: () => void
  openFilters: () => void
  closeOverlay: () => void
}

const DiscoverControlsContext = createContext<DiscoverControlsValue | null>(null)

export function useDiscoverControls(): DiscoverControlsValue {
  const value = useContext(DiscoverControlsContext)
  if (!value) throw new Error('Discover controls must be used inside DiscoverUiProvider.')
  return value
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.getAttribute('aria-hidden') !== 'true')
}

function trapDialogFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return
  const elements = focusableElements(event.currentTarget)
  if (!elements.length) {
    event.preventDefault()
    return
  }
  const first = elements[0]
  const last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function readRecentSearches(): string[] {
  const stored: unknown = JSON.parse(localStorage.getItem(recentSearchesStorageKey) ?? '[]')
  return z.array(z.string().trim().min(1).max(80)).max(8).catch([]).parse(stored)
}

export function DiscoverUiProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState(defaultDiscoverFilters)
  const [draftFilters, setDraftFilters] = useState(defaultDiscoverFilters)
  const [overlay, setOverlay] = useState<DiscoverOverlay>(null)
  const [filtersLoaded, setFiltersLoaded] = useState(false)
  const [distanceUnit, setDistanceUnit] = useState<'km' | 'mi' | null>(null)
  const [distanceUnitError, setDistanceUnitError] = useState('')
  const [filterStorageError, setFilterStorageError] = useState('')
  const returnFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let savedFilters = defaultDiscoverFilters
    try {
      savedFilters = readDiscoverFilters(localStorage.getItem(filtersStorageKey))
    } catch {
      setFilterStorageError('Filters could not be loaded from this browser.')
    }
    setFilters(savedFilters)
    setDraftFilters(savedFilters)
    setFiltersLoaded(true)
  }, [])

  useEffect(() => {
    let active = true
    async function loadDistanceUnit() {
      try {
        const response = await fetch('/api/me/discover-preferences', { cache: 'no-store' })
        const payload: unknown = await response.json().catch(() => null)
        const parsed = z.object({ distanceUnit: z.enum(['km', 'mi']) }).safeParse(payload)
        if (!response.ok || !parsed.success) {
          throw new Error('Your distance preference could not be loaded.')
        }
        if (active) {
          setDistanceUnit(parsed.data.distanceUnit)
          setDistanceUnitError('')
        }
      } catch (caught) {
        if (active) {
          setDistanceUnit(null)
          setDistanceUnitError(
            caught instanceof Error
              ? caught.message
              : 'Your distance preference could not be loaded.',
          )
        }
      }
    }
    void loadDistanceUnit()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!filtersLoaded) return
    try {
      localStorage.setItem(filtersStorageKey, JSON.stringify(filters))
      setFilterStorageError('')
    } catch {
      setFilterStorageError('Filters could not be saved in this browser.')
    }
  }, [filters, filtersLoaded])

  function rememberFocus() {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  function openSearch() {
    rememberFocus()
    setOverlay('search')
  }

  function openFilters() {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      document.querySelector<HTMLElement>('.discover-filter-panel input')?.focus()
      return
    }
    rememberFocus()
    setDraftFilters(filters)
    setOverlay('filters')
  }

  function closeOverlay() {
    setOverlay(null)
    window.requestAnimationFrame(() => returnFocus.current?.focus())
  }

  function updateDraft(update: Partial<DiscoverFilters>) {
    setDraftFilters((current) => ({ ...current, ...update }))
  }

  function resetDraft() {
    setDraftFilters(defaultDiscoverFilters)
  }

  function applyDraft() {
    setFilters(draftFilters)
    setOverlay(null)
    window.requestAnimationFrame(() => returnFocus.current?.focus())
  }

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape' && overlay) {
        closeOverlay()
        return
      }
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !(
          event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable="true"]')
        )
      ) {
        event.preventDefault()
        openSearch()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [overlay])

  const value: DiscoverControlsValue = {
    filters,
    draftFilters,
    distanceUnit,
    distanceUnitError,
    filterStorageError,
    updateDraft,
    resetDraft,
    applyDraft,
    openSearch,
    openFilters,
    closeOverlay,
  }

  return (
    <DiscoverControlsContext.Provider value={value}>
      {children}
      {overlay === 'search' && <DiscoverSearchOverlay onClose={closeOverlay} />}
      {overlay === 'filters' && <DiscoverFiltersSheet onClose={closeOverlay} />}
    </DiscoverControlsContext.Provider>
  )
}

export function DiscoverSearchTrigger() {
  const { openSearch } = useDiscoverControls()
  return (
    <button
      aria-label="Search people and matches"
      className="app-shell-search discover-search-trigger"
      onClick={openSearch}
      type="button"
    >
      <NavigationIcon tab="search" />
      <span>Search people and matches</span>
    </button>
  )
}

export function DiscoverFiltersTrigger() {
  const { openFilters } = useDiscoverControls()
  return (
    <button
      aria-label="Open discovery filters"
      className="app-shell-header-action"
      onClick={openFilters}
      type="button"
    >
      <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
        <path
          d="M4 7h16M7 12h10m-7 5h4"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
        <circle cx="8" cy="7" r="2" fill="var(--ink)" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="15" cy="12" r="2" fill="var(--ink)" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    </button>
  )
}

export function DiscoverFiltersPanel() {
  return (
    <section aria-label="Filter profiles" className="discover-filter-panel">
      <p className="home-eyebrow">A closer fit</p>
      <h2>Filters</h2>
      <FilterFields />
    </section>
  )
}

function DiscoverSearchOverlay({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  const [results, setResults] = useState<SearchResults | null>(null)
  const [error, setError] = useState('')
  const [recentStorageError, setRecentStorageError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const requestId = useRef(0)
  const controller = useRef<AbortController | null>(null)

  useEffect(() => {
    try {
      setRecent(readRecentSearches())
    } catch {
      setRecentStorageError('Recent searches could not be loaded from this browser.')
    }
    inputRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
      controller.current?.abort()
    }
  }, [])

  const runSearch = useMemo(
    () =>
      createDebouncedAction((term: string, currentRequestId: number) => {
        controller.current?.abort()
        const nextController = new AbortController()
        controller.current = nextController
        setIsLoading(true)
        setError('')
        void fetch(`/api/discover/search?q=${encodeURIComponent(term)}`, {
          cache: 'no-store',
          signal: nextController.signal,
        })
          .then(async (response) => {
            if (!response.ok) {
              const body = await response.json().catch(() => null)
              throw new Error(body?.error || 'Search is unavailable. Try again.')
            }
            const parsed = searchResponseSchema.safeParse(await response.json())
            if (!parsed.success) throw new Error('Search returned an invalid response.')
            if (requestId.current === currentRequestId) setResults(parsed.data)
          })
          .catch((reason: unknown) => {
            if (reason instanceof Error && reason.name === 'AbortError') return
            if (requestId.current === currentRequestId) {
              setError(
                reason instanceof Error ? reason.message : 'Search is unavailable. Try again.',
              )
            }
          })
          .finally(() => {
            if (requestId.current === currentRequestId) setIsLoading(false)
          })
      }, 250),
    [],
  )

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      runSearch.cancel()
      setResults(null)
      setError('')
      setIsLoading(false)
      return
    }
    const currentRequestId = ++requestId.current
    runSearch(trimmed, currentRequestId)
    return () => {
      runSearch.cancel()
      controller.current?.abort()
    }
  }, [query, runSearch])

  function rememberSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const term = query.trim()
    if (!term) return
    const next = [
      term,
      ...recent.filter((item) => item.toLocaleLowerCase() !== term.toLocaleLowerCase()),
    ].slice(0, 8)
    setRecent(next)
    try {
      localStorage.setItem(recentSearchesStorageKey, JSON.stringify(next))
      setRecentStorageError('')
    } catch {
      setRecentStorageError('Recent searches could not be saved in this browser.')
    }
  }

  return (
    <div
      aria-labelledby="discover-search-title"
      aria-modal="true"
      className="discover-search-overlay"
      onKeyDown={trapDialogFocus}
      ref={dialogRef}
      role="dialog"
    >
      <div className="discover-search-top">
        <form className="discover-search-form" onSubmit={rememberSearch} role="search">
          <label className="visually-hidden" htmlFor="discover-search-input">
            Search by name
          </label>
          <NavigationIcon tab="search" />
          <input
            autoComplete="off"
            id="discover-search-input"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search people and matches"
            ref={inputRef}
            type="search"
            value={query}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery('')} type="button">
              Clear
            </button>
          )}
        </form>
        <button className="discover-search-close" onClick={onClose} type="button">
          Close
        </button>
      </div>
      <div className="discover-search-content">
        <h2 className="visually-hidden" id="discover-search-title">
          Search Cherryy
        </h2>
        {!query.trim() && (
          <section aria-label="Recent searches" className="discover-search-recents">
            <div className="discover-section-heading">
              <h3>Recent searches</h3>
              {recent.length > 0 && (
                <button
                  onClick={() => {
                    setRecent([])
                    try {
                      localStorage.removeItem(recentSearchesStorageKey)
                      setRecentStorageError('')
                    } catch {
                      setRecentStorageError('Recent searches could not be cleared in this browser.')
                    }
                  }}
                  type="button"
                >
                  Clear
                </button>
              )}
            </div>
            {recent.length ? (
              recent.map((term) => (
                <button
                  className="discover-recent-search"
                  key={term}
                  onClick={() => setQuery(term)}
                  type="button"
                >
                  <NavigationIcon tab="search" />
                  {term}
                </button>
              ))
            ) : (
              <p>Your recent searches will appear here.</p>
            )}
            {recentStorageError && (
              <p className="discover-search-error" role="alert">
                {recentStorageError}
              </p>
            )}
          </section>
        )}
        {isLoading && (
          <p className="discover-search-status" role="status">
            Searching...
          </p>
        )}
        {error && (
          <p className="discover-search-error" role="alert">
            {error}
          </p>
        )}
        {results && (
          <>
            <SearchResultGroup title="People">
              {results.people.map((person) => (
                <Link
                  className="discover-search-result"
                  href={`/people/${person.id}`}
                  key={person.id}
                  onClick={onClose}
                >
                  <span className="discover-search-avatar">
                    {person.photos[0]?.thumbnailUrl ? (
                      <Image
                        alt=""
                        height={44}
                        src={person.photos[0].thumbnailUrl}
                        unoptimized
                        width={44}
                      />
                    ) : (
                      person.displayName.slice(0, 1)
                    )}
                  </span>
                  <span>
                    <strong>
                      {person.displayName}, {person.age}
                    </strong>
                    <small>
                      {person.location.cityName}, {person.location.countryName}
                    </small>
                  </span>
                </Link>
              ))}
            </SearchResultGroup>
            <SearchResultGroup title="Matches">
              {results.matches.map((match) => (
                <Link
                  className="discover-search-result"
                  href={`/chat/${match.id}`}
                  key={match.id}
                  onClick={onClose}
                >
                  <span className="discover-search-avatar">
                    {match.photoUrl ? (
                      <Image alt="" height={44} src={match.photoUrl} unoptimized width={44} />
                    ) : (
                      match.displayName.slice(0, 1)
                    )}
                  </span>
                  <span>
                    <strong>{match.displayName}</strong>
                    <small>Open your conversation</small>
                  </span>
                </Link>
              ))}
            </SearchResultGroup>
            {!results.people.length && !results.matches.length && !isLoading && (
              <div className="discover-search-empty" role="status">
                <h3>No one by that name yet.</h3>
                <p>Try another name, or keep browsing the profiles picked for you.</p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function SearchResultGroup({ title, children }: { title: string; children: ReactNode }) {
  const count = Array.isArray(children) ? children.length : children ? 1 : 0
  if (!count) return null
  return (
    <section aria-label={title} className="discover-search-group">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function DiscoverFiltersSheet({ onClose }: { onClose: () => void }) {
  const sheetRef = useRef<HTMLElement>(null)

  useEffect(() => {
    sheetRef.current?.querySelector<HTMLButtonElement>('.discover-section-heading button')?.focus()
  }, [])

  return (
    <div className="discover-overlay-backdrop" onClick={onClose}>
      <section
        aria-labelledby="discover-filter-title"
        aria-modal="true"
        className="discover-filter-sheet"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={trapDialogFocus}
        ref={sheetRef}
        role="dialog"
      >
        <div className="discover-filter-sheet-handle" />
        <div className="discover-section-heading">
          <h2 id="discover-filter-title">Set your range</h2>
          <button aria-label="Close filters" onClick={onClose} type="button">
            Close
          </button>
        </div>
        <FilterFields />
      </section>
    </div>
  )
}

function FilterFields() {
  const {
    draftFilters,
    updateDraft,
    resetDraft,
    applyDraft,
    distanceUnit,
    distanceUnitError,
    filterStorageError,
  } = useDiscoverControls()
  const minAge = Math.min(draftFilters.minAge, draftFilters.maxAge)
  const maxAge = Math.max(draftFilters.minAge, draftFilters.maxAge)

  function toggleInterest(interest: string) {
    const interests = draftFilters.interests.includes(interest)
      ? draftFilters.interests.filter((item) => item !== interest)
      : [...draftFilters.interests, interest]
    updateDraft({ interests })
  }

  return (
    <div className="discover-filter-fields">
      <fieldset className="discover-filter-age">
        <legend>Age range</legend>
        <label>
          <span>From {minAge}</span>
          <input
            aria-label={`Minimum age: ${minAge}`}
            max={75}
            min={18}
            onChange={(event) => {
              const value = Number(event.target.value)
              updateDraft({ minAge: value, maxAge: Math.max(value, draftFilters.maxAge) })
            }}
            type="range"
            value={minAge}
          />
        </label>
        <label>
          <span>To {maxAge}</span>
          <input
            aria-label={`Maximum age: ${maxAge}`}
            max={99}
            min={18}
            onChange={(event) => {
              const value = Number(event.target.value)
              updateDraft({ maxAge: value, minAge: Math.min(value, draftFilters.minAge) })
            }}
            type="range"
            value={maxAge}
          />
        </label>
      </fieldset>
      <label className="discover-filter-field">
        <span>Maximum distance</span>
        {distanceUnit ? (
          <select
            onChange={(event) => updateDraft({ maxDistanceKm: Number(event.target.value) })}
            value={draftFilters.maxDistanceKm}
          >
            {[5, 10, 25, 50, 100, 250, 500, 20038].map((distance) => (
              <option key={distance} value={distance}>
                {distance === 20038
                  ? 'Anywhere'
                  : `${distanceUnit === 'mi' ? Math.round(distance * 0.621371) : distance} ${distanceUnit}`}
              </option>
            ))}
          </select>
        ) : (
          <p className="form-error" role="alert">
            {distanceUnitError || 'Distance options are unavailable until your settings load.'}
          </p>
        )}
      </label>
      <div className="discover-filter-location">
        <p>Location</p>
        {(['country', 'state', 'city'] as const).map((field) => (
          <label className="discover-filter-field" key={field}>
            <span>
              {field[0].toUpperCase()}
              {field.slice(1)}
            </span>
            <input
              autoComplete="off"
              onChange={(event) => updateDraft({ [field]: event.target.value })}
              placeholder={`Any ${field}`}
              value={draftFilters[field]}
            />
          </label>
        ))}
      </div>
      <fieldset className="discover-filter-interests">
        <legend>Interests</legend>
        <div>
          {vibeTags.map((interest) => (
            <label className="discover-interest-option" key={interest}>
              <input
                checked={draftFilters.interests.includes(interest)}
                onChange={() => toggleInterest(interest)}
                type="checkbox"
              />
              <span>{interest}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label
        className="discover-online-filter"
        title="Discovery-wide presence is not available yet."
      >
        <input checked={false} disabled type="checkbox" />
        <span>
          <strong>Online now</strong>
          <small>Live status is only available in open conversations.</small>
        </span>
      </label>
      <div className="discover-filter-actions">
        <button className="discover-filter-reset" onClick={resetDraft} type="button">
          Reset
        </button>
        <button className="home-action" onClick={applyDraft} type="button">
          Apply filters
        </button>
      </div>
      {filterStorageError && (
        <p className="form-error" role="alert">
          {filterStorageError}
        </p>
      )}
    </div>
  )
}
