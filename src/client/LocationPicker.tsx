import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import {
  citySchema,
  countrySchema,
  stateSchema,
  filterCountryChoices,
  type CityChoice,
  type CountryChoice,
  type StateChoice,
} from '../shared/location'
import LoadingIndicator from '../components/loading-indicator'
import { createSupabaseBrowserClient } from '../server/supabase/browser'

type PickerStep = 'country' | 'state' | 'city'
type ListOption = CountryChoice | StateChoice | CityChoice

async function requestJson<T>(url: string, schema: { parse: (value: unknown) => T }): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? 'The location list could not be loaded.')
  }
  return schema.parse(await response.json())
}

async function requestList<T>(
  url: string,
  itemSchema: { parse: (value: unknown) => T },
): Promise<T[]> {
  return requestJson(url, { parse: (value) => zArray(itemSchema, value) })
}

function zArray<T>(schema: { parse: (value: unknown) => T }, value: unknown): T[] {
  if (!Array.isArray(value)) throw new Error('The server returned an invalid location list.')
  return value.map((item) => schema.parse(item))
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

function formatCity(city: CityChoice): string {
  return [city.name, city.stateName, city.countryName].filter(Boolean).join(', ')
}

function isCity(option: ListOption): option is CityChoice {
  return 'countryIso2' in option
}

function isState(option: ListOption): option is StateChoice {
  return 'code' in option
}

export interface LocationPickerProps {
  onSelect?: (city: CityChoice) => void | Promise<void>
  initialCity?: CityChoice | null
  showTravelMode?: boolean
  travelModeOnly?: boolean
}

export default function LocationPicker({
  onSelect,
  initialCity = null,
  showTravelMode = true,
  travelModeOnly = false,
}: LocationPickerProps) {
  const [step, setStep] = useState<PickerStep>(initialCity ? 'city' : 'country')
  const [countries, setCountries] = useState<CountryChoice[]>([])
  const [states, setStates] = useState<StateChoice[]>(
    initialCity?.stateId && initialCity.stateName
      ? [
          {
            id: initialCity.stateId,
            countryId: initialCity.countryId,
            name: initialCity.stateName,
            code: null,
          },
        ]
      : [],
  )
  const [cities, setCities] = useState<CityChoice[]>([])
  const [country, setCountry] = useState<CountryChoice | null>(
    initialCity
      ? {
          id: initialCity.countryId,
          iso2: initialCity.countryIso2,
          name: initialCity.countryName,
          phoneCode: null,
          currency: null,
          defaultDistanceUnit: 'km',
        }
      : null,
  )
  const [state, setState] = useState<StateChoice | null>(
    initialCity?.stateId && initialCity.stateName
      ? {
          id: initialCity.stateId,
          countryId: initialCity.countryId,
          name: initialCity.stateName,
          code: null,
        }
      : null,
  )
  const [city, setCity] = useState<CityChoice | null>(initialCity)
  const [countryQuery, setCountryQuery] = useState(initialCity?.countryName ?? '')
  const [stateQuery, setStateQuery] = useState(initialCity?.stateName ?? '')
  const [cityQuery, setCityQuery] = useState(initialCity?.name ?? '')
  const [activeIndex, setActiveIndex] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [travelMode, setTravelMode] = useState(travelModeOnly)
  const [expiryDate, setExpiryDate] = useState(() => {
    const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    return date.toISOString().slice(0, 10)
  })
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const [latestExpiryDate] = useState(() =>
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  )
  const [countryLoadVersion, setCountryLoadVersion] = useState(0)

  function retryCountries() {
    setIsLoading(true)
    setError('')
    setCountryLoadVersion((version) => version + 1)
  }

  useEffect(() => {
    let active = true
    requestList('/api/geo/countries', countrySchema)
      .then((result) => {
        if (active) setCountries(result)
      })
      .catch((reason: unknown) => {
        if (active) setError(errorText(reason))
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })
    return () => {
      active = false
    }
  }, [countryLoadVersion])

  useEffect(() => {
    if (!country || step !== 'city') return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setIsLoading(true)
      setError('')
      const base = state
        ? `/api/geo/states/${encodeURIComponent(state.id)}/cities`
        : `/api/geo/countries/${encodeURIComponent(country.iso2)}/cities`
      const params = new URLSearchParams({ q: cityQuery, limit: '10000' })
      try {
        const response = await fetch(`${base}?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok) throw new Error('City results could not be loaded. Try another search.')
        const result = await response.json()
        if (!Array.isArray(result)) throw new Error('The server returned an invalid city list.')
        setCities(result.map((item: unknown) => citySchema.parse(item)))
      } catch (reason) {
        if (!controller.signal.aborted) setError(errorText(reason))
      } finally {
        if (!controller.signal.aborted) setIsLoading(false)
      }
    }, 220)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [country, state, step, cityQuery])

  const filteredCountries = useMemo(() => {
    return filterCountryChoices(countries, countryQuery)
  }, [countries, countryQuery])
  const filteredStates = useMemo(() => {
    const query = stateQuery.trim().toLocaleLowerCase()
    return states.filter((item) => item.name.toLocaleLowerCase().includes(query))
  }, [states, stateQuery])
  const options: ListOption[] =
    step === 'country' ? filteredCountries : step === 'state' ? filteredStates : cities

  async function chooseCountry(nextCountry: CountryChoice) {
    setCountry(nextCountry)
    setCountryQuery(nextCountry.name)
    setState(null)
    setCity(null)
    setStates([])
    setCities([])
    setStateQuery('')
    setCityQuery('')
    setActiveIndex(0)
    setError('')
    setIsLoading(true)
    try {
      const result = await requestList(
        `/api/geo/countries/${encodeURIComponent(nextCountry.iso2)}/states`,
        stateSchema,
      )
      setStates(result)
      setStep(result.length ? 'state' : 'city')
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setIsLoading(false)
    }
  }

  function chooseState(nextState: StateChoice) {
    setState(nextState)
    setStateQuery(nextState.name)
    setCity(null)
    setCities([])
    setCityQuery('')
    setActiveIndex(0)
    setError('')
    setStep('city')
  }

  function chooseCity(nextCity: CityChoice) {
    setCity(nextCity)
    setCityQuery(nextCity.name)
    setActiveIndex(0)
    setError('')
  }

  async function chooseCurrentLocation() {
    if (!navigator.geolocation) {
      setError('This browser does not support location access. Choose your city instead.')
      return
    }
    setIsLoading(true)
    setError('')
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const params = new URLSearchParams({
            lat: String(coords.latitude),
            lng: String(coords.longitude),
          })
          const nearest = await requestJson(`/api/geo/nearest?${params}`, citySchema)
          setCountry(null)
          setState(null)
          setCity(nearest)
          setCountryQuery(nearest.countryName)
          setStateQuery(nearest.stateName ?? '')
          setCityQuery(nearest.name)
          setStep('city')
        } catch (reason) {
          setError(errorText(reason))
        } finally {
          setIsLoading(false)
        }
      },
      () => {
        setError('Location access was unavailable. Choose your city instead.')
        setIsLoading(false)
      },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 10_000 },
    )
  }

  async function saveLocation() {
    if (!city) return
    setError('')
    setIsSaving(true)
    try {
      const { data: sessionData, error: sessionError } =
        await createSupabaseBrowserClient().auth.getSession()
      if (sessionError || !sessionData.session) {
        throw new Error('Your sign-in session could not be verified. Sign in again to continue.')
      }
      const ensureResponse = await fetch('/api/geo/ensure-city', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({ cityId: city.id }),
      })
      if (!ensureResponse.ok) {
        const body = (await ensureResponse.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'This city could not be saved. Try again.')
      }
      if (travelMode) {
        const expiresAt = Math.floor(new Date(`${expiryDate}T23:59:59`).getTime() / 1000)
        const response = await fetch('/api/me/travel-location', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cityId: city.id, expiresAt }),
        })
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null
          throw new Error(body?.error ?? 'Travel mode could not be saved.')
        }
      }
      await onSelect?.(city)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setIsSaving(false)
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, options.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter' && options[activeIndex]) {
      event.preventDefault()
      const option = options[activeIndex]
      if (step === 'country' && 'iso2' in option && option.available !== false)
        void chooseCountry(option)
      else if (step === 'state' && isState(option)) chooseState(option)
      else if (step === 'city' && isCity(option)) chooseCity(option)
    } else if (event.key === 'Escape') {
      setActiveIndex(-1)
    }
  }

  function renderOptions() {
    if (step === 'city' && city) return null
    if (isLoading) return <LoadingIndicator label="Finding places…" variant="location" />
    if (!options.length) {
      if (step === 'country' && countries.length === 0) {
        return (
          <div className="location-empty-state">
            <p className="location-results-note">
              {error || 'Location choices are not available yet.'}
            </p>
            <button type="button" className="location-retry-button" onClick={retryCountries}>
              Try again
            </button>
          </div>
        )
      }
      return (
        <p className="location-results-note">
          {step === 'city' && cityQuery.length < 2
            ? 'Type at least two letters to search cities.'
            : 'No places found. Try another search.'}
        </p>
      )
    }

    return (
      <div className="location-result-popover">
        <p className="location-results-count">
          {options.length}{' '}
          {step === 'country' ? 'countries' : step === 'state' ? 'states or regions' : 'cities'}
          {options.length > 3 ? ' · Scroll to see every result' : ''}
        </p>
        <ul
          id="location-options"
          className="location-options"
          role="listbox"
          aria-label={`${step} results`}
        >
          {options.map((option, index) => {
            const label = isCity(option)
              ? formatCity(option)
              : 'iso2' in option
                ? `${option.name} (${option.iso2})`
                : option.name
            const selected =
              (step === 'country' && country?.id === option.id) ||
              (step === 'state' && state?.id === option.id) ||
              (step === 'city' && city?.id === option.id)
            const unavailable = step === 'country' && 'iso2' in option && option.available === false
            return (
              <li
                key={option.id}
                id={`location-option-${index}`}
                role="option"
                aria-disabled={unavailable}
                aria-selected={Boolean(selected)}
                className={`${index === activeIndex ? 'location-option is-active' : 'location-option'}${unavailable ? ' is-unavailable' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (step === 'country' && 'iso2' in option && !unavailable)
                    void chooseCountry(option)
                  else if (step === 'state' && isState(option)) chooseState(option)
                  else if (step === 'city' && isCity(option)) chooseCity(option)
                }}
              >
                <span>{label}</span>
                {unavailable && 'iso2' in option && <small>{option.notice ?? 'Unavailable'}</small>}
                {isCity(option) && option.population !== null && (
                  <small>{option.population.toLocaleString()}</small>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <section className="location-picker" aria-label="Choose your location">
      <div className="location-picker-heading">
        <p className="eyebrow">Set the scene</p>
        <h2>Where are you tonight?</h2>
        <p>Choose your city anywhere in the world. Your exact location stays private.</p>
      </div>

      <button
        aria-busy={isLoading}
        className="location-current-button"
        type="button"
        onClick={() => void chooseCurrentLocation()}
        disabled={isLoading || isSaving}
      >
        {isLoading && <LoadingIndicator label="Finding your current location…" variant="inline" />}
        {isLoading ? 'Finding locations…' : 'Use my current location'}
      </button>

      <div className="location-fields">
        <div className="location-field">
          <label htmlFor="country-search">Country</label>
          <input
            id="country-search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={step === 'country' && options.length > 0}
            aria-controls="location-options"
            aria-activedescendant={activeIndex >= 0 ? `location-option-${activeIndex}` : undefined}
            autoComplete="off"
            value={countryQuery}
            placeholder="Search countries"
            onFocus={() => setStep('country')}
            onChange={(event) => {
              setCountryQuery(event.target.value)
              setActiveIndex(0)
              setStep('country')
            }}
            onKeyDown={onListKeyDown}
          />
          {step === 'country' && !countryQuery.trim() && countries.length > 0 && (
            <p className="location-results-note">
              African countries appear first. Type a country name to search worldwide.
            </p>
          )}
          {step === 'country' && renderOptions()}
        </div>

        {country && states.length > 0 && (
          <div className="location-field">
            <label htmlFor="state-search">State or region</label>
            <input
              id="state-search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={step === 'state' && options.length > 0}
              aria-controls="location-options"
              aria-activedescendant={
                activeIndex >= 0 ? `location-option-${activeIndex}` : undefined
              }
              autoComplete="off"
              value={stateQuery}
              placeholder="Search states or regions"
              onFocus={() => setStep('state')}
              onChange={(event) => {
                setStateQuery(event.target.value)
                setActiveIndex(0)
                setStep('state')
              }}
              onKeyDown={onListKeyDown}
            />
            {step === 'state' && renderOptions()}
          </div>
        )}

        {country && (state || states.length === 0) && (
          <div className="location-field">
            <label htmlFor="city-search">City</label>
            <input
              id="city-search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={!city && options.length > 0}
              aria-controls="location-options"
              aria-activedescendant={
                activeIndex >= 0 ? `location-option-${activeIndex}` : undefined
              }
              autoComplete="off"
              value={cityQuery}
              placeholder="Search cities"
              onFocus={() => setStep('city')}
              onChange={(event) => {
                setCity(null)
                setCityQuery(event.target.value)
                setActiveIndex(0)
                setStep('city')
              }}
              onKeyDown={onListKeyDown}
            />
            {step === 'city' && renderOptions()}
          </div>
        )}
      </div>

      {city && (
        <div className="location-selected">
          <p>Selected city</p>
          <strong>{formatCity(city)}</strong>
          {city.timezone && <span>{city.timezone}</span>}
        </div>
      )}

      {showTravelMode && (
        <>
          {!travelModeOnly && (
            <label className="travel-toggle">
              <input
                type="checkbox"
                checked={travelMode}
                onChange={(event) => setTravelMode(event.target.checked)}
              />
              <span>Use this as a temporary travel location</span>
            </label>
          )}

          {travelMode && (
            <div className="location-field travel-expiry">
              <label htmlFor="travel-expiry">Travel mode ends</label>
              <input
                id="travel-expiry"
                type="date"
                value={expiryDate}
                min={today}
                max={latestExpiryDate}
                onChange={(event) => setExpiryDate(event.target.value)}
              />
            </div>
          )}
          {travelModeOnly && (
            <p className="location-results-note">
              This location is temporary and will only be used until its expiry date.
            </p>
          )}
        </>
      )}

      {city && (
        <button
          aria-busy={isSaving}
          className="location-save-button"
          type="button"
          onClick={() => void saveLocation()}
          disabled={isSaving}
        >
          {isSaving && <LoadingIndicator label="Saving your location…" variant="inline" />}
          {isSaving
            ? 'Saving location...'
            : showTravelMode && travelMode
              ? 'Save travel location'
              : 'Use this city'}
        </button>
      )}
      {error && (
        <p className="location-error" role="alert">
          {error}
        </p>
      )}
      {country && states.length === 0 && step === 'city' && (
        <p className="location-results-note">
          This country has no state list. Choose a city directly.
        </p>
      )}
    </section>
  )
}
